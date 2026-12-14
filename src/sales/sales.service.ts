import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import type { WineCategory } from '../items/dto/item.dto';
import {
  CreateSalesInvoiceDto,
  DailySalesReportDto,
  DailySalesTrendDto,
  PaymentStatus,
  QuerySalesInvoicesDto,
  RevenueByCategoryDto,
  SalesInvoiceDto,
  SalesInvoiceItemDto,
  TopSellingWineDto,
  UpdateInvoiceStatusResultDto,
} from './dto/sales.dto';

interface InvoiceRow {
  id: number;
  invoice_number: string;
  customer_id: string;
  payment_status: PaymentStatus;
  total_amount: string | number;
  sold_at: Date | string;
  refunded_at: Date | string | null;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface InvoiceItemRow {
  sales_invoice_id: number;
  sku: string;
  wine_name?: string;
  qty: number;
  selling_price: string | number;
  unit_cost_at_sale: string | number;
  line_total: string | number;
}

@Injectable()
export class SalesService {
  constructor(private readonly db: DatabaseService) {}

  private mapInvoice(
    row: InvoiceRow,
    items: SalesInvoiceItemDto[],
  ): SalesInvoiceDto {
    return {
      id: Number(row.id),
      invoiceNumber: row.invoice_number,
      customerId: row.customer_id,
      paymentStatus: row.payment_status,
      totalAmount: Number(row.total_amount),
      soldAt: new Date(row.sold_at).toISOString(),
      refundedAt: row.refunded_at
        ? new Date(row.refunded_at).toISOString()
        : null,
      createdBy: row.created_by,
      items,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  async listInvoices(
    query?: QuerySalesInvoicesDto,
  ): Promise<{ invoices: SalesInvoiceDto[]; total: number }> {
    const conditions: string[] = [];
    const params: any[] = [];

    if (query?.paymentStatus) {
      params.push(query.paymentStatus);
      conditions.push(`si.payment_status = $${params.length}`);
    }
    if (query?.customerId && query.customerId.trim().length > 0) {
      params.push(query.customerId.trim());
      conditions.push(`si.customer_id = $${params.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, Number(query?.limit ?? 50)));
    const offset = Math.max(0, Number(query?.offset ?? 0));

    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM sales_invoices si ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const dataParams = [...params, limit, offset];
    const invRes = await this.db.query<InvoiceRow>(
      `SELECT si.id, si.invoice_number, si.customer_id, si.payment_status,
              si.total_amount, si.sold_at, si.refunded_at, si.created_by,
              si.created_at, si.updated_at
       FROM sales_invoices si
       ${whereClause}
       ORDER BY si.sold_at DESC, si.id DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    if (invRes.rows.length === 0) {
      return { invoices: [], total };
    }

    const invIds = invRes.rows.map((r) => r.id);
    const itemsRes = await this.db.query<InvoiceItemRow>(
      `SELECT sii.sales_invoice_id, sii.sku, w.wine_name, sii.qty,
              sii.selling_price, sii.unit_cost_at_sale, sii.line_total
       FROM sales_invoice_items sii
       LEFT JOIN wines w ON w.sku = sii.sku
       WHERE sii.sales_invoice_id = ANY($1)
       ORDER BY sii.id ASC`,
      [invIds],
    );

    const itemsByInv = new Map<number, SalesInvoiceItemDto[]>();
    for (const row of itemsRes.rows) {
      const list = itemsByInv.get(Number(row.sales_invoice_id)) ?? [];
      list.push({
        sku: row.sku,
        ...(row.wine_name ? { wineName: row.wine_name } : {}),
        qty: Number(row.qty),
        sellingPrice: Number(row.selling_price),
        unitCostAtSale: Number(row.unit_cost_at_sale),
        lineTotal: Number(row.line_total),
      });
      itemsByInv.set(Number(row.sales_invoice_id), list);
    }

    return {
      invoices: invRes.rows.map((row) =>
        this.mapInvoice(row, itemsByInv.get(Number(row.id)) ?? []),
      ),
      total,
    };
  }

  async getInvoice(id: number): Promise<SalesInvoiceDto> {
    const invRes = await this.db.query<InvoiceRow>(
      `SELECT id, invoice_number, customer_id, payment_status,
              total_amount, sold_at, refunded_at, created_by,
              created_at, updated_at
       FROM sales_invoices
       WHERE id = $1`,
      [id],
    );

    if (invRes.rows.length === 0) {
      throw new NotFoundException(`Sales invoice ID ${id} not found`);
    }

    const itemsRes = await this.db.query<InvoiceItemRow>(
      `SELECT sii.sales_invoice_id, sii.sku, w.wine_name, sii.qty,
              sii.selling_price, sii.unit_cost_at_sale, sii.line_total
       FROM sales_invoice_items sii
       LEFT JOIN wines w ON w.sku = sii.sku
       WHERE sii.sales_invoice_id = $1
       ORDER BY sii.id ASC`,
      [id],
    );

    return this.mapInvoice(
      invRes.rows[0],
      itemsRes.rows.map((r) => ({
        sku: r.sku,
        ...(r.wine_name ? { wineName: r.wine_name } : {}),
        qty: Number(r.qty),
        sellingPrice: Number(r.selling_price),
        unitCostAtSale: Number(r.unit_cost_at_sale),
        lineTotal: Number(r.line_total),
      })),
    );
  }

  async createInvoice(
    dto: CreateSalesInvoiceDto,
    createdBy: string,
  ): Promise<SalesInvoiceDto> {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Sales invoice must contain at least one item');
    }

    const seenSkus = new Set<string>();
    for (const item of dto.items) {
      if (seenSkus.has(item.sku)) {
        throw new BadRequestException(`Duplicate SKU '${item.sku}' in invoice items`);
      }
      seenSkus.add(item.sku);
    }

    const sortedItems = [...dto.items].sort((a, b) =>
      a.sku.localeCompare(b.sku),
    );

    return this.db.withTransaction(async (client: PoolClient) => {
      const skus = sortedItems.map((i) => i.sku);
      const winesRes = await client.query<{
        sku: string;
        wine_name: string;
        selling_price: string | number;
        unit_cost: string | number;
        stock_qty: number;
        is_active: boolean;
      }>(
        `SELECT sku, wine_name, selling_price, unit_cost, stock_qty, is_active
         FROM wines
         WHERE sku = ANY($1)
         ORDER BY sku ASC
         FOR UPDATE`,
        [skus],
      );

      const wineMap = new Map(winesRes.rows.map((w) => [w.sku, w]));

      for (const item of sortedItems) {
        const wine = wineMap.get(item.sku);
        if (!wine) {
          throw new NotFoundException(`Wine SKU '${item.sku}' not found`);
        }
        if (!wine.is_active) {
          throw new BadRequestException(
            `Wine SKU '${item.sku}' is inactive and cannot be sold`,
          );
        }
        const available = Number(wine.stock_qty);
        if (available < item.qty) {
          throw new ConflictException(
            `Insufficient stock for SKU ${item.sku}: available=${available}, requested=${item.qty}`,
          );
        }
      }

      const seqRes = await client.query<{ invoice_number: string }>(
        `SELECT 'INV-' || EXTRACT(YEAR FROM CURRENT_DATE)::int || '-' || LPAD(nextval('inv_seq')::text, 4, '0') AS invoice_number`,
      );
      const invoiceNumber = seqRes.rows[0].invoice_number;

      const resolvedItems: SalesInvoiceItemDto[] = [];
      let totalAmount = 0;

      for (const item of sortedItems) {
        const wine = wineMap.get(item.sku)!;
        const sellingPrice = Number(
          (
            item.sellingPrice !== undefined
              ? item.sellingPrice
              : Number(wine.selling_price)
          ).toFixed(2),
        );
        const unitCostAtSale = Number(Number(wine.unit_cost).toFixed(4));
        const lineTotal = Number((item.qty * sellingPrice).toFixed(2));
        const remainingStockQty = Number(wine.stock_qty) - item.qty;
        totalAmount += lineTotal;

        resolvedItems.push({
          sku: item.sku,
          wineName: wine.wine_name,
          qty: item.qty,
          sellingPrice,
          unitCostAtSale,
          lineTotal,
          remainingStockQty,
        });
      }

      totalAmount = Number(totalAmount.toFixed(2));
      const paymentStatus: PaymentStatus = dto.paymentStatus ?? 'PAID';

      const invRes = await client.query<InvoiceRow>(
        `INSERT INTO sales_invoices (
           invoice_number, customer_id, payment_status, total_amount,
           sold_at, created_by
         )
         VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, NOW()), $6)
         RETURNING id, invoice_number, customer_id, payment_status,
                   total_amount, sold_at, refunded_at, created_by,
                   created_at, updated_at`,
        [
          invoiceNumber,
          dto.customerId.trim(),
          paymentStatus,
          totalAmount,
          dto.soldAt ?? null,
          createdBy,
        ],
      );
      const invRow = invRes.rows[0];

      for (const item of resolvedItems) {
        await client.query(
          `UPDATE wines SET stock_qty = $2 WHERE sku = $1`,
          [item.sku, item.remainingStockQty],
        );

        await client.query(
          `INSERT INTO sales_invoice_items (
             sales_invoice_id, sku, qty, selling_price, unit_cost_at_sale, line_total
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            invRow.id,
            item.sku,
            item.qty,
            item.sellingPrice,
            item.unitCostAtSale,
            item.lineTotal,
          ],
        );

        await client.query(
          `INSERT INTO stock_ledger_entries (
             sku, voucher_type, voucher_no, qty_delta, qty_after,
             unit_cost, valuation_rate_after
           )
           VALUES ($1, 'POS_INVOICE', $2, $3, $4, $5, $6)`,
          [
            item.sku,
            invoiceNumber,
            -item.qty,
            item.remainingStockQty,
            item.unitCostAtSale,
            item.unitCostAtSale,
          ],
        );
      }

      return this.mapInvoice(invRow, resolvedItems);
    });
  }

  async updateInvoiceStatus(
    id: number,
    targetStatus: PaymentStatus,
  ): Promise<UpdateInvoiceStatusResultDto> {
    return this.db.withTransaction(async (client: PoolClient) => {
      const invRes = await client.query<InvoiceRow>(
        `SELECT id, invoice_number, customer_id, payment_status,
                total_amount, sold_at, refunded_at, created_by,
                created_at, updated_at
         FROM sales_invoices
         WHERE id = $1
         FOR UPDATE`,
        [id],
      );

      if (invRes.rows.length === 0) {
        throw new NotFoundException(`Sales invoice ID ${id} not found`);
      }

      const invoice = invRes.rows[0];

      const itemsRes = await client.query<InvoiceItemRow>(
        `SELECT sii.sales_invoice_id, sii.sku, w.wine_name, sii.qty,
                sii.selling_price, sii.unit_cost_at_sale, sii.line_total
         FROM sales_invoice_items sii
         LEFT JOIN wines w ON w.sku = sii.sku
         WHERE sii.sales_invoice_id = $1
         ORDER BY sii.sku ASC
         FOR UPDATE OF sii`,
        [id],
      );

      const mappedItems: SalesInvoiceItemDto[] = itemsRes.rows.map((r) => ({
        sku: r.sku,
        ...(r.wine_name ? { wineName: r.wine_name } : {}),
        qty: Number(r.qty),
        sellingPrice: Number(r.selling_price),
        unitCostAtSale: Number(r.unit_cost_at_sale),
        lineTotal: Number(r.line_total),
      }));

      const currentStatus = invoice.payment_status;

      if (currentStatus === 'REFUNDED' && targetStatus === 'REFUNDED') {
        return {
          ...this.mapInvoice(invoice, mappedItems),
          stockRestored: false,
          idempotentReplay: true,
        };
      }

      if (
        currentStatus === 'REFUNDED' ||
        (currentStatus === 'PAID' && targetStatus === 'PENDING')
      ) {
        throw new ConflictException(
          `Invalid payment status transition from ${currentStatus} to ${targetStatus}`,
        );
      }

      if (targetStatus === 'PAID') {
        if (currentStatus === 'PAID') {
          return {
            ...this.mapInvoice(invoice, mappedItems),
            stockRestored: false,
            idempotentReplay: true,
          };
        }

        const updatedRes = await client.query<InvoiceRow>(
          `UPDATE sales_invoices
           SET payment_status = 'PAID'
           WHERE id = $1
           RETURNING id, invoice_number, customer_id, payment_status,
                     total_amount, sold_at, refunded_at, created_by,
                     created_at, updated_at`,
          [id],
        );

        return {
          ...this.mapInvoice(updatedRes.rows[0], mappedItems),
          stockRestored: false,
          idempotentReplay: false,
        };
      }

      if (targetStatus === 'PENDING') {
        return {
          ...this.mapInvoice(invoice, mappedItems),
          stockRestored: false,
          idempotentReplay: true,
        };
      }

      // Transition PENDING | PAID -> REFUNDED
      const updatedRes = await client.query<InvoiceRow>(
        `UPDATE sales_invoices
         SET payment_status = 'REFUNDED',
             refunded_at = NOW()
         WHERE id = $1
         RETURNING id, invoice_number, customer_id, payment_status,
                   total_amount, sold_at, refunded_at, created_by,
                   created_at, updated_at`,
        [id],
      );

      const qtyBySku = new Map<string, number>();
      for (const item of mappedItems) {
        qtyBySku.set(item.sku, (qtyBySku.get(item.sku) ?? 0) + item.qty);
      }

      const sortedSkus = Array.from(qtyBySku.keys()).sort((a, b) =>
        a.localeCompare(b),
      );

      if (sortedSkus.length > 0) {
        const winesRes = await client.query<{
          sku: string;
          stock_qty: number;
          unit_cost: string | number;
        }>(
          `SELECT sku, stock_qty, unit_cost
           FROM wines
           WHERE sku = ANY($1)
           ORDER BY sku ASC
           FOR UPDATE`,
          [sortedSkus],
        );

        const wineMap = new Map(winesRes.rows.map((w) => [w.sku, w]));

        for (const sku of sortedSkus) {
          const wine = wineMap.get(sku);
          if (!wine) continue;
          const restoreQty = qtyBySku.get(sku) ?? 0;
          const newStockQty = Number(wine.stock_qty) + restoreQty;
          const unitCost = Number(wine.unit_cost);

          await client.query(`UPDATE wines SET stock_qty = $2 WHERE sku = $1`, [
            sku,
            newStockQty,
          ]);

          await client.query(
            `INSERT INTO stock_ledger_entries (
               sku, voucher_type, voucher_no, qty_delta, qty_after,
               unit_cost, valuation_rate_after
             )
             VALUES ($1, 'POS_REFUND', $2, $3, $4, $5, $6)
             ON CONFLICT (voucher_type, voucher_no, sku) DO NOTHING`,
            [
              sku,
              invoice.invoice_number,
              restoreQty,
              newStockQty,
              unitCost,
              unitCost,
            ],
          );
        }
      }

      return {
        ...this.mapInvoice(updatedRes.rows[0], mappedItems),
        stockRestored: true,
        idempotentReplay: false,
      };
    });
  }

  async getDailySalesReport(days = 30): Promise<DailySalesReportDto> {
    const periodDays = Math.min(365, Math.max(1, Math.trunc(days || 30)));

    const res = await this.db.query<{
      sale_date: Date | string;
      sku: string;
      wine_name: string;
      category: WineCategory;
      units_sold: number;
      revenue: string | number;
      cogs: string | number;
      gross_margin: string | number;
    }>(
      `SELECT sale_date, sku, wine_name, category,
              units_sold, revenue, cogs, gross_margin
       FROM v_daily_sales_outflow
       WHERE sale_date >= (CURRENT_DATE - ($1::int * INTERVAL '1 day'))::date
       ORDER BY sale_date ASC, sku ASC`,
      [periodDays],
    );

    const trendMap = new Map<string, DailySalesTrendDto>();
    const wineMap = new Map<string, TopSellingWineDto>();
    const categoryMap = new Map<
      WineCategory,
      { category: WineCategory; unitsSold: number; revenue: number }
    >();

    let totalUnitsSold = 0;
    let totalRevenue = 0;
    let totalCogs = 0;
    let grossMargin = 0;

    for (const row of res.rows) {
      const saleDate =
        row.sale_date instanceof Date
          ? row.sale_date.toISOString().slice(0, 10)
          : String(row.sale_date).slice(0, 10);
      const units = Number(row.units_sold);
      const rev = Number(row.revenue);
      const cogs = Number(row.cogs);
      const margin = Number(row.gross_margin);

      totalUnitsSold += units;
      totalRevenue += rev;
      totalCogs += cogs;
      grossMargin += margin;

      const dayEntry = trendMap.get(saleDate) ?? {
        saleDate,
        unitsSold: 0,
        revenue: 0,
      };
      dayEntry.unitsSold += units;
      dayEntry.revenue = Number((dayEntry.revenue + rev).toFixed(2));
      trendMap.set(saleDate, dayEntry);

      const wineEntry = wineMap.get(row.sku) ?? {
        sku: row.sku,
        wineName: row.wine_name,
        category: row.category,
        unitsSold: 0,
        revenue: 0,
      };
      wineEntry.unitsSold += units;
      wineEntry.revenue = Number((wineEntry.revenue + rev).toFixed(2));
      wineMap.set(row.sku, wineEntry);

      const catEntry = categoryMap.get(row.category) ?? {
        category: row.category,
        unitsSold: 0,
        revenue: 0,
      };
      catEntry.unitsSold += units;
      catEntry.revenue = Number((catEntry.revenue + rev).toFixed(2));
      categoryMap.set(row.category, catEntry);
    }

    const roundedTotalRevenue = Number(totalRevenue.toFixed(2));
    const roundedTotalCogs = Number(totalCogs.toFixed(2));
    const roundedGrossMargin = Number(grossMargin.toFixed(2));

    const dailyTrend = Array.from(trendMap.values()).sort((a, b) =>
      a.saleDate.localeCompare(b.saleDate),
    );
    const topSellingWines = Array.from(wineMap.values())
      .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold)
      .slice(0, 10);

    const revenueByCategory: RevenueByCategoryDto[] = Array.from(
      categoryMap.values(),
    )
      .map((c) => ({
        category: c.category,
        unitsSold: c.unitsSold,
        revenue: c.revenue,
        revenueSharePct:
          roundedTotalRevenue > 0
            ? Number(((c.revenue / roundedTotalRevenue) * 100).toFixed(2))
            : 0,
      }))
      .sort((a, b) => b.revenue - a.revenue);

    return {
      generatedAt: new Date().toISOString(),
      periodDays,
      totalUnitsSold,
      totalRevenue: roundedTotalRevenue,
      totalCogs: roundedTotalCogs,
      grossMargin: roundedGrossMargin,
      dailyTrend,
      topSellingWines,
      revenueByCategory,
    };
  }
}
