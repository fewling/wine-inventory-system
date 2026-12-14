# Wine Inventory System — Gourmet Grouping

Enterprise-grade Wine Inventory, Procurement, POS Sales, AI Demand Intelligence, and Model Context Protocol (MCP) platform built with **NestJS**, **PostgreSQL 16**, and **TypeScript**.

Designed for **Gourmet Grouping**'s multi-channel hospitality and retail wine operations (Walk-in Retail, Fine Dining Restaurants, VIP Cellar Clubs, and Wholesale accounts), the platform enforces an **immutable stock-movement ledger** as the single source of truth, prevents negative inventory at the database layer, computes real-time Weighted Average Cost (WAC), and embeds an AI replenishment engine alongside a JSON-RPC 2.0 MCP server for autonomous agent workflows with human-in-the-loop Draft PO governance.

---

## High-Level Architecture

```mermaid
flowchart TB
    subgraph Clients["External Clients & Channels"]
        UI["Web Dashboard (/)"]
        SWG["Swagger UI (/api/docs)"]
        POS["POS & ERP Systems"]
        AI["Claude / Copilot / AI Agents"]
    end

    subgraph Security["NestJS Security & Reliability Pipeline"]
        MW["Helmet + CORS + 5MB Limit + X-Request-ID Logger"]
        TH["ThrottlerGuard (120 req/min)"]
        AUTH["ApiKeyRbacGuard (x-api-key + x-user-role)"]
        VAL["ValidationPipe (whitelist + forbidNonWhitelisted)"]
        FLT["PgExceptionFilter (23505 / 23503 / 23514)"]
    end

    subgraph Modules["Domain & Intelligence Modules"]
        M1["Items Master (/api/items)"]
        M2["Purchasing & GRN (/api/purchasing)"]
        M3["POS Sales & Refunds (/api/sales)"]
        M4["AI Analytics (/api/analytics)"]
        MCP["MCP JSON-RPC 2.0 Server (/mcp)"]
    end

    subgraph Data["PostgreSQL 16 (Single Source of Truth)"]
        LEDGER["stock_movements (Immutable Ledger)"]
        TRG["Trigger: trg_sync_wine_stock"]
        WINES["wines (CHECK current_stock >= 0)"]
        TX["purchasing / sales / ai_insight_runs"]
        VIEWS["Reporting Views (v_inventory_master_summary, v_supplier_inflow_monthly, v_daily_sales_outflow)"]
    end

    UI --> MW
    SWG --> MW
    POS --> MW
    AI -->|"POST /mcp"| MW
    MW --> TH --> AUTH --> VAL
    VAL --> M1 & M2 & M3 & M4 & MCP
    M1 & M2 & M3 & M4 & MCP --> FLT
    M1 & M2 & M3 --> LEDGER
    LEDGER -->|"AFTER INSERT"| TRG -->|"Atomic Sync"| WINES
    M2 & M3 & M4 --> TX
    M1 & M2 & M3 --> VIEWS
```

---

## 1-Command Quick Start

Start PostgreSQL 16 (automatically initializes schema, reporting views, and 90-day realistic seed data from `sql/`), install dependencies, build, and launch the production server:

```bash
docker compose up -d && npm install && npm run build && npm run start:prod
```

> **Note:** On first boot, Docker runs `sql/01_schema.sql`, `sql/02_views.sql`, and `sql/03_seed.sql` automatically via `/docker-entrypoint-initdb.d`. To wipe and re-seed the database at any time, run `npm run db:reset`.

### Service Endpoints

| Surface | URL | Auth |
| --- | --- | --- |
| **Interactive Web Dashboard** | `http://localhost:3000/` | Static UI (calls API with key) |
| **Swagger / OpenAPI Docs** | `http://localhost:3000/api/docs` | `x-api-key` + `x-user-role` |
| **MCP JSON-RPC 2.0 Endpoint** | `POST http://localhost:3000/mcp` | `x-api-key` + `x-user-role: AI_AGENT` |
| **Health Check** | `GET http://localhost:3000/health` | Public (`@Public()`) |

---

## Default Demo Credentials & RBAC

Authentication and Role-Based Access Control (RBAC) are always active across all API and MCP routes (except `GET /health`).

| Header | Demo Value | Description |
| --- | --- | --- |
| `x-api-key` | `gourmet-demo-key-2026` | Required API key (configurable via `API_KEY` env var) |
| `x-user-role` | `ADMIN` \| `BUYER` \| `CASHIER` \| `ANALYST` \| `AI_AGENT` | Defaults to `ADMIN` if omitted; enforced per endpoint |
| `x-actor-name` | e.g., `claire.buyer` | Optional operator/agent identifier recorded in audit ledger (`USER:<name>` or `AI_AGENT:<name>`) |

---

## Assessment Module Checklist

| Module | Inputs | Outputs & Side Effects | Operational Reports |
| --- | --- | --- | --- |
| **1. Inventory Master & Ledger** (`/api/items`) | Create/update/soft-delete wine SKUs, bulk CSV import (`sample-data/wines-import.csv`) with formula-injection sanitization | Immutable `INFLOW` entries in `stock_movements`; atomic stock sync via `trg_sync_wine_stock`; direct `current_stock` overwrite blocked | `GET /api/items/reports/summary` backed by `v_inventory_master_summary` (category totals, cost/retail valuation, low-stock alerts) |
| **2. Purchasing & Receiving** (`/api/purchasing`) | Suppliers, idempotent Purchase Orders (`idempotency_key`), partial or full Goods Received Notes (GRNs) | Auto-generated `PO-*` / `GRN-*` numbers, transactional **Weighted Average Cost (WAC)** update on `wines.unit_cost`, `INFLOW` ledger posting | `GET /api/purchasing/reports/inflow` backed by `v_supplier_inflow_monthly` (monthly spend, units received, top suppliers) |
| **3. POS Sales & Refunds** (`/api/sales`) | Customers (`Retail`, `VIP`, `Restaurant`, `Wholesale`), POS sales orders, payment status transitions (`PAID` -> `REFUNDED`) | Atomic `OUTFLOW` deduction, DB-level oversell prevention (`CHECK current_stock >= 0`), structured receipt (`RCPT-*`), `RETURN` stock restoration on refund | `GET /api/sales/reports/daily-outflow` backed by `v_daily_sales_outflow` (daily units, revenue, category mix, top wines) |
| **4. AI Inventory Intelligence** (`/api/analytics`) | `horizonDays`, category `seasonalMultipliers`, optional `GEMINI_API_KEY` / `OPENAI_API_KEY` for executive narrative enrichment | Persisted `ai_insight_runs` snapshot, 30-day seasonal demand forecast, lead-time stockout risk, censored-demand flags, z-score anomalies, slow movers, and **Draft POs** | `POST /api/analytics/insights`, `GET /api/analytics/restock-alerts`, `POST /api/analytics/recommendations/create-po` |
| **MCP Server** (`/mcp`) | JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`) | 7 live tools (`search_wines`, `get_wine_profile`, `get_inventory_summary`, `get_supplier_inflow_report`, `get_daily_sales_report`, `run_ai_demand_forecast`, `create_draft_purchase_order`) + 2 JSON resources | Human-in-the-loop governance: `create_draft_purchase_order` always enforces `status = 'DRAFT'` and `actor = 'AI_AGENT:mcp'` |

---

## Automated E2E Test Suite

Run the end-to-end test suite against a running server (`npm run start:prod` or `npm run start:dev`):

```bash
npm run test:e2e
```

`test/e2e.test.mjs` verifies:
1. Public `/health` connectivity and `x-request-id` correlation headers.
2. `401 Unauthorized` on missing API key and `403 Forbidden` on RBAC violations (`CASHIER` attempting `DELETE`).
3. Module 1 catalog queries, summary reporting, and formula-injection-safe CSV import.
4. Module 2 idempotent PO creation, partial GRN receiving, WAC recalculation, and supplier inflow reports.
5. Module 3 oversell guard (`400 Bad Request`), POS sale stock deduction + receipt generation, refund stock restoration, and daily outflow reporting.
6. Module 4 AI forecasting, slow-mover detection, z-score sales anomaly detection, and executive narrative generation.
7. MCP JSON-RPC 2.0 `initialize`, `tools/list`, and `create_draft_purchase_order` enforcing `DRAFT` status.

---

## MCP Client Configuration

Connect Claude Desktop, GitHub Copilot, or any HTTP-capable MCP client to `POST http://localhost:3000/mcp`:

```json
{
  "mcpServers": {
    "wine-inventory-mcp": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Content-Type": "application/json",
        "x-api-key": "gourmet-demo-key-2026",
        "x-user-role": "AI_AGENT",
        "x-actor-name": "claude-copilot"
      }
    }
  }
}
```

Ready-to-run sample payloads are included in [sample-data/wines-import.csv](sample-data/wines-import.csv), [sample-data/sample-requests.json](sample-data/sample-requests.json), and [sample-data/sample-ai-report.json](sample-data/sample-ai-report.json).

---

## Documentation

Full architectural, database, API/MCP, security, AI, and QA specifications live in [docs/README.md](docs/README.md):

- [01 — System Architecture & External Integration](docs/01-architecture.md)
- [02 — Database Design, Stock Ledger & Reporting Views](docs/02-database-design.md)
- [03 — REST API & MCP JSON-RPC 2.0 Specification](docs/03-api-and-mcp-spec.md)
- [04 — Security Pipeline, Data Protection & Operations](docs/04-security-and-ops.md)
- [05 — AI Demand Intelligence & Human-in-the-Loop Governance](docs/05-ai-analytics-design.md)
- [06 — Sample Inputs, Expected Outputs & Automated QA](docs/06-samples-and-qa.md)
- [ADR-001: Immutable Stock Ledger & Trigger Sync](docs/adr/001-stock-ledger-trigger.md)
- [ADR-002: Human-in-the-Loop Governance for MCP & AI Purchasing](docs/adr/002-mcp-human-in-the-loop.md)
