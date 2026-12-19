"""Phase 2 — API-Key Exchanges (INACTIVE / PLACEHOLDER).

Per user instruction:
These exchanges require API keys for live Deposit/Withdraw status checks
and MUST NOT be activated until the user explicitly requests adding them
after the Phase 1 codebase is finalized.
"""

PHASE2_ENABLED = False

PHASE2_API_EXCHANGES = {
    "binance": {
        "name": "Binance",
        "code": "BNC",
        "wallet_endpoint": "GET /sapi/v1/capital/config/getall (HMAC-SHA256)",
        "env_keys": ["BINANCE_API_KEY", "BINANCE_API_SECRET"],
    },
    "bybit": {
        "name": "Bybit",
        "code": "BYB",
        "wallet_endpoint": "GET /v5/asset/coin/query-info (HMAC-SHA256)",
        "env_keys": ["BYBIT_API_KEY", "BYBIT_API_SECRET"],
    },
    "okx": {
        "name": "OKX",
        "code": "OKX",
        "wallet_endpoint": "GET /api/v5/asset/currencies (API Key + Passphrase)",
        "env_keys": ["OKX_API_KEY", "OKX_API_SECRET", "OKX_PASSPHRASE"],
    },
    "mexc": {
        "name": "MEXC",
        "code": "MXC",
        "wallet_endpoint": "GET /api/v3/capital/config/getall (HMAC-SHA256)",
        "env_keys": ["MEXC_API_KEY", "MEXC_API_SECRET"],
    },
    "bingx": {
        "name": "BingX",
        "code": "BGX",
        "wallet_endpoint": "GET /openApi/wallets/v1/capital/config/getall (HMAC-SHA256)",
        "env_keys": ["BINGX_API_KEY", "BINGX_API_SECRET"],
    },
    "bithumb": {
        "name": "Bithumb",
        "code": "BTH",
        "wallet_endpoint": "GET /v1/status/wallet (v2.1 JWT Auth)",
        "env_keys": ["BITHUMB_API_KEY", "BITHUMB_API_SECRET"],
    },
    "upbit": {
        "name": "Upbit",
        "code": "UPB",
        "wallet_endpoint": "GET /v1/status/wallet (JWT Auth)",
        "env_keys": ["UPBIT_API_KEY", "UPBIT_API_SECRET"],
    },
    # Moved from Phase 1 (no verified public No-API Deposit/Withdraw endpoint)
    "indodax": {
        "name": "Indodax",
        "code": "IDX",
        "wallet_endpoint": "Requires authenticated wallet endpoint",
        "env_keys": ["INDODAX_API_KEY", "INDODAX_API_SECRET"],
    },
    "toobit": {
        "name": "Toobit",
        "code": "TBT",
        "wallet_endpoint": "Requires authenticated wallet endpoint",
        "env_keys": ["TOOBIT_API_KEY", "TOOBIT_API_SECRET"],
    },
    "blofin": {
        "name": "BloFin",
        "code": "BLF",
        "wallet_endpoint": "Requires authenticated wallet endpoint",
        "env_keys": ["BLOFIN_API_KEY", "BLOFIN_API_SECRET", "BLOFIN_PASSPHRASE"],
    },
    "weex": {
        "name": "WEEX",
        "code": "WEX",
        "wallet_endpoint": "Requires authenticated wallet endpoint",
        "env_keys": ["WEEX_API_KEY", "WEEX_API_SECRET", "WEEX_PASSPHRASE"],
    },
    "aster": {
        "name": "Aster",
        "code": "AST",
        "wallet_endpoint": "Requires authenticated wallet endpoint",
        "env_keys": ["ASTER_API_KEY", "ASTER_API_SECRET"],
    },
}
