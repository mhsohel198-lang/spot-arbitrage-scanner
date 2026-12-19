/**
 * 24-Hour In-Memory Scan Analytics Store.
 * Tracks profitable opportunities with 5-minute deduplication and 48h retention.
 */
import { ArbitrageOpportunity } from './models';

interface OpportunityEvent {
  ts: number; // unix seconds
  hour_bucket: string; // "YYYY-MM-DD HH:00" UTC
  opp_id: string;
  pair: string;
  buy_exchange: string;
  sell_exchange: string;
  net_pct: number;
  net_profit_usd: number;
}

export function formatUtcHourBucket(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:00`;
}

export class AnalyticsStore {
  private events: OpportunityEvent[] = [];
  private dedupCache = new Map<string, number>();
  private dedupWindowSec: number;

  constructor(dedupWindowSec = 300) {
    this.dedupWindowSec = dedupWindowSec;
  }

  public recordOpportunities(
    opportunities: ArbitrageOpportunity[],
    nowSec = Date.now() / 1000,
  ): number {
    const hourBucket = formatUtcHourBucket(nowSec);
    let inserted = 0;

    for (const opp of opportunities) {
      if (opp.net_pct <= 0 || opp.is_collision) continue;
      const lastLogged = this.dedupCache.get(opp.id) ?? 0;
      if (nowSec - lastLogged < this.dedupWindowSec) continue;

      this.dedupCache.set(opp.id, nowSec);
      this.events.push({
        ts: nowSec,
        hour_bucket: hourBucket,
        opp_id: opp.id,
        pair: opp.pair,
        buy_exchange: opp.buy_exchange,
        sell_exchange: opp.sell_exchange,
        net_pct: opp.net_pct,
        net_profit_usd: opp.net_profit_usd,
      });
      inserted += 1;
    }

    if (inserted > 0) {
      const cutoff = nowSec - 48 * 3600;
      this.events = this.events.filter((e) => e.ts >= cutoff);
    }

    return inserted;
  }

  public get24hSummary(nowSec = Date.now() / 1000) {
    const nowDate = new Date(nowSec * 1000);
    const currentHourMs = Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      nowDate.getUTCHours(),
      0,
      0,
      0,
    );
    const currentHourSec = currentHourMs / 1000;
    const currentHourKey = formatUtcHourBucket(currentHourSec);
    const cutoffTs = nowSec - 24 * 3600;

    const hourKeys: string[] = [];
    for (let i = 23; i >= 0; i -= 1) {
      hourKeys.push(formatUtcHourBucket(currentHourSec - i * 3600));
    }

    const hourlyAccum = new Map<
      string,
      { count: number; sumNetPct: number; maxNetPct: number }
    >();
    for (const hk of hourKeys) {
      hourlyAccum.set(hk, { count: 0, sumNetPct: 0, maxNetPct: 0 });
    }

    const exchangeHourly = new Map<string, Map<string, number>>();
    const runningHourByExchange = new Map<string, number>();
    let total24h = 0;
    let runningHourTotal = 0;

    for (const ev of this.events) {
      if (ev.ts < cutoffTs) continue;
      const bucket = hourlyAccum.get(ev.hour_bucket);
      if (!bucket) continue;

      bucket.count += 1;
      bucket.sumNetPct += ev.net_pct;
      if (ev.net_pct > bucket.maxNetPct) bucket.maxNetPct = ev.net_pct;
      total24h += 1;
      if (ev.hour_bucket === currentHourKey) {
        runningHourTotal += 1;
      }

      for (const ex of [ev.buy_exchange, ev.sell_exchange]) {
        let exMap = exchangeHourly.get(ex);
        if (!exMap) {
          exMap = new Map(hourKeys.map((k) => [k, 0]));
          exchangeHourly.set(ex, exMap);
        }
        exMap.set(ev.hour_bucket, (exMap.get(ev.hour_bucket) ?? 0) + 1);
        if (ev.hour_bucket === currentHourKey) {
          runningHourByExchange.set(ex, (runningHourByExchange.get(ex) ?? 0) + 1);
        }
      }
    }

    const hourly24h = hourKeys.map((hk) => {
      const b = hourlyAccum.get(hk)!;
      const avg = b.count > 0 ? Math.round((b.sumNetPct / b.count) * 100) / 100 : 0;
      return {
        hour_bucket: hk,
        hour_label: hk.slice(11, 16),
        count: b.count,
        avg_net_pct: avg,
        max_net_pct: Math.round(b.maxNetPct * 100) / 100,
        is_current_hour: hk === currentHourKey,
      };
    });

    const exchangeMatrix = Array.from(exchangeHourly.entries())
      .map(([exchange, bucketCounts]) => {
        let total = 0;
        const hourly = hourKeys.map((hk) => {
          const count = bucketCounts.get(hk) ?? 0;
          total += count;
          return {
            hour_label: hk.slice(11, 16),
            hour_bucket: hk,
            count,
          };
        });
        return {
          exchange,
          total_24h: total,
          running_hour_count: runningHourByExchange.get(exchange) ?? 0,
          hourly,
        };
      })
      .sort((a, b) => b.total_24h - a.total_24h);

    const runningExList = Array.from(runningHourByExchange.entries())
      .map(([exchange, count]) => ({ exchange, count }))
      .sort((a, b) => b.count - a.count);

    let peakHour: (typeof hourly24h)[number] | null = null;
    for (const h of hourly24h) {
      if (!peakHour || h.count > peakHour.count) {
        peakHour = h;
      }
    }

    return {
      generated_at: nowSec,
      total_24h: total24h,
      peak_hour: peakHour && peakHour.count > 0 ? peakHour.hour_label : '—',
      peak_hour_count: peakHour ? peakHour.count : 0,
      top_exchange: exchangeMatrix.length > 0 ? exchangeMatrix[0].exchange : '—',
      running_hour: {
        hour_bucket: currentHourKey,
        hour_label: `${currentHourKey.slice(11, 16)} UTC`,
        total: runningHourTotal,
        exchanges: runningExList,
      },
      hourly_24h: hourly24h,
      exchange_hourly_matrix: exchangeMatrix,
    };
  }
}
