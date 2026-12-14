# Wine Inventory System: ERPNext v15 + NestJS AI & MCP Sidecar

Wine inventory and cellar operations built on **ERPNext v15** (core ERP, purchasing, POS) and a **NestJS 10 + PostgreSQL 16** sidecar (AI demand forecasting, anomaly detection, MCP agent gateway).

---

## Architecture

```mermaid
flowchart LR
    STAFF["Staff & Managers<br/>ERPNext · Dashboard"]
    AGENT["AI Agents<br/>MCP Clients"]

    subgraph ERP_BOX["Core ERP (Modules 1-3)"]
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

**Why split ERPNext and NestJS?**
- **No ERP reinvention:** ERPNext runs inventory, supplier purchasing, POS, and accounting. We trimmed 24 non-wine modules down to a single **Wine Cellar** workspace.
- **Safe AI and MCP boundary:** ERPNext ships no native MCP server. Placing Module 4 and `POST /mcp` in NestJS enforces RBAC, rate limits, `DRAFT`-only PO creation, and `idempotency_key` deduplication without touching ERPNext core. Upgrades stay clean, and the AI/MCP layer works with any ERP behind `ErpNextClientService`.

---

## Core Modules

| # | Module | Capabilities & Guarantees | Report |
| :-: | :--- | :--- | :--- |
| **1** | **Items Master** | Manual CRUD and formula-safe CSV import (`SKU`, Vintage, Region, Category, Cost, Price, Reorder Level, Lead Time); sortable/filterable catalog and stock ledger. | **Inventory Master Summary** (active SKUs, category split, cost & retail valuation) |
| **2** | **Purchasing (Inflow)** | Supplier POs with partial and full receiving (`DRAFT -> SUBMITTED -> PARTIALLY_RECEIVED -> RECEIVED`), atomic **GRN** generation, and **Weighted Average Cost (WAC)** updates. | **Supplier Inflow & Cost Analysis** (monthly volume & top supplier spend) |
| **3** | **Sales (Outflow / POS)** | Real-time stock deduction with `SELECT ... FOR UPDATE` row locks and `CHECK (stock_qty >= 0)` oversell guards, Sales Receipts, and idempotent `REFUNDED` restocking. | **Daily Sales & Stock Outflow** (top wines & revenue share per category) |
| **4** | **AI Insights & MCP** | 90-day velocity with per-category seasonal multipliers, stockout-censored demand flags, slow-mover detection, z-score anomalies, optional Gemini/OpenAI narrative (numeric aggregates, deterministic fallback), and 1-click **Draft PO** creation via MCP. | **AI Intelligent Insights Report** + **MCP JSON-RPC 2.0** (7 tools, `wine://reports/*`) |

---

## Quick Start

Run one command to start **PostgreSQL 16 + NestJS AI/MCP Sidecar** and **ERPNext v15 Desk UI** (MariaDB, Redis, Frappe) together. The `erpnext-ui-setup` container completes the Setup Wizard, seeds wines and suppliers, hides 24 non-wine modules, applies 95 form `Property Setter`s, and embeds **Module 4 (AI Insights & MCP)** inside the **Wine Cellar** workspace (~3-5 min on first boot):

```bash
docker compose up -d --build
```

Check sidecar health:
```bash
curl -sf http://localhost:3000/health
```

| Surface | URL | Credentials / Auth |
| :--- | :--- | :--- |
| **ERPNext Desk UI (Trimmed)** | http://localhost:8085/app/wine-cellar | `Administrator` / `admin` *(Staff: `buyer@vintneros.local`, `cashier@vintneros.local` / `VintnerStaff2026!`)* |
| **NestJS Web Dashboard** | http://localhost:3000/ | Pre-wired demo key + live RBAC role switcher |
| **Swagger / OpenAPI** | http://localhost:3000/api/docs | Interactive REST schema |
| **REST API & MCP Gateway** | `http://localhost:3000/api/v1/*` · `POST /mcp` | `x-api-key: wine-demo-key-2026` + `x-user-role` |

To run the sidecar and PostgreSQL without ERPNext, use `docker compose up -d --build postgres sidecar`. You can re-run ERPNext UI setup with `npm run erpnext:setup-ui`, or set `ERP_MODE=erpnext` in `.env` for live Frappe REST mode.

---

## Security, RBAC & API Checks

Every `/api/v1/*` and `POST /mcp` request passes through `helmet`, CORS, a 5 MB payload cap, `@nestjs/throttler`, `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`), `X-Request-ID` request logging, sanitized PG error mapping (`AllExceptionsFilter`), and `x-api-key` + `x-user-role` RBAC (`ADMIN`, `BUYER`, `CASHIER`, `ANALYST`, `AI_AGENT`).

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

## Sample Data & Tests

- **Sample CSVs (All 4 Modules):** [`wines-import.csv`](./sample-data/wines-import.csv), [`purchasing-po-import.csv`](./sample-data/purchasing-po-import.csv), [`sales-pos-import.csv`](./sample-data/sales-pos-import.csv), [`ai-seasonal-params.csv`](./sample-data/ai-seasonal-params.csv).
- **E2E Suite (22 Tests):**
  ```bash
  npm install && npm run build && npm run test:e2e
  ```
  Verifies Modules 1-4, all 4 reports, CSV formula-injection guards, partial GRN + WAC math, oversell and double-refund blocks, seasonal forecast sensitivity, MCP idempotency, RBAC, and ERPNext client mocks.

---

## Documentation

See the full **[Documentation Index (`docs/README.md`)](./docs/README.md)** for role-based reading paths:

| Category | Document | Scope |
| :--- | :--- | :--- |
| **01. Architecture** | [Technical Specification](./docs/01-architecture/TECHNICAL_SPEC.md) | System design, PostgreSQL ERD, ERPNext DocType map, ACID invariants, RBAC matrix, Cloud & CI/CD roadmap |
| **02. Contracts** | [ERPNext & SQL Contract](./docs/02-contracts/erpnext-contract.md) | Custom Fields, SQL schema, reporting views, 90-day seed signals, CSV sanitization |
| **02. Contracts** | [Sidecar & MCP Contract](./docs/02-contracts/sidecar-contract.md) | NestJS REST DTOs, AI forecasting formulas, z-score anomalies, MCP JSON-RPC 2.0 schemas |
| **03. Engineering** | [AI Engineering Workflow](./docs/03-engineering/AI_WORKFLOW.md) | Contract-first multi-agent workflow, pre-code architecture critique, AI governance |
| **04. Operations** | [Test & Demo Guide](./docs/04-operations/TEST_AND_DEMO_GUIDE.md) | Step-by-step reviewer walkthrough for ERPNext Desk, Dashboard, MCP `curl`s, and E2E tests |

**Branches:** [`main`](../../tree/main) holds the standalone NestJS + PostgreSQL prototype. [`feat/wine-inventory-erpnext`](../../tree/feat/wine-inventory-erpnext) (this branch) pairs that sidecar with ERPNext v15.
