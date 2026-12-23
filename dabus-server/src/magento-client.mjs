import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";

function percentEncode(value) {
  return encodeURIComponent(String(value))
    .replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Build an OAuth 1.0a HMAC-SHA256 Authorization header for Magento Integrations. */
export function buildOAuth1Header({ method, url, consumerKey, consumerSecret, token, tokenSecret }) {
  const target = new URL(url);
  const oauthParams = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: crypto.randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA256",
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: token,
    oauth_version: "1.0",
  };

  const pairs = [];
  for (const [k, v] of target.searchParams.entries()) {
    pairs.push([percentEncode(k), percentEncode(v)]);
  }
  for (const [k, v] of Object.entries(oauthParams)) {
    pairs.push([percentEncode(k), percentEncode(v)]);
  }
  pairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const paramString = pairs.map(([k, v]) => `${k}=${v}`).join("&");
  const baseUrl = `${target.protocol}//${target.host}${target.pathname}`;
  const baseString = [method.toUpperCase(), percentEncode(baseUrl), percentEncode(paramString)].join("&");
  const signingKey = `${percentEncode(consumerSecret)}&${percentEncode(tokenSecret)}`;
  const signature = crypto.createHmac("sha256", signingKey).update(baseString).digest("base64");

  const headerParams = { ...oauthParams, oauth_signature: signature };
  return `OAuth ${Object.entries(headerParams).map(([k, v]) => `${percentEncode(k)}="${percentEncode(v)}"`).join(", ")}`;
}

/**
 * Minimal Magento 2 REST API client using Node built-in http/https so local
 * self-signed certificates (e.g. au.mit.test) can be handled per-client.
 */
export class MagentoClient {
  constructor(options) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.storeCode = options.storeCode || "default";
    this.staticToken = options.token || "";
    this.consumerKey = options.consumerKey || "";
    this.consumerSecret = options.consumerSecret || "";
    this.accessTokenSecret = options.accessTokenSecret || "";
    this.adminUsername = options.adminUsername || "";
    this.adminPassword = options.adminPassword || "";
    this.allowInsecureTls = Boolean(options.allowInsecureTls);
    this.signal = options.signal || null;
    this.cachedToken = "";
  }

  requestJson(pathOrUrl, { method = "GET", headers = {}, body } = {}) {
    const target = pathOrUrl.startsWith("http")
      ? new URL(pathOrUrl)
      : new URL(`${this.baseUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`);

    const transport = target.protocol === "https:" ? https : http;
    const payload = body !== undefined ? JSON.stringify(body) : undefined;

    return new Promise((resolve, reject) => {
      const req = transport.request(
        target,
        {
          method,
          headers: {
            Accept: "application/json",
            ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
            ...headers,
          },
          ...(target.protocol === "https:" ? { rejectUnauthorized: !this.allowInsecureTls } : {}),
          ...(this.signal ? { signal: this.signal } : {}),
          timeout: 30000,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let parsed = null;
            if (text) {
              try {
                parsed = JSON.parse(text);
              } catch {
                parsed = text;
              }
            }
            resolve({ status: res.statusCode || 500, body: parsed });
          });
        },
      );

      req.on("timeout", () => {
        req.destroy(new Error(`Magento request timed out for ${target.pathname}`));
      });
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async getAccessToken() {
    if (this.staticToken) return this.staticToken;
    if (this.cachedToken) return this.cachedToken;

    if (!this.adminUsername || !this.adminPassword) {
      throw new Error("Missing Magento credentials. Set MAGENTO_TOKEN or MAGENTO_ADMIN_USERNAME/MAGENTO_ADMIN_PASSWORD in dabus-server/.env.");
    }

    const res = await this.requestJson("/rest/V1/integration/admin/token", {
      method: "POST",
      body: {
        username: this.adminUsername,
        password: this.adminPassword,
      },
    });

    if (res.status < 200 || res.status >= 300 || typeof res.body !== "string") {
      throw new Error(`Failed to authenticate with Magento admin token endpoint (status ${res.status}).`);
    }

    this.cachedToken = res.body;
    return this.cachedToken;
  }

  hasOAuth1Credentials() {
    return Boolean(this.consumerKey && this.consumerSecret && this.staticToken && this.accessTokenSecret);
  }

  async authorizationHeader(method, fullPath) {
    if (this.hasOAuth1Credentials()) {
      const targetUrl = fullPath.startsWith("http")
        ? fullPath
        : `${this.baseUrl}${fullPath.startsWith("/") ? "" : "/"}${fullPath}`;
      return buildOAuth1Header({
        method,
        url: targetUrl,
        consumerKey: this.consumerKey,
        consumerSecret: this.consumerSecret,
        token: this.staticToken,
        tokenSecret: this.accessTokenSecret,
      });
    }
    const token = await this.getAccessToken();
    return `Bearer ${token}`;
  }

  async apiGet(endpointPath, allowNotFound = false) {
    const prefix = this.storeCode ? `/rest/${encodeURIComponent(this.storeCode)}/V1` : "/rest/V1";
    const fullPath = endpointPath.startsWith("/rest/") ? endpointPath : `${prefix}${endpointPath.startsWith("/") ? "" : "/"}${endpointPath}`;
    const auth = await this.authorizationHeader("GET", fullPath);
    const res = await this.requestJson(fullPath, {
      headers: { Authorization: auth },
    });

    if (allowNotFound && res.status === 404) {
      return null;
    }

    if (res.status === 401 && !this.hasOAuth1Credentials() && !this.staticToken && this.cachedToken) {
      this.cachedToken = "";
      const refreshedToken = await this.getAccessToken();
      const retry = await this.requestJson(fullPath, {
        headers: { Authorization: `Bearer ${refreshedToken}` },
      });
      if (retry.status >= 200 && retry.status < 300) return retry.body;
      throw new Error(`Magento API ${fullPath} failed with status ${retry.status}.`);
    }

    if (res.status < 200 || res.status >= 300) {
      const detail = typeof res.body === "object" && res.body?.message ? ` (${res.body.message})` : "";
      throw new Error(`Magento API ${fullPath} failed with status ${res.status}${detail}.`);
    }

    return res.body;
  }

  async fetchSearchPages(resourcePath, { pageSize = 100, updatedFrom, maxPages = 0, filters = [], onPage = null } = {}) {
    const items = [];
    let currentPage = 1;

    while (true) {
      if (this.signal?.aborted) {
        throw new Error("Sync job was cancelled.");
      }
      if (maxPages > 0 && currentPage > maxPages) {
        break;
      }
      const params = new URLSearchParams();
      params.set("searchCriteria[pageSize]", String(pageSize));
      params.set("searchCriteria[currentPage]", String(currentPage));

      let filterGroupIndex = 0;
      if (updatedFrom) {
        params.set(`searchCriteria[filter_groups][${filterGroupIndex}][filters][0][field]`, "updated_at");
        params.set(`searchCriteria[filter_groups][${filterGroupIndex}][filters][0][value]`, updatedFrom);
        params.set(`searchCriteria[filter_groups][${filterGroupIndex}][filters][0][condition_type]`, "gteq");
        filterGroupIndex += 1;
      }

      for (const filter of Array.isArray(filters) ? filters : []) {
        if (!filter?.field || filter.value === undefined || filter.value === null || filter.value === "") {
          continue;
        }
        params.set(`searchCriteria[filter_groups][${filterGroupIndex}][filters][0][field]`, String(filter.field));
        params.set(`searchCriteria[filter_groups][${filterGroupIndex}][filters][0][value]`, String(filter.value));
        params.set(
          `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][condition_type]`,
          String(filter.conditionType || "eq"),
        );
        filterGroupIndex += 1;
      }

      const separator = resourcePath.includes("?") ? "&" : "?";
      const queryString = params.toString().replace(/\+/g, "%20");
      const page = await this.apiGet(`${resourcePath}${separator}${queryString}`);
      const batch = Array.isArray(page?.items) ? page.items : [];
      items.push(...batch);

      const totalCount = Number(page?.total_count ?? items.length);
      onPage?.({
        resourcePath,
        currentPage,
        batchCount: batch.length,
        fetchedCount: items.length,
        totalCount,
      });
      if (batch.length < pageSize || items.length >= totalCount) {
        break;
      }
      currentPage += 1;
    }

    return items;
  }
}
