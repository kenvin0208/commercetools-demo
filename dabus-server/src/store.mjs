import fs from "node:fs";
import path from "node:path";
import { decryptSecret, encryptSecret, loadOrCreateMasterKey, maskSecret } from "./crypto.mjs";

const COLLECTIONS = {
  attributes: { keyField: "code", wrapper: "attributes" },
  categories: { keyField: "code", wrapper: "categories" },
  products: { keyField: "sku", wrapper: "products" },
  configurableProducts: { keyField: "sku", wrapper: "configurableProducts" },
  inventorySources: { keyField: "code", wrapper: "inventory_sources" },
  inventorySourceItems: {
    keyField: (item) => `${item.source_code}::${item.sku}`,
    wrapper: "inventory_source_items",
  },
};

function createEmptyInstanceData() {
  return {
    attributes: {},
    categories: {},
    products: {},
    configurableProducts: {},
    inventorySources: {},
    inventorySourceItems: {},
  };
}

function defaultState(defaultConfig) {
  return {
    instances: {},
    tenants: {},
    syncRuns: [],
    syncConfig: {
      enabled: Boolean(defaultConfig?.autoIngest?.enabled),
      intervalMinutes: defaultConfig?.autoIngest?.intervalMinutes || 15,
      lastIngestAt: null,
      lastStatus: "idle",
      lastSummary: null,
      lastError: null,
    },
  };
}

export class DaBusStore {
  constructor(filePath, defaultConfig) {
    this.filePath = filePath;
    this.defaultConfig = defaultConfig || {};
    this.masterKey = loadOrCreateMasterKey(filePath, defaultConfig?.encryptionKey);
    this.state = defaultState(defaultConfig);
    this.load();
  }

  load() {
    if (!fs.existsSync(this.filePath)) return;
    const raw = fs.readFileSync(this.filePath, "utf8").trim();
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      this.state = {
        instances: parsed.instances && typeof parsed.instances === "object" ? parsed.instances : {},
        tenants: parsed.tenants && typeof parsed.tenants === "object" ? parsed.tenants : {},
        syncRuns: Array.isArray(parsed.syncRuns) ? parsed.syncRuns : [],
        syncConfig: {
          ...this.state.syncConfig,
          ...(parsed.syncConfig && typeof parsed.syncConfig === "object" ? parsed.syncConfig : {}),
        },
      };
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.state, null, 2), "utf8");
    fs.renameSync(tempPath, this.filePath);
  }

  instanceKey(sandbox, systemCode) {
    return `${sandbox}/${systemCode}`;
  }

  ensureInstance(sandbox, systemCode) {
    const key = this.instanceKey(sandbox, systemCode);
    if (!this.state.instances[key]) {
      this.state.instances[key] = createEmptyInstanceData();
    }
    return this.state.instances[key];
  }

  itemKey(collectionName, record) {
    const def = COLLECTIONS[collectionName];
    if (!def) throw new Error(`Unknown collection: ${collectionName}`);
    return typeof def.keyField === "function" ? def.keyField(record) : record[def.keyField];
  }

  upsertMany(sandbox, systemCode, collectionName, records) {
    const instance = this.ensureInstance(sandbox, systemCode);
    const bucket = instance[collectionName];
    const now = new Date().toISOString();
    let count = 0;

    for (const record of records) {
      const key = this.itemKey(collectionName, record);
      if (!key) continue;
      const existing = bucket[key];
      bucket[key] = {
        ...record,
        created_at: record.created_at || existing?.created_at || now,
        updated_at: record.updated_at || now,
      };
      count += 1;
    }

    this.save();
    return count;
  }

  upsertOne(sandbox, systemCode, collectionName, record, explicitKey) {
    const instance = this.ensureInstance(sandbox, systemCode);
    const bucket = instance[collectionName];
    const key = explicitKey || this.itemKey(collectionName, record);
    if (!key) throw new Error(`Missing key for ${collectionName}`);
    const now = new Date().toISOString();
    const existing = bucket[key];
    const saved = {
      ...record,
      created_at: record.created_at || existing?.created_at || now,
      updated_at: record.updated_at || now,
    };
    bucket[key] = saved;
    this.save();
    return saved;
  }

  getOne(sandbox, systemCode, collectionName, key) {
    const instance = this.ensureInstance(sandbox, systemCode);
    return instance[collectionName][key] ?? null;
  }

  listAll(sandbox, systemCode, collectionName) {
    const instance = this.ensureInstance(sandbox, systemCode);
    return Object.values(instance[collectionName]);
  }

  search(sandbox, systemCode, collectionName, delta = {}) {
    const instance = this.ensureInstance(sandbox, systemCode);
    const allItems = Object.values(instance[collectionName]);

    const updatedFromMs = delta.updatedFrom ? Date.parse(delta.updatedFrom) : NaN;
    const updatedToMs = delta.updatedTo ? Date.parse(delta.updatedTo) : NaN;
    const categorySet = Array.isArray(delta.categoryCodes) && delta.categoryCodes.length > 0
      ? new Set(delta.categoryCodes.map(String))
      : delta.categoryCodes instanceof Set && delta.categoryCodes.size > 0
        ? delta.categoryCodes
        : null;
    const skuSet = Array.isArray(delta.skus) && delta.skus.length > 0
      ? new Set(delta.skus.map(String))
      : delta.skus instanceof Set && delta.skus.size > 0
        ? delta.skus
        : null;

    const filtered = allItems.filter((item) => {
      const updatedMs = Date.parse(item.updated_at || item.created_at || "");
      if (Number.isFinite(updatedFromMs) && (!Number.isFinite(updatedMs) || updatedMs < updatedFromMs)) {
        return false;
      }
      if (Number.isFinite(updatedToMs) && (!Number.isFinite(updatedMs) || updatedMs > updatedToMs)) {
        return false;
      }
      if (categorySet && collectionName === "products") {
        const itemCategories = String(item.values?.category_ids || "")
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        if (!itemCategories.some((c) => categorySet.has(c))) {
          return false;
        }
      }
      if (skuSet && item.sku && !skuSet.has(String(item.sku))) {
        return false;
      }
      return true;
    });

    filtered.sort((a, b) => String(a.updated_at || "").localeCompare(String(b.updated_at || "")));

    const pageSize = Math.min(100, Math.max(1, Number(delta.pageSize) || 20));
    const pageNumber = Math.max(1, Number(delta.pageNumber) || 1);
    const start = (pageNumber - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize);

    const { wrapper } = COLLECTIONS[collectionName];
    return {
      total: filtered.length,
      pageNumber,
      pageSize,
      payload: {
        [wrapper]: paged,
      },
    };
  }

  getCounts(sandbox, systemCode) {
    const instance = this.ensureInstance(sandbox, systemCode);
    return Object.fromEntries(
      Object.keys(COLLECTIONS).map((name) => [name, Object.keys(instance[name]).length]),
    );
  }

  getSyncConfig() {
    return { ...this.state.syncConfig };
  }

  updateSyncConfig(patch) {
    this.state.syncConfig = {
      ...this.state.syncConfig,
      ...patch,
    };
    this.save();
    return this.getSyncConfig();
  }

  buildDefaultTenant(projectKey) {
    const cfg = this.defaultConfig;
    const isEnvDefaultProject = !cfg.commercetools?.projectKey || cfg.commercetools.projectKey === projectKey;
    return {
      projectKey,
      sandbox: cfg.sandbox || "mitre10",
      systemCode: cfg.systemCode || "au",
      dabus: {
        mode: "local",
        baseUrl: "",
        oauthTokenUrl: "",
        clientId: "",
        clientSecret: "",
      },
      magento: {
        baseUrl: isEnvDefaultProject ? cfg.magento?.baseUrl || "https://au.mit.test" : "",
        storeCode: cfg.magento?.storeCode || "default",
        allowInsecureTls: isEnvDefaultProject ? Boolean(cfg.magento?.allowInsecureTls) : false,
        pageSize: cfg.magento?.pageSize || 100,
        token: isEnvDefaultProject ? encryptSecret(cfg.magento?.token || "", this.masterKey) : "",
        consumerKey: isEnvDefaultProject ? cfg.magento?.consumerKey || "" : "",
        consumerSecret: isEnvDefaultProject ? encryptSecret(cfg.magento?.consumerSecret || "", this.masterKey) : "",
        accessTokenSecret: isEnvDefaultProject ? encryptSecret(cfg.magento?.accessTokenSecret || "", this.masterKey) : "",
        adminUsername: isEnvDefaultProject ? cfg.magento?.adminUsername || "" : "",
        adminPassword: isEnvDefaultProject ? encryptSecret(cfg.magento?.adminPassword || "", this.masterKey) : "",
      },
      commercetools: {
        apiUrl: cfg.commercetools?.apiUrl || "https://api.australia-southeast1.gcp.commercetools.com",
        authUrl: cfg.commercetools?.authUrl || "https://auth.australia-southeast1.gcp.commercetools.com",
        clientId: isEnvDefaultProject ? cfg.commercetools?.clientId || "" : "",
        clientSecret: isEnvDefaultProject ? encryptSecret(cfg.commercetools?.clientSecret || "", this.masterKey) : "",
        currencyCode: cfg.commercetools?.currencyCode || "AUD",
        country: cfg.commercetools?.country || "AU",
        locale: cfg.commercetools?.locale || "en-AU",
        productTypeKey: cfg.commercetools?.productTypeKey || "mitre10-product",
        publishAutomatically: cfg.commercetools?.publishAutomatically ?? true,
        attributeWhitelist: Array.isArray(cfg.commercetools?.attributeWhitelist) ? cfg.commercetools.attributeWhitelist : [],
      },
      schedule: {
        enabled: false,
        intervalMinutes: cfg.autoIngest?.intervalMinutes || 15,
        mode: "delta",
        maxPages: 1,
        entities: ["categories", "attributes", "products", "inventory"],
        categoryCodes: [],
        includeSubcategories: true,
        lastIngestAt: null,
        lastProductIngestAt: null,
        lastCtSyncAt: null,
        lastProductCtSyncAt: null,
        lastStatus: "idle",
      },
    };
  }

  getTenant(projectKey) {
    const base = this.buildDefaultTenant(projectKey);
    const saved = this.state.tenants[projectKey];
    const merged = {
      ...base,
      ...(saved || {}),
      dabus: { ...base.dabus, ...(saved?.dabus || {}) },
      magento: { ...base.magento, ...(saved?.magento || {}) },
      commercetools: { ...base.commercetools, ...(saved?.commercetools || {}) },
      schedule: { ...base.schedule, ...(saved?.schedule || {}) },
    };

    return {
      ...merged,
      dabus: {
        ...merged.dabus,
        clientSecret: decryptSecret(merged.dabus.clientSecret, this.masterKey),
      },
      magento: {
        ...merged.magento,
        token: decryptSecret(merged.magento.token, this.masterKey),
        consumerSecret: decryptSecret(merged.magento.consumerSecret, this.masterKey),
        accessTokenSecret: decryptSecret(merged.magento.accessTokenSecret, this.masterKey),
        adminPassword: decryptSecret(merged.magento.adminPassword, this.masterKey),
      },
      commercetools: {
        ...merged.commercetools,
        clientSecret: decryptSecret(merged.commercetools.clientSecret, this.masterKey),
      },
    };
  }

  getPublicTenant(projectKey) {
    const tenant = this.getTenant(projectKey);
    return {
      projectKey: tenant.projectKey,
      sandbox: tenant.sandbox,
      systemCode: tenant.systemCode,
      dabus: {
        mode: tenant.dabus.mode,
        baseUrl: tenant.dabus.baseUrl,
        oauthTokenUrl: tenant.dabus.oauthTokenUrl,
        clientId: tenant.dabus.clientId,
        hasClientSecret: Boolean(tenant.dabus.clientSecret),
        clientSecretPreview: maskSecret(tenant.dabus.clientSecret),
      },
      magento: {
        baseUrl: tenant.magento.baseUrl,
        storeCode: tenant.magento.storeCode,
        allowInsecureTls: tenant.magento.allowInsecureTls,
        pageSize: tenant.magento.pageSize,
        consumerKey: tenant.magento.consumerKey,
        adminUsername: tenant.magento.adminUsername,
        hasToken: Boolean(tenant.magento.token),
        tokenPreview: maskSecret(tenant.magento.token),
        hasConsumerSecret: Boolean(tenant.magento.consumerSecret),
        consumerSecretPreview: maskSecret(tenant.magento.consumerSecret),
        hasAccessTokenSecret: Boolean(tenant.magento.accessTokenSecret),
        accessTokenSecretPreview: maskSecret(tenant.magento.accessTokenSecret),
        hasAdminPassword: Boolean(tenant.magento.adminPassword),
      },
      commercetools: {
        apiUrl: tenant.commercetools.apiUrl,
        authUrl: tenant.commercetools.authUrl,
        clientId: tenant.commercetools.clientId,
        hasClientSecret: Boolean(tenant.commercetools.clientSecret),
        clientSecretPreview: maskSecret(tenant.commercetools.clientSecret),
        currencyCode: tenant.commercetools.currencyCode,
        country: tenant.commercetools.country,
        locale: tenant.commercetools.locale,
        productTypeKey: tenant.commercetools.productTypeKey,
        publishAutomatically: tenant.commercetools.publishAutomatically,
        attributeWhitelist: Array.isArray(tenant.commercetools.attributeWhitelist) ? tenant.commercetools.attributeWhitelist : [],
      },
      schedule: tenant.schedule,
    };
  }

  updateTenant(projectKey, patch) {
    const current = this.getTenant(projectKey);
    const keepOrEncrypt = (incoming, currentPlain) => {
      if (incoming === undefined || incoming === null || incoming === "" || String(incoming).startsWith("••••")) {
        return encryptSecret(currentPlain, this.masterKey);
      }
      return encryptSecret(String(incoming).trim(), this.masterKey);
    };

    const next = {
      projectKey,
      sandbox: patch.sandbox !== undefined ? String(patch.sandbox).trim() || current.sandbox : current.sandbox,
      systemCode: patch.systemCode !== undefined ? String(patch.systemCode).trim() || current.systemCode : current.systemCode,
      dabus: {
        mode: patch.dabus?.mode === "external" ? "external" : patch.dabus?.mode === "local" ? "local" : current.dabus.mode,
        baseUrl: patch.dabus?.baseUrl !== undefined ? String(patch.dabus.baseUrl).trim() : current.dabus.baseUrl,
        oauthTokenUrl: patch.dabus?.oauthTokenUrl !== undefined ? String(patch.dabus.oauthTokenUrl).trim() : current.dabus.oauthTokenUrl,
        clientId: patch.dabus?.clientId !== undefined ? String(patch.dabus.clientId).trim() : current.dabus.clientId,
        clientSecret: keepOrEncrypt(patch.dabus?.clientSecret, current.dabus.clientSecret),
      },
      magento: {
        baseUrl: patch.magento?.baseUrl !== undefined ? String(patch.magento.baseUrl).trim().replace(/\/+$/, "") : current.magento.baseUrl,
        storeCode: patch.magento?.storeCode !== undefined ? String(patch.magento.storeCode).trim() : current.magento.storeCode,
        allowInsecureTls: typeof patch.magento?.allowInsecureTls === "boolean" ? patch.magento.allowInsecureTls : current.magento.allowInsecureTls,
        pageSize: patch.magento?.pageSize !== undefined ? Math.min(100, Math.max(1, Number(patch.magento.pageSize) || 100)) : current.magento.pageSize,
        consumerKey: patch.magento?.consumerKey !== undefined ? String(patch.magento.consumerKey).trim() : current.magento.consumerKey,
        adminUsername: patch.magento?.adminUsername !== undefined ? String(patch.magento.adminUsername).trim() : current.magento.adminUsername,
        token: keepOrEncrypt(patch.magento?.token, current.magento.token),
        consumerSecret: keepOrEncrypt(patch.magento?.consumerSecret, current.magento.consumerSecret),
        accessTokenSecret: keepOrEncrypt(patch.magento?.accessTokenSecret, current.magento.accessTokenSecret),
        adminPassword: keepOrEncrypt(patch.magento?.adminPassword, current.magento.adminPassword),
      },
      commercetools: {
        apiUrl: patch.commercetools?.apiUrl !== undefined ? String(patch.commercetools.apiUrl).trim().replace(/\/+$/, "") : current.commercetools.apiUrl,
        authUrl: patch.commercetools?.authUrl !== undefined ? String(patch.commercetools.authUrl).trim().replace(/\/+$/, "") : current.commercetools.authUrl,
        clientId: patch.commercetools?.clientId !== undefined ? String(patch.commercetools.clientId).trim() : current.commercetools.clientId,
        clientSecret: keepOrEncrypt(patch.commercetools?.clientSecret, current.commercetools.clientSecret),
        currencyCode: patch.commercetools?.currencyCode !== undefined ? String(patch.commercetools.currencyCode).trim().toUpperCase() : current.commercetools.currencyCode,
        country: patch.commercetools?.country !== undefined ? String(patch.commercetools.country).trim().toUpperCase() : current.commercetools.country,
        locale: patch.commercetools?.locale !== undefined ? String(patch.commercetools.locale).trim() : current.commercetools.locale,
        productTypeKey: patch.commercetools?.productTypeKey !== undefined ? String(patch.commercetools.productTypeKey).trim() : current.commercetools.productTypeKey,
        publishAutomatically: typeof patch.commercetools?.publishAutomatically === "boolean" ? patch.commercetools.publishAutomatically : current.commercetools.publishAutomatically,
        attributeWhitelist: patch.commercetools?.attributeWhitelist !== undefined
          ? (Array.isArray(patch.commercetools.attributeWhitelist)
              ? patch.commercetools.attributeWhitelist
              : String(patch.commercetools.attributeWhitelist).split(","))
              .map((c) => String(c).trim())
              .filter(Boolean)
          : current.commercetools.attributeWhitelist || [],
      },
      schedule: {
        ...current.schedule,
        ...(patch.schedule || {}),
        categoryCodes: Array.isArray(patch.schedule?.categoryCodes)
          ? [...new Set(patch.schedule.categoryCodes.map((c) => String(c).trim()).filter(Boolean))]
          : current.schedule.categoryCodes || [],
        includeSubcategories:
          typeof patch.schedule?.includeSubcategories === "boolean"
            ? patch.schedule.includeSubcategories
            : current.schedule.includeSubcategories ?? true,
      },
    };

    this.state.tenants[projectKey] = next;
    this.save();
    return this.getPublicTenant(projectKey);
  }

  listTenantKeys() {
    return Object.keys(this.state.tenants);
  }

  addSyncRun(run) {
    this.state.syncRuns.unshift(run);
    if (this.state.syncRuns.length > 50) {
      this.state.syncRuns.length = 50;
    }
    this.save();
    return run;
  }

  getSyncRuns(projectKey) {
    return this.state.syncRuns.filter((run) => !projectKey || run.projectKey === projectKey);
  }

  getSyncRun(runId) {
    return this.state.syncRuns.find((run) => run.runId === runId) || null;
  }
}
