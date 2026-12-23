# store-locator (`htdocs/store-locator`)

Merchant Center Custom Application (`entryPointUriPath: "stores"`, permission key `Stores`) for managing commercetools physical Stores, Channels, and Store Locator metadata. Note: this app uses `pnpm` (`packageManager: pnpm@10.34.9`).

## Architecture & Data Model

- Config: [custom-application-config.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/store-locator/custom-application-config.mjs) (`oAuthScopes`: `view_stores`, `view_types`, `manage_stores`; production Vercel URL `https://store-locator-navy.vercel.app`).
- Custom Type Dependency: Store details rely on the commercetools Type with key **`store-locator`** (`STORE_LOCATOR_TYPE_KEY = 'store-locator'`) assigned to `resourceTypeIds: ["store"]`, with fields defined in [src/constants.ts](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/store-locator/src/constants.ts):
  - `description` (`String`)
  - `address` (`String`)
  - `phone` (`String`)
  - `latitude` (`Number`)
  - `longitude` (`Number`)
- Bootstrap Script: If the `store-locator` Type is missing or incompatible on a commercetools project, run from `htdocs/`:
  `node scripts/setup-store-locator-type.mjs` (or `npm run store-locator:setup`).
- Routes ([src/routes.tsx](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/store-locator/src/routes.tsx)): `/` renders `StoreLocator` (`src/components/stores`), `/channels` renders `Channels` (`src/components/channels`).
- Validation & GraphQL serialization: [src/store-utils.ts](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/store-locator/src/store-utils.ts) (`serializeStoreCustomValue` / `decodeCustomFieldValue` encode custom field scalar values as JSON strings for GraphQL `customFieldsRaw`).

## Rules & Gotchas

1. Store custom field values in GraphQL CTP mutations MUST be JSON-stringified via `serializeStoreCustomValue`.
2. Root storefront `/stores` page reads the same `store-locator` custom fields; do not rename `STORE_LOCATOR_TYPE_KEY` or `STORE_LOCATOR_FIELDS` without updating both `htdocs/scripts/setup-store-locator-type.mjs` and the storefront query/mappers.
3. Prefer `pnpm` inside `store-locator/` (`vercel.json` runs `pnpm build`).

## Commands

```bash
cd store-locator
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
