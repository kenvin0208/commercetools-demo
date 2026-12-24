import crypto from "node:crypto";
import { expandCategoryCodes, normalizeCategoryCodes, productMatchesCategories } from "./category-utils.mjs";

const tokenCache = new Map();

export function sanitizeKey(raw, fallbackPrefix = "item") {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleaned.length >= 2 && cleaned.length <= 256) {
    return cleaned;
  }
  const hash = crypto.createHash("sha1").update(String(raw ?? "")).digest("hex").slice(0, 12);
  return `${fallbackPrefix}-${hash}`;
}

export function slugify(text, fallback = "item") {
  const cleaned = String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleaned.length >= 2 && cleaned.length <= 256) {
    return cleaned;
  }
  return sanitizeKey(`${fallback}-${cleaned}`, fallback).toLowerCase();
}

async function fetchWithRetry(url, options, attempt = 0, { externalSignal = null, onLog = null } = {}) {
  if (externalSignal?.aborted) {
    throw new Error("Sync job was cancelled.");
  }
  const timeoutSignal = AbortSignal.timeout(30000);
  const signal = externalSignal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([timeoutSignal, externalSignal])
    : externalSignal || timeoutSignal;

  const response = await fetch(url, { ...options, signal });
  if ((response.status === 429 || response.status >= 500) && attempt < 4 && !externalSignal?.aborted) {
    await response.body?.cancel();
    const waitMs = Math.min(250 * 2 ** attempt, 4000) + Math.floor(Math.random() * 100);
    onLog?.("warn", "ct:retry", `Retrying ${options.method || "GET"} ${new URL(url).pathname} after HTTP ${response.status} (attempt ${attempt + 1})`);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return fetchWithRetry(url, options, attempt + 1, { externalSignal, onLog });
  }
  return response;
}

export class CommercetoolsClient {
  constructor(ctConfig) {
    this.projectKey = ctConfig.projectKey;
    this.apiUrl = ctConfig.apiUrl.replace(/\/+$/, "");
    this.authUrl = ctConfig.authUrl.replace(/\/+$/, "");
    this.clientId = ctConfig.clientId;
    this.clientSecret = ctConfig.clientSecret;
    this.signal = ctConfig.signal || null;
    this.onLog = ctConfig.onLog || null;
  }

  async getToken() {
    if (!this.projectKey || !this.apiUrl || !this.authUrl || !this.clientId || !this.clientSecret) {
      throw new Error("Missing commercetools credentials for this tenant.");
    }
    const cacheKey = `${this.authUrl}::${this.projectKey}::${this.clientId}`;
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }

    const auth = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
    const response = await fetchWithRetry(`${this.authUrl}/oauth/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
    }, 0, { externalSignal: this.signal, onLog: this.onLog });

    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.access_token) {
      throw new Error(`commercetools OAuth failed (${response.status}): ${data?.error_description || data?.error || "unknown error"}`);
    }

    tokenCache.set(cacheKey, {
      token: data.access_token,
      expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    });
    return data.access_token;
  }

  async request(method, path, body) {
    const token = await this.getToken();
    const url = `${this.apiUrl}/${encodeURIComponent(this.projectKey)}${path.startsWith("/") ? path : `/${path}`}`;
    const response = await fetchWithRetry(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }, 0, { externalSignal: this.signal, onLog: this.onLog });

    if (response.status === 404 && method === "GET") {
      return null;
    }

    const json = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = json?.errors?.[0]?.message || json?.message || `HTTP ${response.status}`;
      const error = new Error(detail);
      error.statusCode = response.status;
      error.ctBody = json;
      throw error;
    }
    return json;
  }
}

async function runPool(items, concurrency, worker) {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const currentIndex = index;
      index += 1;
      await worker(items[currentIndex], currentIndex);
    }
  });
  await Promise.all(workers);
}

function mapAttributeDefinition(attr) {
  const name = sanitizeKey(attr.code, "attr");
  const labelText = attr.label || attr.code;
  const base = {
    name,
    label: { "en-AU": labelText, "en-US": labelText, en: labelText },
    isRequired: false,
    isSearchable: true,
    attributeConstraint: "None",
  };

  if (attr.type === "boolean") {
    return { ...base, type: { name: "boolean" } };
  }
  return { ...base, type: { name: "text" } };
}

function parseBooleanAttributeValue(rawValue) {
  if (typeof rawValue === "boolean") return rawValue;
  const normalized = String(rawValue).trim().toLowerCase();
  if (["1", "true", "yes", "y"].includes(normalized)) return true;
  if (["0", "false", "no", "n"].includes(normalized)) return false;
  return undefined;
}

function buildAttributeValueMap(values = {}, attrTypesOrNames = new Set(), locale = "en-AU") {
  const attrTypeByName = attrTypesOrNames instanceof Map
    ? attrTypesOrNames
    : new Map([...attrTypesOrNames].map((name) => [name, "text"]));
  const attrs = [];
  for (const [rawKey, rawValue] of Object.entries(values)) {
    const name = sanitizeKey(rawKey, "attr");
    if (!attrTypeByName.has(name) || rawValue === undefined || rawValue === null || rawValue === "") {
      continue;
    }
    const typeName = attrTypeByName.get(name) || "text";
    if (typeName === "boolean") {
      const boolVal = parseBooleanAttributeValue(rawValue);
      if (boolVal !== undefined) {
        attrs.push({ name, value: boolVal });
      }
      continue;
    }
    if (typeName === "ltext") {
      const text = String(rawValue);
      attrs.push({
        name,
        value: locale && locale !== "en-US" ? { [locale]: text, "en-US": text } : { "en-US": text },
      });
      continue;
    }
    if (typeName === "text") {
      attrs.push({ name, value: String(rawValue) });
    }
  }
  return attrs;
}

export const DEFAULT_PRIORITY_ATTRIBUTE_CODES = [
  "brand",
  "manufacturer",
  "size",
  "colour",
  "color",
  "model_number",
  "gtin",
  "features",
  "feature_bullets",
  "weight",
  "width",
  "height",
  "depth",
  "special_price",
  "special_from_date",
  "special_to_date",
  "url_key",
  "meta_title",
  "meta_description",
  "tax_class_id",
  "country_of_manufacture",
  "cordless",
  "voltage",
  "battery_type",
  "fuel_type",
  "assembly_required",
  "manufacturer_warranty",
  "warranty",
];

export function prioritizeAttributes(dabusAttributes = [], customWhitelist = []) {
  const customOrder = new Map(
    (Array.isArray(customWhitelist) ? customWhitelist : [])
      .map((code) => String(code).trim())
      .filter(Boolean)
      .map((code, idx) => [code, idx]),
  );
  const defaultOrder = new Map(DEFAULT_PRIORITY_ATTRIBUTE_CODES.map((code, idx) => [code, idx]));

  return [...dabusAttributes]
    .map((attr, originalIndex) => ({ attr, originalIndex }))
    .sort((a, b) => {
      const codeA = String(a.attr?.code || "");
      const codeB = String(b.attr?.code || "");
      const aCustom = customOrder.has(codeA);
      const bCustom = customOrder.has(codeB);
      if (aCustom !== bCustom) return aCustom ? -1 : 1;
      if (aCustom && bCustom) return customOrder.get(codeA) - customOrder.get(codeB);

      const aDefault = defaultOrder.has(codeA);
      const bDefault = defaultOrder.has(codeB);
      if (aDefault !== bDefault) return aDefault ? -1 : 1;
      if (aDefault && bDefault) return defaultOrder.get(codeA) - defaultOrder.get(codeB);

      return a.originalIndex - b.originalIndex;
    })
    .map((entry) => entry.attr);
}

function buildPricePair(centAmount, {
  currencyCode,
  country,
  hasConfiguredMarket,
  fallbackCheckoutCurrency,
  fallbackCheckoutCountry,
  validFrom,
  validUntil,
}) {
  const validity = {
    ...(validFrom ? { validFrom } : {}),
    ...(validUntil ? { validUntil } : {}),
  };
  const primary = {
    value: { currencyCode, centAmount },
    country,
    ...validity,
  };
  if (!hasConfiguredMarket && fallbackCheckoutCurrency && fallbackCheckoutCountry) {
    return [
      primary,
      {
        value: { currencyCode: fallbackCheckoutCurrency, centAmount },
        country: fallbackCheckoutCountry,
        ...validity,
      },
    ];
  }
  return [primary];
}

export function buildProductPriceDrafts(prod, marketOpts) {
  const regularPriceNum = Number(prod.price) || 0;
  const regularCent = Math.max(0, Math.round(regularPriceNum * 100));
  const specialPriceNum = prod.special_price !== undefined && prod.special_price !== null
    ? Number(prod.special_price)
    : NaN;
  const hasDiscount = Number.isFinite(specialPriceNum) && specialPriceNum >= 0 && specialPriceNum < regularPriceNum;

  if (!hasDiscount) {
    return buildPricePair(regularCent, marketOpts);
  }

  const nowMs = Number.isFinite(marketOpts.nowMs) ? marketOpts.nowMs : Date.now();
  const specialFromMs = prod.special_from ? Date.parse(prod.special_from) : NaN;
  const specialToMs = prod.special_to ? Date.parse(prod.special_to) : NaN;
  if (Number.isFinite(specialToMs) && specialToMs <= nowMs) {
    return buildPricePair(regularCent, marketOpts);
  }

  const hasFrom = Number.isFinite(specialFromMs);
  const hasTo = Number.isFinite(specialToMs);
  const validWindow = (hasFrom || hasTo) && (!hasFrom || !hasTo || specialToMs > specialFromMs);
  const specialCent = Math.max(0, Math.round(specialPriceNum * 100));

  if (validWindow) {
    return [
      ...buildPricePair(regularCent, marketOpts),
      ...buildPricePair(specialCent, {
        ...marketOpts,
        validFrom: hasFrom ? new Date(specialFromMs).toISOString() : undefined,
        validUntil: hasTo ? new Date(specialToMs).toISOString() : undefined,
      }),
    ];
  }

  return buildPricePair(specialCent, marketOpts);
}

function reconcileProductTypeAttributes(desiredDefs, otherProductTypes = [], onLog = () => {}) {
  const projectAttrByName = new Map();
  for (const pt of otherProductTypes) {
    for (const attr of Array.isArray(pt?.attributes) ? pt.attributes : []) {
      if (attr?.name && !projectAttrByName.has(attr.name)) {
        projectAttrByName.set(attr.name, {
          attr,
          productTypeName: pt.name || pt.key || "existing product type",
        });
      }
    }
  }

  const compatibleTypeNames = new Set(["text", "ltext", "boolean"]);
  const reconciled = [];
  for (const def of desiredDefs) {
    const conflict = projectAttrByName.get(def.name);
    if (!conflict) {
      reconciled.push(def);
      continue;
    }
    const existingType = conflict.attr.type;
    const existingConstraint = conflict.attr.attributeConstraint || "None";
    const sameTypeAndConstraint =
      existingType?.name === def.type?.name && existingConstraint === (def.attributeConstraint || "None");
    if (sameTypeAndConstraint) {
      reconciled.push(def);
      continue;
    }
    if (compatibleTypeNames.has(existingType?.name)) {
      onLog(
        "warn",
        "ct:product-type",
        `Adapted attribute "${def.name}" to type "${existingType.name}" (${existingConstraint}) to match product type "${conflict.productTypeName}".`,
      );
      reconciled.push({
        ...def,
        type: existingType,
        attributeConstraint: existingConstraint,
      });
      continue;
    }
    onLog(
      "warn",
      "ct:product-type",
      `Skipped attribute "${def.name}" because product type "${conflict.productTypeName}" already defines it as "${existingType?.name || "unknown"}".`,
    );
  }
  return reconciled;
}

function extractImages(product) {
  const medias = Array.isArray(product.medias) ? product.medias : [];
  const images = [];
  for (const media of medias) {
    if (!media?.path) continue;
    const rawUrl = /^https?:\/\//i.test(media.path)
      ? media.path
      : media.base_uri
        ? `${media.base_uri.replace(/\/+$/, "")}/${media.path.replace(/^\/+/, "")}`
        : "";
    if (!/^https?:\/\//i.test(rawUrl)) continue;
    images.push({
      url: rawUrl,
      label: media.label || product.name || product.sku,
      dimensions: { w: 800, h: 800 },
    });
  }
  return images;
}

async function loadFromDaBus({
  store,
  tenant,
  collectionName,
  externalPath,
  deltaUpdatedFrom,
  maxPages = 0,
  categoryCodes = null,
  skus = null,
}) {
  if (tenant.dabus.mode === "external" && tenant.dabus.baseUrl) {
    const baseUrl = tenant.dabus.baseUrl.replace(/\/+$/, "");
    let token = "";
    if (tenant.dabus.oauthTokenUrl && tenant.dabus.clientId && tenant.dabus.clientSecret) {
      const tokenRes = await fetchWithRetry(tenant.dabus.oauthTokenUrl, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${tenant.dabus.clientId}:${tenant.dabus.clientSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
      });
      const tokenJson = await tokenRes.json().catch(() => null);
      if (!tokenRes.ok || !tokenJson?.access_token) {
        throw new Error(`DaBus external OAuth failed (${tokenRes.status})`);
      }
      token = tokenJson.access_token;
    }

    const categorySet = categoryCodes instanceof Set && categoryCodes.size > 0
      ? categoryCodes
      : Array.isArray(categoryCodes) && categoryCodes.length > 0
        ? new Set(categoryCodes.map(String))
        : null;
    const skuSet = skus instanceof Set && skus.size > 0
      ? skus
      : Array.isArray(skus) && skus.length > 0
        ? new Set(skus.map(String))
        : null;
    const maxMatchedItems = maxPages > 0 ? maxPages * 100 : 0;

    const all = [];
    let pageNumber = 1;
    while (true) {
      if (maxPages > 0 && !categorySet && !skuSet && pageNumber > maxPages) break;
      const params = new URLSearchParams();
      params.set("delta[pageNumber]", String(pageNumber));
      params.set("delta[pageSize]", "100");
      if (deltaUpdatedFrom) params.set("delta[updatedFrom]", deltaUpdatedFrom);
      const res = await fetchWithRetry(
        `${baseUrl}/v1/${encodeURIComponent(tenant.sandbox)}/${encodeURIComponent(tenant.systemCode)}/${externalPath}?${params.toString()}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(`DaBus API ${externalPath} failed (${res.status})`);
      }
      const list = Object.values(body || {}).find((val) => Array.isArray(val)) || [];
      for (const item of list) {
        if (categorySet && collectionName === "products" && !productMatchesCategories(item, categorySet)) {
          continue;
        }
        if (skuSet && item?.sku && !skuSet.has(String(item.sku))) {
          continue;
        }
        all.push(item);
        if (maxMatchedItems > 0 && all.length >= maxMatchedItems) {
          return all;
        }
      }
      if (list.length < 100) break;
      pageNumber += 1;
    }
    return all;
  }

  const all = [];
  let pageNumber = 1;
  while (true) {
    if (maxPages > 0 && pageNumber > maxPages) break;
    const res = store.search(tenant.sandbox, tenant.systemCode, collectionName, {
      updatedFrom: deltaUpdatedFrom,
      pageNumber,
      pageSize: 100,
      ...(categoryCodes ? { categoryCodes } : {}),
      ...(skus ? { skus } : {}),
    });
    const list = Object.values(res.payload)[0] || [];
    all.push(...list);
    if (all.length >= res.total || list.length < 100) break;
    pageNumber += 1;
  }
  return all;
}

/**
 * Syncs DaBus canonical data (attributes -> categories -> products -> inventory)
 * into a commercetools project with retry and per-SKU error tracking.
 */
export async function syncDaBusToCommercetools({
  store,
  tenant,
  mode = "delta",
  entities = ["categories", "attributes", "products", "inventory"],
  maxPages = 0,
  categoryCodes = [],
  includeSubcategories = true,
  onlySkus = null,
  signal = null,
  onLog = () => {},
}) {
  const ct = new CommercetoolsClient({
    projectKey: tenant.projectKey,
    apiUrl: tenant.commercetools.apiUrl,
    authUrl: tenant.commercetools.authUrl,
    clientId: tenant.commercetools.clientId,
    clientSecret: tenant.commercetools.clientSecret,
    signal,
    onLog,
  });

  const locale = tenant.commercetools.locale || "en-AU";
  const currencyCode = tenant.commercetools.currencyCode || "AUD";
  const country = tenant.commercetools.country || "AU";
  const productTypeKey = tenant.commercetools.productTypeKey || "mitre10-product";
  const effectiveCtSince = tenant.schedule.lastProductCtSyncAt || null;
  const deltaUpdatedFrom = mode === "delta" ? effectiveCtSince : undefined;

    const requestedCategoryCodes = normalizeCategoryCodes(categoryCodes);

  let projectSettings = null;
  try {
    projectSettings = await ct.request("GET", "");
  } catch {
    // Ignore when mocked or without project read scope
  }
  const projectCurrencies = Array.isArray(projectSettings?.currencies) ? projectSettings.currencies : [];
  const projectCountries = Array.isArray(projectSettings?.countries) ? projectSettings.countries : [];
  const hasConfiguredMarket =
    projectCurrencies.length === 0 ||
    projectCountries.length === 0 ||
    (projectCurrencies.includes(currencyCode) && projectCountries.includes(country));
  const fallbackCheckoutCurrency = projectCurrencies.includes("USD") ? "USD" : projectCurrencies[0];
  const fallbackCheckoutCountry = projectCountries.includes("US") ? "US" : projectCountries[0];

  const summary = {
    mode,
    productTypeKey,
    categoryCodes: requestedCategoryCodes,
    categoriesSynced: 0,
    attributesEnsured: 0,
    productsSynced: 0,
    inventorySynced: 0,
    failedCount: 0,
  };
  const errors = [];
  onLog("info", "ct:init", `Starting commercetools sync (${mode}) to ${tenant.projectKey}`);

  // 1. Ensure ProductType & Attributes
  const dabusAttributes = entities.includes("attributes") || entities.includes("products")
    ? await loadFromDaBus({ store, tenant, collectionName: "attributes", externalPath: "attributes" })
    : [];

  onLog("info", "ct:product-type", `Ensuring product-type "${productTypeKey}" (${dabusAttributes.length} attributes)...`);
  let productType = await ct.request("GET", `/product-types/key=${encodeURIComponent(productTypeKey)}`);
  const baseAttrDefs = [
    { code: "type_id", label: "Magento Type", type: "text" },
    { code: "status", label: "Status", type: "text" },
    { code: "visibility", label: "Visibility", type: "text" },
    { code: "description", label: "Description", type: "text" },
    { code: "short_description", label: "Short Description", type: "text" },
    { code: "category_ids", label: "Category IDs", type: "text" },
  ];
  const prioritizedAttributes = prioritizeAttributes(
    dabusAttributes,
    tenant.commercetools?.attributeWhitelist || [],
  );
  const rawDesiredDefs = [...baseAttrDefs, ...prioritizedAttributes]
    .map(mapAttributeDefinition)
    .filter((def, idx, arr) => arr.findIndex((item) => item.name === def.name) === idx)
    .slice(0, 100);

  let otherProductTypes = [];
  try {
    const ptPage = await ct.request("GET", "/product-types?limit=500");
    if (Array.isArray(ptPage?.results)) {
      otherProductTypes = ptPage.results.filter((pt) => pt?.key !== productTypeKey);
    }
  } catch {
    // Proceed without cross-type inspection if listing product types fails
  }
  const desiredDefs = reconcileProductTypeAttributes(rawDesiredDefs, otherProductTypes, onLog);

  if (!productType) {
    productType = await ct.request("POST", "/product-types", {
      key: productTypeKey,
      name: `DaBus Product Type (${tenant.sandbox})`,
      description: "Managed by DaBus Sync Engine",
      attributes: desiredDefs,
    });
    summary.attributesEnsured = desiredDefs.length;
  } else {
    const existingNames = new Set((productType.attributes || []).map((a) => a.name));
    const missing = desiredDefs.filter((def) => !existingNames.has(def.name));
    if (missing.length > 0) {
      productType = await ct.request("POST", `/product-types/key=${encodeURIComponent(productTypeKey)}`, {
        version: productType.version,
        actions: missing.map((attribute) => ({ action: "addAttributeDefinition", attribute })),
      });
    }
    summary.attributesEnsured = (productType.attributes || []).length;
  }

  const definedAttributeTypes = new Map(
    (productType.attributes || []).map((a) => [a.name, a.type?.name || "text"]),
  );

  // 2. Sync Categories (parents before children)
  const categoryIdByCode = new Map();
  let dabusCategories = [];
  if (entities.includes("categories") || requestedCategoryCodes.length > 0) {
    dabusCategories = await loadFromDaBus({
      store,
      tenant,
      collectionName: "categories",
      externalPath: "categories",
    });
  }

  const expandedCategoryCodes = requestedCategoryCodes.length > 0
    ? expandCategoryCodes(requestedCategoryCodes, dabusCategories, includeSubcategories)
    : [];
  const targetCategorySet = expandedCategoryCodes.length > 0 ? new Set(expandedCategoryCodes) : null;
  if (expandedCategoryCodes.length > 0) {
    summary.categoryCodes = expandedCategoryCodes;
  }

  // Bulk-load existing CT categories (if supported) so we avoid 1-by-1 GETs and skip unchanged categories
  const existingCtCategoriesByKey = new Map();
  if (entities.includes("categories") || entities.includes("products")) {
    try {
      let offset = 0;
      while (offset < 10000) {
        const page = await ct.request("GET", `/categories?limit=500&offset=${offset}`);
        const results = Array.isArray(page?.results) ? page.results : [];
        for (const cat of results) {
          if (cat?.key && cat?.id) {
            existingCtCategoriesByKey.set(cat.key, cat);
          }
        }
        if (results.length < 500 || existingCtCategoriesByKey.size >= (page?.total ?? results.length)) {
          break;
        }
        offset += 500;
      }
    } catch {
      // Fall back to per-category lookup if bulk listing fails
    }
    for (const [catKey, found] of existingCtCategoriesByKey.entries()) {
      if (found?.id && catKey.startsWith("cat-")) {
        categoryIdByCode.set(catKey.slice(4), found.id);
      }
    }
    for (const cat of dabusCategories) {
      const catKey = sanitizeKey(`cat-${cat.code}`, "cat");
      const found = existingCtCategoriesByKey.get(catKey);
      if (found?.id) {
        categoryIdByCode.set(cat.code, found.id);
      }
    }
  }

  if (entities.includes("categories")) {
    let categoriesToSync = dabusCategories;
    if (targetCategorySet) {
      const catByCode = new Map(dabusCategories.map((c) => [String(c.code), c]));
      const neededCodes = new Set(targetCategorySet);
      for (const code of [...neededCodes]) {
        let parentCode = catByCode.get(String(code))?.parent_code;
        let guard = 0;
        while (parentCode && guard < 20 && !neededCodes.has(String(parentCode))) {
          neededCodes.add(String(parentCode));
          parentCode = catByCode.get(String(parentCode))?.parent_code;
          guard += 1;
        }
      }
      categoriesToSync = dabusCategories.filter((c) => neededCodes.has(String(c.code)));
    }

    onLog("info", "ct:categories", `Syncing ${categoriesToSync.length} categories to commercetools...`);
    const pending = [...categoriesToSync];
    const resolvedCodes = new Set();
    let safety = 0;

    while (pending.length > 0 && safety < 20) {
      if (signal?.aborted) {
        throw new Error("Sync job was cancelled.");
      }
      safety += 1;
      const batch = [];
      const remaining = [];
      for (const cat of pending) {
        if (!cat.parent_code || resolvedCodes.has(cat.parent_code) || !categoriesToSync.some((c) => c.code === cat.parent_code)) {
          batch.push(cat);
        } else {
          remaining.push(cat);
        }
      }

      const toProcess = batch.length > 0 ? batch : remaining.splice(0, remaining.length);
      // Use concurrency 1 for category mutations to prevent commercetools category-tree lock errors
      await runPool(toProcess, 1, async (cat) => {
        if (signal?.aborted) {
          throw new Error("Sync job was cancelled.");
        }
        const catKey = sanitizeKey(`cat-${cat.code}`, "cat");
        try {
          const existing = existingCtCategoriesByKey.get(catKey)
            ?? await ct.request("GET", `/categories/key=${encodeURIComponent(catKey)}`);
          const targetName = cat.name || cat.code;
          const nameObj = { [locale]: targetName, "en-US": targetName };
          const parentKey = cat.parent_code ? sanitizeKey(`cat-${cat.parent_code}`, "cat") : null;
          if (!existing) {
            const created = await ct.request("POST", "/categories", {
              key: catKey,
              name: nameObj,
              slug: { [locale]: slugify(`${targetName}-${cat.code}`, "cat") },
              ...(parentKey && categoryIdByCode.has(cat.parent_code)
                ? { parent: { typeId: "category", id: categoryIdByCode.get(cat.parent_code) } }
                : {}),
              orderHint: String(Math.max(0, Math.min(1, (Number(cat.position) || 0) / 10000))),
            });
            categoryIdByCode.set(cat.code, created.id);
            existingCtCategoriesByKey.set(catKey, created);
            summary.categoriesSynced += 1;
          } else {
            categoryIdByCode.set(cat.code, existing.id);
            if (existing.name?.[locale] !== targetName) {
              const updated = await ct.request("POST", `/categories/key=${encodeURIComponent(catKey)}`, {
                version: existing.version,
                actions: [{ action: "changeName", name: nameObj }],
              });
              categoryIdByCode.set(cat.code, updated.id);
              existingCtCategoriesByKey.set(catKey, updated);
            }
            summary.categoriesSynced += 1;
          }
          resolvedCodes.add(cat.code);
        } catch (error) {
          errors.push({
            entity: "category",
            key: cat.code,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      });

      pending.length = 0;
      pending.push(...remaining);
    }
  }

  // 3. Sync Products
  let matchedSkus = null;
  if (entities.includes("products")) {
    let resolvedTaxCategoryId = null;
    try {
      const taxCats = await ct.request("GET", "/tax-categories?limit=20");
      const results = Array.isArray(taxCats?.results) ? taxCats.results : [];
      const chosenTaxCat = results.find((tc) => tc?.key === "standard-tax") || results[0];
      if (chosenTaxCat?.id) {
        resolvedTaxCategoryId = chosenTaxCat.id;
      } else if (Array.isArray(taxCats?.results)) {
        const createdTaxCat = await ct.request("POST", "/tax-categories", {
          key: "standard-tax",
          name: "Standard Tax Category",
          rates: [{ name: "Standard", amount: 0, includedInPrice: true, country: fallbackCheckoutCountry || country }],
        });
        resolvedTaxCategoryId = createdTaxCat?.id || null;
      }
    } catch {
      // Proceed without taxCategory if tax-categories endpoints are unavailable
    }

    if (!hasConfiguredMarket && fallbackCheckoutCurrency && fallbackCheckoutCountry) {
      onLog(
        "warn",
        "ct:products",
        `Configured market ${currencyCode}/${country} is not enabled on project ${tenant.projectKey} (${projectCurrencies.join(",")}/${projectCountries.join(",")}); adding fallback ${fallbackCheckoutCurrency}/${fallbackCheckoutCountry} price for checkout.`,
      );
    }

    let dabusProducts = await loadFromDaBus({
      store,
      tenant,
      collectionName: "products",
      externalPath: "products",
      deltaUpdatedFrom,
      maxPages,
      categoryCodes: targetCategorySet,
    });

    if (Array.isArray(onlySkus) && onlySkus.length > 0) {
      const targetSet = new Set(onlySkus);
      dabusProducts = dabusProducts.filter((p) => targetSet.has(p.sku));
    }

    if (targetCategorySet) {
      matchedSkus = new Set(dabusProducts.map((p) => String(p.sku)));
    }
    onLog("info", "ct:products", `Syncing ${dabusProducts.length} products to commercetools...`);

    let processedProducts = 0;
    await runPool(dabusProducts, 4, async (prod) => {
      if (signal?.aborted) {
        throw new Error("Sync job was cancelled.");
      }
      const productKey = sanitizeKey(prod.sku, "prod");
      try {
        const existing = await ct.request("GET", `/products/key=${encodeURIComponent(productKey)}`);
        const localizedName = { [locale]: prod.name || prod.sku, "en-US": prod.name || prod.sku };
        const productSlug = slugify(`${prod.name || "product"}-${prod.sku}`, "prod");
        const localizedSlug = { [locale]: productSlug, "en-US": productSlug };
        const descriptionText = prod.values?.description || prod.values?.short_description || "";
        const localizedDesc = descriptionText
          ? { [locale]: descriptionText, "en-US": descriptionText }
          : undefined;
        const prices = buildProductPriceDrafts(prod, {
          currencyCode,
          country,
          hasConfiguredMarket,
          fallbackCheckoutCurrency,
          fallbackCheckoutCountry,
        });
        const images = extractImages(prod);
        const attributes = buildAttributeValueMap(prod.values, definedAttributeTypes, locale);

        const seenCatIds = new Set();
        const categoryRefs = String(prod.values?.category_ids || "")
          .split(",")
          .map((c) => c.trim())
          .filter((c) => categoryIdByCode.has(c))
          .map((c) => categoryIdByCode.get(c))
          .filter((id) => {
            if (!id || seenCatIds.has(id)) return false;
            seenCatIds.add(id);
            return true;
          })
          .map((id) => ({ typeId: "category", id }));

        if (!existing) {
          await ct.request("POST", "/products", {
            key: productKey,
            productType: { typeId: "product-type", id: productType.id },
            ...(resolvedTaxCategoryId ? { taxCategory: { typeId: "tax-category", id: resolvedTaxCategoryId } } : {}),
            name: localizedName,
            slug: localizedSlug,
            ...(localizedDesc ? { description: localizedDesc } : {}),
            ...(categoryRefs.length > 0 ? { categories: categoryRefs } : {}),
            masterVariant: {
              sku: prod.sku,
              prices,
              ...(images.length > 0 ? { images } : {}),
              ...(attributes.length > 0 ? { attributes } : {}),
            },
            publish: Boolean(tenant.commercetools.publishAutomatically),
          });
        } else {
          const existingCats =
            existing.masterData?.staged?.categories ||
            existing.masterData?.current?.categories ||
            [];
          const existingCatIds = new Set(existingCats.map((c) => c?.id).filter(Boolean));
          const desiredCatIds = new Set(categoryRefs.map((ref) => ref.id));
          const managedCatIds = new Set(categoryIdByCode.values());
          const addCategoryActions = categoryRefs
            .filter((ref) => !existingCatIds.has(ref.id))
            .map((category) => ({ action: "addToCategory", category }));
          const removeCategoryActions = categoryIdByCode.size > 0
            ? [...existingCatIds]
                .filter((id) => managedCatIds.has(id) && !desiredCatIds.has(id))
                .map((id) => ({ action: "removeFromCategory", category: { typeId: "category", id } }))
            : [];

          const actions = [
            { action: "changeName", name: localizedName },
            { action: "changeSlug", slug: localizedSlug },
            ...(localizedDesc ? [{ action: "setDescription", description: localizedDesc }] : []),
            ...(resolvedTaxCategoryId && existing.taxCategory?.id !== resolvedTaxCategoryId
              ? [{ action: "setTaxCategory", taxCategory: { typeId: "tax-category", id: resolvedTaxCategoryId } }]
              : []),
            ...removeCategoryActions,
            ...addCategoryActions,
            { action: "setPrices", variantId: 1, prices },
            ...attributes.map((attr) => ({
              action: "setAttribute",
              variantId: 1,
              name: attr.name,
              value: attr.value,
            })),
            ...(tenant.commercetools.publishAutomatically ? [{ action: "publish", scope: "All" }] : []),
          ];
          await ct.request("POST", `/products/key=${encodeURIComponent(productKey)}`, {
            version: existing.version,
            actions,
          });
        }
        summary.productsSynced += 1;
        processedProducts += 1;
        if (processedProducts % 25 === 0) {
          onLog("info", "ct:products", `Synced ${processedProducts}/${dabusProducts.length} products...`);
        }
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        onLog("error", "ct:products", `SKU ${prod.sku}: ${errMsg}`);
        errors.push({
          entity: "product",
          key: prod.sku,
          message: errMsg,
        });
      }
    });
  }

  // 4. Sync Inventory
  if (entities.includes("inventory")) {
    if (!matchedSkus && targetCategorySet) {
      const matchingProducts = await loadFromDaBus({
        store,
        tenant,
        collectionName: "products",
        externalPath: "products",
        deltaUpdatedFrom,
        maxPages,
        categoryCodes: targetCategorySet,
      });
      matchedSkus = new Set(matchingProducts.map((p) => String(p.sku)));
    }

    let stockItems = [];
    if (!matchedSkus || matchedSkus.size > 0) {
      stockItems = await loadFromDaBus({
        store,
        tenant,
        collectionName: "inventorySourceItems",
        externalPath: "inventory-source/items",
        deltaUpdatedFrom,
        maxPages: matchedSkus ? 0 : maxPages,
        skus: matchedSkus,
      });
    }
    if (Array.isArray(onlySkus) && onlySkus.length > 0) {
      const targetSet = new Set(onlySkus);
      stockItems = stockItems.filter((item) => targetSet.has(item.sku));
    }

    onLog("info", "ct:inventory", `Syncing ${stockItems.length} inventory records to commercetools...`);
    await runPool(stockItems, 4, async (item) => {
      if (signal?.aborted) {
        throw new Error("Sync job was cancelled.");
      }
      const key = sanitizeKey(`inv-${item.source_code}-${item.sku}`, "inv");
      try {
        const existing = await ct.request("GET", `/inventory/key=${encodeURIComponent(key)}`);
        const qty = Math.max(0, Math.round(Number(item.quantity) || 0));
        if (!existing) {
          await ct.request("POST", "/inventory", {
            key,
            sku: item.sku,
            quantityOnStock: qty,
          });
        } else {
          await ct.request("POST", `/inventory/key=${encodeURIComponent(key)}`, {
            version: existing.version,
            actions: [{ action: "changeQuantity", quantity: qty }],
          });
        }
        summary.inventorySynced += 1;
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        onLog("error", "ct:inventory", `Inventory SKU ${item.sku}: ${errMsg}`);
        errors.push({
          entity: "inventory",
          key: item.sku,
          message: errMsg,
        });
      }
    });
  }

  summary.failedCount = errors.length;
  onLog(
    errors.length > 0 ? "warn" : "info",
    "ct:done",
    `commercetools sync completed: ${summary.categoriesSynced} categories, ${summary.productsSynced} products, ${summary.inventorySynced} inventory, ${errors.length} errors.`,
  );
  return { summary, errors };
}
