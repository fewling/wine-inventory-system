-- PostgreSQL 16 Deterministic 90-Day Seed for Wine Inventory System
-- Executed third by /docker-entrypoint-initdb.d
-- 100% deterministic (NO RANDOM()), relative to CURRENT_DATE, idempotent.

BEGIN;

-- 1. Suppliers (4 records)
INSERT INTO suppliers (supplier_code, supplier_name, contact_email, default_lead_time_days)
VALUES
  ('SUP-001', 'Bordeaux Fine Imports', 'orders@bordeaux-imports.example', 10),
  ('SUP-002', 'Napa Valley Vintners', 'supply@napavintners.example', 7),
  ('SUP-003', 'Champagne House Direct', 'export@champagnedirect.example', 14),
  ('SUP-004', 'Tuscany & Provence Estates', 'trade@tuscanyprovence.example', 5)
ON CONFLICT (supplier_code) DO NOTHING;

-- 2. Wines (12 records across Red, White, Sparkling, Rose)
INSERT INTO wines (sku, wine_name, vintage_year, region, category, unit_cost, selling_price, stock_qty, reorder_level, lead_time_days, is_active)
VALUES
  ('WINE-RED-001', 'Chateau Margaux Reserve', 2019, 'Bordeaux', 'Red', 65.0000, 120.00, 2, 15, 10, TRUE),
  ('WINE-RED-002', 'Caymus Cabernet Sauvignon', 2021, 'Napa Valley', 'Red', 52.0000, 95.00, 24, 12, 7, TRUE),
  ('WINE-RED-003', 'Barolo Monfortino', 2018, 'Piedmont', 'Red', 78.0000, 145.00, 38, 10, 10, TRUE),
  ('WINE-WHT-001', 'Chablis Premier Cru', 2022, 'Burgundy', 'White', 28.0000, 55.00, 45, 12, 7, TRUE),
  ('WINE-WHT-002', 'Cloudy Bay Sauvignon Blanc', 2023, 'Marlborough', 'White', 19.5000, 38.00, 52, 15, 7, TRUE),
  ('WINE-WHT-003', 'Alsace Gewurztraminer Grand Cru', 2020, 'Alsace', 'White', 30.0000, 58.00, 85, 10, 7, TRUE),
  ('WINE-SPK-001', 'Dom Perignon Vintage Brut', 2015, 'Champagne', 'Sparkling', 140.0000, 260.00, 4, 12, 14, TRUE),
  ('WINE-SPK-002', 'Veuve Clicquot Yellow Label', 2021, 'Champagne', 'Sparkling', 38.0000, 72.00, 40, 12, 10, TRUE),
  ('WINE-SPK-003', 'Franciacorta Satèn Brut', 2020, 'Lombardy', 'Sparkling', 26.0000, 52.00, 36, 10, 7, TRUE),
  ('WINE-ROS-001', 'Whispering Angel Cotes de Provence', 2023, 'Provence', 'Rose', 16.0000, 32.00, 48, 14, 5, TRUE),
  ('WINE-ROS-002', 'Miraval Rose', 2023, 'Provence', 'Rose', 18.0000, 36.00, 42, 12, 5, TRUE),
  ('WINE-ROS-003', 'Bandol Rose Cuvee Speciale', 2023, 'Provence', 'Rose', 22.0000, 44.00, 60, 10, 5, TRUE)
ON CONFLICT (sku) DO NOTHING;

-- 3. Historical Purchase Orders (7 completed POs spread across last 3 calendar months & all 4 suppliers)
INSERT INTO purchase_orders (po_number, supplier_id, status, order_date, expected_date, total_cost, created_by, notes)
VALUES
  ('PO-2026-0001', (SELECT id FROM suppliers WHERE supplier_code = 'SUP-001'), 'COMPLETED', CURRENT_DATE - 80, CURRENT_DATE - 70, 5460.00, 'BUYER', 'Q3 Bordeaux allocation'),
  ('PO-2026-0002', (SELECT id FROM suppliers WHERE supplier_code = 'SUP-003'), 'COMPLETED', CURRENT_DATE - 66, CURRENT_DATE - 52, 6100.00, 'BUYER', 'Champagne autumn replenishment'),
  ('PO-2026-0003', (SELECT id FROM suppliers WHERE supplier_code = 'SUP-001'), 'COMPLETED', CURRENT_DATE - 60, CURRENT_DATE - 50, 2290.00, 'ADMIN', 'White wine cellar restock'),
  ('PO-2026-0004', (SELECT id FROM suppliers WHERE supplier_code = 'SUP-002'), 'COMPLETED', CURRENT_DATE - 50, CURRENT_DATE - 43, 6100.00, 'BUYER', 'Napa & specialty restock'),
  ('PO-2026-0005', (SELECT id FROM suppliers WHERE supplier_code = 'SUP-004'), 'COMPLETED', CURRENT_DATE - 40, CURRENT_DATE - 35, 1790.00, 'BUYER', 'Provence rose estate shipment'),
  ('PO-2026-0006', (SELECT id FROM suppliers WHERE supplier_code = 'SUP-003'), 'COMPLETED', CURRENT_DATE - 30, CURRENT_DATE - 16, 5240.00, 'BUYER', 'Sparkling holiday preparation'),
  ('PO-2026-0007', (SELECT id FROM suppliers WHERE supplier_code = 'SUP-001'), 'COMPLETED', CURRENT_DATE - 16, CURRENT_DATE - 6, 2530.00, 'ADMIN', 'Emergency Bordeaux & Chablis restock')
ON CONFLICT (po_number) DO NOTHING;

INSERT INTO purchase_order_items (purchase_order_id, sku, ordered_qty, received_qty, unit_cost)
VALUES
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0001'), 'WINE-RED-001', 84, 84, 65.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0002'), 'WINE-SPK-001', 30, 30, 140.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0002'), 'WINE-SPK-002', 50, 50, 38.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0003'), 'WINE-WHT-001', 40, 40, 28.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0003'), 'WINE-WHT-002', 60, 60, 19.5000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0004'), 'WINE-RED-002', 40, 40, 52.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0004'), 'WINE-RED-003', 40, 40, 78.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0004'), 'WINE-WHT-003', 30, 30, 30.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0005'), 'WINE-ROS-001', 45, 45, 16.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0005'), 'WINE-ROS-002', 35, 35, 18.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0005'), 'WINE-ROS-003', 20, 20, 22.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0006'), 'WINE-SPK-001', 30, 30, 140.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0006'), 'WINE-SPK-003', 40, 40, 26.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0007'), 'WINE-RED-001', 26, 26, 65.0000),
  ((SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0007'), 'WINE-WHT-001', 30, 30, 28.0000)
ON CONFLICT (purchase_order_id, sku) DO NOTHING;

-- 4. Historical Purchase Receipts / GRNs (7 GRNs across last 3 calendar months)
INSERT INTO purchase_receipts (grn_number, purchase_order_id, supplier_id, received_date, total_received_cost, notes, created_by)
VALUES
  ('GRN-2026-0001', (SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0001'), (SELECT id FROM suppliers WHERE supplier_code = 'SUP-001'), CURRENT_DATE - 75, 5460.00, 'Full receipt for PO-2026-0001', 'BUYER'),
  ('GRN-2026-0002', (SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0002'), (SELECT id FROM suppliers WHERE supplier_code = 'SUP-003'), CURRENT_DATE - 60, 6100.00, 'Full receipt for PO-2026-0002', 'BUYER'),
  ('GRN-2026-0003', (SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0003'), (SELECT id FROM suppliers WHERE supplier_code = 'SUP-001'), CURRENT_DATE - 55, 2290.00, 'Full receipt for PO-2026-0003', 'ADMIN'),
  ('GRN-2026-0004', (SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0004'), (SELECT id FROM suppliers WHERE supplier_code = 'SUP-002'), CURRENT_DATE - 45, 6100.00, 'Full receipt for PO-2026-0004', 'BUYER'),
  ('GRN-2026-0005', (SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0005'), (SELECT id FROM suppliers WHERE supplier_code = 'SUP-004'), CURRENT_DATE - 35, 1790.00, 'Full receipt for PO-2026-0005', 'BUYER'),
  ('GRN-2026-0006', (SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0006'), (SELECT id FROM suppliers WHERE supplier_code = 'SUP-003'), CURRENT_DATE - 25, 5240.00, 'Full receipt for PO-2026-0006', 'BUYER'),
  ('GRN-2026-0007', (SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-0007'), (SELECT id FROM suppliers WHERE supplier_code = 'SUP-001'), CURRENT_DATE - 12, 2530.00, 'Restock receipt after stockout window', 'ADMIN')
ON CONFLICT (grn_number) DO NOTHING;

INSERT INTO purchase_receipt_items (purchase_receipt_id, sku, received_qty, unit_cost, wac_before, wac_after)
SELECT
  pr.id,
  poi.sku,
  poi.received_qty,
  poi.unit_cost,
  poi.unit_cost,
  poi.unit_cost
FROM purchase_receipts pr
JOIN purchase_order_items poi ON poi.purchase_order_id = pr.purchase_order_id
WHERE NOT EXISTS (
  SELECT 1 FROM purchase_receipt_items pri
  WHERE pri.purchase_receipt_id = pr.id AND pri.sku = poi.sku
);

-- 5. Deterministic 90-Day Sales Invoices (CURRENT_DATE - 89 .. CURRENT_DATE - 1)
INSERT INTO sales_invoices (invoice_number, customer_id, payment_status, total_amount, sold_at, created_by)
SELECT
  'INV-2026-' || LPAD((90 - d)::text, 4, '0'),
  CASE (d % 4)
    WHEN 0 THEN 'CUST-WALKIN'
    WHEN 1 THEN 'CUST-BISTRO-01'
    WHEN 2 THEN 'CUST-HOTEL-02'
    ELSE 'CUST-CLUB-03'
  END,
  'PAID',
  0.00,
  ((CURRENT_DATE - d)::timestamp AT TIME ZONE 'UTC') + INTERVAL '18 hours',
  'CASHIER'
FROM generate_series(89, 1, -1) AS d
ON CONFLICT (invoice_number) DO NOTHING;

-- 6. Deterministic Sales Invoice Line Items
WITH daily_plan AS (
  SELECT
    d,
    'INV-2026-' || LPAD((90 - d)::text, 4, '0') AS invoice_number,
    v.sku,
    v.qty
  FROM generate_series(89, 1, -1) AS d
  CROSS JOIN LATERAL (
    VALUES
      -- WINE-RED-001: 2/day active, 0 on -17..-13 (hits qty_after=0 on -18 and stays 0 through -13 -> 6 stockout days) -> 168 bottles total
      ('WINE-RED-001', CASE WHEN d BETWEEN 13 AND 17 THEN 0 ELSE 2 END),
      -- WINE-RED-002: 1 every 2 days (-89..-3), 0 on -2, 18-bottle anomaly spike on -1 -> 62 bottles total
      ('WINE-RED-002', CASE WHEN d = 1 THEN 18 WHEN d = 2 THEN 0 WHEN d % 2 = 1 THEN 1 ELSE 0 END),
      -- WINE-RED-003: steady 1 every 2 days -> 45 bottles
      ('WINE-RED-003', CASE WHEN d % 2 = 1 THEN 1 ELSE 0 END),
      -- WINE-WHT-001: steady 1 every day -> 89 bottles
      ('WINE-WHT-001', 1),
      -- WINE-WHT-002: steady 2 out of 3 days -> 60 bottles
      ('WINE-WHT-002', CASE WHEN d % 3 IN (1, 2) THEN 1 ELSE 0 END),
      -- WINE-WHT-003: slow mover, only 2 bottles in 90 days
      ('WINE-WHT-003', CASE WHEN d IN (70, 30) THEN 1 ELSE 0 END),
      -- WINE-SPK-001: ~1.2/day (2 every 5th day, 1 otherwise) -> 106 bottles
      ('WINE-SPK-001', CASE WHEN d % 5 = 0 THEN 2 ELSE 1 END),
      -- WINE-SPK-002: steady 2 out of 3 days -> 60 bottles
      ('WINE-SPK-002', CASE WHEN d % 3 IN (1, 2) THEN 1 ELSE 0 END),
      -- WINE-SPK-003: steady 1 every 2 days -> 44 bottles
      ('WINE-SPK-003', CASE WHEN d % 2 = 0 THEN 1 ELSE 0 END),
      -- WINE-ROS-001: steady 1 every 2 days -> 45 bottles
      ('WINE-ROS-001', CASE WHEN d % 2 = 1 THEN 1 ELSE 0 END),
      -- WINE-ROS-002: steady 1 every 3 days -> 30 bottles
      ('WINE-ROS-002', CASE WHEN d % 3 = 1 THEN 1 ELSE 0 END),
      -- WINE-ROS-003: slow mover, only 1 bottle in 90 days
      ('WINE-ROS-003', CASE WHEN d = 50 THEN 1 ELSE 0 END)
  ) AS v(sku, qty)
  WHERE v.qty > 0
)
INSERT INTO sales_invoice_items (sales_invoice_id, sku, qty, selling_price, unit_cost_at_sale, line_total)
SELECT
  si.id,
  dp.sku,
  dp.qty,
  w.selling_price,
  w.unit_cost,
  ROUND((dp.qty * w.selling_price)::numeric, 2)
FROM daily_plan dp
JOIN sales_invoices si ON si.invoice_number = dp.invoice_number
JOIN wines w ON w.sku = dp.sku
WHERE NOT EXISTS (
  SELECT 1 FROM sales_invoice_items sii
  WHERE sii.sales_invoice_id = si.id AND sii.sku = dp.sku
);

-- Update invoice totals from seeded line items
UPDATE sales_invoices si
SET total_amount = COALESCE((
  SELECT ROUND(SUM(sii.line_total), 2)
  FROM sales_invoice_items sii
  WHERE sii.sales_invoice_id = si.id
), 0.00)
WHERE si.invoice_number BETWEEN 'INV-2026-0001' AND 'INV-2026-0089'
  AND si.total_amount = 0.00;

-- 7. Mathematically Consistent Stock Ledger Entries (OPENING + PURCHASE_RECEIPT + POS_INVOICE)
WITH opening_balances(sku, qty) AS (
  VALUES
    ('WINE-RED-001', 60),
    ('WINE-RED-002', 46),
    ('WINE-RED-003', 43),
    ('WINE-WHT-001', 64),
    ('WINE-WHT-002', 52),
    ('WINE-WHT-003', 57),
    ('WINE-SPK-001', 50),
    ('WINE-SPK-002', 50),
    ('WINE-SPK-003', 40),
    ('WINE-ROS-001', 48),
    ('WINE-ROS-002', 37),
    ('WINE-ROS-003', 41)
),
raw_movements AS (
  -- Opening balance before the 90-day lookback window
  SELECT
    ob.sku,
    'OPENING'::varchar(32) AS voucher_type,
    'OPEN-2026-0001'::varchar(64) AS voucher_no,
    ob.qty AS qty_delta,
    w.unit_cost AS unit_cost,
    w.unit_cost AS valuation_rate_after,
    ((CURRENT_DATE - 95)::timestamp AT TIME ZONE 'UTC') + INTERVAL '00:00:00' AS posting_at,
    1 AS sort_ord
  FROM opening_balances ob
  JOIN wines w ON w.sku = ob.sku

  UNION ALL

  -- Historical Purchase Receipts at 08:00 UTC
  SELECT
    pri.sku,
    'PURCHASE_RECEIPT'::varchar(32) AS voucher_type,
    pr.grn_number AS voucher_no,
    pri.received_qty AS qty_delta,
    pri.unit_cost AS unit_cost,
    pri.wac_after AS valuation_rate_after,
    (pr.received_date::timestamp AT TIME ZONE 'UTC') + INTERVAL '08 hours' AS posting_at,
    2 AS sort_ord
  FROM purchase_receipts pr
  JOIN purchase_receipt_items pri ON pri.purchase_receipt_id = pr.id
  WHERE pr.grn_number BETWEEN 'GRN-2026-0001' AND 'GRN-2026-0007'

  UNION ALL

  -- Historical POS Invoices at 18:00 UTC
  SELECT
    sii.sku,
    'POS_INVOICE'::varchar(32) AS voucher_type,
    si.invoice_number AS voucher_no,
    -sii.qty AS qty_delta,
    sii.unit_cost_at_sale AS unit_cost,
    sii.unit_cost_at_sale AS valuation_rate_after,
    si.sold_at AS posting_at,
    3 AS sort_ord
  FROM sales_invoices si
  JOIN sales_invoice_items sii ON sii.sales_invoice_id = si.id
  WHERE si.invoice_number BETWEEN 'INV-2026-0001' AND 'INV-2026-0089'
),
ledger_with_balance AS (
  SELECT
    sku,
    voucher_type,
    voucher_no,
    qty_delta,
    SUM(qty_delta) OVER (PARTITION BY sku ORDER BY posting_at, sort_ord, voucher_no)::int AS qty_after,
    unit_cost,
    valuation_rate_after,
    posting_at
  FROM raw_movements
)
INSERT INTO stock_ledger_entries (sku, voucher_type, voucher_no, qty_delta, qty_after, unit_cost, valuation_rate_after, posting_at)
SELECT
  sku,
  voucher_type,
  voucher_no,
  qty_delta,
  qty_after,
  unit_cost,
  valuation_rate_after,
  posting_at
FROM ledger_with_balance
ON CONFLICT (voucher_type, voucher_no, sku) DO NOTHING;

-- 8. Align all SERIAL sequences and race-free document numbering sequences
SELECT setval(pg_get_serial_sequence('wines', 'id'), COALESCE((SELECT MAX(id) FROM wines), 1), EXISTS (SELECT 1 FROM wines));
SELECT setval(pg_get_serial_sequence('suppliers', 'id'), COALESCE((SELECT MAX(id) FROM suppliers), 1), EXISTS (SELECT 1 FROM suppliers));
SELECT setval(pg_get_serial_sequence('purchase_orders', 'id'), COALESCE((SELECT MAX(id) FROM purchase_orders), 1), EXISTS (SELECT 1 FROM purchase_orders));
SELECT setval(pg_get_serial_sequence('purchase_order_items', 'id'), COALESCE((SELECT MAX(id) FROM purchase_order_items), 1), EXISTS (SELECT 1 FROM purchase_order_items));
SELECT setval(pg_get_serial_sequence('purchase_receipts', 'id'), COALESCE((SELECT MAX(id) FROM purchase_receipts), 1), EXISTS (SELECT 1 FROM purchase_receipts));
SELECT setval(pg_get_serial_sequence('purchase_receipt_items', 'id'), COALESCE((SELECT MAX(id) FROM purchase_receipt_items), 1), EXISTS (SELECT 1 FROM purchase_receipt_items));
SELECT setval(pg_get_serial_sequence('sales_invoices', 'id'), COALESCE((SELECT MAX(id) FROM sales_invoices), 1), EXISTS (SELECT 1 FROM sales_invoices));
SELECT setval(pg_get_serial_sequence('sales_invoice_items', 'id'), COALESCE((SELECT MAX(id) FROM sales_invoice_items), 1), EXISTS (SELECT 1 FROM sales_invoice_items));
SELECT setval(pg_get_serial_sequence('stock_ledger_entries', 'id'), COALESCE((SELECT MAX(id) FROM stock_ledger_entries), 1), EXISTS (SELECT 1 FROM stock_ledger_entries));
SELECT setval(pg_get_serial_sequence('ai_insights_snapshots', 'id'), COALESCE((SELECT MAX(id) FROM ai_insights_snapshots), 1), EXISTS (SELECT 1 FROM ai_insights_snapshots));

SELECT setval('po_seq', GREATEST((SELECT last_value FROM po_seq), 1000), true);
SELECT setval('grn_seq', GREATEST((SELECT last_value FROM grn_seq), 1000), true);
SELECT setval('inv_seq', GREATEST((SELECT last_value FROM inv_seq), 1000), true);

COMMIT;
