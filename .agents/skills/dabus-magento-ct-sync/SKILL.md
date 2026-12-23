---
name: dabus-magento-ct-sync
description: >-
  Operate, extend, and debug the Magento 2 -> DaBus -> commercetools integration
  (`dabus-server` + `mc-dabus-sync`). Use when troubleshooting Magento OAuth 1.0a,
  category filtering, configurable SKU errors, commercetools attribute conflicts,
  delta vs full sync issues, or Sync Logs Debug Reports.
---

# DaBus Magento <-> commercetools Sync Runbook

## Architecture

1. **Ingest (`dabus-server/src/ingest.mjs`)**: Pulls attributes, category tree, products/configurables, and MSI (or legacy `stock_item`) inventory from Magento 2 (`MAGENTO_BASE_URL`, e.g., `https://au.mit.test`), maps to canonical schemas matching `swagger.yml`, and persists to `dabus-server/data/store.json` (secrets encrypted via `crypto.mjs`).
2. **Push (`dabus-server/src/ct-sync.mjs`)**: Reads canonical records from local `DaBusStore` (or external DaBus `/v1/:sandbox/:systemCode/...` API) and upserts product-type, categories, products, and inventory into commercetools.
3. **UI (`mc-dabus-sync/`)**: Communicates with `dabus-server` via `/api/tenants/:projectKey/*` in `direct` (browser -> `http://127.0.0.1:4000`) or `proxy` (Merchant Center `/proxy/forward-to`) mode.

## Common Failure Modes & Fixes

1. **Magento HTTP 401 ("The signature is invalid") on search requests**:
   - Cause: OAuth 1.0a HMAC signature breaks when `URLSearchParams` serializes spaces (such as `updated_at >= "YYYY-MM-DD HH:MM:SS"`) as `+` instead of `%20`.
   - Check `encodeOAuthComponent` and `fetchSearchPages` in `dabus-server/src/magento-client.mjs` (must replace `+` with `%20`).
2. **Magento HTTP 500 on `/configurable-products/:sku/children`**:
   - Some local Magento configurable SKUs fail on `/children`. `ingest.mjs` wraps the configurable metadata fetch per SKU in `try/catch` so it logs a `warn` (`[ingest:configurable]`) and continues ingesting all healthy products.
3. **Magento HTTP 414 / slow query with large category subtrees**:
   - Selected parent categories expand into hundreds of descendant IDs (`category-utils.mjs`). `ingest.mjs` splits `category_id IN (...)` filters into batches of 80 IDs and deduplicates by SKU.
4. **commercetools Error: `The attribute with name '<X>' has a different type on product type '<Y>'`**:
   - commercetools requires every attribute sharing a `name` across a project to have identical `type` and `attributeConstraint`.
   - `reconcileProductTypeAttributes` in `ct-sync.mjs` queries `/product-types?limit=500` first, adapts compatible types (`text`, `ltext`, `boolean`) to match existing project types, skips incompatible types (`enum`, `lenum`, `set`, `reference`), and `buildAttributeValueMap` formats values (`ltext` -> localized object, `boolean` -> JSON boolean).
5. **Sync reports `SUCCESS` with `0 products`**:
   - Usually happens after running a **Delta** sync when `lastProductIngestAt` or `lastProductCtSyncAt` is newer than the source records' Magento `updated_at`, OR `Batch / Page Limit` is too small/already processed.
   - Check `effectiveCtSince` in `ct-sync.mjs` (must use `lastProductCtSyncAt` only, never `lastCtSyncAt`) and instruct users to run **`Full Sync (Magento -> DaBus -> CT)`** or **`2. Push DaBus -> commercetools`** (`mode: "full"`) for initial/backfill syncs.
6. **Direct Connection (`Failed to fetch`) or UI stuck as `running`**:
   - Ensure `dabus-server` is running (`npm start` in `dabus-server/`) and restarted after code edits.
   - Open `mc-dabus-sync` **Sync & Debug Logs** to copy the Debug Report JSON or click Force Cancel (`/sync/cancel`).

## Verification

```bash
cd dabus-server
npm test
cd ..
npx eslint dabus-server/src dabus-server/tests
```

When testing against live local Magento (`https://au.mit.test`) or commercetools in scripts, copy `dabus-server/data/store.json` to a temp file (`os.tmpdir()`) instead of mutating live `lastProductIngestAt`/`lastProductCtSyncAt` watermarks.
