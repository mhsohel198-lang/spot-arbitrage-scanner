import React, { useEffect, useState } from 'react';
import { BarChart3, Clock, RefreshCw, TrendingUp, Activity } from 'lucide-react';
import { AnalyticsSummary } from '../types';

export const ScanAnalyticsDrawer: React.FC = () => {
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/analytics');
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  if (!data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-8 text-center text-sm text-slate-400">
        Loading 24-hour Scan Analytics...
      </div>
    );
  }

  const maxHourly = Math.max(...data.hourly_24h.map((h) => h.count), 1);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <BarChart3 className="h-5 w-5 text-emerald-400" />
          <h2 className="text-lg font-bold text-white">Scan Analytics (24-Hour Profitable Opportunities)</h2>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0f1623] px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="text-xs text-slate-400">24h Profitable Opportunities</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">{data.total_24h}</div>
          <div className="mt-1 text-[11px] text-slate-500">Deduplicated profitable signals</div>
        </div>
        <div className="rounded-xl border border-emerald-500/30 bg-[#0f1623] p-4">
          <div className="flex items-center gap-1.5 text-xs text-emerald-400">
            <Activity className="h-3.5 w-3.5" />
            Running Hour ({data.running_hour.hour_label})
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-white">{data.running_hour.total}</div>
          <div className="mt-1 text-[11px] text-slate-400">
            Across {data.running_hour.exchanges.length} active exchanges
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <Clock className="h-3.5 w-3.5 text-sky-400" />
            Peak Hour (UTC)
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-sky-400">{data.peak_hour}</div>
          <div className="mt-1 text-[11px] text-slate-500">{data.peak_hour_count} opportunities</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <TrendingUp className="h-3.5 w-3.5 text-amber-400" />
            Top Exchange (24h)
          </div>
          <div className="mt-1 font-mono text-2xl font-bold uppercase text-amber-400">{data.top_exchange}</div>
          <div className="mt-1 text-[11px] text-slate-500">Most frequent profitable legs</div>
        </div>
      </div>

      {/* Running Hour Exchange Breakdown */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
        <h3 className="mb-3 text-sm font-semibold text-white">
          Running Hour Live Breakdown — {data.running_hour.hour_label} ({data.running_hour.total} total)
        </h3>
        {data.running_hour.exchanges.length === 0 ? (
          <p className="text-xs text-slate-500">No profitable opportunities recorded in the current hour yet.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {data.running_hour.exchanges.map((item) => (
              <div
                key={item.exchange}
                className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs"
              >
                <span className="font-semibold uppercase text-slate-200">{item.exchange}</span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-bold text-emerald-300">
                  {item.count}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 24-Hour Hourly Bar Chart */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
        <h3 className="mb-4 text-sm font-semibold text-white">Hourly Profitable Opportunities (Last 24 Hours UTC)</h3>
        <div className="flex h-44 items-end gap-1.5 overflow-x-auto pb-2">
          {data.hourly_24h.map((h) => {
            const pct = Math.max((h.count / maxHourly) * 100, h.count > 0 ? 8 : 2);
            return (
              <div key={h.hour_bucket} className="flex min-w-[28px] flex-1 flex-col items-center gap-1">
                <span className="font-mono text-[10px] text-slate-400">{h.count > 0 ? h.count : ''}</span>
                <div className="flex h-28 w-full items-end">
                  <div
                    title={`${h.hour_bucket} UTC: ${h.count} opps (Avg +${h.avg_net_pct}%, Max +${h.max_net_pct}%)`}
                    style={{ height: `${pct}%` }}
                    className={`w-full rounded-t transition-all ${
                      h.is_current_hour
                        ? 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.4)]'
                        : h.count > 0
                        ? 'bg-sky-500/75 hover:bg-sky-400'
                        : 'bg-slate-800'
                    }`}
                  />
                </div>
                <span className={`font-mono text-[10px] ${h.is_current_hour ? 'font-bold text-emerald-400' : 'text-slate-500'}`}>
                  {h.hour_label.slice(0, 2)}h
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Exchange × Hour Matrix (24h Heatmap) */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden">
        <div className="border-b border-slate-800 px-4 py-3">
          <h3 className="text-sm font-semibold text-white">Exchange-Wise Hourly Opportunities Matrix (24h)</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0b101b] text-slate-400">
                <th className="sticky left-0 bg-[#0b101b] px-3 py-2 text-left">Exchange</th>
                <th className="px-2 py-2 text-right text-emerald-400">Now</th>
                <th className="px-2 py-2 text-right">24h</th>
                {data.hourly_24h.map((h) => (
                  <th
                    key={h.hour_bucket}
                    className={`px-1.5 py-2 text-center text-[10px] ${
                      h.is_current_hour ? 'text-emerald-400 font-bold' : 'text-slate-500'
                    }`}
                  >
                    {h.hour_label.slice(0, 2)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {data.exchange_hourly_matrix.length === 0 ? (
                <tr>
                  <td colSpan={27} className="px-4 py-8 text-center text-slate-500">
                    Waiting for profitable opportunities to populate the exchange-wise hourly matrix...
                  </td>
                </tr>
              ) : (
                data.exchange_hourly_matrix.map((row) => (
                  <tr key={row.exchange} className="hover:bg-[#141e30]">
                    <td className="sticky left-0 bg-[#0f1623] px-3 py-2 font-semibold uppercase text-slate-200">
                      {row.exchange}
                    </td>
                    <td className="px-2 py-2 text-right font-bold text-emerald-400">{row.running_hour_count}</td>
                    <td className="px-2 py-2 text-right font-semibold text-white">{row.total_24h}</td>
                    {row.hourly.map((cell) => (
                      <td key={cell.hour_bucket} className="px-1 py-1.5 text-center">
                        <span
                          className={`inline-block min-w-[22px] rounded px-1 py-0.5 text-[10px] ${
                            cell.count === 0
                              ? 'text-slate-700'
                              : cell.count >= 10
                              ? 'bg-emerald-500/35 font-bold text-emerald-200'
                              : cell.count >= 4
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {cell.count || '·'}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
