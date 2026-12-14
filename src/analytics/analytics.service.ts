import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import {
  CreateDraftPoFromRecommendationDto,
  RunInsightsDto,
} from './analytics.dto';

export type StockoutRisk = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface SeasonalMultipliers {
  Red: number;
  White: number;
  Sparkling: number;
  Rose: number;
}

export const DEFAULT_SEASONAL_MULTIPLIERS: SeasonalMultipliers = {
  Red: 1.15,
  White: 1.0,
  Sparkling: 1.35,
  Rose: 0.9,
};

export interface WineForecastItem {
  wine_id: number;
  sku: string;
  wine_name: string;
  vintage_year: number;
  region: string;
  category: string;
  current_stock: number;
  reorder_level: number;
  lead_time_days: number;
  unit_cost: number;
  selling_price: number;
  preferred_supplier_id: number | null;
  preferred_supplier_name: string | null;
  totalSold90d: number;
  avgDailySales90d: number;
  categoryMultiplier: number;
  forecastedDemand: number;
  daysOfCover: number;
  censoredDemandWarning: boolean;
  stockoutRisk: StockoutRisk;
  recommendedReorderQty: number;
  estimatedReorderCost: number;
}

export interface SlowMoverItem {
  wine_id: number;
  sku: string;
  wine_name: string;
  category: string;
  current_stock: number;
  totalSold90d: number;
  unit_cost: number;
  tiedUpCapital: number;
  recommendation: string;
}

export interface SalesAnomalyItem {
  wine_id: number;
  sku: string;
  wine_name: string;
  category: string;
  date: string;
  quantity: number;
  dailyMean90d: number;
  dailyStdDev90d: number;
  zScore: number;
}

export interface ReorderRecommendationGroup {
  supplier_id: number | null;
  supplier_name: string;
  item_count: number;
  total_units: number;
  estimated_total_cost: number;
  items: Array<{
    wine_id: number;
    sku: string;
    wine_name: string;
    stockoutRisk: StockoutRisk;
    current_stock: number;
    quantity_ordered: number;
    unit_purchase_cost: number;
  }>;
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly db: DatabaseService) {}

  async runInsights(dto: RunInsightsDto = {}) {
    const horizonDays = Math.min(Math.max(Number(dto.horizonDays) || 30, 1), 365);
    const seasonalMultipliers: SeasonalMultipliers = {
      Red: dto.seasonalMultipliers?.Red ?? DEFAULT_SEASONAL_MULTIPLIERS.Red,
      White:
        dto.seasonalMultipliers?.White ?? DEFAULT_SEASONAL_MULTIPLIERS.White,
      Sparkling:
        dto.seasonalMultipliers?.Sparkling ??
        DEFAULT_SEASONAL_MULTIPLIERS.Sparkling,
      Rose: dto.seasonalMultipliers?.Rose ?? DEFAULT_SEASONAL_MULTIPLIERS.Rose,
    };

    const [winesRes, salesRes] = await Promise.all([
      this.db.query(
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
           w.preferred_supplier_id,
           w.lead_time_days,
           s.name AS preferred_supplier_name
         FROM wines w
         LEFT JOIN suppliers s ON s.id = w.preferred_supplier_id
         WHERE w.is_active = TRUE
         ORDER BY w.id ASC`,
      ),
      this.db.query(
        `SELECT
           soi.wine_id,
           TO_CHAR(DATE(so.transaction_timestamp), 'YYYY-MM-DD') AS sale_date,
           SUM(soi.quantity)::int AS qty
         FROM sales_order_items soi
         JOIN sales_orders so ON so.id = soi.sales_order_id
         WHERE so.payment_status <> 'REFUNDED'
           AND so.transaction_timestamp >= NOW() - INTERVAL '90 days'
         GROUP BY soi.wine_id, DATE(so.transaction_timestamp)
         ORDER BY soi.wine_id ASC, DATE(so.transaction_timestamp) ASC`,
      ),
    ]);

    // Group 90-day daily sales by wine_id
    const dailySalesByWine = new Map<
      number,
      Array<{ date: string; qty: number }>
    >();
    for (const row of salesRes.rows) {
      const wineId = Number(row.wine_id);
      const list = dailySalesByWine.get(wineId) || [];
      list.push({ date: row.sale_date, qty: Number(row.qty) });
      dailySalesByWine.set(wineId, list);
    }

    const wineForecasts: WineForecastItem[] = [];
    const slowMovers: SlowMoverItem[] = [];
    const anomalies: SalesAnomalyItem[] = [];

    for (const w of winesRes.rows) {
      const wineId = Number(w.id);
      const currentStock = Number(w.current_stock);
      const reorderLevel = Number(w.reorder_level);
      const leadTimeDays = Number(w.lead_time_days);
      const unitCost = Number(w.unit_cost);
      const sellingPrice = Number(w.selling_price);
      const dailyRows = dailySalesByWine.get(wineId) || [];

      const totalSold90d = dailyRows.reduce((sum, d) => sum + d.qty, 0);
      const avgDailySales90d = Number((totalSold90d / 90).toFixed(4));
      const categoryMultiplier =
        seasonalMultipliers[w.category as keyof SeasonalMultipliers] ?? 1.0;

      const forecastedDemand = Math.ceil(
        avgDailySales90d * horizonDays * categoryMultiplier,
      );
      const daysOfCover =
        avgDailySales90d > 0 ? Math.round(currentStock / avgDailySales90d) : 999;
      const censoredDemandWarning = currentStock === 0 && totalSold90d > 0;

      let stockoutRisk: StockoutRisk;
      if (currentStock === 0 || daysOfCover <= leadTimeDays) {
        stockoutRisk = 'CRITICAL';
      } else if (
        daysOfCover <= leadTimeDays * 1.5 ||
        currentStock <= reorderLevel
      ) {
        stockoutRisk = 'HIGH';
      } else if (daysOfCover <= horizonDays) {
        stockoutRisk = 'MEDIUM';
      } else {
        stockoutRisk = 'LOW';
      }

      let recommendedReorderQty = 0;
      if (stockoutRisk === 'CRITICAL' || stockoutRisk === 'HIGH') {
        const targetStock = Math.max(
          reorderLevel * 2,
          forecastedDemand + Math.ceil(avgDailySales90d * leadTimeDays),
        );
        recommendedReorderQty = Math.max(0, targetStock - currentStock);
      }

      const estimatedReorderCost = Number(
        (recommendedReorderQty * unitCost).toFixed(2),
      );

      wineForecasts.push({
        wine_id: wineId,
        sku: w.sku,
        wine_name: w.wine_name,
        vintage_year: Number(w.vintage_year),
        region: w.region,
        category: w.category,
        current_stock: currentStock,
        reorder_level: reorderLevel,
        lead_time_days: leadTimeDays,
        unit_cost: unitCost,
        selling_price: sellingPrice,
        preferred_supplier_id: w.preferred_supplier_id
          ? Number(w.preferred_supplier_id)
          : null,
        preferred_supplier_name: w.preferred_supplier_name || null,
        totalSold90d,
        avgDailySales90d,
        categoryMultiplier,
        forecastedDemand,
        daysOfCover,
        censoredDemandWarning,
        stockoutRisk,
        recommendedReorderQty,
        estimatedReorderCost,
      });

      // Slow movers detection
      if (currentStock >= 15 && totalSold90d <= 2) {
        const tiedUpCapital = Number((currentStock * unitCost).toFixed(2));
        slowMovers.push({
          wine_id: wineId,
          sku: w.sku,
          wine_name: w.wine_name,
          category: w.category,
          current_stock: currentStock,
          totalSold90d,
          unit_cost: unitCost,
          tiedUpCapital,
          recommendation:
            totalSold90d === 0
              ? 'Zero sales in 90d — consider tasting promotion, bundle pricing, or wholesale clearance.'
              : 'Low velocity — feature in staff picks or VIP bundle to free tied-up capital.',
        });
      }

      // Daily sales anomaly detection across 90-day window (zScore >= 2.2 and qty >= 5)
      if (dailyRows.length > 0) {
        const mean = totalSold90d / 90;
        const zeroDays = Math.max(0, 90 - dailyRows.length);
        const sumSqDiff =
          dailyRows.reduce((acc, d) => acc + Math.pow(d.qty - mean, 2), 0) +
          zeroDays * Math.pow(0 - mean, 2);
        const stdDev = Math.sqrt(sumSqDiff / 90);

        if (stdDev > 0) {
          for (const d of dailyRows) {
            const zScore = (d.qty - mean) / stdDev;
            if (zScore >= 2.2 && d.qty >= 5) {
              anomalies.push({
                wine_id: wineId,
                sku: w.sku,
                wine_name: w.wine_name,
                category: w.category,
                date: d.date,
                quantity: d.qty,
                dailyMean90d: Number(mean.toFixed(2)),
                dailyStdDev90d: Number(stdDev.toFixed(2)),
                zScore: Number(zScore.toFixed(2)),
              });
            }
          }
        }
      }
    }

    const riskWeight: Record<StockoutRisk, number> = {
      CRITICAL: 0,
      HIGH: 1,
      MEDIUM: 2,
      LOW: 3,
    };

    const restockingAlerts = wineForecasts
      .filter(
        (w) => w.stockoutRisk === 'CRITICAL' || w.stockoutRisk === 'HIGH',
      )
      .sort((a, b) => {
        if (riskWeight[a.stockoutRisk] !== riskWeight[b.stockoutRisk]) {
          return riskWeight[a.stockoutRisk] - riskWeight[b.stockoutRisk];
        }
        if (a.current_stock === 0 && b.current_stock > 0) return -1;
        if (b.current_stock === 0 && a.current_stock > 0) return 1;
        if (a.daysOfCover !== b.daysOfCover) {
          return a.daysOfCover - b.daysOfCover;
        }
        return b.forecastedDemand - a.forecastedDemand;
      });

    slowMovers.sort((a, b) => b.tiedUpCapital - a.tiedUpCapital);
    anomalies.sort((a, b) => b.zScore - a.zScore);

    // Group reorder recommendations by preferred supplier
    const groupMap = new Map<string, ReorderRecommendationGroup>();
    for (const alert of restockingAlerts) {
      if (alert.recommendedReorderQty <= 0) continue;
      const key = String(alert.preferred_supplier_id ?? 'unassigned');
      let group = groupMap.get(key);
      if (!group) {
        group = {
          supplier_id: alert.preferred_supplier_id,
          supplier_name:
            alert.preferred_supplier_name || 'Unassigned Preferred Supplier',
          item_count: 0,
          total_units: 0,
          estimated_total_cost: 0,
          items: [],
        };
        groupMap.set(key, group);
      }
      group.item_count += 1;
      group.total_units += alert.recommendedReorderQty;
      group.estimated_total_cost = Number(
        (group.estimated_total_cost + alert.estimatedReorderCost).toFixed(2),
      );
      group.items.push({
        wine_id: alert.wine_id,
        sku: alert.sku,
        wine_name: alert.wine_name,
        stockoutRisk: alert.stockoutRisk,
        current_stock: alert.current_stock,
        quantity_ordered: alert.recommendedReorderQty,
        unit_purchase_cost: alert.unit_cost,
      });
    }
    const reorderRecommendations = Array.from(groupMap.values()).sort(
      (a, b) => b.estimated_total_cost - a.estimated_total_cost,
    );

    const kpis = {
      activeSkus: wineForecasts.length,
      criticalCount: wineForecasts.filter((w) => w.stockoutRisk === 'CRITICAL')
        .length,
      highRiskCount: wineForecasts.filter((w) => w.stockoutRisk === 'HIGH')
        .length,
      censoredDemandCount: wineForecasts.filter((w) => w.censoredDemandWarning)
        .length,
      slowMoverCount: slowMovers.length,
      slowMoverTiedUpCapital: Number(
        slowMovers.reduce((s, m) => s + m.tiedUpCapital, 0).toFixed(2),
      ),
      anomalyCount: anomalies.length,
      totalRecommendedReorderUnits: reorderRecommendations.reduce(
        (s, g) => s + g.total_units,
        0,
      ),
      totalRecommendedReorderCost: Number(
        reorderRecommendations
          .reduce((s, g) => s + g.estimated_total_cost, 0)
          .toFixed(2),
      ),
    };

    const structuredSummary = {
      horizonDays,
      seasonalMultipliers,
      kpis,
      topCriticalSkus: restockingAlerts.slice(0, 5).map((a) => ({
        sku: a.sku,
        category: a.category,
        currentStock: a.current_stock,
        daysOfCover: a.daysOfCover,
        forecastedDemand: a.forecastedDemand,
        recommendedReorderQty: a.recommendedReorderQty,
        stockoutRisk: a.stockoutRisk,
        censoredDemandWarning: a.censoredDemandWarning,
      })),
      topSlowMovers: slowMovers.slice(0, 3).map((m) => ({
        sku: m.sku,
        currentStock: m.current_stock,
        totalSold90d: m.totalSold90d,
        tiedUpCapital: m.tiedUpCapital,
      })),
      topAnomalies: anomalies.slice(0, 3).map((a) => ({
        sku: a.sku,
        date: a.date,
        quantity: a.quantity,
        zScore: a.zScore,
      })),
    };

    const { provider, narrative } =
      await this.generateExecutiveNarrative(structuredSummary);

    const payload = {
      horizonDays,
      seasonalMultipliers,
      kpis,
      restockingAlerts,
      slowMovers,
      anomalies,
      reorderRecommendations,
      wineForecasts,
    };

    const savedRes = await this.db.query(
      `INSERT INTO ai_insight_runs (seasonal_params, provider, summary_narrative, payload)
       VALUES ($1::jsonb, $2, $3, $4::jsonb)
       RETURNING id, created_at`,
      [
        JSON.stringify({ horizonDays, seasonalMultipliers }),
        provider,
        narrative,
        JSON.stringify(payload),
      ],
    );

    const saved = savedRes.rows[0];

    return {
      run_id: Number(saved.id),
      generated_at: new Date(saved.created_at).toISOString(),
      provider,
      summaryNarrative: narrative,
      ...payload,
    };
  }

  async createDraftPoFromRecommendation(
    dto: CreateDraftPoFromRecommendationDto,
    actor: string,
  ) {
    if (!dto.items || dto.items.length === 0) {
      throw new BadRequestException(
        'Purchase order must contain at least one item',
      );
    }

    return this.db.withTransaction(async (client) => {
      // Idempotency deduplication check
      if (dto.idempotency_key?.trim()) {
        const existingRes = await client.query(
          `SELECT
             po.id,
             po.po_number,
             po.supplier_id,
             s.name AS supplier_name,
             po.status,
             po.order_date,
             po.expected_date,
             po.total_cost::float AS total_cost,
             po.created_by,
             po.idempotency_key,
             po.notes,
             po.created_at
           FROM purchase_orders po
           JOIN suppliers s ON s.id = po.supplier_id
           WHERE po.idempotency_key = $1`,
          [dto.idempotency_key.trim()],
        );
        if (existingRes.rows.length > 0) {
          const existingPo = existingRes.rows[0];
          const itemsRes = await client.query(
            `SELECT
               poi.id,
               poi.wine_id,
               w.sku,
               w.wine_name,
               poi.quantity_ordered,
               poi.quantity_received,
               poi.unit_purchase_cost::float AS unit_purchase_cost
             FROM purchase_order_items poi
             JOIN wines w ON w.id = poi.wine_id
             WHERE poi.purchase_order_id = $1
             ORDER BY poi.id ASC`,
            [existingPo.id],
          );
          return {
            purchase_order: existingPo,
            items: itemsRes.rows,
            deduplicated: true,
          };
        }
      }

      const supRes = await client.query(
        `SELECT id, name, default_lead_time_days
         FROM suppliers
         WHERE id = $1`,
        [dto.supplier_id],
      );
      if (supRes.rows.length === 0) {
        throw new NotFoundException(`Supplier #${dto.supplier_id} not found`);
      }
      const supplier = supRes.rows[0];

      // Resolve and aggregate items by wine_id (UNIQUE(purchase_order_id, wine_id))
      const aggregated = new Map<
        number,
        {
          wine_id: number;
          sku: string;
          wine_name: string;
          quantity_ordered: number;
          unit_purchase_cost: number;
        }
      >();

      for (const item of dto.items) {
        let wineRow: any;
        if (item.wine_id) {
          const r = await client.query(
            `SELECT id, sku, wine_name, unit_cost::float AS unit_cost FROM wines WHERE id = $1`,
            [item.wine_id],
          );
          wineRow = r.rows[0];
          if (!wineRow) {
            throw new NotFoundException(`Wine #${item.wine_id} not found`);
          }
        } else if (item.sku) {
          const r = await client.query(
            `SELECT id, sku, wine_name, unit_cost::float AS unit_cost FROM wines WHERE sku = $1`,
            [item.sku.trim()],
          );
          wineRow = r.rows[0];
          if (!wineRow) {
            throw new NotFoundException(
              `Wine with SKU '${item.sku}' not found`,
            );
          }
        } else {
          throw new BadRequestException(
            'Each PO item must specify either wine_id or sku',
          );
        }

        const wineId = Number(wineRow.id);
        const unitCost =
          item.unit_purchase_cost !== undefined
            ? Number(item.unit_purchase_cost)
            : Number(wineRow.unit_cost);
        const existing = aggregated.get(wineId);
        if (existing) {
          existing.quantity_ordered += item.quantity_ordered;
          existing.unit_purchase_cost = unitCost;
        } else {
          aggregated.set(wineId, {
            wine_id: wineId,
            sku: wineRow.sku,
            wine_name: wineRow.wine_name,
            quantity_ordered: item.quantity_ordered,
            unit_purchase_cost: unitCost,
          });
        }
      }

      const lines = Array.from(aggregated.values());
      const totalCost = Number(
        lines
          .reduce(
            (sum, l) => sum + l.quantity_ordered * l.unit_purchase_cost,
            0,
          )
          .toFixed(2),
      );

      const now = new Date();
      const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
      const suffix = `${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 90)}`;
      const poNumber = `PO-DRAFT-${dateStamp}-${suffix}`;

      const expectedDate = new Date(
        now.getTime() + Number(supplier.default_lead_time_days) * 86400000,
      )
        .toISOString()
        .slice(0, 10);

      // ALWAYS force status = 'DRAFT' for AI/analytics recommendations
      const poRes = await client.query(
        `INSERT INTO purchase_orders (
           po_number,
           supplier_id,
           status,
           order_date,
           expected_date,
           total_cost,
           created_by,
           idempotency_key,
           notes
         )
         VALUES ($1, $2, 'DRAFT', CURRENT_DATE, $3, $4, $5, $6, $7)
         RETURNING
           id,
           po_number,
           supplier_id,
           status,
           order_date,
           expected_date,
           total_cost::float AS total_cost,
           created_by,
           idempotency_key,
           notes,
           created_at`,
        [
          poNumber,
          supplier.id,
          expectedDate,
          totalCost,
          actor,
          dto.idempotency_key?.trim() || null,
          dto.notes?.trim() || 'Draft PO generated from AI restocking recommendation',
        ],
      );

      const po = {
        ...poRes.rows[0],
        supplier_name: supplier.name,
      };

      const insertedItems: any[] = [];
      for (const line of lines) {
        const itemRes = await client.query(
          `INSERT INTO purchase_order_items (
             purchase_order_id,
             wine_id,
             quantity_ordered,
             unit_purchase_cost
           )
           VALUES ($1, $2, $3, $4)
           RETURNING
             id,
             wine_id,
             quantity_ordered,
             quantity_received,
             unit_purchase_cost::float AS unit_purchase_cost`,
          [po.id, line.wine_id, line.quantity_ordered, line.unit_purchase_cost],
        );
        insertedItems.push({
          ...itemRes.rows[0],
          sku: line.sku,
          wine_name: line.wine_name,
        });
      }

      return {
        purchase_order: po,
        items: insertedItems,
        deduplicated: false,
      };
    });
  }

  private async generateExecutiveNarrative(
    structuredSummary: Record<string, any>,
  ): Promise<{ provider: string; narrative: string }> {
    const prompt =
      'You are an executive wine inventory analyst. Based ONLY on the following structured JSON KPIs, write a concise 3-4 sentence executive briefing highlighting critical stockout risks, recommended reorder investment, slow-moving capital, and any sales spikes. Do not invent numbers.\n\n' +
      JSON.stringify(structuredSummary);

    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (geminiKey) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 280 },
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (resp.ok) {
          const data: any = await resp.json();
          const text =
            data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text) {
            return { provider: 'gemini', narrative: text };
          }
        }
      } catch {
        // Fall back to deterministic narrative on timeout or network error
      }
    }

    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    if (openaiKey) {
      try {
        const resp = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            temperature: 0.2,
            max_tokens: 280,
            messages: [
              {
                role: 'system',
                content:
                  'You are a concise executive wine inventory analyst. Use only the provided numeric summary.',
              },
              { role: 'user', content: prompt },
            ],
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (resp.ok) {
          const data: any = await resp.json();
          const text = data?.choices?.[0]?.message?.content?.trim();
          if (text) {
            return { provider: 'openai', narrative: text };
          }
        }
      } catch {
        // Fall back to deterministic narrative on timeout or network error
      }
    }

    return {
      provider: 'deterministic',
      narrative: this.buildDeterministicNarrative(structuredSummary),
    };
  }

  private buildDeterministicNarrative(summary: Record<string, any>): string {
    const { horizonDays, kpis, topCriticalSkus, topSlowMovers, topAnomalies } =
      summary;
    const parts: string[] = [];

    parts.push(
      `Across ${kpis.activeSkus} active SKUs over a ${horizonDays}-day planning horizon, ${kpis.criticalCount} SKU(s) are at CRITICAL stockout risk and ${kpis.highRiskCount} are at HIGH risk.`,
    );

    if (kpis.totalRecommendedReorderUnits > 0) {
      const topSkusText =
        topCriticalSkus.length > 0
          ? ` Priority replenishments include ${topCriticalSkus
              .slice(0, 3)
              .map(
                (s: any) =>
                  `${s.sku} (${s.currentStock} in stock, recommend +${s.recommendedReorderQty})`,
              )
              .join(', ')}.`
          : '';
      parts.push(
        `Recommended draft replenishment totals ${kpis.totalRecommendedReorderUnits} bottles at an estimated cost of $${Number(kpis.totalRecommendedReorderCost).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.${topSkusText}`,
      );
    } else {
      parts.push(
        'Inventory coverage is healthy across active SKUs with no immediate replenishment required.',
      );
    }

    if (kpis.censoredDemandCount > 0) {
      parts.push(
        `${kpis.censoredDemandCount} out-of-stock SKU(s) carry a censored-demand warning, meaning recent 90-day velocity likely understates true customer demand.`,
      );
    }

    if (kpis.slowMoverCount > 0) {
      const leadSlow = topSlowMovers[0];
      parts.push(
        `${kpis.slowMoverCount} slow-moving SKU(s) tie up $${Number(kpis.slowMoverTiedUpCapital).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} in working capital${leadSlow ? ` (led by ${leadSlow.sku} with ${leadSlow.currentStock} bottles and ${leadSlow.totalSold90d} sold in 90d)` : ''}.`,
      );
    }

    if (kpis.anomalyCount > 0 && topAnomalies.length > 0) {
      const topAnom = topAnomalies[0];
      parts.push(
        `${kpis.anomalyCount} daily demand spike anomaly(ies) detected (highest: ${topAnom.sku} sold ${topAnom.quantity} bottles on ${topAnom.date}, z=${topAnom.zScore}).`,
      );
    }

    return parts.join(' ');
  }
}
