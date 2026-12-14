# Technical Specification — Wine Inventory System (ERPNext + NestJS AI & MCP Sidecar)

**Document Version:** 1.0.0  
**Target Role:** System Analyst / Analyst Programmer Deliverable  
**Runtime Stack:** Node.js 22 LTS, NestJS 10, TypeScript 5, PostgreSQL 16, ERPNext v15 (Frappe REST API), Tailwind CSS + Chart.js  

---

## 1. Executive Summary & Architectural Principles

The **Wine Inventory System** combines an **ERPNext v15** domain model with a **NestJS AI & MCP Sidecar** backed by **PostgreSQL 16**. It solves four operational pillars for fine wine distribution and cellar retail:

1. **Items Master & Cellar Valuation (Module 1):** Vintage-aware SKU catalog, CSV batch onboarding with spreadsheet formula-injection defense, and real-time cost vs. retail valuation.
2. **Purchasing Inflow & Moving Average Costing (Module 2):** Purchase Orders (`DRAFT`/`SUBMITTED`), partial/full Goods Received Notes (GRN), and atomic Weighted Average Cost (WAC) recalculation.
3. **Sales Outflow & POS Integrity (Module 3):** Real-time row-locked stock deduction preventing overselling (`409 Conflict`), Sales Receipt generation, and idempotent `REFUNDED` stock restoration.
4. **AI Intelligence & Governed MCP Gateway (Module 4 + `/mcp`):** Stockout-censored demand forecasting, seasonal multiplier simulation, Z-score sales spike anomaly detection, slow-moving capital analysis, 1-click Draft PO generation, and a JSON-RPC 2.0 Model Context Protocol server for AI agents.

### Dual-Mode ERP Adapter (`ERP_MODE=local|erpnext`)
- **`ERP_MODE=local` (Default Demo Mode):** `ErpNextClientService` executes against PostgreSQL 16 directly with identical DocType invariants, sequences (`po_seq`, `grn_seq`, `inv_seq`), and ledger entries—allowing a zero-friction `docker compose up -d` boot in seconds.
- **`ERP_MODE=erpnext` (Live ERPNext Mode):** `ErpNextClientService` authenticates via Frappe Token (`Authorization: token <key>:<secret>`) against ERPNext v15 `/api/resource/{encodeURIComponent(doctype)}`, syncing `Item`, `Supplier`, `Purchase Order`, `Purchase Receipt`, `POS Invoice`, and `Stock Ledger Entry` alongside the PostgreSQL analytical cache.

---

## 2. System Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients & Consumers"]
        UI["Single-File Web Dashboard<br/>(GET / • Tailwind + Chart.js)"]
        SWAG["Swagger UI<br/>(GET /api/docs)"]
        AI["External AI Agents / MCP Clients<br/>(POST /mcp • JSON-RPC 2.0)"]
        POS["POS / Buyer / Analyst REST Clients<br/>(/api/v1/*)"]
    end

    subgraph Sidecar["NestJS 10 Sidecar (:3000)"]
        MW["Security & Observability Pipeline<br/>Helmet • CORS • 5MB Cap • Throttler<br/>X-Request-ID • ValidationPipe • ExceptionFilter"]
        GUARD["Global ApiKeyRbacGuard<br/>Constant-Time x-api-key + x-user-role RBAC"]
        M1["ItemsModule<br/>Catalog, CSV Sanitizer, Summary"]
        M2["PurchasingModule<br/>POs, GRNs, Atomic WAC"]
        M3["SalesModule<br/>POS Invoices, Oversell & Refund Guards"]
        M4["AnalyticsModule<br/>Forecast, Censored Demand, Z-Score, Draft PO"]
        MCP["McpModule<br/>JSON-RPC 2.0 (7 Tools, 4 Resources)"]
        ERPCLIENT["ErpNextClientService<br/>(ERP_MODE = local | erpnext)"]
        LLM["Optional LLM Narrative Adapter<br/>(Gemini / OpenAI • 5s AbortController • Numeric Aggregates Only)"]
    end

    subgraph Data["Persistence & ERP Systems"]
        PG[("PostgreSQL 16<br/>Tables, Views, Sequences, Row Locks")]
        ERPNEXT["ERPNext v15 / Frappe REST<br/>(Optional Compose Profile)"]
    end

    UI & SWAG & POS --> MW
    AI --> MW
    MW --> GUARD
    GUARD --> M1 & M2 & M3 & M4 & MCP
    MCP --> M1 & M2 & M3 & M4
    M4 --> LLM
    M1 & M2 & M3 --> ERPCLIENT
    ERPCLIENT -->|local| PG
    ERPCLIENT -->|erpnext| ERPNEXT
    M1 & M2 & M3 & M4 --> PG
```

---

## 3. Data Model, ERD & ERPNext DocType Mapping

### 3.1 PostgreSQL 16 Entity-Relationship Diagram

```mermaid
erDiagram
    WINES ||--o{ PURCHASE_ORDER_ITEMS : "ordered in"
    WINES ||--o{ PURCHASE_RECEIPT_ITEMS : "received in"
    WINES ||--o{ SALES_INVOICE_ITEMS : "sold in"
    WINES ||--o{ STOCK_LEDGER_ENTRIES : "tracked by"

    SUPPLIERS ||--o{ PURCHASE_ORDERS : "receives"
    SUPPLIERS ||--o{ PURCHASE_RECEIPTS : "delivers"

    PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_ITEMS : "contains"
    PURCHASE_ORDERS ||--o{ PURCHASE_RECEIPTS : "fulfilled by"
    PURCHASE_RECEIPTS ||--|{ PURCHASE_RECEIPT_ITEMS : "records"

    SALES_INVOICES ||--|{ SALES_INVOICE_ITEMS : "contains"

    WINES {
        serial id PK
        varchar sku UK
        varchar wine_name
        int vintage_year
        varchar region
        varchar category
        numeric unit_cost
        numeric selling_price
        int stock_qty
        int reorder_level
        int lead_time_days
        boolean is_active
    }

    SUPPLIERS {
        serial id PK
        varchar supplier_code UK
        varchar supplier_name
        varchar contact_email
        int default_lead_time_days
    }

    PURCHASE_ORDERS {
        serial id PK
        varchar po_number UK
        int supplier_id FK
        varchar status
        date order_date
        date expected_date
        numeric total_cost
        varchar created_by
        varchar idempotency_key UK
    }

    PURCHASE_RECEIPTS {
        serial id PK
        varchar grn_number UK
        int purchase_order_id FK
        int supplier_id FK
        date received_date
        numeric total_received_cost
    }

    SALES_INVOICES {
        serial id PK
        varchar invoice_number UK
        varchar customer_id
        varchar payment_status
        numeric total_amount
        timestamptz sold_at
        timestamptz refunded_at
    }

    STOCK_LEDGER_ENTRIES {
        serial id PK
        varchar sku FK
        varchar voucher_type
        varchar voucher_no
        int qty_delta
        int qty_after
        numeric unit_cost
        numeric valuation_rate_after
        timestamptz posting_at
    }

    AI_INSIGHTS_SNAPSHOTS {
        serial id PK
        timestamptz generated_at
        jsonb multipliers_json
        jsonb summary_json
        text narrative
        varchar llm_provider
    }
```

### 3.2 ERPNext v15 DocType & Custom Field Mapping (`erpnext/custom_fields.json`)

| Local PostgreSQL Table | ERPNext DocType | Primary Key Mapping | Custom Fields (`erpnext/custom_fields.json`) |
|---|---|---|---|
| `wines` | `Item` | `sku` ↔ `item_code` | `wine_vintage_year` (Int), `wine_region` (Data), `wine_category` (Select: `Red/White/Sparkling/Rose`), `wine_reorder_level` (Int), `wine_lead_time_days` (Int) |
| `suppliers` | `Supplier` | `supplier_code` ↔ `name` | `wine_default_lead_time_days` (Int) |
| `purchase_orders` | `Purchase Order` | `po_number` ↔ `name` | `wine_created_by` (Data), `wine_idempotency_key` (Data, unique, read-only) |
| `purchase_receipts` | `Purchase Receipt` | `grn_number` ↔ `name` | Standard child `Purchase Receipt Item` linking `purchase_order` & `warehouse` (`Main Cellar - WI`) |
| `sales_invoices` | `POS Invoice` | `invoice_number` ↔ `name` | `wine_payment_status` (Select: `PENDING/PAID/REFUNDED`) + standard `is_return` |
| `stock_ledger_entries` | `Stock Ledger Entry` | `(voucher_type, voucher_no, sku)` | Read-only valuation & running balance audit log |

> **URL Encoding Contract:** All Frappe REST requests encode DocType names containing spaces via `encodeURIComponent(doctype)` (e.g., `/api/resource/Purchase%20Order`).

### 3.3 PostgreSQL Analytical Views (`sql/002_views.sql`)

| View | Purpose | Key Aggregations |
|---|---|---|
| `v_inventory_master_summary` | Category-level stock & valuation | `sku_count`, `total_units`, `cost_valuation`, `retail_valuation`, `low_stock_count` |
| `v_supplier_inflow_analysis` | Monthly purchasing & supplier spend | `month` (`YYYY-MM`), `receipt_count`, `total_units_received`, `total_expenditure` |
| `v_daily_sales_outflow` | Non-refunded daily sales & margin | `sale_date` (UTC), `units_sold`, `revenue`, `cogs`, `gross_margin` |

### 3.4 Atomic Transaction Invariants

1. **Race-Free Document Numbering:** `po_seq`, `grn_seq`, and `inv_seq` PostgreSQL sequences generate `PO-2026-XXXX`, `GRN-2026-XXXX`, and `INV-2026-XXXX` atomically—preventing duplicate key collisions under concurrent traffic.
2. **Moving Average / WAC Formula (Purchase Receipt):** Inside `BEGIN ... COMMIT` with row locks (`FOR UPDATE` ordered by `sku` to eliminate deadlocks):
   $$\text{WAC}_{\text{after}} = \frac{(\text{current\_qty} \times \text{WAC}_{\text{before}}) + (\text{qty\_in} \times \text{cost\_in})}{\text{current\_qty} + \text{qty\_in}}$$
   Updates `wines.stock_qty`, `wines.unit_cost`, `purchase_order_items.received_qty`, `purchase_orders.status` (`PARTIALLY_RECEIVED` or `COMPLETED`), and appends `PURCHASE_RECEIPT` to `stock_ledger_entries`.
3. **Oversell Prevention (Sales Invoice):** Sorts requested SKUs lexicographically, locks `wines` (`FOR UPDATE`), rejects with `409 Conflict` if `stock_qty < qty`, and enforces `CHECK (stock_qty >= 0)` at the DB constraint layer.
4. **Idempotent Refund Restoration:** `PATCH /api/v1/sales/invoices/:id/status` locks the invoice row (`FOR UPDATE`). Transitioning `PENDING|PAID -> REFUNDED` restores `wines.stock_qty` and inserts a `POS_REFUND` ledger entry protected by `UNIQUE (voucher_type, voucher_no, sku)`. Replaying `REFUNDED -> REFUNDED` performs zero stock mutations and returns `200 OK` with `{ stockRestored: false, idempotentReplay: true }`. Invalid backwards transitions (`REFUNDED -> PAID`, `PAID -> PENDING`) return `409 Conflict`.

---

## 4. Security Architecture & RBAC Matrix

### 4.1 Always-On Security Pipeline

| Control | Implementation |
|---|---|
| HTTP Hardening | `helmet({ contentSecurityPolicy: false })` (X-Frame-Options, X-Content-Type-Options, HSTS, Referrer-Policy) |
| CORS | `x-api-key`, `x-user-role`, `x-request-id`, `Content-Type` allowed; configurable `CORS_ORIGINS` |
| Payload Cap | `5mb` JSON and URL-encoded body limits |
| Rate Limiting | Global `@nestjs/throttler` (`THROTTLE_TTL_MS=60000`, `THROTTLE_LIMIT=120`) |
| Input Validation | Global `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`) |
| CSV Formula Defense | Strips/blocks leading `=`, `+`, `-`, `@`, `\t`, `\r` in CSV cells; strict SKU regex `/^[A-Za-z0-9._][A-Za-z0-9._-]{1,63}$/` |
| Correlation & Logging | Single-line JSON logs with UUID v4 `X-Request-ID`; secrets (`x-api-key`, DB passwords, LLM/ERP keys) are never logged |
| Sanitized Errors | `AllExceptionsFilter` maps PG `23505`→`409`, `23503`→`400`, `23514`→`409` and strips all stack traces & SQL text |

### 4.2 Authentication & Role-Based Access Control (`ApiKeyRbacGuard`)

- **Public Routes (`@Public()`):** `GET /`, `GET /health`, `GET /api/docs*`.
- **Protected Routes:** Require `x-api-key` (validated via `crypto.timingSafeEqual` → `401` on failure) and `x-user-role` (`ADMIN | BUYER | CASHIER | ANALYST | AI_AGENT` → `403` on missing/unauthorized role).

| Endpoint / Operation | `ADMIN` | `BUYER` | `CASHIER` | `ANALYST` | `AI_AGENT` |
|---|:---:|:---:|:---:|:---:|:---:|
| `GET /health`, `GET /`, `GET /api/docs` | Public | Public | Public | Public | Public |
| `GET /api/v1/items`, `GET /api/v1/items/:sku`, `GET /api/v1/reports/inventory-summary` | Allow | Allow | Allow | Allow | Allow |
| `POST /api/v1/items`, `PATCH /api/v1/items/:sku`, `POST /api/v1/items/import-csv` | Allow | Allow | `403` | `403` | `403` |
| `GET /api/v1/purchasing/*`, `GET /api/v1/reports/supplier-inflow` | Allow | Allow | `403` | Allow | Allow |
| `POST /api/v1/purchasing/orders` | Allow | Allow | `403` | `403` | `DRAFT` only* |
| `POST /api/v1/purchasing/receipts` | Allow | Allow | `403` | `403` | `403` |
| `GET /api/v1/sales/invoices*`, `GET /api/v1/reports/daily-sales` | Allow | `403` | Allow | Allow | Allow |
| `POST /api/v1/sales/invoices`, `PATCH /api/v1/sales/invoices/:id/status` | Allow | `403` | Allow | `403` | `403` |
| `GET /api/v1/analytics/insights`, `GET /api/v1/reports/ai-insights`, `POST /api/v1/analytics/forecast` | Allow | Allow | `403` | Allow | Allow |
| `POST /api/v1/analytics/draft-po` | Allow | Allow | `403` | `403` | Allow |
| `POST /mcp` (Read tools & resources) | Allow | Allow | `403` | Allow | Allow |
| `POST /mcp` (`create_draft_purchase_order`) | Allow | Allow | `403` | `-32003` | Allow |

*\*`AI_AGENT` calling `POST /api/v1/purchasing/orders` with any status other than `DRAFT` receives `403 Forbidden`.*

---

## 5. REST API & MCP JSON-RPC 2.0 Reference

### 5.1 REST Endpoints (`/api/v1/*`)

| Module | Method & Path | Purpose |
|---|---|---|
| System | `GET /health` | DB connectivity & active `ERP_MODE` (`200` or `503`) |
| Items | `GET /api/v1/items` | Filterable (`category`, `search`, `lowStockOnly`, `activeOnly`), sortable, paginated catalog |
| Items | `GET /api/v1/items/:sku` | Wine profile + last 20 `stock_ledger_entries` |
| Items | `POST /api/v1/items` | Create wine item (posts `OPENING` ledger entry if `stockQty > 0`) |
| Items | `PATCH /api/v1/items/:sku` | Update metadata, retail price, reorder level, lead time, active status |
| Items | `POST /api/v1/items/import-csv` | Batch CSV upsert via JSON `{ csvContent }` or multipart `file` (`@HttpCode(200)`) |
| Report 1 | `GET /api/v1/reports/inventory-summary` | Active SKUs, total units, cost & retail valuation, category breakdown |
| Purchasing | `GET /api/v1/purchasing/suppliers` | List suppliers with default lead times |
| Purchasing | `GET /api/v1/purchasing/orders` | List POs with line items (`status`, `supplierId` filters) |
| Purchasing | `POST /api/v1/purchasing/orders` | Create PO (`idempotencyKey` deduplication supported) |
| Purchasing | `GET /api/v1/purchasing/receipts` | List GRNs with WAC before/after audit trail |
| Purchasing | `POST /api/v1/purchasing/receipts` | Receive partial/full PO quantities, update WAC & stock atomically |
| Report 2 | `GET /api/v1/reports/supplier-inflow` | Monthly procurement volume & top suppliers (`?months=6`) |
| Sales | `GET /api/v1/sales/invoices` | List POS invoices (`paymentStatus`, `customerId` filters) |
| Sales | `GET /api/v1/sales/invoices/:id` | Single invoice receipt with line items |
| Sales | `POST /api/v1/sales/invoices` | Create POS invoice with atomic oversell guard (`409`) |
| Sales | `PATCH /api/v1/sales/invoices/:id/status` | Transition `PENDING -> PAID` or `PENDING|PAID -> REFUNDED` (idempotent) |
| Report 3 | `GET /api/v1/reports/daily-sales` | 30-day revenue, COGS, gross margin, daily trend, top wines & category share |
| AI / Report 4 | `GET /api/v1/analytics/insights`, `GET /api/v1/reports/ai-insights` | Full AI insights report with default parameters |
| AI | `POST /api/v1/analytics/forecast` | Custom `horizonDays`, `lookbackDays`, and per-category `seasonalMultipliers` |
| AI | `POST /api/v1/analytics/draft-po` | 1-Click `DRAFT` PO creation from reorder recommendations |

### 5.2 AI Forecasting & Anomaly Mathematics

1. **Stockout-Censored Demand:** Replays `stock_ledger_entries` over `[CURRENT_DATE - lookbackDays .. CURRENT_DATE - 1]` to count days with closing stock `<= 0` (`stockoutDaysDetected`).
   - `rawAvgDailyDemand = totalUnitsSold / lookbackDays`
   - `adjustedAvgDailyDemand = totalUnitsSold / Math.max(1, lookbackDays - stockoutDaysDetected)`
   - `stockoutCensored = stockoutDaysDetected > 0`
2. **Seasonal Demand & Supply:**
   - `forecastDailyDemand = adjustedAvgDailyDemand * seasonalMultiplier`
   - `forecast30dDemand = Math.ceil(forecastDailyDemand * horizonDays)`
   - `daysOfSupply = forecastDailyDemand <= 0 ? (currentStock > 0 ? 9999 : 0) : round(currentStock / forecastDailyDemand, 1)`
3. **Risk Classification:** `CRITICAL` (`stock <= 0 || daysOfSupply <= leadTimeDays`), `HIGH` (`daysOfSupply <= leadTimeDays * 1.5 || stock <= reorderLevel`), `MEDIUM` (`daysOfSupply <= leadTimeDays * 2.5`), else `LOW`.
4. **Slow Movers:** `daysOfSupply > 180 && currentStock > 0` (reports `tiedUpCapital = stockQty * unitCost`).
5. **Z-Score Spike Anomalies:** Population `mean` and `stdDev` across zero-filled daily sales in the lookback window; flags days where `zScore = (unitsSold - mean) / stdDev >= 2.5` (`HIGH` if `>= 4.0`, else `MEDIUM`).
6. **Optional LLM Narrative Adapter:** When `GEMINI_API_KEY` or `OPENAI_API_KEY` is configured and `useLlm !== false`, sends *only* structured numeric aggregates under a 5-second `AbortController` timeout; any error or timeout falls back silently to `llmProvider: 'deterministic'`.

### 5.3 MCP JSON-RPC 2.0 Gateway (`POST /mcp`)

Always returns HTTP `200` for valid JSON-RPC protocol envelopes (including JSON-RPC errors `-32600` Invalid Request, `-32601` Method Not Found, `-32602` Invalid Params, `-32003` Forbidden RBAC):

- **Methods:** `initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`
- **6 Read-Only Tools:** `search_wines`, `get_wine_profile`, `get_inventory_summary`, `get_supplier_inflow_report`, `get_daily_sales_report`, `run_ai_demand_forecast`
- **1 Governed Write Tool:** `create_draft_purchase_order`
  - Allowed roles: `ADMIN`, `BUYER`, `AI_AGENT` (`ANALYST` receives JSON-RPC `-32003`).
  - Always forces `status = 'DRAFT'` and `created_by = 'AI_AGENT:mcp'`.
  - Requires `idempotencyKey` (4–128 chars) so retries return `"deduplicated": true` with zero duplicate POs.
- **4 Resources:** `wine://reports/inventory-summary`, `wine://reports/supplier-inflow`, `wine://reports/daily-sales`, `wine://reports/ai-insights`.

---

## 6. Sample Inputs & Expected Outputs

### 6.1 CSV Import with Formula-Injection Sanitization (`POST /api/v1/items/import-csv`)
**Input (`application/json`):**
```json
{
  "csvContent": "sku,wine_name,vintage_year,region,category,unit_cost,selling_price,stock_qty,reorder_level,lead_time_days\nWINE-CSV-101,=cmd|' /C calc'!A0Reserve,2021,Napa Valley,Red,40.00,85.00,10,8,7\n-BAD-SKU,Malicious Row,2021,Bordeaux,Red,10,20,5,5,7"
}
```
**Expected Output (`200 OK`):**
```json
{
  "totalRows": 2,
  "imported": 1,
  "updated": 0,
  "rejected": 1,
  "sanitizedCount": 1,
  "errors": [
    { "row": 2, "sku": "-BAD-SKU", "error": "Invalid or unsafe SKU format" }
  ]
}
```

### 6.2 Partial Purchase Receipt & Moving Average WAC (`POST /api/v1/purchasing/receipts`)
**Input (Wine currently at `stockQty=2`, `unitCost=65.00`; receiving 10 bottles at `$70.00` on a 20-bottle PO):**
```json
{
  "purchaseOrderId": 7,
  "receivedDate": "2026-12-14",
  "items": [{ "sku": "WINE-RED-001", "receivedQty": 10, "unitCost": 70.00 }]
}
```
**Expected Output (`201 Created`):**
```json
{
  "grnNumber": "GRN-2026-1000",
  "poStatus": "PARTIALLY_RECEIVED",
  "totalReceivedCost": 700.00,
  "items": [
    {
      "sku": "WINE-RED-001",
      "receivedQty": 10,
      "unitCost": 70.0,
      "wacBefore": 65.0,
      "wacAfter": 69.1667,
      "newStockQty": 12
    }
  ]
}
```

### 6.3 POS Oversell Guard & Idempotent Refund (`POST /api/v1/sales/invoices`, `PATCH .../status`)
- **Oversell Attempt:** Ordering `qty: 500` when `stockQty = 2` returns `409 Conflict` with sanitized message `"Insufficient stock for SKU WINE-RED-001: available=2, requested=500"`.
- **1st Refund (`PATCH /api/v1/sales/invoices/120/status` `{ "paymentStatus": "REFUNDED" }`):** Returns `200 OK` with `"stockRestored": true, "idempotentReplay": false`.
- **2nd Refund (replay):** Returns `200 OK` with `"stockRestored": false, "idempotentReplay": true` (stock is never double-credited).

### 6.4 Seasonal AI Forecast (`POST /api/v1/analytics/forecast`)
**Input:**
```json
{
  "horizonDays": 30,
  "lookbackDays": 90,
  "seasonalMultipliers": { "Red": 1.5, "White": 1.0, "Sparkling": 2.0, "Rose": 0.8 },
  "useLlm": false
}
```
**Expected Signals (on deterministic 90-day seed):**
- `WINE-RED-001` (`Chateau Margaux Reserve`): `stockoutCensored: true`, `stockoutDaysDetected: 6`, `stockoutRisk: "CRITICAL"`, `forecast30dDemand` scaled by `1.5x`.
- `WINE-RED-002` (`Caymus Cabernet Sauvignon`): flagged in `anomalies[]` with `zScore >= 4.0` (`severity: "HIGH"`).
- `WINE-WHT-003` & `WINE-ROS-003`: flagged in `slowMovingWines[]` (`daysOfSupply > 180`).

### 6.5 MCP Governed Draft PO (`POST /mcp`)
**Input (`x-user-role: AI_AGENT`):**
```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "method": "tools/call",
  "params": {
    "name": "create_draft_purchase_order",
    "arguments": {
      "supplierId": 1,
      "idempotencyKey": "mcp-restock-20261214-01",
      "items": [{ "sku": "WINE-RED-001", "orderedQty": 60 }]
    }
  }
}
```
**Expected Output (`200 OK`):** JSON-RPC result with `structuredContent.status = "DRAFT"`, `createdBy = "AI_AGENT:mcp"`, and `deduplicated = false` (`true` on replay). If called with `x-user-role: ANALYST`, returns HTTP `200` with JSON-RPC error `{ "code": -32003, "message": "Forbidden..." }`.

---

## 7. Cloud & CI/CD Production Deployment Roadmap

### 7.1 Target Cloud Topology
- **Compute:** Containerized NestJS sidecar (`node:22-alpine` multi-stage `Dockerfile`, non-root user) deployed on **AWS ECS Fargate** or **Google Cloud Run** behind an Application Load Balancer with TLS 1.3 termination.
- **Database:** Managed **PostgreSQL 16** (AWS RDS Multi-AZ or Cloud SQL) with automated point-in-time recovery, PgBouncer connection pooling, and versioned SQL migrations (`Flyway` or `node-pg-migrate`).
- **ERPNext v15 Integration:** Dedicated **Frappe Cloud** or **Kubernetes (`frappe/erpnext:v15`)** cluster connected via private VPC peering; sidecar switches `ERP_MODE=erpnext` with token credentials stored in **AWS Secrets Manager / GCP Secret Manager**.
- **Secrets & Key Rotation:** Replace demo `API_KEY` with per-client hashed API keys or OIDC/JWT + RBAC claims; rotate `ERPNEXT_API_SECRET` and LLM keys automatically.

### 7.2 CI/CD Pipeline (GitHub Actions)
1. **PR Gate:** `npm ci` → `npm run build` (`tsc` strict check) → ESLint/Secret scan (`gitleaks`) → Ephemeral PostgreSQL 16 service container → `npm run test:e2e`.
2. **Container Build & Scan:** Build multi-stage Docker image → Trivy vulnerability scan → Push immutable SHA-tagged image to ECR/Artifact Registry.
3. **Staged Rollout:** Apply SQL migrations → Deploy to Staging → Run automated `/health` and MCP smoke suite → Canary/Blue-Green promote to Production with rollback on `5xx` or `/health` probe failure.
4. **Observability:** Ship single-line JSON stdout logs (`X-Request-ID`) to OpenTelemetry / Datadog / CloudWatch; alert on `409` oversell spikes, `503` DB health probes, and LLM fallback rates.
