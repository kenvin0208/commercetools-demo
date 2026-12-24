import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createDaBusServer } from "../src/server.mjs";
import { ingestFromMagento } from "../src/ingest.mjs";
import { MagentoClient } from "../src/magento-client.mjs";
import {
  buildProductPriceDrafts,
  prioritizeAttributes,
  syncDaBusToCommercetools,
} from "../src/ct-sync.mjs";
import {
  flattenMagentoCategories,
  mapMagentoAttribute,
  mapMagentoConfigurableProduct,
  mapMagentoProduct,
} from "../src/magento-mapper.mjs";

async function invokeHandler(handler, { method = "GET", url, headers = {}, body } = {}) {
  const payload = body === undefined
    ? ""
    : typeof body === "string"
      ? body
      : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: "127.0.0.1:4000", ...headers };

  let status = 200;
  let responseHeaders = {};
  let responseBody = "";
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const res = {
    writeHead(code, hdrs = {}) {
      status = code;
      responseHeaders = hdrs;
    },
    end(chunk = "") {
      responseBody += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      resolveDone();
    },
  };

  await handler(req, res);
  await done;

  return {
    status,
    headers: responseHeaders,
    json: responseBody ? JSON.parse(responseBody) : null,
  };
}

test("maps Magento attributes, categories, products, and configurable products to DaBus swagger schemas", () => {
  const attr = mapMagentoAttribute({
    attribute_id: 93,
    attribute_code: "color",
    frontend_input: "select",
    default_frontend_label: "Colour",
    options: [
      { label: " ", value: "" },
      { label: "Red", value: "49" },
    ],
  });
  assert.deepEqual(attr, {
    type: "select",
    code: "color",
    label: "Colour",
    options: [{ label: "Red", value: "49" }],
  });

  const categories = flattenMagentoCategories({
    id: 1,
    level: 0,
    children_data: [
      {
        id: 2,
        level: 1,
        name: "Default Category",
        position: 1,
        children_data: [
          { id: 10, level: 2, name: "Power Tools", position: 3, children_data: [] },
        ],
      },
    ],
  });
  assert.equal(categories.length, 2);
  assert.equal(categories[0].code, "2");
  assert.equal(categories[0].parent_code, null);
  assert.equal(categories[1].code, "10");
  assert.equal(categories[1].parent_code, "2");

  const product = mapMagentoProduct(
    {
      sku: "MIT-001",
      name: "Cordless Drill",
      type_id: "simple",
      price: 199.95,
      status: 1,
      visibility: 4,
      created_at: "2026-12-20 01:00:00",
      updated_at: "2026-12-21 02:30:00",
      extension_attributes: {
        stock_item: { qty: 14 },
        category_links: [{ category_id: "10" }],
      },
      custom_attributes: [
        { attribute_code: "special_price", value: "149.00" },
        { attribute_code: "description", value: "Heavy duty drill" },
      ],
      media_gallery_entries: [
        { media_type: "image", file: "/m/i/mit001.jpg", label: "Drill", types: ["image", "thumbnail"], disabled: false },
      ],
      tier_prices: [{ customer_group_id: 1, qty: 5, value: 179.5 }],
    },
    "https://au.mit.test",
  );

  assert.equal(product.sku, "MIT-001");
  assert.equal(product.price, 199.95);
  assert.equal(product.special_price, 149);
  assert.equal(product.qty, 14);
  assert.equal(product.updated_at, "2026-12-21T02:30:00.000Z");
  assert.equal(product.medias[0].base_uri, "https://au.mit.test/media/catalog/product");
  assert.equal(product.medias[0].path, "/m/i/mit001.jpg");
  assert.equal(product.values.category_ids, "10");

  const configurable = mapMagentoConfigurableProduct(
    { sku: "CFG-001", name: "Safety Boots", custom_attributes: [{ attribute_code: "description", value: "Boots" }] },
    [{ sku: "CFG-001-10", name: "Safety Boots Size 10", price: 120 }],
    [{ attribute_id: "93", label: "Colour" }],
    new Map([["93", attr], ["color", attr]]),
    "https://au.mit.test",
  );
  assert.equal(configurable.axis_attributes[0].code, "color");
  assert.equal(configurable.products[0].sku, "CFG-001-10");
});

test("DaBus server serves OAuth2, ingests from Magento, and handles delta search endpoints", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-test-"));
  const dataFile = path.join(tempDir, "store.json");

  const config = {
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: false,
    clientId: "test-client",
    clientSecret: "test-secret",
    magento: {
      baseUrl: "https://au.mit.test",
      storeCode: "default",
      token: "magento-token",
      adminUsername: "",
      adminPassword: "",
      allowInsecureTls: true,
      pageSize: 100,
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  };

  const magentoClient = new MagentoClient(config.magento);
  magentoClient.requestJson = async (fullPath) => {
    if (fullPath.includes("/products/attributes")) {
      return {
        status: 200,
        body: {
          items: [{ attribute_id: 1, attribute_code: "brand", frontend_input: "text", default_frontend_label: "Brand", options: [] }],
          total_count: 1,
        },
      };
    }
    if (fullPath.includes("/categories")) {
      return {
        status: 200,
        body: {
          id: 1,
          level: 0,
          children_data: [{ id: 5, level: 1, name: "Timber", position: 1, children_data: [] }],
        },
      };
    }
    if (fullPath.includes("/products?")) {
      return {
        status: 200,
        body: {
          items: [
            {
              sku: "SKU-A",
              name: "Pine Plank",
              type_id: "simple",
              price: 25.5,
              updated_at: "2026-12-22 10:00:00",
              extension_attributes: { stock_item: { qty: 30 } },
            },
            {
              sku: "SKU-B",
              name: "Oak Plank",
              type_id: "simple",
              price: 45,
              updated_at: "2026-12-20 10:00:00",
              extension_attributes: { stock_item: { qty: 12 } },
            },
          ],
          total_count: 2,
        },
      };
    }
    if (fullPath.includes("/inventory/")) {
      return { status: 404, body: { message: "Not found" } };
    }
    return { status: 200, body: {} };
  };

  const dabus = createDaBusServer(config);

  try {
    // Unauthorized request rejected when authDisabled=false
    const unauth = await invokeHandler(dabus.handler, { url: "/v1/mitre10/au/products" });
    assert.equal(unauth.status, 401);

    // OAuth2 client_credentials token
    const tokenRes = await invokeHandler(dabus.handler, {
      method: "POST",
      url: "/oauth2/token",
      headers: {
        authorization: `Basic ${Buffer.from("test-client:test-secret").toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    assert.equal(tokenRes.status, 200);
    const accessToken = tokenRes.json.access_token;
    assert.ok(accessToken);

    // Ingest from mocked Magento client
    const ingestResult = await ingestFromMagento({ config, store: dabus.store, mode: "full", magentoClient });
    assert.equal(ingestResult.summary.products, 2);
    assert.equal(ingestResult.summary.categories, 1);

    // Query products with delta[updatedFrom]
    const productsRes = await invokeHandler(dabus.handler, {
      url: "/v1/mitre10/au/products?delta[updatedFrom]=2026-12-21T00:00:00Z&delta[pageSize]=10",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(productsRes.status, 200);
    assert.equal(productsRes.json.products.length, 1);
    assert.equal(productsRes.json.products[0].sku, "SKU-A");

    // Fallback stock item created
    const stockRes = await invokeHandler(dabus.handler, {
      url: "/v1/mitre10/au/inventory-source/items",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(stockRes.status, 200);
    assert.equal(stockRes.json.inventory_source_items.length, 2);

    // Update sync schedule via admin endpoint
    const syncRes = await invokeHandler(dabus.handler, {
      method: "PUT",
      url: "/admin/sync/config",
      body: { enabled: false, intervalMinutes: 30 },
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.intervalMinutes, 30);

    // Multi-tenant config encrypts secrets and never exposes plaintext back
    const tenantPut = await invokeHandler(dabus.handler, {
      method: "PUT",
      url: "/api/tenants/project-b/config",
      body: {
        sandbox: "brandb",
        systemCode: "nz",
        magento: {
          baseUrl: "https://magento-b.example.com",
          token: "super-secret-token-9876",
        },
        commercetools: {
          currencyCode: "NZD",
          country: "NZ",
          locale: "en-NZ",
          clientId: "ct-client-b",
          clientSecret: "ct-secret-b-4321",
        },
      },
    });
    assert.equal(tenantPut.status, 200);
    assert.equal(tenantPut.json.magento.hasToken, true);
    assert.equal(tenantPut.json.magento.tokenPreview, "••••9876");
    assert.equal("token" in tenantPut.json.magento, false);
    assert.equal(tenantPut.json.commercetools.currencyCode, "NZD");

    const rawStored = fs.readFileSync(dataFile, "utf8");
    assert.equal(rawStored.includes("super-secret-token-9876"), false);
    assert.equal(rawStored.includes("ct-secret-b-4321"), false);
  } finally {
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("syncDaBusToCommercetools upserts product-type, categories, products, and inventory", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-ct-sync-"));
  const dataFile = path.join(tempDir, "store.json");
  const dabus = createDaBusServer({
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "c",
    clientSecret: "s",
    magento: { baseUrl: "https://au.mit.test", storeCode: "default", pageSize: 100 },
    commercetools: {
      projectKey: "namnx-011226",
      apiUrl: "https://api.ct.test",
      authUrl: "https://auth.ct.test",
      clientId: "ct-id",
      clientSecret: "ct-secret",
      currencyCode: "AUD",
      country: "AU",
      locale: "en-AU",
      productTypeKey: "mitre10-product",
      publishAutomatically: true,
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  });

  dabus.store.upsertMany("mitre10", "au", "attributes", [
    { type: "text", code: "brand", label: "Brand", options: [] },
  ]);
  dabus.store.upsertMany("mitre10", "au", "categories", [
    { code: "2", parent_code: null, name: "Tools", position: 1 },
  ]);
  dabus.store.upsertMany("mitre10", "au", "products", [
    {
      sku: "5348024",
      name: "Hammer Drill",
      price: 99.5,
      values: { category_ids: "2", brand: "Makita" },
      medias: [{ base_uri: "https://cdn.example.com", path: "/drill.jpg", label: "Drill" }],
    },
  ]);
  dabus.store.upsertMany("mitre10", "au", "inventorySourceItems", [
    { sku: "5348024", source_code: "default", quantity: 15, status: 1 },
  ]);

  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith("/oauth/token")) {
      return Response.json({ access_token: "ct-token", expires_in: 3600 });
    }
    requests.push({ url: String(url), method: init.method || "GET", body: init.body ? JSON.parse(String(init.body)) : null });
    if (init.method === "GET" || !init.method) {
      return Response.json({ message: "Not found" }, { status: 404 });
    }
    return Response.json({ id: "created-id", version: 1, attributes: [{ name: "brand" }, { name: "type_id" }, { name: "status" }, { name: "visibility" }, { name: "description" }, { name: "short_description" }, { name: "category_ids" }] }, { status: 201 });
  };

  try {
    const tenant = dabus.store.getTenant("namnx-011226");
    const result = await syncDaBusToCommercetools({ store: dabus.store, tenant, mode: "full" });
    assert.equal(result.summary.categoriesSynced, 1);
    assert.equal(result.summary.productsSynced, 1);
    assert.equal(result.summary.inventorySynced, 1);
    assert.equal(result.summary.failedCount, 0);

    const createdProductReq = requests.find((r) => r.method === "POST" && r.url.endsWith("/products"));
    assert.equal(createdProductReq.body.masterVariant.sku, "5348024");
    assert.equal(createdProductReq.body.masterVariant.prices[0].value.centAmount, 9950);
    assert.equal(createdProductReq.body.publish, true);
  } finally {
    globalThis.fetch = originalFetch;
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("supports category-filtered product/inventory ingest, CT sync, and tenant /categories API", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-cat-filter-"));
  const dataFile = path.join(tempDir, "store.json");
  const config = {
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "c",
    clientSecret: "s",
    magento: { baseUrl: "https://au.mit.test", storeCode: "default", token: "tok", pageSize: 100 },
    commercetools: {
      projectKey: "namnx-011226",
      apiUrl: "https://api.ct.test",
      authUrl: "https://auth.ct.test",
      clientId: "ct-id",
      clientSecret: "ct-secret",
      currencyCode: "AUD",
      country: "AU",
      locale: "en-AU",
      productTypeKey: "mitre10-product",
      publishAutomatically: true,
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  };
  const dabus = createDaBusServer(config);

  const magentoRequests = [];
  const magentoClient = new MagentoClient(config.magento);
  magentoClient.requestJson = async (fullPath) => {
    magentoRequests.push(fullPath);
    if (fullPath.includes("/categories")) {
      return {
        status: 200,
        body: {
          id: 1,
          level: 0,
          children_data: [
            {
              id: 10,
              level: 1,
              name: "Tools",
              position: 1,
              children_data: [
                { id: 12, level: 2, name: "Drills", position: 1, children_data: [] },
              ],
            },
            { id: 20, level: 1, name: "Paint", position: 2, children_data: [] },
          ],
        },
      };
    }
    if (fullPath.includes("/products?")) {
      return {
        status: 200,
        body: {
          items: [
            { sku: "DRILL-1", name: "Hammer Drill", type_id: "simple", price: 150, extension_attributes: { category_links: [{ category_id: "12" }], stock_item: { qty: 5 } } },
          ],
          total_count: 1,
        },
      };
    }
    if (fullPath.includes("/inventory/")) {
      return { status: 404, body: { message: "Not found" } };
    }
    return { status: 200, body: { items: [], total_count: 0 } };
  };

  try {
    const ingestRes = await ingestFromMagento({
      config,
      store: dabus.store,
      mode: "full",
      entities: ["categories", "products", "inventory"],
      categoryCodes: ["10"],
      includeSubcategories: true,
      magentoClient,
    });
    assert.deepEqual(ingestRes.summary.categoryCodes.sort(), ["10", "12"]);
    const prodReq = magentoRequests.find((u) => u.includes("/products?"));
    assert.ok(decodeURIComponent(prodReq).includes("category_id"));
    assert.ok(decodeURIComponent(prodReq).includes("10,12"));

    // Seed an extra product in another category (20) and check CT sync only syncs category 10 subtree
    dabus.store.upsertMany("mitre10", "au", "products", [
      { sku: "PAINT-1", name: "White Paint", price: 40, values: { category_ids: "20" } },
    ]);
    dabus.store.upsertMany("mitre10", "au", "inventorySourceItems", [
      { sku: "PAINT-1", source_code: "default", quantity: 9, status: 1 },
    ]);

    const catApi = await invokeHandler(dabus.handler, { url: "/api/tenants/namnx-011226/categories" });
    assert.equal(catApi.status, 200);
    assert.equal(catApi.json.categories.length, 3);
    assert.equal(catApi.json.categories.find((c) => c.code === "12").pathLabel, "Tools > Drills");

    const originalFetch = globalThis.fetch;
    const syncedProductSkus = [];
    const syncedInvKeys = [];
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).endsWith("/oauth/token")) {
        return Response.json({ access_token: "ct-token", expires_in: 3600 });
      }
      const method = init.method || "GET";
      if (method === "GET") return Response.json({ message: "Not found" }, { status: 404 });
      const body = JSON.parse(String(init.body));
      if (String(url).endsWith("/products")) syncedProductSkus.push(body.masterVariant.sku);
      if (String(url).endsWith("/inventory")) syncedInvKeys.push(body.sku);
      return Response.json({ id: "ct-id", version: 1, attributes: [{ name: "category_ids" }] }, { status: 201 });
    };

    try {
      const tenant = dabus.store.getTenant("namnx-011226");
      const ctRes = await syncDaBusToCommercetools({
        store: dabus.store,
        tenant,
        mode: "full",
        entities: ["categories", "products", "inventory"],
        categoryCodes: ["10"],
        includeSubcategories: true,
      });
      assert.deepEqual(syncedProductSkus, ["DRILL-1"]);
      assert.deepEqual(syncedInvKeys, ["DRILL-1"]);
      assert.equal(ctRes.summary.productsSynced, 1);
      assert.equal(ctRes.summary.inventorySynced, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  } finally {
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("tracks active sync logs and allows force-cancelling a stuck sync job", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-cancel-"));
  const dataFile = path.join(tempDir, "store.json");
  const dabus = createDaBusServer({
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "c",
    clientSecret: "s",
    magento: { baseUrl: "https://au.mit.test", storeCode: "default", token: "tok", pageSize: 100 },
    commercetools: {
      projectKey: "namnx-011226",
      apiUrl: "https://api.ct.test",
      authUrl: "https://auth.ct.test",
      clientId: "ct-id",
      clientSecret: "ct-secret",
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  });

  let releaseStuckRequest;
  const stuckClient = new MagentoClient({ baseUrl: "https://au.mit.test", storeCode: "default", token: "tok" });
  stuckClient.requestJson = () => new Promise((resolve) => {
    releaseStuckRequest = () => resolve({ status: 200, body: { items: [], total_count: 0 } });
  });

  try {
    const runningPromise = dabus.runTenantPipeline("namnx-011226", {
      action: "ingest",
      mode: "full",
      entities: ["attributes"],
      injectedMagentoClient: stuckClient,
    });

    await new Promise((r) => setTimeout(r, 20));
    const logsWhileRunning = await invokeHandler(dabus.handler, { url: "/api/tenants/namnx-011226/logs" });
    assert.equal(logsWhileRunning.status, 200);
    assert.equal(logsWhileRunning.json.activeRun.status, "running");
    assert.ok(logsWhileRunning.json.activeRun.logs.length > 0);

    const cancelRes = await invokeHandler(dabus.handler, {
      method: "POST",
      url: "/api/tenants/namnx-011226/sync/cancel",
      body: {},
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.cancelled, true);

    const logsAfterCancel = await invokeHandler(dabus.handler, { url: "/api/tenants/namnx-011226/logs" });
    assert.equal(logsAfterCancel.json.activeRun, null);
    assert.ok(logsAfterCancel.json.serverLogs.some((entry) => entry.message.includes("Force-cancelled")));

    releaseStuckRequest?.();
    await runningPromise;
  } finally {
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("encodes spaces as %20 instead of + in Magento OAuth1 search URLs", async () => {
  const client = new MagentoClient({
    baseUrl: "https://au.mit.test",
    storeCode: "default",
    consumerKey: "ck",
    consumerSecret: "cs",
    token: "tk",
    accessTokenSecret: "ts",
  });
  const requestedPaths = [];
  client.requestJson = async (fullPath) => {
    requestedPaths.push(fullPath);
    return { status: 200, body: { items: [], total_count: 0 } };
  };
  await client.fetchSearchPages("/products", { updatedFrom: "2026-12-23 07:52:31", pageSize: 10 });
  assert.equal(requestedPaths.length, 1);
  assert.ok(requestedPaths[0].includes("2026-12-23%2007%3A52%3A31"));
  assert.equal(requestedPaths[0].includes("+"), false);
});

test("ingestFromMagento skips failing configurable children (HTTP 500) without aborting", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-ingest-test-"));
  const dataFile = path.join(tmpDir, "store.json");
  const config = {
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "test-client",
    clientSecret: "test-secret",
    magento: {
      baseUrl: "https://au.mit.test",
      storeCode: "default",
      token: "magento-token",
      adminUsername: "",
      adminPassword: "",
      allowInsecureTls: true,
      pageSize: 100,
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  };
  const dabus = createDaBusServer(config);
  const magentoClient = new MagentoClient(config.magento);
  magentoClient.requestJson = async (fullPath) => {
    if (fullPath.includes("/products/attributes")) {
      return { status: 200, body: { items: [], total_count: 0 } };
    }
    if (fullPath.includes("/categories")) {
      return { status: 200, body: { id: 1, level: 0, children_data: [] } };
    }
    if (fullPath.includes("/configurable-products/7027824-C/children")) {
      return { status: 500, body: { message: "Internal Error" } };
    }
    if (fullPath.includes("/configurable-products/7027824-C/options/all")) {
      return { status: 200, body: [] };
    }
    if (fullPath.includes("/products?")) {
      return {
        status: 200,
        body: {
          items: [
            {
              sku: "7027824-C",
              name: "Broken Configurable",
              type_id: "configurable",
              price: 10,
              updated_at: "2026-12-23 08:00:00",
              extension_attributes: { stock_item: { qty: 0 } },
            },
            {
              sku: "SIMPLE-OK",
              name: "Healthy Simple Product",
              type_id: "simple",
              price: 25,
              updated_at: "2026-12-23 08:00:00",
              extension_attributes: { stock_item: { qty: 5 } },
            },
          ],
          total_count: 2,
        },
      };
    }
    if (fullPath.includes("/inventory/")) {
      return { status: 404, body: { message: "Not found" } };
    }
    return { status: 200, body: {} };
  };

  try {
    const logs = [];
    const { summary } = await ingestFromMagento({
      config,
      store: dabus.store,
      magentoClient,
      include: ["products"],
      mode: "full",
      onLog: (level, source, message) => logs.push({ level, source, message }),
    });

    assert.equal(summary.products, 2);
    assert.equal(summary.configurableProducts, 0);
    assert.ok(logs.some((l) => l.level === "warn" && l.message.includes("7027824-C")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("syncDaBusToCommercetools reconciles attribute type conflicts across existing CT product types", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-ct-conflict-"));
  const dataFile = path.join(tempDir, "store.json");
  const dabus = createDaBusServer({
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "c",
    clientSecret: "s",
    magento: { baseUrl: "https://au.mit.test", storeCode: "default", pageSize: 100 },
    commercetools: {
      projectKey: "namnx-011226",
      apiUrl: "https://api.ct.test",
      authUrl: "https://auth.ct.test",
      clientId: "ct-id",
      clientSecret: "ct-secret",
      currencyCode: "AUD",
      country: "AU",
      locale: "en-AU",
      productTypeKey: "mitre10-product",
      publishAutomatically: false,
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  });

  dabus.store.upsertMany("mitre10", "au", "attributes", [
    { type: "text", code: "size", label: "Size", options: [] },
    { type: "text", code: "search-color", label: "Color", options: [] },
    { type: "boolean", code: "featured", label: "Featured", options: [] },
  ]);
  dabus.store.upsertMany("mitre10", "au", "products", [
    {
      sku: "SKU-CONF",
      name: "Work Shirt",
      price: 49,
      values: { size: "XL", "search-color": "Blue", featured: "1" },
      medias: [],
    },
  ]);

  const originalFetch = globalThis.fetch;
  const postRequests = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || "GET";
    if (String(url).endsWith("/oauth/token")) {
      return Response.json({ access_token: "ct-token", expires_in: 3600 });
    }
    if (method === "GET" && String(url).includes("/product-types?limit=500")) {
      return Response.json({
        results: [
          {
            key: "furniture-and-decor",
            name: "Furniture and decor",
            attributes: [
              { name: "size", type: { name: "ltext" }, attributeConstraint: "None" },
              { name: "search-color", type: { name: "lenum", values: [] }, attributeConstraint: "None" },
            ],
          },
        ],
      });
    }
    if (method === "GET") {
      return Response.json({ message: "Not found" }, { status: 404 });
    }
    const body = init.body ? JSON.parse(String(init.body)) : null;
    postRequests.push({ url: String(url), body });
    if (String(url).endsWith("/product-types")) {
      return Response.json({ id: "pt-1", version: 1, attributes: body.attributes }, { status: 201 });
    }
    return Response.json({ id: "prod-1", version: 1 }, { status: 201 });
  };

  try {
    const tenant = dabus.store.getTenant("namnx-011226");
    const logs = [];
    const result = await syncDaBusToCommercetools({
      store: dabus.store,
      tenant,
      mode: "full",
      entities: ["attributes", "products"],
      onLog: (level, source, message) => logs.push({ level, source, message }),
    });

    assert.equal(result.summary.productsSynced, 1);
    assert.equal(result.summary.failedCount, 0);

    const ptReq = postRequests.find((r) => r.url.endsWith("/product-types"));
    const sizeDef = ptReq.body.attributes.find((a) => a.name === "size");
    assert.equal(sizeDef.type.name, "ltext");
    assert.equal(ptReq.body.attributes.some((a) => a.name === "search-color"), false);

    const prodReq = postRequests.find((r) => r.url.endsWith("/products"));
    const prodAttrs = Object.fromEntries(prodReq.body.masterVariant.attributes.map((a) => [a.name, a.value]));
    assert.deepEqual(prodAttrs.size, { "en-AU": "XL", "en-US": "XL" });
    assert.equal(prodAttrs.featured, true);
    assert.equal("search-color" in prodAttrs, false);
    assert.ok(logs.some((l) => l.level === "warn" && l.message.includes('Adapted attribute "size"')));
  } finally {
    globalThis.fetch = originalFetch;
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("syncDaBusToCommercetools assigns taxCategory and fallback checkout price when market differs", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-ct-tax-market-"));
  const dataFile = path.join(tempDir, "store.json");
  const dabus = createDaBusServer({
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "c",
    clientSecret: "s",
    magento: { baseUrl: "https://au.mit.test", storeCode: "default", pageSize: 100 },
    commercetools: {
      projectKey: "namnx-011226",
      apiUrl: "https://api.ct.test",
      authUrl: "https://auth.ct.test",
      clientId: "ct-id",
      clientSecret: "ct-secret",
      currencyCode: "AUD",
      country: "AU",
      locale: "en-AU",
      productTypeKey: "mitre10-product",
      publishAutomatically: true,
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  });

  dabus.store.upsertMany("mitre10", "au", "products", [
    {
      sku: "SKU-TAX",
      name: "Taxed Product",
      price: 13.95,
      values: {},
      medias: [],
    },
  ]);

  const originalFetch = globalThis.fetch;
  const postRequests = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || "GET";
    const urlStr = String(url);
    if (urlStr.endsWith("/oauth/token")) {
      return Response.json({ access_token: "ct-token", expires_in: 3600 });
    }
    if (method === "GET" && /\/namnx-011226\/?$/.test(urlStr)) {
      return Response.json({ key: "namnx-011226", countries: ["GB", "DE", "US"], currencies: ["EUR", "GBP", "USD"] });
    }
    if (method === "GET" && urlStr.includes("/tax-categories")) {
      return Response.json({ results: [{ id: "tax-std-id", key: "standard-tax", name: "Standard Tax" }] });
    }
    if (method === "GET") {
      return Response.json({ message: "Not found" }, { status: 404 });
    }
    const body = init.body ? JSON.parse(String(init.body)) : null;
    postRequests.push({ url: urlStr, body });
    return Response.json({ id: "created-id", version: 1, attributes: [] }, { status: 201 });
  };

  try {
    const tenant = dabus.store.getTenant("namnx-011226");
    const result = await syncDaBusToCommercetools({
      store: dabus.store,
      tenant,
      mode: "full",
      entities: ["products"],
    });

    assert.equal(result.summary.productsSynced, 1);
    assert.equal(result.summary.failedCount, 0);

    const prodReq = postRequests.find((r) => r.url.endsWith("/products"));
    assert.deepEqual(prodReq.body.taxCategory, { typeId: "tax-category", id: "tax-std-id" });
    assert.deepEqual(prodReq.body.masterVariant.prices, [
      { value: { currencyCode: "AUD", centAmount: 1395 }, country: "AU" },
      { value: { currencyCode: "USD", centAmount: 1395 }, country: "US" },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("/health reports codeHash, startedAt, and upToDate status", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-health-"));
  const dataFile = path.join(tempDir, "store.json");
  const dabus = createDaBusServer({
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "c",
    clientSecret: "s",
    magento: { baseUrl: "https://au.mit.test", storeCode: "default", pageSize: 100 },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  });

  try {
    const res = await invokeHandler(dabus.handler, { url: "/health" });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, "ok");
    assert.equal(res.json.codeHash, dabus.codeHash);
    assert.equal(res.json.diskCodeHash, dabus.codeHash);
    assert.equal(res.json.upToDate, true);
    assert.ok(Date.parse(res.json.startedAt) > 0);
  } finally {
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("prioritizeAttributes puts custom whitelist and default priority attributes ahead of generic ones", () => {
  const generic = Array.from({ length: 120 }, (_, idx) => ({ code: `extra_${idx}`, type: "text", label: `Extra ${idx}` }));
  const input = [
    ...generic,
    { code: "brand", type: "text", label: "Brand" },
    { code: "custom_badge", type: "text", label: "Custom Badge" },
    { code: "weight", type: "text", label: "Weight" },
  ];

  const ordered = prioritizeAttributes(input, ["custom_badge"]);
  assert.equal(ordered[0].code, "custom_badge");
  assert.equal(ordered[1].code, "brand");
  assert.equal(ordered[2].code, "weight");
  assert.equal(ordered[3].code, "extra_0");
  assert.equal(ordered.length, input.length);
});

test("buildProductPriceDrafts handles scheduled, open-ended, and expired Magento special_price", () => {
  const baseMarket = {
    currencyCode: "AUD",
    country: "AU",
    hasConfiguredMarket: false,
    fallbackCheckoutCurrency: "USD",
    fallbackCheckoutCountry: "US",
    nowMs: Date.parse("2026-12-24T00:00:00Z"),
  };

  // Scheduled active window -> keeps regular price + time-scoped promo price
  const scheduled = buildProductPriceDrafts(
    {
      price: 50,
      special_price: 39.95,
      special_from: "2026-12-20T00:00:00.000Z",
      special_to: "2026-12-30T23:59:59.000Z",
    },
    baseMarket,
  );
  assert.deepEqual(scheduled, [
    { value: { currencyCode: "AUD", centAmount: 5000 }, country: "AU" },
    { value: { currencyCode: "USD", centAmount: 5000 }, country: "US" },
    {
      value: { currencyCode: "AUD", centAmount: 3995 },
      country: "AU",
      validFrom: "2026-12-20T00:00:00.000Z",
      validUntil: "2026-12-30T23:59:59.000Z",
    },
    {
      value: { currencyCode: "USD", centAmount: 3995 },
      country: "US",
      validFrom: "2026-12-20T00:00:00.000Z",
      validUntil: "2026-12-30T23:59:59.000Z",
    },
  ]);

  // Open-ended active special price -> uses special price directly to avoid DuplicatePriceScope
  const openEnded = buildProductPriceDrafts({ price: 50, special_price: 35 }, baseMarket);
  assert.deepEqual(openEnded, [
    { value: { currencyCode: "AUD", centAmount: 3500 }, country: "AU" },
    { value: { currencyCode: "USD", centAmount: 3500 }, country: "US" },
  ]);

  // Expired promo -> falls back to regular price
  const expired = buildProductPriceDrafts(
    { price: 50, special_price: 25, special_to: "2026-12-23T00:00:00.000Z" },
    baseMarket,
  );
  assert.deepEqual(expired, [
    { value: { currencyCode: "AUD", centAmount: 5000 }, country: "AU" },
    { value: { currencyCode: "USD", centAmount: 5000 }, country: "US" },
  ]);
});

test("syncDaBusToCommercetools assigns categories when syncing products-only and updates existing product categories", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dabus-ct-prod-cats-"));
  const dataFile = path.join(tempDir, "store.json");
  const dabus = createDaBusServer({
    port: 4000,
    host: "127.0.0.1",
    sandbox: "mitre10",
    systemCode: "au",
    dataFile,
    authDisabled: true,
    clientId: "c",
    clientSecret: "s",
    magento: { baseUrl: "https://au.mit.test", storeCode: "default", pageSize: 100 },
    commercetools: {
      projectKey: "namnx-011226",
      apiUrl: "https://api.ct.test",
      authUrl: "https://auth.ct.test",
      clientId: "ct-id",
      clientSecret: "ct-secret",
      currencyCode: "AUD",
      country: "AU",
      locale: "en-AU",
      productTypeKey: "mitre10-product",
      publishAutomatically: true,
    },
    autoIngest: { enabled: false, intervalMinutes: 15 },
  });

  dabus.store.upsertMany("mitre10", "au", "products", [
    {
      sku: "NEW-SKU",
      name: "New Categorized Product",
      price: 20,
      values: { category_ids: "1081,7912,1081" },
      medias: [],
    },
    {
      sku: "EXISTING-SKU",
      name: "Existing Product Missing Category",
      price: 30,
      values: { category_ids: "1081" },
      medias: [],
    },
  ]);

  const originalFetch = globalThis.fetch;
  const postRequests = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || "GET";
    const urlStr = String(url);
    if (urlStr.endsWith("/oauth/token")) {
      return Response.json({ access_token: "ct-token", expires_in: 3600 });
    }
    if (method === "GET" && urlStr.includes("/categories?limit=500")) {
      return Response.json({
        total: 3,
        results: [
          { id: "ct-cat-1081", key: "cat-1081" },
          { id: "ct-cat-7912", key: "cat-7912" },
          { id: "ct-cat-old", key: "cat-9999" },
        ],
      });
    }
    if (method === "GET" && urlStr.endsWith("/products/key=EXISTING-SKU")) {
      return Response.json({
        id: "existing-prod-id",
        version: 3,
        masterData: {
          staged: {
            categories: [
              { typeId: "category", id: "ct-cat-old" },
              { typeId: "category", id: "manual-merch-cat" },
            ],
          },
        },
      });
    }
    if (method === "GET") {
      return Response.json({ message: "Not found" }, { status: 404 });
    }
    const body = init.body ? JSON.parse(String(init.body)) : null;
    postRequests.push({ url: urlStr, body });
    return Response.json({ id: "created-id", version: 1, attributes: [] }, { status: 201 });
  };

  try {
    const tenant = dabus.store.getTenant("namnx-011226");
    const result = await syncDaBusToCommercetools({
      store: dabus.store,
      tenant,
      mode: "full",
      entities: ["products"],
    });

    assert.equal(result.summary.productsSynced, 2);
    assert.equal(result.summary.failedCount, 0);

    const createReq = postRequests.find((r) => r.url.endsWith("/products"));
    assert.deepEqual(createReq.body.categories, [
      { typeId: "category", id: "ct-cat-1081" },
      { typeId: "category", id: "ct-cat-7912" },
    ]);

    const updateReq = postRequests.find((r) => r.url.endsWith("/products/key=EXISTING-SKU"));
    assert.deepEqual(
      updateReq.body.actions.filter((a) => a.action === "addToCategory"),
      [{ action: "addToCategory", category: { typeId: "category", id: "ct-cat-1081" } }],
    );
    assert.deepEqual(
      updateReq.body.actions.filter((a) => a.action === "removeFromCategory"),
      [{ action: "removeFromCategory", category: { typeId: "category", id: "ct-cat-old" } }],
    );
  } finally {
    globalThis.fetch = originalFetch;
    await dabus.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
