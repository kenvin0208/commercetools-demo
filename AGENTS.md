<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Commercetools Demo Monorepo (`htdocs`)

This repository contains a Next.js storefront, three commercetools Merchant Center Custom Applications, and a local/standalone DaBus integration server that synchronizes Magento 2 catalogs into commercetools.

## Repository Map

| Subproject | Path | Purpose | Stack / Runtime |
| --- | --- | --- | --- |
| **Storefront** | `./src/` | E-commerce storefront (products, search, cart, account, checkout, `/stores`) | Next.js 16, React 19, TypeScript, `@commercetools/platform-sdk`, Checkout Browser SDK |
| **DaBus Sync Engine** | `./dabus-server/` | Magento -> DaBus canonical server (`swagger.yml`) + commercetools sync engine | Node.js `>=20` (ESM `.mjs`), zero npm dependencies |
| **MC App: DaBus Sync** | `./mc-dabus-sync/` | Merchant Center UI for configuring connections, category filters, schedules, and sync logs | React 19, `@commercetools-frontend/*` v27, UI Kit v20, Vercel SPA |
| **MC App: Product Labels** | `./mc-product-labels/` | Merchant Center UI for promotional/attribute badges (`product-labels` Custom Objects) | React 19, `@commercetools-frontend/*` v27, GraphQL (`ctp`), Formik |
| **MC App: Store Locator** | `./store-locator/` | Merchant Center UI for managing Stores & Channels (`store-locator` Custom Type) | React 19, `@commercetools-frontend/*` v27, GraphQL (`ctp`), `pnpm` |
| **Utility Scripts** | `./scripts/` | `setup-store-locator-type.mjs` & `add-aud-prices.mjs` | Node.js scripts using `.env.local` / `.env` |

## Subproject AGENTS & Workspace Skills

- Subdirectory rules apply automatically inside each subproject:
  - [dabus-server/AGENTS.md](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/dabus-server/AGENTS.md)
  - [mc-dabus-sync/AGENTS.md](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-dabus-sync/AGENTS.md)
  - [mc-product-labels/AGENTS.md](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-product-labels/AGENTS.md)
  - [store-locator/AGENTS.md](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/store-locator/AGENTS.md)
- Workspace Skills live under `.agents/skills/`:
  - `mc-custom-app-dev`: Merchant Center Custom App config, CSP, OAuth scopes, permissions, and Vercel deployment.
  - `dabus-magento-ct-sync`: Magento ingest, DaBus canonical API (`swagger.yml`), category filtering, and commercetools sync debugging.
  - `storefront-commercetools-ops`: Storefront setup scripts, checkout/customer OAuth clients, Custom Objects, and currency helpers.

## Core Conventions & Guardrails

1. **Secrets & Environment Files**: Never commit or echo values from `.env`, `.env.local`, or `dabus-server/data/.master.key`. Storefront uses `.env` / `.env.local`; each MC app (`mc-dabus-sync`, `mc-product-labels`, `store-locator`) has its own `.env`; `dabus-server` uses `dabus-server/.env` (template at `dabus-server/.env.example`).
2. **ESLint Scope**: Root [eslint.config.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/eslint.config.mjs) ignores `mc-product-labels/**` and `mc-dabus-sync/**` (each MC app has its own `eslint.config.js`). Note that `store-locator` is NOT in root `globalIgnores`, so run ESLint per subproject when working inside custom apps.
3. **commercetools Client Separation**:
   - Server API client (`CT_CLIENT_ID`/`CT_CLIENT_SECRET` in `src/lib/commercetools/client.ts`): backend catalog, carts, orders.
   - Customer OAuth client (`CT_CUSTOMER_CLIENT_ID`/`CT_CUSTOMER_CLIENT_SECRET`): customer login (`manage_my_profile`, `manage_my_orders`, `manage_my_shopping_lists`, `view_published_products`).
   - Merchant Center Custom Apps (`mc-product-labels`, `store-locator`, `mc-dabus-sync`) rely on MC session/proxy + `oAuthScopes` in `custom-application-config.mjs`.

## Quick Verification Commands

- **Storefront**: `npm run lint && npm run test:account && npm run test:labels` (or `npm run build`)
- **dabus-server**: `cd dabus-server && npm test && cd .. && npx eslint dabus-server/src dabus-server/tests`
- **mc-dabus-sync / mc-product-labels**: `npm run typecheck && npm run lint && npm test && npm run build`
- **store-locator**: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`

