-- ============================================================================
-- Wine Inventory System — PostgreSQL 16 Schema (Normalized + Audit Ledger)
-- ============================================================================

CREATE TABLE IF NOT EXISTS suppliers (
    id SERIAL PRIMARY KEY,
    supplier_code VARCHAR(32) UNIQUE NOT NULL,
    name VARCHAR(160) NOT NULL,
    contact_email VARCHAR(160),
    country VARCHAR(80) NOT NULL,
    default_lead_time_days INT NOT NULL DEFAULT 7 CHECK (default_lead_time_days >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customers (
    id SERIAL PRIMARY KEY,
    customer_code VARCHAR(32) UNIQUE NOT NULL,
    name VARCHAR(160) NOT NULL,
    email VARCHAR(160),
    segment VARCHAR(40) NOT NULL DEFAULT 'Retail'
        CHECK (segment IN ('Retail', 'VIP', 'Restaurant', 'Wholesale')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wines (
    id SERIAL PRIMARY KEY,
    sku VARCHAR(32) UNIQUE NOT NULL,
    wine_name VARCHAR(200) NOT NULL,
    vintage_year INT NOT NULL CHECK (vintage_year >= 1900 AND vintage_year <= 2100),
    region VARCHAR(120) NOT NULL,
    category VARCHAR(20) NOT NULL CHECK (category IN ('Red', 'White', 'Sparkling', 'Rose')),
    unit_cost NUMERIC(10, 2) NOT NULL CHECK (unit_cost >= 0),
    selling_price NUMERIC(10, 2) NOT NULL CHECK (selling_price >= 0),
    reorder_level INT NOT NULL DEFAULT 12 CHECK (reorder_level >= 0),
    current_stock INT NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
    preferred_supplier_id INT REFERENCES suppliers(id),
    lead_time_days INT NOT NULL DEFAULT 7 CHECK (lead_time_days >= 1),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id SERIAL PRIMARY KEY,
    po_number VARCHAR(40) UNIQUE NOT NULL,
    supplier_id INT NOT NULL REFERENCES suppliers(id),
    status VARCHAR(30) NOT NULL DEFAULT 'APPROVED'
        CHECK (status IN ('DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')),
    order_date DATE NOT NULL DEFAULT CURRENT_DATE,
    expected_date DATE,
    total_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
    created_by VARCHAR(64) NOT NULL DEFAULT 'USER:buyer',
    idempotency_key VARCHAR(100) UNIQUE,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
    id SERIAL PRIMARY KEY,
    purchase_order_id INT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    wine_id INT NOT NULL REFERENCES wines(id),
    quantity_ordered INT NOT NULL CHECK (quantity_ordered > 0),
    quantity_received INT NOT NULL DEFAULT 0 CHECK (quantity_received >= 0),
    unit_purchase_cost NUMERIC(10, 2) NOT NULL CHECK (unit_purchase_cost >= 0),
    UNIQUE (purchase_order_id, wine_id),
    CHECK (quantity_received <= quantity_ordered)
);

CREATE TABLE IF NOT EXISTS goods_received_notes (
    id SERIAL PRIMARY KEY,
    grn_number VARCHAR(40) UNIQUE NOT NULL,
    purchase_order_id INT NOT NULL REFERENCES purchase_orders(id),
    supplier_id INT NOT NULL REFERENCES suppliers(id),
    receiving_date DATE NOT NULL DEFAULT CURRENT_DATE,
    total_units_received INT NOT NULL CHECK (total_units_received > 0),
    total_received_cost NUMERIC(12, 2) NOT NULL CHECK (total_received_cost >= 0),
    received_by VARCHAR(64) NOT NULL DEFAULT 'USER:buyer',
    line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sales_orders (
    id SERIAL PRIMARY KEY,
    order_number VARCHAR(40) UNIQUE NOT NULL,
    receipt_number VARCHAR(40) UNIQUE NOT NULL,
    customer_id INT NOT NULL REFERENCES customers(id),
    payment_status VARCHAR(20) NOT NULL DEFAULT 'PAID'
        CHECK (payment_status IN ('PENDING', 'PAID', 'REFUNDED')),
    payment_method VARCHAR(30) NOT NULL DEFAULT 'CARD',
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    transaction_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by VARCHAR(64) NOT NULL DEFAULT 'USER:cashier',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sales_order_items (
    id SERIAL PRIMARY KEY,
    sales_order_id INT NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
    wine_id INT NOT NULL REFERENCES wines(id),
    quantity INT NOT NULL CHECK (quantity > 0),
    unit_selling_price NUMERIC(10, 2) NOT NULL CHECK (unit_selling_price >= 0),
    line_total NUMERIC(12, 2) GENERATED ALWAYS AS (quantity * unit_selling_price) STORED
);

-- Immutable Stock Movement Audit Ledger (Single Source of Truth)
CREATE TABLE IF NOT EXISTS stock_movements (
    id SERIAL PRIMARY KEY,
    wine_id INT NOT NULL REFERENCES wines(id),
    movement_type VARCHAR(20) NOT NULL
        CHECK (movement_type IN ('INFLOW', 'OUTFLOW', 'RETURN', 'ADJUSTMENT')),
    quantity_delta INT NOT NULL CHECK (quantity_delta <> 0),
    unit_cost_snapshot NUMERIC(10, 2),
    reference_type VARCHAR(30) NOT NULL,
    reference_id VARCHAR(64) NOT NULL,
    actor VARCHAR(64) NOT NULL DEFAULT 'SYSTEM',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_insight_runs (
    id SERIAL PRIMARY KEY,
    seasonal_params JSONB NOT NULL,
    provider VARCHAR(40) NOT NULL DEFAULT 'deterministic',
    summary_narrative TEXT NOT NULL,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for high-frequency lookups & reporting
CREATE INDEX IF NOT EXISTS idx_wines_category_active ON wines(category, is_active);
CREATE INDEX IF NOT EXISTS idx_wines_region ON wines(region);
CREATE INDEX IF NOT EXISTS idx_po_supplier_date ON purchase_orders(supplier_id, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_grn_receiving_date ON goods_received_notes(receiving_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_timestamp ON sales_orders(transaction_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_sales_items_wine ON sales_order_items(wine_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_wine_created ON stock_movements(wine_id, created_at DESC);

-- ============================================================================
-- PostgreSQL Trigger: Atomic Single-Source-of-Truth Stock Sync
-- Every stock_movements insert atomically updates wines.current_stock.
-- The CHECK (current_stock >= 0) constraint prevents negative inventory at DB level.
-- ============================================================================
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

DROP TRIGGER IF EXISTS trg_sync_wine_stock ON stock_movements;
CREATE TRIGGER trg_sync_wine_stock
AFTER INSERT ON stock_movements
FOR EACH ROW
EXECUTE FUNCTION fn_sync_wine_stock();
