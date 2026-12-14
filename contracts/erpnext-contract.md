# ERPNext & PostgreSQL 16 Data Contract

This document is the single source of truth for the Wine Inventory System's ERPNext DocType mapping, Custom Field fixtures, Frappe REST API integration, PostgreSQL 16 schema/views/seed, and CSV import specification.

---

## 1. ERPNext Integration & Frappe REST Mapping

When `ERP_MODE=erpnext`, `ErpNextClientService` communicates with an ERPNext v15 instance via the Frappe REST API (`ERPNEXT_URL`, default `http://erpnext:8000`). When `ERP_MODE=local` (default for 1-command local demo), `ErpNextClientService` operates against PostgreSQL 16 directly with identical domain semantics.

### 1.1 Authentication & Headers
- **Header**: `Authorization: token <ERPNEXT_API_KEY>:<ERPNEXT_API_SECRET>`
- **Content-Type**: `application/json`
- **Accept**: `application/json`
- **Default Warehouse**: `Main Cellar - WI`
- **Default Company**: `Wine Inventory Demo`

### 1.2 Frappe REST API Endpoints
**URL Encoding Rule**: DocType names containing spaces (`Purchase Order`, `Purchase Receipt`, `POS Invoice`, `Stock Ledger Entry`, `Custom Field`) MUST be URL-encoded via `encodeURIComponent(doctype)` when constructing requests: `/api/resource/${encodeURIComponent(doctype)}` and `/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`.

| Domain Entity | ERPNext DocType | Collection Path | Document Path |
|---|---|---|---|
| Wine Item | `Item` | `GET/POST /api/resource/Item` | `GET/PUT /api/resource/Item/{item_code}` |
| Supplier | `Supplier` | `GET/POST /api/resource/Supplier` | `GET /api/resource/Supplier/{name}` |
| Purchase Order | `Purchase Order` | `GET/POST /api/resource/Purchase Order` | `GET/PUT /api/resource/Purchase Order/{name}` |
| Purchase Receipt (GRN) | `Purchase Receipt` | `GET/POST /api/resource/Purchase Receipt` | `GET /api/resource/Purchase Receipt/{name}` |
| POS / Sales Invoice | `POS Invoice` | `GET/POST /api/resource/POS Invoice` | `GET/PUT /api/resource/POS Invoice/{name}` |
| Stock Ledger | `Stock Ledger Entry` | `GET /api/resource/Stock Ledger Entry` | Read-only (auto-posted by Frappe) |
| Custom Field Fixture | `Custom Field` | `GET/POST /api/resource/Custom Field` | `GET/PUT /api/resource/Custom Field/{name}` |

### 1.3 DocType Field Mapping & Custom Fields (`erpnext/custom_fields.json`)

`erpnext/custom_fields.json` MUST be a valid JSON array of Frappe `Custom Field` fixture objects importable via `bench import-doc` or `POST /api/resource/Custom Field`.

#### `Item` -> `wines`
| Local Column | ERPNext Field | Type | Constraints / Options |
|---|---|---|---|
| `sku` | `item_code` | Data | Unique, primary business key (e.g., `WINE-RED-001`) |
| `wine_name` | `item_name` | Data | Required |
| `vintage_year` | `wine_vintage_year` *(Custom)* | Int | `1900..2100`, `insert_after: "item_name"` |
| `region` | `wine_region` *(Custom)* | Data | Required, `insert_after: "wine_vintage_year"` |
| `category` | `wine_category` *(Custom)* | Select | Options: `"Red\nWhite\nSparkling\nRose"`, `insert_after: "wine_region"` |
| `unit_cost` | `valuation_rate` | Currency | Moving Average / WAC cost (`>= 0`) |
| `selling_price` | `standard_rate` | Currency | Retail price (`>= 0`) |
| `reorder_level` | `wine_reorder_level` *(Custom)* | Int | Default `10`, `insert_after: "wine_category"` |
| `lead_time_days` | `wine_lead_time_days` *(Custom)* | Int | Default `7`, `insert_after: "wine_reorder_level"` |
| `is_active` | `disabled` | Check | Inverted (`disabled: 0` <=> `is_active: true`) |
| *(constant)* | `item_group` | Link | `"Wines"` |
| *(constant)* | `stock_uom` | Link | `"Bottle"` |
| *(constant)* | `is_stock_item` | Check | `1` |

#### `Supplier` -> `suppliers`
| Local Column | ERPNext Field | Type | Notes |
|---|---|---|---|
| `supplier_code` | `name` | Data | e.g., `SUP-001` |
| `supplier_name` | `supplier_name` | Data | Required |
| `default_lead_time_days` | `wine_default_lead_time_days` *(Custom)* | Int | Default `7`, `insert_after: "supplier_name"` |

#### `Purchase Order` -> `purchase_orders` + `purchase_order_items`
| Local Column | ERPNext Field | Type | Notes |
|---|---|---|---|
| `po_number` | `name` | Data | e.g., `PO-2026-0001` |
| `supplier_id` | `supplier` | Link (`Supplier`) | Required |
| `order_date` | `transaction_date` | Date | `YYYY-MM-DD` |
| `expected_date` | `schedule_date` | Date | `YYYY-MM-DD` |
| `status` | `docstatus` / `status` | Select | `docstatus=0` -> `DRAFT`; `docstatus=1` -> `SUBMITTED`/`PARTIALLY_RECEIVED`/`COMPLETED` |
| `created_by` | `wine_created_by` *(Custom)* | Data | e.g., `USER`, `AI_AGENT:mcp` |
| `idempotency_key` | `wine_idempotency_key` *(Custom)* | Data | Unique, `read_only: 1` |
| Child `items[]` | `Purchase Order Item` | Table | `item_code` (`sku`), `qty` (`ordered_qty`), `received_qty`, `rate` (`unit_cost`) |

#### `Purchase Receipt` -> `purchase_receipts` + `purchase_receipt_items`
| Local Column | ERPNext Field | Type | Notes |
|---|---|---|---|
| `grn_number` | `name` | Data | e.g., `GRN-2026-0001` |
| `supplier_id` | `supplier` | Link (`Supplier`) | Required |
| `received_date` | `posting_date` | Date | `YYYY-MM-DD` |
| Child `items[]` | `Purchase Receipt Item` | Table | `item_code` (`sku`), `qty` (`received_qty`), `rate` (`unit_cost`), `purchase_order` (`po_number`), `warehouse` |

#### `POS Invoice` -> `sales_invoices` + `sales_invoice_items`
| Local Column | ERPNext Field | Type | Notes |
|---|---|---|---|
| `invoice_number` | `name` | Data | e.g., `INV-2026-0001` |
| `customer_id` | `customer` | Link (`Customer`) | e.g., `CUST-WALKIN` |
| `sold_at` | `posting_date` + `posting_time` | Date/Time | ISO 8601 |
| `payment_status` | `wine_payment_status` *(Custom)* | Select | Options: `"PENDING\nPAID\nREFUNDED"`, default `"PENDING"` |
| `is_return` | `is_return` | Check | `1` when refunded |
| Child `items[]` | `POS Invoice Item` | Table | `item_code` (`sku`), `qty`, `rate` (`selling_price`), `warehouse` |

#### `Stock Ledger Entry` -> `stock_ledger_entries`
| Local Column | ERPNext Field | Type | Notes |
|---|---|---|---|
| `sku` | `item_code` | Link (`Item`) | Required |
| `voucher_type` | `voucher_type` | Data | `PURCHASE_RECEIPT`, `POS_INVOICE`, `POS_REFUND`, `OPENING`, `ADJUSTMENT` |
| `voucher_no` | `voucher_no` | Data | GRN / Invoice number |
| `qty_delta` | `actual_qty` | Float | Signed integer delta |
| `qty_after` | `qty_after_transaction` | Float | Non-negative balance after posting |
| `valuation_rate_after` | `valuation_rate` | Currency | Moving average cost after posting |

### 1.4 ERPNext Seed Script (`erpnext/seed-erpnext.mjs`)
- Zero external dependencies (Node.js 18+ native `fetch`).
- Reads `ERPNEXT_URL`, `ERPNEXT_API_KEY`, `ERPNEXT_API_SECRET` from env.
- Idempotently upserts:
  1. Custom Fields from `erpnext/custom_fields.json` (`POST /api/resource/Custom Field`).
  2. Default `Item Group` (`Wines`) and `Supplier` records.
  3. Sample `Item` records matching the initial catalog.
- Never runs automatically during `npm run build` or `docker compose up` in `ERP_MODE=local`.

---

## 2. PostgreSQL 16 Schema (`sql/001_schema.sql`)

All SQL files in `sql/` are mounted into PostgreSQL's `/docker-entrypoint-initdb.d:ro` in order:
1. `sql/001_schema.sql`
2. `sql/002_views.sql`
3. `sql/003_seed.sql`

### 2.1 Tables & Exact Columns

```sql
CREATE TABLE IF NOT EXISTS wines (
  id SERIAL PRIMARY KEY,
  sku VARCHAR(64) NOT NULL UNIQUE,
  wine_name VARCHAR(255) NOT NULL,
  vintage_year INTEGER NOT NULL CHECK (vintage_year >= 1900 AND vintage_year <= 2100),
  region VARCHAR(128) NOT NULL,
  category VARCHAR(32) NOT NULL CHECK (category IN ('Red', 'White', 'Sparkling', 'Rose')),
  unit_cost NUMERIC(12, 4) NOT NULL CHECK (unit_cost >= 0),
  selling_price NUMERIC(12, 2) NOT NULL CHECK (selling_price >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  reorder_level INTEGER NOT NULL DEFAULT 10 CHECK (reorder_level >= 0),
  lead_time_days INTEGER NOT NULL DEFAULT 7 CHECK (lead_time_days >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  supplier_code VARCHAR(64) NOT NULL UNIQUE,
  supplier_name VARCHAR(255) NOT NULL,
  contact_email VARCHAR(255),
  default_lead_time_days INTEGER NOT NULL DEFAULT 7 CHECK (default_lead_time_days >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id SERIAL PRIMARY KEY,
  po_number VARCHAR(64) NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED', 'COMPLETED', 'CANCELLED')),
  order_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_date DATE,
  total_cost NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  created_by VARCHAR(128) NOT NULL DEFAULT 'USER',
  idempotency_key VARCHAR(128) UNIQUE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id SERIAL PRIMARY KEY,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  sku VARCHAR(64) NOT NULL REFERENCES wines(sku),
  ordered_qty INTEGER NOT NULL CHECK (ordered_qty > 0),
  received_qty INTEGER NOT NULL DEFAULT 0 CHECK (received_qty >= 0 AND received_qty <= ordered_qty),
  unit_cost NUMERIC(12, 4) NOT NULL CHECK (unit_cost >= 0),
  UNIQUE (purchase_order_id, sku)
);

CREATE TABLE IF NOT EXISTS purchase_receipts (
  id SERIAL PRIMARY KEY,
  grn_number VARCHAR(64) NOT NULL UNIQUE,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  received_date DATE NOT NULL DEFAULT CURRENT_DATE,
  total_received_cost NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_received_cost >= 0),
  notes TEXT,
  created_by VARCHAR(128) NOT NULL DEFAULT 'USER',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_receipt_items (
  id SERIAL PRIMARY KEY,
  purchase_receipt_id INTEGER NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  sku VARCHAR(64) NOT NULL REFERENCES wines(sku),
  received_qty INTEGER NOT NULL CHECK (received_qty > 0),
  unit_cost NUMERIC(12, 4) NOT NULL CHECK (unit_cost >= 0),
  wac_before NUMERIC(12, 4) NOT NULL,
  wac_after NUMERIC(12, 4) NOT NULL
);

CREATE TABLE IF NOT EXISTS sales_invoices (
  id SERIAL PRIMARY KEY,
  invoice_number VARCHAR(64) NOT NULL UNIQUE,
  customer_id VARCHAR(64) NOT NULL,
  payment_status VARCHAR(32) NOT NULL DEFAULT 'PENDING'
    CHECK (payment_status IN ('PENDING', 'PAID', 'REFUNDED')),
  total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  refunded_at TIMESTAMPTZ,
  created_by VARCHAR(128) NOT NULL DEFAULT 'USER',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sales_invoice_items (
  id SERIAL PRIMARY KEY,
  sales_invoice_id INTEGER NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
  sku VARCHAR(64) NOT NULL REFERENCES wines(sku),
  qty INTEGER NOT NULL CHECK (qty > 0),
  selling_price NUMERIC(12, 2) NOT NULL CHECK (selling_price >= 0),
  unit_cost_at_sale NUMERIC(12, 4) NOT NULL CHECK (unit_cost_at_sale >= 0),
  line_total NUMERIC(14, 2) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE IF NOT EXISTS stock_ledger_entries (
  id SERIAL PRIMARY KEY,
  sku VARCHAR(64) NOT NULL REFERENCES wines(sku),
  voucher_type VARCHAR(32) NOT NULL
    CHECK (voucher_type IN ('OPENING', 'PURCHASE_RECEIPT', 'POS_INVOICE', 'POS_REFUND', 'ADJUSTMENT')),
  voucher_no VARCHAR(64) NOT NULL,
  qty_delta INTEGER NOT NULL,
  qty_after INTEGER NOT NULL CHECK (qty_after >= 0),
  unit_cost NUMERIC(12, 4) NOT NULL CHECK (unit_cost >= 0),
  valuation_rate_after NUMERIC(12, 4) NOT NULL CHECK (valuation_rate_after >= 0),
  posting_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (voucher_type, voucher_no, sku)
);

CREATE TABLE IF NOT EXISTS ai_insights_snapshots (
  id SERIAL PRIMARY KEY,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  multipliers_json JSONB NOT NULL,
  summary_json JSONB NOT NULL,
  narrative TEXT,
  llm_provider VARCHAR(32) NOT NULL DEFAULT 'deterministic'
);
```

### 2.2 Indexes & `updated_at` Trigger
- Indexes required:
  - `idx_wines_category ON wines(category)`
  - `idx_purchase_orders_supplier ON purchase_orders(supplier_id)`
  - `idx_purchase_orders_status ON purchase_orders(status)`
  - `idx_sales_invoices_sold_at ON sales_invoices(sold_at)`
  - `idx_sales_invoices_status ON sales_invoices(payment_status)`
  - `idx_stock_ledger_sku_posting ON stock_ledger_entries(sku, posting_at)`
- `set_updated_at()` PL/pgSQL trigger function attached `BEFORE UPDATE` on `wines`, `purchase_orders`, `sales_invoices`.
- **Race-Free Document Numbering Sequences**:
  - `CREATE SEQUENCE IF NOT EXISTS po_seq START WITH 1000;`
  - `CREATE SEQUENCE IF NOT EXISTS grn_seq START WITH 1000;`
  - `CREATE SEQUENCE IF NOT EXISTS inv_seq START WITH 1000;`
  - Sidecar MUST generate `po_number`, `grn_number`, and `invoice_number` via `nextval('po_seq')`, `nextval('grn_seq')`, and `nextval('inv_seq')` (e.g., `'PO-2026-' || LPAD(nextval('po_seq')::text, 4, '0')`), NEVER via `COUNT(*) + 1`, preventing `UNIQUE` collisions under concurrent requests.

### 2.3 Atomic Business Invariants (Transactions & Locking)
1. **Moving Average / WAC Formula (Purchase Receipt)**:
   Inside `BEGIN ... COMMIT`, lock `purchase_orders` (`FOR UPDATE`), `purchase_order_items` (`ORDER BY sku FOR UPDATE`), and `wines` (`ORDER BY sku FOR UPDATE`).
   - Reject (`409`) if PO `status` is `'CANCELLED'` or `'COMPLETED'`, or if `qty_in + item.received_qty > item.ordered_qty`.
   - For each received line `(sku, qty_in > 0, cost_in >= 0)`:
     $$\text{new\_qty} = \text{current\_qty} + \text{qty\_in}$$
     $$\text{wac\_after} = \frac{(\text{current\_qty} \times \text{wac\_before}) + (\text{qty\_in} \times \text{cost\_in})}{\text{new\_qty}}$$
     (Rounded to 4 decimal places; when `current_qty = 0`, `wac_after = cost_in`.)
   - Update `wines.stock_qty = new_qty`, `wines.unit_cost = wac_after`.
   - Update `purchase_order_items.received_qty += qty_in`.
   - Update `purchase_orders.status`: `'COMPLETED'` if all items have `received_qty = ordered_qty`, else `'PARTIALLY_RECEIVED'`.
   - Insert `purchase_receipts` + `purchase_receipt_items` + `stock_ledger_entries` (`voucher_type = 'PURCHASE_RECEIPT'`, `voucher_no = grn_number`, `qty_delta = +qty_in`).

2. **Atomic Stock Deduction & Oversell Guard (Sales Invoice)**:
   Inside `BEGIN ... COMMIT`, sort requested SKUs lexicographically and lock `wines` (`WHERE sku = ANY($1) ORDER BY sku FOR UPDATE`).
   - If any SKU is missing or `is_active = FALSE` -> rollback, `404`/`400`.
   - If `wines.stock_qty < requested_qty` -> rollback, `409 Conflict` (`"Insufficient stock for SKU <sku>: available=<n>, requested=<m>"`).
   - Database constraint `wines.stock_qty >= 0` acts as a secondary hard guard.
   - Deduct `wines.stock_qty -= requested_qty`, insert `sales_invoices` + `sales_invoice_items` (capturing `unit_cost_at_sale = wines.unit_cost`), and insert `stock_ledger_entries` (`voucher_type = 'POS_INVOICE'`, `voucher_no = invoice_number`, `qty_delta = -requested_qty`).

3. **Idempotent Refund Stock Restoration (`PATCH /api/v1/sales/invoices/:id/status`)**:
   Inside `BEGIN ... COMMIT`, lock `sales_invoices` (`WHERE id = $1 FOR UPDATE`).
   - `PENDING` -> `PAID`: update `payment_status = 'PAID'`, no stock movement.
   - `PENDING` | `PAID` -> `REFUNDED`:
     - Update `payment_status = 'REFUNDED'`, `refunded_at = NOW()`.
     - Lock `wines` (`ORDER BY sku FOR UPDATE`), add `wines.stock_qty += line.qty`.
     - Insert `stock_ledger_entries` (`voucher_type = 'POS_REFUND'`, `voucher_no = invoice_number`, `qty_delta = +line.qty`) protected by `UNIQUE (voucher_type, voucher_no, sku)`.
     - Return `200 OK` with `stockRestored: true`, `idempotentReplay: false`.
   - `REFUNDED` -> `REFUNDED` (double-refund call):
     - Perform **zero** stock modifications and **zero** ledger inserts.
     - Return `200 OK` with the existing invoice, `stockRestored: false`, `idempotentReplay: true`.
   - `REFUNDED` -> `PENDING` or `PAID` (or `PAID` -> `PENDING`):
     - Rollback and throw `409 Conflict` (`"Invalid payment status transition"`).

---

## 3. PostgreSQL Reporting Views (`sql/002_views.sql`)

### 3.1 `v_inventory_master_summary`
Aggregates active wines (`WHERE is_active = TRUE`) grouped by `category`:
| Column | Type | Expression |
|---|---|---|
| `category` | `VARCHAR(32)` | `category` |
| `sku_count` | `INTEGER` | `COUNT(*)::int` |
| `total_units` | `INTEGER` | `COALESCE(SUM(stock_qty), 0)::int` |
| `cost_valuation` | `NUMERIC(14, 2)` | `ROUND(COALESCE(SUM(stock_qty * unit_cost), 0), 2)` |
| `retail_valuation` | `NUMERIC(14, 2)` | `ROUND(COALESCE(SUM(stock_qty * selling_price), 0), 2)` |
| `low_stock_count` | `INTEGER` | `COUNT(*) FILTER (WHERE stock_qty <= reorder_level)::int` |

### 3.2 `v_supplier_inflow_analysis`
Aggregates `purchase_receipts` joined with `purchase_receipt_items` and `suppliers`:
| Column | Type | Expression |
|---|---|---|
| `month` | `TEXT` | `TO_CHAR(pr.received_date, 'YYYY-MM')` |
| `supplier_id` | `INTEGER` | `s.id` |
| `supplier_code` | `VARCHAR(64)` | `s.supplier_code` |
| `supplier_name` | `VARCHAR(255)` | `s.supplier_name` |
| `receipt_count` | `INTEGER` | `COUNT(DISTINCT pr.id)::int` |
| `total_units_received` | `INTEGER` | `COALESCE(SUM(pri.received_qty), 0)::int` |
| `total_expenditure` | `NUMERIC(14, 2)` | `ROUND(COALESCE(SUM(pri.received_qty * pri.unit_cost), 0), 2)` |

### 3.3 `v_daily_sales_outflow`
Aggregates non-refunded sales (`si.payment_status <> 'REFUNDED'`):
| Column | Type | Expression |
|---|---|---|
| `sale_date` | `DATE` | `DATE(si.sold_at AT TIME ZONE 'UTC')` |
| `sku` | `VARCHAR(64)` | `sii.sku` |
| `wine_name` | `VARCHAR(255)` | `w.wine_name` |
| `category` | `VARCHAR(32)` | `w.category` |
| `units_sold` | `INTEGER` | `COALESCE(SUM(sii.qty), 0)::int` |
| `revenue` | `NUMERIC(14, 2)` | `ROUND(COALESCE(SUM(sii.line_total), 0), 2)` |
| `cogs` | `NUMERIC(14, 2)` | `ROUND(COALESCE(SUM(sii.qty * sii.unit_cost_at_sale), 0), 2)` |
| `gross_margin` | `NUMERIC(14, 2)` | `ROUND(COALESCE(SUM(sii.line_total - sii.qty * sii.unit_cost_at_sale), 0), 2)` |

---

## 4. Deterministic 90-Day Seed (`sql/003_seed.sql`)

Must be 100% deterministic (using `generate_series` and deterministic integer arithmetic, NO `RANDOM()`), relative to `CURRENT_DATE`, and wrapped in `BEGIN ... COMMIT` (idempotent via `ON CONFLICT DO NOTHING` or fresh DB init).

### 4.1 Suppliers (4 records)
- `SUP-001`: `Bordeaux Fine Imports` (`default_lead_time_days = 10`)
- `SUP-002`: `Napa Valley Vintners` (`default_lead_time_days = 7`)
- `SUP-003`: `Champagne House Direct` (`default_lead_time_days = 14`)
- `SUP-004`: `Tuscany & Provence Estates` (`default_lead_time_days = 5`)

### 4.2 Wines (12 records across `Red`, `White`, `Sparkling`, `Rose`)
Must include all 4 categories and these **mandatory test-signal SKUs**:
1. **Near-Stockout + Stockout-Censored SKU (`WINE-RED-001`)**:
   - `Chateau Margaux Reserve` (`Red`, `2019`, `Bordeaux`, `unit_cost = 65.00`, `selling_price = 120.00`, `stock_qty = 2`, `reorder_level = 15`, `lead_time_days = 10`).
   - Seeded with steady sales (~2 bottles/day across active days) **plus** an explicit 6-day zero-stockout period in `stock_ledger_entries` (days `CURRENT_DATE - 18` through `CURRENT_DATE - 13` where `qty_after = 0` before a restock GRN) -> guarantees Module 4 flags `stockoutRisk = 'CRITICAL'` and `stockoutCensored = true`.
2. **High-Urgency Sparkling SKU (`WINE-SPK-001`)**:
   - `Dom Perignon Vintage Brut` (`Sparkling`, `2015`, `Champagne`, `unit_cost = 140.00`, `selling_price = 260.00`, `stock_qty = 4`, `reorder_level = 12`, `lead_time_days = 14`).
   - Seeded with ~1.2 bottles/day sales -> `stockoutRisk = 'CRITICAL'`.
3. **Slow-Moving SKUs (`WINE-WHT-003`, `WINE-ROS-003`)**:
   - `WINE-WHT-003`: `Alsace Gewurztraminer Grand Cru` (`White`, `2020`, `Alsace`, `stock_qty = 85`, `reorder_level = 10`, `lead_time_days = 7`, only 2 bottles sold in 90 days).
   - `WINE-ROS-003`: `Bandol Rose Cuvee Speciale` (`Rose`, `2023`, `Provence`, `stock_qty = 60`, `reorder_level = 10`, `lead_time_days = 5`, only 1 bottle sold in 90 days).
   - Guarantees Module 4 flags `isSlowMoving = true` (`daysOfSupply > 180`).
4. **Sales Spike Anomaly SKU (`WINE-RED-002`)**:
   - `Caymus Cabernet Sauvignon` (`Red`, `2021`, `Napa Valley`, `unit_cost = 52.00`, `selling_price = 95.00`, `stock_qty = 24`, `reorder_level = 12`, `lead_time_days = 7`).
   - Seeded with steady baseline 1 bottle every 2 days for days `-89..-3`, and a sharp spike of **18 bottles on `CURRENT_DATE - 1`** -> guarantees `zScore >= 4.0` in Module 4 anomaly detection.
5. **7 Healthy Normal SKUs**:
   - `WINE-RED-003` (`Barolo Monfortino`, Red)
   - `WINE-WHT-001` (`Chablis Premier Cru`, White)
   - `WINE-WHT-002` (`Cloudy Bay Sauvignon Blanc`, White)
   - `WINE-SPK-002` (`Veuve Clicquot Yellow Label`, Sparkling)
   - `WINE-SPK-003` (`Franciacorta Satèn Brut`, Sparkling)
   - `WINE-ROS-001` (`Whispering Angel Cotes de Provence`, Rose)
   - `WINE-ROS-002` (`Miraval Rose`, Rose)

### 4.3 Historical Purchasing & 90-Day Sales Seed
- **Purchase Orders & Receipts**: At least 6 completed POs + GRNs spread across the last 3 calendar months (`CURRENT_DATE - 75`, `-45`, `-12`, etc.) across all 4 suppliers so `v_supplier_inflow_analysis` returns multi-month, multi-supplier volume and expenditure.
- **Sales Invoices & Stock Ledger**: Deterministic daily sales spanning `CURRENT_DATE - 89` to `CURRENT_DATE - 1` (`payment_status = 'PAID'`), plus matching `OPENING`, `PURCHASE_RECEIPT`, and `POS_INVOICE` entries in `stock_ledger_entries`.
- Sequence alignment: Reset all PostgreSQL `SERIAL` sequences via `SELECT setval(pg_get_serial_sequence(...), ...)` (and ensure `po_seq`, `grn_seq`, `inv_seq` start above any seeded document numbers) at the end of `003_seed.sql`.

---

## 5. CSV Batch Import Contract (`sample-data/wines-import.csv`)

### 5.1 Exact Header Schema
```csv
sku,wine_name,vintage_year,region,category,unit_cost,selling_price,stock_qty,reorder_level,lead_time_days
```
- `sample-data/wines-import.csv` MUST contain 6 valid wine rows using non-colliding SKUs (`WINE-CSV-001` through `WINE-CSV-006`) covering all 4 categories (`Red`, `White`, `Sparkling`, `Rose`).
- `stock_qty` is optional (defaults to `0`); `reorder_level` defaults to `10`; `lead_time_days` defaults to `7`.

### 5.2 Formula-Injection & Validation Rules
To prevent CSV formula injection (DDE / spreadsheet execution attacks):
1. Any cell value whose trimmed string begins with `=`, `+`, `-`, `@`, `\t` (`0x09`), or `\r` (`0x0D`) (or leading whitespace followed by `[=+\-@]`) MUST NEVER be persisted verbatim:
   - For `sku`: MUST match `/^[A-Za-z0-9._][A-Za-z0-9._-]{1,63}$/` (blocks leading `-` and formula prefixes); otherwise **reject row** and record error.
   - For `wine_name` and `region`: strip all leading `[=+\-@\t\r\s]+` characters (and strip embedded `\r`/`\n` characters). If the resulting sanitized string is empty, reject the row; otherwise increment `sanitizedCount` and persist the sanitized value.
   - For numeric fields (`vintage_year`, `unit_cost`, `selling_price`, `stock_qty`, `reorder_level`, `lead_time_days`): parse strictly as finite numbers within valid bounds (`vintage_year` `1900..2100`, prices/costs `>= 0`, `stock_qty >= 0`, `lead_time_days >= 1`). Reject rows with formula strings or `NaN`.
   - For `category`: must be exact case-insensitive match to `'Red' | 'White' | 'Sparkling' | 'Rose'` (normalized to Title Case).
2. Upsert semantics: `INSERT INTO wines (...) ON CONFLICT (sku) DO UPDATE SET ...` (updating metadata/prices while preserving existing `stock_qty` unless `stock_qty` column is explicitly provided for new SKUs).
