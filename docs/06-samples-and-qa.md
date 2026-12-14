# 06 — Sample Inputs, Expected Outputs & Automated QA

This chapter pairs concrete API/MCP walkthroughs with the repository's fixture files and automated E2E test suite.

---

## Fixture Files

| File | Contents |
| --- | --- |
| [sample-data/wines-import.csv](../sample-data/wines-import.csv) | 5-SKU CSV catalog fixture (`WINE-RED-101`, `WINE-WHT-101`, `WINE-SPK-101`, `WINE-ROS-101`, `WINE-RED-102`). |
| [sample-data/sample-requests.json](../sample-data/sample-requests.json) | Ready-to-run HTTP payloads for Modules 1–4 and MCP JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`, `resources/read`). |
| [sample-data/sample-ai-report.json](../sample-data/sample-ai-report.json) | Full serialized `POST /api/analytics/insights` response matching the 90-day seeded dataset. |

---

## 1. Batch CSV Import (`POST /api/items/import-csv`)

**Sample Input** (excerpt from [sample-data/wines-import.csv](../sample-data/wines-import.csv)):

```csv
sku,wine_name,vintage_year,region,category,unit_cost,selling_price,reorder_level,initial_stock
WINE-RED-101,Chateau Lynch-Bages Pauillac,2019,Bordeaux France,Red,98.00,168.00,12,24
WINE-WHT-101,Kumeu River Estate Chardonnay,2022,Auckland New Zealand,White,26.50,48.00,15,30
```

**Expected Output:**
- Returns `201 Created` `{ "imported": 5, "updated": 0, "failed": 0, "errors": [] }`.
- Any field prefixed with `=`, `+`, `-`, `@` (e.g., `=HYPERLINK("bad") Test Pinot Noir`) has its formula prefix stripped prior to storage.
- For newly imported SKUs with `initial_stock > 0`, `stock_movements` receives an `INFLOW` entry (`reference_type = 'MANUAL'`, `reference_id = 'CSV-<sku>'`), and `trg_sync_wine_stock` sets `wines.current_stock`.

---

## 2. PO Creation & Partial GRN Receive with WAC Calculation

Assume `WINE-SPK-001` starts with `current_stock = 10` and `unit_cost = 42.00`.

1. **Create PO (`POST /api/purchasing/orders`):**
   ```json
   {
     "supplier_id": 1,
     "status": "APPROVED",
     "idempotency_key": "po-20261214-bordeaux-001",
     "items": [
       { "sku": "WINE-SPK-001", "quantity_ordered": 36, "unit_purchase_cost": 43.50 }
     ]
   }
   ```
   - Repeating the same `idempotency_key` returns the original PO with `"deduplicated": true`.

2. **Partial Receive (`POST /api/purchasing/orders/1/receive`):**
   ```json
   {
     "receiving_date": "2026-12-14",
     "items": [
       { "sku": "WINE-SPK-001", "quantity_received": 24, "unit_purchase_cost": 43.50 }
     ]
   }
   ```

3. **Expected WAC & State Transitions:**
   $$\text{WAC}_{\text{new}} = \operatorname{round}\left(\frac{(10 \times 42.00) + (24 \times 43.50)}{10 + 24},\ 2\right) = \operatorname{round}\left(\frac{1464.00}{34},\ 2\right) = 43.06$$
   - `wines.unit_cost` updates from `42.00` to `43.06`.
   - `goods_received_notes` creates `GRN-20261214-*` with `old_unit_cost: 42.00` and `new_wac_unit_cost: 43.06`.
   - `stock_movements` inserts `+24` (`INFLOW`, `reference_type = 'GRN'`), updating `current_stock` to `34`.
   - `purchase_orders.status` transitions to `PARTIALLY_RECEIVED` (`24 < 36`).

---

## 3. POS Sale, Receipt & Idempotent Refund Restoration

1. **POS Checkout (`POST /api/sales/orders`):**
   ```json
   {
     "customer_id": 1,
     "payment_status": "PAID",
     "payment_method": "CARD",
     "items": [{ "sku": "WINE-RED-001", "quantity": 2 }]
   }
   ```
   - Returns `201 Created` `{ order, receipt }` with `SO-*` and `RCPT-*` identifiers.
   - Posts `stock_movements` (`OUTFLOW`, `quantity_delta = -2`, `reference_type = 'SALE'`), decrementing `current_stock` via `trg_sync_wine_stock`.
   - If requested `quantity` exceeds `current_stock`, the transaction fails cleanly with `400 Bad Request`.

2. **Refund (`PATCH /api/sales/orders/:id/payment`):**
   ```json
   { "payment_status": "REFUNDED" }
   ```
   - Returns `200 OK` `{ order, restored_units: 2, idempotent: false }` and posts `stock_movements` (`RETURN`, `quantity_delta = +2`, `reference_type = 'REFUND'`).
   - Calling `PATCH` again with `"REFUNDED"` returns `{ order, restored_units: 0, idempotent: true }` without double-restoring stock.

---

## 4. AI Insights Report (`POST /api/analytics/insights`)

**Request:**
```json
{
  "horizonDays": 30,
  "seasonalMultipliers": { "Red": 1.15, "White": 1.00, "Sparkling": 1.35, "Rose": 0.90 }
}
```

**Expected Output** (full example in [sample-data/sample-ai-report.json](../sample-data/sample-ai-report.json)):
- `kpis`: `activeSkus: 16`, `criticalCount: 3`, `highRiskCount: 2`, `censoredDemandCount: 1`, `slowMoverCount: 3`, `slowMoverTiedUpCapital: 18680.00`, `anomalyCount: 2`.
- `restockingAlerts`: Flags `WINE-SPK-003` (`current_stock: 0`, `censoredDemandWarning: true`, `CRITICAL`) and `WINE-SPK-001` (`daysOfCover: 6`, `CRITICAL`).
- `slowMovers`: Flags `WINE-RED-005` (`53` bottles, `1` sold in 90d, `$15,370.00` tied-up capital).
- `anomalies`: Flags VIP/holiday spikes (`WINE-RED-002` `z=4.62`, `WINE-SPK-001` `z=3.84`).

---

## 5. MCP JSON-RPC 2.0 Calls (`POST /mcp`)

**Request (`tools/call` -> `create_draft_purchase_order`):**
```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "tools/call",
  "params": {
    "name": "create_draft_purchase_order",
    "arguments": {
      "supplier_id": 1,
      "idempotency_key": "mcp-draft-20261214-001",
      "notes": "AI-recommended Draft PO for stockout mitigation — awaiting Buyer approval",
      "items": [{ "sku": "WINE-SPK-003", "quantity_ordered": 24, "unit_purchase_cost": 175.00 }]
    }
  }
}
```

**Expected Output:** JSON-RPC 2.0 `result.content[0].text` containing a `PO-DRAFT-*` order with `"status": "DRAFT"` and `"created_by": "AI_AGENT:mcp"`.

---

## 6. Automated E2E Test Suite (`npm run test:e2e`)

Run against a running server (`npm run start:prod` or `npm run start:dev`):

```bash
npm run test:e2e
```

[test/e2e.test.mjs](../test/e2e.test.mjs) executes 7 integration test suites using Node's built-in `node:test` runner:

1. **Health & Correlation:** Verifies public `GET /health` returns `200`, `database: 'connected'`, and `x-request-id` header.
2. **Security & RBAC:** Verifies missing `x-api-key` returns `401 Unauthorized` and `CASHIER` attempting `DELETE /api/items/1` returns `403 Forbidden`.
3. **Module 1 (Items Master):** Tests filtered/sorted catalog listing, `/api/items/reports/summary`, and CSV import sanitizing `=HYPERLINK(...)` payloads.
4. **Module 2 (Purchasing):** Tests `idempotency_key` PO deduplication, partial GRN receiving (`PARTIALLY_RECEIVED`), stock sync, and `/api/purchasing/reports/inflow`.
5. **Module 3 (Sales):** Tests oversell rejection (`400`), valid POS sale deduction + `RCPT-*` receipt, refund stock restoration (`RETURN`), and `/api/sales/reports/daily-outflow`.
6. **Module 4 (AI Analytics):** Tests `POST /api/analytics/insights` returning restocking alerts, slow movers, z-score anomalies, and executive narrative.
7. **MCP Server:** Tests `initialize` (`wine-inventory-mcp`), `tools/list` (`>= 7` tools), and `create_draft_purchase_order` enforcing `status: 'DRAFT'` and `created_by: 'AI_AGENT:mcp'`.
