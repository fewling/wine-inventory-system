import { HttpException, Injectable } from '@nestjs/common';
import { AnalyticsService } from '../analytics/analytics.service';
import { WineCategory } from '../analytics/dto/analytics.dto';
import { Role } from '../common/enums/role.enum';
import { ItemsService } from '../items/items.service';
import { PurchasingService } from '../purchasing/purchasing.service';
import { SalesService } from '../sales/sales.service';

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result: unknown;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

const VALID_CATEGORIES = new Set<WineCategory>([
  'Red',
  'White',
  'Sparkling',
  'Rose',
]);

const MCP_TOOLS = [
  {
    name: 'search_wines',
    description:
      'Search and filter the wine inventory catalog by keyword, category, or low-stock status.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search substring on SKU, wine name, or region' },
        category: {
          type: 'string',
          enum: ['Red', 'White', 'Sparkling', 'Rose'],
        },
        lowStockOnly: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_wine_profile',
    description:
      'Retrieve full metadata, stock level, cost, and recent stock ledger history for a wine SKU.',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: 'Unique wine SKU (e.g., WINE-RED-001)' },
      },
      required: ['sku'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_inventory_summary',
    description:
      'Get the aggregated Inventory Master Summary across all active wine categories.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'get_supplier_inflow_report',
    description:
      'Get supplier purchasing inflow volume, receipt counts, and expenditure by month and supplier.',
    inputSchema: {
      type: 'object',
      properties: {
        months: { type: 'integer', minimum: 1, maximum: 24 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_daily_sales_report',
    description:
      'Get daily sales outflow, revenue, COGS, gross margin, top-selling wines, and category breakdown.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 365 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'run_ai_demand_forecast',
    description:
      'Run deterministic stockout-censored demand forecasting, anomaly detection, slow-mover identification, and reorder recommendations.',
    inputSchema: {
      type: 'object',
      properties: {
        horizonDays: { type: 'integer', minimum: 1, maximum: 90 },
        lookbackDays: { type: 'integer', minimum: 7, maximum: 365 },
        seasonalMultipliers: {
          type: 'object',
          properties: {
            Red: { type: 'number', minimum: 0.1, maximum: 5.0 },
            White: { type: 'number', minimum: 0.1, maximum: 5.0 },
            Sparkling: { type: 'number', minimum: 0.1, maximum: 5.0 },
            Rose: { type: 'number', minimum: 0.1, maximum: 5.0 },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'create_draft_purchase_order',
    description:
      'Create a governed DRAFT purchase order (always DRAFT, attributed to AI_AGENT:mcp, idempotent via idempotencyKey).',
    inputSchema: {
      type: 'object',
      properties: {
        supplierId: { type: 'integer', minimum: 1 },
        idempotencyKey: { type: 'string', minLength: 4, maxLength: 128 },
        notes: { type: 'string', maxLength: 1000 },
        items: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              sku: { type: 'string' },
              orderedQty: { type: 'integer', minimum: 1 },
              unitCost: { type: 'number', minimum: 0 },
            },
            required: ['sku', 'orderedQty'],
            additionalProperties: false,
          },
        },
      },
      required: ['supplierId', 'idempotencyKey', 'items'],
      additionalProperties: false,
    },
  },
];

const MCP_RESOURCES = [
  {
    uri: 'wine://reports/inventory-summary',
    name: 'Inventory Master Summary',
    description: 'Real-time valuation and stock status across wine categories',
    mimeType: 'application/json',
  },
  {
    uri: 'wine://reports/supplier-inflow',
    name: 'Supplier Inflow Analysis',
    description: '6-month purchasing inflow and supplier expenditure breakdown',
    mimeType: 'application/json',
  },
  {
    uri: 'wine://reports/daily-sales',
    name: 'Daily Sales Outflow Report',
    description: '30-day sales volume, revenue, COGS, and gross margin report',
    mimeType: 'application/json',
  },
  {
    uri: 'wine://reports/ai-insights',
    name: 'AI Demand Forecast & Insights',
    description:
      'Stockout-censored demand forecasts, slow movers, z-score anomalies, and reorder suggestions',
    mimeType: 'application/json',
  },
];

@Injectable()
export class McpService {
  constructor(
    private readonly itemsService: ItemsService,
    private readonly purchasingService: PurchasingService,
    private readonly salesService: SalesService,
    private readonly analyticsService: AnalyticsService,
  ) {}

  async handleJsonRpc(
    rawBody: unknown,
    userRole: Role,
  ): Promise<JsonRpcResponse> {
    if (!this.isPlainObject(rawBody)) {
      return this.errorResponse(null, -32600, 'Invalid Request');
    }

    const rawId = rawBody.id;
    const hasValidId =
      typeof rawId === 'string' ||
      (typeof rawId === 'number' && Number.isFinite(rawId));
    const responseId: string | number | null = hasValidId ? rawId : null;

    if (
      rawBody.jsonrpc !== '2.0' ||
      typeof rawBody.method !== 'string' ||
      rawBody.method.trim().length === 0
    ) {
      return this.errorResponse(responseId, -32600, 'Invalid Request');
    }

    const method = rawBody.method.trim();

    // Allow MCP notification without id
    if (method === 'notifications/initialized') {
      return this.successResponse(responseId, {});
    }

    if (!hasValidId) {
      return this.errorResponse(null, -32600, 'Invalid Request: missing id');
    }

    if (
      rawBody.params !== undefined &&
      !this.isPlainObject(rawBody.params)
    ) {
      return this.errorResponse(
        responseId,
        -32602,
        'Invalid Params: params must be an object',
      );
    }

    const params = (rawBody.params ?? {}) as Record<string, unknown>;

    try {
      switch (method) {
        case 'initialize':
          return this.successResponse(responseId, {
            protocolVersion: '2024-11-05',
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: 'wine-inventory-mcp',
              version: '1.0.0',
            },
          });

        case 'tools/list':
          return this.successResponse(responseId, { tools: MCP_TOOLS });

        case 'tools/call':
          return await this.handleToolCall(responseId, params, userRole);

        case 'resources/list':
          return this.successResponse(responseId, {
            resources: MCP_RESOURCES,
          });

        case 'resources/read':
          return await this.handleResourceRead(responseId, params);

        default:
          return this.errorResponse(
            responseId,
            -32601,
            `Method not found: ${method}`,
          );
      }
    } catch (err) {
      if (err instanceof HttpException) {
        const status = err.getStatus();
        if (status === 403) {
          return this.errorResponse(responseId, -32003, err.message);
        }
        if (status === 400 || status === 404 || status === 409) {
          return this.errorResponse(responseId, -32602, err.message);
        }
      }
      return this.errorResponse(responseId, -32603, 'Internal error');
    }
  }

  private async handleToolCall(
    id: string | number | null,
    params: Record<string, unknown>,
    userRole: Role,
  ): Promise<JsonRpcResponse> {
    if (typeof params.name !== 'string' || params.name.trim().length === 0) {
      return this.errorResponse(
        id,
        -32602,
        'Invalid Params: tool name is required',
      );
    }

    if (
      params.arguments !== undefined &&
      !this.isPlainObject(params.arguments)
    ) {
      return this.errorResponse(
        id,
        -32602,
        'Invalid Params: arguments must be an object',
      );
    }

    const toolName = params.name.trim();
    const args = (params.arguments ?? {}) as Record<string, unknown>;

    let resultData: unknown;

    switch (toolName) {
      case 'search_wines': {
        if (args.query !== undefined && typeof args.query !== 'string') {
          return this.errorResponse(id, -32602, 'Invalid query parameter');
        }
        if (
          args.category !== undefined &&
          (typeof args.category !== 'string' ||
            !VALID_CATEGORIES.has(args.category as WineCategory))
        ) {
          return this.errorResponse(id, -32602, 'Invalid category parameter');
        }
        if (
          args.lowStockOnly !== undefined &&
          typeof args.lowStockOnly !== 'boolean'
        ) {
          return this.errorResponse(
            id,
            -32602,
            'Invalid lowStockOnly parameter',
          );
        }
        if (
          args.limit !== undefined &&
          (!Number.isInteger(args.limit) ||
            (args.limit as number) < 1 ||
            (args.limit as number) > 200)
        ) {
          return this.errorResponse(id, -32602, 'Invalid limit parameter');
        }

        resultData = await this.itemsService.findAll({
          search: args.query as string | undefined,
          category: args.category as WineCategory | undefined,
          lowStockOnly: args.lowStockOnly as boolean | undefined,
          limit: args.limit as number | undefined,
        });
        break;
      }

      case 'get_wine_profile': {
        if (typeof args.sku !== 'string' || args.sku.trim().length === 0) {
          return this.errorResponse(
            id,
            -32602,
            'Invalid Params: sku is required',
          );
        }
        resultData = await this.itemsService.findOne(args.sku.trim());
        break;
      }

      case 'get_inventory_summary': {
        resultData = await this.itemsService.getInventorySummary();
        break;
      }

      case 'get_supplier_inflow_report': {
        if (
          args.months !== undefined &&
          (!Number.isInteger(args.months) ||
            (args.months as number) < 1 ||
            (args.months as number) > 24)
        ) {
          return this.errorResponse(id, -32602, 'Invalid months parameter');
        }
        resultData = await this.purchasingService.getSupplierInflowReport(
          args.months as number | undefined,
        );
        break;
      }

      case 'get_daily_sales_report': {
        if (
          args.days !== undefined &&
          (!Number.isInteger(args.days) ||
            (args.days as number) < 1 ||
            (args.days as number) > 365)
        ) {
          return this.errorResponse(id, -32602, 'Invalid days parameter');
        }
        resultData = await this.salesService.getDailySalesReport(
          args.days as number | undefined,
        );
        break;
      }

      case 'run_ai_demand_forecast': {
        if (
          args.horizonDays !== undefined &&
          (!Number.isInteger(args.horizonDays) ||
            (args.horizonDays as number) < 1 ||
            (args.horizonDays as number) > 90)
        ) {
          return this.errorResponse(
            id,
            -32602,
            'Invalid horizonDays parameter',
          );
        }
        if (
          args.lookbackDays !== undefined &&
          (!Number.isInteger(args.lookbackDays) ||
            (args.lookbackDays as number) < 7 ||
            (args.lookbackDays as number) > 365)
        ) {
          return this.errorResponse(
            id,
            -32602,
            'Invalid lookbackDays parameter',
          );
        }

        let seasonalMultipliers: Partial<Record<WineCategory, number>> | undefined;
        if (args.seasonalMultipliers !== undefined) {
          if (!this.isPlainObject(args.seasonalMultipliers)) {
            return this.errorResponse(
              id,
              -32602,
              'Invalid seasonalMultipliers parameter',
            );
          }
          seasonalMultipliers = {};
          for (const [k, v] of Object.entries(args.seasonalMultipliers)) {
            if (!VALID_CATEGORIES.has(k as WineCategory)) {
              return this.errorResponse(
                id,
                -32602,
                `Invalid category in seasonalMultipliers: ${k}`,
              );
            }
            if (typeof v !== 'number' || !Number.isFinite(v) || v < 0.1 || v > 5.0) {
              return this.errorResponse(
                id,
                -32602,
                `Invalid multiplier for ${k}: must be between 0.1 and 5.0`,
              );
            }
            seasonalMultipliers[k as WineCategory] = v;
          }
        }

        resultData = await this.analyticsService.generateInsights({
          horizonDays: args.horizonDays as number | undefined,
          lookbackDays: args.lookbackDays as number | undefined,
          seasonalMultipliers,
        });
        break;
      }

      case 'create_draft_purchase_order': {
        if (
          userRole !== Role.ADMIN &&
          userRole !== Role.BUYER &&
          userRole !== Role.AI_AGENT
        ) {
          return this.errorResponse(
            id,
            -32003,
            `Forbidden: Role ${userRole} is not allowed to execute create_draft_purchase_order`,
          );
        }

        if (
          typeof args.supplierId !== 'number' ||
          !Number.isInteger(args.supplierId) ||
          args.supplierId < 1
        ) {
          return this.errorResponse(
            id,
            -32602,
            'Invalid Params: supplierId must be a positive integer',
          );
        }

        if (
          typeof args.idempotencyKey !== 'string' ||
          args.idempotencyKey.trim().length < 4 ||
          args.idempotencyKey.trim().length > 128
        ) {
          return this.errorResponse(
            id,
            -32602,
            'Invalid Params: idempotencyKey must be a string between 4 and 128 characters',
          );
        }

        if (args.notes !== undefined && typeof args.notes !== 'string') {
          return this.errorResponse(
            id,
            -32602,
            'Invalid Params: notes must be a string',
          );
        }

        if (!Array.isArray(args.items) || args.items.length === 0) {
          return this.errorResponse(
            id,
            -32602,
            'Invalid Params: items must be a non-empty array',
          );
        }

        const parsedItems: Array<{
          sku: string;
          orderedQty: number;
          unitCost?: number;
        }> = [];
        for (const item of args.items) {
          if (!this.isPlainObject(item)) {
            return this.errorResponse(
              id,
              -32602,
              'Invalid Params: each item must be an object',
            );
          }
          if (typeof item.sku !== 'string' || item.sku.trim().length === 0) {
            return this.errorResponse(
              id,
              -32602,
              'Invalid Params: item.sku must be a non-empty string',
            );
          }
          if (
            typeof item.orderedQty !== 'number' ||
            !Number.isInteger(item.orderedQty) ||
            item.orderedQty < 1
          ) {
            return this.errorResponse(
              id,
              -32602,
              'Invalid Params: item.orderedQty must be an integer >= 1',
            );
          }
          if (
            item.unitCost !== undefined &&
            (typeof item.unitCost !== 'number' ||
              !Number.isFinite(item.unitCost) ||
              item.unitCost < 0)
          ) {
            return this.errorResponse(
              id,
              -32602,
              'Invalid Params: item.unitCost must be a number >= 0',
            );
          }
          parsedItems.push({
            sku: item.sku.trim(),
            orderedQty: item.orderedQty,
            ...(item.unitCost !== undefined ? { unitCost: item.unitCost } : {}),
          });
        }

        resultData = await this.purchasingService.createDraftOrderFromMcp({
          supplierId: args.supplierId,
          idempotencyKey: args.idempotencyKey.trim(),
          items: parsedItems,
          notes: args.notes as string | undefined,
        });
        break;
      }

      default:
        return this.errorResponse(
          id,
          -32601,
          `Method not found: unknown tool ${toolName}`,
        );
    }

    return this.successResponse(id, {
      content: [{ type: 'text', text: JSON.stringify(resultData) }],
      structuredContent: resultData,
      isError: false,
    });
  }

  private async handleResourceRead(
    id: string | number | null,
    params: Record<string, unknown>,
  ): Promise<JsonRpcResponse> {
    if (typeof params.uri !== 'string' || params.uri.trim().length === 0) {
      return this.errorResponse(
        id,
        -32602,
        'Invalid Params: uri is required',
      );
    }

    const uri = params.uri.trim();
    let data: unknown;

    switch (uri) {
      case 'wine://reports/inventory-summary':
        data = await this.itemsService.getInventorySummary();
        break;
      case 'wine://reports/supplier-inflow':
        data = await this.purchasingService.getSupplierInflowReport(6);
        break;
      case 'wine://reports/daily-sales':
        data = await this.salesService.getDailySalesReport(30);
        break;
      case 'wine://reports/ai-insights':
        data = await this.analyticsService.generateInsights();
        break;
      default:
        return this.errorResponse(
          id,
          -32602,
          `Invalid Params: unknown resource URI ${uri}`,
        );
    }

    return this.successResponse(id, {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(data),
        },
      ],
    });
  }

  private successResponse(
    id: string | number | null,
    result: unknown,
  ): JsonRpcSuccessResponse {
    return {
      jsonrpc: '2.0',
      id,
      result,
    };
  }

  private errorResponse(
    id: string | number | null,
    code: number,
    message: string,
    data?: unknown,
  ): JsonRpcErrorResponse {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {}),
      },
    };
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
