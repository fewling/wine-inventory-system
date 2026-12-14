import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import {
  CreateWineDto,
  ListItemsQueryDto,
  UpdateWineDto,
  WINE_CATEGORIES,
  WineCategory,
} from './items.dto';

const SORT_COLUMN_WHITELIST: Record<string, string> = {
  sku: 'w.sku',
  wine_name: 'w.wine_name',
  vintage_year: 'w.vintage_year',
  category: 'w.category',
  unit_cost: 'w.unit_cost',
  selling_price: 'w.selling_price',
  current_stock: 'w.current_stock',
  reorder_level: 'w.reorder_level',
};

@Injectable()
export class ItemsService {
  constructor(private readonly db: DatabaseService) {}

  private normalizeWineRow(row: any) {
    if (!row) return row;
    return {
      ...row,
      unit_cost: Number(row.unit_cost),
      selling_price: Number(row.selling_price),
      vintage_year: Number(row.vintage_year),
      reorder_level: Number(row.reorder_level),
      current_stock: Number(row.current_stock),
      lead_time_days: Number(row.lead_time_days),
    };
  }

  private sanitizeCsvText(value: string): string {
    const trimmed = (value ?? '').trim();
    // Neutralize CSV formula injection (Excel/Sheets: =, +, -, @)
    return trimmed.replace(/^[\t\r\s]*[=+\-@]+/, '').trim();
  }

  private parseCsvLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        result.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current);
    return result;
  }

  async listItems(query: ListItemsQueryDto) {
    const conditions: string[] = [];
    const params: any[] = [];

    const activeOnly = query.activeOnly !== 'false';
    if (activeOnly) {
      conditions.push('w.is_active = TRUE');
    }

    if (query.search && query.search.trim()) {
      params.push(`%${query.search.trim()}%`);
      const idx = params.length;
      conditions.push(
        `(w.sku ILIKE $${idx} OR w.wine_name ILIKE $${idx} OR w.region ILIKE $${idx} OR w.category ILIKE $${idx})`,
      );
    }

    if (query.category && query.category.trim()) {
      params.push(query.category.trim());
      conditions.push(`LOWER(w.category) = LOWER($${params.length})`);
    }

    if (query.region && query.region.trim()) {
      params.push(`%${query.region.trim()}%`);
      conditions.push(`w.region ILIKE $${params.length}`);
    }

    if (query.lowStock === 'true') {
      conditions.push('w.current_stock <= w.reorder_level');
    }

    const sortCol =
      (query.sortBy && SORT_COLUMN_WHITELIST[query.sortBy]) || 'w.sku';
    const sortDir =
      query.sortOrder && query.sortOrder.toUpperCase() === 'DESC'
        ? 'DESC'
        : 'ASC';

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const sql = `
      SELECT
        w.*,
        s.name AS supplier_name,
        s.supplier_code
      FROM wines w
      LEFT JOIN suppliers s ON s.id = w.preferred_supplier_id
      ${whereClause}
      ORDER BY ${sortCol} ${sortDir}, w.id ASC
    `;

    const res = await this.db.query(sql, params);
    return res.rows.map((r) => this.normalizeWineRow(r));
  }

  async getSummaryReport() {
    const [summaryRes, lowStockRes] = await Promise.all([
      this.db.query('SELECT * FROM v_inventory_master_summary'),
      this.db.query(`
        SELECT
          w.*,
          s.name AS supplier_name,
          s.supplier_code
        FROM wines w
        LEFT JOIN suppliers s ON s.id = w.preferred_supplier_id
        WHERE w.is_active = TRUE AND w.current_stock <= w.reorder_level
        ORDER BY (w.reorder_level - w.current_stock) DESC, w.current_stock ASC, w.sku ASC
      `),
    ]);

    const byCategory = summaryRes.rows.map((row) => ({
      category: row.category,
      active_skus: Number(row.active_skus),
      total_bottles: Number(row.total_bottles),
      cost_valuation: Number(row.cost_valuation),
      retail_valuation: Number(row.retail_valuation),
      low_stock_skus: Number(row.low_stock_skus),
    }));

    const totals = byCategory.reduce(
      (acc, row) => ({
        totalActiveSkus: acc.totalActiveSkus + row.active_skus,
        totalBottles: acc.totalBottles + row.total_bottles,
        totalCostValuation: Number(
          (acc.totalCostValuation + row.cost_valuation).toFixed(2),
        ),
        totalRetailValuation: Number(
          (acc.totalRetailValuation + row.retail_valuation).toFixed(2),
        ),
        lowStockCount: acc.lowStockCount + row.low_stock_skus,
      }),
      {
        totalActiveSkus: 0,
        totalBottles: 0,
        totalCostValuation: 0,
        totalRetailValuation: 0,
        lowStockCount: 0,
      },
    );

    return {
      byCategory,
      totals,
      lowStockItems: lowStockRes.rows.map((r) => this.normalizeWineRow(r)),
    };
  }

  async getItemById(id: number) {
    const wineRes = await this.db.query(
      `
      SELECT
        w.*,
        s.name AS supplier_name,
        s.supplier_code,
        s.contact_email AS supplier_email,
        s.country AS supplier_country,
        s.default_lead_time_days AS supplier_lead_time_days
      FROM wines w
      LEFT JOIN suppliers s ON s.id = w.preferred_supplier_id
      WHERE w.id = $1
      `,
      [id],
    );

    if (wineRes.rows.length === 0) {
      throw new NotFoundException(`Wine with id ${id} not found`);
    }

    const row = wineRes.rows[0];
    const movementsRes = await this.db.query(
      `
      SELECT *
      FROM stock_movements
      WHERE wine_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 20
      `,
      [id],
    );

    const preferred_supplier = row.preferred_supplier_id
      ? {
          id: row.preferred_supplier_id,
          supplier_code: row.supplier_code,
          name: row.supplier_name,
          contact_email: row.supplier_email,
          country: row.supplier_country,
          default_lead_time_days: Number(row.supplier_lead_time_days),
        }
      : null;

    return {
      ...this.normalizeWineRow(row),
      preferred_supplier,
      stock_movements: movementsRes.rows.map((m) => ({
        ...m,
        quantity_delta: Number(m.quantity_delta),
        unit_cost_snapshot:
          m.unit_cost_snapshot !== null ? Number(m.unit_cost_snapshot) : null,
      })),
    };
  }

  async createItem(dto: CreateWineDto, actor = 'USER:buyer') {
    const initialStock = dto.initial_stock ?? 0;

    return this.db.withTransaction(async (client) => {
      const insertRes = await client.query(
        `
        INSERT INTO wines (
          sku,
          wine_name,
          vintage_year,
          region,
          category,
          unit_cost,
          selling_price,
          reorder_level,
          current_stock,
          preferred_supplier_id,
          lead_time_days
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10)
        RETURNING *
        `,
        [
          dto.sku.trim(),
          dto.wine_name.trim(),
          dto.vintage_year,
          dto.region.trim(),
          dto.category,
          dto.unit_cost,
          dto.selling_price,
          dto.reorder_level ?? 12,
          dto.preferred_supplier_id ?? null,
          dto.lead_time_days ?? 7,
        ],
      );

      let wine = insertRes.rows[0];

      if (initialStock > 0) {
        await client.query(
          `
          INSERT INTO stock_movements (
            wine_id,
            movement_type,
            quantity_delta,
            unit_cost_snapshot,
            reference_type,
            reference_id,
            actor
          )
          VALUES ($1, 'INFLOW', $2, $3, 'MANUAL', $4, $5)
          `,
          [
            wine.id,
            initialStock,
            dto.unit_cost,
            `INIT-${wine.sku}`,
            actor,
          ],
        );

        const refreshed = await client.query(
          'SELECT * FROM wines WHERE id = $1',
          [wine.id],
        );
        wine = refreshed.rows[0];
      }

      return this.normalizeWineRow(wine);
    });
  }

  async updateItem(id: number, dto: UpdateWineDto) {
    // Explicit allowlist of mutable fields — never allow direct overwrite of current_stock
    const allowedFields: Array<keyof UpdateWineDto> = [
      'sku',
      'wine_name',
      'vintage_year',
      'region',
      'category',
      'unit_cost',
      'selling_price',
      'reorder_level',
      'preferred_supplier_id',
      'lead_time_days',
      'is_active',
    ];

    const setClauses: string[] = [];
    const params: any[] = [];

    for (const field of allowedFields) {
      if (dto[field] !== undefined) {
        const value =
          typeof dto[field] === 'string'
            ? (dto[field] as string).trim()
            : dto[field];
        params.push(value);
        setClauses.push(`${field} = $${params.length}`);
      }
    }

    if (setClauses.length === 0) {
      throw new BadRequestException('No updatable fields provided');
    }

    setClauses.push('updated_at = NOW()');
    params.push(id);

    const res = await this.db.query(
      `
      UPDATE wines
      SET ${setClauses.join(', ')}
      WHERE id = $${params.length}
      RETURNING *
      `,
      params,
    );

    if (res.rows.length === 0) {
      throw new NotFoundException(`Wine with id ${id} not found`);
    }

    return this.normalizeWineRow(res.rows[0]);
  }

  async softDeleteItem(id: number) {
    const res = await this.db.query(
      `
      UPDATE wines
      SET is_active = FALSE, updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [id],
    );

    if (res.rows.length === 0) {
      throw new NotFoundException(`Wine with id ${id} not found`);
    }

    return {
      message: `Wine ${res.rows[0].sku} soft-deleted`,
      wine: this.normalizeWineRow(res.rows[0]),
    };
  }

  async importCsv(csvContent: string, actor = 'USER:buyer') {
    const rawLines = csvContent
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (rawLines.length === 0) {
      throw new BadRequestException('CSV content is empty');
    }

    const firstRow = this.parseCsvLine(rawLines[0]).map((h) =>
      h.trim().toLowerCase(),
    );
    const hasHeader = firstRow[0] === 'sku' && firstRow.includes('wine_name');
    const startIndex = hasHeader ? 1 : 0;

    let imported = 0;
    let updated = 0;
    let failed = 0;
    const errors: Array<{ row: number; sku?: string; error: string }> = [];

    for (let i = startIndex; i < rawLines.length; i++) {
      const rowNum = i + 1;
      const cols = this.parseCsvLine(rawLines[i]);

      if (cols.length < 7) {
        failed++;
        errors.push({
          row: rowNum,
          sku: cols[0]?.trim(),
          error:
            'Expected at least 7 columns: sku,wine_name,vintage_year,region,category,unit_cost,selling_price[,reorder_level,initial_stock]',
        });
        continue;
      }

      const sku = this.sanitizeCsvText(cols[0]);
      const wine_name = this.sanitizeCsvText(cols[1]);
      const vintage_year = Number.parseInt(cols[2]?.trim(), 10);
      const region = this.sanitizeCsvText(cols[3]);
      const rawCategory = this.sanitizeCsvText(cols[4]);
      const matchedCategory = WINE_CATEGORIES.find(
        (c) => c.toLowerCase() === rawCategory.toLowerCase(),
      ) as WineCategory | undefined;
      const unit_cost = Number.parseFloat(cols[5]?.trim());
      const selling_price = Number.parseFloat(cols[6]?.trim());
      const reorder_level =
        cols[7] !== undefined && cols[7].trim() !== ''
          ? Number.parseInt(cols[7].trim(), 10)
          : 12;
      const initial_stock =
        cols[8] !== undefined && cols[8].trim() !== ''
          ? Number.parseInt(cols[8].trim(), 10)
          : 0;

      if (!sku || !wine_name || !region) {
        failed++;
        errors.push({
          row: rowNum,
          sku,
          error: 'sku, wine_name, and region are required',
        });
        continue;
      }

      if (
        !Number.isInteger(vintage_year) ||
        vintage_year < 1900 ||
        vintage_year > 2100
      ) {
        failed++;
        errors.push({
          row: rowNum,
          sku,
          error: `Invalid vintage_year: ${cols[2]}`,
        });
        continue;
      }

      if (!matchedCategory) {
        failed++;
        errors.push({
          row: rowNum,
          sku,
          error: `Invalid category "${rawCategory}". Must be one of: ${WINE_CATEGORIES.join(', ')}`,
        });
        continue;
      }

      if (
        !Number.isFinite(unit_cost) ||
        unit_cost < 0 ||
        !Number.isFinite(selling_price) ||
        selling_price < 0 ||
        !Number.isInteger(reorder_level) ||
        reorder_level < 0 ||
        !Number.isInteger(initial_stock) ||
        initial_stock < 0
      ) {
        failed++;
        errors.push({
          row: rowNum,
          sku,
          error:
            'unit_cost, selling_price, reorder_level, and initial_stock must be valid non-negative numbers',
        });
        continue;
      }

      try {
        const outcome = await this.db.withTransaction(async (client) => {
          const existing = await client.query(
            'SELECT id FROM wines WHERE sku = $1',
            [sku],
          );

          if (existing.rows.length > 0) {
            await client.query(
              `
              UPDATE wines
              SET wine_name = $1,
                  vintage_year = $2,
                  region = $3,
                  category = $4,
                  unit_cost = $5,
                  selling_price = $6,
                  reorder_level = $7,
                  is_active = TRUE,
                  updated_at = NOW()
              WHERE id = $8
              `,
              [
                wine_name,
                vintage_year,
                region,
                matchedCategory,
                unit_cost,
                selling_price,
                reorder_level,
                existing.rows[0].id,
              ],
            );
            return 'updated';
          }

          const inserted = await client.query(
            `
            INSERT INTO wines (
              sku,
              wine_name,
              vintage_year,
              region,
              category,
              unit_cost,
              selling_price,
              reorder_level,
              current_stock
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0)
            RETURNING id
            `,
            [
              sku,
              wine_name,
              vintage_year,
              region,
              matchedCategory,
              unit_cost,
              selling_price,
              reorder_level,
            ],
          );

          if (initial_stock > 0) {
            await client.query(
              `
              INSERT INTO stock_movements (
                wine_id,
                movement_type,
                quantity_delta,
                unit_cost_snapshot,
                reference_type,
                reference_id,
                actor
              )
              VALUES ($1, 'INFLOW', $2, $3, 'MANUAL', $4, $5)
              `,
              [
                inserted.rows[0].id,
                initial_stock,
                unit_cost,
                `CSV-${sku}`,
                actor,
              ],
            );
          }

          return 'imported';
        });

        if (outcome === 'imported') {
          imported++;
        } else {
          updated++;
        }
      } catch (err: any) {
        failed++;
        errors.push({
          row: rowNum,
          sku,
          error: err?.message || 'Database error while upserting row',
        });
      }
    }

    return { imported, updated, failed, errors };
  }
}
