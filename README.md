# Wine Inventory System — ERPNext v15 + NestJS AI & MCP Sidecar

A **Wine Inventory & Cellar Operations System** pairing **ERPNext v15** (core ERP, purchasing, and POS) with a decoupled **NestJS 10 + PostgreSQL 16** sidecar for **AI demand forecasting, anomaly detection, and Model Context Protocol (MCP)** agent governance.

---

## Architecture Overview

```mermaid
flowchart LR
    STAFF["Staff & Managers<br/>ERPNext · Dashboard"]
    AGENT["AI Agents<br/>MCP Clients"]

    subgraph ERP_BOX["Core ERP (Modules 1–3)"]
        ERP["ERPNext v15<br/>Items · PO/GRN · POS"]
    end

    subgraph SIDECAR["NestJS Sidecar (Module 4 + MCP)"]
        SEC["Security & RBAC<br/>API Key · Throttler"]
        API["REST API · AI Engine<br/>MCP Gateway (/mcp)"]
        PG[("PostgreSQL 16<br/>Ledger · Views")]
    end

    STAFF --> ERP
    STAFF --> SEC
    AGENT -->|JSON-RPC 2.0| SEC
    SEC --> API --> PG
    API <-->|Frappe REST| ERP
```

### Why ERPNext + NestJS Sidecar?
- **No ERP reinvention:** ERPNext owns core inventory, supplier purchasing, POS, and accounting (trimmed to a single **Wine Cellar** workspace with 24 non-wine modules hidden).
- **Decoupled AI & Governance boundary:** ERPNext does not ship a native MCP server. Running Module 4 and `POST /mcp` in NestJS enforces strict **RBAC**, **rate limiting**, **`DRAFT`-only PO creation**, and **`idempotency_key` deduplication** without modifying ERPNext core — keeping ERP upgrades safe and making the AI/MCP layer portable to any ERP.

---

## Core Functional Coverage

| # | Module | Key Capabilities & Technical Guarantees | Required Report |
| :-: | :--- | :--- | :--- |
| **1** | **Items Master** | Manual CRUD + formula-injection-safe batch CSV import (`SKU`, Vintage, Region, Category, Cost, Price, Reorder Level, Lead Time); filterable/sortable catalog + item stock ledger. | **Inventory Master Summary** (active SKUs, category breakdown, cost & retail valuation) |
| **2** | **Purchasing (Inflow)** | Supplier POs with partial & full batch receiving (`DRAFT → SUBMITTED → PARTIALLY_RECEIVED → RECEIVED`), atomic **GRN** generation, and **Weighted Average Cost (WAC)** recalculation. | **Supplier Inflow & Cost Analysis** (monthly procurement volume & top supplier spend) |
| **3** | **Sales (Outflow / POS)** | Real-time stock deduction using `SELECT ... FOR UPDATE` row locking + `CHECK (stock_qty >= 0)` oversell prevention, Sales Receipts, and idempotent `REFUNDED` stock restoration. | **Daily Sales & Stock Outflow** (top-selling wines & revenue share by category) |
| **4** | **AI Insights & MCP** | 90-day velocity with **per-category seasonal multipliers**, **stockout-censored demand flag**, slow-mover detection, **z-score anomaly detection**, optional Gemini/OpenAI narrative (numeric-only input + deterministic fallback), and 1-click **Draft PO** creation via MCP. | **AI Intelligent Insights Report** + **MCP JSON-RPC 2.0** (`7` tools + `wine://reports/*`) |

---

## Quick Start

### Option A — Full Stack: ERPNext v15 Desk UI + AI Sidecar (1 Command)
Boots **both** services together — **ERPNext v15** (MariaDB + Redis + Frappe) **and** **PostgreSQL 16 + NestJS AI/MCP Sidecar** — and automatically runs `erpnext-ui-setup` to complete the Setup Wizard, seed all wines & suppliers, hide 24 unrelated ERP modules, apply 95 form `Property Setter`s, and embed **Module 4 (AI Insights & MCP)** directly inside the ERPNext **Wine Cellar** workspace (~3–5 min first boot):

```bash
docker compose --profile erpnext up -d --build
```

| Surface | URL | Credentials / Auth |
| :--- | :--- | :--- |
| **ERPNext Desk UI (Trimmed)** | http://localhost:8085/app/wine-cellar | `Administrator` / `admin` *(Staff: `buyer@vintneros.local`, `cashier@vintneros.local` / `VintnerStaff2026!`)* |
| **NestJS Web Dashboard** | http://localhost:3000/ | Pre-wired demo key + live RBAC role switcher |
| **Swagger / OpenAPI** | http://localhost:3000/api/docs | Full interactive REST schema |
| **REST API & MCP Gateway** | `http://localhost:3000/api/v1/*` · `POST /mcp` | `x-api-key: wine-demo-key-2026` + `x-user-role` |

### Option B — Fast Sidecar-Only Demo (`ERP_MODE=local`, ~10s)
Runs PostgreSQL 16 (pre-seeded with 90 days of deterministic sales, purchasing, stockout-censored SKUs, slow movers, and a sales anomaly) + NestJS API + Web Dashboard + MCP Gateway without booting ERPNext:

```bash
docker compose up -d --build
curl -sf http://localhost:3000/health
```

*(Optional: re-run UI setup standalone anytime with `npm run erpnext:setup-ui`, or set `ERP_MODE=erpnext` in `.env` for live Frappe REST adapter mode.)*

---

## Security, RBAC & Quick API Verification

All `/api/v1/*` and `POST /mcp` routes enforce `helmet`, CORS, 5 MB payload limits, `@nestjs/throttler`, strict `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`), `X-Request-ID` correlation logging, sanitized PG error mapping (`AllExceptionsFilter`), and always-on `x-api-key` + `x-user-role` RBAC (`ADMIN`, `BUYER`, `CASHIER`, `ANALYST`, `AI_AGENT`).

```bash
# AI Demand Forecast with per-category seasonal multipliers (Module 4)
curl -s -X POST http://localhost:3000/api/v1/analytics/forecast \
  -H "Content-Type: application/json" -H "x-api-key: wine-demo-key-2026" -H "x-user-role: ANALYST" \
  -d '{"horizonDays":30,"lookbackDays":90,"seasonalMultipliers":{"Red":1.4,"White":1.0,"Sparkling":2.0,"Rose":0.9},"useLlm":false}' | jq .summary

# Governed Draft PO via MCP JSON-RPC 2.0 (idempotent, forced DRAFT, created_by=AI_AGENT:mcp)
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" -H "x-api-key: wine-demo-key-2026" -H "x-user-role: AI_AGENT" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_draft_purchase_order","arguments":{"supplierId":1,"idempotencyKey":"demo-mcp-po-001","items":[{"sku":"WINE-RED-001","orderedQty":30}]}}}' | jq .
```

---

## Sample Data & Automated Tests

- **Sample CSVs (All 4 Modules):** [`wines-import.csv`](./sample-data/wines-import.csv), [`purchasing-po-import.csv`](./sample-data/purchasing-po-import.csv), [`sales-pos-import.csv`](./sample-data/sales-pos-import.csv), [`ai-seasonal-params.csv`](./sample-data/ai-seasonal-params.csv).
- **Automated Verification (22 E2E Tests):**
  ```bash
  npm install && npm run build && npm run test:e2e
  ```
  Covers Modules 1–4, all 4 reports, CSV formula-injection defense, partial GRN + WAC math, oversell & double-refund guards, seasonal forecast sensitivity, MCP idempotency & RBAC, and ERPNext fixtures/client mocks.

---

## Documentation

- **[Technical Specification (`docs/TECHNICAL_SPEC.md`)](./docs/TECHNICAL_SPEC.md)** — System architecture, PostgreSQL ERD, ERPNext DocType & Custom Field mapping, ACID invariants, RBAC matrix, sample I/O, and Cloud/CI-CD roadmap.
- **[AI Engineering Workflow (`docs/AI_WORKFLOW.md`)](./docs/AI_WORKFLOW.md)** — Contract-first multi-agent build workflow, adversarial architecture self-review, and AI governance design.
- **[Interface Contracts (`contracts/`)](./contracts/)** — Locked SQL/ERPNext ([`erpnext-contract.md`](./contracts/erpnext-contract.md)) and REST/MCP ([`sidecar-contract.md`](./contracts/sidecar-contract.md)) specs.
- **Repository Branches:** [`main`](../../tree/main) contains the standalone NestJS + PostgreSQL prototype; [`feat/wine-inventory-erpnext`](../../tree/feat/wine-inventory-erpnext) (this branch) evolves it into the enterprise ERPNext v15 + NestJS AI/MCP Sidecar architecture.
