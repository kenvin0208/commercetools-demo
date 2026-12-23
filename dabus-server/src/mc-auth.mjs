import crypto from "node:crypto";

const jwksCache = new Map();

function decodeBase64Url(input) {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
  return Buffer.from(padded, "base64");
}

async function getJwksKeys(jwksUrl) {
  const cached = jwksCache.get(jwksUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.keys;
  }
  const response = await fetch(jwksUrl, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    throw new Error(`Unable to fetch Merchant Center JWKS (${response.status})`);
  }
  const body = await response.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  jwksCache.set(jwksUrl, { keys, expiresAt: Date.now() + 15 * 60 * 1000 });
  return keys;
}

/**
 * Verifies a commercetools Merchant Center proxy JWT when MC_JWT_REQUIRED=true.
 */
export async function verifyMerchantCenterJwt(authHeader, expectedProjectKey, mcRegion = "australia-southeast1.gcp") {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw Object.assign(new Error("Missing Merchant Center authorization header"), { statusCode: 401 });
  }
  const token = authHeader.slice(7).trim();
  const segments = token.split(".");
  if (segments.length !== 3) {
    throw Object.assign(new Error("Malformed JWT"), { statusCode: 401 });
  }

  const [headerB64, payloadB64, sigB64] = segments;
  const header = JSON.parse(decodeBase64Url(headerB64).toString("utf8"));
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString("utf8"));

  if (payload.exp && Date.now() >= payload.exp * 1000) {
    throw Object.assign(new Error("Merchant Center token expired"), { statusCode: 401 });
  }

  const jwksUrl = `https://mc-api.${mcRegion}.commercetools.com/.well-known/jwks.json`;
  const keys = await getJwksKeys(jwksUrl);
  const jwk = keys.find((key) => key.kid === header.kid) || keys[0];
  if (!jwk) {
    throw Object.assign(new Error("Matching JWKS key not found"), { statusCode: 401 });
  }

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const verifierAlg = header.alg === "RS512" ? "RSA-SHA512" : "RSA-SHA256";
  const valid = crypto.verify(
    verifierAlg,
    Buffer.from(`${headerB64}.${payloadB64}`),
    publicKey,
    decodeBase64Url(sigB64),
  );

  if (!valid) {
    throw Object.assign(new Error("Invalid Merchant Center JWT signature"), { statusCode: 401 });
  }

  const claimProjectKey = payload?.["https://mc-api.commercetools.com/claims/project_key"] || payload?.project_key;
  if (expectedProjectKey && claimProjectKey && claimProjectKey !== expectedProjectKey) {
    throw Object.assign(new Error("Project key mismatch in Merchant Center JWT"), { statusCode: 403 });
  }

  return payload;
}
