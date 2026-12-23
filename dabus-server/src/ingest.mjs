import { expandCategoryCodes, normalizeCategoryCodes } from "./category-utils.mjs";
import { MagentoClient } from "./magento-client.mjs";
import {
  flattenMagentoCategories,
  mapMagentoAttribute,
  mapMagentoConfigurableProduct,
  mapMagentoInventorySource,
  mapMagentoInventorySourceItem,
  mapMagentoProduct,
} from "./magento-mapper.mjs";

function toMagentoUpdatedAt(isoString) {
  if (!isoString) return undefined;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Pulls catalog and inventory records from Magento (au.mit.test) and stores
 * them in DaBus canonical format.
 */
export async function ingestFromMagento({
  config,
  store,
  tenant = null,
  mode = "full",
  entities = ["attributes", "categories", "products", "inventory"],
  maxPages = 0,
  categoryCodes = [],
  includeSubcategories = true,
  magentoClient,
  signal = null,
  onLog = () => {},
}) {
  const startedAt = new Date().toISOString();
  const magentoCfg = tenant?.magento || config.magento;
  const magento = magentoClient || new MagentoClient({ ...magentoCfg, signal });
  const sandbox = tenant?.sandbox || config.sandbox;
  const systemCode = tenant?.systemCode || config.systemCode;
  const syncConfig = tenant?.schedule || store.getSyncConfig();
  const hasExistingProducts = store.getCounts(sandbox, systemCode).products > 0;
  const effectiveProductSince = syncConfig.lastProductIngestAt || (hasExistingProducts ? syncConfig.lastIngestAt : null);
  const updatedFrom = mode === "delta" && effectiveProductSince
    ? toMagentoUpdatedAt(effectiveProductSince)
    : undefined;

  const requestedCategoryCodes = normalizeCategoryCodes(categoryCodes);
  const summary = {
    mode,
    maxPages,
    categoryCodes: requestedCategoryCodes,
    updatedFrom: updatedFrom || null,
    attributes: 0,
    categories: 0,
    products: 0,
    configurableProducts: 0,
    inventorySources: 0,
    inventorySourceItems: 0,
  };

  store.updateSyncConfig({ lastStatus: "running", lastError: null });
  onLog("info", "ingest", `Starting Magento ingest (${mode}) from ${magentoCfg.baseUrl}`);

  try {
    const attributeLookup = new Map();

    if (entities.includes("attributes")) {
      onLog("info", "ingest:attributes", "Fetching Magento product attributes...");
      const rawAttributes = await magento.fetchSearchPages("/products/attributes", {
        pageSize: magentoCfg.pageSize,
      });
      const mapped = rawAttributes.map(mapMagentoAttribute).filter(Boolean);
      for (const raw of rawAttributes) {
        const attr = mapMagentoAttribute(raw);
        if (attr) {
          attributeLookup.set(attr.code, attr);
          if (raw.attribute_id !== undefined) {
            attributeLookup.set(String(raw.attribute_id), attr);
          }
        }
      }
      summary.attributes = store.upsertMany(sandbox, systemCode, "attributes", mapped);
      onLog("info", "ingest:attributes", `Ingested ${summary.attributes} attributes into DaBus.`);
    }

    if (entities.includes("categories")) {
      onLog("info", "ingest:categories", "Fetching Magento category tree...");
      const rootCategory = await magento.apiGet("/categories");
      const mapped = flattenMagentoCategories(rootCategory);
      summary.categories = store.upsertMany(sandbox, systemCode, "categories", mapped);
      onLog("info", "ingest:categories", `Ingested ${summary.categories} categories into DaBus.`);
    }

    if (entities.includes("products")) {
      let targetCategoryCodes = requestedCategoryCodes;
      if (requestedCategoryCodes.length > 0) {
        let allCategories = store.listAll(sandbox, systemCode, "categories");
        if (allCategories.length === 0 && includeSubcategories) {
          const rootCategory = await magento.apiGet("/categories");
          const mappedCats = flattenMagentoCategories(rootCategory);
          store.upsertMany(sandbox, systemCode, "categories", mappedCats);
          allCategories = store.listAll(sandbox, systemCode, "categories");
        }
        targetCategoryCodes = expandCategoryCodes(requestedCategoryCodes, allCategories, includeSubcategories);
        summary.categoryCodes = targetCategoryCodes;
        onLog("info", "ingest:products", `Filtering Magento products by category IDs: ${targetCategoryCodes.join(", ")}`);
      }

      onLog("info", "ingest:products", "Fetching products from Magento...");
      let rawProducts = [];
      if (targetCategoryCodes.length > 80) {
        const seenSkus = new Set();
        const maxItems = maxPages > 0 ? maxPages * magentoCfg.pageSize : 0;
        for (let i = 0; i < targetCategoryCodes.length; i += 80) {
          const catChunk = targetCategoryCodes.slice(i, i + 80);
          const batch = await magento.fetchSearchPages("/products", {
            pageSize: magentoCfg.pageSize,
            updatedFrom,
            maxPages,
            filters: [{ field: "category_id", value: catChunk.join(","), conditionType: "in" }],
            onPage: ({ currentPage, fetchedCount, totalCount }) => {
              onLog("info", "ingest:products", `Fetched Magento products batch ${Math.floor(i / 80) + 1} page ${currentPage} (${fetchedCount}/${totalCount})`);
            },
          });
          for (const item of batch) {
            if (item?.sku && !seenSkus.has(item.sku)) {
              seenSkus.add(item.sku);
              rawProducts.push(item);
              if (maxItems > 0 && rawProducts.length >= maxItems) break;
            }
          }
          if (maxItems > 0 && rawProducts.length >= maxItems) break;
        }
      } else {
        rawProducts = await magento.fetchSearchPages("/products", {
          pageSize: magentoCfg.pageSize,
          updatedFrom,
          maxPages,
          filters: targetCategoryCodes.length > 0
            ? [{ field: "category_id", value: targetCategoryCodes.join(","), conditionType: "in" }]
            : [],
          onPage: ({ currentPage, fetchedCount, totalCount }) => {
            onLog("info", "ingest:products", `Fetched Magento products page ${currentPage} (${fetchedCount}/${totalCount})`);
          },
        });
      }

      const simpleAndVariantProducts = [];
      const configurableProducts = [];
      const fallbackStockItems = [];
      const ingestedSkus = [];

      for (const rawProduct of rawProducts) {
        if (signal?.aborted) {
          throw new Error("Sync job was cancelled.");
        }
        const mappedProduct = mapMagentoProduct(rawProduct, magentoCfg.baseUrl);
        if (mappedProduct) {
          simpleAndVariantProducts.push(mappedProduct);
          ingestedSkus.push(mappedProduct.sku);
          if (mappedProduct.qty !== undefined) {
            fallbackStockItems.push({
              sku: mappedProduct.sku,
              source_code: "default",
              quantity: mappedProduct.qty,
              status: mappedProduct.qty > 0 ? 1 : 0,
            });
          }
        }

        if (rawProduct.type_id === "configurable") {
          const encodedSku = encodeURIComponent(rawProduct.sku);
          try {
            const [children, options] = await Promise.all([
              magento.apiGet(`/configurable-products/${encodedSku}/children`, true),
              magento.apiGet(`/configurable-products/${encodedSku}/options/all`, true),
            ]);
            const mappedConfig = mapMagentoConfigurableProduct(
              rawProduct,
              children,
              options,
              attributeLookup,
              magentoCfg.baseUrl,
            );
            if (mappedConfig) {
              configurableProducts.push(mappedConfig);
            }
          } catch (err) {
            if (signal?.aborted) {
              throw err;
            }
            const msg = err instanceof Error ? err.message : String(err);
            onLog(
              "warn",
              "ingest:configurable",
              `Skipped configurable metadata for SKU ${rawProduct.sku}: ${msg}`,
            );
          }
        }
      }

      summary.products = store.upsertMany(sandbox, systemCode, "products", simpleAndVariantProducts);
      summary.configurableProducts = store.upsertMany(
        sandbox,
        systemCode,
        "configurableProducts",
        configurableProducts,
      );
      onLog("info", "ingest:products", `Saved ${summary.products} products and ${summary.configurableProducts} configurable products to DaBus.`);

      if (entities.includes("inventory")) {
        onLog("info", "ingest:inventory", "Fetching Magento inventory sources & stock items...");
        const sourcesPage = await magento.apiGet("/inventory/sources?searchCriteria[pageSize]=100", true);
        if (sourcesPage?.items) {
          const mappedSources = sourcesPage.items.map(mapMagentoInventorySource).filter(Boolean);
          summary.inventorySources = store.upsertMany(sandbox, systemCode, "inventorySources", mappedSources);
        }

        const msiProbe = await magento.apiGet("/inventory/source-items?searchCriteria[pageSize]=1&searchCriteria[currentPage]=1", true);
        if (msiProbe?.items) {
          let rawMsiItems = [];
          if (targetCategoryCodes.length > 0) {
            for (let i = 0; i < ingestedSkus.length; i += 50) {
              const skuChunk = ingestedSkus.slice(i, i + 50);
              const chunkItems = await magento.fetchSearchPages("/inventory/source-items", {
                pageSize: magentoCfg.pageSize,
                filters: [{ field: "sku", value: skuChunk.join(","), conditionType: "in" }],
              });
              rawMsiItems.push(...chunkItems);
            }
          } else {
            rawMsiItems = await magento.fetchSearchPages("/inventory/source-items", {
              pageSize: magentoCfg.pageSize,
              maxPages,
            });
          }
          const mappedItems = rawMsiItems.map(mapMagentoInventorySourceItem).filter(Boolean);
          summary.inventorySourceItems = store.upsertMany(sandbox, systemCode, "inventorySourceItems", mappedItems);
        } else if (fallbackStockItems.length > 0) {
          summary.inventorySourceItems = store.upsertMany(
            sandbox,
            systemCode,
            "inventorySourceItems",
            fallbackStockItems,
          );
        }
      }
    } else if (entities.includes("inventory")) {
      const sourcesPage = await magento.apiGet("/inventory/sources?searchCriteria[pageSize]=100", true);
      if (sourcesPage?.items) {
        const mappedSources = sourcesPage.items.map(mapMagentoInventorySource).filter(Boolean);
        summary.inventorySources = store.upsertMany(sandbox, systemCode, "inventorySources", mappedSources);
      }

      const msiProbe = await magento.apiGet("/inventory/source-items?searchCriteria[pageSize]=1&searchCriteria[currentPage]=1", true);
      if (msiProbe?.items) {
        const rawMsiItems = await magento.fetchSearchPages("/inventory/source-items", {
          pageSize: magentoCfg.pageSize,
          maxPages,
        });
        const mappedItems = rawMsiItems.map(mapMagentoInventorySourceItem).filter(Boolean);
        summary.inventorySourceItems = store.upsertMany(sandbox, systemCode, "inventorySourceItems", mappedItems);
      }
    }

    const finishedAt = new Date().toISOString();
    store.updateSyncConfig({
      lastIngestAt: finishedAt,
      lastStatus: "success",
      lastSummary: { ...summary, startedAt, finishedAt },
      lastError: null,
    });
    onLog("info", "ingest", `Magento ingest completed (${summary.products} products, ${summary.inventorySourceItems} stock records).`);

    return { ok: true, startedAt, finishedAt, summary };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onLog("error", "ingest", `Magento ingest failed: ${message}`);
    store.updateSyncConfig({
      lastStatus: "error",
      lastError: message,
    });
    throw error;
  }
}
