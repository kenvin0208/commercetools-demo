import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getConfig } from "./config.mjs";
import { DaBusStore } from "./store.mjs";
import { ingestFromMagento } from "./ingest.mjs";
import { MagentoClient } from "./magento-client.mjs";
import { buildCategoryOptions, normalizeCategoryCodes } from "./category-utils.mjs";
import { CommercetoolsClient, syncDaBusToCommercetools } from "./ct-sync.mjs";
import { flattenMagentoCategories } from "./magento-mapper.mjs";
import { verifyMerchantCenterJwt } from "./mc-auth.mjs";

const COLLECTION_ROUTES = {
  attributes: { collection: "attributes", singular: "attribute", keyName: "code" },
  categories: { collection: "categories", singular: "category", keyName: "code" },
  products: { collection: "products", singular: "product", keyName: "sku" },
  "configurable-products": { collection: "configurableProducts", singular: "configurable-product", keyName: "sku" },
  "inventory-sources": { collection: "inventorySources", singular: "inventory-source", keyName: "code" },
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Private-Network": "true",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Forward-To",
    ...extraHeaders,
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 10 * 1024 * 1024) {
      throw Object.assign(new Error("Payload too large"), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseJsonSafe(raw) {
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { statusCode: 400 });
  }
}

function parseDeltaQuery(searchParams) {
  return {
    updatedFrom: searchParams.get("delta[updatedFrom]") || searchParams.get("updatedFrom") || undefined,
    updatedTo: searchParams.get("delta[updatedTo]") || searchParams.get("updatedTo") || undefined,
    pageNumber: searchParams.get("delta[pageNumber]") || searchParams.get("pageNumber") || "1",
    pageSize: searchParams.get("delta[pageSize]") || searchParams.get("pageSize") || "20",
  };
}

function timingSafeEqualString(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

function computeSourceCodeHash() {
  const hash = crypto.createHash("sha256");
  const files = fs.readdirSync(SRC_DIR).filter((name) => name.endsWith(".mjs")).sort();
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(fs.readFileSync(path.join(SRC_DIR, file)));
  }
  return hash.digest("hex").slice(0, 12);
}

export function createDaBusServer(customConfig) {
  const config = customConfig || getConfig();
  const startedAt = new Date().toISOString();
  const loadedCodeHash = computeSourceCodeHash();
  const store = new DaBusStore(config.dataFile, config);
  const issuedTokens = new Map();
  const activeTenantJobs = new Map();
  const tenantTimers = new Map();
  const serverLogs = [];
  let activeIngestPromise = null;
  let schedulerTimer = null;

  function pushServerLog(level, source, message, projectKey = null) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      source,
      projectKey,
      message: String(message),
    };
    serverLogs.unshift(entry);
    if (serverLogs.length > 200) {
      serverLogs.length = 200;
    }
    return entry;
  }

  function formatActiveRun(job) {
    if (!job) return null;
    return {
      runId: job.runId,
      projectKey: job.projectKey,
      action: job.action,
      mode: job.mode,
      trigger: job.trigger,
      categoryCodes: job.categoryCodes,
      status: "running",
      currentStep: job.currentStep,
      startedAt: job.startedAt,
      lastUpdatedAt: job.lastUpdatedAt,
      elapsedMs: Date.now() - job.startMs,
      logs: job.logs.slice(-100),
    };
  }

  function scheduleAutoIngest() {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    const syncConfig = store.getSyncConfig();
    if (syncConfig.enabled) {
      const intervalMs = Math.max(1, Number(syncConfig.intervalMinutes) || 15) * 60 * 1000;
      schedulerTimer = setInterval(() => {
        void runIngest({ mode: "delta" }).catch((error) => {
          console.error("[dabus-scheduler] Auto ingest failed:", error instanceof Error ? error.message : error);
        });
      }, intervalMs);
      schedulerTimer.unref?.();
    }

    for (const timer of tenantTimers.values()) {
      clearInterval(timer);
    }
    tenantTimers.clear();

    for (const projectKey of store.listTenantKeys()) {
      const tenant = store.getTenant(projectKey);
      if (!tenant.schedule?.enabled) continue;
      const intervalMs = Math.max(1, Number(tenant.schedule.intervalMinutes) || 15) * 60 * 1000;
      const timer = setInterval(() => {
        void runTenantPipeline(projectKey, {
          action: "full_pipeline",
          mode: tenant.schedule.mode || "delta",
          entities: tenant.schedule.entities,
          maxPages: tenant.schedule.maxPages || 0,
          categoryCodes: tenant.schedule.categoryCodes || [],
          includeSubcategories: tenant.schedule.includeSubcategories ?? true,
          trigger: "schedule",
        }).catch((error) => {
          console.error(`[dabus-scheduler:${projectKey}]`, error instanceof Error ? error.message : error);
        });
      }, intervalMs);
      timer.unref?.();
      tenantTimers.set(projectKey, timer);
    }
  }

  async function runIngest({ mode = "full", entities, maxPages = 0 } = {}) {
    if (activeIngestPromise) return activeIngestPromise;
    activeIngestPromise = ingestFromMagento({
      config,
      store,
      mode,
      maxPages,
      ...(Array.isArray(entities) && entities.length > 0 ? { entities } : {}),
    }).finally(() => {
      activeIngestPromise = null;
    });
    return activeIngestPromise;
  }

  async function runTenantPipeline(projectKey, {
    action = "full_pipeline",
    mode = "delta",
    entities = ["categories", "attributes", "products", "inventory"],
    maxPages = 0,
    categoryCodes = [],
    includeSubcategories = true,
    trigger = "manual",
    onlySkus = null,
    injectedMagentoClient = null,
  } = {}) {
    if (activeTenantJobs.has(projectKey)) {
      throw Object.assign(new Error(`A sync job is already running for project ${projectKey}.`), { statusCode: 409 });
    }

    const tenant = store.getTenant(projectKey);
    const normalizedCategories = normalizeCategoryCodes(categoryCodes);
    const startedAt = new Date().toISOString();
    const startMs = Date.now();
    const runId = crypto.randomUUID();
    const abortController = new AbortController();
    const job = {
      runId,
      projectKey,
      action,
      mode,
      trigger,
      categoryCodes: normalizedCategories,
      currentStep: "Initializing sync job",
      startedAt,
      startMs,
      lastUpdatedAt: startedAt,
      logs: [],
      abortController,
      promise: null,
    };

    const appendJobLog = (level, stage, message) => {
      const ts = new Date().toISOString();
      job.lastUpdatedAt = ts;
      job.currentStep = `[${stage}] ${message}`;
      job.logs.push({ ts, level, stage, message });
      if (job.logs.length > 300) {
        job.logs.shift();
      }
      pushServerLog(level, stage, message, projectKey);
    };

    const jobPromise = (async () => {
      let ingestResult = null;
      let ctResult = null;
      let status = "success";
      const runErrors = [];

      appendJobLog("info", "pipeline", `Started ${action} (${mode}) trigger=${trigger}`);
      store.updateTenant(projectKey, {
        schedule: { ...tenant.schedule, lastStatus: "running" },
      });

      try {
        if ((action === "ingest" || action === "full_pipeline") && tenant.dabus.mode === "local") {
          ingestResult = await ingestFromMagento({
            config,
            store,
            tenant,
            mode,
            entities,
            maxPages: Number(maxPages) || 0,
            categoryCodes: normalizedCategories,
            includeSubcategories: Boolean(includeSubcategories),
            magentoClient: injectedMagentoClient,
            signal: abortController.signal,
            onLog: appendJobLog,
          });
        }

        if (action === "push" || action === "full_pipeline") {
          ctResult = await syncDaBusToCommercetools({
            store,
            tenant,
            mode,
            entities,
            maxPages: Number(maxPages) || 0,
            categoryCodes: normalizedCategories,
            includeSubcategories: Boolean(includeSubcategories),
            onlySkus,
            signal: abortController.signal,
            onLog: appendJobLog,
          });
          if (ctResult.errors.length > 0) {
            runErrors.push(...ctResult.errors);
            status = ctResult.summary.productsSynced > 0 || ctResult.summary.categoriesSynced > 0 ? "partial" : "error";
          }
        }
      } catch (error) {
        status = abortController.signal.aborted ? "cancelled" : "error";
        const msg = error instanceof Error ? error.message : String(error);
        appendJobLog("error", "pipeline", msg);
        runErrors.push({
          entity: "pipeline",
          key: projectKey,
          message: msg,
        });
      }

      const finishedAt = new Date().toISOString();
      const runRecord = {
        runId,
        projectKey,
        action,
        mode,
        trigger,
        categoryCodes: normalizedCategories,
        status,
        startedAt,
        finishedAt,
        durationMs: Date.now() - startMs,
        ingestSummary: ingestResult?.summary || null,
        ctSummary: ctResult?.summary || null,
        errors: runErrors.slice(0, 100),
        logs: job.logs.slice(-300),
      };

      store.addSyncRun(runRecord);
      store.updateTenant(projectKey, {
        schedule: {
          ...tenant.schedule,
          lastStatus: status,
          ...(ingestResult ? { lastIngestAt: finishedAt } : {}),
          ...(ingestResult && entities.includes("products") ? { lastProductIngestAt: finishedAt } : {}),
          ...(ctResult && status !== "error" && status !== "cancelled" ? { lastCtSyncAt: finishedAt } : {}),
          ...(ctResult && status !== "error" && status !== "cancelled" && entities.includes("products")
            ? { lastProductCtSyncAt: finishedAt }
            : {}),
        },
      });

      return runRecord;
    })();

    job.promise = jobPromise;
    activeTenantJobs.set(projectKey, job);
    try {
      return await jobPromise;
    } finally {
      if (activeTenantJobs.get(projectKey)?.runId === runId) {
        activeTenantJobs.delete(projectKey);
      }
    }
  }

  async function testTenantConnections(projectKey) {
    const tenant = store.getTenant(projectKey);
    const result = {
      magento: { ok: false, message: "" },
      dabus: { ok: false, message: "" },
      commercetools: { ok: false, message: "" },
    };

    if (tenant.dabus.mode === "local") {
      try {
        const magento = new MagentoClient(tenant.magento);
        const page = await magento.apiGet("/products?searchCriteria[pageSize]=1&searchCriteria[currentPage]=1");
        result.magento = {
          ok: true,
          message: `Connected (${page?.total_count ?? 0} products found)`,
        };
      } catch (error) {
        result.magento = {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        };
      }
      result.dabus = {
        ok: true,
        message: `Local DaBus ready (${tenant.sandbox}/${tenant.systemCode})`,
      };
    } else {
      result.magento = {
        ok: true,
        message: "Managed by external DaBus server",
      };
      try {
        const res = await fetch(`${tenant.dabus.baseUrl.replace(/\/+$/, "")}/v1/${encodeURIComponent(tenant.sandbox)}/${encodeURIComponent(tenant.systemCode)}/products?delta[pageSize]=1`, {
          signal: AbortSignal.timeout(10000),
        });
        result.dabus = {
          ok: res.status < 500,
          message: `External DaBus responded HTTP ${res.status}`,
        };
      } catch (error) {
        result.dabus = {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        };
      }
    }

    try {
      const ct = new CommercetoolsClient({
        projectKey: tenant.projectKey,
        apiUrl: tenant.commercetools.apiUrl,
        authUrl: tenant.commercetools.authUrl,
        clientId: tenant.commercetools.clientId,
        clientSecret: tenant.commercetools.clientSecret,
      });
      const proj = await ct.request("GET", "");
      result.commercetools = {
        ok: Boolean(proj?.key),
        message: `Connected to ${proj?.key || tenant.projectKey} (${(proj?.currencies || []).join(", ")})`,
      };
    } catch (error) {
      result.commercetools = {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }

    return result;
  }

  function isAuthorized(req) {
    if (config.authDisabled) return true;
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) return false;
    const token = header.slice(7).trim();
    const record = issuedTokens.get(token);
    if (!record) return false;
    if (record.expiresAt < Date.now()) {
      issuedTokens.delete(token);
      return false;
    }
    return true;
  }

  const handler = async (req, res) => {
    try {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Private-Network": "true",
          "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Forward-To",
        });
        res.end();
        return;
      }

      const url = new URL(req.url || "/", `http://${req.headers.host || `${config.host}:${config.port}`}`);
      const pathname = url.pathname;

      if (req.method === "GET" && pathname === "/") {
        const basePath = `/v1/${config.sandbox}/${config.systemCode}`;
        const diskCodeHash = computeSourceCodeHash();
        sendJson(res, 200, {
          service: "dabus-local-server",
          status: "ok",
          pid: process.pid,
          startedAt,
          codeHash: loadedCodeHash,
          diskCodeHash,
          upToDate: loadedCodeHash === diskCodeHash,
          instance: `${config.sandbox}/${config.systemCode}`,
          counts: store.getCounts(config.sandbox, config.systemCode),
          endpoints: {
            health: "/health",
            oauthToken: "POST /oauth2/token",
            ingestMagento: "POST /admin/ingest/magento",
            syncConfig: "GET|PUT /admin/sync/config",
            tenantApi: "/api/tenants/:projectKey/{overview|config|test-connection|sync|logs}",
            attributes: `${basePath}/attributes`,
            categories: `${basePath}/categories`,
            products: `${basePath}/products`,
            configurableProducts: `${basePath}/configurable-products`,
            inventorySources: `${basePath}/inventory-sources`,
            inventorySourceItems: `${basePath}/inventory-source/items`,
          },
        });
        return;
      }

      if (req.method === "GET" && pathname === "/health") {
        const diskCodeHash = computeSourceCodeHash();
        sendJson(res, 200, {
          status: "ok",
          pid: process.pid,
          startedAt,
          codeHash: loadedCodeHash,
          diskCodeHash,
          upToDate: loadedCodeHash === diskCodeHash,
          instance: `${config.sandbox}/${config.systemCode}`,
          counts: store.getCounts(config.sandbox, config.systemCode),
          syncConfig: store.getSyncConfig(),
        });
        return;
      }

      // Multi-tenant Merchant Center Custom App API: /api/tenants/:projectKey/...
      const segments = pathname.split("/").filter(Boolean);
      if (segments[0] === "api" && segments[1] === "tenants" && segments.length >= 4) {
        const projectKey = decodeURIComponent(segments[2]);
        const action = segments[3];

        if (config.mcJwtRequired) {
          await verifyMerchantCenterJwt(req.headers.authorization, projectKey, config.mcRegion);
        }

        if (req.method === "GET" && action === "overview") {
          const tenant = store.getPublicTenant(projectKey);
          const counts = store.getCounts(tenant.sandbox, tenant.systemCode);
          const runs = store.getSyncRuns(projectKey);
          sendJson(res, 200, {
            tenant,
            counts,
            isRunning: activeTenantJobs.has(projectKey),
            activeRun: formatActiveRun(activeTenantJobs.get(projectKey)),
            recentRuns: runs.slice(0, 5),
          });
          return;
        }

        if (action === "config") {
          if (req.method === "GET") {
            sendJson(res, 200, store.getPublicTenant(projectKey));
            return;
          }
          if (req.method === "PUT" || req.method === "POST") {
            const body = parseJsonSafe(await readBody(req));
            const updated = store.updateTenant(projectKey, body);
            scheduleAutoIngest();
            sendJson(res, 200, updated);
            return;
          }
        }

        if (req.method === "POST" && action === "test-connection") {
          const connections = await testTenantConnections(projectKey);
          sendJson(res, 200, connections);
          return;
        }

        if (req.method === "GET" && action === "categories") {
          const tenant = store.getTenant(projectKey);
          const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
          let stored = store.listAll(tenant.sandbox, tenant.systemCode, "categories");

          if (refresh || stored.length === 0) {
            if (tenant.dabus.mode === "local" && tenant.magento?.baseUrl && (tenant.magento.token || (tenant.magento.adminUsername && tenant.magento.adminPassword))) {
              const magento = new MagentoClient(tenant.magento);
              const rootCategory = await magento.apiGet("/categories");
              const mapped = flattenMagentoCategories(rootCategory);
              store.upsertMany(tenant.sandbox, tenant.systemCode, "categories", mapped);
              stored = store.listAll(tenant.sandbox, tenant.systemCode, "categories");
            } else if (tenant.dabus.mode === "external" && tenant.dabus.baseUrl) {
              const baseUrl = tenant.dabus.baseUrl.replace(/\/+$/, "");
              let token = "";
              if (tenant.dabus.oauthTokenUrl && tenant.dabus.clientId && tenant.dabus.clientSecret) {
                const tokenRes = await fetch(tenant.dabus.oauthTokenUrl, {
                  method: "POST",
                  headers: {
                    Authorization: `Basic ${Buffer.from(`${tenant.dabus.clientId}:${tenant.dabus.clientSecret}`).toString("base64")}`,
                    "Content-Type": "application/x-www-form-urlencoded",
                  },
                  body: "grant_type=client_credentials",
                  signal: AbortSignal.timeout(15000),
                });
                const tokenJson = await tokenRes.json().catch(() => null);
                if (tokenRes.ok && tokenJson?.access_token) token = tokenJson.access_token;
              }
              const catRes = await fetch(
                `${baseUrl}/v1/${encodeURIComponent(tenant.sandbox)}/${encodeURIComponent(tenant.systemCode)}/categories?delta[pageSize]=100`,
                {
                  headers: token ? { Authorization: `Bearer ${token}` } : {},
                  signal: AbortSignal.timeout(15000),
                },
              );
              const catJson = await catRes.json().catch(() => null);
              if (catRes.ok && Array.isArray(catJson?.categories)) {
                store.upsertMany(tenant.sandbox, tenant.systemCode, "categories", catJson.categories);
                stored = store.listAll(tenant.sandbox, tenant.systemCode, "categories");
              }
            }
          }

          sendJson(res, 200, { categories: buildCategoryOptions(stored) });
          return;
        }

        if (req.method === "POST" && action === "sync") {
          if (segments[4] === "cancel") {
            const activeJob = activeTenantJobs.get(projectKey);
            if (!activeJob) {
              const tenant = store.getTenant(projectKey);
              if (tenant.schedule?.lastStatus === "running") {
                store.updateTenant(projectKey, {
                  schedule: { ...tenant.schedule, lastStatus: "cancelled" },
                });
              }
              sendJson(res, 200, { ok: true, cancelled: false, message: "No active sync job running." });
              return;
            }
            activeJob.abortController.abort();
            activeTenantJobs.delete(projectKey);
            const tenant = store.getTenant(projectKey);
            store.updateTenant(projectKey, {
              schedule: { ...tenant.schedule, lastStatus: "cancelled" },
            });
            pushServerLog("warn", "pipeline", `Force-cancelled active sync run ${activeJob.runId}`, projectKey);
            sendJson(res, 200, { ok: true, cancelled: true, runId: activeJob.runId });
            return;
          }

          const body = parseJsonSafe(await readBody(req));
          if (segments[4] === "retry" && segments[5]) {
            const priorRun = store.getSyncRun(decodeURIComponent(segments[5]));
            if (!priorRun || priorRun.projectKey !== projectKey) {
              sendJson(res, 404, { error: "Sync run not found" });
              return;
            }
            const failedSkus = priorRun.errors
              .filter((e) => e.entity === "product" || e.entity === "inventory")
              .map((e) => e.key);
            const runRecord = await runTenantPipeline(projectKey, {
              action: "push",
              mode: "full",
              entities: ["categories", "attributes", "products", "inventory"],
              onlySkus: failedSkus,
              trigger: "retry",
            });
            sendJson(res, 200, runRecord);
            return;
          }

          const tenant = store.getTenant(projectKey);
          const categoryCodes = body.categoryCodes !== undefined
            ? normalizeCategoryCodes(body.categoryCodes)
            : normalizeCategoryCodes(tenant.schedule?.categoryCodes);
          const includeSubcategories = typeof body.includeSubcategories === "boolean"
            ? body.includeSubcategories
            : tenant.schedule?.includeSubcategories ?? true;

          const runRecord = await runTenantPipeline(projectKey, {
            action: body.action || "full_pipeline",
            mode: body.mode || "delta",
            entities: Array.isArray(body.entities) && body.entities.length > 0
              ? body.entities
              : ["categories", "attributes", "products", "inventory"],
            maxPages: Number(body.maxPages) || 0,
            categoryCodes,
            includeSubcategories,
            trigger: "manual",
          });
          sendJson(res, 200, runRecord);
          return;
        }

        if (req.method === "GET" && action === "logs") {
          sendJson(res, 200, {
            runs: store.getSyncRuns(projectKey),
            activeRun: formatActiveRun(activeTenantJobs.get(projectKey)),
            serverLogs: serverLogs.filter((entry) => !entry.projectKey || entry.projectKey === projectKey),
          });
          return;
        }
      }

      if (req.method === "POST" && pathname === "/oauth2/token") {
        const raw = await readBody(req);
        const form = new URLSearchParams(raw);
        let clientId = form.get("client_id") || "";
        let clientSecret = form.get("client_secret") || "";

        const authHeader = req.headers.authorization || "";
        if (authHeader.startsWith("Basic ")) {
          const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
          const sep = decoded.indexOf(":");
          if (sep > 0) {
            clientId = decoded.slice(0, sep);
            clientSecret = decoded.slice(sep + 1);
          }
        }

        if (
          !timingSafeEqualString(clientId, config.clientId) ||
          !timingSafeEqualString(clientSecret, config.clientSecret)
        ) {
          sendJson(res, 401, { error: "invalid_client" });
          return;
        }

        const token = crypto.randomBytes(24).toString("hex");
        const expiresIn = 3600;
        issuedTokens.set(token, { expiresAt: Date.now() + expiresIn * 1000 });
        sendJson(res, 200, { access_token: token, token_type: "Bearer", expires_in: expiresIn });
        return;
      }

      if (pathname === "/admin/sync/config") {
        if (req.method === "GET") {
          sendJson(res, 200, store.getSyncConfig());
          return;
        }
        if (req.method === "PUT") {
          const body = parseJsonSafe(await readBody(req));
          const patch = {};
          if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
          if (Number.isInteger(Number(body.intervalMinutes)) && Number(body.intervalMinutes) > 0) {
            patch.intervalMinutes = Number(body.intervalMinutes);
          }
          const updated = store.updateSyncConfig(patch);
          scheduleAutoIngest();
          sendJson(res, 200, updated);
          return;
        }
      }

      if (req.method === "POST" && pathname === "/admin/ingest/magento") {
        const body = parseJsonSafe(await readBody(req));
        const mode = body.mode === "delta" ? "delta" : "full";
        const maxPages = Math.max(0, Number(body.maxPages) || 0);
        const result = await runIngest({ mode, entities: body.entities, maxPages });
        sendJson(res, 200, result);
        return;
      }

      // DaBus API v1 routes: /v1/:sandbox/:systemCode/...
      if (segments[0] === "v1" && segments.length >= 4) {
        if (!isAuthorized(req)) {
          sendJson(res, 401, { error: "unauthorized" });
          return;
        }

        const sandbox = decodeURIComponent(segments[1]);
        const systemCode = decodeURIComponent(segments[2]);
        const resource = segments[3];
        const rest = segments.slice(4).map(decodeURIComponent);

        if (resource === "inventory-source" && rest[0] === "items" && req.method === "GET") {
          const delta = parseDeltaQuery(url.searchParams);
          const result = store.search(sandbox, systemCode, "inventorySourceItems", delta);
          sendJson(res, 200, result.payload, {
            "X-Total-Count": String(result.total),
            "X-Page-Number": String(result.pageNumber),
            "X-Page-Size": String(result.pageSize),
          });
          return;
        }

        if (resource === "inventory-source" && rest[0] === "item") {
          if (req.method === "POST" && rest.length === 1) {
            const body = parseJsonSafe(await readBody(req));
            if (!body.source_code || !body.sku) {
              sendJson(res, 400, { error: "source_code and sku are required" });
              return;
            }
            const saved = store.upsertOne(sandbox, systemCode, "inventorySourceItems", body);
            sendJson(res, 200, saved);
            return;
          }
          if (rest.length === 3) {
            const itemKey = `${rest[1]}::${rest[2]}`;
            if (req.method === "GET") {
              const found = store.getOne(sandbox, systemCode, "inventorySourceItems", itemKey);
              if (!found) {
                sendJson(res, 404, { error: "Inventory source item not found" });
                return;
              }
              sendJson(res, 200, found);
              return;
            }
            if (req.method === "PUT") {
              const body = parseJsonSafe(await readBody(req));
              const saved = store.upsertOne(
                sandbox,
                systemCode,
                "inventorySourceItems",
                { ...body, source_code: rest[1], sku: rest[2] },
                itemKey,
              );
              sendJson(res, 200, saved);
              return;
            }
          }
        }

        const collectionDef = COLLECTION_ROUTES[resource];
        if (collectionDef && rest.length === 0 && req.method === "GET") {
          const delta = parseDeltaQuery(url.searchParams);
          const result = store.search(sandbox, systemCode, collectionDef.collection, delta);
          sendJson(res, 200, result.payload, {
            "X-Total-Count": String(result.total),
            "X-Page-Number": String(result.pageNumber),
            "X-Page-Size": String(result.pageSize),
          });
          return;
        }

        const singularEntry = Object.values(COLLECTION_ROUTES).find((entry) => entry.singular === resource);
        if (singularEntry) {
          if (req.method === "POST" && rest.length === 0) {
            const body = parseJsonSafe(await readBody(req));
            if (!body[singularEntry.keyName]) {
              sendJson(res, 400, { error: `${singularEntry.keyName} is required` });
              return;
            }
            const saved = store.upsertOne(sandbox, systemCode, singularEntry.collection, body);
            sendJson(res, 200, saved);
            return;
          }

          if (rest.length === 1) {
            const id = rest[0];
            if (req.method === "GET") {
              const found = store.getOne(sandbox, systemCode, singularEntry.collection, id);
              if (!found) {
                sendJson(res, 404, { error: "Resource not found" });
                return;
              }
              sendJson(res, 200, found);
              return;
            }
            if (req.method === "PUT") {
              const body = parseJsonSafe(await readBody(req));
              const saved = store.upsertOne(
                sandbox,
                systemCode,
                singularEntry.collection,
                { ...body, [singularEntry.keyName]: id },
                id,
              );
              sendJson(res, 200, saved);
              return;
            }
          }
        }
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (error) {
      const status = error?.statusCode || 500;
      const message = error instanceof Error ? error.message : "Internal server error";
      pushServerLog("error", "http", `${req.method} ${req.url} -> ${status}: ${message}`);
      if (status >= 500) {
        console.error("[dabus-server] Error:", message);
      }
      sendJson(res, status, { error: message });
    }
  };

  const server = http.createServer(handler);

  scheduleAutoIngest();

  return {
    server,
    handler,
    store,
    config,
    startedAt,
    codeHash: loadedCodeHash,
    runIngest,
    runTenantPipeline,
    close() {
      if (schedulerTimer) {
        clearInterval(schedulerTimer);
        schedulerTimer = null;
      }
      for (const timer of tenantTimers.values()) {
        clearInterval(timer);
      }
      tenantTimers.clear();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const instance = createDaBusServer();
  instance.server.listen(instance.config.port, instance.config.host, () => {
    const base = `http://${instance.config.host}:${instance.config.port}/v1/${instance.config.sandbox}/${instance.config.systemCode}`;
    console.log(`[dabus-server] Listening at http://${instance.config.host}:${instance.config.port} (pid=${process.pid}, codeHash=${instance.codeHash})`);
    console.log(`[dabus-server] DaBus API base: ${base}`);
    console.log(`[dabus-server] Magento target: ${instance.config.magento.baseUrl}`);
  });
}
