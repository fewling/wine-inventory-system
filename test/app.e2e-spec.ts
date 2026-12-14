import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test, TestingModule } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import helmet from 'helmet';
import * as path from 'path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { ErpNextClientService } from '../src/erp-client/erpnext-client.service';

describe('Wine Inventory System Sidecar (E2E & Integration)', () => {
  let app: NestExpressApplication;
  let db: DatabaseService;

  const API_KEY = process.env.API_KEY || 'wine-demo-key-2026';

  const authHeaders = (role = 'ADMIN') => ({
    'x-api-key': API_KEY,
    'x-user-role': role,
  });

  async function cleanupTestRows(): Promise<void> {
    await db.query(
      `DELETE FROM stock_ledger_entries
       WHERE sku LIKE 'WINE-TEST-%'
          OR sku LIKE 'WINE-CSV-%'
          OR sku LIKE 'WINE-INJ-%'`,
    );
    await db.query(
      `DELETE FROM sales_invoices
       WHERE customer_id LIKE 'TEST-%'
          OR id IN (
            SELECT sales_invoice_id
            FROM sales_invoice_items
            WHERE sku LIKE 'WINE-TEST-%'
          )`,
    );
    await db.query(
      `DELETE FROM purchase_receipts
       WHERE notes LIKE '%[E2E-TEST]%'
          OR id IN (
            SELECT purchase_receipt_id
            FROM purchase_receipt_items
            WHERE sku LIKE 'WINE-TEST-%'
          )`,
    );
    await db.query(
      `DELETE FROM purchase_orders
       WHERE notes LIKE '%[E2E-TEST]%'
          OR idempotency_key LIKE 'e2e-%'
          OR id IN (
            SELECT purchase_order_id
            FROM purchase_order_items
            WHERE sku LIKE 'WINE-TEST-%'
          )`,
    );
    await db.query(
      `DELETE FROM wines
       WHERE sku LIKE 'WINE-TEST-%'
          OR sku LIKE 'WINE-CSV-%'
          OR sku LIKE 'WINE-INJ-%'`,
    );
    await db.query(
      `DELETE FROM ai_insights_snapshots
       WHERE narrative LIKE '%[E2E-MOCK-GEMINI]%'`,
    );
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });

    app.use(helmet({ contentSecurityPolicy: false }));
    app.enableCors({
      origin: true,
      allowedHeaders: ['Content-Type', 'x-api-key', 'x-user-role', 'x-request-id'],
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    });
    app.useBodyParser('json', { limit: '5mb' });
    app.useBodyParser('urlencoded', { extended: true, limit: '5mb' });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );

    const swaggerConfig = new DocumentBuilder()
      .setTitle('Wine Inventory System Sidecar API')
      .setVersion('1.0.0')
      .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'x-api-key')
      .addApiKey({ type: 'apiKey', name: 'x-user-role', in: 'header' }, 'x-user-role')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);

    await app.init();

    db = app.get(DatabaseService);
    await cleanupTestRows();
  });

  afterAll(async () => {
    if (db) {
      await cleanupTestRows();
    }
    if (app) {
      await app.close();
    }
  });

  describe('Public Routes, Security, RBAC, Validation & Hygiene', () => {
    it('serves GET /health (200), GET / (200), and GET /api/docs/ (200) publicly', async () => {
      const healthRes = await request(app.getHttpServer()).get('/health').expect(200);
      expect(healthRes.body.status).toBe('ok');
      expect(healthRes.body.database).toBe('connected');
      expect(healthRes.body.mode).toBe('local');
      expect(healthRes.headers['x-request-id']).toBeTruthy();

      const uiRes = await request(app.getHttpServer()).get('/').expect(200);
      expect(uiRes.text).toContain('Wine Inventory');

      const docsRes = await request(app.getHttpServer()).get('/api/docs/').expect(200);
      expect(docsRes.text.toLowerCase()).toContain('swagger');
    });

    it('rejects missing or invalid x-api-key with 401 Unauthorized', async () => {
      const missingRes = await request(app.getHttpServer())
        .get('/api/v1/items')
        .set('x-user-role', 'ADMIN')
        .expect(401);
      expect(missingRes.body.statusCode).toBe(401);
      expect(missingRes.body.requestId).toBeTruthy();

      await request(app.getHttpServer())
        .get('/api/v1/items')
        .set('x-api-key', 'wrong-key')
        .set('x-user-role', 'ADMIN')
        .expect(401);
    });

    it('rejects missing or invalid x-user-role with 403 Forbidden', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/items')
        .set('x-api-key', API_KEY)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/items')
        .set('x-api-key', API_KEY)
        .set('x-user-role', 'SUPERHACKER')
        .expect(403);
    });

    it('enforces the RBAC role matrix across modules and AI_AGENT SUBMITTED PO restriction', async () => {
      // CASHIER blocked from purchasing, analytics, and MCP
      await request(app.getHttpServer())
        .get('/api/v1/purchasing/suppliers')
        .set(authHeaders('CASHIER'))
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/purchasing/orders')
        .set(authHeaders('CASHIER'))
        .send({ supplierId: 1, items: [{ sku: 'WINE-RED-001', orderedQty: 5 }] })
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/analytics/insights')
        .set(authHeaders('CASHIER'))
        .expect(403);

      await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('CASHIER'))
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
        .expect(403);

      // BUYER blocked from sales write endpoints
      await request(app.getHttpServer())
        .post('/api/v1/sales/invoices')
        .set(authHeaders('BUYER'))
        .send({ customerId: 'TEST-RBAC', items: [{ sku: 'WINE-RED-001', qty: 1 }] })
        .expect(403);

      await request(app.getHttpServer())
        .patch('/api/v1/sales/invoices/1/status')
        .set(authHeaders('BUYER'))
        .send({ paymentStatus: 'PAID' })
        .expect(403);

      // AI_AGENT blocked from creating SUBMITTED PO via REST
      await request(app.getHttpServer())
        .post('/api/v1/purchasing/orders')
        .set(authHeaders('AI_AGENT'))
        .send({
          supplierId: 1,
          status: 'SUBMITTED',
          notes: '[E2E-TEST] should reject',
          items: [{ sku: 'WINE-RED-001', orderedQty: 5 }],
        })
        .expect(403);
    });

    it('enforces ValidationPipe whitelist/forbidNonWhitelisted and sanitized Global Exception Filter', async () => {
      const customReqId = 'e2e-req-id-12345';

      // Unknown DTO field rejected with 400
      const unknownFieldRes = await request(app.getHttpServer())
        .post('/api/v1/items')
        .set(authHeaders('ADMIN'))
        .set('x-request-id', customReqId)
        .send({
          sku: 'WINE-TEST-BAD1',
          wineName: 'Test Wine',
          vintageYear: 2021,
          region: 'Bordeaux',
          category: 'Red',
          unitCost: 20,
          sellingPrice: 40,
          hackerExtraField: 'forbidden',
        })
        .expect(400);

      expect(unknownFieldRes.headers['x-request-id']).toBe(customReqId);
      expect(unknownFieldRes.body.requestId).toBe(customReqId);
      expect(unknownFieldRes.body.stack).toBeUndefined();
      expect(JSON.stringify(unknownFieldRes.body)).not.toMatch(/SELECT |INSERT |UPDATE |DELETE |pg_/i);

      // Leading-dash SKU rejected with 400
      await request(app.getHttpServer())
        .post('/api/v1/items')
        .set(authHeaders('ADMIN'))
        .send({
          sku: '-WINE-BAD',
          wineName: 'Bad Dash SKU',
          vintageYear: 2021,
          region: 'Bordeaux',
          category: 'Red',
          unitCost: 20,
          sellingPrice: 40,
        })
        .expect(400);

      // 404 sanitized error check
      const notFoundRes = await request(app.getHttpServer())
        .get('/api/v1/items/WINE-DOES-NOT-EXIST')
        .set(authHeaders('ADMIN'))
        .expect(404);
      expect(notFoundRes.body).toEqual(
        expect.objectContaining({
          statusCode: 404,
          error: 'Not Found',
          requestId: expect.any(String),
          timestamp: expect.any(String),
        }),
      );
      expect(notFoundRes.body.stack).toBeUndefined();
    });

    it('passes .gitignore and secret hygiene checks', () => {
      const rootDir = process.cwd();
      const gitignore = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8');
      expect(gitignore).toContain('node_modules/');
      expect(gitignore).toContain('.env');
      expect(gitignore).toContain('dist/');

      const trackedFiles = execFileSync('git', ['ls-files'], {
        cwd: rootDir,
        encoding: 'utf8',
      })
        .split(/\r?\n/)
        .filter(Boolean);

      expect(trackedFiles).not.toContain('.env');

      const secretPattern = /(AIza[0-9A-Za-z_-]{20,}|sk-proj-[0-9A-Za-z_-]{20,}|sk-live-[0-9A-Za-z_-]{20,})/;
      for (const relPath of trackedFiles) {
        if (relPath.endsWith('.png') || relPath.endsWith('.jpg')) continue;
        const absPath = path.join(rootDir, relPath);
        if (!fs.existsSync(absPath)) continue;
        const content = fs.readFileSync(absPath, 'utf8');
        expect(content).not.toMatch(secretPattern);
      }
    });
  });

  describe('Module 4: AI Intelligence, Seasonal Sensitivity, Anomalies & Draft PO', () => {
    it('returns deterministic insights matching seeded signals for stockout-censoring, slow movers, z-score anomaly, and reorder recommendations', async () => {
      const insightsRes = await request(app.getHttpServer())
        .get('/api/v1/analytics/insights')
        .set(authHeaders('ANALYST'))
        .expect(200);

      const reportAliasRes = await request(app.getHttpServer())
        .get('/api/v1/reports/ai-insights')
        .set(authHeaders('ANALYST'))
        .expect(200);

      expect(insightsRes.body.horizonDays).toBe(30);
      expect(insightsRes.body.lookbackDays).toBe(90);
      expect(insightsRes.body.llmProvider).toBe('deterministic');
      expect(insightsRes.body.forecasts.length).toBeGreaterThanOrEqual(12);
      expect(reportAliasRes.body.summary).toEqual(insightsRes.body.summary);

      // WINE-RED-001: CRITICAL & stockoutCensored with >= 6 stockout days
      const red001 = insightsRes.body.forecasts.find(
        (f: any) => f.sku === 'WINE-RED-001',
      );
      expect(red001).toBeDefined();
      expect(red001.stockoutRisk).toBe('CRITICAL');
      expect(red001.stockoutCensored).toBe(true);
      expect(red001.stockoutDaysDetected).toBeGreaterThanOrEqual(6);

      // Slow movers: WINE-WHT-003 and WINE-ROS-003
      const slowSkus = insightsRes.body.slowMovingWines.map((w: any) => w.sku);
      expect(slowSkus).toContain('WINE-WHT-003');
      expect(slowSkus).toContain('WINE-ROS-003');
      const wht003 = insightsRes.body.forecasts.find(
        (f: any) => f.sku === 'WINE-WHT-003',
      );
      const ros003 = insightsRes.body.forecasts.find(
        (f: any) => f.sku === 'WINE-ROS-003',
      );
      expect(wht003.isSlowMoving).toBe(true);
      expect(ros003.isSlowMoving).toBe(true);

      // Z-score spike anomaly: WINE-RED-002 with zScore >= 2.5
      const red002Anomaly = insightsRes.body.anomalies.find(
        (a: any) => a.sku === 'WINE-RED-002',
      );
      expect(red002Anomaly).toBeDefined();
      expect(red002Anomaly.zScore).toBeGreaterThanOrEqual(2.5);
      expect(red002Anomaly.severity).toBe('HIGH');

      // Reorder recommendations non-empty and includes WINE-RED-001
      expect(insightsRes.body.reorderRecommendations.length).toBeGreaterThan(0);
      const red001Rec = insightsRes.body.reorderRecommendations.find(
        (r: any) => r.sku === 'WINE-RED-001',
      );
      expect(red001Rec).toBeDefined();
      expect(red001Rec.recommendedQty).toBeGreaterThan(0);
    });

    it('scales Red forecast30dDemand proportionally when seasonalMultipliers.Red changes from 1.0 to 2.0', async () => {
      const baseRes = await request(app.getHttpServer())
        .post('/api/v1/analytics/forecast')
        .set(authHeaders('ANALYST'))
        .send({
          horizonDays: 30,
          lookbackDays: 90,
          seasonalMultipliers: { Red: 1.0 },
          useLlm: false,
        })
        .expect(200);

      const scaledRes = await request(app.getHttpServer())
        .post('/api/v1/analytics/forecast')
        .set(authHeaders('ANALYST'))
        .send({
          horizonDays: 30,
          lookbackDays: 90,
          seasonalMultipliers: { Red: 2.0 },
          useLlm: false,
        })
        .expect(200);

      const baseRed = baseRes.body.forecasts.find((f: any) => f.sku === 'WINE-RED-001');
      const scaledRed = scaledRes.body.forecasts.find((f: any) => f.sku === 'WINE-RED-001');

      expect(scaledRed.forecastDailyDemand).toBeCloseTo(baseRed.forecastDailyDemand * 2, 3);
      expect(scaledRed.forecast30dDemand).toBe(
        Math.ceil(baseRed.adjustedAvgDailyDemand * 2.0 * 30),
      );
      expect(scaledRed.forecast30dDemand).toBeGreaterThan(baseRed.forecast30dDemand);
    });

    it('creates a DRAFT PO via POST /api/v1/analytics/draft-po', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/analytics/draft-po')
        .set(authHeaders('BUYER'))
        .send({
          supplierId: 1,
          idempotencyKey: 'e2e-analytics-draft-po-1',
          notes: '[E2E-TEST] Analytics draft PO',
          items: [{ sku: 'WINE-RED-001', orderedQty: 25 }],
        })
        .expect(201);

      expect(res.body.status).toBe('DRAFT');
      expect(res.body.poNumber).toMatch(/^PO-\d{4}-\d+$/);
      expect(res.body.createdBy).toBe('BUYER');
    });

    it('supports optional LLM narrative adapter with mocked fetch and silent deterministic fallback', async () => {
      const origGemini = process.env.GEMINI_API_KEY;
      const origOpenAi = process.env.OPENAI_API_KEY;
      const origFetch = globalThis.fetch;

      try {
        process.env.GEMINI_API_KEY = 'fake-gemini-key-for-test';
        delete process.env.OPENAI_API_KEY;

        let capturedBody = '';
        globalThis.fetch = jest.fn(async (_url: any, init?: any) => {
          capturedBody = String(init?.body ?? '');
          return {
            ok: true,
            status: 200,
            json: async () => ({
              candidates: [
                {
                  content: {
                    parts: [{ text: '[E2E-MOCK-GEMINI] Critical stockout risk on Red wines.' }],
                  },
                },
              ],
            }),
          } as Response;
        }) as typeof fetch;

        const okRes = await request(app.getHttpServer())
          .post('/api/v1/analytics/forecast')
          .set(authHeaders('ANALYST'))
          .send({ horizonDays: 30, lookbackDays: 90, useLlm: true })
          .expect(200);

        expect(okRes.body.llmProvider).toBe('gemini');
        expect(okRes.body.executiveNarrative).toContain('[E2E-MOCK-GEMINI]');
        expect(capturedBody).not.toMatch(/SELECT |INSERT |wine_secret/i);

        // Failure fallback to deterministic
        globalThis.fetch = jest.fn(async () => {
          throw new Error('Simulated network failure');
        }) as typeof fetch;

        const fallbackRes = await request(app.getHttpServer())
          .post('/api/v1/analytics/forecast')
          .set(authHeaders('ANALYST'))
          .send({ horizonDays: 30, lookbackDays: 90, useLlm: true })
          .expect(200);

        expect(fallbackRes.body.llmProvider).toBe('deterministic');
        expect(fallbackRes.body.executiveNarrative).toContain('Deterministic analysis');
      } finally {
        globalThis.fetch = origFetch;
        if (origGemini !== undefined) process.env.GEMINI_API_KEY = origGemini;
        else delete process.env.GEMINI_API_KEY;
        if (origOpenAi !== undefined) process.env.OPENAI_API_KEY = origOpenAi;
        else delete process.env.OPENAI_API_KEY;
      }
    });
  });

  describe('Module 1: Items Master, CSV Import (with Formula Safety) & Inventory Summary', () => {
    it('lists, filters (lowStockOnly=true/false, category), sorts, creates, updates, and views item profile with ledger', async () => {
      const allRes = await request(app.getHttpServer())
        .get('/api/v1/items?lowStockOnly=false')
        .set(authHeaders('ANALYST'))
        .expect(200);

      expect(allRes.body.total).toBeGreaterThanOrEqual(12);
      expect(allRes.body.items.some((i: any) => i.isLowStock === false)).toBe(true);

      const lowRes = await request(app.getHttpServer())
        .get('/api/v1/items?lowStockOnly=true')
        .set(authHeaders('ANALYST'))
        .expect(200);

      expect(lowRes.body.items.length).toBeGreaterThanOrEqual(2);
      expect(lowRes.body.items.every((i: any) => i.stockQty <= i.reorderLevel)).toBe(true);

      const sortedRedRes = await request(app.getHttpServer())
        .get('/api/v1/items?category=Red&sortBy=selling_price&sortOrder=desc')
        .set(authHeaders('ANALYST'))
        .expect(200);

      expect(sortedRedRes.body.items.every((i: any) => i.category === 'Red')).toBe(true);
      const prices = sortedRedRes.body.items.map((i: any) => i.sellingPrice);
      for (let i = 1; i < prices.length; i++) {
        expect(prices[i - 1]).toBeGreaterThanOrEqual(prices[i]);
      }

      const profileRes = await request(app.getHttpServer())
        .get('/api/v1/items/WINE-RED-001')
        .set(authHeaders('ANALYST'))
        .expect(200);
      expect(profileRes.body.sku).toBe('WINE-RED-001');
      expect(Array.isArray(profileRes.body.recentLedger)).toBe(true);
      expect(profileRes.body.recentLedger.length).toBeGreaterThan(0);

      // Create & Update item
      const createRes = await request(app.getHttpServer())
        .post('/api/v1/items')
        .set(authHeaders('BUYER'))
        .send({
          sku: 'WINE-TEST-ITEM',
          wineName: 'Test Cuvee Reserve',
          vintageYear: 2021,
          region: 'Napa Valley',
          category: 'Red',
          unitCost: 40.0,
          sellingPrice: 80.0,
          stockQty: 12,
          reorderLevel: 5,
          leadTimeDays: 7,
        })
        .expect(201);
      expect(createRes.body.sku).toBe('WINE-TEST-ITEM');
      expect(createRes.body.stockQty).toBe(12);

      const patchRes = await request(app.getHttpServer())
        .patch('/api/v1/items/WINE-TEST-ITEM')
        .set(authHeaders('BUYER'))
        .send({ sellingPrice: 88.5, reorderLevel: 8 })
        .expect(200);
      expect(patchRes.body.sellingPrice).toBe(88.5);
      expect(patchRes.body.reorderLevel).toBe(8);
    });

    it('imports sample-data/wines-import.csv via JSON and multipart/form-data', async () => {
      const csvPath = path.join(process.cwd(), 'sample-data', 'wines-import.csv');
      const csvContent = fs.readFileSync(csvPath, 'utf8');

      const jsonImportRes = await request(app.getHttpServer())
        .post('/api/v1/items/import-csv')
        .set(authHeaders('BUYER'))
        .send({ csvContent })
        .expect(200);

      expect(jsonImportRes.body).toEqual(
        expect.objectContaining({
          totalRows: 6,
          imported: 6,
          updated: 0,
          rejected: 0,
          sanitizedCount: 0,
        }),
      );

      const multipartRes = await request(app.getHttpServer())
        .post('/api/v1/items/import-csv')
        .set(authHeaders('ADMIN'))
        .attach('file', csvPath)
        .expect(200);

      expect(multipartRes.body).toEqual(
        expect.objectContaining({
          totalRows: 6,
          imported: 0,
          updated: 6,
          rejected: 0,
        }),
      );
    });

    it('blocks or sanitizes CSV formula-injection payloads (=, +, -, @, \\t, \\r)', async () => {
      const maliciousCsv = [
        'sku,wine_name,vintage_year,region,category,unit_cost,selling_price,stock_qty,reorder_level,lead_time_days',
        `"=CMD|'/C calc'!A0",FormulaSkuWine,2020,Bordeaux,Red,20,40,5,2,7`,
        `-WINE-BAD,DashSkuWine,2020,Bordeaux,Red,20,40,5,2,7`,
        `WINE-INJ-001,"=CMD|'/C calc'!A0 WineOne",2021,+SUM(1;2),Red,25,50,10,5,7`,
        `WINE-INJ-002,-2+3 MinusWine,2021,@SUM(A1:A2),White,22,44,10,5,7`,
        `WINE-INJ-003,"\t=1 TabWine",2022,"\r+1 CrRegion",Rose,18,36,10,5,7`,
      ].join('\n');

      const res = await request(app.getHttpServer())
        .post('/api/v1/items/import-csv')
        .set(authHeaders('ADMIN'))
        .send({ csvContent: maliciousCsv })
        .expect(200);

      expect(res.body.totalRows).toBe(5);
      expect(res.body.rejected).toBe(2);
      expect(res.body.imported).toBe(3);
      expect(res.body.sanitizedCount).toBe(6);

      for (const sku of ['WINE-INJ-001', 'WINE-INJ-002', 'WINE-INJ-003']) {
        const itemRes = await request(app.getHttpServer())
          .get(`/api/v1/items/${sku}`)
          .set(authHeaders('ADMIN'))
          .expect(200);

        expect(itemRes.body.wineName).not.toMatch(/^[=+\-@\t\r]/);
        expect(itemRes.body.region).not.toMatch(/^[=+\-@\t\r]/);
      }
    });

    it('returns Inventory Master Summary report', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/reports/inventory-summary')
        .set(authHeaders('ANALYST'))
        .expect(200);

      expect(res.body.totalActiveSkus).toBeGreaterThanOrEqual(12);
      expect(res.body.totalUnits).toBeGreaterThan(0);
      expect(res.body.totalCostValuation).toBeGreaterThan(0);
      expect(res.body.totalRetailValuation).toBeGreaterThan(res.body.totalCostValuation);
      expect(Array.isArray(res.body.byCategory)).toBe(true);
      expect(res.body.byCategory.length).toBe(4);
    });
  });

  describe('Module 2: Purchasing, Partial/Full Receiving, WAC & Supplier Inflow Report', () => {
    it('lists suppliers, creates PO omitting unitCost (fallback), receives partial & full GRNs with atomic stock + WAC, and returns Supplier Inflow report', async () => {
      const suppliersRes = await request(app.getHttpServer())
        .get('/api/v1/purchasing/suppliers')
        .set(authHeaders('BUYER'))
        .expect(200);
      expect(suppliersRes.body.suppliers.length).toBeGreaterThanOrEqual(4);

      // Setup isolated test SKU with known stock=10, unitCost=20.00
      await request(app.getHttpServer())
        .post('/api/v1/items')
        .set(authHeaders('BUYER'))
        .send({
          sku: 'WINE-TEST-WAC',
          wineName: 'WAC Test Bordeaux',
          vintageYear: 2020,
          region: 'Bordeaux',
          category: 'Red',
          unitCost: 20.0,
          sellingPrice: 50.0,
          stockQty: 10,
          reorderLevel: 5,
          leadTimeDays: 7,
        })
        .expect(201);

      // 1. Create PO omitting unitCost -> falls back to wines.unit_cost (20.0)
      const poFallbackRes = await request(app.getHttpServer())
        .post('/api/v1/purchasing/orders')
        .set(authHeaders('BUYER'))
        .send({
          supplierId: 1,
          notes: '[E2E-TEST] unitCost fallback check',
          items: [{ sku: 'WINE-TEST-WAC', orderedQty: 5 }],
        })
        .expect(201);

      expect(poFallbackRes.body.items[0].unitCost).toBe(20);
      expect(poFallbackRes.body.totalCost).toBe(100);
      expect(poFallbackRes.body.status).toBe('SUBMITTED');

      // 2. Create PO for 10 units at unitCost 30.00 for partial -> full WAC verification
      const poRes = await request(app.getHttpServer())
        .post('/api/v1/purchasing/orders')
        .set(authHeaders('BUYER'))
        .send({
          supplierId: 1,
          notes: '[E2E-TEST] WAC partial and full receipt',
          items: [{ sku: 'WINE-TEST-WAC', orderedQty: 10, unitCost: 30.0 }],
        })
        .expect(201);
      const poId = poRes.body.id;

      // Partial receipt: 4 units @ 30.00 -> stock 10->14, WAC (10*20 + 4*30)/14 = 22.8571
      const partialRes = await request(app.getHttpServer())
        .post('/api/v1/purchasing/receipts')
        .set(authHeaders('BUYER'))
        .send({
          purchaseOrderId: poId,
          notes: '[E2E-TEST] partial receipt',
          items: [{ sku: 'WINE-TEST-WAC', receivedQty: 4, unitCost: 30.0 }],
        })
        .expect(201);

      expect(partialRes.body.grnNumber).toMatch(/^GRN-\d{4}-\d+$/);
      expect(partialRes.body.poStatus).toBe('PARTIALLY_RECEIVED');
      expect(partialRes.body.items[0].wacBefore).toBe(20);
      expect(partialRes.body.items[0].wacAfter).toBeCloseTo(22.8571, 4);
      expect(partialRes.body.items[0].newStockQty).toBe(14);

      // Full remaining receipt: 6 units @ 30.00 -> stock 14->20, WAC = (14*22.8571 + 6*30)/20 = 25.0000
      const fullRes = await request(app.getHttpServer())
        .post('/api/v1/purchasing/receipts')
        .set(authHeaders('BUYER'))
        .send({
          purchaseOrderId: poId,
          notes: '[E2E-TEST] full receipt',
          items: [{ sku: 'WINE-TEST-WAC', receivedQty: 6, unitCost: 30.0 }],
        })
        .expect(201);

      expect(fullRes.body.grnNumber).toMatch(/^GRN-\d{4}-\d+$/);
      expect(fullRes.body.poStatus).toBe('COMPLETED');
      expect(fullRes.body.items[0].newStockQty).toBe(20);
      expect(fullRes.body.items[0].wacAfter).toBeCloseTo(25.0, 3);

      // Receiving against COMPLETED PO returns 409 Conflict
      await request(app.getHttpServer())
        .post('/api/v1/purchasing/receipts')
        .set(authHeaders('BUYER'))
        .send({
          purchaseOrderId: poId,
          items: [{ sku: 'WINE-TEST-WAC', receivedQty: 1 }],
        })
        .expect(409);

      // Verify item profile reflects updated stockQty and unitCost
      const itemAfter = await request(app.getHttpServer())
        .get('/api/v1/items/WINE-TEST-WAC')
        .set(authHeaders('BUYER'))
        .expect(200);
      expect(itemAfter.body.stockQty).toBe(20);
      expect(itemAfter.body.unitCost).toBeCloseTo(25.0, 3);

      // Verify Supplier Inflow report
      const inflowRes = await request(app.getHttpServer())
        .get('/api/v1/reports/supplier-inflow?months=6')
        .set(authHeaders('ANALYST'))
        .expect(200);
      expect(inflowRes.body.totalUnitsReceived).toBeGreaterThan(0);
      expect(inflowRes.body.totalExpenditure).toBeGreaterThan(0);
      expect(inflowRes.body.monthlyVolume.length).toBeGreaterThan(0);
      expect(inflowRes.body.topSuppliers.length).toBeGreaterThan(0);
    });
  });

  describe('Module 3: Sales, Oversell Guard, Idempotent Refund & Daily Sales Report', () => {
    it('prevents overselling (409), deducts stock atomically, transitions PENDING -> PAID -> REFUNDED idempotently, and returns Daily Sales report', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/items')
        .set(authHeaders('ADMIN'))
        .send({
          sku: 'WINE-TEST-SALE',
          wineName: 'Sales Guard Test Wine',
          vintageYear: 2022,
          region: 'Burgundy',
          category: 'White',
          unitCost: 15.0,
          sellingPrice: 30.0,
          stockQty: 5,
          reorderLevel: 3,
          leadTimeDays: 7,
        })
        .expect(201);

      // Oversell guard: requesting 6 when stock is 5 -> 409 Conflict
      await request(app.getHttpServer())
        .post('/api/v1/sales/invoices')
        .set(authHeaders('CASHIER'))
        .send({
          customerId: 'TEST-OVERSELL',
          paymentStatus: 'PAID',
          items: [{ sku: 'WINE-TEST-SALE', qty: 6 }],
        })
        .expect(409);

      // Stock remains 5 after failed oversell
      const stockAfterOversell = await request(app.getHttpServer())
        .get('/api/v1/items/WINE-TEST-SALE')
        .set(authHeaders('CASHIER'))
        .expect(200);
      expect(stockAfterOversell.body.stockQty).toBe(5);

      // Valid sale of 3 bottles (PENDING) -> stock 5 -> 2
      const invRes = await request(app.getHttpServer())
        .post('/api/v1/sales/invoices')
        .set(authHeaders('CASHIER'))
        .send({
          customerId: 'TEST-CUST-001',
          paymentStatus: 'PENDING',
          items: [{ sku: 'WINE-TEST-SALE', qty: 3 }],
        })
        .expect(201);

      const invoiceId = invRes.body.id;
      expect(invRes.body.invoiceNumber).toMatch(/^INV-\d{4}-\d+$/);
      expect(invRes.body.totalAmount).toBe(90);
      expect(invRes.body.items[0].remainingStockQty).toBe(2);

      // PENDING -> PAID (no stock movement)
      const paidRes = await request(app.getHttpServer())
        .patch(`/api/v1/sales/invoices/${invoiceId}/status`)
        .set(authHeaders('CASHIER'))
        .send({ paymentStatus: 'PAID' })
        .expect(200);
      expect(paidRes.body.paymentStatus).toBe('PAID');
      expect(paidRes.body.stockRestored).toBe(false);
      expect(paidRes.body.idempotentReplay).toBe(false);

      // Invalid transition PAID -> PENDING -> 409
      await request(app.getHttpServer())
        .patch(`/api/v1/sales/invoices/${invoiceId}/status`)
        .set(authHeaders('CASHIER'))
        .send({ paymentStatus: 'PENDING' })
        .expect(409);

      // PAID -> REFUNDED (restores 3 bottles: 2 -> 5)
      const refund1 = await request(app.getHttpServer())
        .patch(`/api/v1/sales/invoices/${invoiceId}/status`)
        .set(authHeaders('CASHIER'))
        .send({ paymentStatus: 'REFUNDED' })
        .expect(200);
      expect(refund1.body.paymentStatus).toBe('REFUNDED');
      expect(refund1.body.stockRestored).toBe(true);
      expect(refund1.body.idempotentReplay).toBe(false);

      const stockAfterRefund1 = await request(app.getHttpServer())
        .get('/api/v1/items/WINE-TEST-SALE')
        .set(authHeaders('CASHIER'))
        .expect(200);
      expect(stockAfterRefund1.body.stockQty).toBe(5);

      // Double-refund idempotency guard -> stockRestored: false, idempotentReplay: true, stock STILL 5
      const refund2 = await request(app.getHttpServer())
        .patch(`/api/v1/sales/invoices/${invoiceId}/status`)
        .set(authHeaders('CASHIER'))
        .send({ paymentStatus: 'REFUNDED' })
        .expect(200);
      expect(refund2.body.paymentStatus).toBe('REFUNDED');
      expect(refund2.body.stockRestored).toBe(false);
      expect(refund2.body.idempotentReplay).toBe(true);

      const stockAfterRefund2 = await request(app.getHttpServer())
        .get('/api/v1/items/WINE-TEST-SALE')
        .set(authHeaders('CASHIER'))
        .expect(200);
      expect(stockAfterRefund2.body.stockQty).toBe(5);

      // Invalid transition REFUNDED -> PAID -> 409
      await request(app.getHttpServer())
        .patch(`/api/v1/sales/invoices/${invoiceId}/status`)
        .set(authHeaders('CASHIER'))
        .send({ paymentStatus: 'PAID' })
        .expect(409);

      // Daily Sales report
      const dailyRes = await request(app.getHttpServer())
        .get('/api/v1/reports/daily-sales?days=30')
        .set(authHeaders('ANALYST'))
        .expect(200);

      expect(dailyRes.body.totalUnitsSold).toBeGreaterThan(0);
      expect(dailyRes.body.totalRevenue).toBeGreaterThan(0);
      expect(dailyRes.body.grossMargin).toBeGreaterThan(0);
      expect(dailyRes.body.topSellingWines.length).toBeGreaterThan(0);
      expect(dailyRes.body.revenueByCategory.length).toBeGreaterThan(0);
    });
  });

  describe('MCP POST /mcp JSON-RPC 2.0 Gateway', () => {
    it('supports initialize, tools/list (7 tools), all 6 read-only tools, resources/list & resources/read', async () => {
      const initRes = await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('AI_AGENT'))
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
        .expect(200);

      expect(initRes.body.result.protocolVersion).toBe('2024-11-05');
      expect(initRes.body.result.serverInfo.name).toBe('wine-inventory-mcp');

      const toolsListRes = await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('AI_AGENT'))
        .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
        .expect(200);

      const toolNames = toolsListRes.body.result.tools.map((t: any) => t.name);
      expect(toolNames).toHaveLength(7);
      expect(toolNames).toEqual(
        expect.arrayContaining([
          'search_wines',
          'get_wine_profile',
          'get_inventory_summary',
          'get_supplier_inflow_report',
          'get_daily_sales_report',
          'run_ai_demand_forecast',
          'create_draft_purchase_order',
        ]),
      );

      // All 6 read-only tool calls
      const readCalls = [
        { name: 'search_wines', arguments: { category: 'Red', lowStockOnly: false, limit: 10 } },
        { name: 'get_wine_profile', arguments: { sku: 'WINE-RED-001' } },
        { name: 'get_inventory_summary', arguments: {} },
        { name: 'get_supplier_inflow_report', arguments: { months: 6 } },
        { name: 'get_daily_sales_report', arguments: { days: 30 } },
        { name: 'run_ai_demand_forecast', arguments: { horizonDays: 30, lookbackDays: 90 } },
      ];

      for (let idx = 0; idx < readCalls.length; idx++) {
        const res = await request(app.getHttpServer())
          .post('/mcp')
          .set(authHeaders('ANALYST'))
          .send({
            jsonrpc: '2.0',
            id: `read-${idx}`,
            method: 'tools/call',
            params: readCalls[idx],
          })
          .expect(200);

        expect(res.body.error).toBeUndefined();
        expect(res.body.result.isError).toBe(false);
        expect(res.body.result.structuredContent).toBeDefined();
      }

      // resources/list & resources/read
      const resList = await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('ANALYST'))
        .send({ jsonrpc: '2.0', id: 10, method: 'resources/list' })
        .expect(200);

      const uris = resList.body.result.resources.map((r: any) => r.uri);
      expect(uris).toEqual(
        expect.arrayContaining([
          'wine://reports/inventory-summary',
          'wine://reports/supplier-inflow',
          'wine://reports/daily-sales',
          'wine://reports/ai-insights',
        ]),
      );

      for (const uri of uris) {
        const readRes = await request(app.getHttpServer())
          .post('/mcp')
          .set(authHeaders('ANALYST'))
          .send({
            jsonrpc: '2.0',
            id: `res-${uri}`,
            method: 'resources/read',
            params: { uri },
          })
          .expect(200);

        expect(readRes.body.result.contents[0].uri).toBe(uri);
        expect(readRes.body.result.contents[0].mimeType).toBe('application/json');
        expect(() => JSON.parse(readRes.body.result.contents[0].text)).not.toThrow();
      }
    });

    it('returns HTTP 200 with -32600 on malformed JSON-RPC envelope and -32003 when ANALYST calls create_draft_purchase_order', async () => {
      const malformedRes = await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('AI_AGENT'))
        .send({ badEnvelope: true })
        .expect(200);
      expect(malformedRes.body.jsonrpc).toBe('2.0');
      expect(malformedRes.body.error.code).toBe(-32600);

      const analystWriteRes = await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('ANALYST'))
        .send({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: {
            name: 'create_draft_purchase_order',
            arguments: {
              supplierId: 1,
              idempotencyKey: 'e2e-analyst-forbidden',
              items: [{ sku: 'WINE-RED-001', orderedQty: 5 }],
            },
          },
        })
        .expect(200);
      expect(analystWriteRes.body.error.code).toBe(-32003);
    });

    it('enforces DRAFT status, created_by=AI_AGENT:mcp, and idempotencyKey deduplication on create_draft_purchase_order', async () => {
      const idempotencyKey = 'e2e-mcp-draft-key-001';

      // Even if caller attempts to pass status: 'SUBMITTED', server enforces DRAFT + AI_AGENT:mcp
      const firstRes = await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('AI_AGENT'))
        .send({
          jsonrpc: '2.0',
          id: 101,
          method: 'tools/call',
          params: {
            name: 'create_draft_purchase_order',
            arguments: {
              supplierId: 1,
              idempotencyKey,
              status: 'SUBMITTED',
              notes: '[E2E-TEST] MCP governed draft PO',
              items: [{ sku: 'WINE-RED-001', orderedQty: 15 }],
            },
          },
        })
        .expect(200);

      const po1 = firstRes.body.result.structuredContent;
      expect(po1.status).toBe('DRAFT');
      expect(po1.createdBy).toBe('AI_AGENT:mcp');
      expect(po1.deduplicated).toBe(false);

      // Replay with same idempotencyKey -> deduplicated: true, zero duplicate DB row
      const replayRes = await request(app.getHttpServer())
        .post('/mcp')
        .set(authHeaders('AI_AGENT'))
        .send({
          jsonrpc: '2.0',
          id: 102,
          method: 'tools/call',
          params: {
            name: 'create_draft_purchase_order',
            arguments: {
              supplierId: 1,
              idempotencyKey,
              notes: '[E2E-TEST] MCP governed draft PO replay',
              items: [{ sku: 'WINE-RED-001', orderedQty: 15 }],
            },
          },
        })
        .expect(200);

      const po2 = replayRes.body.result.structuredContent;
      expect(po2.id).toBe(po1.id);
      expect(po2.poNumber).toBe(po1.poNumber);
      expect(po2.deduplicated).toBe(true);

      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM purchase_orders WHERE idempotency_key = $1`,
        [idempotencyKey],
      );
      expect(Number(countRes.rows[0].count)).toBe(1);
    });
  });

  describe('ERPNext Integration Contract & Adapter Validation', () => {
    it('validates erpnext/custom_fields.json structure for Item, Supplier, Purchase Order, and POS Invoice', () => {
      const cfPath = path.join(process.cwd(), 'erpnext', 'custom_fields.json');
      const customFields = JSON.parse(fs.readFileSync(cfPath, 'utf8'));

      expect(Array.isArray(customFields)).toBe(true);
      expect(customFields.length).toBeGreaterThanOrEqual(9);

      const byKey = new Map(
        customFields.map((cf: any) => [`${cf.dt}:${cf.fieldname}`, cf]),
      );

      for (const expectedKey of [
        'Item:wine_vintage_year',
        'Item:wine_region',
        'Item:wine_category',
        'Item:wine_reorder_level',
        'Item:wine_lead_time_days',
        'Supplier:wine_default_lead_time_days',
        'Purchase Order:wine_created_by',
        'Purchase Order:wine_idempotency_key',
        'POS Invoice:wine_payment_status',
      ]) {
        const entry: any = byKey.get(expectedKey);
        expect(entry).toBeDefined();
        expect(entry.doctype).toBe('Custom Field');
      }

      expect((byKey.get('Item:wine_category') as any).options).toBe(
        'Red\nWhite\nSparkling\nRose',
      );
      expect((byKey.get('POS Invoice:wine_payment_status') as any).options).toBe(
        'PENDING\nPAID\nREFUNDED',
      );
    });

    it('validates erpnext/seed-erpnext.mjs syntax and executes dry-run against mocked fetch', () => {
      const scriptPath = path.join(process.cwd(), 'erpnext', 'seed-erpnext.mjs');
      execFileSync('node', ['--check', scriptPath], { encoding: 'utf8' });

      const scriptUrl = new URL(`file://${scriptPath}`).href;
      const runnerCode = `
        import { seedErpNext } from ${JSON.stringify(scriptUrl)};
        const calls = [];
        const mockFetch = async (url, init) => {
          calls.push({ url, method: init.method, auth: init.headers.Authorization });
          if (init.method === 'GET') {
            return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
          }
          return new Response(JSON.stringify({ data: { name: 'MOCK' } }), { status: 200 });
        };
        const summary = await seedErpNext({
          baseUrl: 'http://erpnext.mock:8000',
          apiKey: 'mock-key',
          apiSecret: 'mock-secret',
          fetchImpl: mockFetch,
        });
        console.log(JSON.stringify({ summary, calls }));
      `;

      const output = execFileSync('node', ['--input-type=module', '-e', runnerCode], {
        encoding: 'utf8',
      });
      const parsed = JSON.parse(output);

      expect(parsed.summary).toEqual({
        customFields: 9,
        itemGroups: 1,
        suppliers: 4,
        items: 12,
      });
      expect(
        parsed.calls.some((c: any) =>
          c.url.includes('/api/resource/Custom%20Field/'),
        ),
      ).toBe(true);
      expect(
        parsed.calls.every((c: any) => c.auth === 'token mock-key:mock-secret'),
      ).toBe(true);
    });

    it('validates erpnext/property_setters.json, erpnext/desk_ui_config.json, and configure-desk-ui.mjs dry-run', () => {
      const psPath = path.join(process.cwd(), 'erpnext', 'property_setters.json');
      const uiCfgPath = path.join(process.cwd(), 'erpnext', 'desk_ui_config.json');
      const scriptPath = path.join(process.cwd(), 'erpnext', 'configure-desk-ui.mjs');

      execFileSync('node', ['--check', scriptPath], { encoding: 'utf8' });

      const propertySetters = JSON.parse(fs.readFileSync(psPath, 'utf8'));
      const uiCfg = JSON.parse(fs.readFileSync(uiCfgPath, 'utf8'));

      expect(Array.isArray(propertySetters)).toBe(true);
      expect(propertySetters.length).toBeGreaterThanOrEqual(80);
      expect(
        new Set(propertySetters.map((p: any) => p.doc_type)),
      ).toEqual(
        new Set([
          'Item',
          'Supplier',
          'Purchase Order',
          'Purchase Receipt',
          'POS Invoice',
        ]),
      );
      expect(uiCfg.workspaceName).toBe('Wine Cellar');
      expect(uiCfg.numberCards).toHaveLength(4);

      const scriptUrl = new URL(`file://${scriptPath}`).href;
      const runnerCode = `
        import { configureDeskUi } from ${JSON.stringify(scriptUrl)};
        const calls = [];
        const mockFetch = async (url, init = {}) => {
          const u = String(url);
          const method = init.method || 'GET';
          calls.push({ url: u, method });
          if (u.includes('/api/resource/System%20Settings/System%20Settings')) {
            return new Response(JSON.stringify({ data: { setup_complete: 1 } }), { status: 200 });
          }
          if (u.includes('/api/resource/Workspace?')) {
            return new Response(JSON.stringify({ data: [
              { name: 'Wine Cellar', public: 1, is_hidden: 0 },
              { name: 'Manufacturing', public: 1, is_hidden: 0 },
              { name: 'Assets', public: 1, is_hidden: 0 }
            ] }), { status: 200 });
          }
          if (u.includes('/api/resource/Module%20Def?')) {
            return new Response(JSON.stringify({ data: [
              { name: 'Stock' }, { name: 'Buying' }, { name: 'Manufacturing' }, { name: 'Assets' }
            ] }), { status: 200 });
          }
          if (u.includes('/api/resource/Navbar%20Settings/Navbar%20Settings') && method === 'GET') {
            return new Response(JSON.stringify({ data: { help_dropdown: [], settings_dropdown: [] } }), { status: 200 });
          }
          if (u.includes('/api/resource/File?')) {
            return new Response(JSON.stringify({ data: [] }), { status: 200 });
          }
          if (u.includes('/api/method/upload_file')) {
            return new Response(JSON.stringify({ message: { file_url: '/files/vintneros-brand.svg' } }), { status: 200 });
          }
          if (method === 'GET') {
            return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
          }
          return new Response(JSON.stringify({ data: { name: 'MOCK' } }), { status: 200 });
        };
        const summary = await configureDeskUi({
          baseUrl: 'http://erpnext.mock:8000',
          apiKey: 'mock-key',
          apiSecret: 'mock-secret',
          seedMasterData: false,
          fetchImpl: mockFetch,
        });
        console.log(JSON.stringify({ summary, callCount: calls.length }));
      `;

      const output = execFileSync('node', ['--input-type=module', '-e', runnerCode], {
        encoding: 'utf8',
      });
      const parsed = JSON.parse(output);

      expect(parsed.summary.workspace).toBe('Wine Cellar');
      expect(parsed.summary.propertySettersApplied).toBe(propertySetters.length);
      expect(parsed.summary.hiddenWorkspacesCount).toBe(2);
      expect(parsed.summary.blockedModulesCount).toBe(2);
      expect(parsed.summary.brandLogoUrl).toBe('/files/vintneros-brand.svg');
      expect(parsed.summary.demoUsersConfigured).toBe(2);
    });

    it('tests ErpNextClientService in ERP_MODE=erpnext with mocked fetch, URL-encoded DocTypes, and token auth header', async () => {
      const origMode = process.env.ERP_MODE;
      const origUrl = process.env.ERPNEXT_URL;
      const origKey = process.env.ERPNEXT_API_KEY;
      const origSecret = process.env.ERPNEXT_API_SECRET;
      const origFetch = globalThis.fetch;

      try {
        const client = new ErpNextClientService();

        // Local fallback mode
        process.env.ERP_MODE = 'local';
        expect(client.getMode()).toBe('local');
        expect(await client.getResource('Purchase Order', 'PO-1')).toBeNull();
        expect(await client.syncPurchaseOrder({ poNumber: 'PO-1' })).toEqual({
          synced: false,
        });

        // ERPNext mode
        process.env.ERP_MODE = 'erpnext';
        process.env.ERPNEXT_URL = 'http://erpnext.test:8000';
        process.env.ERPNEXT_API_KEY = 'erp-key-1';
        process.env.ERPNEXT_API_SECRET = 'erp-sec-2';

        const fetchCalls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
        globalThis.fetch = jest.fn(async (url: any, init?: any) => {
          fetchCalls.push({
            url: String(url),
            method: init?.method ?? 'GET',
            headers: (init?.headers ?? {}) as Record<string, string>,
          });
          return {
            ok: true,
            status: 200,
            json: async () => ({ data: { name: 'PO-ERP-0001' } }),
          } as Response;
        }) as typeof fetch;

        expect(client.getMode()).toBe('erpnext');
        await client.getResource('Purchase Order', 'PO-2026-0001');
        await client.createResource('POS Invoice', { customer: 'CUST-1' });
        const syncRes = await client.syncPurchaseOrder({
          poNumber: 'PO-2026-9999',
          supplierCode: 'SUP-001',
          items: [{ sku: 'WINE-RED-001', orderedQty: 10, unitCost: 65 }],
        });

        expect(syncRes).toEqual({ synced: true, externalRef: 'PO-ERP-0001' });
        expect(fetchCalls[0].url).toBe(
          'http://erpnext.test:8000/api/resource/Purchase%20Order/PO-2026-0001',
        );
        expect(fetchCalls[0].headers.Authorization).toBe('token erp-key-1:erp-sec-2');
        expect(fetchCalls[1].url).toBe(
          'http://erpnext.test:8000/api/resource/POS%20Invoice',
        );
        expect(fetchCalls[2].url).toBe(
          'http://erpnext.test:8000/api/resource/Purchase%20Order',
        );
      } finally {
        globalThis.fetch = origFetch;
        if (origMode !== undefined) process.env.ERP_MODE = origMode;
        else delete process.env.ERP_MODE;
        if (origUrl !== undefined) process.env.ERPNEXT_URL = origUrl;
        else delete process.env.ERPNEXT_URL;
        if (origKey !== undefined) process.env.ERPNEXT_API_KEY = origKey;
        else delete process.env.ERPNEXT_API_KEY;
        if (origSecret !== undefined) process.env.ERPNEXT_API_SECRET = origSecret;
        else delete process.env.ERPNEXT_API_SECRET;
      }
    });
  });
});
