# dabus-server (`htdocs/dabus-server`)

Standalone Node.js `>=20` ESM server (`type: "module"`, zero third-party dependencies) implementing:
1. Canonical **DaBus v1 API** endpoints defined in `../swagger.yml` (`/v1/:sandbox/:systemCode/...` + `POST /oauth2/token`).
2. **Multi-tenant Merchant Center sync control API** (`/api/tenants/:projectKey/{overview,config,test-connection,categories,sync,sync/cancel,sync/retry/:runId,logs}`).
3. **Magento 2 ingestor** (`src/ingest.mjs`, `src/magento-client.mjs`, `src/magento-mapper.mjs`) and **commercetools uploader** (`src/ct-sync.mjs`).

## Key Modules

- [src/server.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/server.mjs): HTTP server, CORS + Private Network Access (`Access-Control-Allow-Private-Network: true`), per-tenant interval schedulers, `activeTenantJobs` abortable runs, and in-memory `serverLogs` ring buffer.
- [src/store.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/store.mjs) & [src/crypto.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/crypto.mjs): JSON persistence (`data/store.json`) with AES-256-GCM encryption (`DABUS_ENCRYPTION_KEY` or auto-generated `data/.master.key`) for Magento/CT/DaBus secrets; never return plaintext secrets from API responses (`maskSecret` previews only).
- [src/magento-client.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/magento-client.mjs): Supports Integration Bearer tokens, OAuth 1.0a HMAC-SHA256, and admin token login, plus `MAGENTO_ALLOW_INSECURE_TLS=true` for self-signed local hosts (e.g., `https://au.mit.test`).
- [src/ingest.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/ingest.mjs) & [src/category-utils.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/category-utils.mjs): Subtree category expansion, 80-ID batching for Magento `category_id IN (...)` filters, MSI inventory with `stock_item` fallback, and non-fatal handling of failing configurable SKUs.
- [src/ct-sync.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/ct-sync.mjs): Product-type reconciliation across existing CT project types, category-tree parent-first creation (concurrency `1`), product upsert (concurrency `4`), and inventory upsert.
- [src/mc-auth.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/src/mc-auth.mjs): Optional Merchant Center RS256/RS512 JWT verification via JWKS (`MC_JWT_REQUIRED=true`).

## Critical Rules & Gotchas

1. **OAuth 1.0a Space Encoding**: Magento 2 rejects `+` in OAuth1 query strings during HMAC verification. `encodeOAuthComponent` and `fetchSearchPages` in `magento-client.mjs` MUST encode spaces as `%20` (e.g., `updatedFrom` timestamps).
2. **Broken Magento Configurable Children**: Local Magento instances may return HTTP 500 on `/rest/:store/V1/configurable-products/:sku/children`. Keep the per-SKU `try/catch` in `ingest.mjs` so one broken SKU emits a `warn` log instead of aborting the batch.
3. **commercetools Project-Wide Attribute Types**: commercetools requires identical `type` and `attributeConstraint` for same-named attributes across all product types in a project (e.g., existing `Furniture and decor` defines `size` as `ltext`). Always keep `reconcileProductTypeAttributes` and typed formatting (`text`, `ltext`, `boolean`) in `ct-sync.mjs`.
4. **Delta Watermarks**: `effectiveCtSince` in `ct-sync.mjs` MUST read `lastProductCtSyncAt` only — never fall back to `lastCtSyncAt` (which is updated by categories-only runs and causes old Magento `updated_at` products to be skipped).
5. **Local Restart Required**: Editing `dabus-server/src/*.mjs` requires restarting `npm start` (or running `npm run dev`) for the local HTTP process on `127.0.0.1:4000` to pick up changes.

## Commands

```bash
cd dabus-server
npm test          # node --test tests/server.test.mjs
npm run ingest    # single CLI ingest run
npm start         # start server on HOST:PORT (default 127.0.0.1:4000)
```

Lint from `htdocs/`: `npx eslint dabus-server/src dabus-server/tests`.
