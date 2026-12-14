#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SUPPLIERS = [
  {
    name: 'SUP-001',
    supplier_name: 'Bordeaux Fine Imports',
    supplier_group: 'Wine Importers',
    supplier_type: 'Company',
    email_id: 'orders@bordeaux-imports.example',
    wine_default_lead_time_days: 10,
  },
  {
    name: 'SUP-002',
    supplier_name: 'Napa Valley Vintners',
    supplier_group: 'Wine Importers',
    supplier_type: 'Company',
    email_id: 'supply@napavintners.example',
    wine_default_lead_time_days: 7,
  },
  {
    name: 'SUP-003',
    supplier_name: 'Champagne House Direct',
    supplier_group: 'Wine Importers',
    supplier_type: 'Company',
    email_id: 'export@champagnedirect.example',
    wine_default_lead_time_days: 14,
  },
  {
    name: 'SUP-004',
    supplier_name: 'Tuscany & Provence Estates',
    supplier_group: 'Wine Importers',
    supplier_type: 'Company',
    email_id: 'trade@tuscanyprovence.example',
    wine_default_lead_time_days: 5,
  },
];

export const WINES = [
  {
    item_code: 'WINE-RED-001',
    item_name: 'Chateau Margaux Reserve',
    wine_vintage_year: 2019,
    wine_region: 'Bordeaux',
    wine_category: 'Red',
    valuation_rate: 65.0,
    standard_rate: 120.0,
    wine_reorder_level: 15,
    wine_lead_time_days: 10,
  },
  {
    item_code: 'WINE-RED-002',
    item_name: 'Caymus Cabernet Sauvignon',
    wine_vintage_year: 2021,
    wine_region: 'Napa Valley',
    wine_category: 'Red',
    valuation_rate: 52.0,
    standard_rate: 95.0,
    wine_reorder_level: 12,
    wine_lead_time_days: 7,
  },
  {
    item_code: 'WINE-RED-003',
    item_name: 'Barolo Monfortino',
    wine_vintage_year: 2018,
    wine_region: 'Piedmont',
    wine_category: 'Red',
    valuation_rate: 78.0,
    standard_rate: 145.0,
    wine_reorder_level: 10,
    wine_lead_time_days: 10,
  },
  {
    item_code: 'WINE-WHT-001',
    item_name: 'Chablis Premier Cru',
    wine_vintage_year: 2022,
    wine_region: 'Burgundy',
    wine_category: 'White',
    valuation_rate: 28.0,
    standard_rate: 55.0,
    wine_reorder_level: 12,
    wine_lead_time_days: 7,
  },
  {
    item_code: 'WINE-WHT-002',
    item_name: 'Cloudy Bay Sauvignon Blanc',
    wine_vintage_year: 2023,
    wine_region: 'Marlborough',
    wine_category: 'White',
    valuation_rate: 19.5,
    standard_rate: 38.0,
    wine_reorder_level: 15,
    wine_lead_time_days: 7,
  },
  {
    item_code: 'WINE-WHT-003',
    item_name: 'Alsace Gewurztraminer Grand Cru',
    wine_vintage_year: 2020,
    wine_region: 'Alsace',
    wine_category: 'White',
    valuation_rate: 30.0,
    standard_rate: 58.0,
    wine_reorder_level: 10,
    wine_lead_time_days: 7,
  },
  {
    item_code: 'WINE-SPK-001',
    item_name: 'Dom Perignon Vintage Brut',
    wine_vintage_year: 2015,
    wine_region: 'Champagne',
    wine_category: 'Sparkling',
    valuation_rate: 140.0,
    standard_rate: 260.0,
    wine_reorder_level: 12,
    wine_lead_time_days: 14,
  },
  {
    item_code: 'WINE-SPK-002',
    item_name: 'Veuve Clicquot Yellow Label',
    wine_vintage_year: 2021,
    wine_region: 'Champagne',
    wine_category: 'Sparkling',
    valuation_rate: 38.0,
    standard_rate: 72.0,
    wine_reorder_level: 12,
    wine_lead_time_days: 10,
  },
  {
    item_code: 'WINE-SPK-003',
    item_name: 'Franciacorta Satèn Brut',
    wine_vintage_year: 2020,
    wine_region: 'Lombardy',
    wine_category: 'Sparkling',
    valuation_rate: 26.0,
    standard_rate: 52.0,
    wine_reorder_level: 10,
    wine_lead_time_days: 7,
  },
  {
    item_code: 'WINE-ROS-001',
    item_name: 'Whispering Angel Cotes de Provence',
    wine_vintage_year: 2023,
    wine_region: 'Provence',
    wine_category: 'Rose',
    valuation_rate: 16.0,
    standard_rate: 32.0,
    wine_reorder_level: 14,
    wine_lead_time_days: 5,
  },
  {
    item_code: 'WINE-ROS-002',
    item_name: 'Miraval Rose',
    wine_vintage_year: 2023,
    wine_region: 'Provence',
    wine_category: 'Rose',
    valuation_rate: 18.0,
    standard_rate: 36.0,
    wine_reorder_level: 12,
    wine_lead_time_days: 5,
  },
  {
    item_code: 'WINE-ROS-003',
    item_name: 'Bandol Rose Cuvee Speciale',
    wine_vintage_year: 2023,
    wine_region: 'Provence',
    wine_category: 'Rose',
    valuation_rate: 22.0,
    standard_rate: 44.0,
    wine_reorder_level: 10,
    wine_lead_time_days: 5,
  },
];

export function buildHeaders(apiKey, apiSecret) {
  return {
    Authorization: `token ${apiKey}:${apiSecret}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

export async function frappeRequest(baseUrl, headers, method, doctype, name = null, body = null, fetchImpl = fetch) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const resourcePath = name
    ? `/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(name)}`
    : `/api/resource/${encodeURIComponent(doctype)}`;
  const url = `${cleanBase}${resourcePath}`;

  const response = await fetchImpl(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  if (response.status === 404 && method === 'GET') {
    return null;
  }

  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }

  if (!response.ok) {
    throw new Error(`Frappe ${method} ${resourcePath} failed (${response.status}): ${JSON.stringify(parsed)}`);
  }

  return parsed?.data ?? parsed;
}

export async function upsertDoc(baseUrl, headers, doctype, name, payload, fetchImpl = fetch) {
  const existing = await frappeRequest(baseUrl, headers, 'GET', doctype, name, null, fetchImpl);
  if (existing) {
    return frappeRequest(baseUrl, headers, 'PUT', doctype, name, payload, fetchImpl);
  }
  return frappeRequest(baseUrl, headers, 'POST', doctype, null, payload, fetchImpl);
}

export async function seedErpNext({
  baseUrl = process.env.ERPNEXT_URL || 'http://erpnext:8000',
  apiKey = process.env.ERPNEXT_API_KEY || '',
  apiSecret = process.env.ERPNEXT_API_SECRET || '',
  fetchImpl = fetch,
} = {}) {
  if (!apiKey || !apiSecret) {
    throw new Error('ERPNEXT_API_KEY and ERPNEXT_API_SECRET must be set to seed ERPNext.');
  }

  const headers = buildHeaders(apiKey, apiSecret);
  const customFieldsPath = path.join(__dirname, 'custom_fields.json');
  const customFields = JSON.parse(await readFile(customFieldsPath, 'utf8'));

  // 1. Upsert Custom Field fixtures
  for (const cf of customFields) {
    const cfName = cf.name || `${cf.dt}-${cf.fieldname}`;
    await upsertDoc(baseUrl, headers, 'Custom Field', cfName, cf, fetchImpl);
  }

  // 2. Ensure default Item Group ("Wines") and UOM ("Bottle")
  await upsertDoc(
    baseUrl,
    headers,
    'Item Group',
    'Wines',
    {
      item_group_name: 'Wines',
      parent_item_group: 'All Item Groups',
      is_group: 0,
    },
    fetchImpl,
  );

  await upsertDoc(
    baseUrl,
    headers,
    'UOM',
    'Bottle',
    {
      uom_name: 'Bottle',
      must_be_whole_number: 1,
    },
    fetchImpl,
  );

  // 2b. Ensure non-group Supplier Group ("Wine Importers")
  await upsertDoc(
    baseUrl,
    headers,
    'Supplier Group',
    'Wine Importers',
    {
      supplier_group_name: 'Wine Importers',
      parent_supplier_group: 'All Supplier Groups',
      is_group: 0,
    },
    fetchImpl,
  );

  // 3. Upsert 4 Suppliers
  for (const supplier of SUPPLIERS) {
    await upsertDoc(baseUrl, headers, 'Supplier', supplier.name, supplier, fetchImpl);
  }

  // 4. Upsert 12 Wine Items
  for (const wine of WINES) {
    await upsertDoc(
      baseUrl,
      headers,
      'Item',
      wine.item_code,
      {
        ...wine,
        item_group: 'Wines',
        stock_uom: 'Bottle',
        is_stock_item: 1,
        disabled: 0,
      },
      fetchImpl,
    );
  }

  return {
    customFields: customFields.length,
    itemGroups: 1,
    suppliers: SUPPLIERS.length,
    items: WINES.length,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  seedErpNext()
    .then((summary) => {
      console.log('ERPNext seed completed:', JSON.stringify(summary));
    })
    .catch((err) => {
      console.error('ERPNext seed failed:', err.message);
      process.exit(1);
    });
}
