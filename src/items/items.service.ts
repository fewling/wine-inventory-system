import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { DatabaseService } from '../database/database.service';
import {
  CreateItemDto,
  ImportCsvErrorDto,
  ImportCsvResultDto,
  InventoryCategorySummaryDto,
  InventorySummaryReportDto,
  StockLedgerEntryDto,
  UpdateItemDto,
  WineCategory,
  WineItemDto,
  WineProfileDto,
} from './dto/item.dto';

interface WineRow {
  id: number;
  sku: string;
  wine_name: string;
  vintage_year: number;
  region: string;
  category: WineCategory;
  unit_cost: string | number;
  selling_price: string | number;
  stock_qty: number;
  reorder_level: number;
  lead_time_days: number;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

interface StockLedgerRow {
  id: number;
  sku: string;
  voucher_type: string;
  voucher_no: string;
  qty_delta: number;
  qty_after: number;
  unit_cost: string | number;
  valuation_rate_after: string | number;
  posting_at: Date | string;
}

const SORT_COLUMN_MAP: Record<string, string> = {
  sku: 'sku',
  wine_name: 'wine_name',
  vintage_year: 'vintage_year',
  unit_cost: 'unit_cost',
  selling_price: 'selling_price',
  stock_qty: 'stock_qty',
};

const SKU_REGEX = /^[A-Za-z0-9._][A-Za-z0-9._-]{1,63}$/;
const FORMULA_PREFIX_REGEX = /^[\s\t\r]*[=+\-@]|^[\t\r]/;

@Injectable()
export class ItemsService {
  constructor(private readonly db: DatabaseService) {}

  private mapWineRow(row: WineRow): WineItemDto {
    const stockQty = Number(row.stock_qty);
    const reorderLevel = Number(row.reorder_level);
    return {
      id: Number(row.id),
      sku: row.sku,
      wineName: row.wine_name,
      vintageYear: Number(row.vintage_year),
      region: row.region,
      category: row.category,
      unitCost: Number(row.unit_cost),
      sellingPrice: Number(row.selling_price),
      stockQty,
      reorderLevel,
      leadTimeDays: Number(row.lead_time_days),
      isActive: Boolean(row.is_active),
      isLowStock: stockQty <= reorderLevel,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  private mapLedgerRow(row: StockLedgerRow): StockLedgerEntryDto {
    return {
      id: Number(row.id),
      sku: row.sku,
      voucherType: row.voucher_type,
      voucherNo: row.voucher_no,
      qtyDelta: Number(row.qty_delta),
      qtyAfter: Number(row.qty_after),
      unitCost: Number(row.unit_cost),
      valuationRateAfter: Number(row.valuation_rate_after),
      postingAt: new Date(row.posting_at).toISOString(),
    };
  }

  async findAll(query?: {
    category?: 'Red' | 'White' | 'Sparkling' | 'Rose';
    search?: string;
    lowStockOnly?: boolean;
    activeOnly?: boolean;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    limit?: number;
    offset?: number;
  }): Promise<{ items: WineItemDto[]; total: number; limit: number; offset: number }> {
    const conditions: string[] = [];
    const params: any[] = [];

    const activeOnly =
      query?.activeOnly === undefined
        ? true
        : query.activeOnly === true || (query.activeOnly as unknown) === 'true';

    if (activeOnly) {
      conditions.push(`is_active = TRUE`);
    }

    if (query?.category) {
      params.push(query.category);
      conditions.push(`category = $${params.length}`);
    }

    if (query?.search && query.search.trim().length > 0) {
      params.push(`%${query.search.trim()}%`);
      const idx = params.length;
      conditions.push(
        `(sku ILIKE $${idx} OR wine_name ILIKE $${idx} OR region ILIKE $${idx})`,
      );
    }

    const lowStockOnly =
      query?.lowStockOnly === true || (query?.lowStockOnly as unknown) === 'true';
    if (lowStockOnly) {
      conditions.push(`stock_qty <= reorder_level`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const sortColumn = SORT_COLUMN_MAP[query?.sortBy || 'sku'] || 'sku';
    const sortDirection = query?.sortOrder === 'desc' ? 'DESC' : 'ASC';
    const limit = Math.min(200, Math.max(1, Number(query?.limit ?? 50)));
    const offset = Math.max(0, Number(query?.offset ?? 0));

    const countResult = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM wines ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.count ?? 0);

    const dataParams = [...params, limit, offset];
    const itemsResult = await this.db.query<WineRow>(
      `SELECT id, sku, wine_name, vintage_year, region, category,
              unit_cost, selling_price, stock_qty, reorder_level,
              lead_time_days, is_active, created_at, updated_at
       FROM wines
       ${whereClause}
       ORDER BY ${sortColumn} ${sortDirection}, id ASC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    return {
      items: itemsResult.rows.map((r) => this.mapWineRow(r)),
      total,
      limit,
      offset,
    };
  }

  async findOne(sku: string): Promise<WineProfileDto> {
    const wineResult = await this.db.query<WineRow>(
      `SELECT id, sku, wine_name, vintage_year, region, category,
              unit_cost, selling_price, stock_qty, reorder_level,
              lead_time_days, is_active, created_at, updated_at
       FROM wines
       WHERE sku = $1`,
      [sku],
    );

    const wineRow = wineResult.rows[0];
    if (!wineRow) {
      throw new NotFoundException(`Wine SKU '${sku}' not found`);
    }

    const ledgerResult = await this.db.query<StockLedgerRow>(
      `SELECT id, sku, voucher_type, voucher_no, qty_delta, qty_after,
              unit_cost, valuation_rate_after, posting_at
       FROM stock_ledger_entries
       WHERE sku = $1
       ORDER BY posting_at DESC, id DESC
       LIMIT 20`,
      [sku],
    );

    return {
      ...this.mapWineRow(wineRow),
      recentLedger: ledgerResult.rows.map((r) => this.mapLedgerRow(r)),
    };
  }

  async create(dto: CreateItemDto): Promise<WineItemDto> {
    return this.db.withTransaction(async (client) => {
      const existing = await client.query<{ id: number }>(
        `SELECT id FROM wines WHERE sku = $1`,
        [dto.sku],
      );
      if (existing.rows.length > 0) {
        throw new ConflictException(`Wine SKU '${dto.sku}' already exists`);
      }

      const stockQty = dto.stockQty ?? 0;
      const reorderLevel = dto.reorderLevel ?? 10;
      const leadTimeDays = dto.leadTimeDays ?? 7;

      const insertRes = await client.query<WineRow>(
        `INSERT INTO wines (
           sku, wine_name, vintage_year, region, category,
           unit_cost, selling_price, stock_qty, reorder_level, lead_time_days
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, sku, wine_name, vintage_year, region, category,
                   unit_cost, selling_price, stock_qty, reorder_level,
                   lead_time_days, is_active, created_at, updated_at`,
        [
          dto.sku,
          dto.wineName.trim(),
          dto.vintageYear,
          dto.region.trim(),
          dto.category,
          dto.unitCost,
          dto.sellingPrice,
          stockQty,
          reorderLevel,
          leadTimeDays,
        ],
      );

      if (stockQty > 0) {
        await client.query(
          `INSERT INTO stock_ledger_entries (
             sku, voucher_type, voucher_no, qty_delta, qty_after,
             unit_cost, valuation_rate_after
           )
           VALUES ($1, 'OPENING', $2, $3, $4, $5, $6)`,
          [
            dto.sku,
            `OPENING-${dto.sku}`,
            stockQty,
            stockQty,
            dto.unitCost,
            dto.unitCost,
          ],
        );
      }

      return this.mapWineRow(insertRes.rows[0]);
    });
  }

  async update(sku: string, dto: UpdateItemDto): Promise<WineItemDto> {
    const sets: string[] = [];
    const params: any[] = [];

    if (dto.wineName !== undefined) {
      params.push(dto.wineName.trim());
      sets.push(`wine_name = $${params.length}`);
    }
    if (dto.vintageYear !== undefined) {
      params.push(dto.vintageYear);
      sets.push(`vintage_year = $${params.length}`);
    }
    if (dto.region !== undefined) {
      params.push(dto.region.trim());
      sets.push(`region = $${params.length}`);
    }
    if (dto.category !== undefined) {
      params.push(dto.category);
      sets.push(`category = $${params.length}`);
    }
    if (dto.sellingPrice !== undefined) {
      params.push(dto.sellingPrice);
      sets.push(`selling_price = $${params.length}`);
    }
    if (dto.reorderLevel !== undefined) {
      params.push(dto.reorderLevel);
      sets.push(`reorder_level = $${params.length}`);
    }
    if (dto.leadTimeDays !== undefined) {
      params.push(dto.leadTimeDays);
      sets.push(`lead_time_days = $${params.length}`);
    }
    if (dto.isActive !== undefined) {
      params.push(dto.isActive);
      sets.push(`is_active = $${params.length}`);
    }

    if (sets.length === 0) {
      const profile = await this.findOne(sku);
      const { recentLedger: _omit, ...item } = profile;
      return item;
    }

    params.push(sku);
    const result = await this.db.query<WineRow>(
      `UPDATE wines
       SET ${sets.join(', ')}
       WHERE sku = $${params.length}
       RETURNING id, sku, wine_name, vintage_year, region, category,
                 unit_cost, selling_price, stock_qty, reorder_level,
                 lead_time_days, is_active, created_at, updated_at`,
      params,
    );

    if (result.rows.length === 0) {
      throw new NotFoundException(`Wine SKU '${sku}' not found`);
    }

    return this.mapWineRow(result.rows[0]);
  }

  async importCsv(rawCsv: string): Promise<ImportCsvResultDto> {
    if (!rawCsv || rawCsv.trim().length === 0) {
      throw new BadRequestException('CSV content is empty');
    }

    let records: Record<string, string>[];
    try {
      records = parse(rawCsv, {
        columns: true,
        skip_empty_lines: true,
        trim: false,
        bom: true,
        relax_column_count: true,
      }) as Record<string, string>[];
    } catch {
      throw new BadRequestException('Malformed CSV content');
    }

    const errors: ImportCsvErrorDto[] = [];
    let imported = 0;
    let updated = 0;
    let rejected = 0;
    let sanitizedCount = 0;

    for (let i = 0; i < records.length; i++) {
      const rowNum = i + 1;
      const row = records[i];

      const rawSku = String(row.sku ?? '');
      const sku = rawSku.trim();
      if (FORMULA_PREFIX_REGEX.test(rawSku) || !SKU_REGEX.test(sku)) {
        rejected++;
        errors.push({
          row: rowNum,
          sku: sku || undefined,
          error: 'Invalid or unsafe SKU format',
        });
        continue;
      }

      const wineNameSanitized = this.sanitizeTextField(
        String(row.wine_name ?? ''),
      );
      if (
        !wineNameSanitized.value ||
        wineNameSanitized.value.length < 2 ||
        wineNameSanitized.value.length > 255
      ) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'Invalid or empty wine_name after sanitization',
        });
        continue;
      }

      const regionSanitized = this.sanitizeTextField(String(row.region ?? ''));
      if (
        !regionSanitized.value ||
        regionSanitized.value.length < 1 ||
        regionSanitized.value.length > 128
      ) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'Invalid or empty region after sanitization',
        });
        continue;
      }

      const category = this.normalizeCategory(String(row.category ?? ''));
      if (!category) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'category must be one of Red, White, Sparkling, Rose',
        });
        continue;
      }

      const vintageYear = this.parseStrictInt(
        row.vintage_year,
        1900,
        2100,
        false,
      );
      if (vintageYear === null) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'vintage_year must be an integer between 1900 and 2100',
        });
        continue;
      }

      const unitCost = this.parseStrictNumber(row.unit_cost, 0);
      if (unitCost === null) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'unit_cost must be a finite number >= 0',
        });
        continue;
      }

      const sellingPrice = this.parseStrictNumber(row.selling_price, 0);
      if (sellingPrice === null) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'selling_price must be a finite number >= 0',
        });
        continue;
      }

      const hasStockQty =
        row.stock_qty !== undefined && String(row.stock_qty).trim() !== '';
      const stockQty = hasStockQty
        ? this.parseStrictInt(row.stock_qty, 0, 1_000_000_000, false)
        : 0;
      if (stockQty === null) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'stock_qty must be a non-negative integer',
        });
        continue;
      }

      const hasReorder =
        row.reorder_level !== undefined &&
        String(row.reorder_level).trim() !== '';
      const reorderLevel = hasReorder
        ? this.parseStrictInt(row.reorder_level, 0, 1_000_000_000, false)
        : 10;
      if (reorderLevel === null) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'reorder_level must be a non-negative integer',
        });
        continue;
      }

      const hasLeadTime =
        row.lead_time_days !== undefined &&
        String(row.lead_time_days).trim() !== '';
      const leadTimeDays = hasLeadTime
        ? this.parseStrictInt(row.lead_time_days, 1, 3650, false)
        : 7;
      if (leadTimeDays === null) {
        rejected++;
        errors.push({
          row: rowNum,
          sku,
          error: 'lead_time_days must be an integer >= 1',
        });
        continue;
      }

      if (wineNameSanitized.wasSanitized) {
        sanitizedCount++;
      }
      if (regionSanitized.wasSanitized) {
        sanitizedCount++;
      }

      const outcome = await this.db.withTransaction(async (client) => {
        const existing = await client.query<{ id: number }>(
          `SELECT id FROM wines WHERE sku = $1 FOR UPDATE`,
          [sku],
        );

        if (existing.rows.length > 0) {
          await client.query(
            `UPDATE wines
             SET wine_name = $2,
                 vintage_year = $3,
                 region = $4,
                 category = $5,
                 unit_cost = $6,
                 selling_price = $7,
                 reorder_level = $8,
                 lead_time_days = $9
             WHERE sku = $1`,
            [
              sku,
              wineNameSanitized.value,
              vintageYear,
              regionSanitized.value,
              category,
              unitCost,
              sellingPrice,
              reorderLevel,
              leadTimeDays,
            ],
          );
          return 'updated' as const;
        }

        await client.query(
          `INSERT INTO wines (
             sku, wine_name, vintage_year, region, category,
             unit_cost, selling_price, stock_qty, reorder_level, lead_time_days
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            sku,
            wineNameSanitized.value,
            vintageYear,
            regionSanitized.value,
            category,
            unitCost,
            sellingPrice,
            stockQty,
            reorderLevel,
            leadTimeDays,
          ],
        );

        if (stockQty > 0) {
          await client.query(
            `INSERT INTO stock_ledger_entries (
               sku, voucher_type, voucher_no, qty_delta, qty_after,
               unit_cost, valuation_rate_after
             )
             VALUES ($1, 'OPENING', $2, $3, $4, $5, $6)
             ON CONFLICT (voucher_type, voucher_no, sku) DO NOTHING`,
            [
              sku,
              `OPENING-${sku}`,
              stockQty,
              stockQty,
              unitCost,
              unitCost,
            ],
          );
        }

        return 'imported' as const;
      });

      if (outcome === 'imported') {
        imported++;
      } else {
        updated++;
      }
    }

    return {
      totalRows: records.length,
      imported,
      updated,
      rejected,
      sanitizedCount,
      errors,
    };
  }

  async getInventorySummary(): Promise<InventorySummaryReportDto> {
    const res = await this.db.query<{
      category: WineCategory;
      sku_count: number;
      total_units: number;
      cost_valuation: string | number;
      retail_valuation: string | number;
      low_stock_count: number;
    }>(
      `SELECT category, sku_count, total_units, cost_valuation,
              retail_valuation, low_stock_count
       FROM v_inventory_master_summary
       ORDER BY category ASC`,
    );

    const byCategory: InventoryCategorySummaryDto[] = res.rows.map((r) => ({
      category: r.category,
      skuCount: Number(r.sku_count),
      totalUnits: Number(r.total_units),
      costValuation: Number(r.cost_valuation),
      retailValuation: Number(r.retail_valuation),
      lowStockCount: Number(r.low_stock_count),
    }));

    const totalActiveSkus = byCategory.reduce((s, c) => s + c.skuCount, 0);
    const totalUnits = byCategory.reduce((s, c) => s + c.totalUnits, 0);
    const totalCostValuation = Number(
      byCategory.reduce((s, c) => s + c.costValuation, 0).toFixed(2),
    );
    const totalRetailValuation = Number(
      byCategory.reduce((s, c) => s + c.retailValuation, 0).toFixed(2),
    );
    const lowStockSkusCount = byCategory.reduce(
      (s, c) => s + c.lowStockCount,
      0,
    );

    return {
      generatedAt: new Date().toISOString(),
      totalActiveSkus,
      totalUnits,
      totalCostValuation,
      totalRetailValuation,
      lowStockSkusCount,
      byCategory,
    };
  }

  private sanitizeTextField(raw: string): { value: string; wasSanitized: boolean } {
    const hasFormulaPrefix = FORMULA_PREFIX_REGEX.test(raw);
    const hasEmbeddedNewline = /[\r\n]/.test(raw);
    let cleaned = raw.replace(/[\r\n]+/g, ' ').trim();
    if (hasFormulaPrefix || /^[=+\-@]/.test(cleaned)) {
      cleaned = cleaned.replace(/^[=+\-@\t\r\s]+/, '').trim();
    }
    const wasSanitized = hasFormulaPrefix || hasEmbeddedNewline;
    return { value: cleaned, wasSanitized };
  }

  private normalizeCategory(raw: string): WineCategory | null {
    if (FORMULA_PREFIX_REGEX.test(raw)) {
      return null;
    }
    const lower = raw.trim().toLowerCase();
    if (lower === 'red') return 'Red';
    if (lower === 'white') return 'White';
    if (lower === 'sparkling') return 'Sparkling';
    if (lower === 'rose') return 'Rose';
    return null;
  }

  private parseStrictInt(
    raw: unknown,
    min: number,
    max: number,
    _allowEmpty: boolean,
  ): number | null {
    const str = String(raw ?? '');
    if (FORMULA_PREFIX_REGEX.test(str)) {
      return null;
    }
    const trimmed = str.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num) || num < min || num > max) {
      return null;
    }
    return num;
  }

  private parseStrictNumber(raw: unknown, min: number): number | null {
    const str = String(raw ?? '');
    if (FORMULA_PREFIX_REGEX.test(str)) {
      return null;
    }
    const trimmed = str.trim();
    if (!/^\d+(\.\d+)?$/.test(trimmed)) {
      return null;
    }
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < min) {
      return null;
    }
    return num;
  }
}
