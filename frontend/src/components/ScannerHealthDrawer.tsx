import React, { useEffect, useState } from 'react';
import { Activity, AlertCircle, Cpu, RefreshCw, RotateCcw, Wifi, WifiOff } from 'lucide-react';
import { HealthSnapshot } from '../types';

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}h ${m}m ${s}s`;
}

export const ScannerHealthDrawer: React.FC = () => {
  const [health, setHealth] = useState<HealthSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/health');
      if (res.ok) setHealth(await res.json());
    } finally {
      setLoading(false);
    }
  };

  const restartExchange = async (exId: string) => {
    await fetch(`/api/health/restart/${exId}`, { method: 'POST' });
    await load();
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);

  if (!health) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-8 text-center text-sm text-slate-400">
        Loading Scanner Health telemetry...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Activity className="h-5 w-5 text-emerald-400" />
          <h2 className="text-lg font-bold text-white">Scanner Health &amp; Exchange Telemetry</h2>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0f1623] px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Engine Summary KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <Cpu className="h-3.5 w-3.5 text-cyan-400" />
            CCXT / CCXT.Pro
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-white">v{health.ccxt_version}</div>
          <div className="mt-1 text-[11px] text-emerald-400">
            ccxt.pro: {health.ccxt_pro_bundled ? 'Active (Bundled)' : 'Off'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">WebSocket Connected</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">
            {health.ws_connected_count} <span className="text-xs text-slate-500">/ {health.total_exchanges}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Live ccxt.pro streams</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">REST API Connected</div>
          <div className="mt-1 font-mono text-2xl font-bold text-sky-400">
            {health.api_connected_count} <span className="text-xs text-slate-500">/ {health.total_exchanges}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Includes auto-fallback feeds</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">Exchanges in Error</div>
          <div className={`mt-1 font-mono text-2xl font-bold ${health.error_exchange_count > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
            {health.error_exchange_count}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Auto-restarted by Watchdog</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">24/7 Watchdog Uptime</div>
          <div className="mt-1 font-mono text-lg font-bold text-emerald-300">{formatUptime(health.uptime_sec)}</div>
          <div className="mt-1 text-[11px] text-slate-500">Phase 1: Public No-API</div>
        </div>
      </div>

      {/* Per-Exchange Telemetry Table */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden">
        <div className="border-b border-slate-800 px-4 py-3">
          <h3 className="text-sm font-semibold text-white">Exchange Connections, Latency &amp; Engine Status</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0b101b] font-semibold uppercase text-slate-400">
                <th className="px-3 py-2.5">Exchange</th>
                <th className="px-3 py-2.5">Engine</th>
                <th className="px-3 py-2.5">WS Connect</th>
                <th className="px-3 py-2.5">API Connect</th>
                <th className="px-3 py-2.5 text-right">Latency</th>
                <th className="px-3 py-2.5 text-right">Tickers</th>
                <th className="px-3 py-2.5 text-right">Wallet D/W</th>
                <th className="px-3 py-2.5 text-right">Errors</th>
                <th className="px-3 py-2.5">Last Error</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {health.exchanges.map((ex) => (
                <tr key={ex.exchange} className="hover:bg-[#141e30]">
                  <td className="px-3 py-2.5 font-sans">
                    <div className="font-semibold text-white">
                      {ex.name} <span className="font-mono text-[10px] text-slate-500">{ex.code}</span>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      ccxt:{ex.ccxt_available ? '✓' : '—'} · pro:{ex.ccxt_pro_available ? '✓' : '—'}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        ex.engine === 'ccxt.pro'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : ex.engine === 'ccxt'
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-purple-500/15 text-purple-300'
                      }`}
                    >
                      {ex.engine}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {ex.ws_connected ? (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <Wifi className="h-3.5 w-3.5" /> Connected
                      </span>
                    ) : ex.ws_supported ? (
                      <span className="inline-flex items-center gap-1 text-amber-400">
                        <WifiOff className="h-3.5 w-3.5" /> Fallback
                      </span>
                    ) : (
                      <span className="text-slate-500">REST Only</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        ex.api_connected
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : ex.status === 'error'
                          ? 'bg-rose-500/15 text-rose-400'
                          : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      {ex.api_connected ? 'OK' : ex.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {ex.latency_ms !== null ? (
                      <span
                        className={
                          ex.latency_ms < 400
                            ? 'text-emerald-400'
                            : ex.latency_ms < 1200
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }
                      >
                        {ex.latency_ms}ms
                      </span>
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right text-slate-200">{ex.ticker_count}</td>
                  <td className="px-3 py-2.5 text-right text-slate-300">
                    {ex.wallet_coins_count > 0 ? `${ex.wallet_coins_count} coins` : 'Check'}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <span className={ex.error_count > 0 ? 'text-rose-400 font-bold' : 'text-slate-500'}>
                      {ex.error_count}
                    </span>
                  </td>
                  <td className="max-w-[240px] truncate px-3 py-2.5 text-[11px] text-rose-300/90" title={ex.last_error || ''}>
                    {ex.last_error || <span className="text-slate-600">None</span>}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      onClick={() => restartExchange(ex.exchange)}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reconnect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live Error Feed by Exchange */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
        <div className="mb-3 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-400" />
          <h3 className="text-sm font-semibold text-white">Recent Errors by Exchange ({health.recent_errors.length})</h3>
        </div>
        <div className="max-h-60 space-y-1.5 overflow-y-auto font-mono text-xs">
          {health.recent_errors.length === 0 ? (
            <p className="text-slate-500">Zero errors recorded — all connectors healthy.</p>
          ) : (
            health.recent_errors.map((err, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2.5 rounded border border-slate-800/80 bg-[#0b101b] px-3 py-2"
              >
                <span className="text-slate-500">{new Date(err.timestamp * 1000).toLocaleTimeString()}</span>
                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold uppercase text-rose-400">
                  {err.exchange}
                </span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                  {err.layer}
                </span>
                <span className="text-slate-300 break-all">{err.message}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
