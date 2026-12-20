import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Ban,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Layers,
  Pause,
  Pin,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import {
  AntiSpoofLevel,
  ArbitrageOpportunity,
  ExchangeMetaInfo,
  FeedMode,
  ScannerConfig,
  ScanStats,
} from '../types';

interface Props {
  config: ScannerConfig;
  exchanges: ExchangeMetaInfo[];
  opportunities: ArbitrageOpportunity[];
  stats: ScanStats;
  lastScanAge: number;
  onUpdateConfig: (next: ScannerConfig) => void;
  onManualRefresh: () => void;
  onOpenL2: (opp: ArbitrageOpportunity) => void;
  refreshing: boolean;
}

const FEED_OPTIONS: { value: FeedMode; label: string }[] = [
  { value: 'live', label: 'Live Feed' },
  { value: '5s', label: 'Feed 5s' },
  { value: '15s', label: 'Feed 15s' },
  { value: '30s', label: 'Feed 30s' },
  { value: '1m', label: 'Feed 1m' },
  { value: '2m', label: 'Feed 2m' },
  { value: '5m', label: 'Feed 5m' },
  { value: '10m', label: 'Feed 10m' },
  { value: 'manual', label: 'Feed Manual' },
];

const ANTI_SPOOF_OPTIONS: { value: AntiSpoofLevel; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'L2+', label: 'L2+' },
  { value: 'L3+', label: 'L3+' },
  { value: 'L4', label: 'L4' },
];

type SortKey =
  | 'net_pct'
  | 'gross_pct'
  | 'net_profit_usd'
  | 'max_executable_profit_usd'
  | 'pair'
  | 'buy_price'
  | 'cap_50_value'
  | 'cap_100_value'
  | 'lifetime_sec';

function formatPrice(p: number): string {
  if (p >= 1000) return p.toFixed(2);
  if (p >= 1) return p.toFixed(4);
  if (p >= 0.01) return p.toFixed(5);
  return p.toFixed(7);
}

function formatLifetime(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function walletBadgeClass(status: string): string {
  if (status === 'Open') return 'text-emerald-400';
  if (status === 'Closed') return 'text-rose-400';
  if (status === 'Key') return 'text-amber-400';
  return 'text-slate-400';
}

export const SpotScannerView: React.FC<Props> = ({
  config,
  exchanges,
  opportunities,
  stats,
  lastScanAge,
  onUpdateConfig,
  onManualRefresh,
  onOpenL2,
  refreshing,
}) => {
  const [setupExpanded, setSetupExpanded] = useState(true);
  const [exchangePanelOpen, setExchangePanelOpen] = useState(false);
  const [exSearch, setExSearch] = useState('');
  const [pairSearch, setPairSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('net_pct');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [nowSec, setNowSec] = useState<number>(() => Date.now() / 1000);

  // Tick every second so Lifetime counters run smoothly live until opportunities vanish
  useEffect(() => {
    const id = setInterval(() => setNowSec(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);

  const allIds = useMemo(() => exchanges.map((e) => e.id), [exchanges]);
  const exchangeNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const ex of exchanges) {
      map[ex.id] = ex.name;
    }
    return map;
  }, [exchanges]);

  const patch = (partial: Partial<ScannerConfig>) => {
    onUpdateConfig({ ...config, ...partial });
  };

  const toggleExchange = (side: 'buy' | 'sell', id: string) => {
    const key = side === 'buy' ? 'buy_exchanges' : 'sell_exchanges';
    const current = new Set(config[key]);
    if (current.has(id)) current.delete(id);
    else current.add(id);
    patch({ [key]: Array.from(current) });
  };

  const toggleBoth = (id: string) => {
    const inBuy = config.buy_exchanges.includes(id);
    const inSell = config.sell_exchanges.includes(id);
    const enable = !(inBuy && inSell);
    const nextBuy = new Set(config.buy_exchanges);
    const nextSell = new Set(config.sell_exchanges);
    if (enable) {
      nextBuy.add(id);
      nextSell.add(id);
    } else {
      nextBuy.delete(id);
      nextSell.delete(id);
    }
    patch({
      buy_exchanges: Array.from(nextBuy),
      sell_exchanges: Array.from(nextSell),
    });
  };

  const togglePin = (id: string) => {
    const set = new Set(config.pinned_ids);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    patch({ pinned_ids: Array.from(set) });
  };

  const blacklistPair = (pair: string) => {
    const set = new Set(config.blacklisted_pairs);
    set.add(pair);
    patch({ blacklisted_pairs: Array.from(set) });
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const getLiveLifetime = (opp: ArbitrageOpportunity): number => {
    if (opp.first_seen_at !== undefined) {
      return Math.max(opp.lifetime_sec ?? 0, Math.floor(nowSec - opp.first_seen_at));
    }
    return opp.lifetime_sec ?? 0;
  };

  const filteredOpps = useMemo(() => {
    const q = pairSearch.trim().toUpperCase();
    const list = q
      ? opportunities.filter(
          (o) =>
            o.pair.toUpperCase().includes(q) ||
            o.buy_exchange.toUpperCase().includes(q) ||
            o.sell_exchange.toUpperCase().includes(q) ||
            (o.buy_exchange_name || '').toUpperCase().includes(q) ||
            (o.sell_exchange_name || '').toUpperCase().includes(q) ||
            o.buy_code.toUpperCase().includes(q) ||
            o.sell_code.toUpperCase().includes(q)
        )
      : [...opportunities];

    const pinned = new Set(config.pinned_ids);
    list.sort((a, b) => {
      const aPin = pinned.has(a.id) ? 0 : 1;
      const bPin = pinned.has(b.id) ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      const mul = sortDir === 'desc' ? -1 : 1;
      if (sortKey === 'pair') return a.pair.localeCompare(b.pair) * mul;
      if (sortKey === 'lifetime_sec') return (getLiveLifetime(a) - getLiveLifetime(b)) * mul;
      return (((a[sortKey] as number | undefined) ?? 0) - ((b[sortKey] as number | undefined) ?? 0)) * mul;
    });
    return list;
  }, [opportunities, pairSearch, sortKey, sortDir, config.pinned_ids]);

  const filteredExchanges = useMemo(() => {
    const q = exSearch.trim().toLowerCase();
    return q
      ? exchanges.filter((e) => e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q))
      : exchanges;
  }, [exchanges, exSearch]);

  return (
    <div className="flex flex-col gap-4">
      {/* ==================== TOP SCANNER SETUP / CONFIG PANEL ==================== */}
      <section className="rounded-xl border border-slate-800 bg-[#0f1623] shadow-lg">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSetupExpanded((v) => !v)}
              className="flex items-center gap-2 text-sm font-semibold text-white hover:text-emerald-400"
            >
              <SlidersHorizontal className="h-4 w-4 text-emerald-400" />
              Scanner Setup &amp; Config
              {setupExpanded ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
            </button>
            <span className="rounded-full bg-slate-800 px-2.5 py-0.5 font-mono text-xs text-slate-300">
              Buy: <strong className="text-emerald-400">{config.buy_exchanges.length}</strong> / Sell:{' '}
              <strong className="text-rose-400">{config.sell_exchanges.length}</strong>
            </span>
            <span className="font-mono text-xs text-slate-400">
              Updated <span className={lastScanAge > 15 ? 'text-amber-400' : 'text-emerald-400'}>{lastScanAge}s ago</span>
            </span>
          </div>

          {/* Feed Selector + Refresh + Start/Pause */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={config.feed_mode}
              onChange={(e) => patch({ feed_mode: e.target.value as FeedMode })}
              className="rounded-lg border border-slate-700 bg-[#0b101b] px-3 py-1.5 text-xs font-medium text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {FEED_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value === 'live' ? '● ' : ''}{opt.label}
                </option>
              ))}
            </select>

            <button
              onClick={onManualRefresh}
              disabled={refreshing}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b101b] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-emerald-400' : ''}`} />
              Refresh
            </button>

            <button
              onClick={() => patch({ running: !config.running })}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                config.running
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-amber-600 text-white hover:bg-amber-500'
              }`}
            >
              {config.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {config.running ? 'Scanner Running' : 'Scanner Paused'}
            </button>
          </div>
        </div>

        {setupExpanded && (
          <div className="space-y-4 p-4">
            {/* Row 1: Filter & Safety Checkboxes (exact match to setting_image.jpg) */}
            <div className="rounded-lg border border-slate-800/80 bg-[#0b101b] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-xs">
                <label className="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={config.hide_collisions}
                    onChange={(e) => patch({ hide_collisions: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-sky-400"
                  />
                  <span className="text-slate-200">Hide Collisions</span>
                  <span className="font-mono text-amber-400">({stats.collisions_count})</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={config.open_wallets_only}
                    onChange={(e) => patch({ open_wallets_only: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                  />
                  <span className="font-medium text-emerald-400">Open Wallets</span>
                  <span className="font-mono text-amber-400">({stats.paused_wallets_count} paused/susp)</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={config.include_transfer_fee}
                    onChange={(e) => patch({ include_transfer_fee: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                  />
                  <span className="text-slate-300">Transfer Fee</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={config.filter_transit_risk}
                    onChange={(e) => patch({ filter_transit_risk: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                  />
                  <span className="text-slate-300">Transit Risk</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={config.break_even_met}
                    onChange={(e) => patch({ break_even_met: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                  />
                  <span className="text-slate-300">Break-Even Met</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={config.hide_thin_books}
                    onChange={(e) => patch({ hide_thin_books: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                  />
                  <span className="text-slate-300">Hide Thin Books</span>
                </label>

                <label className="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    checked={config.strict_same_chain}
                    onChange={(e) => patch({ strict_same_chain: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                  />
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  <span className="text-slate-200">Strict Same-Chain</span>
                </label>
              </div>

              {/* Row 2: Anti-Spoof Segmented Control + Alerts + Thresholds */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/70 pt-3">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-cyan-400" />
                    <span className="text-xs text-slate-300">Anti-Spoof:</span>
                    <div className="inline-flex rounded-lg border border-slate-700 bg-[#090d16] p-0.5">
                      {ANTI_SPOOF_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          onClick={() => patch({ anti_spoof: opt.value })}
                          className={`rounded-md px-2.5 py-1 font-mono text-xs transition ${
                            config.anti_spoof === opt.value
                              ? 'bg-slate-700 font-semibold text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs select-none">
                    <input
                      type="checkbox"
                      checked={config.alerts_enabled}
                      onChange={(e) => patch({ alerts_enabled: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                    />
                    <Bell className={`h-3.5 w-3.5 ${config.alerts_enabled ? 'text-emerald-400' : 'text-slate-500'}`} />
                    <span className="text-slate-300">Alerts</span>
                    <span className={`font-mono ${config.alerts_enabled ? 'text-emerald-400' : 'text-slate-500'}`}>
                      {config.alerts_enabled ? 'On' : 'Off'}
                    </span>
                  </label>
                </div>

                {/* Numeric Parameters */}
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400">Min Net %</span>
                    <input
                      type="number"
                      step="0.05"
                      value={config.min_net_pct}
                      onChange={(e) => patch({ min_net_pct: parseFloat(e.target.value) || 0 })}
                      className="w-16 rounded border border-slate-700 bg-[#090d16] px-2 py-1 font-mono text-xs text-white"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400">Max Spread %</span>
                    <input
                      type="number"
                      step="1"
                      value={config.max_spread_pct}
                      onChange={(e) => patch({ max_spread_pct: parseFloat(e.target.value) || 50 })}
                      className="w-16 rounded border border-slate-700 bg-[#090d16] px-2 py-1 font-mono text-xs text-white"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400">Capital $</span>
                    <input
                      type="number"
                      step="50"
                      value={config.trade_size_usd}
                      onChange={(e) => patch({ trade_size_usd: parseFloat(e.target.value) || 1000 })}
                      className="w-20 rounded border border-slate-700 bg-[#090d16] px-2 py-1 font-mono text-xs text-white"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Row 3: Buy / Sell Exchange Matrix Selector */}
            <div className="rounded-lg border border-slate-800/80 bg-[#0b101b]">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <button
                  onClick={() => setExchangePanelOpen((v) => !v)}
                  className="flex items-center gap-2 text-xs font-semibold text-slate-200 hover:text-emerald-400"
                >
                  <span>Buy &amp; Sell Exchange Selector ({exchanges.length} No-API Public Exchanges)</span>
                  {exchangePanelOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    onClick={() => patch({ buy_exchanges: [...allIds], sell_exchanges: [...allIds] })}
                    className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-emerald-300 hover:bg-emerald-500/20"
                  >
                    All Buy + Sell
                  </button>
                  <button
                    onClick={() => patch({ buy_exchanges: [...allIds] })}
                    className="rounded border border-slate-700 bg-slate-800/70 px-2 py-1 text-slate-300 hover:bg-slate-700"
                  >
                    All Buy
                  </button>
                  <button
                    onClick={() => patch({ sell_exchanges: [...allIds] })}
                    className="rounded border border-slate-700 bg-slate-800/70 px-2 py-1 text-slate-300 hover:bg-slate-700"
                  >
                    All Sell
                  </button>
                  <button
                    onClick={() => patch({ sell_exchanges: [...config.buy_exchanges] })}
                    className="rounded border border-slate-700 bg-slate-800/70 px-2 py-1 text-slate-300 hover:bg-slate-700"
                  >
                    Sync Sell = Buy
                  </button>
                  <button
                    onClick={() => patch({ buy_exchanges: [], sell_exchanges: [] })}
                    className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-rose-300 hover:bg-rose-500/20"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              {exchangePanelOpen && (
                <div className="border-t border-slate-800/80 p-3 space-y-2.5">
                  <div className="relative max-w-xs">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      value={exSearch}
                      onChange={(e) => setExSearch(e.target.value)}
                      placeholder="Filter exchange..."
                      className="w-full rounded-lg border border-slate-700 bg-[#090d16] py-1.5 pl-8 pr-3 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {filteredExchanges.map((ex) => {
                      const isBuy = config.buy_exchanges.includes(ex.id);
                      const isSell = config.sell_exchanges.includes(ex.id);
                      return (
                        <div
                          key={ex.id}
                          className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                            isBuy || isSell
                              ? 'border-slate-700 bg-[#11192a]'
                              : 'border-slate-800/60 bg-[#090d16] opacity-60'
                          }`}
                        >
                          <button
                            onClick={() => toggleBoth(ex.id)}
                            title="Click to toggle both Buy & Sell"
                            className="truncate text-left font-medium text-slate-200 hover:text-white"
                          >
                            {ex.name}
                            <span className="ml-1 font-mono text-[10px] text-slate-500">{ex.code}</span>
                          </button>
                          <div className="ml-1 flex items-center gap-1">
                            <button
                              onClick={() => toggleExchange('buy', ex.id)}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isBuy
                                  ? 'bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/50'
                                  : 'bg-slate-800 text-slate-500'
                              }`}
                            >
                              B
                            </button>
                            <button
                              onClick={() => toggleExchange('sell', ex.id)}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isSell
                                  ? 'bg-rose-500/20 text-rose-400 ring-1 ring-rose-500/50'
                                  : 'bg-slate-800 text-slate-500'
                              }`}
                            >
                              S
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ==================== BOTTOM OPPORTUNITIES TABLE ==================== */}
      <section className="rounded-xl border border-slate-800 bg-[#0f1623] shadow-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold text-white">Live Spot Arbitrage Opportunities</h2>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-400">
              {filteredOpps.length} found
            </span>
            {config.blacklisted_pairs.length > 0 && (
              <button
                onClick={() => patch({ blacklisted_pairs: [] })}
                className="text-xs text-slate-400 underline hover:text-slate-200"
              >
                Reset {config.blacklisted_pairs.length} hidden
              </button>
            )}
          </div>
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              value={pairSearch}
              onChange={(e) => setPairSearch(e.target.value)}
              placeholder="Search pair or exchange..."
              className="w-full rounded-lg border border-slate-700 bg-[#0b101b] py-1.5 pl-8 pr-3 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0b101b] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-3 py-3 w-10">#</th>
                <th className="px-3 py-3 cursor-pointer hover:text-white" onClick={() => handleSort('pair')}>
                  <span className="inline-flex items-center gap-1">Pair <ArrowUpDown className="h-3 w-3" /></span>
                </th>
                <th className="px-3 py-3">BUY → SELL</th>
                <th className="px-3 py-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('buy_price')}>
                  <span className="inline-flex items-center gap-1">Price (B / S) <ArrowUpDown className="h-3 w-3" /></span>
                </th>
                <th className="px-3 py-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('net_pct')}>
                  <span className="inline-flex items-center gap-1">
                    Net % {sortKey === 'net_pct' ? (sortDir === 'desc' ? <ArrowDown className="h-3 w-3 text-emerald-400" /> : <ArrowUp className="h-3 w-3 text-emerald-400" />) : <ArrowUpDown className="h-3 w-3" />} / Gr
                  </span>
                </th>
                <th className="px-3 py-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('net_profit_usd')}>
                  <span className="inline-flex items-center gap-1">Net Profit <ArrowUpDown className="h-3 w-3" /></span>
                </th>
                <th className="px-3 py-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('max_executable_profit_usd')}>
                  <span className="inline-flex items-center gap-1">
                    Exec Profit {sortKey === 'max_executable_profit_usd' ? (sortDir === 'desc' ? <ArrowDown className="h-3 w-3 text-emerald-400" /> : <ArrowUp className="h-3 w-3 text-emerald-400" />) : <ArrowUpDown className="h-3 w-3" />}
                  </span>
                </th>
                <th className="px-3 py-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('cap_100_value')}>
                  <span className="inline-flex items-center gap-1">$50 / $100 Cap <ArrowUpDown className="h-3 w-3" /></span>
                </th>
                <th className="px-3 py-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('lifetime_sec')}>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3 text-emerald-400" />
                    Lifetime <ArrowUpDown className="h-3 w-3" />
                  </span>
                </th>
                <th className="px-3 py-3 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-sm">
              {filteredOpps.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center text-sm text-slate-400">
                    Waiting for live public exchange feeds or no opportunities match your current filter thresholds...
                  </td>
                </tr>
              ) : (
                filteredOpps.map((opp, idx) => {
                  const isPinned = config.pinned_ids.includes(opp.id);
                  const buyName = opp.buy_exchange_name || exchangeNameMap[opp.buy_exchange] || opp.buy_exchange;
                  const sellName = opp.sell_exchange_name || exchangeNameMap[opp.sell_exchange] || opp.sell_exchange;
                  const liveLifetime = getLiveLifetime(opp);
                  return (
                    <tr
                      key={opp.id}
                      className={`transition hover:bg-[#141e30] ${isPinned ? 'bg-emerald-950/15' : ''}`}
                    >
                      {/* # */}
                      <td className="px-3 py-3 font-mono text-xs text-slate-500">{idx + 1}</td>

                      {/* Pair */}
                      <td className="px-3 py-3">
                        <div className="flex items-baseline gap-1 font-mono">
                          <span className="font-bold text-white">{opp.base}</span>
                          <span className="text-xs text-slate-400">/{opp.quote}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {opp.outlier_label && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400">
                              <AlertTriangle className="h-3 w-3" />
                              {opp.outlier_label}
                            </span>
                          )}
                          {(() => {
                            const paths =
                              opp.chain_paths && opp.chain_paths.length > 0
                                ? opp.chain_paths
                                : (opp.shared_chains || []).map((net, i) => ({
                                    network: net,
                                    withdraw_fee_coins: null,
                                    withdraw_fee_usd: null,
                                    contract_verified: false,
                                    speed: 'medium' as const,
                                    is_best: net === opp.best_chain || i === 0,
                                  }));

                            if (paths.length === 0) return null;

                            const visible = paths.slice(0, 4);
                            const extra = paths.slice(4);
                            return (
                              <>
                                {visible.map((p) => {
                                  const feeTxt =
                                    p.withdraw_fee_usd !== null
                                      ? ` · Fee ~$${p.withdraw_fee_usd.toFixed(2)}`
                                      : '';
                                  const contractTxt = p.contract_verified ? ' · Contract Verified' : '';
                                  const title = `${p.network} (${p.speed} path${feeTxt}${contractTxt})`;
                                  return (
                                    <span
                                      key={p.network}
                                      title={title}
                                      className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                        p.is_best
                                          ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40 font-semibold'
                                          : 'bg-sky-500/10 text-sky-300 ring-1 ring-sky-500/25'
                                      }`}
                                    >
                                      {p.contract_verified && <span className="text-emerald-400">✓</span>}
                                      {p.network}
                                      {p.withdraw_fee_usd !== null && (
                                        <span className="text-[9px] opacity-80">
                                          {' '}${p.withdraw_fee_usd.toFixed(2)}
                                        </span>
                                      )}
                                    </span>
                                  );
                                })}
                                {extra.length > 0 && (
                                  <span
                                    title={`More verified paths: ${extra.map((e) => e.network).join(', ')}`}
                                    className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                                  >
                                    +{extra.length}
                                  </span>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </td>

                      {/* BUY -> SELL (Full exchange name with compact small font) */}
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <div>
                            <a
                              href={opp.buy_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-[11px] leading-tight font-semibold text-emerald-400 hover:bg-emerald-500/20"
                            >
                              BUY {buyName}
                              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                            </a>
                            <div className="mt-1 font-mono text-[10px] text-slate-400">
                              W:<span className={walletBadgeClass(opp.buy_withdraw_status)}>{opp.buy_withdraw_status}</span>
                              {' · '}
                              D:<span className={walletBadgeClass(opp.buy_deposit_status)}>{opp.buy_deposit_status}</span>
                            </div>
                          </div>

                          <span className="text-slate-500">→</span>

                          <div>
                            <a
                              href={opp.sell_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 font-mono text-[11px] leading-tight font-semibold text-rose-400 hover:bg-rose-500/20"
                            >
                              SELL {sellName}
                              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                            </a>
                            <div className="mt-1 font-mono text-[10px] text-slate-400">
                              W:<span className={walletBadgeClass(opp.sell_withdraw_status)}>{opp.sell_withdraw_status}</span>
                              {' · '}
                              D:<span className={walletBadgeClass(opp.sell_deposit_status)}>{opp.sell_deposit_status}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Price (B / S) with live Up/Down direction sign */}
                      <td className="px-3 py-3 text-right font-mono">
                        <div className="inline-flex items-center justify-end gap-1 text-xs">
                          <span className="text-emerald-400">B</span>
                          <span
                            className={`font-semibold ${
                              opp.buy_price_trend === 'up'
                                ? 'text-emerald-300'
                                : opp.buy_price_trend === 'down'
                                ? 'text-rose-300'
                                : 'text-white'
                            }`}
                          >
                            {formatPrice(opp.buy_price)}
                          </span>
                          {opp.buy_price_trend === 'up' && (
                            <span title="Buy price increased" className="text-[10px] font-bold text-emerald-400">▲</span>
                          )}
                          {opp.buy_price_trend === 'down' && (
                            <span title="Buy price decreased" className="text-[10px] font-bold text-rose-400">▼</span>
                          )}
                          <span className={`ml-0.5 text-[11px] ${opp.buy_age_sec > 15 ? 'text-amber-400' : 'text-slate-400'}`}>
                            {opp.buy_age_sec}s
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-end gap-1 text-xs">
                          <span className="text-rose-400">S</span>
                          <span
                            className={`font-semibold ${
                              opp.sell_price_trend === 'up'
                                ? 'text-emerald-300'
                                : opp.sell_price_trend === 'down'
                                ? 'text-rose-300'
                                : 'text-slate-200'
                            }`}
                          >
                            {formatPrice(opp.sell_price)}
                          </span>
                          {opp.sell_price_trend === 'up' && (
                            <span title="Sell price increased" className="text-[10px] font-bold text-emerald-400">▲</span>
                          )}
                          {opp.sell_price_trend === 'down' && (
                            <span title="Sell price decreased" className="text-[10px] font-bold text-rose-400">▼</span>
                          )}
                          <span className={`ml-0.5 text-[11px] ${opp.sell_age_sec > 15 ? 'text-amber-400' : 'text-slate-400'}`}>
                            {opp.sell_age_sec}s
                          </span>
                        </div>
                      </td>

                      {/* Net % / Gr */}
                      <td className="px-3 py-3 text-right font-mono">
                        <div className="inline-flex items-center gap-1 text-sm font-bold text-emerald-400">
                          +{opp.net_pct.toFixed(3)}%
                          {opp.trend === 'up' && <span className="text-[10px] text-emerald-400">▲</span>}
                          {opp.trend === 'down' && <span className="text-[10px] text-rose-400">▼</span>}
                        </div>
                        <div className="mt-0.5 text-[11px] text-sky-400">
                          +{opp.gross_pct.toFixed(3)}% gr <span className="text-slate-400">· BE {opp.break_even_pct.toFixed(2)}%</span>
                        </div>
                      </td>

                      {/* Net Profit (configured capital) */}
                      <td className="px-3 py-3 text-right font-mono whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span
                            title={
                              opp.depth_level === 'L3'
                                ? `L3 Order-Level Book${opp.l3_orders_count ? ` (${opp.l3_orders_count} orders)` : ''}`
                                : opp.depth_level === 'L2'
                                ? 'L2 Multi-Level Order Book Depth'
                                : 'L1 Best Bid/Ask Top-of-Book'
                            }
                            className={`rounded px-1 py-0.5 text-[9px] font-bold ${
                              opp.depth_level === 'L3'
                                ? 'bg-purple-500/20 text-purple-300 ring-1 ring-purple-500/40'
                                : opp.depth_level === 'L2'
                                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {opp.depth_level || 'L1'}
                          </span>
                          <span className="text-sm font-bold text-emerald-400">
                            +${opp.net_profit_usd.toFixed(2)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px]">
                          <span
                            className={
                              opp.book_depth_label === 'Thin'
                                ? 'text-amber-400'
                                : opp.book_depth_label === 'Deep'
                                ? 'text-emerald-400'
                                : 'text-slate-400'
                            }
                          >
                            {opp.book_depth_label}
                          </span>
                          <span className="text-slate-500"> · </span>
                          <span className="text-amber-300">${opp.transfer_fee_usd.toFixed(2)}</span>
                        </div>
                      </td>

                      {/* Dedicated Executable Profit Column */}
                      <td className="px-3 py-3 text-right font-mono whitespace-nowrap">
                        <div
                          title={`Real executable profit walking ${opp.depth_level || 'L1'} Buy & Sell order books after fees`}
                          className={`text-sm font-bold ${
                            (opp.max_executable_profit_usd ?? 0) >= 100
                              ? 'text-emerald-400'
                              : (opp.max_executable_profit_usd ?? 0) >= 50
                              ? 'text-cyan-400'
                              : (opp.max_executable_profit_usd ?? 0) > 0
                              ? 'text-sky-300'
                              : 'text-slate-500'
                          }`}
                        >
                          +${(opp.max_executable_profit_usd ?? 0).toFixed(2)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-sky-300">
                          Exec ${(opp.executable_qty_usdt ?? opp.est_liquidity_usd).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          B:${(opp.buy_liquidity_usd ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                          {' · '}
                          S:${(opp.sell_liquidity_usd ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                        </div>
                      </td>

                      {/* $50 / $100 Profit Target Capital & Feasibility */}
                      <td className="px-3 py-3 text-right font-mono text-xs whitespace-nowrap">
                        <div
                          title={
                            opp.target_50_feasible
                              ? `Order book can fill $50 profit target using $${(opp.target_50_capital_usd ?? opp.cap_50_value).toFixed(2)} USDT`
                              : `Need $${(opp.target_50_capital_usd ?? opp.cap_50_value).toFixed(2)} USDT for $50 profit, but only $${(opp.executable_qty_usdt ?? 0).toFixed(0)} executable (Exec Profit +$${(opp.max_executable_profit_usd ?? 0).toFixed(2)})`
                          }
                          className="flex items-center justify-end gap-1"
                        >
                          <span className="text-slate-500">$50</span>
                          <span
                            className={`font-semibold ${
                              opp.target_50_feasible ? 'text-emerald-400' : 'text-amber-400/90'
                            }`}
                          >
                            ${(opp.target_50_capital_usd ?? opp.cap_50_value).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          </span>
                          <span className={`text-[10px] ${opp.target_50_feasible ? 'text-emerald-400' : 'text-amber-500'}`}>
                            {opp.target_50_feasible ? '✓' : '!'}
                          </span>
                        </div>
                        <div
                          title={
                            opp.target_100_feasible
                              ? `Order book can fill $100 profit target using $${(opp.target_100_capital_usd ?? opp.cap_100_value).toFixed(2)} USDT`
                              : `Need $${(opp.target_100_capital_usd ?? opp.cap_100_value).toFixed(2)} USDT for $100 profit, but only $${(opp.executable_qty_usdt ?? 0).toFixed(0)} executable (Exec Profit +$${(opp.max_executable_profit_usd ?? 0).toFixed(2)})`
                          }
                          className="mt-0.5 flex items-center justify-end gap-1"
                        >
                          <span className="text-slate-500">$100</span>
                          <span
                            className={`font-semibold ${
                              opp.target_100_feasible ? 'text-cyan-400' : 'text-amber-400/80'
                            }`}
                          >
                            ${(opp.target_100_capital_usd ?? opp.cap_100_value).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          </span>
                          <span className={`text-[10px] ${opp.target_100_feasible ? 'text-cyan-400' : 'text-amber-500'}`}>
                            {opp.target_100_feasible ? '✓' : '!'}
                          </span>
                        </div>
                      </td>

                      {/* Live Lifetime */}
                      <td className="px-3 py-3 text-right font-mono text-xs whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#0b101b] px-2 py-1 text-slate-200">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          {formatLifetime(liveLifetime)}
                        </span>
                      </td>

                      {/* ACTIONS */}
                      <td className="px-3 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => togglePin(opp.id)}
                            title={isPinned ? 'Unpin' : 'Pin to top'}
                            className={`rounded-md p-1.5 transition ${
                              isPinned ? 'bg-emerald-500/20 text-emerald-400' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                            }`}
                          >
                            <Pin className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => onOpenL2(opp)}
                            title="Inspect Live L2 Order Books"
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-xs text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300"
                          >
                            <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
                            L2
                          </button>
                          <button
                            onClick={() => blacklistPair(opp.pair)}
                            title="Hide pair"
                            className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
