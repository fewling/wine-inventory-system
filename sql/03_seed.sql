-- ============================================================================
-- Realistic 90-Day Wine Inventory Seed Data
-- Includes: fast-moving low-stock SKUs, 1 zero-stock censored SKU,
--           3 slow-moving SKUs, and a recent sales spike anomaly.
-- ============================================================================

INSERT INTO suppliers (supplier_code, name, contact_email, country, default_lead_time_days) VALUES
('SUP-FR-01', 'Bordeaux Grand Cru Imports', 'orders@bordeauxgrandcru.fr', 'France', 10),
('SUP-IT-02', 'Toscana Fine Vintages', 'supply@toscanavintages.it', 'Italy', 8),
('SUP-AU-03', 'Barossa Cellar Direct', 'trade@barossacellar.au', 'Australia', 6),
('SUP-NZ-04', 'Marlborough Estate Distributors', 'export@marlboroughestate.nz', 'New Zealand', 5),
('SUP-US-05', 'Napa Valley Vintners Co.', 'wholesale@napavintners.us', 'USA', 9)
ON CONFLICT (supplier_code) DO NOTHING;

INSERT INTO customers (customer_code, name, email, segment) VALUES
('CUST-001', 'Harbourview Fine Dining', 'sommelier@harbourview.hk', 'Restaurant'),
('CUST-002', 'Kowloon Private Cellar Club', 'concierge@kpcclub.hk', 'VIP'),
('CUST-003', 'Central Gourmet Bistro', 'purchasing@centralbistro.hk', 'Restaurant'),
('CUST-004', 'Walk-In POS Retail', 'pos@gourmetgrouping.hk', 'Retail'),
('CUST-005', 'Pacific Hospitality Group', 'procurement@pacifichosp.hk', 'Wholesale')
ON CONFLICT (customer_code) DO NOTHING;

-- 16 Wines across Red, White, Sparkling, Rose
INSERT INTO wines (sku, wine_name, vintage_year, region, category, unit_cost, selling_price, reorder_level, preferred_supplier_id, lead_time_days) VALUES
('WINE-RED-001', 'Chateau Margaux Pavillon Rouge', 2018, 'Bordeaux, France', 'Red', 145.00, 235.00, 15, 1, 10),
('WINE-RED-002', 'Penfolds Grange Shiraz', 2018, 'Barossa Valley, Australia', 'Red', 380.00, 560.00, 10, 3, 6),
('WINE-RED-003', 'Antinori Tignanello', 2020, 'Tuscany, Italy', 'Red', 92.00, 158.00, 18, 2, 8),
('WINE-RED-004', 'Opus One Proprietary Red', 2019, 'Napa Valley, USA', 'Red', 240.00, 385.00, 12, 5, 9),
('WINE-RED-005', 'Barolo Riserva Monfortino (Slow)', 2015, 'Piedmont, Italy', 'Red', 290.00, 440.00, 6, 2, 12),
('WINE-WHT-001', 'Cloudy Bay Sauvignon Blanc', 2023, 'Marlborough, New Zealand', 'White', 21.00, 42.00, 24, 4, 5),
('WINE-WHT-002', 'Domaine Leflaive Puligny-Montrachet', 2021, 'Burgundy, France', 'White', 110.00, 185.00, 12, 1, 10),
('WINE-WHT-003', 'Santa Margherita Pinot Grigio', 2023, 'Alto Adige, Italy', 'White', 16.50, 34.00, 20, 2, 8),
('WINE-WHT-004', 'Far Niente Chardonnay', 2022, 'Napa Valley, USA', 'White', 46.00, 82.00, 14, 5, 9),
('WINE-WHT-005', 'Alsace Gewurztraminer Grand Cru (Slow)', 2019, 'Alsace, France', 'White', 38.00, 68.00, 8, 1, 10),
('WINE-SPK-001', 'Veuve Clicquot Yellow Label Brut', 2021, 'Champagne, France', 'Sparkling', 42.00, 78.00, 25, 1, 10),
('WINE-SPK-002', 'Franciacorta Cuvee Prestige Brut', 2020, 'Lombardy, Italy', 'Sparkling', 28.00, 56.00, 16, 2, 8),
('WINE-SPK-003', 'Dom Perignon Vintage Brut', 2013, 'Champagne, France', 'Sparkling', 175.00, 295.00, 10, 1, 10),
('WINE-ROS-001', 'Whispering Angel Cotes de Provence', 2023, 'Provence, France', 'Rose', 17.00, 36.00, 22, 1, 10),
('WINE-ROS-002', 'Miraval Cotes de Provence Rose', 2023, 'Provence, France', 'Rose', 19.50, 40.00, 18, 1, 10),
('WINE-ROS-003', 'Tavel Dry Rose Reserve (Slow)', 2021, 'Rhone Valley, France', 'Rose', 24.00, 46.00, 8, 1, 10)
ON CONFLICT (sku) DO NOTHING;

-- ============================================================================
-- Seed 90 Days of Procurement (POs + GRNs + INFLOW Stock Movements)
-- ============================================================================
DO $$
DECLARE
    v_po_id INT;
    v_w RECORD;
    v_qty INT;
    v_month_offset INT;
    v_po_num TEXT;
    v_grn_num TEXT;
    v_date DATE;
BEGIN
    -- Create 3 monthly procurement waves (75 days ago, 45 days ago, 15 days ago)
    FOR v_month_offset IN 1..3 LOOP
        v_date := CURRENT_DATE - (90 - v_month_offset * 25);
        FOR v_w IN SELECT id, sku, unit_cost, preferred_supplier_id FROM wines ORDER BY id LOOP
            v_qty := CASE
                WHEN v_w.sku IN ('WINE-WHT-001', 'WINE-SPK-001', 'WINE-ROS-001') THEN 42
                WHEN v_w.sku IN ('WINE-RED-001', 'WINE-RED-003', 'WINE-WHT-003', 'WINE-ROS-002') THEN 28
                WHEN v_w.sku = 'WINE-SPK-003' THEN 8
                WHEN v_w.sku LIKE '%-005' OR v_w.sku = 'WINE-ROS-003' THEN 18
                ELSE 22
            END;

            v_po_num := 'PO-2026-' || LPAD((v_month_offset * 100 + v_w.id)::TEXT, 4, '0');
            v_grn_num := 'GRN-2026-' || LPAD((v_month_offset * 100 + v_w.id)::TEXT, 4, '0');

            INSERT INTO purchase_orders (po_number, supplier_id, status, order_date, expected_date, total_cost, created_by, notes)
            VALUES (v_po_num, v_w.preferred_supplier_id, 'RECEIVED', v_date - 5, v_date, v_qty * v_w.unit_cost, 'USER:buyer', 'Seeded monthly replenishment')
            RETURNING id INTO v_po_id;

            INSERT INTO purchase_order_items (purchase_order_id, wine_id, quantity_ordered, quantity_received, unit_purchase_cost)
            VALUES (v_po_id, v_w.id, v_qty, v_qty, v_w.unit_cost);

            INSERT INTO goods_received_notes (grn_number, purchase_order_id, supplier_id, receiving_date, total_units_received, total_received_cost, received_by, line_items)
            VALUES (
                v_grn_num, v_po_id, v_w.preferred_supplier_id, v_date, v_qty, v_qty * v_w.unit_cost, 'USER:buyer',
                jsonb_build_array(jsonb_build_object('sku', v_w.sku, 'quantity_received', v_qty, 'unit_cost', v_w.unit_cost))
            );

            INSERT INTO stock_movements (wine_id, movement_type, quantity_delta, unit_cost_snapshot, reference_type, reference_id, actor, created_at)
            VALUES (v_w.id, 'INFLOW', v_qty, v_w.unit_cost, 'GRN', v_grn_num, 'USER:buyer', v_date::TIMESTAMPTZ + INTERVAL '10 hours');
        END LOOP;
    END LOOP;
END $$;

-- ============================================================================
-- Seed 90 Days of POS Sales Orders + OUTFLOW Stock Movements
-- ============================================================================
DO $$
DECLARE
    v_day INT;
    v_sale_ts TIMESTAMPTZ;
    v_so_id INT;
    v_cust_id INT;
    v_order_seq INT := 1;
    v_w RECORD;
    v_qty INT;
    v_avail INT;
BEGIN
    FOR v_day IN REVERSE 85..0 LOOP
        v_sale_ts := (CURRENT_DATE - v_day)::TIMESTAMPTZ + INTERVAL '14 hours' + ((v_day % 6) || ' hours')::INTERVAL;

        -- Fast movers sell nearly every 1-2 days
        FOR v_w IN
            SELECT id, sku, selling_price FROM wines
            WHERE sku IN ('WINE-WHT-001', 'WINE-SPK-001', 'WINE-ROS-001', 'WINE-RED-001', 'WINE-RED-003', 'WINE-WHT-003', 'WINE-ROS-002', 'WINE-RED-002', 'WINE-RED-004', 'WINE-WHT-002', 'WINE-WHT-004', 'WINE-SPK-002', 'WINE-SPK-003')
            ORDER BY id
        LOOP
            v_qty := 0;
            IF v_w.sku IN ('WINE-WHT-001', 'WINE-SPK-001') AND (v_day % 2 = 0) THEN
                v_qty := 3;
            ELSIF v_w.sku = 'WINE-ROS-001' AND (v_day % 2 = 1) THEN
                v_qty := 2;
            ELSIF v_w.sku IN ('WINE-RED-001', 'WINE-RED-003') AND (v_day % 3 = 0) THEN
                v_qty := 3;
            ELSIF v_w.sku = 'WINE-SPK-003' AND (v_day % 3 = 0) THEN
                v_qty := 2; -- Will intentionally drive Dom Perignon to 0 stock (censored demand!)
            ELSIF v_w.sku = 'WINE-RED-002' AND (v_day % 5 = 0) THEN
                v_qty := 1;
            ELSIF v_w.sku IN ('WINE-WHT-003', 'WINE-ROS-002', 'WINE-RED-004', 'WINE-WHT-002', 'WINE-WHT-004', 'WINE-SPK-002') AND (v_day % 4 = 0) THEN
                v_qty := 2;
            END IF;

            -- Deliberate Sales Anomaly Spike: Penfolds Grange (WINE-RED-002) huge VIP event order 2 days ago
            IF v_w.sku = 'WINE-RED-002' AND v_day = 2 THEN
                v_qty := 14;
            END IF;

            -- Deliberate Sales Anomaly Spike: Veuve Clicquot (WINE-SPK-001) holiday surge yesterday
            IF v_w.sku = 'WINE-SPK-001' AND v_day = 1 THEN
                v_qty := 12;
            END IF;

            IF v_qty > 0 THEN
                SELECT current_stock INTO v_avail FROM wines WHERE id = v_w.id;
                IF v_avail >= v_qty THEN
                    v_cust_id := 1 + ((v_order_seq + v_w.id) % 5);
                    INSERT INTO sales_orders (order_number, receipt_number, customer_id, payment_status, payment_method, total_amount, transaction_timestamp, created_by)
                    VALUES (
                        'SO-2026-' || LPAD(v_order_seq::TEXT, 5, '0'),
                        'RCPT-2026-' || LPAD(v_order_seq::TEXT, 5, '0'),
                        v_cust_id,
                        'PAID',
                        CASE WHEN v_cust_id = 4 THEN 'CARD' ELSE 'INVOICE' END,
                        v_qty * v_w.selling_price,
                        v_sale_ts,
                        'USER:cashier'
                    )
                    RETURNING id INTO v_so_id;

                    INSERT INTO sales_order_items (sales_order_id, wine_id, quantity, unit_selling_price)
                    VALUES (v_so_id, v_w.id, v_qty, v_w.selling_price);

                    INSERT INTO stock_movements (wine_id, movement_type, quantity_delta, unit_cost_snapshot, reference_type, reference_id, actor, created_at)
                    VALUES (v_w.id, 'OUTFLOW', -v_qty, v_w.selling_price, 'SALE', 'SO-2026-' || LPAD(v_order_seq::TEXT, 5, '0'), 'USER:cashier', v_sale_ts);

                    v_order_seq := v_order_seq + 1;
                END IF;
            END IF;
        END LOOP;
    END LOOP;

    -- Slow movers: only 1 tiny sale 60 days ago so AI clearly flags them as slow-moving
    FOR v_w IN SELECT id, selling_price FROM wines WHERE sku IN ('WINE-RED-005', 'WINE-WHT-005') LOOP
        v_sale_ts := (CURRENT_DATE - 62)::TIMESTAMPTZ + INTERVAL '15 hours';
        INSERT INTO sales_orders (order_number, receipt_number, customer_id, payment_status, payment_method, total_amount, transaction_timestamp, created_by)
        VALUES ('SO-2026-' || LPAD(v_order_seq::TEXT, 5, '0'), 'RCPT-2026-' || LPAD(v_order_seq::TEXT, 5, '0'), 2, 'PAID', 'CARD', v_w.selling_price, v_sale_ts, 'USER:cashier')
        RETURNING id INTO v_so_id;
        INSERT INTO sales_order_items (sales_order_id, wine_id, quantity, unit_selling_price) VALUES (v_so_id, v_w.id, 1, v_w.selling_price);
        INSERT INTO stock_movements (wine_id, movement_type, quantity_delta, unit_cost_snapshot, reference_type, reference_id, actor, created_at)
        VALUES (v_w.id, 'OUTFLOW', -1, v_w.selling_price, 'SALE', 'SO-2026-' || LPAD(v_order_seq::TEXT, 5, '0'), 'USER:cashier', v_sale_ts);
        v_order_seq := v_order_seq + 1;
    END LOOP;
END $$;
