import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { ItemsService } from '../items/items.service';
import { PurchasingService } from '../purchasing/purchasing.service';
import { SalesService } from '../sales/sales.service';
import {
  AiInsightsReportDto,
  ReorderRecommendationDto,
  RestockingAlertDto,
  SalesAnomalyDto,
  SkuForecastDto,
  SlowMovingWineDto,
  StockoutRiskLevel,
  WineCategory,
} from './dto/analytics.dto';

interface WineRow {
  sku: string;
  wine_name: string;
  category: WineCategory;
  unit_cost: string | number;
  stock_qty: number;
  reorder_level: number;
  lead_time_days: number;
}

interface PriorLedgerRow {
  sku: string;
  qty_after: number;
}

interface FirstLedgerRow {
  sku: string;
  first_day: string;
}

interface NetDeltaRow {
  sku: string;
  net_delta: number;
}

interface DailyLedgerRow {
  sku: string;
  day: string;
  day_delta: number;
  last_qty_after: number;
}

interface DailySaleRow {
  sku: string;
  sale_date: string;
  units_sold: number;
}

interface PreferredSupplierRow {
  sku: string;
  supplier_id: number;
  supplier_name: string;
}

export interface GenerateInsightsParams {
  horizonDays?: number;
  lookbackDays?: number;
  seasonalMultipliers?: Partial<Record<WineCategory, number>>;
  useLlm?: boolean;
}

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly itemsService: ItemsService,
    private readonly purchasingService: PurchasingService,
    private readonly salesService: SalesService,
  ) {}

  async generateInsights(
    params?: GenerateInsightsParams,
  ): Promise<AiInsightsReportDto> {
    const horizonDays = this.clampInt(params?.horizonDays ?? 30, 1, 90);
    const lookbackDays = this.clampInt(params?.lookbackDays ?? 90, 7, 365);
    const seasonalMultipliers: Record<WineCategory, number> = {
      Red: this.clampMultiplier(params?.seasonalMultipliers?.Red ?? 1.0),
      White: this.clampMultiplier(params?.seasonalMultipliers?.White ?? 1.0),
      Sparkling: this.clampMultiplier(
        params?.seasonalMultipliers?.Sparkling ?? 1.0,
      ),
      Rose: this.clampMultiplier(params?.seasonalMultipliers?.Rose ?? 1.0),
    };
    const useLlm = params?.useLlm ?? true;

    const [
      windowDaysResult,
      winesResult,
      priorLedgerResult,
      firstLedgerResult,
      netDeltaResult,
      dailyLedgerResult,
      dailySalesResult,
      preferredSuppliersResult,
      suppliersResponse,
    ] = await Promise.all([
      this.databaseService.query<{ day: string }>(
        `SELECT to_char(d::date, 'YYYY-MM-DD') AS day
         FROM generate_series(
           (CURRENT_DATE - $1::int)::date,
           (CURRENT_DATE - 1)::date,
           interval '1 day'
         ) AS d
         ORDER BY d ASC`,
        [lookbackDays],
      ),
      this.databaseService.query<WineRow>(
        `SELECT
           sku,
           wine_name,
           category,
           unit_cost,
           stock_qty::int AS stock_qty,
           reorder_level::int AS reorder_level,
           lead_time_days::int AS lead_time_days
         FROM wines
         WHERE is_active = TRUE
         ORDER BY sku ASC`,
      ),
      this.databaseService.query<PriorLedgerRow>(
        `SELECT DISTINCT ON (sku)
           sku,
           qty_after::int AS qty_after
         FROM stock_ledger_entries
         WHERE (posting_at AT TIME ZONE 'UTC')::date < (CURRENT_DATE - $1::int)
         ORDER BY sku, posting_at DESC, id DESC`,
        [lookbackDays],
      ),
      this.databaseService.query<FirstLedgerRow>(
        `SELECT
           sku,
           to_char(MIN((posting_at AT TIME ZONE 'UTC')::date), 'YYYY-MM-DD') AS first_day
         FROM stock_ledger_entries
         GROUP BY sku`,
      ),
      this.databaseService.query<NetDeltaRow>(
        `SELECT
           sku,
           COALESCE(SUM(qty_delta), 0)::int AS net_delta
         FROM stock_ledger_entries
         WHERE (posting_at AT TIME ZONE 'UTC')::date >= (CURRENT_DATE - $1::int)
         GROUP BY sku`,
        [lookbackDays],
      ),
      this.databaseService.query<DailyLedgerRow>(
        `SELECT
           sku,
           to_char((posting_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
           SUM(qty_delta)::int AS day_delta,
           (ARRAY_AGG(qty_after ORDER BY posting_at DESC, id DESC))[1]::int AS last_qty_after
         FROM stock_ledger_entries
         WHERE (posting_at AT TIME ZONE 'UTC')::date >= (CURRENT_DATE - $1::int)
           AND (posting_at AT TIME ZONE 'UTC')::date <= (CURRENT_DATE - 1)
         GROUP BY sku, (posting_at AT TIME ZONE 'UTC')::date`,
        [lookbackDays],
      ),
      this.databaseService.query<DailySaleRow>(
        `SELECT
           sii.sku,
           to_char((si.sold_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS sale_date,
           COALESCE(SUM(sii.qty), 0)::int AS units_sold
         FROM sales_invoice_items sii
         JOIN sales_invoices si ON si.id = sii.sales_invoice_id
         WHERE si.payment_status <> 'REFUNDED'
           AND (si.sold_at AT TIME ZONE 'UTC')::date >= (CURRENT_DATE - $1::int)
           AND (si.sold_at AT TIME ZONE 'UTC')::date <= (CURRENT_DATE - 1)
         GROUP BY sii.sku, (si.sold_at AT TIME ZONE 'UTC')::date`,
        [lookbackDays],
      ),
      this.databaseService.query<PreferredSupplierRow>(
        `SELECT DISTINCT ON (sku)
           sku,
           supplier_id::int AS supplier_id,
           supplier_name
         FROM (
           SELECT
             pri.sku,
             pr.supplier_id,
             s.supplier_name,
             pr.received_date AS ref_date,
             1 AS source_rank,
             pr.id AS doc_id
           FROM purchase_receipt_items pri
           JOIN purchase_receipts pr ON pr.id = pri.purchase_receipt_id
           JOIN suppliers s ON s.id = pr.supplier_id
           UNION ALL
           SELECT
             poi.sku,
             po.supplier_id,
             s.supplier_name,
             po.order_date AS ref_date,
             0 AS source_rank,
             po.id AS doc_id
           FROM purchase_order_items poi
           JOIN purchase_orders po ON po.id = poi.purchase_order_id
           JOIN suppliers s ON s.id = po.supplier_id
           WHERE po.status <> 'CANCELLED'
         ) t
         ORDER BY sku, ref_date DESC, source_rank DESC, doc_id DESC`,
      ),
      this.purchasingService.listSuppliers(),
    ]);

    const windowDays = windowDaysResult.rows.map((r) => r.day);
    const wines = winesResult.rows;

    const priorLedgerMap = new Map<string, number>();
    for (const row of priorLedgerResult.rows) {
      priorLedgerMap.set(row.sku, Number(row.qty_after));
    }

    const firstLedgerDayMap = new Map<string, string>();
    for (const row of firstLedgerResult.rows) {
      firstLedgerDayMap.set(row.sku, row.first_day);
    }

    const netDeltaMap = new Map<string, number>();
    for (const row of netDeltaResult.rows) {
      netDeltaMap.set(row.sku, Number(row.net_delta));
    }

    const dailyLedgerMap = new Map<
      string,
      { dayDelta: number; lastQtyAfter: number }
    >();
    for (const row of dailyLedgerResult.rows) {
      dailyLedgerMap.set(`${row.sku}|${row.day}`, {
        dayDelta: Number(row.day_delta),
        lastQtyAfter: Number(row.last_qty_after),
      });
    }

    const dailySalesMap = new Map<string, number>();
    for (const row of dailySalesResult.rows) {
      dailySalesMap.set(`${row.sku}|${row.sale_date}`, Number(row.units_sold));
    }

    const preferredSupplierMap = new Map<
      string,
      { supplierId: number; supplierName: string }
    >();
    for (const row of preferredSuppliersResult.rows) {
      preferredSupplierMap.set(row.sku, {
        supplierId: Number(row.supplier_id),
        supplierName: row.supplier_name,
      });
    }

    const sortedSuppliers = [...(suppliersResponse.suppliers ?? [])].sort(
      (a, b) => a.id - b.id,
    );
    const fallbackSupplier =
      sortedSuppliers.length > 0
        ? {
            supplierId: sortedSuppliers[0].id,
            supplierName: sortedSuppliers[0].supplierName,
          }
        : { supplierId: 1, supplierName: 'Default Supplier' };

    const forecasts: SkuForecastDto[] = [];
    const restockingAlerts: RestockingAlertDto[] = [];
    const slowMovingWines: SlowMovingWineDto[] = [];
    const anomalies: SalesAnomalyDto[] = [];
    const reorderRecommendations: ReorderRecommendationDto[] = [];

    for (const wine of wines) {
      const currentStock = Number(wine.stock_qty);
      const reorderLevel = Number(wine.reorder_level);
      const leadTimeDays = Number(wine.lead_time_days);
      const unitCost = Number(wine.unit_cost);
      const category = wine.category;

      // 1. Reconstruct daily closing stock over [CURRENT_DATE - lookbackDays .. CURRENT_DATE - 1]
      const hasPrior = priorLedgerMap.has(wine.sku);
      const firstLedgerDay = firstLedgerDayMap.get(wine.sku);
      let runningStock = hasPrior
        ? priorLedgerMap.get(wine.sku)!
        : currentStock - (netDeltaMap.get(wine.sku) ?? 0);

      let stockoutDaysDetected = 0;
      const dailySalesSeries: number[] = [];
      let totalUnitsSold = 0;

      for (const day of windowDays) {
        const ledgerEntry = dailyLedgerMap.get(`${wine.sku}|${day}`);
        if (ledgerEntry) {
          runningStock = ledgerEntry.lastQtyAfter;
        }

        // Only count a day as a stockout if the SKU already had ledger history on or before this day,
        // or if it has zero ledger history at all and current stock is <= 0.
        const isWithinActiveHistory =
          hasPrior ||
          (firstLedgerDay !== undefined ? day >= firstLedgerDay : true);

        if (isWithinActiveHistory && runningStock <= 0) {
          stockoutDaysDetected += 1;
        }

        const soldOnDay = dailySalesMap.get(`${wine.sku}|${day}`) ?? 0;
        dailySalesSeries.push(soldOnDay);
        totalUnitsSold += soldOnDay;
      }

      const stockoutCensored = stockoutDaysDetected > 0;
      const effectiveDays = Math.max(1, lookbackDays - stockoutDaysDetected);
      const rawAvgDailyDemandUnrounded = totalUnitsSold / lookbackDays;
      const adjustedAvgDailyDemandUnrounded = totalUnitsSold / effectiveDays;

      const seasonalMultiplier = seasonalMultipliers[category] ?? 1.0;
      const forecastDailyDemandUnrounded =
        adjustedAvgDailyDemandUnrounded * seasonalMultiplier;
      const forecast30dDemand = Math.ceil(
        forecastDailyDemandUnrounded * horizonDays,
      );

      const daysOfSupply =
        forecastDailyDemandUnrounded <= 0
          ? currentStock > 0
            ? 9999
            : 0
          : Number((currentStock / forecastDailyDemandUnrounded).toFixed(1));

      const stockoutRisk = this.classifyRisk(
        currentStock,
        daysOfSupply,
        leadTimeDays,
        reorderLevel,
      );
      const isSlowMoving = daysOfSupply > 180 && currentStock > 0;

      forecasts.push({
        sku: wine.sku,
        wineName: wine.wine_name,
        category,
        currentStock,
        reorderLevel,
        leadTimeDays,
        totalUnitsSold90d: totalUnitsSold,
        stockoutDaysDetected,
        stockoutCensored,
        rawAvgDailyDemand: this.round4(rawAvgDailyDemandUnrounded),
        adjustedAvgDailyDemand: this.round4(adjustedAvgDailyDemandUnrounded),
        seasonalMultiplier,
        forecastDailyDemand: this.round4(forecastDailyDemandUnrounded),
        forecast30dDemand,
        daysOfSupply,
        stockoutRisk,
        isSlowMoving,
      });

      if (stockoutRisk === 'CRITICAL' || stockoutRisk === 'HIGH') {
        restockingAlerts.push({
          sku: wine.sku,
          wineName: wine.wine_name,
          category,
          currentStock,
          daysOfSupply,
          leadTimeDays,
          stockoutRisk,
          stockoutCensored,
        });
      }

      if (isSlowMoving) {
        slowMovingWines.push({
          sku: wine.sku,
          wineName: wine.wine_name,
          category,
          stockQty: currentStock,
          totalUnitsSold90d: totalUnitsSold,
          daysOfSupply,
          tiedUpCapital: Number((currentStock * unitCost).toFixed(2)),
        });
      }

      // 2. Z-score anomaly detection over zero-filled daily sales window
      if (dailySalesSeries.length > 0) {
        const baselineMean = totalUnitsSold / dailySalesSeries.length;
        let sumSquaredDiff = 0;
        for (const units of dailySalesSeries) {
          const diff = units - baselineMean;
          sumSquaredDiff += diff * diff;
        }
        const stdDev = Math.sqrt(sumSquaredDiff / dailySalesSeries.length);

        if (stdDev > 0) {
          for (let i = 0; i < dailySalesSeries.length; i += 1) {
            const unitsSold = dailySalesSeries[i];
            const zScore = (unitsSold - baselineMean) / stdDev;
            if (zScore >= 2.5) {
              anomalies.push({
                sku: wine.sku,
                wineName: wine.wine_name,
                category,
                date: windowDays[i],
                unitsSold,
                baselineMean: Number(baselineMean.toFixed(2)),
                stdDev: Number(stdDev.toFixed(2)),
                zScore: Number(zScore.toFixed(2)),
                severity: zScore >= 4.0 ? 'HIGH' : 'MEDIUM',
              });
            }
          }
        }
      }

      // 3. Reorder recommendations
      if (
        stockoutRisk === 'CRITICAL' ||
        stockoutRisk === 'HIGH' ||
        currentStock <= reorderLevel
      ) {
        const recommendedQty = Math.max(
          1,
          Math.ceil(
            forecastDailyDemandUnrounded * (horizonDays + leadTimeDays) -
              currentStock,
          ),
        );
        const preferred =
          preferredSupplierMap.get(wine.sku) ?? fallbackSupplier;
        const urgency: 'CRITICAL' | 'HIGH' =
          stockoutRisk === 'CRITICAL' ? 'CRITICAL' : 'HIGH';
        const reasonParts: string[] = [];
        if (currentStock <= 0) {
          reasonParts.push('Out of stock (0 units)');
        } else if (daysOfSupply <= leadTimeDays) {
          reasonParts.push(
            `Days of supply (${daysOfSupply}d) <= lead time (${leadTimeDays}d)`,
          );
        } else if (currentStock <= reorderLevel) {
          reasonParts.push(
            `Stock (${currentStock}) <= reorder level (${reorderLevel})`,
          );
        } else {
          reasonParts.push(
            `Days of supply (${daysOfSupply}d) <= 1.5x lead time (${leadTimeDays}d)`,
          );
        }
        if (stockoutCensored) {
          reasonParts.push('stockout-censored demand detected');
        }

        reorderRecommendations.push({
          sku: wine.sku,
          wineName: wine.wine_name,
          category,
          recommendedQty,
          preferredSupplierId: preferred.supplierId,
          preferredSupplierName: preferred.supplierName,
          estimatedUnitCost: unitCost,
          estimatedTotalCost: Number((recommendedQty * unitCost).toFixed(2)),
          urgency,
          reason: reasonParts.join('; '),
        });
      }
    }

    restockingAlerts.sort((a, b) => a.daysOfSupply - b.daysOfSupply);
    slowMovingWines.sort((a, b) => b.tiedUpCapital - a.tiedUpCapital);
    anomalies.sort((a, b) => b.zScore - a.zScore);
    reorderRecommendations.sort((a, b) => {
      if (a.urgency !== b.urgency) {
        return a.urgency === 'CRITICAL' ? -1 : 1;
      }
      return b.estimatedTotalCost - a.estimatedTotalCost;
    });

    const summary = {
      totalSkus: forecasts.length,
      criticalOrHighRiskCount: restockingAlerts.length,
      stockoutCensoredCount: forecasts.filter((f) => f.stockoutCensored).length,
      slowMovingCount: slowMovingWines.length,
      anomalyCount: anomalies.length,
      recommendedPoCount: reorderRecommendations.length,
    };

    const deterministicNarrative = this.buildDeterministicNarrative(
      summary,
      horizonDays,
      lookbackDays,
      restockingAlerts,
      anomalies,
    );

    let executiveNarrative = deterministicNarrative;
    let llmProvider: 'gemini' | 'openai' | 'deterministic' = 'deterministic';

    if (useLlm) {
      const llmResult = await this.tryGenerateLlmNarrative({
        horizonDays,
        lookbackDays,
        seasonalMultipliers,
        summary,
        topAlerts: restockingAlerts.slice(0, 5).map((a) => ({
          category: a.category,
          sku: a.sku,
          currentStock: a.currentStock,
          daysOfSupply: a.daysOfSupply,
          stockoutRisk: a.stockoutRisk,
          stockoutCensored: a.stockoutCensored,
        })),
        topAnomalies: anomalies.slice(0, 5).map((a) => ({
          sku: a.sku,
          category: a.category,
          unitsSold: a.unitsSold,
          zScore: a.zScore,
          severity: a.severity,
        })),
      });
      if (llmResult) {
        executiveNarrative = llmResult.narrative;
        llmProvider = llmResult.provider;
      }
    }

    const generatedAt = new Date().toISOString();

    await this.persistSnapshot(
      seasonalMultipliers,
      summary,
      executiveNarrative,
      llmProvider,
    );

    return {
      generatedAt,
      horizonDays,
      lookbackDays,
      seasonalMultipliers,
      llmProvider,
      executiveNarrative,
      summary,
      forecasts,
      restockingAlerts,
      slowMovingWines,
      anomalies,
      reorderRecommendations,
    };
  }

  private classifyRisk(
    currentStock: number,
    daysOfSupply: number,
    leadTimeDays: number,
    reorderLevel: number,
  ): StockoutRiskLevel {
    if (currentStock <= 0 || daysOfSupply <= leadTimeDays) {
      return 'CRITICAL';
    }
    if (daysOfSupply <= leadTimeDays * 1.5 || currentStock <= reorderLevel) {
      return 'HIGH';
    }
    if (daysOfSupply <= leadTimeDays * 2.5) {
      return 'MEDIUM';
    }
    return 'LOW';
  }

  private buildDeterministicNarrative(
    summary: AiInsightsReportDto['summary'],
    horizonDays: number,
    lookbackDays: number,
    alerts: RestockingAlertDto[],
    anomalies: SalesAnomalyDto[],
  ): string {
    const topAlertSkus = alerts
      .slice(0, 3)
      .map((a) => `${a.sku} (${a.daysOfSupply}d supply, ${a.stockoutRisk})`)
      .join(', ');
    const topAnomaly =
      anomalies.length > 0
        ? ` Top demand spike: ${anomalies[0].sku} (${anomalies[0].unitsSold} units on ${anomalies[0].date}, z=${anomalies[0].zScore}).`
        : '';

    return (
      `Deterministic analysis across ${summary.totalSkus} active SKUs (${lookbackDays}d lookback, ${horizonDays}d horizon): ` +
      `${summary.criticalOrHighRiskCount} critical/high restock alert(s)` +
      (topAlertSkus ? ` [${topAlertSkus}]` : '') +
      `, ${summary.stockoutCensoredCount} stockout-censored SKU(s), ` +
      `${summary.slowMovingCount} slow-moving SKU(s), ` +
      `${summary.anomalyCount} demand anomaly(ies), and ` +
      `${summary.recommendedPoCount} reorder recommendation(s).` +
      topAnomaly
    );
  }

  private async tryGenerateLlmNarrative(aggregates: {
    horizonDays: number;
    lookbackDays: number;
    seasonalMultipliers: Record<WineCategory, number>;
    summary: AiInsightsReportDto['summary'];
    topAlerts: Array<{
      category: WineCategory;
      sku: string;
      currentStock: number;
      daysOfSupply: number;
      stockoutRisk: string;
      stockoutCensored: boolean;
    }>;
    topAnomalies: Array<{
      sku: string;
      category: WineCategory;
      unitsSold: number;
      zScore: number;
      severity: string;
    }>;
  }): Promise<{
    provider: 'gemini' | 'openai';
    narrative: string;
  } | null> {
    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    const openaiKey = process.env.OPENAI_API_KEY?.trim();

    if (!geminiKey && !openaiKey) {
      return null;
    }

    const promptText =
      'Write a concise 2-sentence executive wine inventory summary based strictly on these numeric aggregates: ' +
      JSON.stringify(aggregates);

    if (geminiKey) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: promptText }] }],
              generationConfig: { temperature: 0.2, maxOutputTokens: 200 },
            }),
            signal: controller.signal,
          },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
          };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text) {
            return { provider: 'gemini', narrative: text };
          }
        }
      } catch {
        // Silent deterministic fallback
      } finally {
        clearTimeout(timeout);
      }
    }

    if (openaiKey) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [
              {
                role: 'system',
                content:
                  'You are an inventory analyst. Summarize the provided numeric aggregates concisely in 2 sentences.',
              },
              { role: 'user', content: promptText },
            ],
            temperature: 0.2,
            max_tokens: 200,
          }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = data.choices?.[0]?.message?.content?.trim();
          if (text) {
            return { provider: 'openai', narrative: text };
          }
        }
      } catch {
        // Silent deterministic fallback
      } finally {
        clearTimeout(timeout);
      }
    }

    return null;
  }

  private async persistSnapshot(
    multipliers: Record<WineCategory, number>,
    summary: AiInsightsReportDto['summary'],
    narrative: string,
    llmProvider: string,
  ): Promise<void> {
    try {
      await this.databaseService.query(
        `INSERT INTO ai_insights_snapshots (
           multipliers_json,
           summary_json,
           narrative,
           llm_provider
         ) VALUES ($1::jsonb, $2::jsonb, $3, $4)`,
        [
          JSON.stringify(multipliers),
          JSON.stringify(summary),
          narrative,
          llmProvider,
        ],
      );
    } catch (err) {
      this.logger.warn(
        `Failed to persist ai_insights_snapshots record: ${
          err instanceof Error ? err.message : 'unknown error'
        }`,
      );
    }
  }

  private clampInt(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, Math.trunc(value)));
  }

  private clampMultiplier(value: number): number {
    if (!Number.isFinite(value)) return 1.0;
    return Number(Math.min(5.0, Math.max(0.1, value)).toFixed(4));
  }

  private round4(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Number(value.toFixed(4));
  }
}
