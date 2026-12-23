# mc-product-labels (`htdocs/mc-product-labels`)

Merchant Center Custom Application (`entryPointUriPath: "mc-product-label"`, permission key `McProductLabel`) for creating and managing promotional and attribute-driven product badges.

## Architecture & Data Model

- Config: [custom-application-config.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-product-labels/custom-application-config.mjs) (`oAuthScopes`: `view_key_value_documents`, `view_products`, `manage_key_value_documents`; production Vercel URL `https://commercetools-demo-mc-product-label.vercel.app`).
- Storage: commercetools Custom Objects (`customObjects`) in container **`product-labels`** (`PRODUCT_LABELS_CONTAINER = 'product-labels'` in [src/label-utils.ts](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-product-labels/src/label-utils.ts)).
- Label config (`TProductLabelConfig`): supports `text`, `enabled`, `startDate`/`endDate`, corner `position` (`top-left`, `top-right`, `bottom-left`, `bottom-right`), `customCss` (with presets), `priority`, and `targetMode` (`products`, `attribute`, or `both`).
- Routes ([src/routes.tsx](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-product-labels/src/routes.tsx)): mounts under `/:projectKey/mc-product-label/labels` (list, create, edit/preview).
- GraphQL Connector: [src/hooks/use-product-labels-connector/](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-product-labels/src/hooks/use-product-labels-connector/use-product-labels-connector.ts) targeting `GRAPHQL_TARGETS.COMMERCETOOLS_PLATFORM`.

## Conventions & Integration

1. Any schema change to `TProductLabelConfig` or `PRODUCT_LABELS_CONTAINER` in [src/label-utils.ts](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/mc-product-labels/src/label-utils.ts) must stay backward-compatible with how the Next.js storefront (`htdocs/src/`) reads `product-labels` Custom Objects and [tests/product-labels.test.mjs](file:///Users/namnguye7/Workspace/data/www/commercetools-demo/htdocs/tests/product-labels.test.mjs).
2. Always run `npm run extract-intl` when adding or changing `react-intl` message descriptors in `messages.ts`.
3. GraphQL schema changes require keeping `.ctp.graphql` queries aligned with `@types-extensions/graphql-ctp/index.d.ts` and testing via MSW handlers.

## Commands

```bash
cd mc-product-labels
npm run typecheck
npm run lint
npm test
npm run build
```
