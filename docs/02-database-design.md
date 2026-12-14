# 02 — Database Design, Stock Ledger & Reporting Views

The persistence layer runs on **PostgreSQL 16** ([sql/01_schema.sql](../sql/01_schema.sql), [sql/02_views.sql](../sql/02_views.sql)) and is built around an immutable stock-movement ledger (`stock_movements`) synchronized atomically to `wines.current_stock`.

---

## Entity-Relationship Diagram (All 10 Tables)

```mermaid
erDiagram
    suppliers ||--o{ wines : "preferred_supplier_id"
    suppliers ||--o{ purchase_orders : "supplier_id"
    suppliers ||--o{ goods_received_notes : "supplier_id"
    purchase_orders ||--|{ purchase_order_items : "purchase_order_id"
    purchase_orders ||--o{ goods_received_notes : "purchase_order_id"
    wines ||--o{ purchase_order_items : "wine_id"
    customers ||--o{ sales_orders : "customer_id"
    sales_orders ||--|{ sales_order_items : "sales_order_id"
    wines ||--o{ sales_order_items : "wine_id"
    wines ||--o{ stock_movements : "wine_id"

    suppliers {
        serial id PK
        varchar supplier_code UK
        varchar name
        varchar contact_email
        varchar country
        int default_lead_time_days
        timestamptz created_at
    }

    customers {
        serial id PK
        varchar customer_code UK
        varchar name
        varchar email
        varchar segment
        timestamptz created_at
    }

    wines {
        serial id PK
        varchar sku UK
        varchar wine_name
        int vintage_year
        varchar region
        varchar category
        numeric unit_cost
        numeric selling_price
        int reorder_level
        int current_stock
        int preferred_supplier_id FK
        int lead_time_days
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    purchase_orders {
        serial id PK
        varchar po_number UK
        int supplier_id FK
        varchar status
        date order_date
        date expected_date
        numeric total_cost
        varchar created_by
        varchar idempotency_key UK
        text notes
        timestamptz created_at
    }

    purchase_order_items {
        serial id PK
        int purchase_order_id FK
        int wine_id FK
        int quantity_ordered
        int quantity_received
        numeric unit_purchase_cost
    }

    goods_received_notes {
        serial id PK
        varchar grn_number UK
        int purchase_order_id FK
        int supplier_id FK
        date receiving_date
        int total_units_received
        numeric total_received_cost
        varchar received_by
        jsonb line_items
        timestamptz created_at
    }

    sales_orders {
        serial id PK
        varchar order_number UK
        varchar receipt_number UK
        int customer_id FK
        varchar payment_status
        varchar payment_method
        numeric total_amount
        timestamptz transaction_timestamp
        varchar created_by
        timestamptz created_at
    }

    sales_order_items {
        serial id PK
        int sales_order_id FK
        int wine_id FK
        int quantity
        numeric unit_selling_price
        numeric line_total
    }

    stock_movements {
        serial id PK
        int wine_id FK
        varchar movement_type
        int quantity_delta
        numeric unit_cost_snapshot
        varchar reference_type
        varchar reference_id
        varchar actor
        timestamptz created_at
    }

    ai_insight_runs {
        serial id PK
        jsonb seasonal_params
        varchar provider
        text summary_narrative
        jsonb payload
        timestamptz created_at
    }
```

---

## Table & Constraint Overview

| Table | Key Constraints & Guarantees | Indexes |
| --- | --- | --- |
| `suppliers` | `supplier_code` `UNIQUE`, `default_lead_time_days >= 1` | Primary / Unique B-tree |
| `customers` | `customer_code` `UNIQUE`, `segment IN ('Retail', 'VIP', 'Restaurant', 'Wholesale')` | Primary / Unique B-tree |
| `wines` | `sku` `UNIQUE`, `vintage_year BETWEEN 1900 AND 2100`, `category IN ('Red', 'White', 'Sparkling', 'Rose')`, `unit_cost >= 0`, `selling_price >= 0`, `reorder_level >= 0`, `current_stock >= 0`, `lead_time_days >= 1` | `idx_wines_category_active`, `idx_wines_region` |
| `purchase_orders` | `po_number` `UNIQUE`, `idempotency_key` `UNIQUE`, `status IN ('DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')`, `total_cost >= 0` | `idx_po_supplier_date` |
| `purchase_order_items` | `UNIQUE (purchase_order_id, wine_id)`, `quantity_ordered > 0`, `quantity_received >= 0`, `CHECK (quantity_received <= quantity_ordered)`, `ON DELETE CASCADE` | Unique composite B-tree |
| `goods_received_notes` | `grn_number` `UNIQUE`, `total_units_received > 0`, `total_received_cost >= 0`, `line_items JSONB` | `idx_grn_receiving_date` |
| `sales_orders` | `order_number` `UNIQUE`, `receipt_number` `UNIQUE`, `payment_status IN ('PENDING', 'PAID', 'REFUNDED')`, `total_amount >= 0` | `idx_sales_timestamp` |
| `sales_order_items` | `quantity > 0`, `unit_selling_price >= 0`, `line_total` `GENERATED ALWAYS AS (quantity * unit_selling_price) STORED`, `ON DELETE CASCADE` | `idx_sales_items_wine` |
| `stock_movements` | `movement_type IN ('INFLOW', 'OUTFLOW', 'RETURN', 'ADJUSTMENT')`, `CHECK (quantity_delta <> 0)` | `idx_stock_movements_wine_created` |
| `ai_insight_runs` | Stores `seasonal_params JSONB`, `provider`, `summary_narrative`, and full `payload JSONB` snapshot | Primary B-tree |

---

## Single Source of Truth Stock Ledger Trigger

Direct overwrites to `wines.current_stock` are prohibited in the application tier (`UpdateWineDto` excludes `current_stock`, and `ItemsService.updateItem` enforces an explicit allowlist of mutable fields). Every inventory change is inserted into `stock_movements` inside a PostgreSQL transaction, firing `trg_sync_wine_stock` ([sql/01_schema.sql](../sql/01_schema.sql#L142-L157)):

```sql
CREATE OR REPLACE FUNCTION fn_sync_wine_stock()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE wines
    SET current_stock = current_stock + NEW.quantity_delta,
        updated_at = NOW()
    WHERE id = NEW.wine_id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sync_wine_stock
AFTER INSERT ON stock_movements
FOR EACH ROW
EXECUTE FUNCTION fn_sync_wine_stock();
```

### Database-Level Oversell Protection

`wines.current_stock` enforces `CHECK (current_stock >= 0)`. Even if two concurrent POS requests race past an application check, `SalesService.createOrder` acquires `SELECT ... FOR UPDATE` locks in deterministic ascending `wine_id` order (preventing deadlocks), and any `OUTFLOW` insert that would push `current_stock` below `0` raises PostgreSQL error `23514` inside `trg_sync_wine_stock`, rolling back the entire transaction and returning `400 Bad Request` via `PgExceptionFilter`.

---

## Weighted Average Cost (WAC) & Partial PO Receiving

When `PurchasingService.receiveOrder` executes `POST /api/purchasing/orders/:id/receive`:

1. **Row Locking:** Locks the `purchase_orders` row (`FOR UPDATE`), verifies `status` is neither `CANCELLED` nor `RECEIVED`, locks `purchase_order_items` (`FOR UPDATE OF poi`), and locks each `wines` row (`FOR UPDATE`).
2. **Partial Receiving:**
   - If `items[]` is omitted, all remaining unreceived quantities (`quantity_ordered - quantity_received`) are received.
   - If `items[]` is supplied, each line validates `quantity_received <= remaining` (also backed by `CHECK (quantity_received <= quantity_ordered)`).
   - After updating `purchase_order_items.quantity_received`, the PO transitions to `RECEIVED` if zero open lines remain, or `PARTIALLY_RECEIVED` otherwise.
3. **WAC Formula:** Before inserting the `INFLOW` movement into `stock_movements`, `wines.unit_cost` is recalculated:

$$\text{WAC}_{\text{new}} = \operatorname{round}\left(\frac{\text{current\_stock} \times \text{unit\_cost}_{\text{old}} + Q_{\text{recv}} \times C_{\text{recv}}}{\text{current\_stock} + Q_{\text{recv}}},\ 2\right)$$

4. **GRN & Ledger Posting:** Records a `GRN-YYYYMMDD-XXXX` entry in `goods_received_notes` (capturing `old_unit_cost` and `new_wac_unit_cost` in `line_items` JSONB) and appends an `INFLOW` row to `stock_movements` (`reference_type = 'GRN'`, `reference_id = grn_number`), which triggers `trg_sync_wine_stock`.

---

## Idempotent Refund Stock Restoration

In `SalesService.updatePaymentStatus` (`PATCH /api/sales/orders/:id/payment`):

- Locks the `sales_orders` row (`FOR UPDATE`).
- Rejects transitions out of `REFUNDED` back to `PAID` or `PENDING` (`400 Bad Request`).
- **Idempotency Guard:** If `prevStatus === nextStatus` (for example, sending `REFUNDED` twice), returns `{ order, restored_units: 0, idempotent: true }` without posting duplicate `RETURN` movements.
- When transitioning from `PENDING` or `PAID` to `REFUNDED`, iterates through `sales_order_items` and inserts `stock_movements` rows with `movement_type = 'RETURN'`, `quantity_delta = +quantity`, `reference_type = 'REFUND'`, and `reference_id = order_number`, restoring `wines.current_stock` atomically.

---

## PostgreSQL Reporting Views (`sql/02_views.sql`)

| View Name | Module | Exposed Columns & Logic |
| --- | --- | --- |
| `v_inventory_master_summary` | Module 1 | `category`, `active_skus`, `total_bottles`, `cost_valuation`, `retail_valuation`, `low_stock_skus` (aggregates `is_active = TRUE` SKUs and flags `current_stock <= reorder_level`, ordered by `cost_valuation DESC`). |
| `v_supplier_inflow_monthly` | Module 2 | `month` (`YYYY-MM`), `supplier_id`, `supplier_code`, `supplier_name`, `country`, `grn_count`, `total_units_received`, `total_expenditure` (joins `goods_received_notes` and `suppliers`, ordered by `month DESC, total_expenditure DESC`). |
| `v_daily_sales_outflow` | Module 3 | `sale_date`, `category`, `order_count`, `units_sold`, `revenue` (joins `sales_orders`, `sales_order_items`, and `wines`, excluding `payment_status = 'REFUNDED'`, ordered by `sale_date DESC, revenue DESC`). |
