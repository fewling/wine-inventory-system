# AI-Assisted Engineering & Multi-Agent Workflow

How we used multi-agent orchestration and contract-first design to build and verify the **Wine Inventory System (ERPNext + NestJS AI & MCP Sidecar)** inside a 1-hour technical assessment.

---

## 1. Contract-First Multi-Agent Swarm

Prompting one agent in sequence is slow and drifts on shared interfaces. We split the build into 4 phases:

```mermaid
flowchart LR
    P0["Phase 0: Contract Lock<br/>(Coordinator)<br/>DB Schema · REST/MCP Contracts · Docker"]
    P1["Phase 1: Parallel Build<br/>(4 Disjoint Workers)<br/>erp-config · sidecar-core · ai-mcp · ui-docs"]
    P2["Phase 2: Independent Verification<br/>(2 Read-Only Verifiers)<br/>qa-auditor (E2E) · browser (UI/Swagger)"]
    P3["Phase 3: Hardening & Delivery<br/>Clean-Room Smoke Test · Git Push"]

    P0 --> P1 --> P2 --> P3
```

- **Locked contracts first:** The coordinator wrote `docs/02-contracts/erpnext-contract.md` and `docs/02-contracts/sidecar-contract.md` before spawning workers. Nobody guessed column names, DTO shapes, RBAC headers, or MCP tool schemas.
- **Disjoint file ownership:** Each worker edited separate directories (`erpnext/` + `sql/`, `src/items|purchasing|sales/`, `src/analytics|mcp/`, `public/` + `docs/`). Zero merge conflicts.
- **Model tiering:** Stronger reasoning models wrote transactional SQL, NestJS middleware, AI analytics, MCP governance, and E2E tests. Faster models built the single-file dashboard, docs, and browser checks.
- **Independent QA:** Dedicated read-only verifiers (`qa-auditor` and `browser`) tested a clean-room `docker compose down -v && docker compose up -d` run instead of relying on builder self-checks.

---

## 2. Pre-Code Architecture Critique

Before writing code, we ran an adversarial review ("roast the architecture") to catch real F&B and ERP failure modes:

| Risk | Fix |
| :--- | :--- |
| **Inventory ledger drift** between `wines.current_stock` and `stock_movements` | Immutable `stock_movements` ledger with a **PostgreSQL trigger** and `CHECK (stock_qty >= 0)` so stock updates stay atomic. |
| **Overwriting `unit_cost` on GRN** corrupting inventory valuation | **Weighted Average Cost (WAC)** recalculation on every Purchase Receipt / GRN. |
| **Binary PO receiving** breaking on partial supplier shipments | Per-line `received_qty` tracking across `DRAFT -> SUBMITTED -> PARTIALLY_RECEIVED -> RECEIVED`. |
| **Phantom shrinkage on POS refunds** | Setting a sale to `REFUNDED` logs a `+RETURN` movement and restores stock with an idempotency guard (blocks double refunds). |
| **Flat seasonality and stockout-censored demand** in AI forecasts | Per-category seasonal multipliers (`Red`, `White`, `Sparkling`, `Rose`) plus a **stockout-censored demand flag** when recent stock hit zero. |
| **Duplicate POs from retrying AI agents** via MCP | `create_draft_purchase_order` forces `DRAFT` status, tags `created_by = 'AI_AGENT:mcp'`, and deduplicates via `idempotency_key`. |
| **Slow ERPNext cold start** during evaluation | Pluggable `ErpNextClientService` (`ERP_MODE=local|erpnext`) plus automated `erpnext-ui-setup` in Docker Compose. |

---

## 3. Enterprise AI Governance

- **Deterministic core, optional LLM:** Forecasting, z-score anomaly detection, and reorder math run in TypeScript and SQL with repeatable outputs and zero external keys. When you set `GEMINI_API_KEY` or `OPENAI_API_KEY`, the LLM receives structured numeric aggregates (no raw user text, no PII).
- **Human-in-the-loop MCP:** External AI assistants (`POST /mcp`, JSON-RPC 2.0) read catalog, reports, and forecasts. Their sole write tool creates **`DRAFT` Purchase Orders**. Human buyers approve every order before money moves or stock changes.
- **Day-2 ERP fit:** ERPNext owns accounting, multi-outlet warehousing, and POS (Modules 1-3). The NestJS sidecar owns AI intelligence and agent access (Module 4) without forking ERPNext core.
