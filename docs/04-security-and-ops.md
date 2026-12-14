# 04 — Security Pipeline, Data Protection & Operations

## 1. NestJS Request Execution Lifecycle

Every incoming HTTP request traverses the Express / NestJS pipeline configured in [src/main.ts](../src/main.ts) and [src/app.module.ts](../src/app.module.ts) in strict order:

1. **HTTP Security Headers (`helmet`)**: Sets defensive headers (`X-Content-Type-Options`, `X-Frame-Options`, `Strict-Transport-Security`, etc.). `contentSecurityPolicy: false` and `crossOriginEmbedderPolicy: false` are configured solely to allow the CDN-backed demo dashboard (`public/index.html`) to load Tailwind/Chart.js assets.
2. **CORS (`app.enableCors`)**: Driven by `CORS_ORIGIN` (defaults to `*`), allowing `GET`, `POST`, `PATCH`, `DELETE`, `OPTIONS` and headers `Content-Type`, `x-api-key`, `x-user-role`, `x-actor-name`, `x-request-id`.
3. **Payload Size Caps**: `express.json({ limit: '5mb' })` and `express.urlencoded({ extended: true, limit: '5mb' })` support bulk CSV catalog imports while mitigating payload-exhaustion attacks.
4. **Correlation Logger (`RequestLoggerMiddleware`)**: Implemented in [src/common/request-logger.middleware.ts](../src/common/request-logger.middleware.ts). Reads incoming `x-request-id` or generates a UUIDv4 via `randomUUID()`, attaches it to `req.requestId`, echoes `x-request-id` on the response header, and logs `[requestId] METHOD URL STATUS (latencyMs)`.
5. **Rate Limiting (`ThrottlerGuard`)**: Configured globally via `ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }])` (120 requests per 60 seconds per client IP; returns `429 Too Many Requests` when exceeded).
6. **Always-On Authentication & RBAC (`ApiKeyRbacGuard`)**: Implemented in [src/common/auth.guard.ts](../src/common/auth.guard.ts):
   - Bypasses only `@Public()` routes (`GET /health`).
   - Validates `x-api-key` header (or `apiKey` query param) against `process.env.API_KEY || 'gourmet-demo-key-2026'`; missing or invalid keys fail with `401 Unauthorized`.
   - Validates `x-user-role` against the 5-role union (`ADMIN | BUYER | CASHIER | ANALYST | AI_AGENT`, defaulting to `ADMIN` if omitted); unknown or unauthorized roles fail with `403 Forbidden`.
   - `ADMIN` automatically passes any `@Roles(...)` check.
   - Derives `req.actor` as `AI_AGENT:<name>` (when role is `AI_AGENT`) or `USER:<name>` using `x-actor-name` (falling back to lowercase role name) for immutable attribution in `stock_movements`, `purchase_orders`, `goods_received_notes`, and `sales_orders`.
7. **DTO Validation (`ValidationPipe`)**: Configured with `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`, and `enableImplicitConversion: true`. Unknown properties (including attempts to inject `current_stock` into `PATCH /api/items/:id`) are rejected with `400 Bad Request` before reaching service logic.
8. **PostgreSQL Exception Filter (`PgExceptionFilter`)**: Implemented in [src/common/pg-exception.filter.ts](../src/common/pg-exception.filter.ts). Returns a uniform JSON error envelope (`statusCode`, `requestId`, `timestamp`, `path`, `message`) and translates PostgreSQL SQLSTATE codes without leaking internal SQL queries:

| PG SQLSTATE | PostgreSQL Meaning | HTTP Status | Examples in Application |
| --- | --- | --- | --- |
| `23505` | `unique_violation` | `409 Conflict` | Duplicate `sku`, `supplier_code`, `customer_code`, `po_number` |
| `23503` | `foreign_key_violation` | `400 Bad Request` | Non-existent `supplier_id`, `customer_id`, or `wine_id` |
| `23514` | `check_violation` | `400 Bad Request` | Negative `current_stock`, invalid category/status, `quantity_received > quantity_ordered` |
| `22P02` | `invalid_text_representation` | `400 Bad Request` | Malformed numeric or date syntax |

---

## 2. RBAC Role Permissions Matrix

| Role | Typical Client | Permitted Write / Privileged Operations |
| --- | --- | --- |
| `ADMIN` | Operations Lead | All read/write endpoints including `DELETE /api/items/:id` (soft-delete) |
| `BUYER` | Purchasing & Warehouse | Catalog create/update/CSV import, supplier create, PO create, GRN receive, AI insights & Draft PO create, MCP |
| `CASHIER` | POS Terminals | Customer create, POS sales order checkout, payment/refund updates |
| `ANALYST` | Supply Planners / BI | All read & report endpoints, `POST /api/analytics/insights`, MCP |
| `AI_AGENT` | Autonomous Copilots | `POST /mcp`, `POST /api/analytics/insights`, `POST /api/analytics/recommendations/create-po`, `POST /api/purchasing/orders` |

---

## 3. CSV Formula-Injection Protection

When importing catalogs via `POST /api/items/import-csv`, `ItemsService.sanitizeCsvText` strips leading spreadsheet formula triggers before persistence ([src/items/items.service.ts](../src/items/items.service.ts#L43-L47)):

```ts
private sanitizeCsvText(value: string): string {
  const trimmed = (value ?? '').trim();
  // Neutralize CSV formula injection (Excel/Sheets: =, +, -, @)
  return trimmed.replace(/^[\t\r\s]*[=+\-@]+/, '').trim();
}
```

Any `sku`, `wine_name`, `region`, or `category` value starting with `=`, `+`, `-`, `@` (even after tabs, carriage returns, or spaces) is stripped of the dangerous prefix before validation and PostgreSQL insertion, preventing formula execution when reports are later exported to Excel or Google Sheets.

---

## 4. Docker & Operations Guide

### Environment Variables ([.env.example](../.env.example))

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | NestJS HTTP listen port |
| `DATABASE_URL` | `postgresql://wine_admin:wine_secret_2026@localhost:5432/wine_inventory` | PostgreSQL connection string (`DatabaseService`) |
| `API_KEY` | `gourmet-demo-key-2026` | Expected `x-api-key` credential |
| `CORS_ORIGIN` | `*` | Allowed CORS origin(s) |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini key (`gemini-2.0-flash`) for AI executive narrative |
| `OPENAI_API_KEY` | *(empty)* | Optional OpenAI key (`gpt-4o-mini`) fallback for AI executive narrative |

### Container & Lifecycle Commands

PostgreSQL 16 is defined in [docker-compose.yml](../docker-compose.yml) (`postgres:16-alpine`, container `wine-inventory-db`) and mounts `./sql` into `/docker-entrypoint-initdb.d:ro`, automatically running `01_schema.sql`, `02_views.sql`, and `03_seed.sql` on a fresh volume.

```bash
# Start PostgreSQL 16 with healthcheck (pg_isready)
npm run db:up

# Wipe database volume and re-initialize schema, views, and 90-day seed data
npm run db:reset

# Build and start production NestJS server
npm install && npm run build && npm run start:prod

# Development watch mode
npm run start:dev
```
