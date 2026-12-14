-- PostgreSQL 16 Reporting Views for Wine Inventory System
-- Executed second by /docker-entrypoint-initdb.d

BEGIN;

CREATE OR REPLACE VIEW v_inventory_master_summary AS
SELECT
  w.category::varchar(32) AS category,
  COUNT(*)::int AS sku_count,
  COALESCE(SUM(w.stock_qty), 0)::int AS total_units,
  ROUND(COALESCE(SUM(w.stock_qty * w.unit_cost), 0), 2)::numeric(14, 2) AS cost_valuation,
  ROUND(COALESCE(SUM(w.stock_qty * w.selling_price), 0), 2)::numeric(14, 2) AS retail_valuation,
  COUNT(*) FILTER (WHERE w.stock_qty <= w.reorder_level)::int AS low_stock_count
FROM wines w
WHERE w.is_active = TRUE
GROUP BY w.category;

CREATE OR REPLACE VIEW v_supplier_inflow_analysis AS
SELECT
  TO_CHAR(pr.received_date, 'YYYY-MM')::text AS month,
  s.id::int AS supplier_id,
  s.supplier_code::varchar(64) AS supplier_code,
  s.supplier_name::varchar(255) AS supplier_name,
  COUNT(DISTINCT pr.id)::int AS receipt_count,
  COALESCE(SUM(pri.received_qty), 0)::int AS total_units_received,
  ROUND(COALESCE(SUM(pri.received_qty * pri.unit_cost), 0), 2)::numeric(14, 2) AS total_expenditure
FROM purchase_receipts pr
JOIN purchase_receipt_items pri ON pri.purchase_receipt_id = pr.id
JOIN suppliers s ON s.id = pr.supplier_id
GROUP BY TO_CHAR(pr.received_date, 'YYYY-MM'), s.id, s.supplier_code, s.supplier_name;

CREATE OR REPLACE VIEW v_daily_sales_outflow AS
SELECT
  DATE(si.sold_at AT TIME ZONE 'UTC')::date AS sale_date,
  sii.sku::varchar(64) AS sku,
  w.wine_name::varchar(255) AS wine_name,
  w.category::varchar(32) AS category,
  COALESCE(SUM(sii.qty), 0)::int AS units_sold,
  ROUND(COALESCE(SUM(sii.line_total), 0), 2)::numeric(14, 2) AS revenue,
  ROUND(COALESCE(SUM(sii.qty * sii.unit_cost_at_sale), 0), 2)::numeric(14, 2) AS cogs,
  ROUND(COALESCE(SUM(sii.line_total - sii.qty * sii.unit_cost_at_sale), 0), 2)::numeric(14, 2) AS gross_margin
FROM sales_invoices si
JOIN sales_invoice_items sii ON sii.sales_invoice_id = si.id
JOIN wines w ON w.sku = sii.sku
WHERE si.payment_status <> 'REFUNDED'
GROUP BY DATE(si.sold_at AT TIME ZONE 'UTC'), sii.sku, w.wine_name, w.category;

COMMIT;
