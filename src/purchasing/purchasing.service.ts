import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import {
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  ReceivePurchaseOrderDto,
} from './purchasing.dto';

@Injectable()
export class PurchasingService {
  constructor(private readonly db: DatabaseService) {}

  private generateCode(prefix: string, dateStr?: string): string {
    const compactDate = (dateStr || new Date().toISOString().slice(0, 10))
      .slice(0, 10)
      .replace(/-/g, '');
    const suffix = randomBytes(2).toString('hex').toUpperCase();
    return `${prefix}-${compactDate}-${suffix}`;
  }

  private normalizePoRow(row: any) {
    if (!row) return row;
    const items = Array.isArray(row.items)
      ? row.items.map((item: any) => ({
          ...item,
          quantity_ordered: Number(item.quantity_ordered),
          quantity_received: Number(item.quantity_received),
          unit_purchase_cost: Number(item.unit_purchase_cost),
          line_total: Number(item.line_total),
        }))
      : [];

    return {
      ...row,
      total_cost: Number(row.total_cost),
      items,
    };
  }

  private normalizeGrnRow(row: any) {
    if (!row) return row;
    return {
      ...row,
      total_units_received: Number(row.total_units_received),
      total_received_cost: Number(row.total_received_cost),
    };
  }

  async listSuppliers() {
    const res = await this.db.query(`
      SELECT
        s.*,
        COUNT(DISTINCT w.id)::INT AS linked_wines_count,
        COUNT(DISTINCT po.id)::INT AS purchase_order_count
      FROM suppliers s
      LEFT JOIN wines w ON w.preferred_supplier_id = s.id AND w.is_active = TRUE
      LEFT JOIN purchase_orders po ON po.supplier_id = s.id
      GROUP BY s.id
      ORDER BY s.name ASC
    `);
    return res.rows.map((r) => ({
      ...r,
      default_lead_time_days: Number(r.default_lead_time_days),
    }));
  }

  async createSupplier(dto: CreateSupplierDto) {
    const res = await this.db.query(
      `
      INSERT INTO suppliers (
        supplier_code,
        name,
        contact_email,
        country,
        default_lead_time_days
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
      `,
      [
        dto.supplier_code.trim(),
        dto.name.trim(),
        dto.contact_email?.trim() || null,
        dto.country.trim(),
        dto.default_lead_time_days ?? 7,
      ],
    );
    return {
      ...res.rows[0],
      default_lead_time_days: Number(res.rows[0].default_lead_time_days),
    };
  }

  async listOrders(filters?: { status?: string; supplierId?: number }) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (filters?.status) {
      params.push(filters.status.toUpperCase());
      conditions.push(`po.status = $${params.length}`);
    }
    if (filters?.supplierId) {
      params.push(filters.supplierId);
      conditions.push(`po.supplier_id = $${params.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const res = await this.db.query(
      `
      SELECT
        po.*,
        s.name AS supplier_name,
        s.supplier_code,
        COALESCE(
          json_agg(
            json_build_object(
              'id', poi.id,
              'wine_id', poi.wine_id,
              'sku', w.sku,
              'wine_name', w.wine_name,
              'quantity_ordered', poi.quantity_ordered,
              'quantity_received', poi.quantity_received,
              'unit_purchase_cost', poi.unit_purchase_cost,
              'line_total', ROUND((poi.quantity_ordered * poi.unit_purchase_cost)::numeric, 2)
            )
            ORDER BY poi.id ASC
          ) FILTER (WHERE poi.id IS NOT NULL),
          '[]'::json
        ) AS items
      FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id
      LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
      LEFT JOIN wines w ON w.id = poi.wine_id
      ${whereClause}
      GROUP BY po.id, s.name, s.supplier_code
      ORDER BY po.created_at DESC, po.id DESC
      `,
      params,
    );

    return res.rows.map((r) => this.normalizePoRow(r));
  }

  private async fetchOrderById(id: number, client?: PoolClient) {
    const sql = `
      SELECT
        po.*,
        s.name AS supplier_name,
        s.supplier_code,
        COALESCE(
          json_agg(
            json_build_object(
              'id', poi.id,
              'wine_id', poi.wine_id,
              'sku', w.sku,
              'wine_name', w.wine_name,
              'quantity_ordered', poi.quantity_ordered,
              'quantity_received', poi.quantity_received,
              'unit_purchase_cost', poi.unit_purchase_cost,
              'line_total', ROUND((poi.quantity_ordered * poi.unit_purchase_cost)::numeric, 2)
            )
            ORDER BY poi.id ASC
          ) FILTER (WHERE poi.id IS NOT NULL),
          '[]'::json
        ) AS items
      FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id
      LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
      LEFT JOIN wines w ON w.id = poi.wine_id
      WHERE po.id = $1
      GROUP BY po.id, s.name, s.supplier_code
      `;
    const res = client
      ? await client.query(sql, [id])
      : await this.db.query(sql, [id]);

    if (res.rows.length === 0) {
      return null;
    }
    return this.normalizePoRow(res.rows[0]);
  }

  async getOrderById(id: number) {
    const order = await this.fetchOrderById(id);
    if (!order) {
      throw new NotFoundException(`Purchase order with id ${id} not found`);
    }

    const grnsRes = await this.db.query(
      `
      SELECT *
      FROM goods_received_notes
      WHERE purchase_order_id = $1
      ORDER BY receiving_date DESC, id DESC
      `,
      [id],
    );

    return {
      ...order,
      grns: grnsRes.rows.map((g) => this.normalizeGrnRow(g)),
    };
  }

  async createOrder(dto: CreatePurchaseOrderDto, actor = 'USER:buyer') {
    if (dto.idempotency_key) {
      const existingRes = await this.db.query(
        'SELECT id FROM purchase_orders WHERE idempotency_key = $1',
        [dto.idempotency_key],
      );
      if (existingRes.rows.length > 0) {
        const existingPo = await this.fetchOrderById(existingRes.rows[0].id);
        return { ...existingPo, deduplicated: true };
      }
    }

    return this.db.withTransaction(async (client) => {
      // Double-check idempotency inside transaction
      if (dto.idempotency_key) {
        const existingRes = await client.query(
          'SELECT id FROM purchase_orders WHERE idempotency_key = $1',
          [dto.idempotency_key],
        );
        if (existingRes.rows.length > 0) {
          const existingPo = await this.fetchOrderById(
            existingRes.rows[0].id,
            client,
          );
          return { ...existingPo, deduplicated: true };
        }
      }

      // Verify supplier exists
      const supplierRes = await client.query(
        'SELECT id FROM suppliers WHERE id = $1',
        [dto.supplier_id],
      );
      if (supplierRes.rows.length === 0) {
        throw new BadRequestException(
          `Supplier with id ${dto.supplier_id} not found`,
        );
      }

      // Resolve all items (wine_id or sku) and check for duplicates
      const resolvedItems: Array<{
        wine_id: number;
        quantity_ordered: number;
        unit_purchase_cost: number;
      }> = [];
      const seenWineIds = new Set<number>();

      for (const item of dto.items) {
        let wineId = item.wine_id;
        if (!wineId && item.sku) {
          const wineRes = await client.query(
            'SELECT id FROM wines WHERE sku = $1',
            [item.sku.trim()],
          );
          if (wineRes.rows.length === 0) {
            throw new BadRequestException(`Wine with SKU "${item.sku}" not found`);
          }
          wineId = wineRes.rows[0].id;
        } else if (wineId) {
          const wineRes = await client.query(
            'SELECT id FROM wines WHERE id = $1',
            [wineId],
          );
          if (wineRes.rows.length === 0) {
            throw new BadRequestException(`Wine with id ${wineId} not found`);
          }
        } else {
          throw new BadRequestException(
            'Each purchase order item must specify either wine_id or sku',
          );
        }

        if (seenWineIds.has(wineId!)) {
          throw new BadRequestException(
            `Duplicate wine_id ${wineId} in purchase order items`,
          );
        }
        seenWineIds.add(wineId!);

        resolvedItems.push({
          wine_id: wineId!,
          quantity_ordered: item.quantity_ordered,
          unit_purchase_cost: item.unit_purchase_cost,
        });
      }

      const totalCost = Number(
        resolvedItems
          .reduce(
            (sum, i) => sum + i.quantity_ordered * i.unit_purchase_cost,
            0,
          )
          .toFixed(2),
      );

      const poNumber = this.generateCode('PO');

      const poInsert = await client.query(
        `
        INSERT INTO purchase_orders (
          po_number,
          supplier_id,
          status,
          expected_date,
          total_cost,
          created_by,
          idempotency_key,
          notes
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id
        `,
        [
          poNumber,
          dto.supplier_id,
          dto.status || 'APPROVED',
          dto.expected_date || null,
          totalCost,
          actor,
          dto.idempotency_key || null,
          dto.notes || null,
        ],
      );

      const poId = poInsert.rows[0].id;

      for (const item of resolvedItems) {
        await client.query(
          `
          INSERT INTO purchase_order_items (
            purchase_order_id,
            wine_id,
            quantity_ordered,
            quantity_received,
            unit_purchase_cost
          )
          VALUES ($1, $2, $3, 0, $4)
          `,
          [poId, item.wine_id, item.quantity_ordered, item.unit_purchase_cost],
        );
      }

      const createdPo = await this.fetchOrderById(poId, client);
      return { ...createdPo, deduplicated: false };
    });
  }

  async receiveOrder(
    poId: number,
    dto: ReceivePurchaseOrderDto,
    actor = 'USER:buyer',
  ) {
    return this.db.withTransaction(async (client) => {
      // 1. Lock the PO row
      const poRes = await client.query(
        'SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE',
        [poId],
      );
      if (poRes.rows.length === 0) {
        throw new NotFoundException(`Purchase order with id ${poId} not found`);
      }

      const po = poRes.rows[0];
      if (po.status === 'CANCELLED') {
        throw new BadRequestException(
          `Cannot receive goods for cancelled PO ${po.po_number}`,
        );
      }
      if (po.status === 'RECEIVED') {
        throw new BadRequestException(
          `Purchase order ${po.po_number} is already fully RECEIVED`,
        );
      }

      // 2. Lock PO line items
      const poItemsRes = await client.query(
        `
        SELECT poi.*, w.sku, w.wine_name
        FROM purchase_order_items poi
        JOIN wines w ON w.id = poi.wine_id
        WHERE poi.purchase_order_id = $1
        ORDER BY poi.id ASC
        FOR UPDATE OF poi
        `,
        [poId],
      );

      const poItems = poItemsRes.rows;
      if (poItems.length === 0) {
        throw new BadRequestException(
          `Purchase order ${po.po_number} has no line items`,
        );
      }

      const byWineId = new Map<number, any>();
      const bySku = new Map<string, any>();
      for (const line of poItems) {
        byWineId.set(Number(line.wine_id), line);
        bySku.set(String(line.sku).toUpperCase(), line);
      }

      // 3. Determine items to receive
      const itemsToReceive: Array<{
        poItem: any;
        quantity_received: number;
        unit_purchase_cost: number;
      }> = [];

      if (!dto.items || dto.items.length === 0) {
        // Receive all remaining unreceived quantities on the PO
        for (const line of poItems) {
          const remaining =
            Number(line.quantity_ordered) - Number(line.quantity_received);
          if (remaining > 0) {
            itemsToReceive.push({
              poItem: line,
              quantity_received: remaining,
              unit_purchase_cost: Number(line.unit_purchase_cost),
            });
          }
        }
      } else {
        const seenLineIds = new Set<number>();
        for (const reqItem of dto.items) {
          let line: any = null;
          if (reqItem.wine_id !== undefined) {
            line = byWineId.get(Number(reqItem.wine_id));
          } else if (reqItem.sku) {
            line = bySku.get(reqItem.sku.trim().toUpperCase());
          } else {
            throw new BadRequestException(
              'Each receive item must specify wine_id or sku',
            );
          }

          if (!line) {
            throw new BadRequestException(
              `Item (${reqItem.sku || `wine_id=${reqItem.wine_id}`}) is not part of PO ${po.po_number}`,
            );
          }

          if (seenLineIds.has(line.id)) {
            throw new BadRequestException(
              `Duplicate item ${line.sku} in receiving payload`,
            );
          }
          seenLineIds.add(line.id);

          const remaining =
            Number(line.quantity_ordered) - Number(line.quantity_received);
          if (reqItem.quantity_received > remaining) {
            throw new BadRequestException(
              `Cannot receive ${reqItem.quantity_received} units of ${line.sku}; only ${remaining} remaining on PO ${po.po_number}`,
            );
          }

          itemsToReceive.push({
            poItem: line,
            quantity_received: reqItem.quantity_received,
            unit_purchase_cost:
              reqItem.unit_purchase_cost !== undefined
                ? Number(reqItem.unit_purchase_cost)
                : Number(line.unit_purchase_cost),
          });
        }
      }

      if (itemsToReceive.length === 0) {
        throw new BadRequestException(
          `No remaining quantities to receive on PO ${po.po_number}`,
        );
      }

      const receivingDate =
        dto.receiving_date?.slice(0, 10) ||
        new Date().toISOString().slice(0, 10);
      const grnNumber = this.generateCode('GRN', receivingDate);

      let totalUnitsReceived = 0;
      let totalReceivedCost = 0;
      const grnLineItems: any[] = [];

      // 4. Process each received line: update PO item, compute WAC, update wine unit_cost, insert INFLOW ledger movement
      for (const entry of itemsToReceive) {
        const wineId = Number(entry.poItem.wine_id);
        const recvQty = entry.quantity_received;
        const recvCost = entry.unit_purchase_cost;

        const wineRes = await client.query(
          'SELECT id, sku, wine_name, current_stock, unit_cost FROM wines WHERE id = $1 FOR UPDATE',
          [wineId],
        );
        const wine = wineRes.rows[0];
        const oldStock = Number(wine.current_stock);
        const oldCost = Number(wine.unit_cost);

        // Weighted Average Cost (WAC)
        const newWacCost = Number(
          (
            (oldStock * oldCost + recvQty * recvCost) /
            (oldStock + recvQty)
          ).toFixed(2),
        );

        await client.query(
          'UPDATE wines SET unit_cost = $1, updated_at = NOW() WHERE id = $2',
          [newWacCost, wineId],
        );

        await client.query(
          `
          UPDATE purchase_order_items
          SET quantity_received = quantity_received + $1
          WHERE id = $2
          `,
          [recvQty, entry.poItem.id],
        );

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
          VALUES ($1, 'INFLOW', $2, $3, 'GRN', $4, $5)
          `,
          [wineId, recvQty, recvCost, grnNumber, actor],
        );

        const lineTotal = Number((recvQty * recvCost).toFixed(2));
        totalUnitsReceived += recvQty;
        totalReceivedCost = Number((totalReceivedCost + lineTotal).toFixed(2));

        grnLineItems.push({
          wine_id: wineId,
          sku: wine.sku,
          wine_name: wine.wine_name,
          quantity_received: recvQty,
          unit_purchase_cost: recvCost,
          old_unit_cost: oldCost,
          new_wac_unit_cost: newWacCost,
          line_total: lineTotal,
        });
      }

      // 5. Insert Goods Received Note (GRN)
      const grnInsert = await client.query(
        `
        INSERT INTO goods_received_notes (
          grn_number,
          purchase_order_id,
          supplier_id,
          receiving_date,
          total_units_received,
          total_received_cost,
          received_by,
          line_items
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
        RETURNING *
        `,
        [
          grnNumber,
          poId,
          po.supplier_id,
          receivingDate,
          totalUnitsReceived,
          totalReceivedCost,
          actor,
          JSON.stringify(grnLineItems),
        ],
      );

      // 6. Determine new PO status (RECEIVED vs PARTIALLY_RECEIVED)
      const remainingRes = await client.query(
        `
        SELECT COUNT(*) FILTER (WHERE quantity_received < quantity_ordered)::INT AS open_lines
        FROM purchase_order_items
        WHERE purchase_order_id = $1
        `,
        [poId],
      );

      const newStatus =
        Number(remainingRes.rows[0].open_lines) === 0
          ? 'RECEIVED'
          : 'PARTIALLY_RECEIVED';

      await client.query(
        'UPDATE purchase_orders SET status = $1 WHERE id = $2',
        [newStatus, poId],
      );

      const updatedPo = await this.fetchOrderById(poId, client);
      return {
        grn: this.normalizeGrnRow(grnInsert.rows[0]),
        purchaseOrder: updatedPo,
      };
    });
  }

  async listGrns(limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const res = await this.db.query(
      `
      SELECT
        g.*,
        s.name AS supplier_name,
        s.supplier_code,
        po.po_number,
        po.status AS po_status
      FROM goods_received_notes g
      JOIN suppliers s ON s.id = g.supplier_id
      JOIN purchase_orders po ON po.id = g.purchase_order_id
      ORDER BY g.receiving_date DESC, g.id DESC
      LIMIT $1
      `,
      [safeLimit],
    );

    return res.rows.map((r) => this.normalizeGrnRow(r));
  }

  async getInflowReport() {
    const [monthlyRes, topSuppliersRes, totalsRes] = await Promise.all([
      this.db.query('SELECT * FROM v_supplier_inflow_monthly'),
      this.db.query(`
        SELECT
          s.id AS supplier_id,
          s.supplier_code,
          s.name AS supplier_name,
          s.country,
          COUNT(g.id)::INT AS grn_count,
          COALESCE(SUM(g.total_units_received), 0)::INT AS total_units_received,
          COALESCE(SUM(g.total_received_cost), 0)::NUMERIC(14,2) AS total_expenditure
        FROM goods_received_notes g
        JOIN suppliers s ON s.id = g.supplier_id
        GROUP BY s.id, s.supplier_code, s.name, s.country
        ORDER BY total_expenditure DESC, total_units_received DESC
      `),
      this.db.query(`
        SELECT
          COUNT(*)::INT AS total_grns,
          COALESCE(SUM(total_units_received), 0)::INT AS total_units_received,
          COALESCE(SUM(total_received_cost), 0)::NUMERIC(14,2) AS total_expenditure,
          COUNT(DISTINCT supplier_id)::INT AS active_suppliers_count
        FROM goods_received_notes
      `),
    ]);

    const monthly = monthlyRes.rows.map((r) => ({
      month: r.month,
      supplier_id: Number(r.supplier_id),
      supplier_code: r.supplier_code,
      supplier_name: r.supplier_name,
      country: r.country,
      grn_count: Number(r.grn_count),
      total_units_received: Number(r.total_units_received),
      total_expenditure: Number(r.total_expenditure),
    }));

    const topSuppliers = topSuppliersRes.rows.map((r) => ({
      supplier_id: Number(r.supplier_id),
      supplier_code: r.supplier_code,
      supplier_name: r.supplier_name,
      country: r.country,
      grn_count: Number(r.grn_count),
      total_units_received: Number(r.total_units_received),
      total_expenditure: Number(r.total_expenditure),
    }));

    const t = totalsRes.rows[0] || {};
    const totals = {
      totalGrns: Number(t.total_grns || 0),
      totalUnitsReceived: Number(t.total_units_received || 0),
      totalExpenditure: Number(t.total_expenditure || 0),
      activeSuppliersCount: Number(t.active_suppliers_count || 0),
    };

    return { monthly, topSuppliers, totals };
  }
}
