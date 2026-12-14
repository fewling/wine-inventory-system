# ADR-001: Immutable Stock Movement Ledger & Trigger Sync

- **Status:** Accepted
- **Date:** 2026-12-14
- **Scope:** Inventory Core (`sql/01_schema.sql`, `ItemsModule`, `PurchasingModule`, `SalesModule`)

---

## Context

In multi-channel wine inventory systems (simultaneous POS checkouts, warehouse GRN receiving, CSV onboarding, and refunds), allowing endpoints or services to directly `UPDATE wines SET current_stock = ...` creates two severe operational risks:
1. **Lost Audit Trail:** Direct balance overwrites obscure *why*, *when*, and *who* changed bottle counts.
2. **Race Conditions & Overselling:** Concurrent POS terminals reading `current_stock` and writing back an updated integer can lose updates or drive inventory negative.

---

## Decision

1. **Immutable Ledger (`stock_movements`):** Every inventory quantity mutation must be appended to `stock_movements` with `movement_type IN ('INFLOW', 'OUTFLOW', 'RETURN', 'ADJUSTMENT')`, `quantity_delta <> 0`, `reference_type`, `reference_id`, and `actor`.
2. **Database Trigger (`trg_sync_wine_stock`):** An `AFTER INSERT` trigger executes `fn_sync_wine_stock()`, which atomically applies `current_stock = current_stock + NEW.quantity_delta` and updates `updated_at` on `wines`.
3. **Non-Negative Stock Guard:** `wines.current_stock` enforces `CHECK (current_stock >= 0)`. Any ledger insertion that would yield negative stock triggers PostgreSQL error `23514`, rolling back the surrounding transaction and translating to `400 Bad Request` via `PgExceptionFilter`.
4. **DTO Enforcement:** `UpdateWineDto` omits `current_stock`, and `ItemsService.updateItem` uses an explicit column allowlist alongside global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`.

---

## Consequences

- **Positive:**
  - `wines.current_stock` is mathematically guaranteed to equal `SUM(quantity_delta)` over `stock_movements` for every SKU.
  - Overselling is impossible even under concurrent load across multiple app instances.
  - Full forensic traceability (`actor`, `reference_type`, `reference_id`) for every bottle moved.
- **Trade-offs:**
  - Every stock change incurs an indexed `INSERT` into `stock_movements` plus an `UPDATE` on `wines` inside the transaction.
  - Manual corrections require posting an explicit `ADJUSTMENT` movement rather than editing a cell value, slightly increasing operational discipline (mitigated by clean service endpoints).
  - Phase 2 multi-warehouse expansion will require moving the materialized `current_stock` balance from `wines` to a `(wine_id, warehouse_id)` balance table updated by the same trigger pattern.
