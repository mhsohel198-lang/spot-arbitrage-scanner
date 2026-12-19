"""24-Hour Persistent Scan Analytics Store (SQLite WAL mode).

Tracks every profitable opportunity detected by the scanner so the
Scan Analytics drawer can display:
1. Total profitable opportunities over the last 24 hours
2. Hour-by-hour counts (which hour had how many opportunities)
3. Exchange-wise hourly counts (which exchange had how many in each hour)
4. Running hour live breakdown (current hour total + per-exchange counts)
"""
from __future__ import annotations

import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

import aiosqlite

from app.core.models import ArbitrageOpportunity


class AnalyticsStore:
    def __init__(self, db_path: str = "data/analytics.db") -> None:
        self.db_path = db_path
        self._dedup_cache: Dict[str, float] = {}  # opp_id -> last_logged_ts
        self._dedup_window_sec = 300.0  # Log same opp_id at most once per 5 minutes

    async def init(self) -> None:
        os.makedirs(os.path.dirname(self.db_path) or ".", exist_ok=True)
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("PRAGMA journal_mode=WAL;")
            await db.execute(
                """
                CREATE TABLE IF NOT EXISTS opportunity_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts REAL NOT NULL,
                    hour_bucket TEXT NOT NULL,
                    opp_id TEXT NOT NULL,
                    pair TEXT NOT NULL,
                    buy_exchange TEXT NOT NULL,
                    sell_exchange TEXT NOT NULL,
                    net_pct REAL NOT NULL,
                    net_profit_usd REAL NOT NULL
                )
                """
            )
            await db.execute(
                "CREATE INDEX IF NOT EXISTS idx_opp_hour ON opportunity_events(hour_bucket);"
            )
            await db.execute(
                "CREATE INDEX IF NOT EXISTS idx_opp_ts ON opportunity_events(ts);"
            )
            await db.commit()

    async def record_opportunities(self, opportunities: List[ArbitrageOpportunity]) -> int:
        now = time.time()
        hour_bucket = datetime.fromtimestamp(now, tz=timezone.utc).strftime("%Y-%m-%d %H:00")
        rows_to_insert = []

        for opp in opportunities:
            if opp.net_pct <= 0 or opp.is_collision:
                continue
            last_logged = self._dedup_cache.get(opp.id, 0.0)
            if (now - last_logged) < self._dedup_window_sec:
                continue
            self._dedup_cache[opp.id] = now
            rows_to_insert.append(
                (
                    now,
                    hour_bucket,
                    opp.id,
                    opp.pair,
                    opp.buy_exchange,
                    opp.sell_exchange,
                    opp.net_pct,
                    opp.net_profit_usd,
                )
            )

        if not rows_to_insert:
            return 0

        async with aiosqlite.connect(self.db_path) as db:
            await db.executemany(
                """
                INSERT INTO opportunity_events
                (ts, hour_bucket, opp_id, pair, buy_exchange, sell_exchange, net_pct, net_profit_usd)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows_to_insert,
            )
            # Prune events older than 48h to keep DB fast
            cutoff = now - (48 * 3600)
            await db.execute("DELETE FROM opportunity_events WHERE ts < ?", (cutoff,))
            await db.commit()
        return len(rows_to_insert)

    async def get_24h_summary(self) -> Dict[str, Any]:
        now_dt = datetime.now(tz=timezone.utc)
        current_hour_dt = now_dt.replace(minute=0, second=0, microsecond=0)
        current_hour_key = current_hour_dt.strftime("%Y-%m-%d %H:00")
        cutoff_ts = (now_dt - timedelta(hours=24)).timestamp()

        # Build ordered 24-hour buckets
        hour_keys: List[str] = [
            (current_hour_dt - timedelta(hours=i)).strftime("%Y-%m-%d %H:00")
            for i in range(23, -1, -1)
        ]

        hourly_map: Dict[str, Dict[str, Any]] = {
            hk: {
                "hour_bucket": hk,
                "hour_label": hk[11:16],
                "count": 0,
                "avg_net_pct": 0.0,
                "max_net_pct": 0.0,
                "is_current_hour": hk == current_hour_key,
            }
            for hk in hour_keys
        }

        exchange_hourly: Dict[str, Dict[str, int]] = {}
        running_hour_by_exchange: Dict[str, int] = {}
        total_24h = 0
        running_hour_total = 0

        async with aiosqlite.connect(self.db_path) as db:
            # 1. Hourly totals
            async with db.execute(
                """
                SELECT hour_bucket, COUNT(*), AVG(net_pct), MAX(net_pct)
                FROM opportunity_events
                WHERE ts >= ?
                GROUP BY hour_bucket
                """,
                (cutoff_ts,),
            ) as cur:
                async for hk, cnt, avg_p, max_p in cur:
                    if hk in hourly_map:
                        hourly_map[hk]["count"] = cnt
                        hourly_map[hk]["avg_net_pct"] = round(avg_p or 0.0, 2)
                        hourly_map[hk]["max_net_pct"] = round(max_p or 0.0, 2)
                    total_24h += cnt
                    if hk == current_hour_key:
                        running_hour_total = cnt

            # 2. Exchange × Hour matrix (counts both buy_exchange & sell_exchange participation)
            async with db.execute(
                """
                SELECT hour_bucket, buy_exchange, sell_exchange
                FROM opportunity_events
                WHERE ts >= ?
                """,
                (cutoff_ts,),
            ) as cur:
                async for hk, b_ex, s_ex in cur:
                    if hk not in hourly_map:
                        continue
                    for ex in (b_ex, s_ex):
                        if ex not in exchange_hourly:
                            exchange_hourly[ex] = {k: 0 for k in hour_keys}
                        exchange_hourly[ex][hk] += 1
                        if hk == current_hour_key:
                            running_hour_by_exchange[ex] = running_hour_by_exchange.get(ex, 0) + 1

        # Format exchange matrix sorted by 24h total descending
        exchange_matrix = []
        for ex, bucket_counts in exchange_hourly.items():
            ex_total = sum(bucket_counts.values())
            exchange_matrix.append(
                {
                    "exchange": ex,
                    "total_24h": ex_total,
                    "running_hour_count": running_hour_by_exchange.get(ex, 0),
                    "hourly": [
                        {"hour_label": hk[11:16], "hour_bucket": hk, "count": bucket_counts[hk]}
                        for hk in hour_keys
                    ],
                }
            )
        exchange_matrix.sort(key=lambda x: -x["total_24h"])

        running_ex_list = [
            {"exchange": ex, "count": cnt}
            for ex, cnt in sorted(running_hour_by_exchange.items(), key=lambda kv: -kv[1])
        ]

        hourly_list = [hourly_map[hk] for hk in hour_keys]
        peak_hour = max(hourly_list, key=lambda x: x["count"], default=None)

        return {
            "generated_at": time.time(),
            "total_24h": total_24h,
            "peak_hour": peak_hour["hour_label"] if peak_hour and peak_hour["count"] > 0 else "—",
            "peak_hour_count": peak_hour["count"] if peak_hour else 0,
            "top_exchange": exchange_matrix[0]["exchange"] if exchange_matrix else "—",
            "running_hour": {
                "hour_bucket": current_hour_key,
                "hour_label": current_hour_key[11:16] + " UTC",
                "total": running_hour_total,
                "exchanges": running_ex_list,
            },
            "hourly_24h": hourly_list,
            "exchange_hourly_matrix": exchange_matrix,
        }
