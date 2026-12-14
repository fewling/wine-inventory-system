-- PostgreSQL 16 Schema for Wine Inventory System
-- Executed first by /docker-entrypoint-initdb.d

BEGIN;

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

-- Indexes
CREATE INDEX IF NOT EXISTS idx_wines_category ON wines(category);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier ON purchase_orders(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_sold_at ON sales_invoices(sold_at);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_status ON sales_invoices(payment_status);
CREATE INDEX IF NOT EXISTS idx_stock_ledger_sku_posting ON stock_ledger_entries(sku, posting_at);

-- Updated-at trigger function & triggers
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_wines_updated_at ON wines;
CREATE TRIGGER trg_wines_updated_at
  BEFORE UPDATE ON wines
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_purchase_orders_updated_at ON purchase_orders;
CREATE TRIGGER trg_purchase_orders_updated_at
  BEFORE UPDATE ON purchase_orders
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_sales_invoices_updated_at ON sales_invoices;
CREATE TRIGGER trg_sales_invoices_updated_at
  BEFORE UPDATE ON sales_invoices
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Race-free document numbering sequences
CREATE SEQUENCE IF NOT EXISTS po_seq START WITH 1000;
CREATE SEQUENCE IF NOT EXISTS grn_seq START WITH 1000;
CREATE SEQUENCE IF NOT EXISTS inv_seq START WITH 1000;

COMMIT;
