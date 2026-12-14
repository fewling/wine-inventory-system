# Wine Inventory System (ERPNext + AI & MCP Sidecar)

A modern **Wine Cellar & Inventory Management System** designed for hospitality and F&B teams. It combines an enterprise-grade ERP (**ERPNext v15**) for daily operations with a lightweight **NestJS AI & MCP Sidecar** for demand forecasting, stockout alerts, and safe AI assistant access.

---

## How It Works (In Plain English)

```mermaid
flowchart LR
    STAFF["Staff & Managers<br/>ERPNext Desk UI · Web Dashboard"]
    AI_AGENT["AI Assistants (MCP)<br/>Claude · Copilot · Internal Bots"]

    subgraph SYSTEM["Two Clean Parts"]
        ERP["ERPNext v15 (Core ERP)<br/>1. Wine Catalog · 2. Purchasing (GRN) · 3. Sales (POS)"]
        SIDECAR["NestJS AI & MCP Sidecar<br/>4. AI Forecasts · Stockout Alerts · Safe AI Gateway"]
    end

    STAFF --> ERP
    STAFF --> SIDECAR
    AI_AGENT -->|Read Reports & Draft POs Only| SIDECAR
    SIDECAR <--> ERP
```

### Why Two Parts?
- **ERPNext handles daily operations** (inventory, purchasing, POS, accounting) so we don't reinvent standard ERP features. We trimmed away 20+ unrelated ERP screens so staff see one clean **Wine Cellar** workspace.
- **NestJS Sidecar handles AI & AI-Agent safety** — running demand forecasts and giving AI assistants (via **MCP**) safe, read-only access plus **Draft-only Purchase Orders** that still require human approval before buying anything. Because it's separate, ERP upgrades stay safe and the AI engine can plug into *any* ERP.

---

## The 4 Core Functions

| # | Module | What Staff Can Do | Built-In Report |
| :-: | :--- | :--- | :--- |
| **1** | **Items Master** | Add wines manually or upload in bulk via CSV (`SKU`, Vintage, Region, Category, Cost, Price, Reorder Level). | **Inventory Master Summary** (active SKUs, category split, stock value) |
| **2** | **Purchasing (Inflow)** | Create supplier Purchase Orders, receive partial or full deliveries (**GRN**), and auto-update average unit cost. | **Supplier Inflow & Cost Analysis** (monthly volume & top suppliers) |
| **3** | **Sales (Outflow / POS)** | Record wine sales with real-time stock deduction (prevents overselling), issue receipts, and handle refunds safely. | **Daily Sales & Stock Outflow** (top-selling wines & revenue by category) |
| **4** | **AI Insights & MCP** | Adjust seasonal demand (e.g., holiday sparkling surge), spot stockout risks, slow movers, and unusual sales spikes, and create **1-click Draft POs**. | **AI Intelligent Insights Report** + **MCP Gateway** for AI assistants |

---

## Quick Start

### Option A — Fast 1-Command Demo (~10 seconds)
Runs the **Web Dashboard, REST API, AI Engine, MCP Gateway, and PostgreSQL** pre-loaded with 90 days of realistic wine data:

```bash
docker compose up -d --build
```

- **Web Dashboard (All 4 Modules):** http://localhost:3000/
- **Interactive API Docs (Swagger):** http://localhost:3000/api/docs
- **Health Check:** http://localhost:3000/health
- **Demo Key & Role:** Pre-filled in the dashboard (`x-api-key: wine-demo-key-2026`, switch roles live between `ADMIN`, `BUYER`, `CASHIER`, `ANALYST`, `AI_AGENT`).

---

### Option B — Full ERPNext Desk UI + Embedded AI Panel (~3–5 min first boot)
Boots the complete **ERPNext v15** stack alongside the AI Sidecar, hides non-wine menus, seeds all wines/suppliers, and embeds **Module 4 (AI Insights)** directly inside ERPNext:

```bash
# 1. Start PostgreSQL, AI Sidecar, and ERPNext v15
docker compose --profile erpnext up -d

# 2. Auto-configure the clean "Wine Cellar" Desk UI & seed wine data
npm run erpnext:setup-ui
```

- **ERPNext Desk UI:** http://localhost:8085/app/wine-cellar (Login: `Administrator` / `admin`)
- **AI & MCP Sidecar:** http://localhost:3000/ *(or set `SIDECAR_PUBLIC_URL` if using a custom port)*

---

## Sample CSV Files (All 4 Modules)

Ready-to-test sample CSVs live in [`sample-data/`](./sample-data/):
- [`wines-import.csv`](./sample-data/wines-import.csv) — Batch wine catalog upload (Module 1)
- [`purchasing-po-import.csv`](./sample-data/purchasing-po-import.csv) — Sample Purchase Orders & partial/full GRNs (Module 2)
- [`sales-pos-import.csv`](./sample-data/sales-pos-import.csv) — Sample POS sales, pending & refunded orders (Module 3)
- [`ai-seasonal-params.csv`](./sample-data/ai-seasonal-params.csv) — Seasonal demand scenarios like Festive/CNY & Summer (Module 4)

---

## Run Automated Tests

```bash
npm install
npm run build
npm run test:e2e
```
Runs 22 end-to-end tests covering all 4 modules, all 4 reports, CSV security, oversell & refund protection, AI forecasting, MCP tools, and role-based access control.

---

## Deep-Dive Documentation (For Technical Reviewers)

- **[Technical Specification (`docs/TECHNICAL_SPEC.md`)](./docs/TECHNICAL_SPEC.md)** — Full architecture, database ERD, ERPNext DocType mapping, security/RBAC matrix, sample API I/O, and Cloud/CI-CD roadmap.
- **[AI Engineering Workflow (`docs/AI_WORKFLOW.md`)](./docs/AI_WORKFLOW.md)** — How this system was designed, self-critiqued, built, and verified using a multi-agent workflow.
- **[Contracts (`contracts/`)](./contracts/)** — Locked PostgreSQL/ERPNext schemas and NestJS/MCP API contracts.
