import React, { useEffect, useRef, useState } from 'react';
import { Activity, BarChart3, Lock, Radar, Wifi, WifiOff } from 'lucide-react';
import {
  ArbitrageOpportunity,
  ExchangeMetaInfo,
  ScannerConfig,
  ScanStats,
} from './types';
import { SpotScannerView } from './components/SpotScannerView';
import { ScanAnalyticsDrawer } from './components/ScanAnalyticsDrawer';
import { ScannerHealthDrawer } from './components/ScannerHealthDrawer';
import { L2OrderBookModal } from './components/L2OrderBookModal';

type DrawerTab = 'scanner' | 'analytics' | 'health';

export default function App() {
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab>('scanner');
  const [config, setConfig] = useState<ScannerConfig | null>(null);
  const [exchanges, setExchanges] = useState<ExchangeMetaInfo[]>([]);
  const [phase2Locked, setPhase2Locked] = useState<string[]>([]);
  const [opportunities, setOpportunities] = useState<ArbitrageOpportunity[]>([]);
  const [stats, setStats] = useState<ScanStats>({
    collisions_count: 0,
    paused_wallets_count: 0,
    total_opportunities: 0,
  });
  const [lastScanTs, setLastScanTs] = useState<number>(Date.now() / 1000);
  const [lastScanAge, setLastScanAge] = useState<number>(0);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [l2Opp, setL2Opp] = useState<ArbitrageOpportunity | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  // Initial metadata + config load
  useEffect(() => {
    Promise.all([
      fetch('/api/config').then((r) => r.json()),
      fetch('/api/exchanges').then((r) => r.json()),
      fetch('/api/opportunities').then((r) => r.json()),
    ]).then(([cfg, exRes, oppRes]) => {
      setConfig(cfg);
      setExchanges(exRes.phase1_public_exchanges || []);
      setPhase2Locked(exRes.phase2_locked_exchanges || []);
      setOpportunities(oppRes.opportunities || []);
      if (oppRes.stats) setStats(oppRes.stats);
      if (oppRes.timestamp) setLastScanTs(oppRes.timestamp);
    });
  }, []);

  // Auto-reconnecting WebSocket stream
  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/stream`);
      wsRef.current = ws;

      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'scan_update') {
            setOpportunities(msg.opportunities || []);
            if (msg.stats) setStats(msg.stats);
            if (msg.timestamp) setLastScanTs(msg.timestamp);
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  // Tick freshness age every second
  useEffect(() => {
    const id = setInterval(() => {
      setLastScanAge(Math.max(0, Math.floor(Date.now() / 1000 - lastScanTs)));
    }, 1000);
    return () => clearInterval(id);
  }, [lastScanTs]);

  const handleUpdateConfig = async (next: ScannerConfig) => {
    setConfig(next);
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.scan) {
        setOpportunities(data.scan.opportunities || []);
        if (data.scan.stats) setStats(data.scan.stats);
        if (data.scan.timestamp) setLastScanTs(data.scan.timestamp);
      }
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/scan/refresh', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setOpportunities(data.opportunities || []);
        if (data.stats) setStats(data.stats);
        if (data.timestamp) setLastScanTs(data.timestamp);
      }
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      {/* Top Navigation & Drawer Switcher */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0b101b]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 ring-1 ring-emerald-500/40">
              <Radar className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">
                SpreadDesk Spot Arbitrage Scanner
              </h1>
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span className="text-emerald-400">Phase 1: {exchanges.length} Public No-API Exchanges</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-slate-500" title={`Locked until requested: ${phase2Locked.join(', ')}`}>
                  <Lock className="h-3 w-3" /> {phase2Locked.length} API Exchanges Deferred
                </span>
              </div>
            </div>
          </div>

          {/* Three Main Drawers */}
          <nav className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-[#090d16] p-1">
            <button
              onClick={() => setActiveDrawer('scanner')}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'scanner'
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Radar className="h-3.5 w-3.5" />
              Spot Scanner
            </button>
            <button
              onClick={() => setActiveDrawer('analytics')}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'analytics'
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Scan Analytics
            </button>
            <button
              onClick={() => setActiveDrawer('health')}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                activeDrawer === 'health'
                  ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Scanner Health
            </button>
          </nav>

          {/* WS Live Badge */}
          <div className="flex items-center gap-2 font-mono text-xs">
            {wsConnected ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-400">
                <Wifi className="h-3.5 w-3.5" /> WS LIVE
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-400">
                <WifiOff className="h-3.5 w-3.5" /> RECONNECTING
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Active Drawer Content */}
      <main className="mx-auto max-w-[1600px] px-4 py-5">
        {activeDrawer === 'scanner' && config && (
          <SpotScannerView
            config={config}
            exchanges={exchanges}
            opportunities={opportunities}
            stats={stats}
            lastScanAge={lastScanAge}
            onUpdateConfig={handleUpdateConfig}
            onManualRefresh={handleManualRefresh}
            onOpenL2={setL2Opp}
            refreshing={refreshing}
          />
        )}
        {activeDrawer === 'analytics' && <ScanAnalyticsDrawer />}
        {activeDrawer === 'health' && <ScannerHealthDrawer />}
      </main>

      <L2OrderBookModal opportunity={l2Opp} onClose={() => setL2Opp(null)} />
    </div>
  );
}
