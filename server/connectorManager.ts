/**
 * 24/7 Fault-Tolerant Exchange Collector & Watchdog Manager.
 * One isolated async worker per exchange with ccxt.pro WS -> ccxt REST fallback -> Direct REST,
 * exponential backoff, and supervisor watchdog.
 */
import ccxt from 'ccxt';
import { ExchangeErrorEvent, ExchangeHealthStatus, TickerData } from './models';
import { ExchangeMeta, PUBLIC_EXCHANGES } from './registry';
import { PublicWalletPoller } from './walletPoller';
import { fetchDirectOrL3OrderBook } from './orderBookDepth';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export interface TickerSource {
  tickers: Record<string, Record<string, TickerData>>;
}

export class ExchangeConnectorManager implements TickerSource {
  public walletPoller: PublicWalletPoller;
  public tickers: Record<string, Record<string, TickerData>> = {};
  public health: Record<string, ExchangeHealthStatus> = {};
  public errors: ExchangeErrorEvent[] = [];
  public startedAt: number = Date.now() / 1000;

  private workerGen: Record<string, number> = {};
  private heartbeats: Record<string, number> = {};
  private l2Clients = new Map<string, any>();
  private running = false;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private ccxtProNamespace: Record<string, any> | null;
  private ccxtVersion: string;

  constructor(walletPoller: PublicWalletPoller) {
    this.walletPoller = walletPoller;
    const ccxtAny = ccxt as any;
    this.ccxtProNamespace = ccxtAny.pro ?? null;
    this.ccxtVersion = String(ccxtAny.version ?? '4.4.0');

    const ccxtExSet = new Set<string>(Array.isArray(ccxtAny.exchanges) ? ccxtAny.exchanges : []);
    const ccxtProSet = new Set<string>(
      Array.isArray(this.ccxtProNamespace?.exchanges) ? this.ccxtProNamespace!.exchanges : [],
    );

    for (const [exId, meta] of Object.entries(PUBLIC_EXCHANGES)) {
      this.tickers[exId] = {};
      const cOk = Boolean(meta.ccxt_id && ccxtExSet.has(meta.ccxt_id));
      const pOk = Boolean(meta.ccxt_id && ccxtProSet.has(meta.ccxt_id));
      const engine: ExchangeHealthStatus['engine'] = pOk
        ? 'ccxt.pro'
        : cOk
          ? 'ccxt'
          : 'direct_rest';
      this.health[exId] = {
        exchange: exId,
        name: meta.name,
        code: meta.code,
        phase: 'no_api_public',
        enabled_buy: true,
        enabled_sell: true,
        engine,
        ws_supported: pOk,
        ws_connected: false,
        api_connected: false,
        ccxt_available: cOk,
        ccxt_pro_available: pOk,
        status: 'reconnecting',
        latency_ms: null,
        ticker_count: 0,
        wallet_coins_count: 0,
        wallet_last_sync_sec: null,
        reconnect_count: 0,
        error_count: 0,
        last_error: null,
        last_heartbeat_sec: null,
      };
    }
  }

  public recordError(
    exchangeId: string,
    layer: ExchangeErrorEvent['layer'],
    message: string,
  ): void {
    const ev: ExchangeErrorEvent = {
      timestamp: Date.now() / 1000,
      exchange: exchangeId,
      layer,
      message: message.slice(0, 240),
    };
    this.errors.unshift(ev);
    if (this.errors.length > 250) {
      this.errors.length = 250;
    }
    const h = this.health[exchangeId];
    if (h) {
      h.error_count += 1;
      h.last_error = ev.message;
    }
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.startedAt = Date.now() / 1000;

    const exchangeIds = Object.keys(PUBLIC_EXCHANGES);
    exchangeIds.forEach((exId, idx) => {
      // Stagger worker startup slightly so initial HTTP boot is instantaneous
      setTimeout(() => {
        if (this.running) {
          this.spawnWorker(exId);
        }
      }, idx * 75);
    });

    this.watchdogTimer = setInterval(() => this.runWatchdog(), 15_000);
  }

  public stop(): void {
    this.running = false;
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    for (const exId of Object.keys(this.workerGen)) {
      this.workerGen[exId] = (this.workerGen[exId] ?? 0) + 1;
    }
    for (const ex of this.l2Clients.values()) {
      void ex?.close?.().catch(() => {});
    }
    this.l2Clients.clear();
  }

  private spawnWorker(exId: string): void {
    const nextGen = (this.workerGen[exId] ?? 0) + 1;
    this.workerGen[exId] = nextGen;
    this.heartbeats[exId] = Date.now() / 1000;
    void this.runExchangeWorker(exId, nextGen);
  }

  public restartExchange(exId: string): boolean {
    if (!(exId in PUBLIC_EXCHANGES)) return false;
    const h = this.health[exId];
    h.reconnect_count += 1;
    h.status = 'reconnecting';
    this.spawnWorker(exId);
    return true;
  }

  private isAlive(exId: string, gen: number): boolean {
    return this.running && this.workerGen[exId] === gen;
  }

  private runWatchdog(): void {
    if (!this.running) return;
    const now = Date.now() / 1000;
    for (const exId of Object.keys(PUBLIC_EXCHANGES)) {
      const hb = this.heartbeats[exId];
      if (hb && now - hb > 90) {
        this.recordError(exId, 'watchdog', 'Worker heartbeat stalled >90s — auto-restarting');
        this.health[exId].reconnect_count += 1;
        this.spawnWorker(exId);
      }
    }
  }

  private async runExchangeWorker(exId: string, gen: number): Promise<void> {
    const meta = PUBLIC_EXCHANGES[exId];
    const h = this.health[exId];
    let backoffMs = 2000;

    while (this.isAlive(exId, gen)) {
      try {
        if (meta.ccxt_id && h.ccxt_available) {
          if (h.ccxt_pro_available && this.ccxtProNamespace) {
            await this.runCcxtProOrRest(meta, gen);
          } else {
            await this.runCcxtRestLoop(meta, gen, false);
          }
        } else {
          await this.runDirectRestLoop(meta, gen);
        }
        backoffMs = 2000;
      } catch (err) {
        if (!this.isAlive(exId, gen)) return;
        h.ws_connected = false;
        h.api_connected = false;
        h.status = 'error';
        const msg = err instanceof Error ? err.message : String(err);
        this.recordError(exId, meta.ccxt_id ? 'ccxt' : 'rest', msg);
        h.reconnect_count += 1;
        this.heartbeats[exId] = Date.now() / 1000;
        await sleep(backoffMs);
        backoffMs = Math.min(Math.round(backoffMs * 1.8), 30_000);
      }
    }
  }

  private async runCcxtProOrRest(meta: ExchangeMeta, gen: number): Promise<void> {
    const exId = meta.id;
    const h = this.health[exId];
    const ProCtor = meta.ccxt_id ? this.ccxtProNamespace?.[meta.ccxt_id] : null;

    if (ProCtor) {
      const ex = new ProCtor({
        enableRateLimit: true,
        timeout: 15000,
        options: { defaultType: 'spot' },
      });
      try {
        if (ex?.has?.watchTickers) {
          h.engine = 'ccxt.pro';
          while (this.isAlive(exId, gen)) {
            const t0 = performance.now();
            const rawTickers = await withTimeout<Record<string, any>>(
              ex.watchTickers(),
              18_000,
              `${exId} watchTickers`,
            );
            if (!this.isAlive(exId, gen)) return;
            const latency = performance.now() - t0;
            const count = this.ingestCcxtTickers(exId, rawTickers);
            if (count > 0) {
              h.ws_connected = true;
              h.api_connected = true;
              h.status = 'connected';
              h.latency_ms = Math.round(Math.min(latency, 9999) * 10) / 10;
              h.ticker_count = Object.keys(this.tickers[exId]).length;
              this.heartbeats[exId] = Date.now() / 1000;
            }
            await sleep(500);
          }
          return;
        }
      } catch (err) {
        if (!this.isAlive(exId, gen)) return;
        h.ws_connected = false;
        const msg = err instanceof Error ? err.message : String(err);
        this.recordError(exId, 'ws', `WS fallback to REST: ${msg.slice(0, 140)}`);
      } finally {
        await ex.close?.().catch(() => {});
      }
    }

    await this.runCcxtRestLoop(meta, gen, true);
  }

  private async runCcxtRestLoop(
    meta: ExchangeMeta,
    gen: number,
    isFallback: boolean,
  ): Promise<void> {
    const exId = meta.id;
    const h = this.health[exId];
    const CcxtCtor = meta.ccxt_id ? (ccxt as any)[meta.ccxt_id] : null;
    if (!CcxtCtor) return;

    const ex = new CcxtCtor({
      enableRateLimit: true,
      timeout: 15000,
      options: { defaultType: 'spot' },
    });
    const baseIntervalMs = exId === 'cex' ? 16_000 : 6_000;
    let errBackoffMs = 12_000;

    try {
      h.engine = 'ccxt';
      while (this.isAlive(exId, gen)) {
        const t0 = performance.now();
        try {
          if (!ex?.has?.fetchTickers) {
            throw new Error('fetchTickers not supported');
          }
          const rawTickers = await withTimeout<Record<string, any>>(
            ex.fetchTickers(),
            18_000,
            `${exId} fetchTickers`,
          );
          if (!this.isAlive(exId, gen)) return;
          const latency = performance.now() - t0;
          const count = this.ingestCcxtTickers(exId, rawTickers);
          h.api_connected = true;
          h.ws_connected = false;
          h.status = isFallback ? 'rest_fallback' : 'connected';
          h.latency_ms = Math.round(latency * 10) / 10;
          h.ticker_count = Object.keys(this.tickers[exId]).length;
          this.heartbeats[exId] = Date.now() / 1000;
          errBackoffMs = 12_000;
          if (count === 0) {
            await sleep(5000);
          }
        } catch (err) {
          if (!this.isAlive(exId, gen)) return;
          h.api_connected = false;
          h.status = 'error';
          const msg = err instanceof Error ? err.message : String(err);
          this.recordError(exId, 'rest', msg);
          this.heartbeats[exId] = Date.now() / 1000;
          const isRateOrGeo = /403|429|503|rate limit/i.test(msg);
          await sleep(isRateOrGeo ? Math.max(errBackoffMs, 25_000) : errBackoffMs);
          errBackoffMs = Math.min(errBackoffMs * 2, 60_000);
          continue;
        }
        await sleep(baseIntervalMs);
      }
    } finally {
      await ex.close?.().catch(() => {});
    }
  }

  private async runDirectRestLoop(meta: ExchangeMeta, gen: number): Promise<void> {
    const exId = meta.id;
    const h = this.health[exId];
    h.engine = 'direct_rest';

    if (!meta.public_ticker_url) {
      h.status = 'disabled';
      while (this.isAlive(exId, gen)) {
        this.heartbeats[exId] = Date.now() / 1000;
        await sleep(30_000);
      }
      return;
    }

    let errBackoffMs = 15_000;

    while (this.isAlive(exId, gen)) {
      const t0 = performance.now();
      try {
        const resp = await fetch(meta.public_ticker_url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(15_000),
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const data = await resp.json();
        if (!this.isAlive(exId, gen)) return;
        const latency = performance.now() - t0;
        this.ingestDirectTickers(exId, data);
        h.api_connected = true;
        h.ws_connected = false;
        h.status = 'connected';
        h.latency_ms = Math.round(latency * 10) / 10;
        h.ticker_count = Object.keys(this.tickers[exId]).length;
        this.heartbeats[exId] = Date.now() / 1000;
        errBackoffMs = 15_000;
      } catch (err) {
        if (!this.isAlive(exId, gen)) return;
        h.api_connected = false;
        h.status = 'error';
        const msg = err instanceof Error ? err.message : String(err);
        this.recordError(exId, 'rest', msg);
        this.heartbeats[exId] = Date.now() / 1000;
        await sleep(errBackoffMs);
        errBackoffMs = Math.min(errBackoffMs * 2, 60_000);
        continue;
      }
      await sleep(6000);
    }
  }

  public ingestCcxtTickers(exId: string, rawTickers: Record<string, any>): number {
    if (!rawTickers || typeof rawTickers !== 'object') return 0;
    const nowMs = Date.now();
    const store = this.tickers[exId] ?? (this.tickers[exId] = {});
    let added = 0;

    for (const [sym, t] of Object.entries(rawTickers)) {
      if (!sym.includes('/') || sym.includes(':') || !t || typeof t !== 'object') continue;
      const [base, quote] = sym.split('/', 2);
      const q = quote.toUpperCase();
      if (q !== 'USDT' && q !== 'USDC' && q !== 'USD') continue;

      const bid = Number(t.bid || t.last || 0);
      const ask = Number(t.ask || t.last || 0);
      const last = Number(t.last || bid || ask || 0);
      if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0 || ask < bid * 0.5) {
        continue;
      }

      let qvol = Number(t.quoteVolume || 0);
      if ((!Number.isFinite(qvol) || qvol === 0) && t.baseVolume && last) {
        qvol = Number(t.baseVolume) * last;
      }
      if (!Number.isFinite(qvol)) qvol = 0;

      store[sym] = {
        exchange: exId,
        symbol: sym,
        base: base.toUpperCase(),
        quote: q,
        bid,
        ask,
        last,
        quote_volume_24h: qvol,
        bid_volume: Number(t.bidVolume || 0) || 0,
        ask_volume: Number(t.askVolume || 0) || 0,
        timestamp_ms: Number(t.timestamp) || nowMs,
      };
      added += 1;
    }

    return added;
  }

  public ingestDirectTickers(exId: string, data: any): number {
    const nowMs = Date.now();
    const store = this.tickers[exId] ?? (this.tickers[exId] = {});
    let added = 0;

    const put = (
      base: string,
      quote: string,
      bid: number,
      ask: number,
      last: number,
      qvol = 0,
    ) => {
      const q = quote.toUpperCase();
      const b = base.toUpperCase();
      if (
        (q !== 'USDT' && q !== 'USDC' && q !== 'USD') ||
        !Number.isFinite(bid) ||
        !Number.isFinite(ask) ||
        bid <= 0 ||
        ask <= 0
      ) {
        return;
      }
      const sym = `${b}/${q}`;
      store[sym] = {
        exchange: exId,
        symbol: sym,
        base: b,
        quote: q,
        bid,
        ask,
        last: Number.isFinite(last) && last > 0 ? last : bid,
        quote_volume_24h: Number.isFinite(qvol) ? qvol : 0,
        bid_volume: 0,
        ask_volume: 0,
        timestamp_ms: nowMs,
      };
      added += 1;
    };

    if (exId === 'coinex') {
      for (const item of data?.data ?? []) {
        const mkt = String(item?.market ?? '');
        for (const q of ['USDT', 'USDC']) {
          if (mkt.endsWith(q) && mkt.length > q.length) {
            const last = Number(item?.last || 0);
            put(mkt.slice(0, -q.length), q, last, last, last, Number(item?.value || 0));
            break;
          }
        }
      }
    } else if (exId === 'bitmart') {
      for (const row of data?.data ?? []) {
        if (Array.isArray(row) && row.length >= 11) {
          const parts = String(row[0]).split('_');
          if (parts.length === 2) {
            const last = Number(row[1] || 0);
            const bid = Number(row[8] || last);
            const ask = Number(row[10] || last);
            put(parts[0], parts[1], bid, ask, last, Number(row[3] || 0));
          }
        }
      }
    } else if (exId === 'ascendex') {
      for (const item of data?.data ?? []) {
        const sym = String(item?.symbol ?? '');
        if (sym.includes('/')) {
          const [b, q] = sym.split('/', 2);
          const bidArr = item?.bid ?? [0];
          const askArr = item?.ask ?? [0];
          const last = Number(item?.close || 0);
          const bid = Number(bidArr[0] || last);
          const ask = Number(askArr[0] || last);
          put(b, q, bid, ask, last, Number(item?.volume || 0) * last);
        }
      }
    } else if (exId === 'coincatch') {
      for (const item of data?.data ?? []) {
        const sym = String(item?.symbol ?? '');
        for (const q of ['USDT', 'USDC']) {
          if (sym.endsWith(q) && sym.length > q.length) {
            const last = Number(item?.close || 0);
            const bid = Number(item?.buyOne || last);
            const ask = Number(item?.sellOne || last);
            put(sym.slice(0, -q.length), q, bid, ask, last, Number(item?.usdtVol || 0));
            break;
          }
        }
      }
    } else if (exId === 'exmo' && data && typeof data === 'object') {
      for (const [sym, item] of Object.entries<any>(data)) {
        if (sym.includes('_') && item && typeof item === 'object') {
          const [b, q] = sym.split('_', 2);
          put(
            b,
            q,
            Number(item.buy_price || 0),
            Number(item.sell_price || 0),
            Number(item.last_trade || 0),
            Number(item.vol_curr || 0),
          );
        }
      }
    }

    return added;
  }

  public async fetchL2OrderBook(exId: string, symbol: string, limit = 25) {
    const meta = PUBLIC_EXCHANGES[exId];
    const fallbackFromTicker = () => {
      const t = this.tickers[exId]?.[symbol];
      if (!t) {
        return { exchange: exId, symbol, bids: [] as [number, number][], asks: [] as [number, number][], source: 'unavailable', level: 'L1' as const };
      }
      return {
        exchange: exId,
        symbol,
        bids: [[t.bid, Math.max(t.bid_volume, 100 / Math.max(t.bid, 1e-9))]] as [number, number][],
        asks: [[t.ask, Math.max(t.ask_volume, 100 / Math.max(t.ask, 1e-9))]] as [number, number][],
        source: 'ticker_top',
        level: 'L1' as const,
      };
    };

    // Try L3 (Coinbase, Bitstamp) or direct public L2 (CoinEx, BitMart, AscendEX, CoinCatch, EXMO)
    const direct = await fetchDirectOrL3OrderBook(exId, symbol, limit);
    if (direct && (direct.bids.length > 0 || direct.asks.length > 0)) {
      return {
        exchange: exId,
        symbol,
        bids: direct.bids,
        asks: direct.asks,
        timestamp: direct.fetched_at,
        source: direct.source,
        level: direct.level,
        l3_orders_count: direct.l3_orders_count,
      };
    }

    if (!meta || !meta.ccxt_id) {
      return fallbackFromTicker();
    }

    const CcxtCtor = (ccxt as any)[meta.ccxt_id];
    if (!CcxtCtor) {
      return fallbackFromTicker();
    }

    let ex = this.l2Clients.get(exId);
    if (!ex) {
      ex = new CcxtCtor({
        enableRateLimit: true,
        timeout: 6000,
        options: { defaultType: 'spot' },
      });
      this.l2Clients.set(exId, ex);
    }

    try {
      const ob = await withTimeout<any>(
        ex.fetchOrderBook(symbol, limit),
        12000,
        `${exId} fetchOrderBook`,
      );
      return {
        exchange: exId,
        symbol,
        bids: (Array.isArray(ob?.bids) ? ob.bids.slice(0, limit) : []) as [number, number][],
        asks: (Array.isArray(ob?.asks) ? ob.asks.slice(0, limit) : []) as [number, number][],
        timestamp: ob?.timestamp ?? Date.now(),
        source: 'ccxt_l2',
        level: 'L2' as const,
      };
    } catch (err) {
      const fallback = fallbackFromTicker();
      if (fallback.bids.length > 0 || fallback.asks.length > 0) {
        return fallback;
      }
      return {
        exchange: exId,
        symbol,
        bids: [] as [number, number][],
        asks: [] as [number, number][],
        level: 'L1' as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public getHealthSnapshot(buySet: Set<string>, sellSet: Set<string>) {
    const now = Date.now() / 1000;
    const items: ExchangeHealthStatus[] = [];
    let wsUp = 0;
    let apiUp = 0;
    let errEx = 0;

    for (const [exId, h] of Object.entries(this.health)) {
      h.enabled_buy = buySet.has(exId);
      h.enabled_sell = sellSet.has(exId);
      h.wallet_coins_count = this.walletPoller.getWalletCount(exId);
      h.wallet_last_sync_sec = this.walletPoller.getLastSyncAge(exId);
      const hb = this.heartbeats[exId];
      h.last_heartbeat_sec = hb ? Math.max(0, Math.floor(now - hb)) : null;
      if (h.ws_connected) wsUp += 1;
      if (h.api_connected) apiUp += 1;
      if (h.status === 'error') errEx += 1;
      items.push({ ...h });
    }

    return {
      uptime_sec: Math.max(0, Math.floor(now - this.startedAt)),
      ccxt_version: this.ccxtVersion,
      ccxt_pro_bundled: Boolean(this.ccxtProNamespace),
      total_exchanges: items.length,
      ws_connected_count: wsUp,
      api_connected_count: apiUp,
      error_exchange_count: errEx,
      exchanges: items,
      recent_errors: this.errors.slice(0, 60),
    };
  }
}
