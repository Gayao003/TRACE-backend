const crypto = require("crypto");
const config = require("../config/env");

const FIREBASE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let cachedJwks = { keys: [], expiresAt: 0 };

async function getFirebasePublicKeys() {
  if (cachedJwks.keys.length > 0 && Date.now() < cachedJwks.expiresAt) {
    return cachedJwks.keys;
  }

  const response = await fetch(FIREBASE_JWKS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch Firebase public keys (HTTP ${response.status})`);
  }

  const data = await response.json();
  const cacheControl = response.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;

  cachedJwks = {
    keys: Array.isArray(data.keys) ? data.keys : [],
    expiresAt: Date.now() + maxAgeSec * 1000
  };
  return cachedJwks.keys;
}

function decodeBase64UrlJson(segment) {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
  const json = Buffer.from(padded, "base64").toString("utf8");
  return JSON.parse(json);
}

async function verifyFirebaseIdToken(idToken) {
  if (!config.firebaseProjectId || typeof idToken !== "string") {
    return null;
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);

  if (header.alg !== "RS256" || !header.kid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${config.firebaseProjectId}`;

  if (
    payload.aud !== config.firebaseProjectId ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== "string" ||
    payload.sub.length === 0 ||
    typeof payload.exp !== "number" ||
    payload.exp <= nowSec ||
    typeof payload.iat !== "number" ||
    payload.iat > nowSec + 300
  ) {
    return null;
  }

  const keys = await getFirebasePublicKeys();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const sig = Buffer.from(
    signatureB64.replace(/-/g, "+").replace(/_/g, "/"),
    "base64"
  );

  return verifier.verify(publicKey, sig) ? payload : null;
}

async function checkFirestoreUserActive(uid, idToken) {
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      config.firebaseProjectId
    )}/databases/(default)/documents/visa_users/${encodeURIComponent(uid)}`;

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` }
    });

    if (!response.ok) {
      return { active: true };
    }

    const doc = await response.json();
    const isActiveField = doc?.fields?.isActive;
    if (isActiveField && isActiveField.booleanValue === false) {
      return { active: false };
    }

    return { active: true };
  } catch {
    return { active: true };
  }
}

function isEmailAuthorized(email) {
  if (config.allowedEmails.size === 0 && config.allowedEmailDomains.size === 0) {
    return true;
  }
  if (typeof email !== "string" || !email.includes("@")) {
    return false;
  }
  const normalized = email.trim().toLowerCase();
  const domain = normalized.split("@")[1];
  return config.allowedEmails.has(normalized) || config.allowedEmailDomains.has(domain);
}

function safeTokenMatch(candidate, expected) {
  if (typeof candidate !== "string" || candidate.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
}

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const headerKey =
    typeof req.headers["x-api-key"] === "string"
      ? req.headers["x-api-key"].trim()
      : "";

  if (
    config.apiToken &&
    (safeTokenMatch(bearerToken, config.apiToken) ||
      safeTokenMatch(headerKey, config.apiToken))
  ) {
    return next();
  }

  if (bearerToken) {
    try {
      const decoded = await verifyFirebaseIdToken(bearerToken);
      if (decoded) {
        if (!isEmailAuthorized(decoded.email)) {
          return res.status(403).json({
            success: false,
            message: "Forbidden: your account is not authorized to access this API."
          });
        }

        const userStatus = await checkFirestoreUserActive(decoded.sub, bearerToken);
        if (!userStatus.active) {
          return res.status(403).json({
            success: false,
            message: "Forbidden: your account has been deactivated."
          });
        }

        req.user = decoded;
        return next();
      }
    } catch (err) {
      console.error("Auth verification error:", err.message);
    }
  }

  return res.status(401).json({
    success: false,
    message: "Unauthorized: valid login session required."
  });
}

module.exports = { requireAuth };
