"""Spot Arbitrage Computation Engine.

Handles:
- Buy × Sell exchange matrix filtering (independent buy/sell selection)
- Gross %, Net %, Break-Even %, Taker Fee, Transfer Fee calculation
- Ticker Collision & Outlier detection (median cross-exchange price check)
- Open Wallets & Strict Same-Chain verification
- Order Book Depth estimation ($50 / $100 Cap + Thin Book flag)
- Multi-tick Anti-Spoof scoring (L1 / L2+ / L3+ / L4)
"""
from __future__ import annotations

import statistics
import time
from typing import Dict, List, Optional, Tuple

from app.core.models import ArbitrageOpportunity, CoinWalletStatus, ScannerConfig, TickerData
from app.exchanges.connector_manager import ExchangeConnectorManager
from app.exchanges.registry import PUBLIC_EXCHANGES, format_trade_url
from app.exchanges.wallet_poller import PublicWalletPoller


ANTI_SPOOF_ORDER = {"off": 0, "L1": 1, "L2+": 2, "L3+": 3, "L4": 4}


class ArbitrageEngine:
    def __init__(
        self,
        connectors: ExchangeConnectorManager,
        wallet_poller: PublicWalletPoller,
    ) -> None:
        self.connectors = connectors
        self.wallet_poller = wallet_poller
        self._prev_net_pct: Dict[str, float] = {}
        self._persistence_ticks: Dict[str, int] = {}
        self.last_collision_count: int = 0
        self.last_scan_ts: float = time.time()

    def scan(self, config: ScannerConfig) -> Tuple[List[ArbitrageOpportunity], Dict[str, int]]:
        now = time.time()
        now_ms = int(now * 1000)
        self.last_scan_ts = now

        buy_set = set(config.buy_exchanges)
        sell_set = set(config.sell_exchanges)
        quotes = {q.upper() for q in config.quote_currencies}
        blacklist = set(config.blacklisted_pairs)

        # Group fresh tickers by symbol across active exchanges
        active_union = buy_set | sell_set
        by_symbol: Dict[str, List[TickerData]] = {}
        for ex_id in active_union:
            ex_tickers = self.connectors.tickers.get(ex_id)
            if not ex_tickers:
                continue
            for sym, t in ex_tickers.items():
                if t.quote not in quotes or sym in blacklist:
                    continue
                age_sec = max(0, int((now_ms - t.timestamp_ms) / 1000))
                if age_sec > 120:  # Ignore stale >2m tickers
                    continue
                by_symbol.setdefault(sym, []).append(t)

        opportunities: List[ArbitrageOpportunity] = []
        collision_count = 0
        seen_ids: set[str] = set()

        for sym, ticker_list in by_symbol.items():
            if len(ticker_list) < 2:
                continue

            # Compute cross-exchange median price for outlier / collision detection
            mids = [(t.bid + t.ask) / 2.0 for t in ticker_list if t.bid > 0 and t.ask > 0]
            median_px = statistics.median(mids) if len(mids) >= 3 else None

            buy_candidates = [t for t in ticker_list if t.exchange in buy_set]
            sell_candidates = [t for t in ticker_list if t.exchange in sell_set]

            for b in buy_candidates:
                for s in sell_candidates:
                    if b.exchange == s.exchange:
                        continue
                    if b.ask <= 0 or s.bid <= b.ask:
                        continue

                    gross_pct = ((s.bid - b.ask) / b.ask) * 100.0
                    if gross_pct < 0.05 or gross_pct > config.max_spread_pct:
                        continue

                    b_meta = PUBLIC_EXCHANGES[b.exchange]
                    s_meta = PUBLIC_EXCHANGES[s.exchange]
                    opp_id = f"{sym}|{b.exchange}|{s.exchange}"

                    # Outlier / ticker collision check
                    is_outlier = False
                    outlier_label = None
                    if median_px and median_px > 0:
                        b_dev = abs(b.ask - median_px) / median_px
                        s_dev = abs(s.bid - median_px) / median_px
                        if b_dev > 0.35:
                            is_outlier = True
                            outlier_label = f"{b_meta.code} Outlier"
                        elif s_dev > 0.35:
                            is_outlier = True
                            outlier_label = f"{s_meta.code} Outlier"

                    # Wallet status & chain matching
                    b_wallet = self.wallet_poller.get_wallet(b.exchange, b.base)
                    s_wallet = self.wallet_poller.get_wallet(s.exchange, s.base)

                    bw_st, bd_st = self._wallet_labels(b_wallet)
                    sw_st, sd_st = self._wallet_labels(s_wallet)

                    shared_chains, best_chain, strict_ok, contract_collision, transfer_fee_coins = (
                        self._match_chains(b_wallet, s_wallet)
                    )

                    is_collision = contract_collision or (is_outlier and gross_pct > 25.0)
                    if is_collision:
                        collision_count += 1

                    # Fees & Break-Even
                    taker_fee_pct = (b_meta.taker_fee + s_meta.taker_fee) * 100.0
                    transfer_fee_usd = (
                        round(transfer_fee_coins * b.ask, 2)
                        if transfer_fee_coins is not None
                        else 0.0
                    )
                    trade_size = max(config.trade_size_usd, 10.0)
                    transfer_fee_pct = (transfer_fee_usd / trade_size) * 100.0
                    break_even_pct = round(taker_fee_pct + transfer_fee_pct, 2)

                    net_pct = gross_pct - taker_fee_pct - (
                        transfer_fee_pct if config.include_transfer_fee else 0.0
                    )
                    if net_pct < config.min_net_pct:
                        continue

                    # Depth & Liquidity estimation
                    min_vol_24h = min(
                        b.quote_volume_24h or 0.0,
                        s.quote_volume_24h or 0.0,
                    )
                    top_liq_usd = min(
                        (b.ask_volume * b.ask) if b.ask_volume > 0 else (min_vol_24h * 0.004),
                        (s.bid_volume * s.bid) if s.bid_volume > 0 else (min_vol_24h * 0.004),
                    )
                    est_liq = max(top_liq_usd, 0.0)
                    if est_liq >= 5000 or min_vol_24h >= 500_000:
                        depth_label = "Deep"
                    elif est_liq >= 500 or min_vol_24h >= 50_000:
                        depth_label = "Medium"
                    else:
                        depth_label = "Thin"

                    # Persistence & Anti-Spoof score
                    seen_ids.add(opp_id)
                    ticks = self._persistence_ticks.get(opp_id, 0) + 1
                    self._persistence_ticks[opp_id] = ticks
                    if ticks >= 5 and depth_label == "Deep":
                        spoof_score = "L4"
                    elif ticks >= 3 and depth_label != "Thin":
                        spoof_score = "L3+"
                    elif ticks >= 2:
                        spoof_score = "L2+"
                    else:
                        spoof_score = "L1"

                    # Transit risk estimation
                    if best_chain in ("SOL", "TON", "TRC20", "BEP20", "ARBITRUM", "BASE", "OPTIMISM", "XRP", "SUI"):
                        transit_risk = "low"
                    elif best_chain in ("ERC20", "BTC"):
                        transit_risk = "medium"
                    else:
                        transit_risk = "high" if depth_label == "Thin" else "medium"

                    # Apply user filter checkboxes (from setting_image.jpg)
                    if config.hide_collisions and is_collision:
                        continue
                    if config.open_wallets_only:
                        if bw_st == "Closed" or sd_st == "Closed":
                            continue
                    if config.strict_same_chain and not strict_ok:
                        continue
                    if config.break_even_met and net_pct <= break_even_pct:
                        continue
                    if config.hide_thin_books and depth_label == "Thin":
                        continue
                    if config.filter_transit_risk and transit_risk == "high":
                        continue
                    if config.anti_spoof != "off":
                        if ANTI_SPOOF_ORDER[spoof_score] < ANTI_SPOOF_ORDER[config.anti_spoof]:
                            continue

                    # Trend vs previous scan
                    prev = self._prev_net_pct.get(opp_id)
                    if prev is None or abs(net_pct - prev) < 0.005:
                        trend = "flat"
                    elif net_pct > prev:
                        trend = "up"
                    else:
                        trend = "down"
                    self._prev_net_pct[opp_id] = net_pct

                    net_profit_usd = round(trade_size * (net_pct / 100.0), 2)
                    # $50 & $100 executable cap / projected return value
                    cap_50 = round(50.0 * (1.0 + net_pct / 100.0) if depth_label != "Thin" else min(est_liq, 50.0 * (1.0 + net_pct / 100.0)), 2)
                    cap_100 = round(100.0 * (1.0 + net_pct / 100.0) if depth_label != "Thin" else min(est_liq * 2.0, 100.0 * (1.0 + net_pct / 100.0)), 2)

                    buy_age = max(0, int((now_ms - b.timestamp_ms) / 1000))
                    sell_age = max(0, int((now_ms - s.timestamp_ms) / 1000))

                    opportunities.append(
                        ArbitrageOpportunity(
                            id=opp_id,
                            pair=sym,
                            base=b.base,
                            quote=b.quote,
                            buy_exchange=b.exchange,
                            buy_code=b_meta.code,
                            buy_url=format_trade_url(b_meta, b.base, b.quote),
                            sell_exchange=s.exchange,
                            sell_code=s_meta.code,
                            sell_url=format_trade_url(s_meta, s.base, s.quote),
                            buy_withdraw_status=bw_st,
                            buy_deposit_status=bd_st,
                            sell_withdraw_status=sw_st,
                            sell_deposit_status=sd_st,
                            shared_chains=shared_chains,
                            best_chain=best_chain,
                            strict_chain_match=strict_ok,
                            buy_price=b.ask,
                            sell_price=s.bid,
                            buy_age_sec=buy_age,
                            sell_age_sec=sell_age,
                            gross_pct=round(gross_pct, 3),
                            net_pct=round(net_pct, 3),
                            break_even_pct=break_even_pct,
                            trend=trend,
                            taker_fee_pct=round(taker_fee_pct, 3),
                            transfer_fee_usd=transfer_fee_usd,
                            net_profit_usd=net_profit_usd,
                            book_depth_label=depth_label,
                            cap_50_value=cap_50,
                            cap_100_value=cap_100,
                            est_liquidity_usd=round(est_liq, 2),
                            is_collision=is_collision,
                            collision_reason="Contract mismatch" if contract_collision else outlier_label,
                            is_outlier=is_outlier,
                            outlier_label=outlier_label,
                            transit_risk=transit_risk,
                            anti_spoof_score=spoof_score,
                            detected_at=now,
                        )
                    )

        # Clean up persistence map for vanished opportunities
        for old_id in list(self._persistence_ticks.keys()):
            if old_id not in seen_ids:
                del self._persistence_ticks[old_id]

        # Sort: pinned first, then highest net_pct
        pinned_set = set(config.pinned_ids)
        opportunities.sort(key=lambda o: (o.id not in pinned_set, -o.net_pct))
        self.last_collision_count = collision_count

        stats = {
            "collisions_count": collision_count,
            "paused_wallets_count": self.wallet_poller.count_paused_wallets(),
            "total_opportunities": len(opportunities),
        }
        return opportunities[:250], stats

    @staticmethod
    def _wallet_labels(cw: Optional[CoinWalletStatus]) -> Tuple[str, str]:
        if cw is None:
            return "Check", "Check"
        w = "Open" if cw.withdraw_enabled is True else ("Closed" if cw.withdraw_enabled is False else "Check")
        d = "Open" if cw.deposit_enabled is True else ("Closed" if cw.deposit_enabled is False else "Check")
        return w, d

    @staticmethod
    def _match_chains(
        buy_w: Optional[CoinWalletStatus],
        sell_w: Optional[CoinWalletStatus],
    ) -> Tuple[List[str], Optional[str], bool, bool, Optional[float]]:
        if not buy_w or not sell_w or not buy_w.networks or not sell_w.networks:
            return [], None, False, False, None

        shared: List[str] = []
        best_chain: Optional[str] = None
        best_fee: Optional[float] = None
        contract_collision = False

        for net_name, b_net in buy_w.networks.items():
            s_net = sell_w.networks.get(net_name)
            if not s_net:
                continue
            # Check contract address mismatch if both provide contracts
            if b_net.contract_address and s_net.contract_address:
                if b_net.contract_address.lower() != s_net.contract_address.lower():
                    contract_collision = True
                    continue
            if b_net.withdraw_enabled is True and s_net.deposit_enabled is True:
                shared.append(net_name)
                if best_chain is None or (
                    b_net.withdraw_fee is not None
                    and (best_fee is None or b_net.withdraw_fee < best_fee)
                ):
                    best_chain = net_name
                    best_fee = b_net.withdraw_fee

        return shared, best_chain, len(shared) > 0, contract_collision, best_fee
