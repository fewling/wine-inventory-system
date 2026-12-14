# Documentation Index — Gourmet Grouping Wine Inventory System

Welcome to the technical documentation for the **Gourmet Grouping Wine Inventory System** (`NestJS 10` · `PostgreSQL 16` · `TypeScript` · `MCP 2024-11-05`).

This documentation is organized into modular architectural, database, API/MCP, security, AI intelligence, and QA chapters, alongside Architecture Decision Records (ADRs).

---

## Documentation Map & Assessment Alignment

| Document | Focus Area | Assessment Criteria Coverage |
| --- | --- | --- |
| [01-architecture.md](./01-architecture.md) | System Architecture & External Integration | End-to-end Mermaid architecture, module boundaries (Items, Purchasing, Sales, AI Analytics, MCP), external POS/ERP/EDI/CSV/AI integration patterns, and Phase 2 Enterprise Roadmap (`warehouse_id`, OIDC/Entra ID, Redis throttler, `pgAudit`/PITR). |
| [02-database-design.md](./02-database-design.md) | Database Schema, Triggers & Views | 10-table Mermaid `erDiagram`, constraints & indexes, Single Source of Truth stock ledger trigger (`trg_sync_wine_stock` / `fn_sync_wine_stock()`), Weighted Average Cost (WAC) formula, partial PO receiving, idempotent refund stock restoration, and 3 SQL reporting views. |
| [03-api-and-mcp-spec.md](./03-api-and-mcp-spec.md) | REST API & MCP JSON-RPC 2.0 Spec | Complete REST endpoint reference across Modules 1–4 + `/health` + Swagger (`/api/docs`), RBAC role matrix, and MCP JSON-RPC 2.0 specification (`POST /mcp`, 7 tools, 2 resources, error codes, client setup). |
| [04-security-and-ops.md](./04-security-and-ops.md) | Security Pipeline & Operations | Strict NestJS request lifecycle (Helmet, CORS, 5 MB limit, `x-request-id` logger, `ThrottlerGuard`, always-on `ApiKeyRbacGuard`, `ValidationPipe`, `PgExceptionFilter`), CSV formula-injection sanitization, and Docker/DB operations guide. |
| [05-ai-analytics-design.md](./05-ai-analytics-design.md) | AI Demand Intelligence & Governance | Quantitative 90-day velocity & seasonalized forecast formulas, Days-of-Cover stockout risk tiers, censored-demand detection, z-score anomaly detection (`z >= 2.2 && qty >= 5`), slow-mover tied-up capital, prompt-injection-safe LLM narrative adapter + deterministic fallback, and human-in-the-loop Draft PO governance. |
| [06-samples-and-qa.md](./06-samples-and-qa.md) | Sample Payloads & Automated QA | Concrete input/output walkthroughs (CSV batch import, PO + GRN WAC calculation, POS sale + receipt + refund, AI insights report, MCP JSON-RPC calls) and E2E test suite coverage (`npm run test:e2e`). |

---

## Architecture Decision Records (ADRs)

| ADR | Decision | Status |
| --- | --- | --- |
| [ADR-001: Immutable Stock Ledger & Trigger Sync](./adr/001-stock-ledger-trigger.md) | All stock mutations append to `stock_movements`; PostgreSQL trigger `trg_sync_wine_stock` atomically updates `wines.current_stock` guarded by `CHECK (current_stock >= 0)`. | Accepted |
| [ADR-002: Human-in-the-Loop MCP Governance](./adr/002-mcp-human-in-the-loop.md) | MCP server exposes read/analytics tools and restricts AI purchasing writes strictly to `status = 'DRAFT'` POs with `created_by = 'AI_AGENT:mcp'` and `idempotency_key` deduplication. | Accepted |

---

## Quick Links to Executable Artifacts

- **Database SQL:**
  - [sql/01_schema.sql](../sql/01_schema.sql) — Normalized 10-table PostgreSQL 16 schema, indexes, and `trg_sync_wine_stock` trigger.
  - [sql/02_views.sql](../sql/02_views.sql) — Operational reporting views (`v_inventory_master_summary`, `v_supplier_inflow_monthly`, `v_daily_sales_outflow`).
  - [sql/03_seed.sql](../sql/03_seed.sql) — 90-day realistic dataset (5 suppliers, 5 customers, 16 wine SKUs, 3 procurement waves, POS sales, slow movers, zero-stock censored SKU, and spike anomalies).
- **Sample Data & Payloads:**
  - [sample-data/wines-import.csv](../sample-data/wines-import.csv) — Batch catalog CSV import fixture.
  - [sample-data/sample-requests.json](../sample-data/sample-requests.json) — Ready-to-run REST & MCP JSON-RPC 2.0 request payloads.
  - [sample-data/sample-ai-report.json](../sample-data/sample-ai-report.json) — Serialized AI Insights report for the 90-day dataset.
- **Automated Verification:**
  - [test/e2e.test.mjs](../test/e2e.test.mjs) — End-to-end integration tests (`npm run test:e2e`).
