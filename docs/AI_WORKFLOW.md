# AI-Assisted Engineering & Multi-Agent Workflow

This document explains how AI agents and structured prompt engineering were applied to design, critique, build, and verify the **Wine Inventory System (ERPNext + NestJS AI & MCP Sidecar)** within a 1-hour technical assessment window.

---

## 1. Engineering Methodology: Contract-First Multi-Agent Swarm

Rather than prompting a single agent sequentially (which is slow and prone to context drift), the build was structured as a **4-phase, contract-first multi-agent workflow**:

```mermaid
flowchart LR
    P0["Phase 0: Contract Lock<br/>(Coordinator)<br/>DB Schema · REST/MCP Contracts · Docker"]
    P1["Phase 1: Parallel Build<br/>(4 Disjoint Workers)<br/>erp-config · sidecar-core · ai-mcp · ui-docs"]
    P2["Phase 2: Independent Verification<br/>(2 Read-Only Verifiers)<br/>qa-auditor (E2E) · browser (UI/Swagger)"]
    P3["Phase 3: Hardening & Delivery<br/>Clean-Room Smoke Test · Git Push"]

    P0 --> P1 --> P2 --> P3
```

### Why This Pattern Works
- **Zero-guesswork parallelism:** Locking `contracts/erpnext-contract.md` and `contracts/sidecar-contract.md` *before* fanning out prevented workers from drifting on column names, DTO shapes, RBAC headers, or MCP tool schemas.
- **Disjoint file ownership:** Each parallel worker operated in an isolated workspace owning separate directories (`erpnext/` + `sql/` vs. `src/items|purchasing|sales/` vs. `src/analytics|mcp/` vs. `public/` + `docs/`), eliminating merge conflicts.
- **Model tiering for efficiency:** Higher-reasoning models handled core transactional SQL, NestJS middleware, AI analytics, MCP governance, and QA auditing, while faster models handled bounded high-output tasks (single-file dashboard, documentation, and live browser checks).
- **Independent QA separation:** Verification was performed by dedicated read-only verifiers (`qa-auditor` and `browser`) against a clean-room `docker compose down -v && docker compose up -d` environment rather than trusting self-reported builder checks.

---

## 2. Adversarial Self-Review (Architecture Critique Before Coding)

Before writing implementation code, the initial architecture was subjected to an explicit adversarial review ("roast the architecture") to catch real-world F&B/ERP failure modes early:

| Risk Identified in Self-Review | Architectural Fix Baked In |
| :--- | :--- |
| **Inventory ledger drift** between mutable `wines.current_stock` and `stock_movements` | Immutable `stock_movements` ledger with a **PostgreSQL trigger** + `CHECK (current_stock >= 0)` so stock updates are atomic and cannot drift. |
| **Overwriting `unit_cost` on GRN** corrupting inventory valuation | Automatic **Weighted Average Cost (WAC)** recalculation on every Purchase Receipt / GRN. |
| **Binary PO receiving** breaking on partial supplier shipments | Per-line `received_qty` tracking supporting `DRAFT → APPROVED → PARTIALLY_RECEIVED → RECEIVED`. |
| **Phantom shrinkage on POS refunds** | Marking a sale `REFUNDED` atomically logs a `+RETURN` stock movement and restores inventory with an idempotency guard (cannot refund twice). |
| **Naive flat seasonality & stockout-censored demand** in AI forecasts | **Per-category seasonal multipliers** (`Red`, `White`, `Sparkling`, `Rose`) + explicit **stockout-censored demand flag** when recent stock hit zero. |
| **Duplicate POs from retrying AI agents** via MCP | Governed `create_draft_purchase_order` tool enforces `DRAFT`-only status, tags `created_by = 'AI_AGENT:mcp'`, and deduplicates via `idempotency_key`. |
| **Reviewer friction booting full ERPNext** in a timed evaluation | Pluggable `ErpNextClientService` supporting `ERP_MODE=local|erpnext` — 1-command PostgreSQL demo out-of-the-box plus ready-to-import ERPNext Custom Fields & REST seeders. |

---

## 3. Enterprise AI Governance & Production Readiness

The system demonstrates practical AI adoption aligned with enterprise IT standards:
- **Deterministic core + optional LLM layer:** Quantitative forecasting, z-score anomaly detection, and reorder calculations run deterministically in TypeScript/SQL so outputs are auditable, repeatable, and work zero-config. When `GEMINI_API_KEY` or `OPENAI_API_KEY` is provided, the LLM receives **structured numeric aggregates only** (mitigating prompt injection and PII exposure).
- **Human-in-the-loop automation via MCP:** External AI assistants (`POST /mcp`, JSON-RPC 2.0) have read-only access to catalog, reports, and forecasts, and are restricted to creating **`DRAFT` Purchase Orders** — human buyers retain final approval before any financial commitment or stock movement occurs.
- **Day-2 Build-vs.-Buy alignment:** In production, **ERPNext** (or an existing ERP/POS) owns core accounting, multi-outlet warehousing, and POS operations (Modules 1–3), while the **NestJS AI & MCP Sidecar** provides non-invasive AI intelligence and agent integration (Module 4) without forking the ERP core.
