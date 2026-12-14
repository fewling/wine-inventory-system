import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import {
  CreateCustomerDto,
  CreateSalesOrderDto,
  UpdatePaymentStatusDto,
} from './sales.dto';

export interface SalesReceiptLine {
  wine_id: number;
  sku: string;
  wine_name: string;
  vintage_year: number;
  category: string;
  quantity: number;
  unit_selling_price: number;
  line_total: number;
}

export interface SalesReceipt {
  receipt_number: string;
  order_id: number;
  order_number: string;
  timestamp: string;
  customer: {
    id: number;
    customer_code: string;
    name: string;
    email: string | null;
    segment: string;
  };
  items: SalesReceiptLine[];
  subtotal: number;
  total: number;
  payment_status: string;
  payment_method: string;
  created_by: string;
}

@Injectable()
export class SalesService {
  constructor(private readonly db: DatabaseService) {}

  async listCustomers() {
    const res = await this.db.query(
      `SELECT id, customer_code, name, email, segment, created_at
       FROM customers
       ORDER BY id ASC`,
    );
    return res.rows;
  }

  async createCustomer(dto: CreateCustomerDto) {
    const code =
      dto.customer_code?.trim() ||
      `CUST-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`;
    const segment = dto.segment || 'Retail';

    try {
      const res = await this.db.query(
        `INSERT INTO customers (customer_code, name, email, segment)
         VALUES ($1, $2, $3, $4)
         RETURNING id, customer_code, name, email, segment, created_at`,
        [code, dto.name.trim(), dto.email?.trim() || null, segment],
      );
      return res.rows[0];
    } catch (err: any) {
      if (err?.code === '23505') {
        throw new ConflictException(
          `Customer with code '${code}' already exists`,
        );
      }
      throw err;
    }
  }

  async listOrders(limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const res = await this.db.query(
      `SELECT
         so.id,
         so.order_number,
         so.receipt_number,
         so.customer_id,
         c.customer_code,
         c.name AS customer_name,
         c.segment AS customer_segment,
         so.payment_status,
         so.payment_method,
         so.total_amount::float AS total_amount,
         so.transaction_timestamp,
         so.created_by,
         so.created_at,
         COALESCE(
           json_agg(
             json_build_object(
               'id', soi.id,
               'wine_id', soi.wine_id,
               'sku', w.sku,
               'wine_name', w.wine_name,
               'category', w.category,
               'quantity', soi.quantity,
               'unit_selling_price', soi.unit_selling_price::float,
               'line_total', soi.line_total::float
             ) ORDER BY soi.id
           ) FILTER (WHERE soi.id IS NOT NULL),
           '[]'::json
         ) AS items
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN sales_order_items soi ON soi.sales_order_id = so.id
       LEFT JOIN wines w ON w.id = soi.wine_id
       GROUP BY so.id, c.id
       ORDER BY so.transaction_timestamp DESC, so.id DESC
       LIMIT $1`,
      [safeLimit],
    );
    return res.rows;
  }

  async getReceipt(orderId: number): Promise<SalesReceipt> {
    const orderRes = await this.db.query(
      `SELECT
         so.id,
         so.order_number,
         so.receipt_number,
         so.customer_id,
         so.payment_status,
         so.payment_method,
         so.total_amount::float AS total_amount,
         so.transaction_timestamp,
         so.created_by,
         c.customer_code,
         c.name AS customer_name,
         c.email AS customer_email,
         c.segment AS customer_segment
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       WHERE so.id = $1`,
      [orderId],
    );

    if (orderRes.rows.length === 0) {
      throw new NotFoundException(`Sales order #${orderId} not found`);
    }

    const order = orderRes.rows[0];
    const itemsRes = await this.db.query(
      `SELECT
         soi.wine_id,
         w.sku,
         w.wine_name,
         w.vintage_year,
         w.category,
         soi.quantity,
         soi.unit_selling_price::float AS unit_selling_price,
         soi.line_total::float AS line_total
       FROM sales_order_items soi
       JOIN wines w ON w.id = soi.wine_id
       WHERE soi.sales_order_id = $1
       ORDER BY soi.id ASC`,
      [orderId],
    );

    const items: SalesReceiptLine[] = itemsRes.rows.map((row) => ({
      wine_id: Number(row.wine_id),
      sku: row.sku,
      wine_name: row.wine_name,
      vintage_year: Number(row.vintage_year),
      category: row.category,
      quantity: Number(row.quantity),
      unit_selling_price: Number(row.unit_selling_price),
      line_total: Number(row.line_total),
    }));

    const subtotal = Number(
      items.reduce((sum, item) => sum + item.line_total, 0).toFixed(2),
    );

    return {
      receipt_number: order.receipt_number,
      order_id: Number(order.id),
      order_number: order.order_number,
      timestamp: new Date(order.transaction_timestamp).toISOString(),
      customer: {
        id: Number(order.customer_id),
        customer_code: order.customer_code,
        name: order.customer_name,
        email: order.customer_email || null,
        segment: order.customer_segment,
      },
      items,
      subtotal,
      total: Number(order.total_amount),
      payment_status: order.payment_status,
      payment_method: order.payment_method,
      created_by: order.created_by,
    };
  }

  async createOrder(dto: CreateSalesOrderDto, actor: string) {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException('Sales order must contain at least one item');
    }

    return this.db.withTransaction(async (client) => {
      const custRes = await client.query(
        `SELECT id, customer_code, name, email, segment
         FROM customers
         WHERE id = $1`,
        [dto.customer_id],
      );
      if (custRes.rows.length === 0) {
        throw new NotFoundException(`Customer #${dto.customer_id} not found`);
      }
      const customer = custRes.rows[0];

      // Resolve wine_id for every item (supporting sku or wine_id)
      const resolvedIds: number[] = [];
      for (const item of dto.items) {
        if (item.wine_id) {
          resolvedIds.push(item.wine_id);
        } else if (item.sku) {
          const skuRes = await client.query(
            `SELECT id FROM wines WHERE sku = $1`,
            [item.sku.trim()],
          );
          if (skuRes.rows.length === 0) {
            throw new NotFoundException(`Wine with SKU '${item.sku}' not found`);
          }
          resolvedIds.push(Number(skuRes.rows[0].id));
        } else {
          throw new BadRequestException(
            'Each sales item must specify either wine_id or sku',
          );
        }
      }

      // Lock unique wines in deterministic ascending ID order to prevent deadlocks
      const uniqueWineIds = Array.from(new Set(resolvedIds)).sort(
        (a, b) => a - b,
      );
      const lockedWines = new Map<
        number,
        {
          id: number;
          sku: string;
          wine_name: string;
          vintage_year: number;
          category: string;
          unit_cost: number;
          selling_price: number;
          current_stock: number;
        }
      >();

      for (const wineId of uniqueWineIds) {
        const wineRes = await client.query(
          `SELECT id, sku, wine_name, vintage_year, category,
                  unit_cost::float AS unit_cost,
                  selling_price::float AS selling_price,
                  current_stock
           FROM wines
           WHERE id = $1
           FOR UPDATE`,
          [wineId],
        );
        if (wineRes.rows.length === 0) {
          throw new NotFoundException(`Wine #${wineId} not found`);
        }
        const row = wineRes.rows[0];
        lockedWines.set(wineId, {
          id: Number(row.id),
          sku: row.sku,
          wine_name: row.wine_name,
          vintage_year: Number(row.vintage_year),
          category: row.category,
          unit_cost: Number(row.unit_cost),
          selling_price: Number(row.selling_price),
          current_stock: Number(row.current_stock),
        });
      }

      // Validate sufficient stock across all requested items (accounting for duplicate lines)
      const remainingStock = new Map<number, number>();
      for (const [id, wine] of lockedWines.entries()) {
        remainingStock.set(id, wine.current_stock);
      }

      const preparedLines: Array<{
        wine_id: number;
        sku: string;
        wine_name: string;
        vintage_year: number;
        category: string;
        quantity: number;
        unit_cost: number;
        unit_selling_price: number;
        line_total: number;
      }> = [];

      let totalAmount = 0;

      for (let i = 0; i < dto.items.length; i++) {
        const input = dto.items[i];
        const wineId = resolvedIds[i];
        const wine = lockedWines.get(wineId)!;
        const available = remainingStock.get(wineId)!;

        if (available < input.quantity) {
          throw new BadRequestException(
            `Insufficient stock for SKU ${wine.sku} (${wine.wine_name}): available ${available}, requested ${input.quantity}`,
          );
        }

        remainingStock.set(wineId, available - input.quantity);

        const unitPrice =
          input.unit_selling_price !== undefined
            ? Number(input.unit_selling_price)
            : wine.selling_price;
        const lineTotal = Number((unitPrice * input.quantity).toFixed(2));
        totalAmount = Number((totalAmount + lineTotal).toFixed(2));

        preparedLines.push({
          wine_id: wineId,
          sku: wine.sku,
          wine_name: wine.wine_name,
          vintage_year: wine.vintage_year,
          category: wine.category,
          quantity: input.quantity,
          unit_cost: wine.unit_cost,
          unit_selling_price: unitPrice,
          line_total: lineTotal,
        });
      }

      const now = dto.transaction_timestamp
        ? new Date(dto.transaction_timestamp)
        : new Date();
      const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
      const suffix = `${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 90)}`;
      const orderNumber = `SO-${dateStamp}-${suffix}`;
      const receiptNumber = `RCPT-${dateStamp}-${suffix}`;

      const paymentStatus = dto.payment_status || 'PAID';
      const paymentMethod = dto.payment_method?.trim() || 'CARD';

      const orderRes = await client.query(
        `INSERT INTO sales_orders (
           order_number,
           receipt_number,
           customer_id,
           payment_status,
           payment_method,
           total_amount,
           transaction_timestamp,
           created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING
           id,
           order_number,
           receipt_number,
           customer_id,
           payment_status,
           payment_method,
           total_amount::float AS total_amount,
           transaction_timestamp,
           created_by,
           created_at`,
        [
          orderNumber,
          receiptNumber,
          customer.id,
          paymentStatus,
          paymentMethod,
          totalAmount,
          now.toISOString(),
          actor,
        ],
      );
      const order = orderRes.rows[0];

      for (const line of preparedLines) {
        await client.query(
          `INSERT INTO sales_order_items (
             sales_order_id,
             wine_id,
             quantity,
             unit_selling_price
           )
           VALUES ($1, $2, $3, $4)`,
          [order.id, line.wine_id, line.quantity, line.unit_selling_price],
        );

        // PG trigger trg_sync_wine_stock atomically deducts wines.current_stock
        await client.query(
          `INSERT INTO stock_movements (
             wine_id,
             movement_type,
             quantity_delta,
             unit_cost_snapshot,
             reference_type,
             reference_id,
             actor
           )
           VALUES ($1, 'OUTFLOW', $2, $3, 'SALE', $4, $5)`,
          [
            line.wine_id,
            -line.quantity,
            line.unit_cost,
            orderNumber,
            actor,
          ],
        );
      }

      const receipt: SalesReceipt = {
        receipt_number: order.receipt_number,
        order_id: Number(order.id),
        order_number: order.order_number,
        timestamp: new Date(order.transaction_timestamp).toISOString(),
        customer: {
          id: Number(customer.id),
          customer_code: customer.customer_code,
          name: customer.name,
          email: customer.email || null,
          segment: customer.segment,
        },
        items: preparedLines.map((l) => ({
          wine_id: l.wine_id,
          sku: l.sku,
          wine_name: l.wine_name,
          vintage_year: l.vintage_year,
          category: l.category,
          quantity: l.quantity,
          unit_selling_price: l.unit_selling_price,
          line_total: l.line_total,
        })),
        subtotal: totalAmount,
        total: Number(order.total_amount),
        payment_status: order.payment_status,
        payment_method: order.payment_method,
        created_by: order.created_by,
      };

      return { order, receipt };
    });
  }

  async updatePaymentStatus(
    orderId: number,
    dto: UpdatePaymentStatusDto,
    actor: string,
  ) {
    return this.db.withTransaction(async (client) => {
      const orderRes = await client.query(
        `SELECT
           id,
           order_number,
           receipt_number,
           customer_id,
           payment_status,
           payment_method,
           total_amount::float AS total_amount,
           transaction_timestamp,
           created_by,
           created_at
         FROM sales_orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );

      if (orderRes.rows.length === 0) {
        throw new NotFoundException(`Sales order #${orderId} not found`);
      }

      const currentOrder = orderRes.rows[0];
      const prevStatus: string = currentOrder.payment_status;
      const nextStatus: string = dto.payment_status;

      if (prevStatus === 'REFUNDED' && nextStatus !== 'REFUNDED') {
        throw new BadRequestException(
          `Order ${currentOrder.order_number} is already REFUNDED and cannot transition back to ${nextStatus}`,
        );
      }

      if (prevStatus === nextStatus) {
        return {
          order: currentOrder,
          restored_units: 0,
          idempotent: true,
        };
      }

      const updatedRes = await client.query(
        `UPDATE sales_orders
         SET payment_status = $1
         WHERE id = $2
         RETURNING
           id,
           order_number,
           receipt_number,
           customer_id,
           payment_status,
           payment_method,
           total_amount::float AS total_amount,
           transaction_timestamp,
           created_by,
           created_at`,
        [nextStatus, orderId],
      );

      let restoredUnits = 0;

      if (nextStatus === 'REFUNDED') {
        const itemsRes = await client.query(
          `SELECT soi.wine_id, soi.quantity, w.unit_cost::float AS unit_cost
           FROM sales_order_items soi
           JOIN wines w ON w.id = soi.wine_id
           WHERE soi.sales_order_id = $1
           ORDER BY soi.id ASC`,
          [orderId],
        );

        for (const item of itemsRes.rows) {
          const qty = Number(item.quantity);
          await client.query(
            `INSERT INTO stock_movements (
               wine_id,
               movement_type,
               quantity_delta,
               unit_cost_snapshot,
               reference_type,
               reference_id,
               actor
             )
             VALUES ($1, 'RETURN', $2, $3, 'REFUND', $4, $5)`,
            [
              item.wine_id,
              qty,
              item.unit_cost,
              currentOrder.order_number,
              actor,
            ],
          );
          restoredUnits += qty;
        }
      }

      return {
        order: updatedRes.rows[0],
        restored_units: restoredUnits,
        idempotent: false,
      };
    });
  }

  async getDailyOutflowReport(days = 30) {
    const safeDays = Math.min(Math.max(Number(days) || 30, 1), 365);

    const [dailyRes, categoryRes, topWinesRes, totalsRes] = await Promise.all([
      this.db.query(
        `SELECT
           TO_CHAR(DATE(so.transaction_timestamp), 'YYYY-MM-DD') AS date,
           w.category,
           SUM(soi.quantity)::int AS units_sold,
           ROUND(SUM(soi.line_total)::numeric, 2)::float AS revenue,
           COUNT(DISTINCT so.id)::int AS order_count
         FROM sales_order_items soi
         JOIN sales_orders so ON so.id = soi.sales_order_id
         JOIN wines w ON w.id = soi.wine_id
         WHERE so.payment_status <> 'REFUNDED'
           AND so.transaction_timestamp >= NOW() - ($1::int * INTERVAL '1 day')
         GROUP BY DATE(so.transaction_timestamp), w.category
         ORDER BY DATE(so.transaction_timestamp) ASC, w.category ASC`,
        [safeDays],
      ),
      this.db.query(
        `SELECT
           w.category,
           SUM(soi.quantity)::int AS units_sold,
           ROUND(SUM(soi.line_total)::numeric, 2)::float AS revenue,
           COUNT(DISTINCT so.id)::int AS order_count
         FROM sales_order_items soi
         JOIN sales_orders so ON so.id = soi.sales_order_id
         JOIN wines w ON w.id = soi.wine_id
         WHERE so.payment_status <> 'REFUNDED'
           AND so.transaction_timestamp >= NOW() - ($1::int * INTERVAL '1 day')
         GROUP BY w.category
         ORDER BY revenue DESC`,
        [safeDays],
      ),
      this.db.query(
        `SELECT
           w.id AS wine_id,
           w.sku,
           w.wine_name,
           w.vintage_year,
           w.category,
           w.current_stock,
           SUM(soi.quantity)::int AS units_sold,
           ROUND(SUM(soi.line_total)::numeric, 2)::float AS revenue,
           COUNT(DISTINCT so.id)::int AS order_count
         FROM sales_order_items soi
         JOIN sales_orders so ON so.id = soi.sales_order_id
         JOIN wines w ON w.id = soi.wine_id
         WHERE so.payment_status <> 'REFUNDED'
           AND so.transaction_timestamp >= NOW() - ($1::int * INTERVAL '1 day')
         GROUP BY w.id
         ORDER BY units_sold DESC, revenue DESC
         LIMIT 10`,
        [safeDays],
      ),
      this.db.query(
        `SELECT
           COUNT(DISTINCT so.id)::int AS total_orders,
           COALESCE(SUM(soi.quantity), 0)::int AS total_units_sold,
           COALESCE(ROUND(SUM(soi.line_total)::numeric, 2), 0)::float AS total_revenue
         FROM sales_orders so
         LEFT JOIN sales_order_items soi ON soi.sales_order_id = so.id
         WHERE so.payment_status <> 'REFUNDED'
           AND so.transaction_timestamp >= NOW() - ($1::int * INTERVAL '1 day')`,
        [safeDays],
      ),
    ]);

    const totalsRow = totalsRes.rows[0] || {
      total_orders: 0,
      total_units_sold: 0,
      total_revenue: 0,
    };
    const totalRevenue = Number(totalsRow.total_revenue) || 0;
    const totalUnits = Number(totalsRow.total_units_sold) || 0;
    const totalOrders = Number(totalsRow.total_orders) || 0;

    const categoryContribution = categoryRes.rows.map((row) => {
      const revenue = Number(row.revenue) || 0;
      const units = Number(row.units_sold) || 0;
      return {
        category: row.category,
        units_sold: units,
        revenue,
        order_count: Number(row.order_count) || 0,
        revenue_share_pct:
          totalRevenue > 0
            ? Number(((revenue / totalRevenue) * 100).toFixed(1))
            : 0,
        units_share_pct:
          totalUnits > 0
            ? Number(((units / totalUnits) * 100).toFixed(1))
            : 0,
      };
    });

    return {
      days: safeDays,
      dailyByCategory: dailyRes.rows,
      categoryContribution,
      topSellingWines: topWinesRes.rows,
      totals: {
        total_orders: totalOrders,
        total_units_sold: totalUnits,
        total_revenue: totalRevenue,
        avg_order_value:
          totalOrders > 0 ? Number((totalRevenue / totalOrders).toFixed(2)) : 0,
      },
    };
  }
}
