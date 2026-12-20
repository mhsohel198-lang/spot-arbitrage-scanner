export type FeedMode = 'live' | '5s' | '15s' | '30s' | '1m' | '2m' | '5m' | '10m' | 'manual';
export type AntiSpoofLevel = 'off' | 'L2+' | 'L3+' | 'L4';

export interface ScannerConfig {
  running: boolean;
  feed_mode: FeedMode;
  buy_exchanges: string[];
  sell_exchanges: string[];
  hide_collisions: boolean;
  open_wallets_only: boolean;
  include_transfer_fee: boolean;
  filter_transit_risk: boolean;
  break_even_met: boolean;
  hide_thin_books: boolean;
  strict_same_chain: boolean;
  anti_spoof: AntiSpoofLevel;
  alerts_enabled: boolean;
  min_net_pct: number;
  max_spread_pct: number;
  trade_size_usd: number;
  quote_currencies: string[];
  pinned_ids: string[];
  blacklisted_pairs: string[];
}

export interface TickerData {
  exchange: string;
  symbol: string;
  base: string;
  quote: string;
  bid: number;
  ask: number;
  last: number;
  quote_volume_24h: number;
  bid_volume: number;
  ask_volume: number;
  timestamp_ms: number;
}

export interface NetworkStatus {
  network: string;
  deposit_enabled: boolean | null;
  withdraw_enabled: boolean | null;
  withdraw_fee: number | null;
  min_withdraw?: number | null;
  contract_address?: string | null;
  confirmations?: number | null;
}

export interface CoinWalletStatus {
  exchange: string;
  coin: string;
  deposit_enabled: boolean | null;
  withdraw_enabled: boolean | null;
  networks: Record<string, NetworkStatus>;
  source: 'public_api' | 'ccxt' | 'unverified';
  updated_at: number;
}

export interface ChainPathInfo {
  network: string;
  withdraw_fee_coins: number | null;
  withdraw_fee_usd: number | null;
  contract_verified: boolean;
  speed: 'fast' | 'medium' | 'slow';
  is_best: boolean;
}

export interface ArbitrageOpportunity {
  id: string;
  pair: string;
  base: string;
  quote: string;
  buy_exchange: string;
  buy_exchange_name: string;
  buy_code: string;
  buy_url: string;
  sell_exchange: string;
  sell_exchange_name: string;
  sell_code: string;
  sell_url: string;
  buy_withdraw_status: string;
  buy_deposit_status: string;
  sell_withdraw_status: string;
  sell_deposit_status: string;
  shared_chains: string[];
  chain_paths: ChainPathInfo[];
  best_chain: string | null;
  strict_chain_match: boolean;
  buy_price: number;
  sell_price: number;
  buy_price_trend: 'up' | 'down' | 'flat';
  sell_price_trend: 'up' | 'down' | 'flat';
  buy_age_sec: number;
  sell_age_sec: number;
  gross_pct: number;
  net_pct: number;
  break_even_pct: number;
  trend: 'up' | 'down' | 'flat';
  taker_fee_pct: number;
  transfer_fee_usd: number;
  net_profit_usd: number;
  book_depth_label: 'Deep' | 'Medium' | 'Thin';
  depth_level: 'L1' | 'L2' | 'L3';
  buy_liquidity_usd: number;
  sell_liquidity_usd: number;
  executable_qty_usdt: number;
  max_executable_profit_usd: number;
  target_50_capital_usd: number | null;
  target_50_feasible: boolean;
  target_100_capital_usd: number | null;
  target_100_feasible: boolean;
  l3_orders_count?: number;
  cap_50_value: number;
  cap_100_value: number;
  est_liquidity_usd: number;
  is_collision: boolean;
  collision_reason: string | null;
  is_outlier: boolean;
  outlier_label: string | null;
  transit_risk: 'low' | 'medium' | 'high';
  anti_spoof_score: 'L1' | 'L2+' | 'L3+' | 'L4';
  first_seen_at: number;
  lifetime_sec: number;
  detected_at: number;
}

export interface ScanStats {
  collisions_count: number;
  paused_wallets_count: number;
  total_opportunities: number;
}

export interface ExchangeErrorEvent {
  timestamp: number;
  exchange: string;
  layer: 'ws' | 'rest' | 'wallet' | 'ccxt' | 'watchdog';
  message: string;
}

export interface ExchangeHealthStatus {
  exchange: string;
  name: string;
  code: string;
  phase: 'no_api_public' | 'api_key_phase2';
  enabled_buy: boolean;
  enabled_sell: boolean;
  engine: 'ccxt.pro' | 'ccxt' | 'direct_rest';
  ws_supported: boolean;
  ws_connected: boolean;
  api_connected: boolean;
  ccxt_available: boolean;
  ccxt_pro_available: boolean;
  status: 'connected' | 'rest_fallback' | 'reconnecting' | 'error' | 'disabled';
  latency_ms: number | null;
  ticker_count: number;
  wallet_coins_count: number;
  wallet_last_sync_sec: number | null;
  reconnect_count: number;
  error_count: number;
  last_error: string | null;
  last_heartbeat_sec: number | null;
}

export const VALID_FEED_MODES = new Set<FeedMode>([
  'live',
  '5s',
  '15s',
  '30s',
  '1m',
  '2m',
  '5m',
  '10m',
  'manual',
]);

export const VALID_ANTI_SPOOF = new Set<AntiSpoofLevel>(['off', 'L2+', 'L3+', 'L4']);

export function createDefaultConfig(allExchangeIds: string[]): ScannerConfig {
  return {
    running: true,
    feed_mode: 'live',
    buy_exchanges: [...allExchangeIds],
    sell_exchanges: [...allExchangeIds],
    hide_collisions: true,
    open_wallets_only: true,
    include_transfer_fee: true,
    filter_transit_risk: false,
    break_even_met: false,
    hide_thin_books: false,
    strict_same_chain: false,
    anti_spoof: 'off',
    alerts_enabled: false,
    min_net_pct: 0.2,
    max_spread_pct: 50.0,
    trade_size_usd: 1000.0,
    quote_currencies: ['USDT', 'USDC'],
    pinned_ids: [],
    blacklisted_pairs: [],
  };
}

export function sanitizeConfig(
  raw: unknown,
  validExchangeIds: Set<string>,
  fallback: ScannerConfig,
): ScannerConfig {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const input = raw as Record<string, unknown>;

  const filterIds = (val: unknown, def: string[]): string[] =>
    Array.isArray(val)
      ? val.filter((x): x is string => typeof x === 'string' && validExchangeIds.has(x))
      : [...def];

  const filterStrings = (val: unknown, def: string[]): string[] =>
    Array.isArray(val) ? val.filter((x): x is string => typeof x === 'string') : [...def];

  const toNum = (val: unknown, def: number, min = -1e9, max = 1e9): number => {
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n)) return def;
    return Math.min(max, Math.max(min, n));
  };

  const toBool = (val: unknown, def: boolean): boolean =>
    typeof val === 'boolean' ? val : def;

  const feedMode =
    typeof input.feed_mode === 'string' && VALID_FEED_MODES.has(input.feed_mode as FeedMode)
      ? (input.feed_mode as FeedMode)
      : fallback.feed_mode;

  const antiSpoof =
    typeof input.anti_spoof === 'string' && VALID_ANTI_SPOOF.has(input.anti_spoof as AntiSpoofLevel)
      ? (input.anti_spoof as AntiSpoofLevel)
      : fallback.anti_spoof;

  const quoteCurrencies = filterStrings(input.quote_currencies, fallback.quote_currencies).map((q) =>
    q.toUpperCase(),
  );

  return {
    running: toBool(input.running, fallback.running),
    feed_mode: feedMode,
    buy_exchanges: filterIds(input.buy_exchanges, fallback.buy_exchanges),
    sell_exchanges: filterIds(input.sell_exchanges, fallback.sell_exchanges),
    hide_collisions: toBool(input.hide_collisions, fallback.hide_collisions),
    open_wallets_only: toBool(input.open_wallets_only, fallback.open_wallets_only),
    include_transfer_fee: toBool(input.include_transfer_fee, fallback.include_transfer_fee),
    filter_transit_risk: toBool(input.filter_transit_risk, fallback.filter_transit_risk),
    break_even_met: toBool(input.break_even_met, fallback.break_even_met),
    hide_thin_books: toBool(input.hide_thin_books, fallback.hide_thin_books),
    strict_same_chain: toBool(input.strict_same_chain, fallback.strict_same_chain),
    anti_spoof: antiSpoof,
    alerts_enabled: toBool(input.alerts_enabled, fallback.alerts_enabled),
    min_net_pct: toNum(input.min_net_pct, fallback.min_net_pct, -100, 1000),
    max_spread_pct: toNum(input.max_spread_pct, fallback.max_spread_pct, 0.1, 10000),
    trade_size_usd: toNum(input.trade_size_usd, fallback.trade_size_usd, 1, 1e9),
    quote_currencies: quoteCurrencies.length > 0 ? quoteCurrencies : ['USDT', 'USDC'],
    pinned_ids: filterStrings(input.pinned_ids, fallback.pinned_ids),
    blacklisted_pairs: filterStrings(input.blacklisted_pairs, fallback.blacklisted_pairs),
  };
}
