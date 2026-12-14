# 01 — System Architecture & External Integration

The **Gourmet Grouping Wine Inventory System** serves as the centralized inventory, procurement, sales, and demand-intelligence core across Gourmet Grouping's hospitality and retail channels (Walk-in Retail, Fine Dining Restaurants, VIP Cellar Clubs, and Wholesale accounts). It decouples external clients from PostgreSQL via a guarded NestJS application tier and an atomic stock-movement ledger.

---

## High-Level Architecture

```mermaid
flowchart TB
    subgraph Clients["External Systems & Clients"]
        UI["Web Dashboard (/)"]
        SWG["Swagger UI (/api/docs)"]
        POS["POS Terminals (Store / Dining)"]
        ERP["Finance & BI / ERP Exports"]
        EDI["Supplier EDI & Receiving Dock"]
        CSV["Catalog Onboarding (Batch CSV)"]
        MCP_C["AI Copilots (Claude / Copilot)"]
    end

    subgraph Security["NestJS Security & Reliability Pipeline (:3000)"]
        MW["Helmet + CORS + 5MB Body Limit + x-request-id Logger"]
        TH["ThrottlerGuard (120 req / 60s)"]
        AUTH["ApiKeyRbacGuard (x-api-key + x-user-role + actor)"]
        VAL["ValidationPipe (whitelist + forbidNonWhitelisted)"]
        FLT["PgExceptionFilter (23505 / 23503 / 23514 / 22P02)"]
    end

    subgraph Modules["Domain & Intelligence Modules"]
        M1["ItemsModule (/api/items)"]
        M2["PurchasingModule (/api/purchasing)"]
        M3["SalesModule (/api/sales)"]
        M4["AnalyticsModule (/api/analytics)"]
        MCP["McpModule (POST /mcp JSON-RPC 2.0)"]
    end

    subgraph Data["PostgreSQL 16 (:5432)"]
        LEDGER["stock_movements (Immutable Audit Ledger)"]
        TRG["Trigger: trg_sync_wine_stock -> fn_sync_wine_stock()"]
        WINES["wines (CHECK current_stock >= 0)"]
        TX["suppliers, customers, purchase_orders, goods_received_notes, sales_orders, ai_insight_runs"]
        VIEWS["Reporting Views (v_inventory_master_summary, v_supplier_inflow_monthly, v_daily_sales_outflow)"]
    end

    UI & SWG & POS & ERP & EDI & CSV --> MW
    MCP_C -->|"POST /mcp"| MW
    MW --> TH --> AUTH --> VAL
    VAL --> M1 & M2 & M3 & M4 & MCP
    M1 & M2 & M3 & M4 & MCP --> FLT
    M1 & M2 & M3 --> LEDGER
    LEDGER -->|"AFTER INSERT"| TRG -->|"Atomic Sync"| WINES
    M2 & M3 & M4 --> TX
    M1 & M2 & M3 --> VIEWS
```

---

## Module Responsibilities

| NestJS Module | Source Directory | Core Responsibilities |
| --- | --- | --- |
| **AppModule & Health** | [src/app.module.ts](../src/app.module.ts), [src/health.controller.ts](../src/health.controller.ts) | Wires global `ThrottlerGuard`, `ApiKeyRbacGuard`, `PgExceptionFilter`, `RequestLoggerMiddleware`, and the public `GET /health` DB probe. |
| **DatabaseModule** | [src/database/](../src/database/database.service.ts) | Manages the `pg.Pool` connection pool (`DATABASE_URL`), parameterized SQL execution, and `withTransaction()` (`BEGIN` / `COMMIT` / `ROLLBACK`) wrappers. |
| **ItemsModule (Module 1)** | [src/items/](../src/items/items.service.ts) | Wine SKU catalog CRUD, soft deletion (`is_active = false`), `UpdateWineDto` field allowlist (forbids direct `current_stock` mutation), formula-safe batch CSV import, and category valuation reports. |
| **PurchasingModule (Module 2)** | [src/purchasing/](../src/purchasing/purchasing.service.ts) | Supplier directory, idempotent PO creation (`idempotency_key`), partial/full GRN receiving (`FOR UPDATE` row locks), Weighted Average Cost (WAC) recalculation, and monthly supplier inflow reports. |
| **SalesModule (Module 3)** | [src/sales/](../src/sales/sales.service.ts) | Customer directory, deterministic deadlock-safe row locking on POS checkout, atomic `OUTFLOW` deduction, structured `RCPT-*` receipts, idempotent `REFUNDED` stock restoration (`RETURN`), and daily sales outflow analytics. |
| **AnalyticsModule (Module 4)** | [src/analytics/](../src/analytics/analytics.service.ts) | 90-day velocity calculation, seasonal demand forecasting, Days-of-Cover stockout risk tiers, censored-demand flags, z-score anomaly detection, slow-mover identification, LLM/deterministic executive narrative, `ai_insight_runs` persistence, and Draft PO generation. |
| **McpModule** | [src/mcp/](../src/mcp/mcp.controller.ts) | JSON-RPC 2.0 server (`2024-11-05`) exposing 7 read/analytics/draft-PO tools and 2 JSON resources under `AI_AGENT` RBAC. |

---

## External System Integration Patterns

| Integration Surface | Protocol / Endpoint | Operational Flow & Safeguards |
| --- | --- | --- |
| **POS Terminals (Store & Dining)** | REST JSON (`POST /api/sales/orders`, `PATCH /api/sales/orders/:id/payment`, `GET /api/sales/orders/:id/receipt`) | Locks SKUs in ascending `wine_id` order, checks stock sufficiency, issues `SO-*` / `RCPT-*` records, and posts `OUTFLOW` movements. Refunds transition `payment_status` to `REFUNDED` and atomically post `RETURN` movements. |
| **Supplier EDI & Receiving Dock** | REST JSON (`POST /api/purchasing/orders`, `POST /api/purchasing/orders/:id/receive`) | Deduplicates EDI retries via unique `idempotency_key`, supports partial deliveries (`PARTIALLY_RECEIVED` -> `RECEIVED`), updates WAC on `wines.unit_cost`, and posts `GRN-*` `INFLOW` movements. |
| **Finance, BI & ERP Exports** | REST JSON + SQL Views (`GET /api/items/reports/summary`, `/api/purchasing/reports/inflow`, `/api/sales/reports/daily-outflow`) | Queries pre-aggregated PostgreSQL views for real-time cost/retail valuation, monthly supplier expenditure, and daily category revenue (excluding `REFUNDED` orders). |
| **Catalog Onboarding (Batch CSV)** | CSV over JSON (`POST /api/items/import-csv`, 5 MB body limit) | Parses quoted CSV rows, strips leading spreadsheet formula characters (`=`, `+`, `-`, `@`), upserts SKUs transactionally, and records `initial_stock` as `MANUAL` `INFLOW` movements. |
| **AI Copilots & Agents (MCP)** | JSON-RPC 2.0 (`POST /mcp`) | Authenticates via `x-api-key` + `x-user-role: AI_AGENT`; exposes read/forecast tools and `create_draft_purchase_order`, which strictly enforces `status = 'DRAFT'` and `created_by = 'AI_AGENT:mcp'`. |

---

## Phase 2 Enterprise Hardening Roadmap

| Area | Current Assessment Implementation | Phase 2 Enterprise Target |
| --- | --- | --- |
| **Multi-Warehouse Support** | Single-cellar inventory (`wines.current_stock`) | Introduce a `warehouses` table and `warehouse_id` partition/balance key across `stock_movements`, `purchase_orders`, `goods_received_notes`, and `sales_orders` (maintaining per-warehouse materialized balances via trigger). |
| **Identity & Access Management** | Static `API_KEY` (`x-api-key`) + `x-user-role` / `x-actor-name` headers | Replace static key validation with OIDC / Microsoft Entra ID JWT verification (`JWKS`), short-lived scoped tokens, and cryptographic user/service-principal claims. |
| **Distributed Rate Limiting** | Single-node in-memory `ThrottlerModule` (`120 req / 60s`) | Back `@nestjs/throttler` with Redis storage so rate limits remain consistent across horizontally scaled API replicas. |
| **Database Audit, TLS & DR** | Application `stock_movements` ledger + `ai_insight_runs` table | Enable PostgreSQL `pgAudit` extension, enforce mutual TLS (`sslmode=verify-full`), and configure continuous WAL archiving with Point-in-Time Recovery (PITR). |
