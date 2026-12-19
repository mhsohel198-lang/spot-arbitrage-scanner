"""24/7 Fault-Tolerant Exchange Collector & Watchdog Manager.

Design principles so the scanner NEVER stops:
1. One isolated asyncio.Task per exchange — a crash or rate-limit on one
   exchange can never affect any other exchange.
2. Hybrid feed strategy:
   - Uses `ccxt.pro` WebSocket (`watch_tickers`) where available.
   - Automatically falls back to `ccxt.async_support` REST (`fetch_tickers`)
     if WebSocket disconnects, errors, or isn't supported.
   - Uses Direct Public REST (`aiohttp`) for exchanges not bundled in ccxt.
3. Exponential backoff reconnect (2s -> 4s -> 8s -> ... -> max 30s).
4. Supervisor Watchdog checks every 10s for dead or stalled workers (>60s)
   and automatically restarts them.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections import deque
from typing import Any, Deque, Dict, List, Optional, Tuple

import aiohttp
import ccxt
import ccxt.async_support as ccxt_async
import ccxt.pro as ccxt_pro

from app.core.models import ExchangeErrorEvent, ExchangeHealthStatus, TickerData
from app.exchanges.registry import PUBLIC_EXCHANGES, ExchangeMeta
from app.exchanges.wallet_poller import PublicWalletPoller

logger = logging.getLogger("connector_manager")


class ExchangeConnectorManager:
    def __init__(self, wallet_poller: PublicWalletPoller) -> None:
        self.wallet_poller = wallet_poller
        # tickers[exchange_id][symbol] = TickerData
        self.tickers: Dict[str, Dict[str, TickerData]] = {
            ex_id: {} for ex_id in PUBLIC_EXCHANGES
        }
        self.health: Dict[str, ExchangeHealthStatus] = {}
        self.errors: Deque[ExchangeErrorEvent] = deque(maxlen=250)
        self._tasks: Dict[str, asyncio.Task] = {}
        self._heartbeats: Dict[str, float] = {}
        self._running = False
        self._watchdog_task: Optional[asyncio.Task] = None
        self.started_at: float = time.time()

        ccxt_ex_set = set(ccxt.exchanges)
        ccxt_pro_set = set(ccxt_pro.exchanges)

        for ex_id, meta in PUBLIC_EXCHANGES.items():
            c_ok = bool(meta.ccxt_id and meta.ccxt_id in ccxt_ex_set)
            p_ok = bool(meta.ccxt_id and meta.ccxt_id in ccxt_pro_set)
            engine = "ccxt.pro" if p_ok else ("ccxt" if c_ok else "direct_rest")
            self.health[ex_id] = ExchangeHealthStatus(
                exchange=ex_id,
                name=meta.name,
                code=meta.code,
                phase="no_api_public",
                engine=engine,
                ws_supported=p_ok,
                ccxt_available=c_ok,
                ccxt_pro_available=p_ok,
                status="reconnecting",
            )

    def record_error(self, exchange_id: str, layer: str, message: str) -> None:
        ev = ExchangeErrorEvent(
            timestamp=time.time(),
            exchange=exchange_id,
            layer=layer,  # type: ignore[arg-type]
            message=message[:240],
        )
        self.errors.appendleft(ev)
        h = self.health.get(exchange_id)
        if h:
            h.error_count += 1
            h.last_error = ev.message

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self.started_at = time.time()
        for ex_id in PUBLIC_EXCHANGES:
            self._spawn_worker(ex_id)
        self._watchdog_task = asyncio.create_task(self._watchdog_loop(), name="exchange_watchdog")
        logger.info("Started %d isolated public exchange workers + watchdog", len(self._tasks))

    async def stop(self) -> None:
        self._running = False
        if self._watchdog_task:
            self._watchdog_task.cancel()
        for task in self._tasks.values():
            task.cancel()
        await asyncio.gather(*self._tasks.values(), return_exceptions=True)
        self._tasks.clear()

    def _spawn_worker(self, ex_id: str) -> None:
        existing = self._tasks.get(ex_id)
        if existing and not existing.done():
            existing.cancel()
        self._heartbeats[ex_id] = time.time()
        self._tasks[ex_id] = asyncio.create_task(
            self._run_exchange_worker(ex_id), name=f"worker_{ex_id}"
        )

    async def restart_exchange(self, ex_id: str) -> bool:
        if ex_id not in PUBLIC_EXCHANGES:
            return False
        h = self.health[ex_id]
        h.reconnect_count += 1
        h.status = "reconnecting"
        self._spawn_worker(ex_id)
        return True

    async def _watchdog_loop(self) -> None:
        """Self-healing supervisor: restarts any crashed or stalled worker."""
        while self._running:
            await asyncio.sleep(15)
            now = time.time()
            for ex_id in PUBLIC_EXCHANGES:
                task = self._tasks.get(ex_id)
                hb = self._heartbeats.get(ex_id, 0.0)
                if task is None or task.done():
                    self.record_error(ex_id, "watchdog", "Worker exited unexpectedly — auto-restarting")
                    self.health[ex_id].reconnect_count += 1
                    self._spawn_worker(ex_id)
                elif (now - hb) > 90:
                    self.record_error(ex_id, "watchdog", "Worker heartbeat stalled >90s — auto-restarting")
                    self.health[ex_id].reconnect_count += 1
                    self._spawn_worker(ex_id)

    async def _run_exchange_worker(self, ex_id: str) -> None:
        meta = PUBLIC_EXCHANGES[ex_id]
        h = self.health[ex_id]
        backoff = 2.0

        while self._running:
            try:
                if meta.ccxt_id and h.ccxt_available:
                    # Try ccxt.pro WS first if supported, else REST polling
                    if h.ccxt_pro_available:
                        await self._run_ccxt_pro_or_rest(meta)
                    else:
                        await self._run_ccxt_rest_loop(meta)
                else:
                    await self._run_direct_rest_loop(meta)
                backoff = 2.0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                h.ws_connected = False
                h.api_connected = False
                h.status = "error"
                self.record_error(ex_id, "ccxt" if meta.ccxt_id else "rest", str(exc))
                h.reconnect_count += 1
                await asyncio.sleep(backoff)
                backoff = min(backoff * 1.8, 30.0)

    async def _run_ccxt_pro_or_rest(self, meta: ExchangeMeta) -> None:
        """Attempts ccxt.pro watch_tickers; falls back seamlessly to ccxt REST."""
        ex_id = meta.id
        h = self.health[ex_id]
        pro_cls = getattr(ccxt_pro, meta.ccxt_id, None)
        if pro_cls:
            ex = pro_cls({"enableRateLimit": True, "timeout": 15000})
            try:
                if getattr(ex, "has", {}).get("watchTickers"):
                    h.engine = "ccxt.pro"
                    while self._running:
                        t0 = time.perf_counter()
                        raw_tickers = await asyncio.wait_for(ex.watch_tickers(), timeout=20.0)
                        latency = (time.perf_counter() - t0) * 1000.0
                        count = self._ingest_ccxt_tickers(ex_id, raw_tickers)
                        if count > 0:
                            h.ws_connected = True
                            h.api_connected = True
                            h.status = "connected"
                            h.latency_ms = round(min(latency, 9999.0), 1)
                            h.ticker_count = len(self.tickers[ex_id])
                            self._heartbeats[ex_id] = time.time()
                        await asyncio.sleep(0.25)
                    return
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                h.ws_connected = False
                self.record_error(ex_id, "ws", f"WS fallback to REST: {str(exc)[:140]}")
            finally:
                await ex.close()

        # Seamless fallback to ccxt REST polling so the exchange never goes dark
        await self._run_ccxt_rest_loop(meta, is_fallback=True)

    async def _run_ccxt_rest_loop(self, meta: ExchangeMeta, is_fallback: bool = False) -> None:
        ex_id = meta.id
        h = self.health[ex_id]
        cls = getattr(ccxt_async, meta.ccxt_id, None)
        if not cls:
            return
        ex = cls({"enableRateLimit": True, "timeout": 15000})
        try:
            h.engine = "ccxt"
            while self._running:
                t0 = time.perf_counter()
                try:
                    raw_tickers = await asyncio.wait_for(ex.fetch_tickers(), timeout=18.0)
                    latency = (time.perf_counter() - t0) * 1000.0
                    count = self._ingest_ccxt_tickers(ex_id, raw_tickers)
                    h.api_connected = True
                    h.ws_connected = False
                    h.status = "rest_fallback" if is_fallback else "connected"
                    h.latency_ms = round(latency, 1)
                    h.ticker_count = len(self.tickers[ex_id])
                    self._heartbeats[ex_id] = time.time()
                    if count == 0:
                        await asyncio.sleep(5.0)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    h.api_connected = False
                    h.status = "error"
                    self.record_error(ex_id, "rest", str(exc))
                    await asyncio.sleep(8.0)
                await asyncio.sleep(4.0)
        finally:
            await ex.close()

    async def _run_direct_rest_loop(self, meta: ExchangeMeta) -> None:
        ex_id = meta.id
        h = self.health[ex_id]
        h.engine = "direct_rest"
        if not meta.public_ticker_url:
            h.status = "disabled"
            await asyncio.sleep(60)
            return

        timeout = aiohttp.ClientTimeout(total=15)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            while self._running:
                t0 = time.perf_counter()
                try:
                    async with session.get(
                        meta.public_ticker_url,
                        headers={"User-Agent": "SpreadDesk-ArbitrageScanner/1.0"},
                    ) as resp:
                        if resp.status != 200:
                            raise RuntimeError(f"HTTP {resp.status}")
                        data = await resp.json(content_type=None)
                    latency = (time.perf_counter() - t0) * 1000.0
                    self._ingest_direct_tickers(ex_id, data)
                    h.api_connected = True
                    h.ws_connected = False
                    h.status = "connected"
                    h.latency_ms = round(latency, 1)
                    h.ticker_count = len(self.tickers[ex_id])
                    self._heartbeats[ex_id] = time.time()
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    h.api_connected = False
                    h.status = "error"
                    self.record_error(ex_id, "rest", str(exc))
                    await asyncio.sleep(8.0)
                await asyncio.sleep(4.0)

    def _ingest_ccxt_tickers(self, ex_id: str, raw_tickers: Dict[str, Any]) -> int:
        if not isinstance(raw_tickers, dict):
            return 0
        now_ms = int(time.time() * 1000)
        store = self.tickers[ex_id]
        added = 0
        for sym, t in raw_tickers.items():
            if "/" not in sym or ":" in sym:  # Spot only, skip swaps/futures
                continue
            base, quote = sym.split("/", 1)
            if quote not in ("USDT", "USDC", "USD"):
                continue
            bid = float(t.get("bid") or t.get("last") or 0)
            ask = float(t.get("ask") or t.get("last") or 0)
            last = float(t.get("last") or bid or ask or 0)
            if bid <= 0 or ask <= 0 or ask < bid * 0.5:
                continue
            qvol = float(t.get("quoteVolume") or 0)
            if qvol == 0 and t.get("baseVolume") and last:
                qvol = float(t["baseVolume"]) * last
            store[sym] = TickerData(
                exchange=ex_id,
                symbol=sym,
                base=base.upper(),
                quote=quote.upper(),
                bid=bid,
                ask=ask,
                last=last,
                quote_volume_24h=qvol,
                bid_volume=float(t.get("bidVolume") or 0),
                ask_volume=float(t.get("askVolume") or 0),
                timestamp_ms=int(t.get("timestamp") or now_ms),
            )
            added += 1
        return added

    def _ingest_direct_tickers(self, ex_id: str, data: Any) -> int:
        now_ms = int(time.time() * 1000)
        store = self.tickers[ex_id]
        added = 0

        def _put(base: str, quote: str, bid: float, ask: float, last: float, qvol: float = 0.0) -> None:
            nonlocal added
            q = quote.upper()
            b = base.upper()
            if q not in ("USDT", "USDC", "USD") or bid <= 0 or ask <= 0:
                return
            sym = f"{b}/{q}"
            store[sym] = TickerData(
                exchange=ex_id, symbol=sym, base=b, quote=q,
                bid=bid, ask=ask, last=last or bid, quote_volume_24h=qvol,
                timestamp_ms=now_ms,
            )
            added += 1

        if ex_id == "coinex":
            for item in data.get("data", []):
                mkt = str(item.get("market", ""))
                for q in ("USDT", "USDC"):
                    if mkt.endswith(q) and len(mkt) > len(q):
                        last = float(item.get("last") or 0)
                        _put(mkt[:-len(q)], q, last, last, last, float(item.get("value") or 0))
                        break

        elif ex_id == "bitmart":
            for row in data.get("data", []):
                # v3 tickers: [symbol, last, v_24h, qv_24h, open, high, low, fluc, bid_px, bid_sz, ask_px, ask_sz, ts]
                if isinstance(row, list) and len(row) >= 11:
                    parts = str(row[0]).split("_")
                    if len(parts) == 2:
                        last = float(row[1] or 0)
                        bid = float(row[8] or last)
                        ask = float(row[10] or last)
                        _put(parts[0], parts[1], bid, ask, last, float(row[3] or 0))

        elif ex_id == "ascendex":
            for item in data.get("data", []):
                sym = str(item.get("symbol", ""))
                if "/" in sym:
                    b, q = sym.split("/", 1)
                    bid_arr = item.get("bid") or [0]
                    ask_arr = item.get("ask") or [0]
                    last = float(item.get("close") or 0)
                    bid = float(bid_arr[0] or last)
                    ask = float(ask_arr[0] or last)
                    _put(b, q, bid, ask, last, float(item.get("volume") or 0) * last)

        elif ex_id == "coincatch":
            for item in data.get("data", []):
                sym = str(item.get("symbol", ""))
                for q in ("USDT", "USDC"):
                    if sym.endswith(q) and len(sym) > len(q):
                        last = float(item.get("close") or 0)
                        bid = float(item.get("buyOne") or last)
                        ask = float(item.get("sellOne") or last)
                        _put(sym[:-len(q)], q, bid, ask, last, float(item.get("usdtVol") or 0))
                        break

        elif ex_id == "exmo":
            if isinstance(data, dict):
                for sym, item in data.items():
                    if "_" in sym and isinstance(item, dict):
                        b, q = sym.split("_", 1)
                        _put(
                            b, q,
                            float(item.get("buy_price") or 0),
                            float(item.get("sell_price") or 0),
                            float(item.get("last_trade") or 0),
                            float(item.get("vol_curr") or 0),
                        )
        return added

    async def fetch_l2_orderbook(self, ex_id: str, symbol: str, limit: int = 15) -> Dict[str, Any]:
        """On-demand live L2 order book fetch for the 📖 L2 inspection modal."""
        meta = PUBLIC_EXCHANGES.get(ex_id)
        if not meta or not meta.ccxt_id:
            t = self.tickers.get(ex_id, {}).get(symbol)
            if not t:
                return {"exchange": ex_id, "symbol": symbol, "bids": [], "asks": [], "source": "unavailable"}
            return {
                "exchange": ex_id,
                "symbol": symbol,
                "bids": [[t.bid, max(t.bid_volume, 100.0 / max(t.bid, 1e-9))]],
                "asks": [[t.ask, max(t.ask_volume, 100.0 / max(t.ask, 1e-9))]],
                "source": "ticker_top",
            }
        cls = getattr(ccxt_async, meta.ccxt_id, None)
        ex = cls({"enableRateLimit": True, "timeout": 10000})
        try:
            ob = await asyncio.wait_for(ex.fetch_order_book(symbol, limit=limit), timeout=10.0)
            return {
                "exchange": ex_id,
                "symbol": symbol,
                "bids": ob.get("bids", [])[:limit],
                "asks": ob.get("asks", [])[:limit],
                "timestamp": ob.get("timestamp"),
                "source": "ccxt_l2",
            }
        except Exception as exc:
            return {"exchange": ex_id, "symbol": symbol, "bids": [], "asks": [], "error": str(exc)}
        finally:
            await ex.close()

    def get_health_snapshot(self, buy_set: set[str], sell_set: set[str]) -> Dict[str, Any]:
        now = time.time()
        items: List[ExchangeHealthStatus] = []
        ws_up = 0
        api_up = 0
        err_ex = 0
        for ex_id, h in self.health.items():
            h.enabled_buy = ex_id in buy_set
            h.enabled_sell = ex_id in sell_set
            h.wallet_coins_count = self.wallet_poller.get_wallet_count(ex_id)
            h.wallet_last_sync_sec = self.wallet_poller.get_last_sync_age(ex_id)
            hb = self._heartbeats.get(ex_id)
            h.last_heartbeat_sec = int(now - hb) if hb else None
            if h.ws_connected:
                ws_up += 1
            if h.api_connected:
                api_up += 1
            if h.status == "error":
                err_ex += 1
            items.append(h)

        return {
            "uptime_sec": int(now - self.started_at),
            "ccxt_version": ccxt.__version__,
            "ccxt_pro_bundled": True,
            "total_exchanges": len(items),
            "ws_connected_count": ws_up,
            "api_connected_count": api_up,
            "error_exchange_count": err_ex,
            "exchanges": [i.model_dump() for i in items],
            "recent_errors": [e.model_dump() for e in list(self.errors)[:60]],
        }
