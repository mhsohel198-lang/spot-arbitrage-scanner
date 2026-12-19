"""FastAPI Entrypoint — REST API + Real-Time WebSocket Broadcast Gateway."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Set

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.analytics.analytics_store import AnalyticsStore
from app.core.models import ArbitrageOpportunity, ScannerConfig
from app.engine.arbitrage_engine import ArbitrageEngine
from app.exchanges.connector_manager import ExchangeConnectorManager
from app.exchanges.phase2_api_exchanges import PHASE2_API_EXCHANGES, PHASE2_ENABLED
from app.exchanges.registry import PUBLIC_EXCHANGES, get_all_public_exchange_ids
from app.exchanges.wallet_poller import PublicWalletPoller

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("scanner_api")

CONFIG_PATH = "data/config.json"

FEED_INTERVAL_SEC: Dict[str, float] = {
    "live": 2.0,
    "5s": 5.0,
    "15s": 15.0,
    "30s": 30.0,
    "1m": 60.0,
    "2m": 120.0,
    "5m": 300.0,
    "10m": 600.0,
    "manual": 0.0,
}


class ScannerState:
    def __init__(self) -> None:
        self.config: ScannerConfig = self._load_config()
        self.wallet_poller = PublicWalletPoller(poll_interval_sec=180)
        self.connectors = ExchangeConnectorManager(self.wallet_poller)
        self.wallet_poller.on_error = self.connectors.record_error
        self.engine = ArbitrageEngine(self.connectors, self.wallet_poller)
        self.analytics = AnalyticsStore("data/analytics.db")

        self.latest_opportunities: List[ArbitrageOpportunity] = []
        self.latest_stats: Dict[str, int] = {
            "collisions_count": 0,
            "paused_wallets_count": 0,
            "total_opportunities": 0,
        }
        self.last_scan_ts: float = time.time()
        self.ws_clients: Set[WebSocket] = set()
        self._scan_task: asyncio.Task | None = None
        self._running = False

    def _load_config(self) -> ScannerConfig:
        all_ids = get_all_public_exchange_ids()
        if os.path.exists(CONFIG_PATH):
            try:
                with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                cfg = ScannerConfig(**raw)
                # Ensure only valid Phase 1 IDs remain
                valid = set(all_ids)
                cfg.buy_exchanges = [x for x in cfg.buy_exchanges if x in valid]
                cfg.sell_exchanges = [x for x in cfg.sell_exchanges if x in valid]
                return cfg
            except Exception as exc:
                logger.warning("Failed to load config.json, using defaults: %s", exc)
        return ScannerConfig(buy_exchanges=list(all_ids), sell_exchanges=list(all_ids))

    def save_config(self) -> None:
        os.makedirs(os.path.dirname(CONFIG_PATH) or ".", exist_ok=True)
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(self.config.model_dump(), f, indent=2)

    async def start(self) -> None:
        self._running = True
        await self.analytics.init()
        await self.wallet_poller.start()
        await self.connectors.start()
        self._scan_task = asyncio.create_task(self._scan_loop(), name="arbitrage_scan_loop")

    async def stop(self) -> None:
        self._running = False
        if self._scan_task:
            self._scan_task.cancel()
        await self.connectors.stop()
        await self.wallet_poller.stop()

    async def run_scan_once(self, broadcast: bool = True) -> Dict[str, Any]:
        opps, stats = self.engine.scan(self.config)
        self.latest_opportunities = opps
        self.latest_stats = stats
        self.last_scan_ts = time.time()
        await self.analytics.record_opportunities(opps)

        payload = {
            "type": "scan_update",
            "timestamp": self.last_scan_ts,
            "stats": stats,
            "opportunities": [o.model_dump() for o in opps],
        }
        if broadcast and self.ws_clients:
            await self._broadcast(payload)
        return payload

    async def _scan_loop(self) -> None:
        last_broadcast = 0.0
        while self._running:
            try:
                if self.config.running:
                    mode = self.config.feed_mode
                    interval = FEED_INTERVAL_SEC.get(mode, 2.0)
                    now = time.time()
                    # Always compute & log analytics every 5s in background even on manual mode
                    if mode == "manual":
                        if (now - self.last_scan_ts) >= 10.0:
                            await self.run_scan_once(broadcast=False)
                    elif (now - last_broadcast) >= interval:
                        await self.run_scan_once(broadcast=True)
                        last_broadcast = now
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("Scan loop error (auto-recovering): %s", exc)
            await asyncio.sleep(1.0)

    async def _broadcast(self, message: Dict[str, Any]) -> None:
        dead: List[WebSocket] = []
        text = json.dumps(message)
        for ws in list(self.ws_clients):
            try:
                await ws.send_text(text)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.ws_clients.discard(ws)


state = ScannerState()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await state.start()
    yield
    await state.stop()


app = FastAPI(
    title="SpreadDesk — 24/7 Spot Arbitrage Scanner",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/healthz")
async def healthz() -> Dict[str, Any]:
    return {"status": "ok", "uptime_sec": int(time.time() - state.connectors.started_at)}


@app.get("/api/exchanges")
async def list_exchanges() -> Dict[str, Any]:
    active = [
        {
            "id": m.id,
            "name": m.name,
            "code": m.code,
            "ws_supported": m.ws_supported,
            "taker_fee_pct": round(m.taker_fee * 100, 3),
            "wallet_api_type": m.wallet_api_type,
            "notes": m.notes,
        }
        for m in PUBLIC_EXCHANGES.values()
    ]
    return {
        "phase1_public_exchanges": active,
        "phase2_api_exchanges_enabled": PHASE2_ENABLED,
        "phase2_locked_exchanges": list(PHASE2_API_EXCHANGES.keys()),
    }


@app.get("/api/config")
async def get_config() -> ScannerConfig:
    return state.config


@app.put("/api/config")
async def update_config(cfg: ScannerConfig) -> Dict[str, Any]:
    valid = set(PUBLIC_EXCHANGES.keys())
    cfg.buy_exchanges = [x for x in cfg.buy_exchanges if x in valid]
    cfg.sell_exchanges = [x for x in cfg.sell_exchanges if x in valid]
    state.config = cfg
    state.save_config()
    payload = await state.run_scan_once(broadcast=True)
    return {"config": state.config.model_dump(), "scan": payload}


@app.post("/api/scan/refresh")
async def manual_refresh() -> Dict[str, Any]:
    return await state.run_scan_once(broadcast=True)


@app.get("/api/opportunities")
async def get_opportunities() -> Dict[str, Any]:
    return {
        "timestamp": state.last_scan_ts,
        "stats": state.latest_stats,
        "opportunities": [o.model_dump() for o in state.latest_opportunities],
    }


@app.get("/api/orderbook/{exchange_id}/{base}/{quote}")
async def get_orderbook(exchange_id: str, base: str, quote: str) -> Dict[str, Any]:
    if exchange_id not in PUBLIC_EXCHANGES:
        raise HTTPException(status_code=404, detail="Exchange not in active Phase 1 registry")
    symbol = f"{base.upper()}/{quote.upper()}"
    return await state.connectors.fetch_l2_orderbook(exchange_id, symbol)


@app.get("/api/analytics")
async def get_analytics() -> Dict[str, Any]:
    return await state.analytics.get_24h_summary()


@app.get("/api/health")
async def get_scanner_health() -> Dict[str, Any]:
    return state.connectors.get_health_snapshot(
        set(state.config.buy_exchanges),
        set(state.config.sell_exchanges),
    )


@app.post("/api/health/restart/{exchange_id}")
async def restart_exchange_worker(exchange_id: str) -> Dict[str, Any]:
    ok = await state.connectors.restart_exchange(exchange_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Unknown exchange")
    return {"restarted": exchange_id}


@app.websocket("/ws/stream")
async def ws_stream(ws: WebSocket) -> None:
    await ws.accept()
    state.ws_clients.add(ws)
    try:
        # Send immediate initial snapshot
        await ws.send_text(
            json.dumps(
                {
                    "type": "scan_update",
                    "timestamp": state.last_scan_ts,
                    "stats": state.latest_stats,
                    "opportunities": [o.model_dump() for o in state.latest_opportunities],
                }
            )
        )
        while True:
            # Keep alive; client can send "ping" or "refresh"
            msg = await ws.receive_text()
            if msg == "refresh":
                await state.run_scan_once(broadcast=True)
            elif msg == "ping":
                await ws.send_text(json.dumps({"type": "pong", "ts": time.time()}))
    except WebSocketDisconnect:
        state.ws_clients.discard(ws)
    except Exception:
        state.ws_clients.discard(ws)
