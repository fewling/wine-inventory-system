# NestJS AI & MCP Sidecar Contract

This document locks the exact environment variables, security/RBAC middleware, REST API endpoints, DTOs, response schemas, AI forecasting math, and MCP JSON-RPC 2.0 gateway specification for the Wine Inventory System sidecar.

---

## 1. Environment Variables

| Variable | Default | Required | Description |
|---|---|---|---|
| `NODE_ENV` | `development` | No | `development \| production \| test` |
| `PORT` | `3000` | No | HTTP listen port |
| `ERP_MODE` | `local` | No | `local` (PostgreSQL 16 adapter) or `erpnext` (Frappe REST + PG cache) |
| `POSTGRES_HOST` | `localhost` | Yes* | PostgreSQL host (`postgres` inside Docker Compose) |
| `POSTGRES_PORT` | `5432` | No | PostgreSQL port |
| `POSTGRES_DB` | `wine_inventory` | Yes* | Database name |
| `POSTGRES_USER` | `wine_admin` | Yes* | Database user |
| `POSTGRES_PASSWORD` | `wine_secret_2026` | Yes* | Database password |
| `DATABASE_URL` | `postgresql://wine_admin:wine_secret_2026@localhost:5432/wine_inventory` | Yes* | Alternative full connection string (used if `POSTGRES_HOST` not overridden) |
| `API_KEY` | `wine-demo-key-2026` | Yes | Documented demo API key required on `x-api-key` header |
| `CORS_ORIGINS` | `*` | No | Comma-separated allowed origins or `*` |
| `THROTTLE_TTL_MS` | `60000` | No | Rate-limit window in milliseconds |
| `THROTTLE_LIMIT` | `120` | No | Max requests per IP per window |
| `GEMINI_API_KEY` | *(empty)* | No | Optional Gemini API key; falls back to deterministic engine when unset/failing |
| `OPENAI_API_KEY` | *(empty)* | No | Optional OpenAI API key; falls back to deterministic engine when unset/failing |
| `ERPNEXT_URL` | `http://erpnext:8000` | No | Frappe base URL (used when `ERP_MODE=erpnext`) |
| `ERPNEXT_API_KEY` | *(empty)* | No | Frappe API key |
| `ERPNEXT_API_SECRET` | *(empty)* | No | Frappe API secret |

*\*Either `DATABASE_URL` or `POSTGRES_*` must be set; in Docker Compose both are provided.*

---

## 2. Always-On Security, Middleware & Error Handling

### 2.1 Global Middleware Pipeline
1. **Helmet**: `app.use(helmet({ contentSecurityPolicy: false }))` (allows single-file dashboard Tailwind/Chart.js CDN scripts and Swagger UI inline assets without CSP console errors while keeping X-Frame-Options, X-Content-Type-Options, HSTS, Referrer-Policy, etc. enabled).
2. **CORS**: `app.enableCors({ origin: ..., allowedHeaders: ['Content-Type', 'x-api-key', 'x-user-role', 'x-request-id'], methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'] })`.
3. **Payload Cap**: `express.json({ limit: '5mb' })` and `express.urlencoded({ extended: true, limit: '5mb' })`.
4. **Rate Limiting**: Global `@nestjs/throttler` (`ThrottlerGuard`) configured with `THROTTLE_TTL_MS` (default `60000`) and `THROTTLE_LIMIT` (default `120`).
5. **Request ID & Structured JSON Logging**:
   - Reads incoming `x-request-id` header or generates a UUID v4.
   - Attaches `X-Request-ID` to every HTTP response header.
   - Emits single-line JSON log per request: `{ "timestamp", "level", "requestId", "method", "path", "statusCode", "durationMs", "role" }`.
   - NEVER logs `x-api-key`, `DATABASE_URL` passwords, `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ERPNEXT_API_SECRET`.
6. **Global ValidationPipe**:
   ```ts
   new ValidationPipe({
     whitelist: true,
     forbidNonWhitelisted: true,
     transform: true,
     transformOptions: { enableImplicitConversion: true },
   })
   ```
7. **Global Exception Filter (`AllExceptionsFilter`)**:
   - Never leaks stack traces, SQL queries, or PostgreSQL table/constraint internals.
   - Maps PG errors (`23505` -> `409 Conflict`, `23503` -> `400 Bad Request`, `23514` -> `409 Conflict` / `400 Bad Request`).
   - Standard sanitized error payload:
     ```json
     {
       "statusCode": 400,
       "error": "Bad Request",
       "message": "Validation failed",
       "requestId": "550e8400-e29b-41d4-a716-446655440000",
       "timestamp": "2026-12-14T03:15:00.000Z"
     }
     ```

### 2.2 Public Routes vs Auth + RBAC Guard
- **Public (`@Public()`, bypasses API key & role checks)**:
  - `GET /` — Served via a `@Public()` NestJS controller (`res.sendFile(join(process.cwd(), 'public', 'index.html'))`, NOT `ServeStaticModule` which can conflict with global `APP_GUARD`).
  - `GET /health` — Health check (`200 OK`: `{ "status": "ok", "mode": "local", "database": "connected", "timestamp": "..." }`; `503` if DB unreachable)
  - `GET /api/docs`, `GET /api/docs-json`, `GET /api/docs/*` — Swagger UI
- **Protected (Global `ApiKeyRbacGuard` on all `/api/v1/*` and `POST /mcp`)**:
  - Header `x-api-key`: validated against `process.env.API_KEY` (default `wine-demo-key-2026`) via constant-time comparison (`crypto.timingSafeEqual`). Missing or mismatched -> `401 Unauthorized`.
  - Header `x-user-role`: case-insensitive match against `ADMIN | BUYER | CASHIER | ANALYST | AI_AGENT`. Missing or unrecognized -> `403 Forbidden`.
  - Endpoint `@Roles(...)` metadata check: if the authenticated role is not in the allowed roles list -> `403 Forbidden`.

### 2.3 Endpoint-to-Role RBAC Matrix

| Endpoint / Operation | `ADMIN` | `BUYER` | `CASHIER` | `ANALYST` | `AI_AGENT` |
|---|:---:|:---:|:---:|:---:|:---:|
| `GET /health`, `GET /`, `GET /api/docs` | Public | Public | Public | Public | Public |
| `GET /api/v1/items`, `GET /api/v1/items/:sku` | Allow | Allow | Allow | Allow | Allow |
| `POST /api/v1/items`, `PATCH /api/v1/items/:sku`, `POST /api/v1/items/import-csv` | Allow | Allow | 403 | 403 | 403 |
| `GET /api/v1/reports/inventory-summary` | Allow | Allow | Allow | Allow | Allow |
| `GET /api/v1/purchasing/suppliers`, `orders`, `receipts` | Allow | Allow | 403 | Allow | Allow |
| `POST /api/v1/purchasing/orders` | Allow | Allow | 403 | 403 | DRAFT only* |
| `POST /api/v1/purchasing/receipts` | Allow | Allow | 403 | 403 | 403 |
| `GET /api/v1/reports/supplier-inflow` | Allow | Allow | 403 | Allow | Allow |
| `GET /api/v1/sales/invoices`, `GET /api/v1/sales/invoices/:id` | Allow | 403 | Allow | Allow | Allow |
| `POST /api/v1/sales/invoices` | Allow | 403 | Allow | 403 | 403 |
| `PATCH /api/v1/sales/invoices/:id/status` | Allow | 403 | Allow | 403 | 403 |
| `GET /api/v1/reports/daily-sales` | Allow | 403 | Allow | Allow | Allow |
| `GET /api/v1/analytics/insights`, `GET /api/v1/reports/ai-insights` | Allow | Allow | 403 | Allow | Allow |
| `POST /api/v1/analytics/forecast` | Allow | Allow | 403 | Allow | Allow |
| `POST /api/v1/analytics/draft-po` | Allow | Allow | 403 | 403 | Allow |
| `POST /mcp` (read tools & resources) | Allow | Allow | 403 | Allow | Allow |
| `POST /mcp` (`create_draft_purchase_order`) | Allow | Allow | 403 | -32003 | Allow |

*\*If `AI_AGENT` calls `POST /api/v1/purchasing/orders` with `status` other than `'DRAFT'`, reject with `403 Forbidden`; otherwise force `status = 'DRAFT'` and `createdBy = 'AI_AGENT'`. `POST /mcp` `create_draft_purchase_order` always forces `status = 'DRAFT'` and `createdBy = 'AI_AGENT:mcp'`.*

---

## 3. REST API Contracts (`/api/v1/*`)

All REST endpoints return JSON. Decimal money values may be serialized as numbers (`Number`) in JSON responses.

### 3.1 Module 1 — Items Master & Inventory Summary

#### `GET /api/v1/items`
- **Query Params** (all optional):
  - `category`: `'Red' | 'White' | 'Sparkling' | 'Rose'`
  - `search`: substring match on `sku`, `wine_name`, or `region` (`ILIKE`)
  - `lowStockOnly`: `'true' | 'false'` (validate with `@IsOptional() @IsIn(['true', 'false'])` string check — do NOT use `@IsBoolean()` with `enableImplicitConversion: true`, which coerces `"false"` to `true`; filters `stock_qty <= reorder_level`)
  - `activeOnly`: `'true' | 'false'` (default `'true'`, same `@IsOptional() @IsIn(['true', 'false'])` string validation)
  - `sortBy`: `'sku' | 'wine_name' | 'vintage_year' | 'unit_cost' | 'selling_price' | 'stock_qty'` (default `'sku'`)
  - `sortOrder`: `'asc' | 'desc'` (default `'asc'`)
  - `limit`: integer `1..200` (default `50`)
  - `offset`: integer `>= 0` (default `0`)
- **Response (`200 OK`)**:
  ```json
  {
    "items": [
      {
        "id": 1,
        "sku": "WINE-RED-001",
        "wineName": "Chateau Margaux Reserve",
        "vintageYear": 2019,
        "region": "Bordeaux",
        "category": "Red",
        "unitCost": 65.0,
        "sellingPrice": 120.0,
        "stockQty": 2,
        "reorderLevel": 15,
        "leadTimeDays": 10,
        "isActive": true,
        "isLowStock": true,
        "createdAt": "...",
        "updatedAt": "..."
      }
    ],
    "total": 12,
    "limit": 50,
    "offset": 0
  }
  ```

#### `GET /api/v1/items/:sku`
- **Response (`200 OK`)**: Item object plus `recentLedger`: last 20 `stock_ledger_entries` for that SKU (`404` if SKU not found).

#### `POST /api/v1/items`
- **Request DTO (`CreateItemDto`)**:
  - `sku`: string (`^[A-Za-z0-9._][A-Za-z0-9._-]{1,63}$`, required — blocks leading `-`)
  - `wineName`: string (2..255, required)
  - `vintageYear`: integer (`1900..2100`, required)
  - `region`: string (1..128, required)
  - `category`: `'Red' | 'White' | 'Sparkling' | 'Rose'` (required)
  - `unitCost`: number (`>= 0`, required)
  - `sellingPrice`: number (`>= 0`, required)
  - `stockQty`: integer (`>= 0`, optional, default `0`)
  - `reorderLevel`: integer (`>= 0`, optional, default `10`)
  - `leadTimeDays`: integer (`>= 1`, optional, default `7`)
- **Response (`201 Created`)**: Created wine item (if `stockQty > 0`, also records an `OPENING` stock ledger entry).

#### `PATCH /api/v1/items/:sku`
- **Request DTO (`UpdateItemDto`)**: Partial of `wineName`, `vintageYear`, `region`, `category`, `sellingPrice`, `reorderLevel`, `leadTimeDays`, `isActive` (`stockQty` and `unitCost` are modified via Purchasing/Sales transactions, not direct edit).
- **Response (`200 OK`)**: Updated wine item.

#### `POST /api/v1/items/import-csv`
- **Request DTO (`ImportCsvDto`)**:
  Accepts EITHER:
  1. JSON body `{ "csvContent": "sku,wine_name,...\n..." }` (`application/json`), OR
  2. `multipart/form-data` file upload field `file` (`UseInterceptors(FileInterceptor('file'))`).
  `ImportCsvDto.csvContent` MUST be decorated with `@IsOptional() @IsString()` so `multipart/form-data` requests (whose body has no `csvContent` field) pass global `ValidationPipe({ forbidNonWhitelisted: true })`.
- **Response (`200 OK` / `201 Created` — return `200 OK` or `201`, specifically `201` on `POST` or `200` — lock `200 OK` via `@HttpCode(200)`)**:
  ```json
  {
    "totalRows": 6,
    "imported": 6,
    "updated": 0,
    "rejected": 0,
    "sanitizedCount": 0,
    "errors": []
  }
  ```
  - Formula-injection payloads starting with `=`, `+`, `-`, `@`, `\t`, `\r` are sanitized/blocked per `docs/02-contracts/erpnext-contract.md` §5.2 (`sanitizedCount` incremented or row rejected in `errors`).

#### `GET /api/v1/reports/inventory-summary`
- **Response (`200 OK`)**:
  ```json
  {
    "generatedAt": "2026-12-14T03:15:00.000Z",
    "totalActiveSkus": 12,
    "totalUnits": 340,
    "totalCostValuation": 15420.50,
    "totalRetailValuation": 29840.00,
    "lowStockSkusCount": 2,
    "byCategory": [
      {
        "category": "Red",
        "skuCount": 3,
        "totalUnits": 76,
        "costValuation": 4120.00,
        "retailValuation": 7980.00,
        "lowStockCount": 1
      }
    ]
  }
  ```

---

### 3.2 Module 2 — Purchasing Input / Inflow & Supplier Inflow Report

#### `GET /api/v1/purchasing/suppliers`
- **Response (`200 OK`)**: `{ "suppliers": [{ "id", "supplierCode", "supplierName", "contactEmail", "defaultLeadTimeDays" }] }`.

#### `GET /api/v1/purchasing/orders`
- **Query Params**: `status?`, `supplierId?`, `limit?` (default `50`), `offset?` (default `0`).
- **Response (`200 OK`)**: `{ "orders": [ ...PO with items[]... ], "total": number }`.

#### `POST /api/v1/purchasing/orders`
- **Request DTO (`CreatePurchaseOrderDto`)**:
  - `supplierId`: integer (`>= 1`, required)
  - `expectedDate`: ISO date string `YYYY-MM-DD` (optional)
  - `status`: `'DRAFT' | 'SUBMITTED'` (optional, default `'SUBMITTED'` for `ADMIN`/`BUYER`, forced `'DRAFT'` for `AI_AGENT`)
  - `idempotencyKey`: string (optional, max 128)
  - `notes`: string (optional)
  - `items`: non-empty array of `{ sku: string, orderedQty: integer (>= 1), unitCost?: number (>= 0) }` (if `unitCost` omitted, defaults to current `wines.unit_cost`)
- **Behavior**:
  - If `idempotencyKey` is provided and already exists in `purchase_orders`, return `200 OK` (or existing PO with `deduplicated: true`) without inserting a duplicate!
  - Otherwise create PO + items inside a transaction and return `201 Created`:
    ```json
    {
      "id": 7,
      "poNumber": "PO-2026-0007",
      "supplierId": 1,
      "supplierName": "Bordeaux Fine Imports",
      "status": "SUBMITTED",
      "orderDate": "2026-12-14",
      "expectedDate": "2026-12-24",
      "totalCost": 1300.00,
      "createdBy": "BUYER",
      "idempotencyKey": null,
      "deduplicated": false,
      "items": [
        { "sku": "WINE-RED-001", "orderedQty": 20, "receivedQty": 0, "unitCost": 65.0 }
      ]
    }
    ```

#### `GET /api/v1/purchasing/receipts`
- **Query Params**: `purchaseOrderId?`, `limit?`, `offset?`.
- **Response (`200 OK`)**: `{ "receipts": [ ...GRN with items[]... ], "total": number }`.

#### `POST /api/v1/purchasing/receipts`
- **Request DTO (`CreatePurchaseReceiptDto`)**:
  - `purchaseOrderId`: integer (`>= 1`, required)
  - `receivedDate`: ISO date string `YYYY-MM-DD` (optional, default today)
  - `notes`: string (optional)
  - `items`: non-empty array of `{ sku: string, receivedQty: integer (>= 1), unitCost?: number (>= 0) }` (if `unitCost` omitted, uses the PO line's `unitCost`)
- **Behavior**:
  - Atomically validates PO isn't `CANCELLED`/`COMPLETED` and `receivedQty <= (orderedQty - alreadyReceivedQty)` (supports partial & full receiving).
  - Updates `wines.stock_qty` and Moving Average / WAC `wines.unit_cost` (`wacBefore` -> `wacAfter`).
  - Inserts `purchase_receipts`, `purchase_receipt_items`, and `stock_ledger_entries`.
- **Response (`201 Created`)**: Generated Goods Received Note (GRN):
  ```json
  {
    "id": 7,
    "grnNumber": "GRN-2026-0007",
    "purchaseOrderId": 7,
    "poNumber": "PO-2026-0007",
    "poStatus": "PARTIALLY_RECEIVED",
    "supplierId": 1,
    "supplierName": "Bordeaux Fine Imports",
    "receivedDate": "2026-12-14",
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

#### `GET /api/v1/reports/supplier-inflow`
- **Query Params**: `months?` (integer `1..24`, default `6`).
- **Response (`200 OK`)**:
  ```json
  {
    "generatedAt": "...",
    "periodMonths": 6,
    "totalUnitsReceived": 450,
    "totalExpenditure": 24500.00,
    "monthlyVolume": [
      { "month": "2026-10", "receiptCount": 2, "totalUnitsReceived": 140, "totalExpenditure": 7800.00 }
    ],
    "topSuppliers": [
      { "supplierId": 1, "supplierCode": "SUP-001", "supplierName": "Bordeaux Fine Imports", "receiptCount": 3, "totalUnitsReceived": 180, "totalExpenditure": 11200.00 }
    ]
  }
  ```

---

### 3.3 Module 3 — Sales Input / Outflow & Daily Sales Report

#### `GET /api/v1/sales/invoices`
- **Query Params**: `paymentStatus?` (`PENDING|PAID|REFUNDED`), `customerId?`, `limit?`, `offset?`.
- **Response (`200 OK`)**: `{ "invoices": [...], "total": number }`.

#### `GET /api/v1/sales/invoices/:id`
- **Response (`200 OK`)**: Sales Receipt / Invoice object including `items[]` (`404` if not found).

#### `POST /api/v1/sales/invoices`
- **Request DTO (`CreateSalesInvoiceDto`)**:
  - `customerId`: string (1..64, required, e.g. `"CUST-WALKIN"`)
  - `paymentStatus`: `'PENDING' | 'PAID'` (optional, default `'PAID'`)
  - `soldAt`: ISO 8601 timestamp (optional, default `NOW()`)
  - `items`: non-empty array of `{ sku: string, qty: integer (>= 1), sellingPrice?: number (>= 0) }` (if `sellingPrice` omitted, uses `wines.selling_price`)
- **Behavior**:
  - Atomically locks rows, prevents overselling (`409 Conflict` if `stock_qty < qty`), deducts stock, posts `POS_INVOICE` to `stock_ledger_entries`, and returns `201 Created` Sales Receipt:
  ```json
  {
    "id": 120,
    "invoiceNumber": "INV-2026-0120",
    "customerId": "CUST-WALKIN",
    "paymentStatus": "PAID",
    "totalAmount": 240.00,
    "soldAt": "2026-12-14T03:15:00.000Z",
    "items": [
      {
        "sku": "WINE-RED-001",
        "wineName": "Chateau Margaux Reserve",
        "qty": 2,
        "sellingPrice": 120.00,
        "lineTotal": 240.00,
        "remainingStockQty": 0
      }
    ]
  }
  ```

#### `PATCH /api/v1/sales/invoices/:id/status`
- **Request DTO (`UpdateInvoiceStatusDto`)**:
  - `paymentStatus`: `'PENDING' | 'PAID' | 'REFUNDED'` (required)
- **Behavior**:
  - `PENDING` -> `PAID`: updates status, `stockRestored: false`, `idempotentReplay: false`.
  - `PENDING` | `PAID` -> `REFUNDED`: atomically restores `stock_qty`, posts `POS_REFUND` ledger entry, returns `200 OK` with `stockRestored: true`, `idempotentReplay: false`.
  - `REFUNDED` -> `REFUNDED`: idempotent no-op, returns `200 OK` with `stockRestored: false`, `idempotentReplay: true` (stock is NEVER restored twice).
  - Any other backwards transition (`REFUNDED -> PAID`, `REFUNDED -> PENDING`, `PAID -> PENDING`) -> `409 Conflict`.

#### `GET /api/v1/reports/daily-sales`
- **Query Params**: `days?` (integer `1..365`, default `30`).
- **Response (`200 OK`)**:
  ```json
  {
    "generatedAt": "...",
    "periodDays": 30,
    "totalUnitsSold": 210,
    "totalRevenue": 18450.00,
    "totalCogs": 9820.00,
    "grossMargin": 8630.00,
    "dailyTrend": [
      { "saleDate": "2026-12-13", "unitsSold": 22, "revenue": 2040.00 }
    ],
    "topSellingWines": [
      { "sku": "WINE-RED-002", "wineName": "Caymus Cabernet Sauvignon", "category": "Red", "unitsSold": 32, "revenue": 3040.00 }
    ],
    "revenueByCategory": [
      { "category": "Red", "unitsSold": 95, "revenue": 9200.00, "revenueSharePct": 49.86 }
    ]
  }
  ```

---

### 3.4 Module 4 — AI Intelligence, Demand Forecasting & Reorder Draft PO

#### `GET /api/v1/analytics/insights` and `GET /api/v1/reports/ai-insights`
- Both return the exact same AI Intelligent Insights Report using default parameters (`horizonDays = 30`, `lookbackDays = 90`, `seasonalMultipliers = { Red: 1.0, White: 1.0, Sparkling: 1.0, Rose: 1.0 }`).
- Optional query params on `GET`: `horizonDays?`, `lookbackDays?`, `redMultiplier?`, `whiteMultiplier?`, `sparklingMultiplier?`, `roseMultiplier?`.

#### `POST /api/v1/analytics/forecast`
- **Request DTO (`ForecastRequestDto`)**:
  - `horizonDays`: integer (`1..90`, optional, default `30`)
  - `lookbackDays`: integer (`7..365`, optional, default `90`)
  - `seasonalMultipliers`: optional object `{ Red?: number (0.1..5.0), White?: number (0.1..5.0), Sparkling?: number (0.1..5.0), Rose?: number (0.1..5.0) }` (defaults to `1.0` for any omitted category)
  - `useLlm`: boolean (optional, default `true`)
- **HTTP Code**: `200 OK` (`@HttpCode(200)`).
- **Deterministic Analytics Math & Edge-Case Rules** (shared by `GET .../insights`, `GET .../reports/ai-insights`, and `POST .../forecast`):
  1. **Stockout-Censored Demand (`stockoutDaysDetected`, `adjustedAvgDailyDemand`)**:
     - Over `[CURRENT_DATE - lookbackDays .. CURRENT_DATE - 1]`, reconstruct daily closing stock per SKU from `stock_ledger_entries` (carry forward last `qty_after`; if no entry exists prior to the window start, derive starting balance from current `wines.stock_qty` minus net `qty_delta` inside `[windowStart .. now]`, then replay daily `qty_delta` forward). Count days where closing stock `<= 0` as `stockoutDaysDetected`.
     - `stockoutCensored = stockoutDaysDetected > 0`.
     - `effectiveDays = Math.max(1, lookbackDays - stockoutDaysDetected)`.
     - `rawAvgDailyDemand = totalUnitsSold / lookbackDays`.
     - `adjustedAvgDailyDemand = totalUnitsSold / effectiveDays`.
  2. **Seasonal Forecast & Zero-Demand Cap**:
     - `seasonalMultiplier = seasonalMultipliers[category] ?? 1.0`.
     - `forecastDailyDemand = adjustedAvgDailyDemand * seasonalMultiplier`.
     - `forecast30dDemand = Math.ceil(forecastDailyDemand * horizonDays)`.
     - `daysOfSupply`: if `forecastDailyDemand <= 0`, cap at `currentStock > 0 ? 9999 : 0` (never emit `Infinity` or `NaN` in JSON); else `Number((currentStock / forecastDailyDemand).toFixed(1))`.
  3. **`stockoutRisk` Thresholds**:
     - `'CRITICAL'`: `currentStock <= 0` OR `daysOfSupply <= leadTimeDays`
     - `'HIGH'`: `daysOfSupply <= leadTimeDays * 1.5` OR `currentStock <= reorderLevel`
     - `'MEDIUM'`: `daysOfSupply <= leadTimeDays * 2.5`
     - `'LOW'`: otherwise
     - `restockingAlerts`: all active SKUs with `stockoutRisk` in `['CRITICAL', 'HIGH']`, sorted by `daysOfSupply` ascending.
  4. **Slow-Moving Wine Identification (`isSlowMoving`)**:
     - `isSlowMoving = daysOfSupply > 180 && currentStock > 0`.
  5. **Z-Score Sales Anomaly Detection (`anomalies`)**:
     - Build zero-filled daily `unitsSold` array over `[CURRENT_DATE - lookbackDays .. CURRENT_DATE - 1]` from non-refunded `sales_invoices`.
     - Compute `baselineMean` and population `stdDev` (`sqrt(sum((x - mean)^2) / N)`) over the window.
     - Flag the peak day (or any day) per SKU where `stdDev > 0` and `zScore = (unitsSold - baselineMean) / stdDev >= 2.5` (`severity = zScore >= 4.0 ? 'HIGH' : 'MEDIUM'`).
  6. **Reorder Recommendations (`reorderRecommendations`)**:
     - Include active SKUs with `stockoutRisk` in `['CRITICAL', 'HIGH']` OR `currentStock <= reorderLevel`.
     - `recommendedQty = Math.max(1, Math.ceil(forecastDailyDemand * (horizonDays + leadTimeDays) - currentStock))`.
     - Resolve `preferredSupplierId` from the latest `purchase_orders` / `purchase_receipts` line for that SKU, falling back to the lowest active supplier ID (`1` / `SUP-001`) if never ordered.
  7. **Optional LLM Narrative Adapter (`GEMINI_API_KEY` / `OPENAI_API_KEY`)**:
     - Receives ONLY structured numeric aggregates (category totals, risk counts, top alerts, anomaly counts — zero PII, zero raw SQL).
     - Enforces an `AbortController` 5-second timeout.
     - Populates ONLY `executiveNarrative` and `llmProvider` (`'gemini' | 'openai' | 'deterministic'`); falls back silently to `'deterministic'` when keys are unset, request errors, or timeout triggers.
- **Exact Response Shape** (shared by `GET .../insights`, `GET .../reports/ai-insights`, and `POST .../forecast`):
  ```json
  {
    "generatedAt": "2026-12-14T03:15:00.000Z",
    "horizonDays": 30,
    "lookbackDays": 90,
    "seasonalMultipliers": { "Red": 1.0, "White": 1.0, "Sparkling": 1.0, "Rose": 1.0 },
    "llmProvider": "deterministic",
    "executiveNarrative": "Deterministic analysis across 12 active SKUs...",
    "summary": {
      "totalSkus": 12,
      "criticalOrHighRiskCount": 2,
      "stockoutCensoredCount": 1,
      "slowMovingCount": 2,
      "anomalyCount": 1,
      "recommendedPoCount": 2
    },
    "forecasts": [
      {
        "sku": "WINE-RED-001",
        "wineName": "Chateau Margaux Reserve",
        "category": "Red",
        "currentStock": 2,
        "reorderLevel": 15,
        "leadTimeDays": 10,
        "totalUnitsSold90d": 168,
        "stockoutDaysDetected": 6,
        "stockoutCensored": true,
        "rawAvgDailyDemand": 1.8667,
        "adjustedAvgDailyDemand": 2.0,
        "seasonalMultiplier": 1.0,
        "forecastDailyDemand": 2.0,
        "forecast30dDemand": 60,
        "daysOfSupply": 1.0,
        "stockoutRisk": "CRITICAL",
        "isSlowMoving": false
      }
    ],
    "restockingAlerts": [
      {
        "sku": "WINE-RED-001",
        "wineName": "Chateau Margaux Reserve",
        "category": "Red",
        "currentStock": 2,
        "daysOfSupply": 1.0,
        "leadTimeDays": 10,
        "stockoutRisk": "CRITICAL",
        "stockoutCensored": true
      }
    ],
    "slowMovingWines": [
      {
        "sku": "WINE-WHT-003",
        "wineName": "Alsace Gewurztraminer Grand Cru",
        "category": "White",
        "stockQty": 85,
        "totalUnitsSold90d": 2,
        "daysOfSupply": 3825.0,
        "tiedUpCapital": 2550.00
      }
    ],
    "anomalies": [
      {
        "sku": "WINE-RED-002",
        "wineName": "Caymus Cabernet Sauvignon",
        "category": "Red",
        "date": "2026-12-13",
        "unitsSold": 18,
        "baselineMean": 0.65,
        "stdDev": 1.95,
        "zScore": 8.9,
        "severity": "HIGH"
      }
    ],
    "reorderRecommendations": [
      {
        "sku": "WINE-RED-001",
        "wineName": "Chateau Margaux Reserve",
        "category": "Red",
        "recommendedQty": 78,
        "preferredSupplierId": 1,
        "preferredSupplierName": "Bordeaux Fine Imports",
        "estimatedUnitCost": 65.0,
        "estimatedTotalCost": 5070.00,
        "urgency": "CRITICAL",
        "reason": "Days of supply (1.0d) <= lead time (10d); stockout-censored demand detected"
      }
    ]
  }
  ```

#### `POST /api/v1/analytics/draft-po`
- **Request DTO (`CreateDraftPoFromRecommendationDto`)**:
  - `supplierId`: integer (`>= 1`, required)
  - `idempotencyKey`: string (optional, max 128)
  - `notes`: string (optional)
  - `items`: non-empty array of `{ sku: string, orderedQty: integer (>= 1), unitCost?: number (>= 0) }`
- **Behavior**: Creates a Purchase Order strictly with `status = 'DRAFT'` and `createdBy = roleHeader` (e.g., `'ADMIN'`, `'BUYER'`, `'AI_AGENT'`), deduplicated by `idempotencyKey` if supplied.
- **Response (`201 Created` or `200 OK` on idempotent replay)**: Draft PO object.

---

## 4. `POST /mcp` JSON-RPC 2.0 Contract

- **Endpoint**: `POST /mcp` (`@HttpCode(200)`)
- **Controller Validation Rule**: `POST /mcp` controller MUST accept raw `@Body() body: Record<string, any>` (using `@UsePipes()` override or untyped body bypassing `forbidNonWhitelisted` DTO stripping) and validate the JSON-RPC 2.0 envelope inside `McpService`, so malformed JSON-RPC envelopes return HTTP `200` with JSON-RPC error `-32600` (and `ANALYST` calling `create_draft_purchase_order` returns HTTP `200` with JSON-RPC error `-32003`), NOT HTTP `400`.
- **Auth**: Protected by global `ApiKeyRbacGuard` (`x-api-key` + `x-user-role` in `ADMIN | BUYER | ANALYST | AI_AGENT`).
- **Protocol**: JSON-RPC 2.0:
  - Request: `{ "jsonrpc": "2.0", "id": string | number, "method": string, "params"?: object }`
  - Success Response: `{ "jsonrpc": "2.0", "id": ..., "result": ... }`
  - Error Response: `{ "jsonrpc": "2.0", "id": ..., "error": { "code": number, "message": string, "data"?: any } }`
    - `-32600` Invalid Request, `-32601` Method Not Found, `-32602` Invalid Params, `-32003` Forbidden (RBAC), `-32603` Internal Error.

### 4.1 Supported JSON-RPC Methods
1. `initialize`
   - Result:
     ```json
     {
       "protocolVersion": "2024-11-05",
       "capabilities": { "tools": { "listChanged": false }, "resources": { "subscribe": false, "listChanged": false } },
       "serverInfo": { "name": "wine-inventory-mcp", "version": "1.0.0" }
     }
     ```
2. `tools/list`
   - Result: `{ "tools": [ ...7 tools with name, description, inputSchema... ] }`
3. `tools/call`
   - Params: `{ "name": string, "arguments"?: object }`
   - Result:
     ```json
     {
       "content": [{ "type": "text", "text": "<JSON string>" }],
       "structuredContent": { ... },
       "isError": false
     }
     ```
4. `resources/list`
   - Result: `{ "resources": [ ...4 resources... ] }`
5. `resources/read`
   - Params: `{ "uri": string }`
   - Result: `{ "contents": [{ "uri": "...", "mimeType": "application/json", "text": "<JSON string>" }] }`

### 4.2 Exact MCP Tools (6 Read-Only + 1 Governed Write)

| Tool Name | Mode | Input Schema (`arguments`) | Underlying Service Call |
|---|---|---|---|
| `search_wines` | Read-only | `{ query?: string, category?: 'Red'\|'White'\|'Sparkling'\|'Rose', lowStockOnly?: boolean, limit?: number }` | `ItemsService.findAll(...)` |
| `get_wine_profile` | Read-only | `{ sku: string }` (required) | `ItemsService.findOne(sku)` |
| `get_inventory_summary` | Read-only | `{}` | `ItemsService.getInventorySummary()` |
| `get_supplier_inflow_report` | Read-only | `{ months?: number }` | `PurchasingService.getSupplierInflowReport(months)` |
| `get_daily_sales_report` | Read-only | `{ days?: number }` | `SalesService.getDailySalesReport(days)` |
| `run_ai_demand_forecast` | Read-only | `{ horizonDays?: number, lookbackDays?: number, seasonalMultipliers?: { Red?: number, White?: number, Sparkling?: number, Rose?: number } }` | `AnalyticsService.generateInsights(...)` |
| `create_draft_purchase_order` | Governed Write | `{ supplierId: number, idempotencyKey: string, items: [{ sku: string, orderedQty: number, unitCost?: number }], notes?: string }` (all top-level except `notes` required) | `PurchasingService.createDraftOrderFromMcp(...)` |

#### Governance Rules for `create_draft_purchase_order`:
1. Allowed roles: `ADMIN`, `BUYER`, `AI_AGENT`. (`ANALYST` receives JSON-RPC error `-32003` Forbidden).
2. `status` is ALWAYS forced to `'DRAFT'` (even if caller attempts to pass `status: 'SUBMITTED'`).
3. `created_by` is ALWAYS forced to `'AI_AGENT:mcp'`.
4. `idempotencyKey` is REQUIRED (non-empty string, 4..128 chars). Replaying the same `idempotencyKey` returns the existing PO with `"deduplicated": true` and creates zero duplicate database rows.

### 4.3 Exact MCP Resources (`wine://reports/*`)
1. `wine://reports/inventory-summary` -> `ItemsService.getInventorySummary()`
2. `wine://reports/supplier-inflow` -> `PurchasingService.getSupplierInflowReport(6)`
3. `wine://reports/daily-sales` -> `SalesService.getDailySalesReport(30)`
4. `wine://reports/ai-insights` -> `AnalyticsService.generateInsights()`
