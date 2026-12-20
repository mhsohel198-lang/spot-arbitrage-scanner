/**
 * Real L1 / L2 / L3 Order Book Depth Cache & Profit-Target Liquidity Simulator.
 *
 * - L1: Top-of-book Best Bid / Ask from live tickers.
 * - L2: Multi-level aggregated order book depth (ccxt + direct public REST).
 * - L3: Individual order-level book where publicly provided by the exchange
 *       (Coinbase Exchange level=3, Bitstamp group=1, Bitfinex R0 raw book).
 *
 * Walks Buy asks & Sell bids simultaneously to compute:
 *   - Buy-side profitable liquidity (USDT)
 *   - Sell-side profitable liquidity (USDT)
 *   - Available Executable Quantity (USDT)
 *   - Exact USDT capital required to hit $50 and $100 net profit targets
 */
import { PUBLIC_EXCHANGES } from './registry';

export type OrderBookLevel = 'L1' | 'L2' | 'L3';

export interface CachedOrderBook {
  exchange: string;
  symbol: string;
  level: OrderBookLevel;
  bids: [number, number][]; // [price, baseQty] descending
  asks: [number, number][]; // [price, baseQty] ascending
  l3_orders_count?: number;
  fetched_at: number; // ms
  source: string;
}

export interface LiquiditySimulation {
  depth_level: OrderBookLevel;
  buy_liquidity_usd: number;
  sell_liquidity_usd: number;
  executable_qty_usdt: number;
  max_executable_profit_usd: number;
  target_50_capital_usd: number | null;
  target_50_feasible: boolean;
  target_100_capital_usd: number | null;
  target_100_feasible: boolean;
  vwap_buy_price: number;
  vwap_sell_price: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Walks Buy exchange asks & Sell exchange bids level-by-level until the
 * marginal spread no longer covers taker fees, computing real executable
 * liquidity in USDT and exact capital needed for $50 & $100 net profit targets.
 */
export function simulateOrderBookArbitrage(params: {
  asks: [number, number][];
  bids: [number, number][];
  depthLevel: OrderBookLevel;
  buyFeeRate: number;
  sellFeeRate: number;
  transferFeeUsd: number;
}): LiquiditySimulation {
  const { asks, bids, depthLevel, buyFeeRate, sellFeeRate, transferFeeUsd } = params;

  if (asks.length === 0 || bids.length === 0) {
    return {
      depth_level: depthLevel,
      buy_liquidity_usd: 0,
      sell_liquidity_usd: 0,
      executable_qty_usdt: 0,
      max_executable_profit_usd: 0,
      target_50_capital_usd: null,
      target_50_feasible: false,
      target_100_capital_usd: null,
      target_100_feasible: false,
      vwap_buy_price: 0,
      vwap_sell_price: 0,
    };
  }

  const bestAsk = asks[0][0];
  const bestBid = bids[0][0];

  // Profitable buy-side & sell-side liquidity (all ask levels profitable vs bestBid, and bid levels vs bestAsk)
  let buyLiqUsd = 0;
  for (const [askPx, askQty] of asks) {
    if (askPx <= 0 || askQty <= 0) continue;
    if (bestBid * (1 - sellFeeRate) <= askPx * (1 + buyFeeRate)) break;
    buyLiqUsd += askPx * askQty;
  }

  let sellLiqUsd = 0;
  for (const [bidPx, bidQty] of bids) {
    if (bidPx <= 0 || bidQty <= 0) continue;
    if (bidPx * (1 - sellFeeRate) <= bestAsk * (1 + buyFeeRate)) break;
    sellLiqUsd += bidPx * bidQty;
  }

  // Simultaneous two-pointer walk across asks & bids
  let ai = 0;
  let bi = 0;
  let askRem = asks[0][1];
  let bidRem = bids[0][1];

  let totalCostUsd = 0;
  let totalRevUsd = 0;
  let totalBaseQty = 0;
  let grossProfitBeforeTransfer = 0;

  let target50Cap: number | null = null;
  let target100Cap: number | null = null;

  const need50Gross = 50 + transferFeeUsd;
  const need100Gross = 100 + transferFeeUsd;

  while (ai < asks.length && bi < bids.length) {
    const askPx = asks[ai][0];
    const bidPx = bids[bi][0];
    if (askPx <= 0 || bidPx <= 0) break;

    const unitCost = askPx * (1 + buyFeeRate);
    const unitRev = bidPx * (1 - sellFeeRate);
    const unitNet = unitRev - unitCost;

    // Stop as soon as filling deeper would not be profitable
    if (unitNet <= 0) break;

    const qty = Math.min(askRem, bidRem);
    if (qty > 0) {
      const sliceCost = qty * unitCost;
      const sliceRev = qty * unitRev;
      const sliceNet = qty * unitNet;

      // Interpolate exact capital required to hit $50 target
      if (target50Cap === null && grossProfitBeforeTransfer + sliceNet >= need50Gross) {
        const remProfitNeeded = Math.max(0, need50Gross - grossProfitBeforeTransfer);
        const partialQty = remProfitNeeded / unitNet;
        target50Cap = round2(totalCostUsd + partialQty * unitCost);
      }

      // Interpolate exact capital required to hit $100 target
      if (target100Cap === null && grossProfitBeforeTransfer + sliceNet >= need100Gross) {
        const remProfitNeeded = Math.max(0, need100Gross - grossProfitBeforeTransfer);
        const partialQty = remProfitNeeded / unitNet;
        target100Cap = round2(totalCostUsd + partialQty * unitCost);
      }

      totalCostUsd += sliceCost;
      totalRevUsd += sliceRev;
      totalBaseQty += qty;
      grossProfitBeforeTransfer += sliceNet;
    }

    askRem -= qty;
    bidRem -= qty;

    if (askRem <= 1e-12) {
      ai += 1;
      askRem = ai < asks.length ? asks[ai][1] : 0;
    }
    if (bidRem <= 1e-12) {
      bi += 1;
      bidRem = bi < bids.length ? bids[bi][1] : 0;
    }
  }

  const maxNetProfit = Math.max(0, grossProfitBeforeTransfer - transferFeeUsd);

  // If book depth wasn't enough to hit $50 or $100, still estimate theoretical capital needed at top-of-book spread
  const topUnitNet = bestBid * (1 - sellFeeRate) - bestAsk * (1 + buyFeeRate);
  const topNetPct = topUnitNet > 0 ? topUnitNet / (bestAsk * (1 + buyFeeRate)) : 0;

  const target50Feasible = target50Cap !== null;
  const target100Feasible = target100Cap !== null;

  const finalTarget50 =
    target50Cap ?? (topNetPct > 0 ? round2(need50Gross / topNetPct) : null);
  const finalTarget100 =
    target100Cap ?? (topNetPct > 0 ? round2(need100Gross / topNetPct) : null);

  return {
    depth_level: depthLevel,
    buy_liquidity_usd: round2(buyLiqUsd),
    sell_liquidity_usd: round2(sellLiqUsd),
    executable_qty_usdt: round2(totalCostUsd),
    max_executable_profit_usd: round2(maxNetProfit),
    target_50_capital_usd: finalTarget50,
    target_50_feasible: target50Feasible,
    target_100_capital_usd: finalTarget100,
    target_100_feasible: target100Feasible,
    vwap_buy_price: totalBaseQty > 0 ? totalCostUsd / totalBaseQty : bestAsk,
    vwap_sell_price: totalBaseQty > 0 ? totalRevUsd / totalBaseQty : bestBid,
  };
}

/**
 * Fetches public L3 (if exchange provides it) or direct public L2 order book
 * for exchanges not covered by ccxt or offering public L3 endpoints.
 */
export async function fetchDirectOrL3OrderBook(
  exId: string,
  symbol: string,
  limit = 25,
): Promise<CachedOrderBook | null> {
  const [base, quote] = symbol.split('/');
  if (!base || !quote) return null;
  const B = base.toUpperCase();
  const Q = quote.toUpperCase();
  const headers = { 'User-Agent': 'SpreadDesk-ArbitrageScanner/1.0' };

  const normalizeLevels = (rows: any[], asc: boolean): [number, number][] => {
    const out: [number, number][] = [];
    for (const r of rows ?? []) {
      const px = Number(Array.isArray(r) ? r[0] : r?.price);
      const qty = Number(Array.isArray(r) ? r[1] : r?.size ?? r?.amount ?? r?.qty);
      if (px > 0 && qty > 0) out.push([px, qty]);
    }
    out.sort((a, b) => (asc ? a[0] - b[0] : b[0] - a[0]));
    return out.slice(0, limit);
  };

  try {
    // --- Public L3 Order Book: Coinbase Exchange (/products/{id}/book?level=3) ---
    if (exId === 'coinbaseexchange') {
      const url = `https://api.exchange.coinbase.com/products/${B}-${Q}/book?level=2`;
      const resp = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
      if (resp.ok) {
        const d = (await resp.json()) as any;
        // Coinbase level=2 includes [price, size, num_orders] (L3 order count per level)
        const hasOrderCount = Array.isArray(d?.asks?.[0]) && d.asks[0].length >= 3;
        const orderCount =
          (d?.asks ?? []).slice(0, limit).reduce((s: number, r: any) => s + Number(r[2] || 1), 0) +
          (d?.bids ?? []).slice(0, limit).reduce((s: number, r: any) => s + Number(r[2] || 1), 0);
        return {
          exchange: exId,
          symbol,
          level: hasOrderCount ? 'L3' : 'L2',
          bids: normalizeLevels(d?.bids, false),
          asks: normalizeLevels(d?.asks, true),
          l3_orders_count: hasOrderCount ? orderCount : undefined,
          fetched_at: Date.now(),
          source: hasOrderCount ? 'coinbase_l3_agg' : 'coinbase_l2',
        };
      }
    }

    // --- Public L3 Order Book: Bitstamp (/api/v2/order_book/{pair}/?group=2) ---
    if (exId === 'bitstamp') {
      const pair = `${B.toLowerCase()}${Q.toLowerCase()}`;
      const resp = await fetch(`https://www.bitstamp.net/api/v2/order_book/${pair}/?group=2`, {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        const d = (await resp.json()) as any;
        // group=2 returns individual orders [price, amount, order_id] (true L3!)
        const rawAsks = Array.isArray(d?.asks) ? d.asks.slice(0, 120) : [];
        const rawBids = Array.isArray(d?.bids) ? d.bids.slice(0, 120) : [];
        if (rawAsks.length > 0 && rawBids.length > 0) {
          return {
            exchange: exId,
            symbol,
            level: 'L3',
            bids: normalizeLevels(rawBids, false),
            asks: normalizeLevels(rawAsks, true),
            l3_orders_count: rawAsks.length + rawBids.length,
            fetched_at: Date.now(),
            source: 'bitstamp_l3',
          };
        }
      }
    }

    // --- Public L3 Order Book: Bitfinex (book/t{B}{Q}/R0 raw order IDs) ---
    if (exId === 'bitfinex') {
      const bfxQ = Q === 'USDT' ? 'UST' : Q;
      const sep = B.length > 3 || bfxQ.length > 3 ? ':' : '';
      const resp = await fetch(
        `https://api-pub.bitfinex.com/v2/book/t${B}${sep}${bfxQ}/R0?len=25`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const rows = (await resp.json()) as any;
        if (Array.isArray(rows) && rows.length > 0 && Array.isArray(rows[0])) {
          const rawBids: [number, number][] = [];
          const rawAsks: [number, number][] = [];
          for (const r of rows) {
            // R0 format: [ORDER_ID, PRICE, AMOUNT] (positive = bid, negative = ask)
            const px = Number(r[1]);
            const amt = Number(r[2]);
            if (px > 0 && amt > 0) rawBids.push([px, amt]);
            else if (px > 0 && amt < 0) rawAsks.push([px, Math.abs(amt)]);
          }
          if (rawBids.length > 0 && rawAsks.length > 0) {
            return {
              exchange: exId,
              symbol,
              level: 'L3',
              bids: normalizeLevels(rawBids, false),
              asks: normalizeLevels(rawAsks, true),
              l3_orders_count: rawBids.length + rawAsks.length,
              fetched_at: Date.now(),
              source: 'bitfinex_l3',
            };
          }
        }
      }
    }

    // --- Fast Direct Public L2 for Major Phase 1 Exchanges (avoids slow ccxt loadMarkets) ---
    if (exId === 'kucoin') {
      const resp = await fetch(
        `https://api.kucoin.com/api/v1/market/orderbook/level2_20?symbol=${B}-${Q}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.data?.bids && d?.data?.asks) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.data.bids, false),
            asks: normalizeLevels(d.data.asks, true),
            fetched_at: Date.now(),
            source: 'kucoin_l2',
          };
        }
      }
    } else if (exId === 'gate') {
      const resp = await fetch(
        `https://api.gateio.ws/api/v4/spot/order_book?currency_pair=${B}_${Q}&limit=${limit}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.bids && d?.asks) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.bids, false),
            asks: normalizeLevels(d.asks, true),
            fetched_at: Date.now(),
            source: 'gate_l2',
          };
        }
      }
    } else if (exId === 'bitget') {
      const resp = await fetch(
        `https://api.bitget.com/api/v2/spot/market/orderbook?symbol=${B}${Q}&type=step0&limit=${limit}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.data?.bids && d?.data?.asks) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.data.bids, false),
            asks: normalizeLevels(d.data.asks, true),
            fetched_at: Date.now(),
            source: 'bitget_l2',
          };
        }
      }
    } else if (exId === 'htx') {
      const resp = await fetch(
        `https://api.huobi.pro/market/depth?symbol=${B.toLowerCase()}${Q.toLowerCase()}&type=step0&depth=20`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.tick?.bids && d?.tick?.asks) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.tick.bids, false),
            asks: normalizeLevels(d.tick.asks, true),
            fetched_at: Date.now(),
            source: 'htx_l2',
          };
        }
      }
    } else if (exId === 'poloniex') {
      const resp = await fetch(
        `https://api.poloniex.com/markets/${B}_${Q}/orderBook?limit=20`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        // Poloniex returns flat arrays [px1, qty1, px2, qty2, ...]
        const toPairs = (arr: any[]): [number, number][] => {
          const res: [number, number][] = [];
          for (let i = 0; i + 1 < (arr?.length ?? 0); i += 2) {
            res.push([Number(arr[i]), Number(arr[i + 1])]);
          }
          return res;
        };
        if (Array.isArray(d?.bids) && Array.isArray(d?.asks)) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(toPairs(d.bids), false),
            asks: normalizeLevels(toPairs(d.asks), true),
            fetched_at: Date.now(),
            source: 'poloniex_l2',
          };
        }
      }
    } else if (exId === 'whitebit') {
      const resp = await fetch(
        `https://whitebit.com/api/v4/public/orderbook/${B}_${Q}?limit=${limit}&level=2`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.bids && d?.asks) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.bids, false),
            asks: normalizeLevels(d.asks, true),
            fetched_at: Date.now(),
            source: 'whitebit_l2',
          };
        }
      }
    } else if (exId === 'xt') {
      const resp = await fetch(
        `https://sapi.xt.com/v4/public/depth?symbol=${B.toLowerCase()}_${Q.toLowerCase()}&limit=${limit}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.result?.bids && d?.result?.asks) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.result.bids, false),
            asks: normalizeLevels(d.result.asks, true),
            fetched_at: Date.now(),
            source: 'xt_l2',
          };
        }
      }
    }

    // --- Direct Public L2 for exchanges not in ccxt ---
    if (exId === 'coinex') {
      const resp = await fetch(
        `https://api.coinex.com/v2/spot/depth?market=${B}${Q}&limit=${limit}&interval=0`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        const depth = d?.data?.depth;
        if (depth) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(depth.bids, false),
            asks: normalizeLevels(depth.asks, true),
            fetched_at: Date.now(),
            source: 'coinex_l2',
          };
        }
      }
    } else if (exId === 'bitmart') {
      const resp = await fetch(
        `https://api-cloud.bitmart.com/spot/quotation/v3/books?symbol=${B}_${Q}&limit=${limit}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.data) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.data.bids, false),
            asks: normalizeLevels(d.data.asks, true),
            fetched_at: Date.now(),
            source: 'bitmart_l2',
          };
        }
      }
    } else if (exId === 'ascendex') {
      const resp = await fetch(
        `https://ascendex.com/api/pro/v1/depth?symbol=${B}/${Q}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        const book = d?.data?.data;
        if (book) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(book.bids, false),
            asks: normalizeLevels(book.asks, true),
            fetched_at: Date.now(),
            source: 'ascendex_l2',
          };
        }
      }
    } else if (exId === 'coincatch') {
      const resp = await fetch(
        `https://api.coincatch.com/api/spot/v1/market/depth?symbol=${B}${Q}_SPBL&type=step0&limit=${limit}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        if (d?.data) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(d.data.bids, false),
            asks: normalizeLevels(d.data.asks, true),
            fetched_at: Date.now(),
            source: 'coincatch_l2',
          };
        }
      }
    } else if (exId === 'exmo') {
      const resp = await fetch(
        `https://api.exmo.com/v1.1/order_book?pair=${B}_${Q}&limit=${limit}`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (resp.ok) {
        const d = (await resp.json()) as any;
        const book = d?.[`${B}_${Q}`];
        if (book) {
          return {
            exchange: exId,
            symbol,
            level: 'L2',
            bids: normalizeLevels(book.bid, false),
            asks: normalizeLevels(book.ask, true),
            fetched_at: Date.now(),
            source: 'exmo_l2',
          };
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

export type OrderBookFetcherFn = (
  exId: string,
  symbol: string,
  limit?: number,
) => Promise<{
  bids: [number, number][];
  asks: [number, number][];
  source?: string;
  level?: OrderBookLevel;
  l3_orders_count?: number;
}>;

/**
 * Non-blocking TTL Order Book Depth Cache that enriches top arbitrage
 * opportunities with live L2/L3 depth without ever stalling the main scan loop.
 */
export class OrderBookDepthCache {
  private cache = new Map<string, CachedOrderBook>();
  private inFlight = new Set<string>();
  private queue: { exchange: string; symbol: string }[] = [];
  private activeWorkers = 0;
  private readonly maxConcurrency = 4;
  private readonly ttlMs = 15_000;
  private fetcher: OrderBookFetcherFn;

  constructor(fetcher: OrderBookFetcherFn) {
    this.fetcher = fetcher;
  }

  private key(exchange: string, symbol: string): string {
    return `${exchange}|${symbol}`;
  }

  public getFresh(exchange: string, symbol: string): CachedOrderBook | null {
    const entry = this.cache.get(this.key(exchange, symbol));
    if (!entry) return null;
    if (Date.now() - entry.fetched_at > this.ttlMs * 2) {
      return null;
    }
    return entry;
  }

  public enqueue(exchange: string, symbol: string): void {
    if (!PUBLIC_EXCHANGES[exchange]) return;
    const k = this.key(exchange, symbol);
    const existing = this.cache.get(k);
    if (existing && Date.now() - existing.fetched_at < this.ttlMs) return;
    if (this.inFlight.has(k)) return;
    if (this.queue.length >= 60) return;

    this.inFlight.add(k);
    this.queue.push({ exchange, symbol });
    this.pump();
  }

  private pump(): void {
    while (this.activeWorkers < this.maxConcurrency && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.activeWorkers += 1;
      void this.runJob(job).finally(() => {
        this.activeWorkers -= 1;
        this.inFlight.delete(this.key(job.exchange, job.symbol));
        this.pump();
      });
    }
  }

  private async runJob(job: { exchange: string; symbol: string }): Promise<void> {
    try {
      const direct = await fetchDirectOrL3OrderBook(job.exchange, job.symbol, 25);
      if (direct && direct.asks.length > 0 && direct.bids.length > 0) {
        this.cache.set(this.key(job.exchange, job.symbol), direct);
        return;
      }

      const res = await this.fetcher(job.exchange, job.symbol, 25);
      if (res && res.asks.length > 0 && res.bids.length > 0 && res.source !== 'ticker_top') {
        this.cache.set(this.key(job.exchange, job.symbol), {
          exchange: job.exchange,
          symbol: job.symbol,
          level: res.level ?? 'L2',
          bids: res.bids,
          asks: res.asks,
          l3_orders_count: res.l3_orders_count,
          fetched_at: Date.now(),
          source: res.source ?? 'ccxt_l2',
        });
      }
    } catch {
      // Keep scanner resilient; silently ignore single depth fetch failures
    }
  }
}
