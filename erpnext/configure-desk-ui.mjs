#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHeaders, frappeRequest, SUPPLIERS, upsertDoc, WINES } from './seed-erpnext.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function loginWithPassword(baseUrl, usr, pwd, fetchImpl = fetch) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetchImpl(`${cleanBase}/api/method/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ usr, pwd }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`ERPNext login failed (${res.status}): ${body}`);
  }

  const rawCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);

  const cookie = rawCookies
    .map((c) => String(c).split(';')[0])
    .filter(Boolean)
    .join('; ');

  return {
    Cookie: cookie,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function frappeMethod(baseUrl, headers, methodName, body = null, fetchImpl = fetch) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetchImpl(`${cleanBase}/api/method/${methodName}`, {
    method: body !== null ? 'POST' : 'GET',
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }

  if (!res.ok) {
    throw new Error(`Frappe method ${methodName} failed (${res.status}): ${JSON.stringify(parsed)}`);
  }
  return parsed?.message ?? parsed;
}

async function listDocs(baseUrl, headers, doctype, fields = ['name'], filters = null, limit = 200, fetchImpl = fetch) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const qs = new URLSearchParams({
    fields: JSON.stringify(fields),
    limit_page_length: String(limit),
  });
  if (filters) {
    qs.set('filters', JSON.stringify(filters));
  }
  const res = await fetchImpl(`${cleanBase}/api/resource/${encodeURIComponent(doctype)}?${qs.toString()}`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Frappe LIST ${doctype} failed (${res.status}): ${body}`);
  }
  const json = await res.json();
  return Array.isArray(json?.data) ? json.data : [];
}

async function ensureSetupWizardComplete(baseUrl, headers, setupDefaults, fetchImpl = fetch) {
  const sysSettings = await frappeRequest(
    baseUrl,
    headers,
    'GET',
    'System Settings',
    'System Settings',
    null,
    fetchImpl,
  );
  if (sysSettings && Number(sysSettings.setup_complete) === 1) {
    return false;
  }

  await frappeMethod(
    baseUrl,
    headers,
    'frappe.desk.page.setup_wizard.setup_wizard.setup_complete',
    { args: JSON.stringify(setupDefaults) },
    fetchImpl,
  );
  return true;
}

async function seedCoreMasterData(baseUrl, headers, fetchImpl = fetch) {
  const customFieldsPath = path.join(__dirname, 'custom_fields.json');
  const customFields = JSON.parse(await readFile(customFieldsPath, 'utf8'));

  for (const cf of customFields) {
    const cfName = cf.name || `${cf.dt}-${cf.fieldname}`;
    await upsertDoc(baseUrl, headers, 'Custom Field', cfName, cf, fetchImpl);
  }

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

  for (const supplier of SUPPLIERS) {
    const existingByName =
      (await frappeRequest(baseUrl, headers, 'GET', 'Supplier', supplier.supplier_name, null, fetchImpl)) ||
      (await frappeRequest(baseUrl, headers, 'GET', 'Supplier', supplier.name, null, fetchImpl));
    if (existingByName && existingByName.name) {
      const { name: _omitName, ...supplierUpdate } = supplier;
      await frappeRequest(baseUrl, headers, 'PUT', 'Supplier', existingByName.name, supplierUpdate, fetchImpl);
    } else {
      await frappeRequest(baseUrl, headers, 'POST', 'Supplier', null, supplier, fetchImpl);
    }
  }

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

  // Ensure Main Cellar warehouse & Walk-in Guest customer exist for 1-click transactions
  const companyName = process.env.ERPNEXT_DEFAULT_COMPANY || 'Wine Inventory Demo';
  const companyAbbr = process.env.ERPNEXT_COMPANY_ABBR || 'WI';
  const warehouseName = process.env.ERPNEXT_DEFAULT_WAREHOUSE || `Main Cellar - ${companyAbbr}`;

  const existingWh = await frappeRequest(baseUrl, headers, 'GET', 'Warehouse', warehouseName, null, fetchImpl);
  if (!existingWh) {
    try {
      await frappeRequest(
        baseUrl,
        headers,
        'POST',
        'Warehouse',
        null,
        {
          warehouse_name: 'Main Cellar',
          company: companyName,
          is_group: 0,
        },
        fetchImpl,
      );
    } catch {
      // Non-fatal if company was named differently during manual setup
    }
  }

  const existingCust = await frappeRequest(baseUrl, headers, 'GET', 'Customer', 'Walk-in Guest', null, fetchImpl);
  if (!existingCust) {
    try {
      await frappeRequest(
        baseUrl,
        headers,
        'POST',
        'Customer',
        null,
        {
          customer_name: 'Walk-in Guest',
          customer_type: 'Individual',
          customer_group: 'Individual',
          territory: 'All Territories',
        },
        fetchImpl,
      );
    } catch {
      // Non-fatal if Customer Group differs
    }
  }

  return {
    customFields: customFields.length,
    suppliers: SUPPLIERS.length,
    items: WINES.length,
  };
}

const VINTNER_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#7e1c39"/><path d="M18 18h8l6 20 6-20h8L36 47h-8L18 18z" fill="#ffffff"/></svg>`;

async function uploadBrandLogo(baseUrl, headers, fetchImpl = fetch) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const logoFilename = 'vintneros-brand.svg';
  const existing = await listDocs(
    baseUrl,
    headers,
    'File',
    ['name', 'file_url'],
    [['file_name', '=', logoFilename]],
    1,
    fetchImpl,
  );
  if (existing.length > 0 && existing[0].file_url) {
    return existing[0].file_url;
  }

  const form = new FormData();
  form.append(
    'file',
    new Blob([VINTNER_LOGO_SVG], { type: 'image/svg+xml' }),
    logoFilename,
  );
  form.append('is_private', '0');

  const uploadHeaders = { Accept: 'application/json' };
  if (headers.Authorization) uploadHeaders.Authorization = headers.Authorization;
  if (headers.Cookie) uploadHeaders.Cookie = headers.Cookie;

  const res = await fetchImpl(`${cleanBase}/api/method/upload_file`, {
    method: 'POST',
    headers: uploadHeaders,
    body: form,
  });
  if (!res.ok) {
    return null;
  }
  const json = await res.json();
  return json?.message?.file_url ?? null;
}

async function ensureSamplePurchaseOrder(baseUrl, headers, fetchImpl = fetch) {
  const existingPos = await listDocs(baseUrl, headers, 'Purchase Order', ['name'], null, 1, fetchImpl);
  if (existingPos.length > 0) {
    return false;
  }

  const company = process.env.ERPNEXT_DEFAULT_COMPANY || 'Wine Inventory Demo';
  const companyAbbr = process.env.ERPNEXT_COMPANY_ABBR || 'WI';
  const warehouse = process.env.ERPNEXT_DEFAULT_WAREHOUSE || `Main Cellar - ${companyAbbr}`;
  const today = new Date().toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);

  try {
    await frappeRequest(
      baseUrl,
      headers,
      'POST',
      'Purchase Order',
      null,
      {
        company,
        supplier: 'Bordeaux Fine Imports',
        transaction_date: today,
        schedule_date: nextWeek,
        set_warehouse: warehouse,
        wine_created_by: 'AI_AGENT:mcp',
        wine_idempotency_key: 'seed-demo-po-001',
        items: [
          {
            item_code: 'WINE-RED-001',
            qty: 24,
            rate: 65.0,
            schedule_date: nextWeek,
            warehouse,
          },
          {
            item_code: 'WINE-RED-003',
            qty: 12,
            rate: 78.0,
            schedule_date: nextWeek,
            warehouse,
          },
        ],
      },
      fetchImpl,
    );
    return true;
  } catch {
    return false;
  }
}

export async function configureDeskUi({
  baseUrl = process.env.ERPNEXT_URL || 'http://localhost:8085',
  apiKey = process.env.ERPNEXT_API_KEY || '',
  apiSecret = process.env.ERPNEXT_API_SECRET || '',
  adminUser = process.env.ERPNEXT_ADMIN_USER || 'Administrator',
  adminPassword = process.env.ERPNEXT_ADMIN_PASSWORD || 'admin',
  sidecarUrl = process.env.SIDECAR_PUBLIC_URL || 'http://localhost:3000',
  seedMasterData = true,
  fetchImpl = fetch,
} = {}) {
  const headers =
    apiKey && apiSecret
      ? buildHeaders(apiKey, apiSecret)
      : await loginWithPassword(baseUrl, adminUser, adminPassword, fetchImpl);

  const configPath = path.join(__dirname, 'desk_ui_config.json');
  const propertySettersPath = path.join(__dirname, 'property_setters.json');

  const cleanSidecarUrl = sidecarUrl.replace(/\/+$/, '');
  const rawConfigText = (await readFile(configPath, 'utf8')).replaceAll('__SIDECAR_URL__', cleanSidecarUrl);
  const config = JSON.parse(rawConfigText);
  const propertySetters = JSON.parse(await readFile(propertySettersPath, 'utf8'));

  // 1. Auto-complete Setup Wizard if fresh ERPNext site
  const completedSetupWizard = await ensureSetupWizardComplete(
    baseUrl,
    headers,
    config.setupWizardDefaults,
    fetchImpl,
  );

  // 2. Optionally seed Wine Custom Fields, Suppliers, Wines, Warehouse, Customer
  let seededMasterData = null;
  if (seedMasterData) {
    seededMasterData = await seedCoreMasterData(baseUrl, headers, fetchImpl);
  }

  // 3. Apply Property Setters to trim Item, Supplier, Purchase Order, Purchase Receipt, POS Invoice forms
  let propertySettersApplied = 0;
  for (const ps of propertySetters) {
    await upsertDoc(baseUrl, headers, 'Property Setter', ps.name, ps, fetchImpl);
    propertySettersApplied++;
  }

  // 4. Upsert Custom HTML Blocks ("VintnerOS Cellar Hub" & "VintnerOS AI Intelligence")
  const block = config.customHtmlBlock;
  await upsertDoc(baseUrl, headers, 'Custom HTML Block', block.name, block, fetchImpl);
  if (config.aiHtmlBlock) {
    await upsertDoc(
      baseUrl,
      headers,
      'Custom HTML Block',
      config.aiHtmlBlock.name,
      config.aiHtmlBlock,
      fetchImpl,
    );
  }

  // 5. Upsert live KPI Number Cards
  for (const nc of config.numberCards) {
    await upsertDoc(baseUrl, headers, 'Number Card', nc.name, nc, fetchImpl);
  }

  // 6. Upsert clean "Wine Cellar" Workspace
  const wsPayload = {
    ...config.workspace,
    content: JSON.stringify(config.workspace.content),
  };
  await upsertDoc(baseUrl, headers, 'Workspace', config.workspaceName, wsPayload, fetchImpl);

  // 7. Hide all non-Wine standard ERPNext Workspaces so sidebar stays clean
  const keepSet = new Set(config.keepVisibleWorkspaces || [config.workspaceName]);
  const allWorkspaces = await listDocs(
    baseUrl,
    headers,
    'Workspace',
    ['name', 'public', 'is_hidden'],
    null,
    200,
    fetchImpl,
  );
  let hiddenWorkspacesCount = 0;
  for (const ws of allWorkspaces) {
    if (!keepSet.has(ws.name) && Number(ws.is_hidden) !== 1) {
      await frappeRequest(
        baseUrl,
        headers,
        'PUT',
        'Workspace',
        ws.name,
        { is_hidden: 1 },
        fetchImpl,
      );
      hiddenWorkspacesCount++;
    }
  }

  // 8. Upload brand SVG logo & update Website Settings
  let brandLogoUrl = null;
  try {
    brandLogoUrl = await uploadBrandLogo(baseUrl, headers, fetchImpl);
  } catch {
    // Non-fatal in mocked or restricted environments
  }

  await frappeRequest(
    baseUrl,
    headers,
    'PUT',
    'Website Settings',
    'Website Settings',
    {
      ...config.appBranding,
      ...(brandLogoUrl ? { app_logo: brandLogoUrl, favicon: brandLogoUrl } : {}),
    },
    fetchImpl,
  );

  // 9. Trim Navbar Settings (hide noisy Frappe community/help items, set brand logo, & add AI Sidecar link)
  const nav = await frappeRequest(
    baseUrl,
    headers,
    'GET',
    'Navbar Settings',
    'Navbar Settings',
    null,
    fetchImpl,
  );
  if (nav) {
    const hideHelp = new Set(config.navbarTrim.hideHelpLabels || []);
    const hideSettings = new Set(config.navbarTrim.hideSettingsLabels || []);

    const helpDropdown = (nav.help_dropdown || []).map((item) => ({
      ...item,
      hidden: hideHelp.has(item.item_label) ? 1 : item.hidden,
    }));

    const settingsDropdown = (nav.settings_dropdown || []).map((item) => ({
      ...item,
      hidden: hideSettings.has(item.item_label) ? 1 : item.hidden,
    }));

    const customItem = config.navbarTrim.customSettingsItem;
    if (
      customItem &&
      !settingsDropdown.some((i) => i.item_label === customItem.item_label)
    ) {
      settingsDropdown.unshift({
        item_label: customItem.item_label,
        item_type: customItem.item_type,
        route: customItem.route,
        hidden: 0,
        is_standard: 0,
      });
    }

    await frappeRequest(
      baseUrl,
      headers,
      'PUT',
      'Navbar Settings',
      'Navbar Settings',
      {
        ...(brandLogoUrl ? { app_logo: brandLogoUrl } : {}),
        help_dropdown: helpDropdown,
        settings_dropdown: settingsDropdown,
      },
      fetchImpl,
    );
  }

  // 9b. Seed 1 sample Draft PO if none exist so the Workspace Quick List is populated
  const createdSamplePo = seedMasterData
    ? await ensureSamplePurchaseOrder(baseUrl, headers, fetchImpl)
    : false;

  // 10. Create/update "Wine Cellar Staff" Module Profile blocking non-wine modules
  const allModules = await listDocs(baseUrl, headers, 'Module Def', ['name'], null, 200, fetchImpl);
  const allowedModules = new Set(config.moduleProfile.allowedModules || []);
  const blockModules = allModules
    .map((m) => m.name)
    .filter((modName) => !allowedModules.has(modName))
    .map((module) => ({ module }));

  await upsertDoc(
    baseUrl,
    headers,
    'Module Profile',
    config.moduleProfile.name,
    {
      module_profile_name: config.moduleProfile.name,
      block_modules: blockModules,
    },
    fetchImpl,
  );

  // 11. Set default_workspace on Administrator & provision demo staff accounts
  await frappeRequest(
    baseUrl,
    headers,
    'PUT',
    'User',
    'Administrator',
    { default_workspace: config.workspaceName },
    fetchImpl,
  );

  let demoUsersConfigured = 0;
  for (const userCfg of config.demoUsers || []) {
    const existingUser = await frappeRequest(
      baseUrl,
      headers,
      'GET',
      'User',
      userCfg.email,
      null,
      fetchImpl,
    );
    const userPayload = {
      email: userCfg.email,
      first_name: userCfg.first_name,
      last_name: userCfg.last_name,
      enabled: 1,
      user_type: 'System User',
      send_welcome_email: 0,
      default_workspace: userCfg.default_workspace,
      module_profile: userCfg.module_profile,
      roles: userCfg.roles.map((role) => ({ role })),
    };
    if (!existingUser) {
      userPayload.new_password =
        process.env.ERPNEXT_STAFF_DEFAULT_PASSWORD || 'VintnerStaff2026!';
      await frappeRequest(baseUrl, headers, 'POST', 'User', null, userPayload, fetchImpl);
    } else {
      await frappeRequest(baseUrl, headers, 'PUT', 'User', userCfg.email, userPayload, fetchImpl);
    }
    demoUsersConfigured++;
  }

  return {
    completedSetupWizard,
    seededMasterData,
    brandLogoUrl,
    createdSamplePo,
    propertySettersApplied,
    numberCards: config.numberCards.length,
    workspace: config.workspaceName,
    hiddenWorkspacesCount,
    blockedModulesCount: blockModules.length,
    demoUsersConfigured,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const skipSeed = process.argv.includes('--ui-only');
  configureDeskUi({ seedMasterData: !skipSeed })
    .then((summary) => {
      console.log('ERPNext Desk UI configuration completed:', JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error('ERPNext Desk UI configuration failed:', err.message);
      process.exit(1);
    });
}
