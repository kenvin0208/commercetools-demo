# mc-dabus-sync (`htdocs/mc-dabus-sync`)

Merchant Center Custom Application (`entryPointUriPath: "dabus-sync"`, permission key `DabusSync`) for managing multi-tenant Magento -> DaBus -> commercetools catalog synchronization.

## Architecture & Routes

- Config: [custom-application-config.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-dabus-sync/custom-application-config.mjs) (`MC_APPLICATION_ID`, `APP_URL`, `DABUS_BACKEND_URL` via `additionalEnv`).
- SPA routing ([src/routes.tsx](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-dabus-sync/src/routes.tsx)):
  - `/:projectKey/dabus-sync/overview` -> `SyncDashboard` (counts, entity/batch/category filters, Delta/Full/Ingest/Push triggers)
  - `/:projectKey/dabus-sync/settings` -> `SyncSettings` (backend connection mode `direct` vs `proxy`, Magento/DaBus/CT credentials, category & schedule defaults, connection test)
  - `/:projectKey/dabus-sync/logs` -> `SyncLogs` (live auto-polling while running, force-cancel `/sync/cancel`, retry failed SKUs, `serverLogs`, client diagnostics, **Copy Debug Report** JSON)
- API client: [src/hooks/use-dabus-api.ts](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-dabus-sync/src/hooks/use-dabus-api.ts) & [src/utils/app-logger.ts](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-dabus-sync/src/utils/app-logger.ts).

## Rules & Gotchas

1. **Direct vs Proxy Mode**:
   - **Direct**: Browser fetches `${backendUrl}/api/tenants/${projectKey}/...` directly (used for local `http://127.0.0.1:4000` backends). Requires `headers.csp['connect-src']` in `custom-application-config.mjs` AND `Access-Control-Allow-Private-Network: true` + CORS headers on the backend.
   - **Proxy**: Routes through Merchant Center `/proxy/forward-to` with `X-Forward-To` header (used for public HTTPS backends when `MC_JWT_REQUIRED=true` on the backend). Note `/proxy/forward-to` only supports `GET` and `POST` cleanly for custom headers in MC (`saveConfig` maps to `POST` on `/config` or `PUT` works on direct; `POST` `/config` is accepted by `dabus-server`).
2. **Router Navigation**: Subpage `<RouterLink>` targets inside Merchant Center must include `/${projectKey}/${entryPointUriPath}/...` (e.g. `/${projectKey}/dabus-sync/overview`) rather than bare relative links.
3. **Deployment**: Hosted as a static compiled MC bundle on Vercel (`vercel.json` builds with `npm run build` -> `public/` with SPA fallback rewrite `/(.*) -> /index.html`). Changing `custom-application-config.mjs` CSP headers or `additionalEnv` requires rebuilding and redeploying (`vercel --prod`).

## Commands

```bash
cd mc-dabus-sync
npm run typecheck
npm run lint
npm test
npm run build
```
