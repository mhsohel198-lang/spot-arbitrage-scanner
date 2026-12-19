"""Core Pydantic models and runtime configuration for the Spot Arbitrage Scanner."""
from __future__ import annotations

import time
from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


FeedMode = Literal[
    "live", "5s", "15s", "30s", "1m", "2m", "5m", "10m", "manual"
]
AntiSpoofLevel = Literal["off", "L2+", "L3+", "L4"]


class ScannerConfig(BaseModel):
    """User-editable scanner setup shown at the top of the Spot Scanner drawer."""
    running: bool = True
    feed_mode: FeedMode = "live"

    # Buy / Sell exchange selection (empty list = none, populated = enabled)
    buy_exchanges: List[str] = Field(default_factory=list)
    sell_exchanges: List[str] = Field(default_factory=list)

    # Filter & safety toggles matching setting_image.jpg
    hide_collisions: bool = True
    open_wallets_only: bool = True
    include_transfer_fee: bool = True
    filter_transit_risk: bool = False
    break_even_met: bool = False
    hide_thin_books: bool = False
    strict_same_chain: bool = False
    anti_spoof: AntiSpoofLevel = "off"
    alerts_enabled: bool = False

    # Numeric thresholds
    min_net_pct: float = 0.20
    max_spread_pct: float = 50.0
    trade_size_usd: float = 1000.0
    quote_currencies: List[str] = Field(default_factory=lambda: ["USDT", "USDC"])

    # UI actions persistence
    pinned_ids: List[str] = Field(default_factory=list)
    blacklisted_pairs: List[str] = Field(default_factory=list)


class TickerData(BaseModel):
    exchange: str
    symbol: str          # e.g. "BTC/USDT"
    base: str            # e.g. "BTC"
    quote: str           # e.g. "USDT"
    bid: float
    ask: float
    last: float
    quote_volume_24h: float = 0.0
    bid_volume: float = 0.0
    ask_volume: float = 0.0
    timestamp_ms: int = Field(default_factory=lambda: int(time.time() * 1000))


class NetworkStatus(BaseModel):
    network: str
    deposit_enabled: Optional[bool] = None
    withdraw_enabled: Optional[bool] = None
    withdraw_fee: Optional[float] = None
    min_withdraw: Optional[float] = None
    contract_address: Optional[str] = None
    confirmations: Optional[int] = None


class CoinWalletStatus(BaseModel):
    exchange: str
    coin: str
    deposit_enabled: Optional[bool] = None
    withdraw_enabled: Optional[bool] = None
    networks: Dict[str, NetworkStatus] = Field(default_factory=dict)
    source: str = "public_api"   # "public_api" | "ccxt" | "unverified"
    updated_at: float = Field(default_factory=time.time)


class ArbitrageOpportunity(BaseModel):
    id: str                       # "{symbol}|{buy_ex}|{sell_ex}"
    pair: str                     # "SONIC/USDT"
    base: str
    quote: str
    buy_exchange: str
    buy_code: str
    buy_url: str
    sell_exchange: str
    sell_code: str
    sell_url: str

    # Wallet badges: "Open" | "Closed" | "Check" | "Key"
    buy_withdraw_status: str = "Check"
    buy_deposit_status: str = "Check"
    sell_withdraw_status: str = "Check"
    sell_deposit_status: str = "Check"
    shared_chains: List[str] = Field(default_factory=list)
    best_chain: Optional[str] = None
    strict_chain_match: bool = False

    # Prices & freshness
    buy_price: float
    sell_price: float
    buy_age_sec: int
    sell_age_sec: int

    # Spreads & fees
    gross_pct: float
    net_pct: float
    break_even_pct: float
    trend: Literal["up", "down", "flat"] = "flat"
    taker_fee_pct: float
    transfer_fee_usd: float

    # Profit & depth tiers ($50 / $100 Cap + configured size)
    net_profit_usd: float
    book_depth_label: Literal["Deep", "Medium", "Thin"] = "Medium"
    cap_50_value: float
    cap_100_value: float
    est_liquidity_usd: float

    # Risk flags
    is_collision: bool = False
    collision_reason: Optional[str] = None
    is_outlier: bool = False
    outlier_label: Optional[str] = None
    transit_risk: Literal["low", "medium", "high"] = "low"
    anti_spoof_score: Literal["L1", "L2+", "L3+", "L4"] = "L2+"
    detected_at: float = Field(default_factory=time.time)


class ExchangeErrorEvent(BaseModel):
    timestamp: float
    exchange: str
    layer: Literal["ws", "rest", "wallet", "ccxt", "watchdog"]
    message: str


class ExchangeHealthStatus(BaseModel):
    exchange: str
    name: str
    code: str
    phase: Literal["no_api_public", "api_key_phase2"] = "no_api_public"
    enabled_buy: bool = True
    enabled_sell: bool = True
    engine: Literal["ccxt.pro", "ccxt", "direct_rest"] = "ccxt"
    ws_supported: bool = False
    ws_connected: bool = False
    api_connected: bool = False
    ccxt_available: bool = False
    ccxt_pro_available: bool = False
    status: Literal["connected", "rest_fallback", "reconnecting", "error", "disabled"] = "reconnecting"
    latency_ms: Optional[float] = None
    ticker_count: int = 0
    wallet_coins_count: int = 0
    wallet_last_sync_sec: Optional[int] = None
    reconnect_count: int = 0
    error_count: int = 0
    last_error: Optional[str] = None
    last_heartbeat_sec: Optional[int] = None
