# SpreadDesk — 24/7 Spot Arbitrage Scanner (Phase 1: No-API Public Exchanges)

Full-stack, fault-tolerant spot arbitrage scanner built with **FastAPI + `ccxt`/`ccxt.pro` + SQLite WAL** (backend) and **React + TypeScript + Tailwind CSS** (frontend).

## Features
- **25 Phase 1 Public Exchanges (Zero API Keys Required)** with live auto-verified public Deposit/Withdraw status polling and chain normalization.
- **24/7 Self-Healing Architecture:** Isolated per-exchange asyncio workers, `ccxt.pro` WebSocket with automatic REST fallback, exponential backoff reconnect, internal heartbeat watchdog, plus Docker (`restart: always`), systemd, and PM2 configs.
- **Spot Scanner Drawer:** Editable top config (Feed 5s–10m/Live/Manual, independent Buy/Sell exchange matrix, Hide Collisions, Open Wallets, Transfer Fee, Transit Risk, Break-Even Met, Hide Thin Books, Strict Same-Chain, Anti-Spoof L2+/L3+/L4, Alerts) + live arbitrage table with L2 Order Book inspection modal.
- **Scan Analytics Drawer:** 24-hour profitable opportunities KPIs, hourly bar chart, running-hour live breakdown, and Exchange × Hour 24h heatmap matrix.
- **Scanner Health Drawer:** Per-exchange latency, WebSocket & REST API status, `ccxt` / `ccxt.pro` engine mode, wallet sync count, manual reconnect, and live error feed.
- **Phase 2 Ready (Locked):** Binance, Bybit, OKX, MEXC, BingX, Bithumb, and Upbit are isolated in `backend/app/exchanges/phase2_api_exchanges.py` until explicitly enabled.

## Quick Start

### Docker (24/7 Production)
```bash
docker compose up -d --build
```

### Local Development
```bash
# Backend
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

# Frontend
cd frontend
npm install && npm run dev
```
