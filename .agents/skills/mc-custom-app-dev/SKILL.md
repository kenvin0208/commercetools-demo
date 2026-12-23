---
name: mc-custom-app-dev
description: >-
  Develop, troubleshoot, verify, and deploy the commercetools Merchant Center
  Custom Applications in this repo (`mc-dabus-sync`, `mc-product-labels`,
  `store-locator`). Use when adding features, fixing CSP/routing/permission
  issues, updating GraphQL queries, or deploying MC bundles to Vercel.
---

# Merchant Center Custom App Development & Deployment

## Apps Inventory

| App | Package Manager | `entryPointUriPath` | Primary Purpose |
| --- | --- | --- | --- |
| `mc-dabus-sync/` | `npm` | `dabus-sync` | Magento -> DaBus -> CT catalog sync dashboard, settings, logs |
| `mc-product-labels/` | `npm` | `mc-product-label` | Promotional & attribute product badges in `product-labels` Custom Objects |
| `store-locator/` | `pnpm` | `stores` | Stores & Channels CRUD backed by `store-locator` Custom Type |

## Configuration & Routing Checklist

1. **`custom-application-config.mjs`**:
   - Keep `entryPointUriPath` aligned with `src/constants.ts`, Merchant Center registration, and Vercel production `url` / `applicationId`.
   - `mc-dabus-sync` reads `MC_APPLICATION_ID`, `APP_URL`, and `DABUS_BACKEND_URL` via `${env:...}` placeholders and exposes `dabusBackendUrl` in `additionalEnv`.
   - Any external browser `fetch` (including `http://127.0.0.1:4000` in direct mode) MUST be allowlisted in `headers.csp["connect-src"]`, and the target server MUST return CORS + `Access-Control-Allow-Private-Network: true` on `OPTIONS` and responses.
2. **In-App Navigation**:
   - Use full prefixed paths `/${projectKey}/${entryPointUriPath}/...` in `react-router-dom` v5 `<RouterLink>` / `useRouteMatch()` rather than bare root paths, otherwise clicking links exits the Custom App shell (`Not found` inside MC).
3. **Permissions**:
   - Derive permission keys via `entryPointUriPathToPermissionKeys(entryPointUriPath)` imported from `@commercetools-frontend/application-shell/ssr`.
   - Keep `oAuthScopes.view` and `oAuthScopes.manage` minimal and matched to the GraphQL / REST endpoints the app actually calls.
4. **Intl & Types**:
   - When changing `defineMessages(...)`, run `npm run extract-intl` (or `pnpm extract-intl`) to keep `src/i18n/data/core.json` in sync.
   - Keep GraphQL `.ctp.graphql` documents typed via `@types-extensions/graphql-ctp/index.d.ts`.

## Local Verification & Vercel Deploy

Run before deploying (`npm` for `mc-dabus-sync`/`mc-product-labels`, `pnpm` for `store-locator`):

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

For Vercel deployments:
- Each app's `vercel.json` serves static `public/` output with SPA rewrite `/(.*) -> /index.html` (`framework: null`).
- For `mc-dabus-sync`, ensure Vercel project env vars (`MC_APPLICATION_ID`, `APP_URL`, optional `DABUS_BACKEND_URL`) are set before running `vercel build` / `vercel --prod` from inside that app directory, because `mc-scripts build` compiles `${env:...}` placeholders at build time.
- Remember `vercel.json` sits inside each subproject folder — run `vercel` CLI commands from inside `mc-dabus-sync/`, `mc-product-labels/`, or `store-locator/`, NOT from `htdocs/`.
