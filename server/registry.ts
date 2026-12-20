/**
 * Exchange registry — Phase 1 (No-API-Key Public Exchanges ONLY).
 * Phase 2 API-key exchanges remain isolated and inactive until explicitly enabled.
 */

export interface ExchangeMeta {
  id: string;
  name: string;
  code: string;
  ccxt_id: string | null;
  ws_supported: boolean;
  taker_fee: number;
  trade_url_template: string;
  wallet_api_type: 'ccxt_public' | 'direct_public' | 'check_only';
  wallet_endpoint?: string;
  public_ticker_url?: string;
  notes?: string;
}

export const PHASE2_ENABLED = false;

export const PHASE2_API_EXCHANGES: Record<
  string,
  { name: string; code: string; wallet_endpoint: string; env_keys: string[] }
> = {
  binance: {
    name: 'Binance',
    code: 'BNC',
    wallet_endpoint: 'GET /sapi/v1/capital/config/getall (HMAC-SHA256)',
    env_keys: ['BINANCE_API_KEY', 'BINANCE_API_SECRET'],
  },
  bybit: {
    name: 'Bybit',
    code: 'BYB',
    wallet_endpoint: 'GET /v5/asset/coin/query-info (HMAC-SHA256)',
    env_keys: ['BYBIT_API_KEY', 'BYBIT_API_SECRET'],
  },
  okx: {
    name: 'OKX',
    code: 'OKX',
    wallet_endpoint: 'GET /api/v5/asset/currencies (API Key + Passphrase)',
    env_keys: ['OKX_API_KEY', 'OKX_API_SECRET', 'OKX_PASSPHRASE'],
  },
  mexc: {
    name: 'MEXC',
    code: 'MXC',
    wallet_endpoint: 'GET /api/v3/capital/config/getall (HMAC-SHA256)',
    env_keys: ['MEXC_API_KEY', 'MEXC_API_SECRET'],
  },
  bingx: {
    name: 'BingX',
    code: 'BGX',
    wallet_endpoint: 'GET /openApi/wallets/v1/capital/config/getall (HMAC-SHA256)',
    env_keys: ['BINGX_API_KEY', 'BINGX_API_SECRET'],
  },
  bithumb: {
    name: 'Bithumb',
    code: 'BTH',
    wallet_endpoint: 'GET /v1/status/wallet (v2.1 JWT Auth)',
    env_keys: ['BITHUMB_API_KEY', 'BITHUMB_API_SECRET'],
  },
  upbit: {
    name: 'Upbit',
    code: 'UPB',
    wallet_endpoint: 'GET /v1/status/wallet (JWT Auth)',
    env_keys: ['UPBIT_API_KEY', 'UPBIT_API_SECRET'],
  },
  // Moved from Phase 1 (no verified public No-API Deposit/Withdraw endpoint)
  indodax: {
    name: 'Indodax',
    code: 'IDX',
    wallet_endpoint: 'Requires authenticated wallet endpoint',
    env_keys: ['INDODAX_API_KEY', 'INDODAX_API_SECRET'],
  },
  toobit: {
    name: 'Toobit',
    code: 'TBT',
    wallet_endpoint: 'Requires authenticated wallet endpoint',
    env_keys: ['TOOBIT_API_KEY', 'TOOBIT_API_SECRET'],
  },
  blofin: {
    name: 'BloFin',
    code: 'BLF',
    wallet_endpoint: 'Requires authenticated wallet endpoint',
    env_keys: ['BLOFIN_API_KEY', 'BLOFIN_API_SECRET', 'BLOFIN_PASSPHRASE'],
  },
  weex: {
    name: 'WEEX',
    code: 'WEX',
    wallet_endpoint: 'Requires authenticated wallet endpoint',
    env_keys: ['WEEX_API_KEY', 'WEEX_API_SECRET', 'WEEX_PASSPHRASE'],
  },
  aster: {
    name: 'Aster',
    code: 'AST',
    wallet_endpoint: 'Requires authenticated wallet endpoint',
    env_keys: ['ASTER_API_KEY', 'ASTER_API_SECRET'],
  },
  // Moved from Phase 1 (public /0/public/Assets has coin-level status only; DepositMethods/WithdrawMethods require API key)
  kraken: {
    name: 'Kraken',
    code: 'KRK',
    wallet_endpoint: 'POST /0/private/DepositMethods & /0/private/WithdrawMethods (API Key)',
    env_keys: ['KRAKEN_API_KEY', 'KRAKEN_API_SECRET'],
  },
};

export const PUBLIC_EXCHANGES: Record<string, ExchangeMeta> = {
  // --- Tier A: Full Public Multi-Chain D/W Status + CCXT / CCXT.Pro ---
  kucoin: {
    id: 'kucoin',
    name: 'KuCoin',
    code: 'KCN',
    ccxt_id: 'kucoin',
    ws_supported: true,
    taker_fee: 0.001,
    trade_url_template: 'https://www.kucoin.com/trade/{base}-{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.kucoin.com/api/v3/currencies',
  },
  bitget: {
    id: 'bitget',
    name: 'Bitget',
    code: 'BGT',
    ccxt_id: 'bitget',
    ws_supported: true,
    taker_fee: 0.001,
    trade_url_template: 'https://www.bitget.com/spot/{base}{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.bitget.com/api/v2/spot/public/coins',
  },
  gate: {
    id: 'gate',
    name: 'Gate.io',
    code: 'GAT',
    ccxt_id: 'gate',
    ws_supported: true,
    taker_fee: 0.001,
    trade_url_template: 'https://www.gate.io/trade/{base}_{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.gateio.ws/api/v4/spot/currencies',
  },
  htx: {
    id: 'htx',
    name: 'HTX (Huobi)',
    code: 'HTX',
    ccxt_id: 'htx',
    ws_supported: true,
    taker_fee: 0.002,
    trade_url_template: 'https://www.htx.com/trade/{base_lower}_{quote_lower}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.huobi.pro/v2/reference/currencies',
  },
  coinbaseexchange: {
    id: 'coinbaseexchange',
    name: 'Coinbase Exchange',
    code: 'CBE',
    ccxt_id: 'coinbaseexchange',
    ws_supported: true,
    taker_fee: 0.004,
    trade_url_template: 'https://exchange.coinbase.com/trade/{base}-{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.exchange.coinbase.com/currencies',
  },
  bitfinex: {
    id: 'bitfinex',
    name: 'Bitfinex',
    code: 'BFX',
    ccxt_id: 'bitfinex',
    ws_supported: true,
    taker_fee: 0.002,
    trade_url_template: 'https://trading.bitfinex.com/t/{base}:{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api-pub.bitfinex.com/v2/conf/pub:info:tx:status',
  },
  bitstamp: {
    id: 'bitstamp',
    name: 'Bitstamp',
    code: 'BST',
    ccxt_id: 'bitstamp',
    ws_supported: true,
    taker_fee: 0.004,
    trade_url_template: 'https://www.bitstamp.net/markets/{base_lower}/{quote_lower}/',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://www.bitstamp.net/api/v2/currencies/',
  },
  woo: {
    id: 'woo',
    name: 'WOO X',
    code: 'WOO',
    ccxt_id: 'woo',
    ws_supported: true,
    taker_fee: 0.0005,
    trade_url_template: 'https://x.woo.org/en/trade/{base}_{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.woo.org/v1/public/token_network',
  },
  whitebit: {
    id: 'whitebit',
    name: 'WhiteBIT',
    code: 'WBT',
    ccxt_id: 'whitebit',
    ws_supported: true,
    taker_fee: 0.001,
    trade_url_template: 'https://whitebit.com/trade/{base}-{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://whitebit.com/api/v4/public/assets',
  },
  poloniex: {
    id: 'poloniex',
    name: 'Poloniex',
    code: 'PLX',
    ccxt_id: 'poloniex',
    ws_supported: true,
    taker_fee: 0.0015,
    trade_url_template: 'https://poloniex.com/trade/{base}_{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.poloniex.com/v2/currencies',
  },
  xt: {
    id: 'xt',
    name: 'XT.com',
    code: 'XTC',
    ccxt_id: 'xt',
    ws_supported: true,
    taker_fee: 0.002,
    trade_url_template: 'https://www.xt.com/en/trade/{base_lower}_{quote_lower}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://sapi.xt.com/v4/public/wallet/support/currency',
  },
  bitrue: {
    id: 'bitrue',
    name: 'Bitrue',
    code: 'BTR',
    ccxt_id: 'bitrue',
    ws_supported: true,
    taker_fee: 0.001,
    trade_url_template: 'https://www.bitrue.com/trade/{base_lower}_{quote_lower}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://openapi.bitrue.com/api/v1/exchangeInfo',
  },
  digifinex: {
    id: 'digifinex',
    name: 'DigiFinex',
    code: 'DGF',
    ccxt_id: 'digifinex',
    ws_supported: false,
    taker_fee: 0.002,
    trade_url_template: 'https://www.digifinex.com/en-ww/trade/{quote}/{base}',
    wallet_api_type: 'ccxt_public',
    wallet_endpoint: 'https://openapi.digifinex.com/v3/currencies',
  },
  phemex: {
    id: 'phemex',
    name: 'Phemex',
    code: 'PMX',
    ccxt_id: 'phemex',
    ws_supported: true,
    taker_fee: 0.001,
    trade_url_template: 'https://phemex.com/spot/trade/{base}{quote}',
    wallet_api_type: 'ccxt_public',
    wallet_endpoint: 'https://api.phemex.com/public/products',
  },
  hitbtc: {
    id: 'hitbtc',
    name: 'HitBTC',
    code: 'HIT',
    ccxt_id: 'hitbtc',
    ws_supported: true,
    taker_fee: 0.0025,
    trade_url_template: 'https://hitbtc.com/{base_lower}-to-{quote_lower}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.hitbtc.com/api/3/public/currency',
  },
  bequant: {
    id: 'bequant',
    name: 'BeQuant',
    code: 'BQT',
    ccxt_id: 'bequant',
    ws_supported: true,
    taker_fee: 0.001,
    trade_url_template: 'https://bequant.io/{base_lower}-to-{quote_lower}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.bequant.io/api/3/public/currency',
  },
  hollaex: {
    id: 'hollaex',
    name: 'HollaEx',
    code: 'HLX',
    ccxt_id: 'hollaex',
    ws_supported: true,
    taker_fee: 0.002,
    trade_url_template: 'https://pro.hollaex.com/trade/{base_lower}-{quote_lower}',
    wallet_api_type: 'ccxt_public',
    wallet_endpoint: 'https://api.hollaex.com/v2/constants',
  },
  bitvavo: {
    id: 'bitvavo',
    name: 'Bitvavo',
    code: 'BVV',
    ccxt_id: 'bitvavo',
    ws_supported: true,
    taker_fee: 0.0025,
    trade_url_template: 'https://account.bitvavo.com/markets/{base}-{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.bitvavo.com/v2/assets',
  },
  cex: {
    id: 'cex',
    name: 'CEX.IO',
    code: 'CEX',
    ccxt_id: 'cex',
    ws_supported: true,
    taker_fee: 0.0025,
    trade_url_template: 'https://trade.cex.io/terminal/{base}-{quote}',
    wallet_api_type: 'ccxt_public',
    wallet_endpoint: 'https://trade.cex.io/api/spot/rest-public/get_processing_info',
  },

  // --- Tier B: Public D/W Status via Direct REST Adapter ---
  coinex: {
    id: 'coinex',
    name: 'CoinEx',
    code: 'CNX',
    ccxt_id: null,
    ws_supported: false,
    taker_fee: 0.002,
    trade_url_template: 'https://www.coinex.com/en/exchange/{base_lower}-{quote_lower}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.coinex.com/v2/assets/all-deposit-withdraw-config',
    public_ticker_url: 'https://api.coinex.com/v2/spot/ticker',
  },
  bitmart: {
    id: 'bitmart',
    name: 'BitMart',
    code: 'BMT',
    ccxt_id: null,
    ws_supported: false,
    taker_fee: 0.0025,
    trade_url_template: 'https://www.bitmart.com/trade/en-US?symbol={base}_{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api-cloud.bitmart.com/account/v1/currencies',
    public_ticker_url: 'https://api-cloud.bitmart.com/spot/quotation/v3/tickers',
  },
  ascendex: {
    id: 'ascendex',
    name: 'AscendEX',
    code: 'ASC',
    ccxt_id: null,
    ws_supported: false,
    taker_fee: 0.001,
    trade_url_template: 'https://ascendex.com/en/cashtrade-spottrading/{quote_lower}/{base_lower}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://ascendex.com/api/pro/v2/assets',
    public_ticker_url: 'https://ascendex.com/api/pro/v1/spot/ticker',
  },
  coincatch: {
    id: 'coincatch',
    name: 'CoinCatch',
    code: 'CCT',
    ccxt_id: null,
    ws_supported: false,
    taker_fee: 0.001,
    trade_url_template: 'https://www.coincatch.com/en/spot/{base}{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.coincatch.com/api/spot/v1/public/currencies',
    public_ticker_url: 'https://api.coincatch.com/api/spot/v1/market/tickers',
  },
  exmo: {
    id: 'exmo',
    name: 'EXMO',
    code: 'EXM',
    ccxt_id: null,
    ws_supported: false,
    taker_fee: 0.002,
    trade_url_template: 'https://exmo.com/trade/{base}_{quote}',
    wallet_api_type: 'direct_public',
    wallet_endpoint: 'https://api.exmo.com/v1.1/payments/providers/crypto/list',
    public_ticker_url: 'https://api.exmo.com/v1.1/ticker',
  },

};

export function formatTradeUrl(meta: ExchangeMeta, base: string, quote: string): string {
  return meta.trade_url_template
    .replaceAll('{base}', base.toUpperCase())
    .replaceAll('{quote}', quote.toUpperCase())
    .replaceAll('{base_lower}', base.toLowerCase())
    .replaceAll('{quote_lower}', quote.toLowerCase());
}

export function getAllPublicExchangeIds(): string[] {
  return Object.keys(PUBLIC_EXCHANGES);
}
