import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AnalyticsService } from '../analytics/analytics.service';
import { Roles } from '../common/auth.guard';
import { DatabaseService } from '../database/database.service';
import { SalesService } from '../sales/sales.service';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
}

const MCP_PROTOCOL_VERSION = '2024-11-05';

const MCP_TOOLS = [
  {
    name: 'search_wines',
    description:
      'Search active wines in the catalog by keyword (name, SKU, region), category, or low-stock filter.',
    inputSchema: {
      type: 'object',
      properties: {
        search: {
          type: 'string',
          description: 'Optional substring matching wine_name, sku, or region',
        },
        category: {
          type: 'string',
          enum: ['Red', 'White', 'Sparkling', 'Rose'],
          description: 'Optional wine category filter',
        },
        lowStock: {
          type: 'boolean',
          description:
            'If true, only return wines where current_stock <= reorder_level',
        },
      },
    },
  },
  {
    name: 'get_wine_profile',
    description:
      'Retrieve full profile of a single wine by numeric id or SKU, including preferred supplier and recent stock movements.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Numeric wine ID' },
        sku: { type: 'string', description: 'Wine SKU (e.g. WINE-RED-001)' },
      },
    },
  },
  {
    name: 'get_inventory_summary',
    description:
      'Get high-level inventory KPIs: total SKUs, bottles on hand, cost & retail valuation, low-stock and out-of-stock counts, and breakdown by category.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_supplier_inflow_report',
    description:
      'Get supplier purchasing & receiving inflow summary across purchase orders and goods received notes (GRNs).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_daily_sales_report',
    description:
      'Get daily sales outflow report by category, category contribution, top selling wines, and totals.',
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 365,
          default: 30,
          description: 'Lookback window in days (default 30)',
        },
      },
    },
  },
  {
    name: 'run_ai_demand_forecast',
    description:
      'Run the AI demand forecasting engine to compute stockout risk, restocking alerts, slow movers, sales anomalies, and supplier-grouped reorder recommendations.',
    inputSchema: {
      type: 'object',
      properties: {
        horizonDays: {
          type: 'integer',
          minimum: 1,
          maximum: 365,
          default: 30,
        },
        seasonalMultipliers: {
          type: 'object',
          properties: {
            Red: { type: 'number' },
            White: { type: 'number' },
            Sparkling: { type: 'number' },
            Rose: { type: 'number' },
          },
        },
      },
    },
  },
  {
    name: 'create_draft_purchase_order',
    description:
      'Create a DRAFT purchase order for human buyer review. Always enforces status=DRAFT and actor=AI_AGENT:mcp with optional idempotency_key deduplication.',
    inputSchema: {
      type: 'object',
      required: ['supplier_id', 'items'],
      properties: {
        supplier_id: { type: 'integer' },
        idempotency_key: { type: 'string' },
        notes: { type: 'string' },
        items: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['quantity_ordered'],
            properties: {
              wine_id: { type: 'integer' },
              sku: { type: 'string' },
              quantity_ordered: { type: 'integer', minimum: 1 },
              unit_purchase_cost: { type: 'number', minimum: 0 },
            },
          },
        },
      },
    },
  },
];

const MCP_RESOURCES = [
  {
    uri: 'wine://reports/inventory-summary',
    name: 'Inventory Summary Report',
    description:
      'Real-time wine inventory valuation, stock health, and category breakdown.',
    mimeType: 'application/json',
  },
  {
    uri: 'wine://reports/ai-insights',
    name: 'AI Demand Forecast & Restocking Insights',
    description:
      'Latest AI demand forecast, restocking alerts, slow movers, anomalies, and draft PO recommendations.',
    mimeType: 'application/json',
  },
];

@ApiTags('MCP Server')
@ApiSecurity('api-key')
@Controller('mcp')
export class McpController {
  constructor(
    private readonly db: DatabaseService,
    private readonly salesService: SalesService,
    private readonly analyticsService: AnalyticsService,
  ) {}

  @Post()
  @HttpCode(200)
  @Roles('ADMIN', 'ANALYST', 'BUYER', 'AI_AGENT')
  @ApiOperation({
    summary: 'JSON-RPC 2.0 Model Context Protocol (MCP) endpoint',
  })
  async handleRpc(@Body() body: JsonRpcRequest) {
    const id = body?.id ?? null;

    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return this.rpcError(id, -32600, 'Invalid JSON-RPC 2.0 request');
    }

    const params = body.params || {};

    try {
      switch (body.method) {
        case 'initialize':
          return this.rpcResult(id, {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: 'wine-inventory-mcp',
              version: '1.0.0',
            },
          });

        case 'notifications/initialized':
          return this.rpcResult(id, { acknowledged: true });

        case 'tools/list':
          return this.rpcResult(id, { tools: MCP_TOOLS });

        case 'tools/call': {
          const toolName = params.name;
          const args = params.arguments || {};
          if (typeof toolName !== 'string' || !toolName) {
            return this.rpcError(id, -32602, 'Missing tool name in params.name');
          }
          const toolResult = await this.executeTool(toolName, args);
          return this.rpcResult(id, {
            content: [
              {
                type: 'text',
                text: JSON.stringify(toolResult, null, 2),
              },
            ],
            isError: false,
          });
        }

        case 'resources/list':
          return this.rpcResult(id, { resources: MCP_RESOURCES });

        case 'resources/read': {
          const uri = params.uri;
          if (typeof uri !== 'string' || !uri) {
            return this.rpcError(
              id,
              -32602,
              'Missing resource uri in params.uri',
            );
          }
          const resourceData = await this.readResource(uri);
          return this.rpcResult(id, {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(resourceData, null, 2),
              },
            ],
          });
        }

        default:
          return this.rpcError(id, -32601, `Method not found: ${body.method}`);
      }
    } catch (err: any) {
      const status = err?.getStatus ? err.getStatus() : 500;
      const code = status >= 400 && status < 500 ? -32602 : -32603;
      return this.rpcError(
        id,
        code,
        err?.message || 'Internal MCP server error',
      );
    }
  }

  private rpcResult(id: string | number | null, result: any) {
    return { jsonrpc: '2.0', id, result };
  }

  private rpcError(
    id: string | number | null,
    code: number,
    message: string,
    data?: any,
  ) {
    return {
      jsonrpc: '2.0',
      id,
      error: data !== undefined ? { code, message, data } : { code, message },
    };
  }

  private async executeTool(name: string, args: Record<string, any>) {
    switch (name) {
      case 'search_wines':
        return this.toolSearchWines(args);
      case 'get_wine_profile':
        return this.toolGetWineProfile(args);
      case 'get_inventory_summary':
        return this.toolGetInventorySummary();
      case 'get_supplier_inflow_report':
        return this.toolGetSupplierInflowReport();
      case 'get_daily_sales_report':
        return this.salesService.getDailyOutflowReport(
          args.days !== undefined ? Number(args.days) : 30,
        );
      case 'run_ai_demand_forecast':
        return this.analyticsService.runInsights({
          horizonDays:
            args.horizonDays !== undefined
              ? Number(args.horizonDays)
              : undefined,
          seasonalMultipliers: args.seasonalMultipliers,
        });
      case 'create_draft_purchase_order':
        return this.analyticsService.createDraftPoFromRecommendation(
          {
            supplier_id: Number(args.supplier_id),
            idempotency_key: args.idempotency_key,
            notes: args.notes,
            items: Array.isArray(args.items)
              ? args.items.map((item: any) => ({
                  wine_id:
                    item.wine_id !== undefined
                      ? Number(item.wine_id)
                      : undefined,
                  sku: item.sku,
                  quantity_ordered: Number(item.quantity_ordered),
                  unit_purchase_cost:
                    item.unit_purchase_cost !== undefined
                      ? Number(item.unit_purchase_cost)
                      : undefined,
                }))
              : [],
          },
          'AI_AGENT:mcp',
        );
      default:
        throw new Error(`Unknown MCP tool: ${name}`);
    }
  }

  private async readResource(uri: string) {
    switch (uri) {
      case 'wine://reports/inventory-summary':
        return this.toolGetInventorySummary();
      case 'wine://reports/ai-insights':
        return this.analyticsService.runInsights({});
      default:
        throw new Error(`Unknown MCP resource URI: ${uri}`);
    }
  }

  private async toolSearchWines(args: Record<string, any>) {
    const conditions: string[] = ['w.is_active = TRUE'];
    const params: any[] = [];

    if (args.search && String(args.search).trim()) {
      params.push(`%${String(args.search).trim()}%`);
      conditions.push(
        `(w.wine_name ILIKE $${params.length} OR w.sku ILIKE $${params.length} OR w.region ILIKE $${params.length})`,
      );
    }

    if (args.category && String(args.category).trim()) {
      params.push(String(args.category).trim());
      conditions.push(`w.category = $${params.length}`);
    }

    if (args.lowStock === true || args.lowStock === 'true') {
      conditions.push('w.current_stock <= w.reorder_level');
    }

    const res = await this.db.query(
      `SELECT
         w.id,
         w.sku,
         w.wine_name,
         w.vintage_year,
         w.region,
         w.category,
         w.unit_cost::float AS unit_cost,
         w.selling_price::float AS selling_price,
         w.reorder_level,
         w.current_stock,
         w.lead_time_days,
         w.preferred_supplier_id,
         s.name AS preferred_supplier_name
       FROM wines w
       LEFT JOIN suppliers s ON s.id = w.preferred_supplier_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY w.current_stock ASC, w.sku ASC`,
      params,
    );

    return { count: res.rows.length, wines: res.rows };
  }

  private async toolGetWineProfile(args: Record<string, any>) {
    let wineRes;
    if (args.id !== undefined && args.id !== null) {
      wineRes = await this.db.query(
        `SELECT
           w.*,
           w.unit_cost::float AS unit_cost,
           w.selling_price::float AS selling_price,
           s.name AS preferred_supplier_name,
           s.country AS preferred_supplier_country
         FROM wines w
         LEFT JOIN suppliers s ON s.id = w.preferred_supplier_id
         WHERE w.id = $1`,
        [Number(args.id)],
      );
    } else if (args.sku && String(args.sku).trim()) {
      wineRes = await this.db.query(
        `SELECT
           w.*,
           w.unit_cost::float AS unit_cost,
           w.selling_price::float AS selling_price,
           s.name AS preferred_supplier_name,
           s.country AS preferred_supplier_country
         FROM wines w
         LEFT JOIN suppliers s ON s.id = w.preferred_supplier_id
         WHERE w.sku = $1`,
        [String(args.sku).trim()],
      );
    } else {
      throw new Error('get_wine_profile requires either id or sku');
    }

    if (wineRes.rows.length === 0) {
      throw new Error('Wine not found');
    }

    const wine = wineRes.rows[0];
    const movementsRes = await this.db.query(
      `SELECT
         id,
         movement_type,
         quantity_delta,
         unit_cost_snapshot::float AS unit_cost_snapshot,
         reference_type,
         reference_id,
         actor,
         created_at
       FROM stock_movements
       WHERE wine_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 20`,
      [wine.id],
    );

    return {
      wine,
      recent_movements: movementsRes.rows,
    };
  }

  private async toolGetInventorySummary() {
    const [summaryRes, byCategoryRes] = await Promise.all([
      this.db.query(
        `SELECT
           COUNT(*)::int AS total_skus,
           COALESCE(SUM(current_stock), 0)::int AS total_bottles,
           COALESCE(ROUND(SUM(current_stock * unit_cost)::numeric, 2), 0)::float AS total_cost_value,
           COALESCE(ROUND(SUM(current_stock * selling_price)::numeric, 2), 0)::float AS total_retail_value,
           COUNT(*) FILTER (WHERE current_stock <= reorder_level)::int AS low_stock_count,
           COUNT(*) FILTER (WHERE current_stock = 0)::int AS out_of_stock_count
         FROM wines
         WHERE is_active = TRUE`,
      ),
      this.db.query(
        `SELECT
           category,
           COUNT(*)::int AS sku_count,
           COALESCE(SUM(current_stock), 0)::int AS total_bottles,
           COALESCE(ROUND(SUM(current_stock * unit_cost)::numeric, 2), 0)::float AS cost_value,
           COALESCE(ROUND(SUM(current_stock * selling_price)::numeric, 2), 0)::float AS retail_value,
           COUNT(*) FILTER (WHERE current_stock <= reorder_level)::int AS low_stock_count
         FROM wines
         WHERE is_active = TRUE
         GROUP BY category
         ORDER BY cost_value DESC`,
      ),
    ]);

    return {
      summary: summaryRes.rows[0],
      byCategory: byCategoryRes.rows,
    };
  }

  private async toolGetSupplierInflowReport() {
    const [supplierRes, recentGrnsRes] = await Promise.all([
      this.db.query(
        `SELECT
           s.id AS supplier_id,
           s.supplier_code,
           s.name AS supplier_name,
           s.country,
           s.default_lead_time_days,
           COUNT(DISTINCT po.id)::int AS po_count,
           COUNT(DISTINCT grn.id)::int AS grn_count,
           COALESCE(SUM(grn.total_units_received), 0)::int AS total_units_received,
           COALESCE(ROUND(SUM(grn.total_received_cost)::numeric, 2), 0)::float AS total_received_cost
         FROM suppliers s
         LEFT JOIN purchase_orders po ON po.supplier_id = s.id
         LEFT JOIN goods_received_notes grn ON grn.supplier_id = s.id
         GROUP BY s.id
         ORDER BY total_received_cost DESC, s.id ASC`,
      ),
      this.db.query(
        `SELECT
           grn.id,
           grn.grn_number,
           po.po_number,
           s.name AS supplier_name,
           grn.receiving_date,
           grn.total_units_received,
           grn.total_received_cost::float AS total_received_cost,
           grn.received_by
         FROM goods_received_notes grn
         JOIN purchase_orders po ON po.id = grn.purchase_order_id
         JOIN suppliers s ON s.id = grn.supplier_id
         ORDER BY grn.receiving_date DESC, grn.id DESC
         LIMIT 20`,
      ),
    ]);

    return {
      suppliers: supplierRes.rows,
      recentGrns: recentGrnsRes.rows,
    };
  }
}
