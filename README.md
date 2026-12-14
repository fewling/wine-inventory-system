# Wine Inventory System — ERPNext + NestJS AI & MCP Sidecar

A production-structured **Wine Inventory & Cellar Operations System** pairing an **ERPNext v15** domain architecture with a **NestJS 10 + PostgreSQL 16** AI Forecasting & **Model Context Protocol (MCP)** sidecar.

- **Zero-Friction 1-Command Demo (`ERP_MODE=local`)**: Boots PostgreSQL 16 (pre-seeded with 90 days of deterministic sales, purchasing, stockout-censored SKUs, slow movers, and a sales spike anomaly) + NestJS API + Interactive Web Dashboard in seconds.
- **Ready-to-Connect ERPNext v15 Integration (`ERP_MODE=erpnext`)**: Ships `erpnext/custom_fields.json`, `erpnext/seed-erpnext.mjs`, URL-encoded Frappe REST client (`ErpNextClientService`), and an optional `erpnext` Docker Compose profile.

---

## Quickstart (1 Command)

```bash
docker compose up -d --build
```

Verify the services are healthy:

```bash
curl -sf http://localhost:3000/health
```

Expected response:
```json
{
  "status": "ok",
  "mode": "local",
  "database": "connected",
  "timestamp": "2026-12-14T03:15:00.000Z"
}
```

### Live Endpoints
| Surface | URL | Auth |
|---|---|---|
| **Web Control Dashboard** | http://localhost:3000/ | Public shell (pre-wired demo key & role switcher) |
| **Swagger / OpenAPI UI** | http://localhost:3000/api/docs | Public |
| **Health Probe** | http://localhost:3000/health | Public |
| **REST API (`/api/v1/*`)** | http://localhost:3000/api/v1/items | `x-api-key` + `x-user-role` |
| **MCP JSON-RPC 2.0** | http://localhost:3000/mcp | `x-api-key` + `x-user-role` |

---

## Demo API Key & Role Switcher

All `/api/v1/*` and `POST /mcp` endpoints enforce always-on authentication and RBAC:

- **`x-api-key`**: `wine-demo-key-2026` (configurable via `API_KEY` in `.env`)
- **`x-user-role`**: One of `ADMIN`, `BUYER`, `CASHIER`, `ANALYST`, `AI_AGENT`

In the **Web Dashboard (`http://localhost:3000/`)**, use the top-bar **`x-user-role`** selector to test RBAC live:
- **`ADMIN`**: Full access across Inventory, Purchasing, Sales POS, AI Insights, and MCP.
- **`BUYER`**: Inventory writes, CSV import, Purchasing (POs/GRNs), AI Insights, and MCP (`403` on Sales POS).
- **`CASHIER`**: Inventory read and Sales POS checkout/refunds (`403` inline notice banner on Purchasing and AI/MCP tabs).
- **`ANALYST`**: Read-only across Inventory, Purchasing, Sales, AI Insights, and read-only MCP tools (`403` on writes; JSON-RPC `-32003` on MCP `create_draft_purchase_order`).
- **`AI_AGENT`**: Read access + `DRAFT`-only PO creation (`POST /api/v1/analytics/draft-po` and MCP `create_draft_purchase_order`).

---

## REST & MCP `curl` Examples

### 1. Inventory Master Summary (Module 1)
```bash
curl -s http://localhost:3000/api/v1/reports/inventory-summary \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: ADMIN" | jq .
```

### 2. Batch CSV Import (`sample-data/wines-import.csv`)
```bash
curl -s -X POST http://localhost:3000/api/v1/items/import-csv \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: BUYER" \
  -F "file=@sample-data/wines-import.csv" | jq .
```

### 3. Create PO & Receive Partial GRN with Atomic WAC Update (Module 2)
```bash
# Create PO
curl -s -X POST http://localhost:3000/api/v1/purchasing/orders \
  -H "Content-Type: application/json" \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: BUYER" \
  -d '{
    "supplierId": 1,
    "status": "SUBMITTED",
    "items": [{ "sku": "WINE-RED-001", "orderedQty": 20, "unitCost": 70.00 }]
  }' | jq .

# Receive partial GRN (replace purchaseOrderId with created PO id)
curl -s -X POST http://localhost:3000/api/v1/purchasing/receipts \
  -H "Content-Type: application/json" \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: BUYER" \
  -d '{
    "purchaseOrderId": 7,
    "items": [{ "sku": "WINE-RED-001", "receivedQty": 10, "unitCost": 70.00 }]
  }' | jq .
```

### 4. POS Sale & Idempotent Refund (Module 3)
```bash
curl -s -X POST http://localhost:3000/api/v1/sales/invoices \
  -H "Content-Type: application/json" \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: CASHIER" \
  -d '{
    "customerId": "CUST-WALKIN",
    "paymentStatus": "PAID",
    "items": [{ "sku": "WINE-RED-002", "qty": 2 }]
  }' | jq .
```

### 5. AI Demand Forecast with Seasonal Multipliers (Module 4)
```bash
curl -s -X POST http://localhost:3000/api/v1/analytics/forecast \
  -H "Content-Type: application/json" \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: ANALYST" \
  -d '{
    "horizonDays": 30,
    "lookbackDays": 90,
    "seasonalMultipliers": { "Red": 1.5, "White": 1.0, "Sparkling": 2.0, "Rose": 0.9 },
    "useLlm": false
  }' | jq .
```

### 6. MCP JSON-RPC 2.0 (`POST /mcp`)
```bash
# List all 7 MCP tools
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: AI_AGENT" \
  -d '{ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} }' | jq .

# Governed Draft PO creation via MCP (idempotent, forced DRAFT, created_by=AI_AGENT:mcp)
curl -s -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "x-api-key: wine-demo-key-2026" \
  -H "x-user-role: AI_AGENT" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "create_draft_purchase_order",
      "arguments": {
        "supplierId": 1,
        "idempotencyKey": "demo-mcp-po-001",
        "items": [{ "sku": "WINE-RED-001", "orderedQty": 60 }]
      }
    }
  }' | jq .
```

---

## ERPNext v15 Live Desk UI & Integration Guide

To boot the full **ERPNext v15 Desk UI** (MariaDB + Redis + Frappe site initialization + Nginx frontend) alongside the sidecar:

1. **Boot with the optional ERPNext profile** (first boot pulls images & runs `bench new-site` for `frontend`, ~3–5 min):
   ```bash
   docker compose --profile erpnext up -d
   ```
2. **One-Command Trimmed Staff UI & Master Data Setup** (auto-completes the ERPNext Setup Wizard, seeds Custom Fields, Suppliers & 12 Wines, hides all 22 non-wine ERPNext workspaces, simplifies `Item` / `Supplier` / `Purchase Order` / `Purchase Receipt` / `POS Invoice` forms via 95 `Property Setter`s, installs the `Wine Cellar` workspace + VintnerOS Hub + custom SVG logo, and provisions scoped staff accounts):
   ```bash
   npm run erpnext:setup-ui
   # Or target a custom URL / credentials:
   # ERPNEXT_URL=http://localhost:8085 ERPNEXT_ADMIN_PASSWORD=admin node erpnext/configure-desk-ui.mjs
   ```
   Then clear Frappe cache if already logged in (`docker compose --profile erpnext exec -T erpnext-backend bench --site frontend clear-cache`) and open **http://localhost:8085**:
   - **Admin:** `Administrator` / `admin` (lands directly on `Wine Cellar`)
   - **Buyer Staff:** `buyer@vintneros.local` / `VintnerStaff2026!` (scoped `Wine Cellar Staff` Module Profile)
   - **Cashier Staff:** `cashier@vintneros.local` / `VintnerStaff2026!` (scoped `Wine Cellar Staff` Module Profile)

   *(To seed only master data using Frappe API keys without modifying Desk UI, `node erpnext/seed-erpnext.mjs` remains available.)*
3. **Enable ERPNext Adapter Mode** in `.env`:
   ```env
   ERP_MODE=erpnext
   ERPNEXT_URL=http://erpnext-frontend:8080
   ERPNEXT_API_KEY=your-frappe-api-key
   ERPNEXT_API_SECRET=your-frappe-api-secret
   ```
   Restart the sidecar (`docker compose up -d sidecar`). `ErpNextClientService` automatically routes Frappe REST calls using URL-encoded DocType paths (`/api/resource/Purchase%20Order`, `/api/resource/Purchase%20Receipt`, `/api/resource/POS%20Invoice`, etc.).

---

## Local Development, Build & Verification

```bash
# 1. Copy environment template
cp .env.example .env

# 2. Start PostgreSQL 16 (initializes sql/001_schema.sql, 002_views.sql, 003_seed.sql)
docker compose up -d postgres

# 3. Install dependencies & compile TypeScript
npm install
npm run build

# 4. Run full E2E & integration test suite
npm run test:e2e

# 5. Clean-room full-stack smoke test
docker compose down -v && docker compose up -d --build
curl -sf http://localhost:3000/health
```

---

## Architecture & Documentation

- **[Technical Specification (`docs/TECHNICAL_SPEC.md`)](./docs/TECHNICAL_SPEC.md)** — Mermaid architecture diagram, ERD, ERPNext DocType & Custom Field mapping, atomic transaction invariants, RBAC matrix, sample I/O, and Cloud/CI-CD deployment roadmap.
- **[AI-Assisted Multi-Agent Workflow (`docs/AI_WORKFLOW.md`)](./docs/AI_WORKFLOW.md)** — Contract-first multi-agent swarm methodology, adversarial architecture self-review, and enterprise AI governance.
- **[ERPNext & PostgreSQL Contract (`contracts/erpnext-contract.md`)](./contracts/erpnext-contract.md)** — Exact SQL schema, views, deterministic 90-day seed signals, and CSV formula-safety rules.
- **[Sidecar & MCP Contract (`contracts/sidecar-contract.md`)](./contracts/sidecar-contract.md)** — REST DTOs, AI forecasting formulas, and MCP JSON-RPC 2.0 specifications.
