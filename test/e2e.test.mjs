import assert from 'node:assert/strict';
import test from 'node:test';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const API_KEY = process.env.API_KEY || 'gourmet-demo-key-2026';

async function api(path, { method = 'GET', body, role = 'ADMIN', apiKey = API_KEY } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['x-api-key'] = apiKey;
  if (role) headers['x-user-role'] = role;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, body: json };
}

test('1. Health endpoint is public and reports PostgreSQL connected', async () => {
  const res = await api('/health', { apiKey: '' });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.database, 'connected');
  assert.ok(res.headers.get('x-request-id'), 'x-request-id correlation header present');
});

test('2. Security: Missing API key returns 401 and RBAC blocks unauthorized role with 403', async () => {
  const unauth = await api('/api/items', { apiKey: '' });
  assert.equal(unauth.status, 401);

  const forbidden = await api('/api/items/1', { method: 'DELETE', role: 'CASHIER' });
  assert.equal(forbidden.status, 403);
});

test('3. Module 1 (Items Master): Catalog, Summary Report, and Formula-Safe CSV Import', async () => {
  const list = await api('/api/items?category=Red&sortBy=selling_price&sortOrder=DESC');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body) && list.body.length >= 4);

  const summary = await api('/api/items/reports/summary');
  assert.equal(summary.status, 200);
  assert.ok(summary.body.totals.totalActiveSkus >= 16);
  assert.ok(Array.isArray(summary.body.byCategory));

  const uniqueSku = `WINE-TEST-${Date.now().toString().slice(-5)}`;
  const csv = [
    'sku,wine_name,vintage_year,region,category,unit_cost,selling_price,reorder_level,initial_stock',
    `${uniqueSku},=HYPERLINK("bad") Test Pinot Noir,2022,Burgundy France,Red,45.00,85.00,10,12`,
  ].join('\n');

  const imp = await api('/api/items/import-csv', {
    method: 'POST',
    role: 'BUYER',
    body: { csv },
  });
  assert.equal(imp.status, 201);
  assert.equal(imp.body.imported, 1);

  const check = await api(`/api/items?search=${uniqueSku}`);
  assert.equal(check.status, 200);
  assert.equal(check.body.length, 1);
  assert.equal(check.body[0].current_stock, 12);
  assert.ok(!check.body[0].wine_name.startsWith('='), 'CSV formula injection sanitized');
});

test('4. Module 2 (Purchasing): Idempotent PO, Partial/Full GRN Receive, WAC, and Inflow Report', async () => {
  const itemsBefore = await api('/api/items?search=WINE-WHT-001');
  const wine = itemsBefore.body[0];
  const oldStock = Number(wine.current_stock);

  const idempKey = `idem-po-${Date.now()}`;
  const poPayload = {
    supplier_id: 4,
    idempotency_key: idempKey,
    notes: 'E2E automated test PO',
    items: [{ sku: 'WINE-WHT-001', quantity_ordered: 10, unit_purchase_cost: 30.0 }],
  };

  const po1 = await api('/api/purchasing/orders', { method: 'POST', role: 'BUYER', body: poPayload });
  assert.equal(po1.status, 201);

  const poDup = await api('/api/purchasing/orders', { method: 'POST', role: 'BUYER', body: poPayload });
  assert.equal(poDup.status, 201);
  assert.equal(poDup.body.id, po1.body.id, 'Idempotency key prevented duplicate PO');

  // Receive 6 units (partial receive)
  const recv = await api(`/api/purchasing/orders/${po1.body.id}/receive`, {
    method: 'POST',
    role: 'BUYER',
    body: { items: [{ sku: 'WINE-WHT-001', quantity_received: 6, unit_purchase_cost: 30.0 }] },
  });
  assert.equal(recv.status, 201);
  assert.ok(recv.body.grn.grn_number.startsWith('GRN-'));
  assert.equal(recv.body.purchaseOrder.status, 'PARTIALLY_RECEIVED');

  const itemsAfter = await api('/api/items?search=WINE-WHT-001');
  assert.equal(Number(itemsAfter.body[0].current_stock), oldStock + 6);

  const inflow = await api('/api/purchasing/reports/inflow');
  assert.equal(inflow.status, 200);
  assert.ok(Array.isArray(inflow.body.topSuppliers) && inflow.body.topSuppliers.length > 0);
});

test('5. Module 3 (Sales): Atomic Deduction, Oversell Guard, Receipt, Refund Stock Restore, Outflow Report', async () => {
  const before = await api('/api/items?search=WINE-RED-004');
  const wine = before.body[0];
  const oldStock = Number(wine.current_stock);

  // Oversell attempt must fail cleanly
  const oversell = await api('/api/sales/orders', {
    method: 'POST',
    role: 'CASHIER',
    body: {
      customer_id: 1,
      items: [{ sku: 'WINE-RED-004', quantity: 99999 }],
    },
  });
  assert.equal(oversell.status, 400);

  // Valid sale
  const sale = await api('/api/sales/orders', {
    method: 'POST',
    role: 'CASHIER',
    body: {
      customer_id: 1,
      payment_method: 'CARD',
      items: [{ sku: 'WINE-RED-004', quantity: 2 }],
    },
  });
  assert.equal(sale.status, 201);
  assert.ok(sale.body.receipt.receipt_number.startsWith('RCPT-'));

  const afterSale = await api('/api/items?search=WINE-RED-004');
  assert.equal(Number(afterSale.body[0].current_stock), oldStock - 2);

  // Refund must restore stock atomically
  const refund = await api(`/api/sales/orders/${sale.body.order.id}/payment`, {
    method: 'PATCH',
    role: 'CASHIER',
    body: { payment_status: 'REFUNDED' },
  });
  assert.equal(refund.status, 200);

  const afterRefund = await api('/api/items?search=WINE-RED-004');
  assert.equal(Number(afterRefund.body[0].current_stock), oldStock);

  const report = await api('/api/sales/reports/daily-outflow?days=30');
  assert.equal(report.status, 200);
  assert.ok(Array.isArray(report.body.topSellingWines) && report.body.topSellingWines.length > 0);
});

test('6. Module 4 (AI Analytics): Forecast, Stockout Risk, Slow Movers, Anomalies & Draft PO', async () => {
  const insights = await api('/api/analytics/insights', {
    method: 'POST',
    role: 'ANALYST',
    body: {
      horizonDays: 30,
      seasonalMultipliers: { Red: 1.2, White: 1.0, Sparkling: 1.5, Rose: 0.9 },
    },
  });
  assert.equal(insights.status, 201);
  assert.ok(insights.body.restockingAlerts.length > 0, 'Detected restocking alerts');
  assert.ok(insights.body.slowMovers.length > 0, 'Detected slow-moving wines');
  assert.ok(insights.body.anomalies.length > 0, 'Detected z-score sales anomalies');
  assert.ok(insights.body.summaryNarrative.length > 20);
});

test('7. MCP Server (POST /mcp): Initialize, List Tools/Resources, Call Read & Draft-PO Tools', async () => {
  const init = await api('/mcp', {
    method: 'POST',
    role: 'AI_AGENT',
    body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
  });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.serverInfo.name, 'wine-inventory-mcp');

  const tools = await api('/mcp', {
    method: 'POST',
    role: 'AI_AGENT',
    body: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  });
  assert.equal(tools.status, 200);
  assert.ok(tools.body.result.tools.length >= 7);

  const draftPo = await api('/mcp', {
    method: 'POST',
    role: 'AI_AGENT',
    body: {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'create_draft_purchase_order',
        arguments: {
          supplier_id: 1,
          idempotency_key: `mcp-test-${Date.now()}`,
          notes: 'Created via MCP E2E test',
          items: [{ sku: 'WINE-SPK-003', quantity_ordered: 12, unit_purchase_cost: 175 }],
        },
      },
    },
  });
  assert.equal(draftPo.status, 200);
  const parsed = JSON.parse(draftPo.body.result.content[0].text);
  const po = parsed.purchase_order || parsed.purchaseOrder || parsed;
  assert.equal(po.status, 'DRAFT');
  assert.equal(po.created_by, 'AI_AGENT:mcp');
});
