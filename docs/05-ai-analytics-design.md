# 05 — AI Demand Intelligence & Human-in-the-Loop Governance

The AI Analytics engine ([src/analytics/analytics.service.ts](../src/analytics/analytics.service.ts)) combines deterministic quantitative forecasting, statistical anomaly detection, working-capital analysis, an optional prompt-injection-safe LLM narrative layer, and human-in-the-loop Draft PO governance.

---

## 1. Quantitative Forecasting & Risk Formulas

`AnalyticsService.runInsights` evaluates **90 days** of non-refunded sales (`sales_orders.payment_status <> 'REFUNDED'`) across all active SKUs (`wines.is_active = TRUE`).

### 1.1 90-Day Velocity & Category-Seasonalized Demand Forecast

$$\bar{d}_{90} = \frac{\sum_{t=1}^{90} q_t}{90}, \qquad \hat{D}_{H} = \left\lceil \bar{d}_{90} \times H \times M_{\text{category}} \right\rceil$$

- $H$: `horizonDays` (`1..365`, default `30`).
- $M_{\text{category}}$: Category seasonal multiplier, defaulting to:
  - `Red`: `1.15`
  - `White`: `1.00`
  - `Sparkling`: `1.35`
  - `Rose`: `0.90`

### 1.2 Days of Cover & Lead-Time Stockout Risk Tiers

$$\text{DoC} = \begin{cases} \operatorname{round}(\text{current\_stock} / \bar{d}_{90}), & \bar{d}_{90} > 0 \\ 999, & \bar{d}_{90} = 0 \end{cases}$$

Risk classification tiers compare `DoC` against each SKU's `lead_time_days` and `reorder_level`:

| Risk Tier | Trigger Condition | Replenishment Action |
| --- | --- | --- |
| `CRITICAL` | `current_stock === 0` OR `DoC <= lead_time_days` | Immediate Draft PO recommended |
| `HIGH` | `DoC <= 1.5 * lead_time_days` OR `current_stock <= reorder_level` | Priority Draft PO recommended |
| `MEDIUM` | `DoC <= horizonDays` | Monitor; no auto-PO generated |
| `LOW` | `DoC > horizonDays` | Healthy stock coverage |

For `CRITICAL` and `HIGH` SKUs, `recommendedReorderQty` targets the greater of `2 * reorder_level` or forecasted horizon demand plus lead-time buffer:

$$Q_{\text{order}} = \max\!\left(0,\ \max(2 \times \text{reorder\_level},\ \hat{D}_{H} + \lceil \bar{d}_{90} \times \text{lead\_time\_days} \rceil) - \text{current\_stock}\right)$$

Recommended orders are aggregated by `preferred_supplier_id` into `reorderRecommendations` ready for one-click Draft PO creation.

### 1.3 Censored-Demand Detection

When `current_stock === 0` AND `totalSold90d > 0`, `censoredDemandWarning = true` is flagged (e.g., `WINE-SPK-003` in the seeded dataset). This alerts buyers that zero-stock days suppressed observed historical sales, so 90-day velocity understates unconstrained demand.

### 1.4 Z-Score Sales Anomaly Detection

Evaluated across the full 90-day calendar window (explicitly accounting for zero-sale days `90 - dailyRows.length`):

$$\mu = \frac{\sum_{t=1}^{90} q_t}{90}, \qquad \sigma = \sqrt{\frac{1}{90}\sum_{t=1}^{90}(q_t - \mu)^2}, \qquad z_t = \frac{q_t - \mu}{\sigma}$$

Any day where $z_t \ge 2.2$ AND $q_t \ge 5$ is surfaced in `anomalies` (filtering out noise on ultra-low-volume SKUs while catching VIP events and holiday surges such as `WINE-RED-002` and `WINE-SPK-001`).

### 1.5 Slow-Mover Identification & Tied-Up Capital

Active SKUs with `current_stock >= 15` AND `totalSold90d <= 2` are flagged in `slowMovers`, ranked descending by:

$$\text{tiedUpCapital} = \text{round}(\text{current\_stock} \times \text{unit\_cost},\ 2)$$

Each entry includes a targeted merchandising recommendation (e.g., tasting promotion / wholesale clearance when `totalSold90d === 0`, or staff picks / VIP bundle when `1–2` bottles sold).

---

## 2. Optional LLM Narrative Adapter (Prompt-Injection-Safe)

`AnalyticsService.generateExecutiveNarrative` synthesizes a 3–4 sentence executive briefing (`summaryNarrative`) using a strict provider cascade:

1. **Google Gemini (`provider: 'gemini'`)**: If `GEMINI_API_KEY` is set, calls `gemini-2.0-flash` (`temperature: 0.2`, `maxOutputTokens: 280`, 4-second timeout).
2. **OpenAI (`provider: 'openai'`)**: Else if `OPENAI_API_KEY` is set, calls `gpt-4o-mini` (`temperature: 0.2`, `max_tokens: 280`, 4-second timeout).
3. **Deterministic Fallback (`provider: 'deterministic'`)**: Always succeeds if neither key is configured or if an external LLM call times out/fails, rendering `buildDeterministicNarrative` directly from computed KPIs.

**Prompt-Injection Mitigation:** Only `structuredSummary`—composed strictly of numeric KPIs, `horizonDays`, `seasonalMultipliers`, and top SKU codes/categories/metrics—is serialized to the LLM. User-authored free text (`wine_name`, PO `notes`, customer names, or supplier notes) is **never** sent in the LLM prompt.

Every run is persisted in `ai_insight_runs` (`seasonal_params`, `provider`, `summary_narrative`, `payload`) for historical auditability.

---

## 3. Human-in-the-Loop Draft PO Workflow

Both `POST /api/analytics/recommendations/create-po` and MCP tool `create_draft_purchase_order` route through `AnalyticsService.createDraftPoFromRecommendation`:

```mermaid
flowchart LR
    AI["AI Insights / MCP Copilot"] -->|"create_draft_purchase_order"| DRAFT["PO Created: status = 'DRAFT'<br/>created_by = 'AI_AGENT:mcp' | 'USER:...'"]
    DRAFT -->|"Human Review"| BUYER["Buyer / Admin Approves"]
    BUYER -->|"POST /api/purchasing/orders/:id/receive"| GRN["GRN Posted + WAC Updated + INFLOW"]
```

- **Hardcoded `DRAFT` Status:** The `INSERT INTO purchase_orders` statement hardcodes `'DRAFT'` (`PO-DRAFT-YYYYMMDD-XXXXXX`), ignoring any approval state from AI payloads.
- **Deduplication & Aggregation:** Supports `idempotency_key` deduplication and aggregates duplicate SKU lines to satisfy `UNIQUE (purchase_order_id, wine_id)`.
- **Separation of Duties:** AI agents cannot receive GRNs (`POST /api/purchasing/orders/:id/receive` permits only `ADMIN` and `BUYER`).
