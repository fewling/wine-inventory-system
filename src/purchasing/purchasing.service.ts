import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { ErpNextClientService } from '../erp-client/erpnext-client.service';
import {
  CreatePurchaseReceiptDto,
  MonthlyInflowVolumeDto,
  PurchaseOrderDto,
  PurchaseOrderItemDto,
  PurchaseOrderStatus,
  PurchaseReceiptDto,
  PurchaseReceiptItemDto,
  QueryPurchaseOrdersDto,
  QueryPurchaseReceiptsDto,
  SupplierDto,
  SupplierInflowReportDto,
  TopSupplierInflowDto,
} from './dto/purchasing.dto';

interface PoRow {
  id: number;
  po_number: string;
  supplier_id: number;
  supplier_name: string;
  supplier_code?: string;
  status: PurchaseOrderStatus;
  order_date: Date | string;
  expected_date: Date | string | null;
  total_cost: string | number;
  created_by: string;
  idempotency_key: string | null;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface PoItemRow {
  purchase_order_id: number;
  sku: string;
  ordered_qty: number;
  received_qty: number;
  unit_cost: string | number;
}

interface ReceiptRow {
  id: number;
  grn_number: string;
  purchase_order_id: number;
  po_number: string;
  po_status?: PurchaseOrderStatus;
  supplier_id: number;
  supplier_name: string;
  received_date: Date | string;
  total_received_cost: string | number;
  notes: string | null;
  created_by: string;
  created_at: Date | string;
}

interface ReceiptItemRow {
  purchase_receipt_id: number;
  sku: string;
  received_qty: number;
  unit_cost: string | number;
  wac_before: string | number;
  wac_after: string | number;
}

@Injectable()
export class PurchasingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly erpClient: ErpNextClientService,
  ) {}

  private formatDateOnly(val: Date | string | null): string | null {
    if (!val) return null;
    if (val instanceof Date) {
      return val.toISOString().slice(0, 10);
    }
    return String(val).slice(0, 10);
  }

  private mapPo(
    row: PoRow,
    items: PurchaseOrderItemDto[],
    deduplicated: boolean,
  ): PurchaseOrderDto {
    return {
      id: Number(row.id),
      poNumber: row.po_number,
      supplierId: Number(row.supplier_id),
      supplierCode: row.supplier_code ?? '',
      supplierName: row.supplier_name,
      status: row.status,
      orderDate: this.formatDateOnly(row.order_date) as string,
      expectedDate: this.formatDateOnly(row.expected_date),
      totalCost: Number(row.total_cost),
      createdBy: row.created_by,
      idempotencyKey: row.idempotency_key,
      deduplicated,
      notes: row.notes,
      items,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  async listSuppliers(): Promise<{ suppliers: SupplierDto[] }> {
    const res = await this.db.query<{
      id: number;
      supplier_code: string;
      supplier_name: string;
      contact_email: string | null;
      default_lead_time_days: number;
    }>(
      `SELECT id, supplier_code, supplier_name, contact_email, default_lead_time_days
       FROM suppliers
       ORDER BY id ASC`,
    );

    return {
      suppliers: res.rows.map((r) => ({
        id: Number(r.id),
        supplierCode: r.supplier_code,
        supplierName: r.supplier_name,
        contactEmail: r.contact_email,
        defaultLeadTimeDays: Number(r.default_lead_time_days),
      })),
    };
  }

  async listOrders(
    query?: QueryPurchaseOrdersDto,
  ): Promise<{ orders: PurchaseOrderDto[]; total: number }> {
    const conditions: string[] = [];
    const params: any[] = [];

    if (query?.status) {
      params.push(query.status);
      conditions.push(`po.status = $${params.length}`);
    }
    if (query?.supplierId !== undefined) {
      params.push(query.supplierId);
      conditions.push(`po.supplier_id = $${params.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, Number(query?.limit ?? 50)));
    const offset = Math.max(0, Number(query?.offset ?? 0));

    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM purchase_orders po ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const dataParams = [...params, limit, offset];
    const poRes = await this.db.query<PoRow>(
      `SELECT po.id, po.po_number, po.supplier_id, s.supplier_code, s.supplier_name,
              po.status, po.order_date, po.expected_date, po.total_cost,
              po.created_by, po.idempotency_key, po.notes,
              po.created_at, po.updated_at
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       ${whereClause}
       ORDER BY po.created_at DESC, po.id DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    if (poRes.rows.length === 0) {
      return { orders: [], total };
    }

    const poIds = poRes.rows.map((r) => r.id);
    const itemsRes = await this.db.query<PoItemRow>(
      `SELECT purchase_order_id, sku, ordered_qty, received_qty, unit_cost
       FROM purchase_order_items
       WHERE purchase_order_id = ANY($1)
       ORDER BY sku ASC`,
      [poIds],
    );

    const itemsByPo = new Map<number, PurchaseOrderItemDto[]>();
    for (const row of itemsRes.rows) {
      const list = itemsByPo.get(Number(row.purchase_order_id)) ?? [];
      list.push({
        sku: row.sku,
        orderedQty: Number(row.ordered_qty),
        receivedQty: Number(row.received_qty),
        unitCost: Number(row.unit_cost),
      });
      itemsByPo.set(Number(row.purchase_order_id), list);
    }

    return {
      orders: poRes.rows.map((row) =>
        this.mapPo(row, itemsByPo.get(Number(row.id)) ?? [], false),
      ),
      total,
    };
  }

  async createPurchaseOrder(
    dto: {
      supplierId: number;
      expectedDate?: string;
      status?: 'DRAFT' | 'SUBMITTED';
      idempotencyKey?: string;
      notes?: string;
      items: Array<{ sku: string; orderedQty: number; unitCost?: number }>;
    },
    createdBy: string,
  ): Promise<PurchaseOrderDto> {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Purchase order must contain at least one item');
    }

    const seenSkus = new Set<string>();
    for (const item of dto.items) {
      if (seenSkus.has(item.sku)) {
        throw new BadRequestException(`Duplicate SKU '${item.sku}' in order items`);
      }
      seenSkus.add(item.sku);
    }

    const po = await this.db.withTransaction(async (client: PoolClient) => {
      const idempotencyKey =
        dto.idempotencyKey && dto.idempotencyKey.trim().length > 0
          ? dto.idempotencyKey.trim()
          : null;

      if (idempotencyKey) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          idempotencyKey,
        ]);

        const existingRes = await client.query<PoRow>(
          `SELECT po.id, po.po_number, po.supplier_id, s.supplier_code, s.supplier_name,
                  po.status, po.order_date, po.expected_date, po.total_cost,
                  po.created_by, po.idempotency_key, po.notes,
                  po.created_at, po.updated_at
           FROM purchase_orders po
           JOIN suppliers s ON s.id = po.supplier_id
           WHERE po.idempotency_key = $1`,
          [idempotencyKey],
        );

        if (existingRes.rows.length > 0) {
          const existingPo = existingRes.rows[0];
          const existingItems = await client.query<PoItemRow>(
            `SELECT purchase_order_id, sku, ordered_qty, received_qty, unit_cost
             FROM purchase_order_items
             WHERE purchase_order_id = $1
             ORDER BY sku ASC`,
            [existingPo.id],
          );

          return this.mapPo(
            existingPo,
            existingItems.rows.map((r) => ({
              sku: r.sku,
              orderedQty: Number(r.ordered_qty),
              receivedQty: Number(r.received_qty),
              unitCost: Number(r.unit_cost),
            })),
            true,
          );
        }
      }

      const supRes = await client.query<{
        id: number;
        supplier_code: string;
        supplier_name: string;
        default_lead_time_days: number;
      }>(
        `SELECT id, supplier_code, supplier_name, default_lead_time_days
         FROM suppliers
         WHERE id = $1`,
        [dto.supplierId],
      );
      if (supRes.rows.length === 0) {
        throw new NotFoundException(`Supplier ID ${dto.supplierId} not found`);
      }
      const supplier = supRes.rows[0];

      const skus = dto.items.map((i) => i.sku);
      const wineRes = await client.query<{
        sku: string;
        unit_cost: string | number;
      }>(`SELECT sku, unit_cost FROM wines WHERE sku = ANY($1)`, [skus]);

      const wineCostMap = new Map<string, number>();
      for (const w of wineRes.rows) {
        wineCostMap.set(w.sku, Number(w.unit_cost));
      }

      for (const item of dto.items) {
        if (!wineCostMap.has(item.sku)) {
          throw new NotFoundException(`Wine SKU '${item.sku}' not found`);
        }
      }

      const resolvedItems = dto.items.map((item) => {
        const cost =
          item.unitCost !== undefined
            ? Number(item.unitCost)
            : (wineCostMap.get(item.sku) as number);
        return {
          sku: item.sku,
          orderedQty: item.orderedQty,
          unitCost: Number(cost.toFixed(4)),
        };
      });

      const totalCost = Number(
        resolvedItems
          .reduce((sum, i) => sum + i.orderedQty * i.unitCost, 0)
          .toFixed(2),
      );

      const seqRes = await client.query<{ po_number: string }>(
        `SELECT 'PO-' || EXTRACT(YEAR FROM CURRENT_DATE)::int || '-' || LPAD(nextval('po_seq')::text, 4, '0') AS po_number`,
      );
      const poNumber = seqRes.rows[0].po_number;

      const status: PurchaseOrderStatus = dto.status ?? 'SUBMITTED';

      const insertPoRes = await client.query<PoRow>(
        `INSERT INTO purchase_orders (
           po_number, supplier_id, status, expected_date,
           total_cost, created_by, idempotency_key, notes
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, po_number, supplier_id, $9::text AS supplier_code, $10::text AS supplier_name,
                   status, order_date, expected_date, total_cost,
                   created_by, idempotency_key, notes, created_at, updated_at`,
        [
          poNumber,
          dto.supplierId,
          status,
          dto.expectedDate ?? null,
          totalCost,
          createdBy,
          idempotencyKey,
          dto.notes ?? null,
          supplier.supplier_code,
          supplier.supplier_name,
        ],
      );
      const insertedPo = insertPoRes.rows[0];

      for (const item of resolvedItems) {
        await client.query(
          `INSERT INTO purchase_order_items (
             purchase_order_id, sku, ordered_qty, received_qty, unit_cost
           )
           VALUES ($1, $2, $3, 0, $4)`,
          [insertedPo.id, item.sku, item.orderedQty, item.unitCost],
        );
      }

      return this.mapPo(
        insertedPo,
        resolvedItems.map((i) => ({
          sku: i.sku,
          orderedQty: i.orderedQty,
          receivedQty: 0,
          unitCost: i.unitCost,
        })),
        false,
      );
    });

    if (!po.deduplicated && this.erpClient.getMode() === 'erpnext') {
      await this.erpClient.syncPurchaseOrder(po);
    }

    return po;
  }

  async createDraftOrderFromMcp(dto: {
    supplierId: number;
    idempotencyKey: string;
    items: Array<{ sku: string; orderedQty: number; unitCost?: number }>;
    notes?: string;
  }): Promise<PurchaseOrderDto> {
    return this.createPurchaseOrder(
      {
        supplierId: dto.supplierId,
        idempotencyKey: dto.idempotencyKey,
        items: dto.items,
        notes: dto.notes,
        status: 'DRAFT',
      },
      'AI_AGENT:mcp',
    );
  }

  async listReceipts(
    query?: QueryPurchaseReceiptsDto,
  ): Promise<{ receipts: PurchaseReceiptDto[]; total: number }> {
    const conditions: string[] = [];
    const params: any[] = [];

    if (query?.purchaseOrderId !== undefined) {
      params.push(query.purchaseOrderId);
      conditions.push(`pr.purchase_order_id = $${params.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, Number(query?.limit ?? 50)));
    const offset = Math.max(0, Number(query?.offset ?? 0));

    const countRes = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM purchase_receipts pr ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const dataParams = [...params, limit, offset];
    const recRes = await this.db.query<ReceiptRow>(
      `SELECT pr.id, pr.grn_number, pr.purchase_order_id, po.po_number,
              po.status AS po_status, pr.supplier_id, s.supplier_name,
              pr.received_date, pr.total_received_cost, pr.notes,
              pr.created_by, pr.created_at
       FROM purchase_receipts pr
       JOIN purchase_orders po ON po.id = pr.purchase_order_id
       JOIN suppliers s ON s.id = pr.supplier_id
       ${whereClause}
       ORDER BY pr.created_at DESC, pr.id DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    if (recRes.rows.length === 0) {
      return { receipts: [], total };
    }

    const recIds = recRes.rows.map((r) => r.id);
    const itemsRes = await this.db.query<ReceiptItemRow>(
      `SELECT purchase_receipt_id, sku, received_qty, unit_cost, wac_before, wac_after
       FROM purchase_receipt_items
       WHERE purchase_receipt_id = ANY($1)
       ORDER BY sku ASC`,
      [recIds],
    );

    const itemsByRec = new Map<number, PurchaseReceiptItemDto[]>();
    for (const row of itemsRes.rows) {
      const list = itemsByRec.get(Number(row.purchase_receipt_id)) ?? [];
      list.push({
        sku: row.sku,
        receivedQty: Number(row.received_qty),
        unitCost: Number(row.unit_cost),
        wacBefore: Number(row.wac_before),
        wacAfter: Number(row.wac_after),
      });
      itemsByRec.set(Number(row.purchase_receipt_id), list);
    }

    return {
      receipts: recRes.rows.map((row) => ({
        id: Number(row.id),
        grnNumber: row.grn_number,
        purchaseOrderId: Number(row.purchase_order_id),
        poNumber: row.po_number,
        poStatus: row.po_status,
        supplierId: Number(row.supplier_id),
        supplierName: row.supplier_name,
        receivedDate: this.formatDateOnly(row.received_date) as string,
        totalReceivedCost: Number(row.total_received_cost),
        notes: row.notes,
        createdBy: row.created_by,
        items: itemsByRec.get(Number(row.id)) ?? [],
        createdAt: new Date(row.created_at).toISOString(),
      })),
      total,
    };
  }

  async createPurchaseReceipt(
    dto: CreatePurchaseReceiptDto,
    createdBy: string,
  ): Promise<PurchaseReceiptDto> {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Receipt must include at least one item');
    }

    const seenSkus = new Set<string>();
    for (const item of dto.items) {
      if (seenSkus.has(item.sku)) {
        throw new BadRequestException(`Duplicate SKU '${item.sku}' in receipt items`);
      }
      seenSkus.add(item.sku);
    }

    const sortedItems = [...dto.items].sort((a, b) =>
      a.sku.localeCompare(b.sku),
    );

    return this.db.withTransaction(async (client: PoolClient) => {
      const poRes = await client.query<{
        id: number;
        po_number: string;
        supplier_id: number;
        supplier_name: string;
        status: PurchaseOrderStatus;
      }>(
        `SELECT po.id, po.po_number, po.supplier_id, s.supplier_name, po.status
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         WHERE po.id = $1
         FOR UPDATE OF po`,
        [dto.purchaseOrderId],
      );

      if (poRes.rows.length === 0) {
        throw new NotFoundException(
          `Purchase order ID ${dto.purchaseOrderId} not found`,
        );
      }

      const po = poRes.rows[0];
      if (po.status === 'CANCELLED' || po.status === 'COMPLETED') {
        throw new ConflictException(
          `Cannot receive against purchase order ${po.po_number} with status ${po.status}`,
        );
      }

      const poItemsRes = await client.query<{
        id: number;
        sku: string;
        ordered_qty: number;
        received_qty: number;
        unit_cost: string | number;
      }>(
        `SELECT id, sku, ordered_qty, received_qty, unit_cost
         FROM purchase_order_items
         WHERE purchase_order_id = $1
         ORDER BY sku ASC
         FOR UPDATE`,
        [po.id],
      );

      const poItemMap = new Map(poItemsRes.rows.map((r) => [r.sku, r]));

      for (const item of sortedItems) {
        const poItem = poItemMap.get(item.sku);
        if (!poItem) {
          throw new BadRequestException(
            `SKU '${item.sku}' does not belong to purchase order ${po.po_number}`,
          );
        }
        const remaining = Number(poItem.ordered_qty) - Number(poItem.received_qty);
        if (item.receivedQty > remaining) {
          throw new ConflictException(
            `Received qty (${item.receivedQty}) exceeds remaining ordered qty (${remaining}) for SKU '${item.sku}'`,
          );
        }
      }

      const skus = sortedItems.map((i) => i.sku);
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
        [skus],
      );

      const wineMap = new Map(winesRes.rows.map((w) => [w.sku, w]));

      const seqRes = await client.query<{ grn_number: string }>(
        `SELECT 'GRN-' || EXTRACT(YEAR FROM CURRENT_DATE)::int || '-' || LPAD(nextval('grn_seq')::text, 4, '0') AS grn_number`,
      );
      const grnNumber = seqRes.rows[0].grn_number;

      const receiptItems: PurchaseReceiptItemDto[] = [];
      let totalReceivedCost = 0;

      for (const item of sortedItems) {
        const poItem = poItemMap.get(item.sku)!;
        const wine = wineMap.get(item.sku);
        if (!wine) {
          throw new NotFoundException(`Wine SKU '${item.sku}' not found`);
        }

        const qtyIn = item.receivedQty;
        const costIn = Number(
          (
            item.unitCost !== undefined
              ? item.unitCost
              : Number(poItem.unit_cost)
          ).toFixed(4),
        );

        const currentQty = Number(wine.stock_qty);
        const wacBefore = Number(Number(wine.unit_cost).toFixed(4));
        const newStockQty = currentQty + qtyIn;
        const wacAfter =
          currentQty === 0
            ? costIn
            : Number(
                ((currentQty * wacBefore + qtyIn * costIn) / newStockQty).toFixed(
                  4,
                ),
              );

        await client.query(
          `UPDATE wines SET stock_qty = $2, unit_cost = $3 WHERE sku = $1`,
          [item.sku, newStockQty, wacAfter],
        );

        await client.query(
          `UPDATE purchase_order_items
           SET received_qty = received_qty + $3
           WHERE purchase_order_id = $1 AND sku = $2`,
          [po.id, item.sku, qtyIn],
        );

        totalReceivedCost += qtyIn * costIn;
        receiptItems.push({
          sku: item.sku,
          receivedQty: qtyIn,
          unitCost: costIn,
          wacBefore,
          wacAfter,
          newStockQty,
        });
      }

      const updatedPoItemsRes = await client.query<{
        ordered_qty: number;
        received_qty: number;
      }>(
        `SELECT ordered_qty, received_qty
         FROM purchase_order_items
         WHERE purchase_order_id = $1`,
        [po.id],
      );

      const allCompleted = updatedPoItemsRes.rows.every(
        (r) => Number(r.received_qty) >= Number(r.ordered_qty),
      );
      const nextPoStatus: PurchaseOrderStatus = allCompleted
        ? 'COMPLETED'
        : 'PARTIALLY_RECEIVED';

      await client.query(`UPDATE purchase_orders SET status = $2 WHERE id = $1`, [
        po.id,
        nextPoStatus,
      ]);

      const roundedTotalCost = Number(totalReceivedCost.toFixed(2));
      const insertRecRes = await client.query<{
        id: number;
        grn_number: string;
        received_date: Date | string;
        created_at: Date | string;
      }>(
        `INSERT INTO purchase_receipts (
           grn_number, purchase_order_id, supplier_id, received_date,
           total_received_cost, notes, created_by
         )
         VALUES ($1, $2, $3, COALESCE($4::date, CURRENT_DATE), $5, $6, $7)
         RETURNING id, grn_number, received_date, created_at`,
        [
          grnNumber,
          po.id,
          po.supplier_id,
          dto.receivedDate ?? null,
          roundedTotalCost,
          dto.notes ?? null,
          createdBy,
        ],
      );
      const receiptRow = insertRecRes.rows[0];

      for (const rItem of receiptItems) {
        await client.query(
          `INSERT INTO purchase_receipt_items (
             purchase_receipt_id, sku, received_qty, unit_cost, wac_before, wac_after
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            receiptRow.id,
            rItem.sku,
            rItem.receivedQty,
            rItem.unitCost,
            rItem.wacBefore,
            rItem.wacAfter,
          ],
        );

        await client.query(
          `INSERT INTO stock_ledger_entries (
             sku, voucher_type, voucher_no, qty_delta, qty_after,
             unit_cost, valuation_rate_after
           )
           VALUES ($1, 'PURCHASE_RECEIPT', $2, $3, $4, $5, $6)`,
          [
            rItem.sku,
            grnNumber,
            rItem.receivedQty,
            rItem.newStockQty,
            rItem.unitCost,
            rItem.wacAfter,
          ],
        );
      }

      return {
        id: Number(receiptRow.id),
        grnNumber,
        purchaseOrderId: Number(po.id),
        poNumber: po.po_number,
        poStatus: nextPoStatus,
        supplierId: Number(po.supplier_id),
        supplierName: po.supplier_name,
        receivedDate: this.formatDateOnly(receiptRow.received_date) as string,
        totalReceivedCost: roundedTotalCost,
        notes: dto.notes ?? null,
        createdBy,
        items: receiptItems,
        createdAt: new Date(receiptRow.created_at).toISOString(),
      };
    });
  }

  async getSupplierInflowReport(months = 6): Promise<SupplierInflowReportDto> {
    const periodMonths = Math.min(24, Math.max(1, Math.trunc(months || 6)));

    const res = await this.db.query<{
      month: string;
      supplier_id: number;
      supplier_code: string;
      supplier_name: string;
      receipt_count: number;
      total_units_received: number;
      total_expenditure: string | number;
    }>(
      `SELECT month, supplier_id, supplier_code, supplier_name,
              receipt_count, total_units_received, total_expenditure
       FROM v_supplier_inflow_analysis
       WHERE month >= TO_CHAR(
         DATE_TRUNC('month', CURRENT_DATE) - (($1 - 1) || ' months')::interval,
         'YYYY-MM'
       )
       ORDER BY month ASC, supplier_id ASC`,
      [periodMonths],
    );

    const monthMap = new Map<string, MonthlyInflowVolumeDto>();
    const supplierMap = new Map<number, TopSupplierInflowDto>();

    let totalUnitsReceived = 0;
    let totalExpenditure = 0;

    for (const row of res.rows) {
      const units = Number(row.total_units_received);
      const exp = Number(row.total_expenditure);
      const rc = Number(row.receipt_count);

      totalUnitsReceived += units;
      totalExpenditure += exp;

      const existingMonth = monthMap.get(row.month) ?? {
        month: row.month,
        receiptCount: 0,
        totalUnitsReceived: 0,
        totalExpenditure: 0,
      };
      existingMonth.receiptCount += rc;
      existingMonth.totalUnitsReceived += units;
      existingMonth.totalExpenditure = Number(
        (existingMonth.totalExpenditure + exp).toFixed(2),
      );
      monthMap.set(row.month, existingMonth);

      const supId = Number(row.supplier_id);
      const existingSup = supplierMap.get(supId) ?? {
        supplierId: supId,
        supplierCode: row.supplier_code,
        supplierName: row.supplier_name,
        receiptCount: 0,
        totalUnitsReceived: 0,
        totalExpenditure: 0,
      };
      existingSup.receiptCount += rc;
      existingSup.totalUnitsReceived += units;
      existingSup.totalExpenditure = Number(
        (existingSup.totalExpenditure + exp).toFixed(2),
      );
      supplierMap.set(supId, existingSup);
    }

    const monthlyVolume = Array.from(monthMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month),
    );
    const topSuppliers = Array.from(supplierMap.values()).sort(
      (a, b) =>
        b.totalExpenditure - a.totalExpenditure ||
        b.totalUnitsReceived - a.totalUnitsReceived,
    );

    return {
      generatedAt: new Date().toISOString(),
      periodMonths,
      totalUnitsReceived,
      totalExpenditure: Number(totalExpenditure.toFixed(2)),
      monthlyVolume,
      topSuppliers,
    };
  }
}
