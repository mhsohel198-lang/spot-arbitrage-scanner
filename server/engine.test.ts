import test from 'node:test';
import assert from 'node:assert/strict';

import { AnalyticsStore } from './analyticsStore';
import { ArbitrageEngine, WalletLookup } from './arbitrageEngine';
import { TickerSource } from './connectorManager';
import {
  CoinWalletStatus,
  createDefaultConfig,
  sanitizeConfig,
  TickerData,
} from './models';
import { getAllPublicExchangeIds } from './registry';
import { normalizeChain } from './walletPoller';

function makeTicker(
  exchange: string,
  symbol: string,
  bid: number,
  ask: number,
  nowMs: number,
  quoteVol = 1_000_000,
): TickerData {
  const [base, quote] = symbol.split('/');
  return {
    exchange,
    symbol,
    base,
    quote,
    bid,
    ask,
    last: (bid + ask) / 2,
    quote_volume_24h: quoteVol,
    bid_volume: 100,
    ask_volume: 100,
    timestamp_ms: nowMs,
  };
}

function makeWalletLookup(map: Record<string, Record<string, CoinWalletStatus>>): WalletLookup {
  return {
    getWallet(exId, coin) {
      return map[exId]?.[coin.toUpperCase()] ?? null;
    },
    countPausedWallets() {
      let n = 0;
      for (const ex of Object.values(map)) {
        for (const cw of Object.values(ex)) {
          if (cw.deposit_enabled === false || cw.withdraw_enabled === false) n += 1;
        }
      }
      return n;
    },
  };
}

test('normalizeChain maps common network aliases to canonical IDs', () => {
  assert.equal(normalizeChain('ERC-20'), 'ERC20');
  assert.equal(normalizeChain('Ethereum Network'), 'ERC20');
  assert.equal(normalizeChain('BSC(BEP20)'), 'BEP20');
  assert.equal(normalizeChain('Solana'), 'SOL');
  assert.equal(normalizeChain('Arbitrum One'), 'ARBITRUM');
  assert.equal(normalizeChain(''), 'NATIVE');
  assert.equal(normalizeChain(null), 'NATIVE');
});

test('ArbitrageEngine calculates gross/net spread, fees, chain match, and profit accurately', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'SOL/USDT': makeTicker('kucoin', 'SOL/USDT', 99.8, 100.0, nowMs, 2_000_000),
      },
      gate: {
        'SOL/USDT': makeTicker('gate', 'SOL/USDT', 102.0, 102.2, nowMs, 2_000_000),
      },
    },
  };

  const wallets = makeWalletLookup({
    kucoin: {
      SOL: {
        exchange: 'kucoin',
        coin: 'SOL',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          SOL: {
            network: 'SOL',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 0.01,
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
    },
    gate: {
      SOL: {
        exchange: 'gate',
        coin: 'SOL',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          SOL: {
            network: 'SOL',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 0.02,
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
    },
  });

  const engine = new ArbitrageEngine(tickerSource, wallets);
  const cfg = createDefaultConfig(['kucoin', 'gate']);
  cfg.trade_size_usd = 1000;

  const { opportunities, stats } = engine.scan(cfg, nowSec);
  assert.equal(opportunities.length, 1);
  assert.equal(stats.total_opportunities, 1);

  const opp = opportunities[0];
  assert.equal(opp.pair, 'SOL/USDT');
  assert.equal(opp.buy_exchange, 'kucoin');
  assert.equal(opp.sell_exchange, 'gate');
  assert.equal(opp.gross_pct, 2.0);
  // kucoin 0.1% + gate 0.1% = 0.2% taker fee; transfer fee = 0.01 * 100 = $1.00 = 0.1% on $1000
  assert.equal(opp.taker_fee_pct, 0.2);
  assert.equal(opp.transfer_fee_usd, 1.0);
  assert.equal(opp.net_pct, 1.7);
  assert.equal(opp.net_profit_usd, 17.0);
  assert.equal(opp.best_chain, 'SOL');
  assert.equal(opp.strict_chain_match, true);
  assert.equal(opp.buy_withdraw_status, 'Open');
  assert.equal(opp.sell_deposit_status, 'Open');
  assert.equal(opp.transit_risk, 'low');
});

test('ArbitrageEngine detects contract collisions and filters closed wallets', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'FOO/USDT': makeTicker('kucoin', 'FOO/USDT', 0.99, 1.0, nowMs),
        'BAR/USDT': makeTicker('kucoin', 'BAR/USDT', 0.99, 1.0, nowMs),
      },
      bitget: {
        'FOO/USDT': makeTicker('bitget', 'FOO/USDT', 1.1, 1.11, nowMs),
        'BAR/USDT': makeTicker('bitget', 'BAR/USDT', 1.05, 1.06, nowMs),
      },
    },
  };

  const wallets = makeWalletLookup({
    kucoin: {
      FOO: {
        exchange: 'kucoin',
        coin: 'FOO',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          ERC20: {
            network: 'ERC20',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 1,
            contract_address: '0xAAA',
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
      BAR: {
        exchange: 'kucoin',
        coin: 'BAR',
        deposit_enabled: true,
        withdraw_enabled: false, // Closed withdraw
        networks: {},
        source: 'public_api',
        updated_at: nowSec,
      },
    },
    bitget: {
      FOO: {
        exchange: 'bitget',
        coin: 'FOO',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          ERC20: {
            network: 'ERC20',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 1,
            contract_address: '0xBBB', // Mismatched contract
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
      BAR: {
        exchange: 'bitget',
        coin: 'BAR',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {},
        source: 'public_api',
        updated_at: nowSec,
      },
    },
  });

  const engine = new ArbitrageEngine(tickerSource, wallets);
  const cfg = createDefaultConfig(['kucoin', 'bitget']);

  const res1 = engine.scan(cfg, nowSec);
  assert.equal(res1.opportunities.length, 0);
  assert.equal(res1.stats.collisions_count, 1);
  assert.equal(res1.stats.paused_wallets_count, 1);

  // Turning off hide_collisions and open_wallets_only reveals both
  cfg.hide_collisions = false;
  cfg.open_wallets_only = false;
  const res2 = engine.scan(cfg, nowSec);
  assert.equal(res2.opportunities.length, 2);
  const foo = res2.opportunities.find((o) => o.pair === 'FOO/USDT');
  assert.equal(foo?.is_collision, true);
  assert.equal(foo?.collision_reason, 'Contract mismatch');
});

test('ArbitrageEngine tracks anti-spoof persistence ticks and respects pinning/blacklist', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'ETH/USDT': makeTicker('kucoin', 'ETH/USDT', 2999, 3000, nowMs, 5_000_000),
        'BTC/USDT': makeTicker('kucoin', 'BTC/USDT', 59990, 60000, nowMs, 5_000_000),
      },
      gate: {
        'ETH/USDT': makeTicker('gate', 'ETH/USDT', 3030, 3032, nowMs, 5_000_000),
        'BTC/USDT': makeTicker('gate', 'BTC/USDT', 61200, 61210, nowMs, 5_000_000),
      },
    },
  };

  const engine = new ArbitrageEngine(tickerSource, makeWalletLookup({}));
  const cfg = createDefaultConfig(['kucoin', 'gate']);
  cfg.pinned_ids = ['ETH/USDT|kucoin|gate'];

  // Tick 1 -> L1; ETH pinned above higher-spread BTC
  const r1 = engine.scan(cfg, nowSec);
  assert.equal(r1.opportunities.length, 2);
  assert.equal(r1.opportunities[0].pair, 'ETH/USDT');
  assert.equal(r1.opportunities[0].anti_spoof_score, 'L1');

  // Tick 5 -> L4 (Deep book + >=5 ticks)
  engine.scan(cfg, nowSec + 2);
  engine.scan(cfg, nowSec + 4);
  engine.scan(cfg, nowSec + 6);
  cfg.anti_spoof = 'L4';
  const r5 = engine.scan(cfg, nowSec + 8);
  assert.equal(r5.opportunities.length, 2);
  assert.equal(r5.opportunities[0].anti_spoof_score, 'L4');

  // Blacklisting BTC hides it
  cfg.blacklisted_pairs = ['BTC/USDT'];
  const r6 = engine.scan(cfg, nowSec + 10);
  assert.equal(r6.opportunities.length, 1);
  assert.equal(r6.opportunities[0].pair, 'ETH/USDT');
});

test('AnalyticsStore deduplicates within 5m window and builds 24h summary', () => {
  const store = new AnalyticsStore(300);
  const nowSec = 1_750_000_000;

  const opp = {
    id: 'SOL/USDT|kucoin|gate',
    pair: 'SOL/USDT',
    base: 'SOL',
    quote: 'USDT',
    buy_exchange: 'kucoin',
    buy_exchange_name: 'KuCoin',
    buy_code: 'KCN',
    buy_url: 'https://kucoin.com',
    sell_exchange: 'gate',
    sell_exchange_name: 'Gate.io',
    sell_code: 'GAT',
    sell_url: 'https://gate.io',
    buy_withdraw_status: 'Open',
    buy_deposit_status: 'Open',
    sell_withdraw_status: 'Open',
    sell_deposit_status: 'Open',
    shared_chains: ['SOL'],
    chain_paths: [],
    best_chain: 'SOL',
    strict_chain_match: true,
    buy_price: 100,
    sell_price: 102,
    buy_price_trend: 'flat' as const,
    sell_price_trend: 'flat' as const,
    buy_age_sec: 1,
    sell_age_sec: 1,
    gross_pct: 2,
    net_pct: 1.7,
    break_even_pct: 0.3,
    trend: 'flat' as const,
    taker_fee_pct: 0.2,
    transfer_fee_usd: 1,
    net_profit_usd: 17,
    book_depth_label: 'Deep' as const,
    depth_level: 'L2' as const,
    buy_liquidity_usd: 10000,
    sell_liquidity_usd: 10000,
    executable_qty_usdt: 10000,
    max_executable_profit_usd: 170,
    target_50_capital_usd: 2941.18,
    target_50_feasible: true,
    target_100_capital_usd: 5882.35,
    target_100_feasible: true,
    cap_50_value: 2941.18,
    cap_100_value: 5882.35,
    est_liquidity_usd: 10000,
    is_collision: false,
    collision_reason: null,
    is_outlier: false,
    outlier_label: null,
    transit_risk: 'low' as const,
    anti_spoof_score: 'L2+' as const,
    first_seen_at: nowSec,
    lifetime_sec: 0,
    detected_at: nowSec,
  };

  assert.equal(store.recordOpportunities([opp], nowSec), 1);
  // Duplicate within 300s ignored
  assert.equal(store.recordOpportunities([opp], nowSec + 60), 0);
  // Allowed after 300s
  assert.equal(store.recordOpportunities([opp], nowSec + 305), 1);

  const summary = store.get24hSummary(nowSec + 310);
  assert.equal(summary.total_24h, 2);
  assert.equal(summary.running_hour.total, 2);
  assert.equal(summary.hourly_24h.length, 24);
  assert.equal(summary.exchange_hourly_matrix.length, 2);
  assert.equal(summary.exchange_hourly_matrix[0].total_24h, 2);
});

test('sanitizeConfig filters unknown exchanges and preserves valid settings', () => {
  const valid = new Set(getAllPublicExchangeIds());
  const def = createDefaultConfig(Array.from(valid));
  const sanitized = sanitizeConfig(
    {
      buy_exchanges: ['kucoin', 'binance', 'not_real'],
      sell_exchanges: ['gate', 'okx'],
      feed_mode: 'invalid_mode',
      min_net_pct: 0.5,
      trade_size_usd: 2500,
    },
    valid,
    def,
  );
  assert.deepEqual(sanitized.buy_exchanges, ['kucoin']);
  assert.deepEqual(sanitized.sell_exchanges, ['gate']);
  assert.equal(sanitized.feed_mode, 'live');
  assert.equal(sanitized.min_net_pct, 0.5);
  assert.equal(sanitized.trade_size_usd, 2500);
});
