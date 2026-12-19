"""Exchange registry — Phase 1 (No-API-Key Public Exchanges ONLY).

Phase 2 API-key exchanges (Binance, Bybit, OKX, MEXC, BingX, Bithumb, Upbit)
are intentionally NOT activated here and live in `phase2_api_exchanges.py`
to be enabled only when the user explicitly requests them.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional


@dataclass(frozen=True)
class ExchangeMeta:
    id: str                     # Internal / ccxt ID
    name: str                   # Display name
    code: str                   # 3-letter badge code (e.g. KCN, BGT, GAT)
    ccxt_id: Optional[str]      # None if direct REST adapter is used
    ws_supported: bool          # Whether ccxt.pro watch_tickers is supported
    taker_fee: float            # Default spot taker fee (e.g. 0.001 = 0.1%)
    trade_url_template: str     # Direct spot trade URL ({base}, {quote})
    wallet_api_type: str        # "ccxt_public" | "direct_public" | "check_only"
    wallet_endpoint: Optional[str] = None
    public_ticker_url: Optional[str] = None
    notes: str = ""


# ==============================================================================
# PHASE 1: NO-API-KEY PUBLIC EXCHANGES (ACTIVE NOW)
# ==============================================================================
PUBLIC_EXCHANGES: Dict[str, ExchangeMeta] = {
    # --- Tier A: Full Public D/W Status + CCXT / CCXT.Pro ---
    "kucoin": ExchangeMeta(
        id="kucoin", name="KuCoin", code="KCN", ccxt_id="kucoin", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://www.kucoin.com/trade/{base}-{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.kucoin.com/api/v3/currencies",
    ),
    "bitget": ExchangeMeta(
        id="bitget", name="Bitget", code="BGT", ccxt_id="bitget", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://www.bitget.com/spot/{base}{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.bitget.com/api/v2/spot/public/coins",
    ),
    "gate": ExchangeMeta(
        id="gate", name="Gate.io", code="GAT", ccxt_id="gate", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://www.gate.io/trade/{base}_{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.gateio.ws/api/v4/spot/currencies",
    ),
    "htx": ExchangeMeta(
        id="htx", name="HTX (Huobi)", code="HTX", ccxt_id="htx", ws_supported=True,
        taker_fee=0.002,
        trade_url_template="https://www.htx.com/trade/{base_lower}_{quote_lower}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.huobi.pro/v2/reference/currencies",
    ),
    "kraken": ExchangeMeta(
        id="kraken", name="Kraken", code="KRK", ccxt_id="kraken", ws_supported=True,
        taker_fee=0.0026,
        trade_url_template="https://pro.kraken.com/app/trade/{base_lower}-{quote_lower}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.kraken.com/0/public/Assets",
    ),
    "coinbaseexchange": ExchangeMeta(
        id="coinbaseexchange", name="Coinbase Exchange", code="CBE", ccxt_id="coinbaseexchange", ws_supported=True,
        taker_fee=0.004,
        trade_url_template="https://exchange.coinbase.com/trade/{base}-{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.exchange.coinbase.com/currencies",
    ),
    "bitfinex": ExchangeMeta(
        id="bitfinex", name="Bitfinex", code="BFX", ccxt_id="bitfinex", ws_supported=True,
        taker_fee=0.002,
        trade_url_template="https://trading.bitfinex.com/t/{base}:{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api-pub.bitfinex.com/v2/conf/pub:info:tx:status",
    ),
    "bitstamp": ExchangeMeta(
        id="bitstamp", name="Bitstamp", code="BST", ccxt_id="bitstamp", ws_supported=True,
        taker_fee=0.004,
        trade_url_template="https://www.bitstamp.net/markets/{base_lower}/{quote_lower}/",
        wallet_api_type="direct_public",
        wallet_endpoint="https://www.bitstamp.net/api/v2/currencies/",
    ),
    "woo": ExchangeMeta(
        id="woo", name="WOO X", code="WOO", ccxt_id="woo", ws_supported=True,
        taker_fee=0.0005,
        trade_url_template="https://x.woo.org/en/trade/{base}_{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.woo.org/v1/public/token_network",
    ),
    "whitebit": ExchangeMeta(
        id="whitebit", name="WhiteBIT", code="WBT", ccxt_id="whitebit", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://whitebit.com/trade/{base}-{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://whitebit.com/api/v4/public/assets",
    ),
    "poloniex": ExchangeMeta(
        id="poloniex", name="Poloniex", code="PLX", ccxt_id="poloniex", ws_supported=True,
        taker_fee=0.0015,
        trade_url_template="https://poloniex.com/trade/{base}_{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.poloniex.com/currencies",
    ),
    "xt": ExchangeMeta(
        id="xt", name="XT.com", code="XTC", ccxt_id="xt", ws_supported=True,
        taker_fee=0.002,
        trade_url_template="https://www.xt.com/en/trade/{base_lower}_{quote_lower}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://sapi.xt.com/v4/public/wallet/support/currency",
    ),
    "bitrue": ExchangeMeta(
        id="bitrue", name="Bitrue", code="BTR", ccxt_id="bitrue", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://www.bitrue.com/trade/{base_lower}_{quote_lower}",
        wallet_api_type="ccxt_public",
        wallet_endpoint="https://openapi.bitrue.com/api/v1/exchangeInfo",
    ),
    "digifinex": ExchangeMeta(
        id="digifinex", name="DigiFinex", code="DGF", ccxt_id="digifinex", ws_supported=False,
        taker_fee=0.002,
        trade_url_template="https://www.digifinex.com/en-ww/trade/{quote}/{base}",
        wallet_api_type="ccxt_public",
        wallet_endpoint="https://openapi.digifinex.com/v3/currencies",
    ),
    "phemex": ExchangeMeta(
        id="phemex", name="Phemex", code="PMX", ccxt_id="phemex", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://phemex.com/spot/trade/{base}{quote}",
        wallet_api_type="ccxt_public",
        wallet_endpoint="https://api.phemex.com/public/products",
    ),
    "hitbtc": ExchangeMeta(
        id="hitbtc", name="HitBTC", code="HIT", ccxt_id="hitbtc", ws_supported=True,
        taker_fee=0.0025,
        trade_url_template="https://hitbtc.com/{base_lower}-to-{quote_lower}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.hitbtc.com/api/3/public/currency",
    ),
    "bequant": ExchangeMeta(
        id="bequant", name="BeQuant", code="BQT", ccxt_id="bequant", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://bequant.io/{base_lower}-to-{quote_lower}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.bequant.io/api/3/public/currency",
    ),
    "hollaex": ExchangeMeta(
        id="hollaex", name="HollaEx", code="HLX", ccxt_id="hollaex", ws_supported=True,
        taker_fee=0.002,
        trade_url_template="https://pro.hollaex.com/trade/{base_lower}-{quote_lower}",
        wallet_api_type="ccxt_public",
        wallet_endpoint="https://api.hollaex.com/v2/constants",
    ),
    "bitvavo": ExchangeMeta(
        id="bitvavo", name="Bitvavo", code="BVV", ccxt_id="bitvavo", ws_supported=True,
        taker_fee=0.0025,
        trade_url_template="https://account.bitvavo.com/markets/{base}-{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.bitvavo.com/v2/assets",
    ),
    "cex": ExchangeMeta(
        id="cex", name="CEX.IO", code="CEX", ccxt_id="cex", ws_supported=True,
        taker_fee=0.0025,
        trade_url_template="https://trade.cex.io/terminal/{base}-{quote}",
        wallet_api_type="ccxt_public",
        wallet_endpoint="https://trade.cex.io/api/spot/rest-public/get_processing_info",
    ),

    # --- Tier B: Public D/W Status via Direct REST Adapter (Not in ccxt 4.5.98) ---
    "coinex": ExchangeMeta(
        id="coinex", name="CoinEx", code="CNX", ccxt_id=None, ws_supported=False,
        taker_fee=0.002,
        trade_url_template="https://www.coinex.com/en/exchange/{base_lower}-{quote_lower}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.coinex.com/v2/assets/all-deposit-withdraw-config",
        public_ticker_url="https://api.coinex.com/v2/spot/ticker",
    ),
    "bitmart": ExchangeMeta(
        id="bitmart", name="BitMart", code="BMT", ccxt_id=None, ws_supported=False,
        taker_fee=0.0025,
        trade_url_template="https://www.bitmart.com/trade/en-US?symbol={base}_{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api-cloud.bitmart.com/account/v1/currencies",
        public_ticker_url="https://api-cloud.bitmart.com/spot/quotation/v3/tickers",
    ),
    "ascendex": ExchangeMeta(
        id="ascendex", name="AscendEX", code="ASC", ccxt_id=None, ws_supported=False,
        taker_fee=0.001,
        trade_url_template="https://ascendex.com/en/cashtrade-spottrading/{quote_lower}/{base_lower}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://ascendex.com/api/pro/v2/assets",
        public_ticker_url="https://ascendex.com/api/pro/v1/spot/ticker",
    ),
    "coincatch": ExchangeMeta(
        id="coincatch", name="CoinCatch", code="CCT", ccxt_id=None, ws_supported=False,
        taker_fee=0.001,
        trade_url_template="https://www.coincatch.com/en/spot/{base}{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.coincatch.com/api/spot/v1/public/currencies",
        public_ticker_url="https://api.coincatch.com/api/spot/v1/market/tickers",
    ),
    "exmo": ExchangeMeta(
        id="exmo", name="EXMO", code="EXM", ccxt_id=None, ws_supported=False,
        taker_fee=0.002,
        trade_url_template="https://exmo.com/trade/{base}_{quote}",
        wallet_api_type="direct_public",
        wallet_endpoint="https://api.exmo.com/v1.1/payments/providers/crypto/list",
        public_ticker_url="https://api.exmo.com/v1.1/ticker",
    ),

    # --- Tier C: Public Price Feeds (D/W status shown as 'Check' without API key) ---
    "indodax": ExchangeMeta(
        id="indodax", name="Indodax", code="IDX", ccxt_id="indodax", ws_supported=False,
        taker_fee=0.003,
        trade_url_template="https://indodax.com/market/{base}{quote}",
        wallet_api_type="check_only",
        notes="Public price feed; D/W status marked Check",
    ),
    "toobit": ExchangeMeta(
        id="toobit", name="Toobit", code="TBT", ccxt_id="toobit", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://www.toobit.com/en-US/spot/{base}_{quote}",
        wallet_api_type="check_only",
        notes="Public price feed via ccxt/ccxt.pro; D/W status marked Check",
    ),
    "blofin": ExchangeMeta(
        id="blofin", name="BloFin", code="BLF", ccxt_id="blofin", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://blofin.com/spot/{base}-{quote}",
        wallet_api_type="check_only",
    ),
    "weex": ExchangeMeta(
        id="weex", name="WEEX", code="WEX", ccxt_id="weex", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://www.weex.com/spot/{base}-{quote}",
        wallet_api_type="check_only",
    ),
    "aster": ExchangeMeta(
        id="aster", name="Aster", code="AST", ccxt_id="aster", ws_supported=True,
        taker_fee=0.001,
        trade_url_template="https://www.asterdex.com/en/trade/pro/spot/{base}{quote}",
        wallet_api_type="check_only",
    ),
}


def format_trade_url(meta: ExchangeMeta, base: str, quote: str) -> str:
    return meta.trade_url_template.format(
        base=base.upper(),
        quote=quote.upper(),
        base_lower=base.lower(),
        quote_lower=quote.lower(),
    )


def get_all_public_exchange_ids() -> List[str]:
    return list(PUBLIC_EXCHANGES.keys())
