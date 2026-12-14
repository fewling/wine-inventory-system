# Test & Demo Guide

Step-by-step walkthrough to verify **ERPNext v15 Desk UI**, the **NestJS AI & MCP Sidecar**, **Swagger**, **MCP JSON-RPC 2.0**, and the **22 automated E2E tests**.

---

## 1. Start Both Services

```bash
docker compose up -d --build
curl -sf http://localhost:3000/health
```

*(If running on a custom local port via `.env`, replace `3000` with your `PORT` value.)*

---

## 2. ERPNext v15 Desk UI (`http://localhost:8085`)

1. Open **http://localhost:8085/app/wine-cellar** and sign in as `Administrator` / `admin`.
   - Scoped staff accounts are also pre-configured: `buyer@vintneros.local` and `cashier@vintneros.local` (password: `VintnerStaff2026!`).
2. **Trimmed Staff Workspace:** Confirm the sidebar shows only **Wine Cellar** (24 non-wine ERP modules hidden) with 4 live KPI Number Cards.
3. **Module 1 (Items Master):** Open **View Wines** (`Stock -> Item`) and inspect `WINE-RED-001` (*Chateau Margaux Reserve*). Check custom fields: `wine_vintage_year`, `wine_region`, `wine_category`, `wine_reorder_level`, and `wine_lead_time_days`.
4. **Module 2 (Suppliers & POs):** Open **Wine Suppliers** (`Buying -> Supplier`) to see the 4 importers under `Wine Importers` with `wine_default_lead_time_days`.
5. **Module 4 Embedded Live Inside ERPNext:** Scroll to the **VintnerOS AI Intelligence** panel on the **Wine Cellar** home page:
   - Change seasonal multipliers (`Sparkling = 1.8`, `Red = 1.2`) and click **Run AI Forecast**.
   - Click **+ Create Draft PO** on a critical recommendation. This calls `POST /mcp` (`create_draft_purchase_order`) and inserts a matching `DRAFT` Purchase Order inside ERPNext tagged `AI_AGENT:mcp`.

---

## 3. NestJS Web Dashboard (`http://localhost:3000/`)

All dashboard requests attach `x-api-key: wine-demo-key-2026`.

1. **1. Inventory & Items:** Sort/filter wines by category or region, inspect an item's stock movement ledger, and upload [`sample-data/wines-import.csv`](../../sample-data/wines-import.csv) via **Batch CSV Import**. Verify the **Inventory Master Summary** KPIs update.
2. **2. Purchasing (Inflow):** Create a Purchase Order for `WINE-RED-001` (qty `20`, cost `$70.00`), then receive a partial GRN (`10` of `20`). Confirm PO status moves to `PARTIALLY_RECEIVED`, stock increases by `10`, and **Weighted Average Cost (WAC)** recalculates. Review the **Supplier Inflow & Cost Analysis** report.
3. **3. Sales POS (Outflow):**
   - Attempt to sell `9999` units -> blocked with HTTP `400` (no negative stock).
   - Sell `2` units of `WINE-RED-002` -> stock deducts and a **Sales Receipt** appears.
   - Mark the invoice `REFUNDED` -> stock restores by `2` (`+RETURN`). Refunding a second time fails idempotently.
   - Review the **Daily Sales & Stock Outflow** report.
4. **4. AI Insights & MCP:** Adjust seasonal multipliers, run forecasts, inspect **stockout-censored flags**, **slow movers**, and **z-score anomalies**, and test the built-in MCP console.
5. **Live RBAC Check:** Switch the top-bar `x-user-role` dropdown to `CASHIER` (blocked on Purchasing and AI/MCP with `403`) and `ANALYST` (read-only across all modules).

---

## 4. Swagger / OpenAPI (`http://localhost:3000/api/docs`)

Open **http://localhost:3000/api/docs** to browse all REST routes, DTO schemas, and response models.

---

## 5. MCP JSON-RPC 2.0 (`POST http://localhost:3000/mcp`)

```bash
# 1. List all 7 MCP tools
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" -H "x-api-key: wine-demo-key-2026" -H "x-user-role: AI_AGENT" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | jq .

# 2. Run AI demand forecast via MCP
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" -H "x-api-key: wine-demo-key-2026" -H "x-user-role: AI_AGENT" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"run_ai_demand_forecast","arguments":{"horizonDays":30,"seasonalMultipliers":{"Sparkling":1.8,"Red":1.3}}}}' | jq .

# 3. Idempotent Draft PO (run twice with the same idempotencyKey -> creates 1 DRAFT PO)
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" -H "x-api-key: wine-demo-key-2026" -H "x-user-role: AI_AGENT" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_draft_purchase_order","arguments":{"supplierId":1,"idempotencyKey":"demo-mcp-po-001","items":[{"sku":"WINE-RED-001","orderedQty":30}]}}}' | jq .

# 4. RBAC governance check (ANALYST blocked with JSON-RPC -32003)
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" -H "x-api-key: wine-demo-key-2026" -H "x-user-role: ANALYST" \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"create_draft_purchase_order","arguments":{"supplierId":1,"idempotencyKey":"blocked-001","items":[{"sku":"WINE-RED-001","orderedQty":10}]}}}' | jq .
```

---

## 6. Automated E2E Test Suite (22 Tests)

```bash
npm install
npm run build
npm run test:e2e
```
