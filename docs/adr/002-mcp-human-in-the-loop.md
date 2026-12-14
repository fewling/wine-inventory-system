# ADR-002: Human-in-the-Loop Governance for MCP & AI Purchasing

- **Status:** Accepted
- **Date:** 2026-12-14
- **Scope:** AI Agents & MCP Server (`McpModule`, `AnalyticsModule`, `ApiKeyRbacGuard`)

---

## Context

Exposing wine inventory data and replenishment intelligence to external AI copilots (Claude Desktop, GitHub Copilot) via the Model Context Protocol (MCP) accelerates purchasing workflows. However, granting an autonomous agent unrestricted ability to approve Purchase Orders, receive GRNs, or mutate stock balances introduces financial, compliance, and hallucination/retry risks (e.g., duplicate orders or unauthorized supplier spend).

---

## Decision

1. **Read-First MCP Surface + Draft-Only Write:** `POST /mcp` (`2024-11-05`) exposes 6 read/analytics tools (`search_wines`, `get_wine_profile`, `get_inventory_summary`, `get_supplier_inflow_report`, `get_daily_sales_report`, `run_ai_demand_forecast`) and 2 read-only JSON resources (`wine://reports/inventory-summary`, `wine://reports/ai-insights`), plus a single write tool: `create_draft_purchase_order`.
2. **Forced `DRAFT` State:** Both `create_draft_purchase_order` and `POST /api/analytics/recommendations/create-po` delegate to `AnalyticsService.createDraftPoFromRecommendation`, which hardcodes `status = 'DRAFT'` in SQL—AI callers cannot create `APPROVED` or `RECEIVED` orders through these paths.
3. **Attribution & RBAC Separation:** `McpController` hardcodes actor attribution `'AI_AGENT:mcp'` (`created_by = 'AI_AGENT:mcp'`), while `POST /api/purchasing/orders/:id/receive` restricts GRN receiving strictly to `ADMIN` and `BUYER` roles (excluding `AI_AGENT`).
4. **Idempotency Deduplication:** `create_draft_purchase_order` supports `idempotency_key` (enforced by a `UNIQUE` constraint on `purchase_orders.idempotency_key`) and aggregates duplicate SKU lines so agent retries never generate duplicate POs.

---

## Consequences

- **Positive:**
  - Zero risk of unapproved financial commitments or automated inventory inflation by an AI agent.
  - Clear audit boundary separating AI-drafted recommendations (`created_by = 'AI_AGENT:mcp'`) from human-approved procurement and warehouse receiving (`USER:<buyer>`).
  - Safe retry semantics for LLM tool-calling loops via `idempotency_key`.
- **Trade-offs:**
  - Replenishment still requires a human `BUYER` or `ADMIN` step to review and receive `DRAFT` POs, adding manual latency compared to fully autonomous auto-ordering (acceptable for high-value fine wine procurement).
