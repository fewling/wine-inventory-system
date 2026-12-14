# 03 — REST API & MCP JSON-RPC 2.0 Specification

All `/api/*` and `/mcp` endpoints enforce `ApiKeyRbacGuard` (`x-api-key: gourmet-demo-key-2026` by default) and `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`). `ADMIN` inherits access to all role-restricted routes.

- **Interactive Swagger / OpenAPI UI:** `GET http://localhost:3000/api/docs`
- **Web Dashboard:** `GET http://localhost:3000/`

---

## 1. Health & System

| Method | Path | Permitted Roles | Request / Query | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/health` | `@Public()` (no auth) | — | `{ status: 'ok' \| 'degraded', database: 'connected' \| 'disconnected', timestamp }` |

---

## 2. Module 1 — Items Master (`/api/items`)

| Method | Path | Permitted Roles | Request Body / Query | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/items` | Any authenticated | Query: `search`, `category` (`Red\|White\|Sparkling\|Rose`), `region`, `lowStock` (`true`), `activeOnly` (default `true`), `sortBy`, `sortOrder` (`ASC\|DESC`) | Array of wine SKU records joined with preferred supplier info |
| `GET` | `/api/items/reports/summary` | Any authenticated | — | `{ byCategory, totals: { totalActiveSkus, totalBottles, totalCostValuation, totalRetailValuation, lowStockCount }, lowStockItems }` (backed by `v_inventory_master_summary`) |
| `GET` | `/api/items/:id` | Any authenticated | Path: `id` (integer) | Wine record + `preferred_supplier` + last 20 `stock_movements` |
| `POST` | `/api/items` | `ADMIN`, `BUYER` | `CreateWineDto` (`sku`, `wine_name`, `vintage_year`, `region`, `category`, `unit_cost`, `selling_price`, optional `reorder_level`, `initial_stock`, `preferred_supplier_id`, `lead_time_days`) | `201 Created` wine record (`initial_stock > 0` creates an `INFLOW` movement with `reference_type='MANUAL'`) |
| `PATCH` | `/api/items/:id` | `ADMIN`, `BUYER` | `UpdateWineDto` (excludes `current_stock`; unknown fields rejected with `400`) | `200 OK` updated wine record |
| `DELETE` | `/api/items/:id` | `ADMIN` | Path: `id` (integer) | `200 OK` `{ message, wine }` with `is_active = false` (soft delete) |
| `POST` | `/api/items/import-csv` | `ADMIN`, `BUYER` | `ImportCsvDto` (`{ csv: string }`, up to 5 MB payload) | `201 Created` `{ imported, updated, failed, errors }` with formula-injection sanitization |

---

## 3. Module 2 — Purchasing & Stock Inflow (`/api/purchasing`)

| Method | Path | Permitted Roles | Request Body / Query | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/purchasing/suppliers` | Any authenticated | — | Array of suppliers with `linked_wines_count` and `purchase_order_count` |
| `POST` | `/api/purchasing/suppliers` | `ADMIN`, `BUYER` | `CreateSupplierDto` (`supplier_code`, `name`, `contact_email?`, `country`, `default_lead_time_days?`) | `201 Created` supplier record |
| `GET` | `/api/purchasing/orders` | Any authenticated | Query: `status`, `supplier_id` | PO list with supplier metadata and aggregated `items[]` |
| `GET` | `/api/purchasing/orders/:id` | Any authenticated | Path: `id` (integer) | PO details with `items[]` and associated `grns[]` |
| `POST` | `/api/purchasing/orders` | `ADMIN`, `BUYER`, `AI_AGENT` | `CreatePurchaseOrderDto` (`supplier_id`, `status?: 'DRAFT'\|'APPROVED'`, `expected_date?`, `notes?`, `idempotency_key?`, `items[]` with `wine_id` or `sku`) | `201 Created` PO (`deduplicated: true` on matching `idempotency_key`) |
| `POST` | `/api/purchasing/orders/:id/receive` | `ADMIN`, `BUYER` | `ReceivePurchaseOrderDto` (`receiving_date?`, `items[]?` — omit to receive all remaining quantities) | `201 Created` `{ grn, purchaseOrder }` (updates WAC `unit_cost` + posts `INFLOW` movement) |
| `GET` | `/api/purchasing/grns` | Any authenticated | Query: `limit` (1–200, default 50) | Recent Goods Received Notes joined with supplier and PO number |
| `GET` | `/api/purchasing/reports/inflow` | Any authenticated | — | `{ monthly, topSuppliers, totals }` backed by `v_supplier_inflow_monthly` |

---

## 4. Module 3 — POS Sales & Refunds (`/api/sales`)

| Method | Path | Permitted Roles | Request Body / Query | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/sales/customers` | Any authenticated | — | List of customers (`Retail`, `VIP`, `Restaurant`, `Wholesale`) |
| `POST` | `/api/sales/customers` | `ADMIN`, `CASHIER` | `CreateCustomerDto` (`customer_code?`, `name`, `email?`, `segment?`) | `201 Created` customer record |
| `GET` | `/api/sales/orders` | Any authenticated | Query: `limit` (1–200, default 50) | Recent sales orders with customer info and `items[]` |
| `GET` | `/api/sales/orders/:id/receipt` | Any authenticated | Path: `id` (integer) | Structured POS receipt (`RCPT-*`, customer, line items, subtotal, total, payment status) |
| `POST` | `/api/sales/orders` | `ADMIN`, `CASHIER` | `CreateSalesOrderDto` (`customer_id`, `payment_status?: 'PENDING'\|'PAID'`, `payment_method?`, `transaction_timestamp?`, `items[]` with `wine_id` or `sku`) | `201 Created` `{ order, receipt }` (atomically deducts stock via `OUTFLOW`) |
| `PATCH` | `/api/sales/orders/:id/payment` | `ADMIN`, `CASHIER` | `UpdatePaymentStatusDto` (`{ payment_status: 'PENDING' \| 'PAID' \| 'REFUNDED' }`) | `200 OK` `{ order, restored_units, idempotent }`; transitioning to `REFUNDED` posts `RETURN` movements |
| `GET` | `/api/sales/reports/daily-outflow` | Any authenticated | Query: `days` (1–365, default 30) | `{ days, dailyByCategory, categoryContribution, topSellingWines, totals }` |

---

## 5. Module 4 — AI Analytics (`/api/analytics`)

| Method | Path | Permitted Roles | Request Body / Query | Response |
| --- | --- | --- | --- | --- |
| `POST` | `/api/analytics/insights` | `ADMIN`, `BUYER`, `ANALYST`, `AI_AGENT` | `RunInsightsDto` (`horizonDays?: 1..365`, `seasonalMultipliers?: { Red, White, Sparkling, Rose }`) | `201 Created` `{ run_id, generated_at, provider, summaryNarrative, horizonDays, seasonalMultipliers, kpis, restockingAlerts, slowMovers, anomalies, reorderRecommendations, wineForecasts }` |
| `GET` | `/api/analytics/restock-alerts` | Any authenticated | — | Runs insights with default parameters (`horizonDays = 30`, default multipliers) |
| `POST` | `/api/analytics/recommendations/create-po` | `ADMIN`, `BUYER`, `AI_AGENT` | `CreateDraftPoFromRecommendationDto` (`supplier_id`, `idempotency_key?`, `notes?`, `items[]`) | `201 Created` `{ purchase_order, items, deduplicated }` strictly forced to `status: 'DRAFT'` |

---

## 6. MCP JSON-RPC 2.0 Interface (`POST /mcp`)

- **Permitted Roles:** `ADMIN`, `ANALYST`, `BUYER`, `AI_AGENT` (`@HttpCode(200)`)
- **Protocol Version:** `2024-11-05`
- **Server Info:** `{ "name": "wine-inventory-mcp", "version": "1.0.0" }`
- **Capabilities:** `tools: { listChanged: false }`, `resources: { subscribe: false, listChanged: false }`
- **Supported JSON-RPC Methods:** `initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `resources/list`, `resources/read`

### MCP Tools (`7`)

| Tool Name | Arguments Schema | Behavior & Governance |
| --- | --- | --- |
| `search_wines` | `{ search?, category?, lowStock? }` | Searches active wines (`is_active = TRUE`) by SKU/name/region, category, or low-stock condition (`current_stock <= reorder_level`). |
| `get_wine_profile` | `{ id? \| sku? }` | Returns full wine record, preferred supplier details, and last 20 `stock_movements`. |
| `get_inventory_summary` | `{}` | Returns overall inventory KPIs (total SKUs, bottles, cost/retail value, low-stock and out-of-stock counts) and `byCategory` breakdown. |
| `get_supplier_inflow_report` | `{}` | Returns supplier PO/GRN counts, units received, total received cost, and 20 most recent GRNs. |
| `get_daily_sales_report` | `{ days?: 1..365 }` | Delegates to `SalesService.getDailyOutflowReport` (default 30 days). |
| `run_ai_demand_forecast` | `{ horizonDays?, seasonalMultipliers? }` | Delegates to `AnalyticsService.runInsights` and persists an `ai_insight_runs` snapshot. |
| `create_draft_purchase_order` | `{ supplier_id, idempotency_key?, notes?, items[] }` | Delegates to `AnalyticsService.createDraftPoFromRecommendation` with hardcoded actor `'AI_AGENT:mcp'` and forced `status = 'DRAFT'`. |

### MCP Resources (`2`)

| Resource URI | MIME Type | Contents |
| --- | --- | --- |
| `wine://reports/inventory-summary` | `application/json` | Live inventory KPIs and category breakdown (`toolGetInventorySummary`). |
| `wine://reports/ai-insights` | `application/json` | Latest AI demand forecast, restocking alerts, slow movers, and anomalies (`AnalyticsService.runInsights({})`). |

### JSON-RPC 2.0 Error Codes

| Code | Meaning | Trigger Condition |
| --- | --- | --- |
| `-32600` | Invalid Request | Missing `jsonrpc: "2.0"` or non-string `method`. |
| `-32601` | Method Not Found | Unsupported `method` (anything outside the 6 supported MCP methods). |
| `-32602` | Invalid Params | Missing `params.name` (`tools/call`), missing `params.uri` (`resources/read`), or downstream `4xx` validation/not-found errors. |
| `-32603` | Internal Error | Unexpected `5xx` server or database failures during tool/resource execution. |

### MCP Client Configuration

Configure Claude Desktop, GitHub Copilot, or any HTTP MCP client:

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
