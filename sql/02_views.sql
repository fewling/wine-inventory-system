-- ============================================================================
-- PostgreSQL Reporting Views (Aligned with Operational Reporting Requirements)
-- ============================================================================

-- 1. Module 1: Inventory Master Summary by Category
CREATE OR REPLACE VIEW v_inventory_master_summary AS
SELECT
    category,
    COUNT(*) FILTER (WHERE is_active) AS active_skus,
    COALESCE(SUM(current_stock) FILTER (WHERE is_active), 0) AS total_bottles,
    COALESCE(SUM(current_stock * unit_cost) FILTER (WHERE is_active), 0)::NUMERIC(14,2) AS cost_valuation,
    COALESCE(SUM(current_stock * selling_price) FILTER (WHERE is_active), 0)::NUMERIC(14,2) AS retail_valuation,
    COUNT(*) FILTER (WHERE is_active AND current_stock <= reorder_level) AS low_stock_skus
FROM wines
GROUP BY category
ORDER BY cost_valuation DESC;

-- 2. Module 2: Supplier Inflow & Cost Analysis (Monthly Procurement)
CREATE OR REPLACE VIEW v_supplier_inflow_monthly AS
SELECT
    TO_CHAR(DATE_TRUNC('month', g.receiving_date), 'YYYY-MM') AS month,
    s.id AS supplier_id,
    s.supplier_code,
    s.name AS supplier_name,
    s.country,
    COUNT(g.id) AS grn_count,
    COALESCE(SUM(g.total_units_received), 0) AS total_units_received,
    COALESCE(SUM(g.total_received_cost), 0)::NUMERIC(14,2) AS total_expenditure
FROM goods_received_notes g
JOIN suppliers s ON s.id = g.supplier_id
GROUP BY DATE_TRUNC('month', g.receiving_date), s.id, s.supplier_code, s.name, s.country
ORDER BY month DESC, total_expenditure DESC;

-- 3. Module 3: Daily Sales & Stock Outflow by Category
CREATE OR REPLACE VIEW v_daily_sales_outflow AS
SELECT
    DATE(so.transaction_timestamp) AS sale_date,
    w.category,
    COUNT(DISTINCT so.id) AS order_count,
    COALESCE(SUM(soi.quantity), 0) AS units_sold,
    COALESCE(SUM(soi.line_total), 0)::NUMERIC(14,2) AS revenue
FROM sales_orders so
JOIN sales_order_items soi ON soi.sales_order_id = so.id
JOIN wines w ON w.id = soi.wine_id
WHERE so.payment_status <> 'REFUNDED'
GROUP BY DATE(so.transaction_timestamp), w.category
ORDER BY sale_date DESC, revenue DESC;
