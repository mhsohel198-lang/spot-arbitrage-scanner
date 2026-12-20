import React, { useEffect, useState } from 'react';
import { X, RefreshCw, BookOpen } from 'lucide-react';
import { ArbitrageOpportunity } from '../types';

interface Props {
  opportunity: ArbitrageOpportunity | null;
  onClose: () => void;
}

interface OrderBookRes {
  exchange: string;
  symbol: string;
  bids: [number, number][];
  asks: [number, number][];
  source?: string;
  error?: string;
}

export const L2OrderBookModal: React.FC<Props> = ({ opportunity, onClose }) => {
  const [buyOb, setBuyOb] = useState<OrderBookRes | null>(null);
  const [sellOb, setSellOb] = useState<OrderBookRes | null>(null);
  const [loading, setLoading] = useState(false);

  const loadBooks = async () => {
    if (!opportunity) return;
    setLoading(true);
    try {
      const [bRes, sRes] = await Promise.all([
        fetch(`/api/orderbook/${opportunity.buy_exchange}/${opportunity.base}/${opportunity.quote}`).then(r => r.json()),
        fetch(`/api/orderbook/${opportunity.sell_exchange}/${opportunity.base}/${opportunity.quote}`).then(r => r.json()),
      ]);
      setBuyOb(bRes);
      setSellOb(sRes);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (opportunity) loadBooks();
  }, [opportunity?.id]);

  if (!opportunity) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-3xl rounded-xl border border-slate-700 bg-[#0f1623] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-5 w-5 text-emerald-400" />
            <h3 className="font-semibold text-white">
              L2 Order Book — {opportunity.pair}
            </h3>
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-mono text-emerald-400">
              Net +{opportunity.net_pct.toFixed(3)}%
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={loadBooks}
              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 flex items-center gap-1"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={onClose}
              aria-label="Close L2 Order Book"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 border-b border-slate-800 bg-[#0b101b] px-5 py-3 font-mono text-xs sm:grid-cols-5">
          <div>
            <div className="text-[10px] text-slate-500">Depth Level</div>
            <div className="font-bold text-purple-300">
              {opportunity.depth_level || 'L1'}
              {opportunity.l3_orders_count ? ` (${opportunity.l3_orders_count} ord)` : ''}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Buy Liquidity</div>
            <div className="font-semibold text-emerald-400">
              ${(opportunity.buy_liquidity_usd ?? 0).toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Sell Liquidity</div>
            <div className="font-semibold text-rose-400">
              ${(opportunity.sell_liquidity_usd ?? 0).toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Executable USDT</div>
            <div className="font-bold text-sky-300">
              ${(opportunity.executable_qty_usdt ?? 0).toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">$50 / $100 Target</div>
            <div className="text-[11px]">
              <span className={opportunity.target_50_feasible ? 'text-emerald-400' : 'text-amber-400'}>
                ${(opportunity.target_50_capital_usd ?? 0).toFixed(0)}
              </span>
              <span className="text-slate-600"> / </span>
              <span className={opportunity.target_100_feasible ? 'text-cyan-400' : 'text-amber-400'}>
                ${(opportunity.target_100_capital_usd ?? 0).toFixed(0)}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
          {/* Buy Exchange Asks */}
          <div className="rounded-lg border border-emerald-500/25 bg-[#0b101b] p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-emerald-400">
                BUY ASKS — {opportunity.buy_exchange.toUpperCase()} ({opportunity.buy_code})
              </span>
              <span className="text-slate-500">{buyOb?.source || 'loading...'}</span>
            </div>
            {buyOb?.error ? (
              <p className="text-xs text-rose-400">{buyOb.error}</p>
            ) : (
              <table className="w-full font-mono text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1 text-left">Ask Price</th>
                    <th className="py-1 text-right">Qty ({opportunity.base})</th>
                    <th className="py-1 text-right">USD Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {(buyOb?.asks || []).slice(0, 10).map(([px, qty], idx) => (
                    <tr key={idx}>
                      <td className="py-1 text-emerald-300">{px}</td>
                      <td className="py-1 text-right text-slate-300">{qty.toFixed(4)}</td>
                      <td className="py-1 text-right text-slate-400">${(px * qty).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Sell Exchange Bids */}
          <div className="rounded-lg border border-rose-500/25 bg-[#0b101b] p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-rose-400">
                SELL BIDS — {opportunity.sell_exchange.toUpperCase()} ({opportunity.sell_code})
              </span>
              <span className="text-slate-500">{sellOb?.source || 'loading...'}</span>
            </div>
            {sellOb?.error ? (
              <p className="text-xs text-rose-400">{sellOb.error}</p>
            ) : (
              <table className="w-full font-mono text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1 text-left">Bid Price</th>
                    <th className="py-1 text-right">Qty ({opportunity.base})</th>
                    <th className="py-1 text-right">USD Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {(sellOb?.bids || []).slice(0, 10).map(([px, qty], idx) => (
                    <tr key={idx}>
                      <td className="py-1 text-rose-300">{px}</td>
                      <td className="py-1 text-right text-slate-300">{qty.toFixed(4)}</td>
                      <td className="py-1 text-right text-slate-400">${(px * qty).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
