import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, "..");

/** Parse simple KEY=VALUE lines from .env without overriding already-set process.env keys. */
export function loadEnvFile(filePath = path.join(SERVER_ROOT, ".env")) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function parseBool(value, fallback) {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function parsePositiveInt(value, fallback) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

export function getConfig() {
  loadEnvFile();
  loadEnvFile(path.resolve(SERVER_ROOT, "../.env"));
  const dataFile = process.env.DABUS_DATA_FILE || "./data/store.json";
  return {
    port: parsePositiveInt(process.env.PORT, 4000),
    host: process.env.HOST || "127.0.0.1",
    sandbox: process.env.DABUS_SANDBOX || "mitre10",
    systemCode: process.env.DABUS_SYSTEM_CODE || "au",
    dataFile: path.isAbsolute(dataFile) ? dataFile : path.resolve(SERVER_ROOT, dataFile),
    encryptionKey: process.env.DABUS_ENCRYPTION_KEY || "",
    mcJwtRequired: parseBool(process.env.MC_JWT_REQUIRED, false),
    mcRegion: process.env.MC_REGION || process.env.NEXT_PUBLIC_CT_REGION || "australia-southeast1.gcp",
    authDisabled: parseBool(process.env.DABUS_AUTH_DISABLED, true),
    clientId: process.env.DABUS_CLIENT_ID || "dabus-local-client",
    clientSecret: process.env.DABUS_CLIENT_SECRET || "dabus-local-secret",
    magento: {
      baseUrl: (process.env.MAGENTO_BASE_URL || "https://au.mit.test").replace(/\/+$/, ""),
      storeCode: process.env.MAGENTO_STORE_CODE || "default",
      token: process.env.MAGENTO_TOKEN || "",
      consumerKey: process.env.MAGENTO_CONSUMER_KEY || "",
      consumerSecret: process.env.MAGENTO_CONSUMER_SECRET || "",
      accessTokenSecret: process.env.MAGENTO_ACCESS_TOKEN_SECRET || "",
      adminUsername: process.env.MAGENTO_ADMIN_USERNAME || "",
      adminPassword: process.env.MAGENTO_ADMIN_PASSWORD || "",
      allowInsecureTls: parseBool(process.env.MAGENTO_ALLOW_INSECURE_TLS, true),
      pageSize: Math.min(100, parsePositiveInt(process.env.MAGENTO_PAGE_SIZE, 100)),
    },
    commercetools: {
      projectKey: process.env.CT_PROJECT_KEY || "namnx-011226",
      apiUrl: (process.env.CT_API_URL || "https://api.australia-southeast1.gcp.commercetools.com").replace(/\/+$/, ""),
      authUrl: (process.env.CT_AUTH_URL || "https://auth.australia-southeast1.gcp.commercetools.com").replace(/\/+$/, ""),
      clientId: process.env.CT_CLIENT_ID || "",
      clientSecret: process.env.CT_CLIENT_SECRET || "",
      currencyCode: process.env.CT_SYNC_CURRENCY || "AUD",
      country: process.env.CT_SYNC_COUNTRY || "AU",
      locale: process.env.CT_SYNC_LOCALE || "en-AU",
      productTypeKey: process.env.CT_SYNC_PRODUCT_TYPE_KEY || "mitre10-product",
      publishAutomatically: parseBool(process.env.CT_SYNC_AUTO_PUBLISH, true),
      attributeWhitelist: String(process.env.CT_SYNC_ATTRIBUTE_WHITELIST || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    },
    autoIngest: {
      enabled: parseBool(process.env.AUTO_INGEST_ENABLED, false),
      intervalMinutes: parsePositiveInt(process.env.AUTO_INGEST_INTERVAL_MINUTES, 15),
    },
  };
}
