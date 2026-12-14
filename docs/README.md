# Documentation Index

Start with the root [README.md](../README.md) for the high-level overview and 1-command startup, then use this index to jump to the section you want to review.

---

## Directory Hierarchy

```text
docs/
├── README.md                              # This index & role-based reading paths
├── 01-architecture/
│   └── TECHNICAL_SPEC.md                  # System architecture, ERD, security/RBAC, Cloud & CI/CD roadmap
├── 02-contracts/
│   ├── erpnext-contract.md                # ERPNext DocTypes, Custom Fields, PostgreSQL schema & views
│   └── sidecar-contract.md                # NestJS REST DTOs, AI forecast formulas & MCP JSON-RPC 2.0 spec
├── 03-engineering/
│   └── AI_WORKFLOW.md                     # Contract-first multi-agent workflow, architecture critique & AI governance
└── 04-operations/
    └── TEST_AND_DEMO_GUIDE.md             # 5-minute reviewer walkthrough (ERPNext Desk, Dashboard, MCP, E2E tests)
```

---

## Reading Paths by Reviewer Role

### 1. Fast 5-Minute Review (Hiring Manager / HR / Lead)
1. [Root README](../README.md): Architecture, 4 core modules, 1-command startup.
2. [Test & Demo Guide](./04-operations/TEST_AND_DEMO_GUIDE.md): Live click-through for ERPNext Desk (`:8085`), Dashboard (`:3000`), and MCP.
3. [AI Engineering Workflow](./03-engineering/AI_WORKFLOW.md): Pre-code architecture critique and AI governance rules.

### 2. System Analyst / Solution Architect
1. [Technical Specification](./01-architecture/TECHNICAL_SPEC.md): Full system design, PostgreSQL ERD, ERPNext DocType mapping, RBAC matrix, and Day-2 Cloud/CI-CD plan.
2. [ERPNext & SQL Contract](./02-contracts/erpnext-contract.md): Data model, reporting views, stock ledger trigger, and CSV sanitization rules.
3. [AI Engineering Workflow](./03-engineering/AI_WORKFLOW.md): Build-vs.-buy rationale and failure-mode fixes.

### 3. Backend / API / AI Engineer
1. [Sidecar & MCP Contract](./02-contracts/sidecar-contract.md): REST endpoints, DTO validation, AI forecasting formulas, z-score anomaly detection, and `POST /mcp` JSON-RPC 2.0 tool schemas.
2. [Technical Specification](./01-architecture/TECHNICAL_SPEC.md): ACID transaction invariants (`SELECT ... FOR UPDATE`, WAC, idempotent refunds) and middleware pipeline.
3. [Test & Demo Guide](./04-operations/TEST_AND_DEMO_GUIDE.md): `curl` checks and `npm run test:e2e` (22 automated tests).

---

## Supporting Assets

- **SQL DDL, Views & 90-Day Seed:** [`sql/`](../sql/) (`001_schema.sql`, `002_views.sql`, `003_seed.sql`)
- **ERPNext Fixtures & UI Automation:** [`erpnext/`](../erpnext/) (`custom_fields.json`, `property_setters.json`, `desk_ui_config.json`, `configure-desk-ui.mjs`)
- **Sample CSVs (All 4 Modules):** [`sample-data/`](../sample-data/) (`wines-import.csv`, `purchasing-po-import.csv`, `sales-pos-import.csv`, `ai-seasonal-params.csv`)
