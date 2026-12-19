"""Public Deposit/Withdraw & Network Status Poller (Zero API Keys Required).

Periodically fetches live currency & chain status from each exchange's public
endpoint (or ccxt public fetch_currencies) and normalizes chain names so the
Arbitrage Engine can verify Open Wallets and Strict Same-Chain matches.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Callable, Dict, Optional

import aiohttp
import ccxt.async_support as ccxt_async

from app.core.models import CoinWalletStatus, NetworkStatus
from app.exchanges.registry import PUBLIC_EXCHANGES, ExchangeMeta

logger = logging.getLogger("wallet_poller")

# Normalize heterogeneous exchange network names into canonical chain IDs
CHAIN_ALIASES: Dict[str, str] = {
    "ETH": "ERC20", "ETHEREUM": "ERC20", "ERC20": "ERC20", "ERC-20": "ERC20",
    "TRX": "TRC20", "TRON": "TRC20", "TRC20": "TRC20", "TRC-20": "TRC20",
    "BSC": "BEP20", "BNB": "BEP20", "BEP20": "BEP20", "BEP-20": "BEP20", "BSC(BEP20)": "BEP20",
    "SOL": "SOL", "SOLANA": "SOL", "SPL": "SOL",
    "MATIC": "POLYGON", "POLYGON": "POLYGON", "POL": "POLYGON",
    "ARB": "ARBITRUM", "ARBITRUM": "ARBITRUM", "ARBITRUMONE": "ARBITRUM", "ARBEVM": "ARBITRUM",
    "OP": "OPTIMISM", "OPTIMISM": "OPTIMISM", "OPT": "OPTIMISM",
    "BASE": "BASE", "BASEEVM": "BASE",
    "AVAX": "AVAXC", "AVAXC": "AVAXC", "AVAX-C": "AVAXC", "AVALANCHE": "AVAXC",
    "BTC": "BTC", "BITCOIN": "BTC",
    "TON": "TON", "TONCOIN": "TON",
    "SUI": "SUI",
    "APT": "APTOS", "APTOS": "APTOS",
    "NEAR": "NEAR",
    "FTM": "FANTOM", "FANTOM": "FANTOM",
    "XRP": "XRP", "RIPPLE": "XRP",
    "LTC": "LTC", "LITECOIN": "LTC",
    "DOGE": "DOGE",
    "ADA": "CARDANO", "CARDANO": "CARDANO",
    "DOT": "POLKADOT", "POLKADOT": "POLKADOT",
    "ATOM": "COSMOS", "COSMOS": "COSMOS",
    "KCC": "KCC",
}


def normalize_chain(raw: Optional[str]) -> str:
    if not raw:
        return "NATIVE"
    cleaned = raw.upper().replace(" ", "").replace("_", "").replace("NETWORK", "").strip()
    return CHAIN_ALIASES.get(cleaned, cleaned)


def _to_bool(val: Any) -> Optional[bool]:
    if val is None:
        return None
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return bool(val)
    if isinstance(val, str):
        v = val.strip().lower()
        if v in ("true", "1", "yes", "open", "online", "enabled", "active", "allowed"):
            return True
        if v in ("false", "0", "no", "closed", "offline", "disabled", "suspended", "paused", "delisted"):
            return False
    return None


def _to_float(val: Any) -> Optional[float]:
    try:
        return float(val) if val is not None and val != "" else None
    except (ValueError, TypeError):
        return None


class PublicWalletPoller:
    """Fetches & caches live Deposit/Withdraw status across all Phase 1 exchanges."""

    def __init__(
        self,
        on_error: Optional[Callable[[str, str, str], None]] = None,
        poll_interval_sec: int = 180,
    ) -> None:
        # wallets[exchange_id][COIN_UPPER] = CoinWalletStatus
        self.wallets: Dict[str, Dict[str, CoinWalletStatus]] = {}
        self.last_sync: Dict[str, float] = {}
        self.on_error = on_error
        self.poll_interval_sec = poll_interval_sec
        self._running = False
        self._task: Optional[asyncio.Task] = None

    def get_wallet(self, exchange_id: str, coin: str) -> Optional[CoinWalletStatus]:
        return self.wallets.get(exchange_id, {}).get(coin.upper())

    def count_paused_wallets(self) -> int:
        paused = 0
        for ex_map in self.wallets.values():
            for cw in ex_map.values():
                if cw.deposit_enabled is False or cw.withdraw_enabled is False:
                    paused += 1
        return paused

    def get_wallet_count(self, exchange_id: str) -> int:
        return len(self.wallets.get(exchange_id, {}))

    def get_last_sync_age(self, exchange_id: str) -> Optional[int]:
        ts = self.last_sync.get(exchange_id)
        return int(time.time() - ts) if ts else None

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._task = asyncio.create_task(self._loop(), name="public_wallet_poller")

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _loop(self) -> None:
        while self._running:
            try:
                await self.poll_all_once()
            except Exception as exc:
                logger.warning("Wallet poller cycle error: %s", exc)
            await asyncio.sleep(self.poll_interval_sec)

    async def poll_all_once(self) -> None:
        timeout = aiohttp.ClientTimeout(total=15)
        connector = aiohttp.TCPConnector(limit=20, ssl=False)
        async with aiohttp.ClientSession(timeout=timeout, connector=connector) as session:
            sem = asyncio.Semaphore(6)

            async def _guarded(meta: ExchangeMeta) -> None:
                async with sem:
                    await self.poll_exchange(session, meta)

            tasks = [
                _guarded(meta)
                for meta in PUBLIC_EXCHANGES.values()
                if meta.wallet_api_type != "check_only"
            ]
            await asyncio.gather(*tasks, return_exceptions=True)

    async def poll_exchange(self, session: aiohttp.ClientSession, meta: ExchangeMeta) -> None:
        try:
            parsed: Dict[str, CoinWalletStatus] = {}
            if meta.wallet_api_type == "direct_public" and meta.wallet_endpoint:
                parsed = await self._fetch_direct_public(session, meta)
            if not parsed and meta.ccxt_id:
                parsed = await self._fetch_ccxt_public(meta)

            if parsed:
                self.wallets[meta.id] = parsed
                self.last_sync[meta.id] = time.time()
        except Exception as exc:
            if self.on_error:
                self.on_error(meta.id, "wallet", f"Wallet poll failed: {str(exc)[:180]}")

    async def _fetch_ccxt_public(self, meta: ExchangeMeta) -> Dict[str, CoinWalletStatus]:
        cls = getattr(ccxt_async, meta.ccxt_id or "", None)
        if not cls:
            return {}
        ex = cls({"enableRateLimit": True, "timeout": 12000})
        try:
            currencies = await ex.fetch_currencies()
            if not isinstance(currencies, dict):
                return {}
            result: Dict[str, CoinWalletStatus] = {}
            for code, info in currencies.items():
                if not isinstance(info, dict):
                    continue
                coin = code.upper()
                dep = _to_bool(info.get("deposit"))
                wdr = _to_bool(info.get("withdraw"))
                networks: Dict[str, NetworkStatus] = {}
                raw_nets = info.get("networks") or {}
                if isinstance(raw_nets, dict):
                    for net_name, net_info in raw_nets.items():
                        if not isinstance(net_info, dict):
                            continue
                        norm = normalize_chain(net_name)
                        networks[norm] = NetworkStatus(
                            network=norm,
                            deposit_enabled=_to_bool(net_info.get("deposit")),
                            withdraw_enabled=_to_bool(net_info.get("withdraw")),
                            withdraw_fee=_to_float(net_info.get("fee")),
                        )
                result[coin] = CoinWalletStatus(
                    exchange=meta.id,
                    coin=coin,
                    deposit_enabled=dep,
                    withdraw_enabled=wdr,
                    networks=networks,
                    source="ccxt",
                )
            return result
        finally:
            await ex.close()

    async def _fetch_direct_public(
        self, session: aiohttp.ClientSession, meta: ExchangeMeta
    ) -> Dict[str, CoinWalletStatus]:
        headers = {"User-Agent": "SpreadDesk-ArbitrageScanner/1.0"}
        async with session.get(meta.wallet_endpoint, headers=headers) as resp:
            if resp.status != 200:
                raise RuntimeError(f"HTTP {resp.status} from {meta.wallet_endpoint}")
            data = await resp.json(content_type=None)

        ex_id = meta.id
        out: Dict[str, CoinWalletStatus] = {}

        if ex_id == "kucoin":
            for item in data.get("data", []):
                coin = str(item.get("currency", "")).upper()
                if not coin:
                    continue
                nets: Dict[str, NetworkStatus] = {}
                any_d, any_w = False, False
                for ch in item.get("chains") or []:
                    norm = normalize_chain(ch.get("chainName") or ch.get("chainId"))
                    d = _to_bool(ch.get("isDepositEnabled"))
                    w = _to_bool(ch.get("isWithdrawEnabled"))
                    any_d = any_d or (d is True)
                    any_w = any_w or (w is True)
                    nets[norm] = NetworkStatus(
                        network=norm,
                        deposit_enabled=d,
                        withdraw_enabled=w,
                        withdraw_fee=_to_float(ch.get("withdrawalMinFee")),
                        contract_address=ch.get("contractAddress") or None,
                    )
                out[coin] = CoinWalletStatus(
                    exchange=ex_id, coin=coin,
                    deposit_enabled=any_d if nets else None,
                    withdraw_enabled=any_w if nets else None,
                    networks=nets,
                )

        elif ex_id == "bitget":
            for item in data.get("data", []):
                coin = str(item.get("coin", "")).upper()
                if not coin:
                    continue
                nets = {}
                any_d, any_w = False, False
                for ch in item.get("chains") or []:
                    norm = normalize_chain(ch.get("chain"))
                    d = _to_bool(ch.get("rechargeable"))
                    w = _to_bool(ch.get("withdrawable"))
                    any_d = any_d or (d is True)
                    any_w = any_w or (w is True)
                    nets[norm] = NetworkStatus(
                        network=norm,
                        deposit_enabled=d,
                        withdraw_enabled=w,
                        withdraw_fee=_to_float(ch.get("withdrawFee")),
                        contract_address=ch.get("contractAddress") or None,
                    )
                out[coin] = CoinWalletStatus(
                    exchange=ex_id, coin=coin,
                    deposit_enabled=any_d if nets else None,
                    withdraw_enabled=any_w if nets else None,
                    networks=nets,
                )

        elif ex_id == "gate":
            if isinstance(data, list):
                for item in data:
                    raw_curr = str(item.get("currency", "")).upper()
                    coin = raw_curr.split("_")[0]
                    if not coin:
                        continue
                    d = not bool(item.get("deposit_disabled", False))
                    w = not bool(item.get("withdraw_disabled", False))
                    norm = normalize_chain(item.get("chain") or coin)
                    cw = out.get(coin) or CoinWalletStatus(
                        exchange=ex_id, coin=coin, deposit_enabled=False, withdraw_enabled=False
                    )
                    cw.networks[norm] = NetworkStatus(network=norm, deposit_enabled=d, withdraw_enabled=w)
                    cw.deposit_enabled = bool(cw.deposit_enabled) or d
                    cw.withdraw_enabled = bool(cw.withdraw_enabled) or w
                    out[coin] = cw

        elif ex_id == "htx":
            for item in data.get("data", []):
                coin = str(item.get("currency", "")).upper()
                if not coin:
                    continue
                nets = {}
                any_d, any_w = False, False
                for ch in item.get("chains") or []:
                    norm = normalize_chain(ch.get("displayName") or ch.get("chain"))
                    d = ch.get("depositStatus") == "allowed"
                    w = ch.get("withdrawStatus") == "allowed"
                    any_d = any_d or d
                    any_w = any_w or w
                    nets[norm] = NetworkStatus(
                        network=norm,
                        deposit_enabled=d,
                        withdraw_enabled=w,
                        withdraw_fee=_to_float(ch.get("transactFeeWithdraw")),
                    )
                out[coin] = CoinWalletStatus(
                    exchange=ex_id, coin=coin,
                    deposit_enabled=any_d if nets else None,
                    withdraw_enabled=any_w if nets else None,
                    networks=nets,
                )

        elif ex_id == "kraken":
            for _, info in (data.get("result") or {}).items():
                coin = str(info.get("altname", "")).upper()
                if not coin:
                    continue
                st = str(info.get("status", "")).lower()
                d = st in ("enabled", "deposit_only")
                w = st in ("enabled", "withdrawal_only")
                out[coin] = CoinWalletStatus(exchange=ex_id, coin=coin, deposit_enabled=d, withdraw_enabled=w)

        elif ex_id == "coinbaseexchange":
            if isinstance(data, list):
                for item in data:
                    coin = str(item.get("id", "")).upper()
                    if not coin:
                        continue
                    online = str(item.get("status", "")).lower() == "online"
                    out[coin] = CoinWalletStatus(
                        exchange=ex_id, coin=coin, deposit_enabled=online, withdraw_enabled=online
                    )

        elif ex_id == "bitfinex":
            # [[ [coin, dep_status, wdr_status, ...], ... ]]
            rows = data[0] if isinstance(data, list) and data else []
            for row in rows:
                if isinstance(row, list) and len(row) >= 3:
                    coin = str(row[0]).upper()
                    d = row[1] == 1
                    w = row[2] == 1
                    out[coin] = CoinWalletStatus(exchange=ex_id, coin=coin, deposit_enabled=d, withdraw_enabled=w)

        elif ex_id == "bitstamp":
            if isinstance(data, list):
                for item in data:
                    coin = str(item.get("currency", "")).upper()
                    if not coin:
                        continue
                    d = str(item.get("deposit", "")).upper() == "ENABLED"
                    w = str(item.get("withdrawal", "")).upper() == "ENABLED"
                    out[coin] = CoinWalletStatus(exchange=ex_id, coin=coin, deposit_enabled=d, withdraw_enabled=w)

        elif ex_id == "coinex":
            for item in data.get("data", []):
                asset = item.get("asset") or {}
                coin = str(asset.get("ccy", "")).upper()
                if not coin:
                    continue
                nets = {}
                for ch in item.get("chains") or []:
                    norm = normalize_chain(ch.get("chain"))
                    nets[norm] = NetworkStatus(
                        network=norm,
                        deposit_enabled=_to_bool(ch.get("deposit_enabled")),
                        withdraw_enabled=_to_bool(ch.get("withdraw_enabled")),
                        withdraw_fee=_to_float(ch.get("withdrawal_fee")),
                    )
                out[coin] = CoinWalletStatus(
                    exchange=ex_id, coin=coin,
                    deposit_enabled=_to_bool(asset.get("deposit_enabled")),
                    withdraw_enabled=_to_bool(asset.get("withdraw_enabled")),
                    networks=nets,
                )

        elif ex_id == "woo":
            for item in data.get("rows", []):
                coin = str(item.get("token", "")).upper()
                if not coin:
                    continue
                norm = normalize_chain(item.get("network"))
                d = _to_bool(item.get("can_deposit"))
                w = _to_bool(item.get("can_withdraw"))
                cw = out.get(coin) or CoinWalletStatus(
                    exchange=ex_id, coin=coin, deposit_enabled=False, withdraw_enabled=False
                )
                cw.networks[norm] = NetworkStatus(
                    network=norm, deposit_enabled=d, withdraw_enabled=w,
                    withdraw_fee=_to_float(item.get("withdraw_fee")),
                )
                cw.deposit_enabled = bool(cw.deposit_enabled) or (d is True)
                cw.withdraw_enabled = bool(cw.withdraw_enabled) or (w is True)
                out[coin] = cw

        elif ex_id == "whitebit":
            if isinstance(data, dict):
                for coin_key, info in data.items():
                    if not isinstance(info, dict):
                        continue
                    coin = coin_key.upper()
                    d = _to_bool(info.get("can_deposit"))
                    w = _to_bool(info.get("can_withdraw"))
                    nets = {}
                    for net_name in (info.get("networks") or {}).get("deposits", []):
                        norm = normalize_chain(net_name)
                        nets[norm] = NetworkStatus(network=norm, deposit_enabled=True, withdraw_enabled=False)
                    for net_name in (info.get("networks") or {}).get("withdraws", []):
                        norm = normalize_chain(net_name)
                        if norm in nets:
                            nets[norm].withdraw_enabled = True
                        else:
                            nets[norm] = NetworkStatus(network=norm, deposit_enabled=False, withdraw_enabled=True)
                    out[coin] = CoinWalletStatus(
                        exchange=ex_id, coin=coin, deposit_enabled=d, withdraw_enabled=w, networks=nets
                    )

        elif ex_id == "poloniex":
            if isinstance(data, list):
                for entry in data:
                    if not isinstance(entry, dict):
                        continue
                    for coin_key, info in entry.items():
                        coin = coin_key.upper()
                        d = str(info.get("walletDepositState", "")).upper() == "ENABLED"
                        w = str(info.get("walletWithdrawalState", "")).upper() == "ENABLED"
                        out[coin] = CoinWalletStatus(
                            exchange=ex_id, coin=coin, deposit_enabled=d, withdraw_enabled=w
                        )

        elif ex_id == "bitmart":
            for item in (data.get("data") or {}).get("currencies", []):
                coin = str(item.get("currency", "")).upper().split("-")[0]
                if not coin:
                    continue
                norm = normalize_chain(item.get("network") or coin)
                d = _to_bool(item.get("deposit_enabled"))
                w = _to_bool(item.get("withdraw_enabled"))
                cw = out.get(coin) or CoinWalletStatus(
                    exchange=ex_id, coin=coin, deposit_enabled=False, withdraw_enabled=False
                )
                cw.networks[norm] = NetworkStatus(
                    network=norm, deposit_enabled=d, withdraw_enabled=w,
                    withdraw_fee=_to_float(item.get("withdraw_minfee")),
                    contract_address=item.get("contract_address") or None,
                )
                cw.deposit_enabled = bool(cw.deposit_enabled) or (d is True)
                cw.withdraw_enabled = bool(cw.withdraw_enabled) or (w is True)
                out[coin] = cw

        elif ex_id == "xt":
            for item in data.get("result", []):
                coin = str(item.get("currency", "")).upper()
                if not coin:
                    continue
                nets = {}
                any_d, any_w = False, False
                for ch in item.get("supportChains") or []:
                    norm = normalize_chain(ch.get("chain"))
                    d = _to_bool(ch.get("depositEnabled"))
                    w = _to_bool(ch.get("withdrawEnabled"))
                    any_d = any_d or (d is True)
                    any_w = any_w or (w is True)
                    nets[norm] = NetworkStatus(
                        network=norm, deposit_enabled=d, withdraw_enabled=w,
                        withdraw_fee=_to_float(ch.get("withdrawFeeAmount")),
                        contract_address=ch.get("contract") or None,
                    )
                out[coin] = CoinWalletStatus(
                    exchange=ex_id, coin=coin,
                    deposit_enabled=any_d if nets else None,
                    withdraw_enabled=any_w if nets else None,
                    networks=nets,
                )

        elif ex_id == "ascendex":
            for item in data.get("data", []):
                coin = str(item.get("assetCode", "")).upper()
                if not coin:
                    continue
                nets = {}
                any_d, any_w = False, False
                for ch in item.get("blockChain") or []:
                    norm = normalize_chain(ch.get("chainName"))
                    d = _to_bool(ch.get("allowDeposit"))
                    w = _to_bool(ch.get("allowWithdraw"))
                    any_d = any_d or (d is True)
                    any_w = any_w or (w is True)
                    nets[norm] = NetworkStatus(
                        network=norm, deposit_enabled=d, withdraw_enabled=w,
                        withdraw_fee=_to_float(ch.get("withdrawFee")),
                    )
                out[coin] = CoinWalletStatus(
                    exchange=ex_id, coin=coin,
                    deposit_enabled=any_d if nets else None,
                    withdraw_enabled=any_w if nets else None,
                    networks=nets,
                )

        elif ex_id == "coincatch":
            for item in data.get("data", []):
                coin = str(item.get("coinName", "")).upper()
                if not coin:
                    continue
                nets = {}
                any_d, any_w = False, False
                for ch in item.get("chains") or []:
                    norm = normalize_chain(ch.get("chain"))
                    d = _to_bool(ch.get("rechargeable"))
                    w = _to_bool(ch.get("withdrawable"))
                    any_d = any_d or (d is True)
                    any_w = any_w or (w is True)
                    nets[norm] = NetworkStatus(
                        network=norm, deposit_enabled=d, withdraw_enabled=w,
                        withdraw_fee=_to_float(ch.get("withdrawFee")),
                    )
                out[coin] = CoinWalletStatus(
                    exchange=ex_id, coin=coin,
                    deposit_enabled=any_d if nets else None,
                    withdraw_enabled=any_w if nets else None,
                    networks=nets,
                )

        elif ex_id in ("hitbtc", "bequant"):
            if isinstance(data, dict):
                for coin_key, info in data.items():
                    coin = coin_key.upper()
                    nets = {}
                    any_d, any_w = False, False
                    for ch in info.get("networks") or []:
                        norm = normalize_chain(ch.get("protocol") or ch.get("network"))
                        d = _to_bool(ch.get("payin_enabled"))
                        w = _to_bool(ch.get("payout_enabled"))
                        any_d = any_d or (d is True)
                        any_w = any_w or (w is True)
                        nets[norm] = NetworkStatus(
                            network=norm, deposit_enabled=d, withdraw_enabled=w,
                            withdraw_fee=_to_float(ch.get("payout_fee")),
                            contract_address=ch.get("contract_address") or None,
                        )
                    out[coin] = CoinWalletStatus(
                        exchange=ex_id, coin=coin,
                        deposit_enabled=any_d if nets else None,
                        withdraw_enabled=any_w if nets else None,
                        networks=nets,
                    )

        elif ex_id == "bitvavo":
            if isinstance(data, list):
                for item in data:
                    coin = str(item.get("symbol", "")).upper()
                    if not coin:
                        continue
                    d = str(item.get("depositStatus", "")).upper() == "OK"
                    w = str(item.get("withdrawalStatus", "")).upper() == "OK"
                    out[coin] = CoinWalletStatus(
                        exchange=ex_id, coin=coin, deposit_enabled=d, withdraw_enabled=w
                    )

        elif ex_id == "exmo":
            if isinstance(data, dict):
                for coin_key, providers in data.items():
                    coin = coin_key.upper()
                    if not isinstance(providers, list):
                        continue
                    any_d = any(p.get("type") == "deposit" and p.get("enabled") for p in providers)
                    any_w = any(p.get("type") == "withdraw" and p.get("enabled") for p in providers)
                    out[coin] = CoinWalletStatus(
                        exchange=ex_id, coin=coin, deposit_enabled=any_d, withdraw_enabled=any_w
                    )

        return out
