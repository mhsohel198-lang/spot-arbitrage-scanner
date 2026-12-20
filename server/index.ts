/**
 * SpreadDesk Node.js Server — Express REST API + WebSocket Stream + Static SPA Host.
 * Runs as a single process on 0.0.0.0:3000 for AI Studio compatibility.
 */
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

import { AnalyticsStore } from './analyticsStore';
import { ArbitrageEngine } from './arbitrageEngine';
import { ExchangeConnectorManager } from './connectorManager';
import {
  ArbitrageOpportunity,
  createDefaultConfig,
  FeedMode,
  sanitizeConfig,
  ScannerConfig,
  ScanStats,
} from './models';
import {
  getAllPublicExchangeIds,
  PHASE2_API_EXCHANGES,
  PHASE2_ENABLED,
  PUBLIC_EXCHANGES,
} from './registry';
import { PublicWalletPoller } from './walletPoller';
import { OrderBookDepthCache } from './orderBookDepth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const FRONTEND_DIST = path.join(ROOT_DIR, 'frontend', 'dist');
const CONFIG_PATH = path.join(ROOT_DIR, 'data', 'config.json');

const FEED_INTERVAL_SEC: Record<FeedMode, number> = {
  live: 2.0,
  '5s': 5.0,
  '15s': 15.0,
  '30s': 30.0,
  '1m': 60.0,
  '2m': 120.0,
  '5m': 300.0,
  '10m': 600.0,
  manual: 0.0,
};

class ScannerState {
  public config: ScannerConfig;
  public walletPoller: PublicWalletPoller;
  public connectors: ExchangeConnectorManager;
  public depthCache: OrderBookDepthCache;
  public engine: ArbitrageEngine;
  public analytics: AnalyticsStore;

  public latestOpportunities: ArbitrageOpportunity[] = [];
  public latestStats: ScanStats = {
    collisions_count: 0,
    paused_wallets_count: 0,
    total_opportunities: 0,
  };
  public lastScanTs: number = Date.now() / 1000;
  public wsClients = new Set<WebSocket>();

  private scanTimer: NodeJS.Timeout | null = null;
  private lastBroadcastTs = 0;

  constructor() {
    this.config = this.loadConfig();
    this.walletPoller = new PublicWalletPoller(180);
    this.connectors = new ExchangeConnectorManager(this.walletPoller);
    this.walletPoller.onError = (exId, layer, msg) =>
      this.connectors.recordError(exId, layer, msg);
    this.depthCache = new OrderBookDepthCache((exId, sym, lim) =>
      this.connectors.fetchL2OrderBook(exId, sym, lim),
    );
    this.engine = new ArbitrageEngine(this.connectors, this.walletPoller, this.depthCache);
    this.analytics = new AnalyticsStore();
  }

  private loadConfig(): ScannerConfig {
    const allIds = getAllPublicExchangeIds();
    const fallback = createDefaultConfig(allIds);
    const valid = new Set(allIds);
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
        return sanitizeConfig(raw, valid, fallback);
      }
    } catch {
      // fall back to default config
    }
    return fallback;
  }

  public saveConfig(): void {
    try {
      fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.config, null, 2), 'utf-8');
    } catch {
      // ephemeral filesystem fallback — keep config in memory
    }
  }

  public start(): void {
    this.walletPoller.start();
    this.connectors.start();
    this.scanTimer = setInterval(() => this.tickScanLoop(), 1000);
  }

  public stop(): void {
    if (this.scanTimer) {
      clearInterval(this.scanTimer);
      this.scanTimer = null;
    }
    this.connectors.stop();
    this.walletPoller.stop();
  }

  public runScanOnce(broadcast = true) {
    const { opportunities, stats } = this.engine.scan(this.config);
    this.latestOpportunities = opportunities;
    this.latestStats = stats;
    this.lastScanTs = Date.now() / 1000;
    this.analytics.recordOpportunities(opportunities, this.lastScanTs);

    const payload = {
      type: 'scan_update',
      timestamp: this.lastScanTs,
      stats,
      opportunities,
    };

    if (broadcast && this.wsClients.size > 0) {
      this.broadcast(payload);
    }
    return payload;
  }

  private tickScanLoop(): void {
    try {
      if (!this.config.running) return;
      const mode = this.config.feed_mode;
      const interval = FEED_INTERVAL_SEC[mode] ?? 2.0;
      const now = Date.now() / 1000;

      if (mode === 'manual') {
        if (now - this.lastScanTs >= 10.0) {
          this.runScanOnce(false);
        }
      } else if (now - this.lastBroadcastTs >= interval) {
        this.runScanOnce(true);
        this.lastBroadcastTs = now;
      }
    } catch (err) {
      console.error('Scan loop error (auto-recovering):', err);
    }
  }

  private broadcast(message: unknown): void {
    const text = JSON.stringify(message);
    for (const ws of Array.from(this.wsClients)) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(text);
        } catch {
          this.wsClients.delete(ws);
        }
      } else if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        this.wsClients.delete(ws);
      }
    }
  }
}

const state = new ScannerState();
const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// ==================== REST API ROUTES ====================

app.get('/api/healthz', (_req, res) => {
  res.json({
    status: 'ok',
    uptime_sec: Math.max(0, Math.floor(Date.now() / 1000 - state.connectors.startedAt)),
  });
});

app.get('/api/exchanges', (_req, res) => {
  const active = Object.values(PUBLIC_EXCHANGES).map((m) => ({
    id: m.id,
    name: m.name,
    code: m.code,
    ws_supported: m.ws_supported,
    taker_fee_pct: Math.round(m.taker_fee * 100 * 1000) / 1000,
    wallet_api_type: m.wallet_api_type,
    notes: m.notes ?? '',
  }));
  res.json({
    phase1_public_exchanges: active,
    phase2_api_exchanges_enabled: PHASE2_ENABLED,
    phase2_locked_exchanges: Object.keys(PHASE2_API_EXCHANGES),
  });
});

app.get('/api/config', (_req, res) => {
  res.json(state.config);
});

app.put('/api/config', (req, res) => {
  const valid = new Set(getAllPublicExchangeIds());
  state.config = sanitizeConfig(req.body, valid, state.config);
  state.saveConfig();
  const scan = state.runScanOnce(true);
  res.json({ config: state.config, scan });
});

app.post('/api/scan/refresh', (_req, res) => {
  res.json(state.runScanOnce(true));
});

app.get('/api/opportunities', (_req, res) => {
  res.json({
    timestamp: state.lastScanTs,
    stats: state.latestStats,
    opportunities: state.latestOpportunities,
  });
});

app.get('/api/orderbook/:exchangeId/:base/:quote', async (req, res) => {
  const { exchangeId, base, quote } = req.params;
  if (!(exchangeId in PUBLIC_EXCHANGES)) {
    res.status(404).json({ detail: 'Exchange not in active Phase 1 registry' });
    return;
  }
  const symbol = `${base.toUpperCase()}/${quote.toUpperCase()}`;
  const ob = await state.connectors.fetchL2OrderBook(exchangeId, symbol);
  res.json(ob);
});

app.get('/api/analytics', (_req, res) => {
  res.json(state.analytics.get24hSummary());
});

app.get('/api/health', (_req, res) => {
  res.json(
    state.connectors.getHealthSnapshot(
      new Set(state.config.buy_exchanges),
      new Set(state.config.sell_exchanges),
    ),
  );
});

app.post('/api/health/restart/:exchangeId', (req, res) => {
  const { exchangeId } = req.params;
  const ok = state.connectors.restartExchange(exchangeId);
  if (!ok) {
    res.status(404).json({ detail: 'Unknown exchange' });
    return;
  }
  res.json({ restarted: exchangeId });
});

// ==================== STATIC FRONTEND SPA ====================

if (fs.existsSync(FRONTEND_DIST)) {
  app.use(express.static(FRONTEND_DIST));
  app.get(/.*/, (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) {
      next();
      return;
    }
    res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(503)
      .send('Frontend build not found. Run `npm run build:frontend` before starting the server.');
  });
}

// ==================== HTTP + WEBSOCKET SERVER ====================

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/stream' });

wss.on('connection', (ws) => {
  state.wsClients.add(ws);
  try {
    ws.send(
      JSON.stringify({
        type: 'scan_update',
        timestamp: state.lastScanTs,
        stats: state.latestStats,
        opportunities: state.latestOpportunities,
      }),
    );
  } catch {
    state.wsClients.delete(ws);
  }

  ws.on('message', (raw) => {
    const msg = raw.toString().trim();
    if (msg === 'refresh') {
      state.runScanOnce(true);
    } else if (msg === 'ping') {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() / 1000 }));
      }
    }
  });

  ws.on('close', () => state.wsClients.delete(ws));
  ws.on('error', () => state.wsClients.delete(ws));
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

server.listen(PORT, HOST, () => {
  console.log(`SpreadDesk server listening on http://${HOST}:${PORT}`);
  state.start();
});

const shutdown = () => {
  state.stop();
  wss.close();
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
