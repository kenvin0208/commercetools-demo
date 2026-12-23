---
name: storefront-commercetools-ops
description: >-
  Configure, extend, test, and troubleshoot the Next.js 16 commercetools
  storefront (`htdocs/src`) and setup/maintenance scripts (`scripts/`). Use for
  checkout session/SDK errors, customer login issues, product prices/markets,
  Store Locator Custom Type provisioning, or `product-labels` rendering.
---

# Next.js Storefront & commercetools Operations

## Key Areas

- **Core client & config**: `src/lib/commercetools/client.ts` (`apiRoot`, `hasCtpCredentials`), `config.ts`, `products.ts`, `categories.ts`, `stores.ts`, `product-labels.ts`.
- **API Routes**: `src/app/api/checkout/session/`, `src/app/api/market/`, `src/app/api/search/`.
- **App Router Pages**: `src/app/{products,search,cart,checkout,account,stores}/`.
- **Tests**: `tests/account.test.mjs`, `tests/market-pricing.test.mjs`, `tests/product-labels.test.mjs`.

## Environment & Client Split

Check `.env` / `.env.local` in `htdocs/`:
- **Server API Client**: `CT_PROJECT_KEY`, `CT_AUTH_URL`, `CT_API_URL`, `CT_CLIENT_ID`, `CT_CLIENT_SECRET`.
- **Checkout Browser SDK**: `NEXT_PUBLIC_CT_PROJECT_KEY`, `NEXT_PUBLIC_CT_REGION`, `CT_APPLICATION_KEY`.
- **Customer Auth Client (separate API client)**: `CT_CUSTOMER_CLIENT_ID`, `CT_CUSTOMER_CLIENT_SECRET` (requires customer scopes such as `manage_my_profile`, `manage_my_orders`, `manage_my_shopping_lists`, `view_published_products`).
- **Markets (optional)**: `CT_STORE_KEY_AU`, `CT_STORE_KEY_US`.
- **Password reset emails**: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `APP_URL`.

## Helper Scripts

1. **Provision `store-locator` Custom Type** (required before editing Store Locator fields in MC or `/stores`):
   ```bash
   npm run store-locator:setup
   ```
   Uses `CT_TYPES_CLIENT_ID`/`CT_TYPES_CLIENT_SECRET` if set, otherwise falls back to `CT_CLIENT_ID`/`CT_CLIENT_SECRET` (`manage_types:${projectKey}`).

2. **Add AUD Prices from EUR Prices** (dry-run by default; pass `--apply` to mutate):
   ```bash
   npm run prices:add-aud
   node scripts/add-aud-prices.mjs --apply
   ```

## Verification

```bash
npm run lint
npm run test:account
npm run test:labels
npm run build
```
