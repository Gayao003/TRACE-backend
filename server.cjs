
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const sql = require("mssql");
const crypto = require("crypto");

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const API_TOKEN = (process.env.API_TOKEN || "").trim();
const FIREBASE_PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || "velox-visa").trim();
const VELOXHQ_API_URL = (process.env.VELOXHQ_API_URL || "").trim().replace(/\/+$/, "");
const VELOXHQ_API_TOKEN = (process.env.VELOXHQ_API_TOKEN || "").trim();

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
  if (!FIREBASE_PROJECT_ID || typeof idToken !== "string") {
    return null;
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);

  if (header.alg !== "RS256" || !header.kid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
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

  const isValid = verifier.verify(publicKey, sig);
  return isValid ? payload : null;
}

const allowedOrigins = Array.from(
  new Set(
    [
      process.env.FRONTEND_ORIGIN,
      "https://trace-centro.vercel.app",
      "http://localhost:5173",
      "http://localhost:5174",
      "http://localhost:5175",
      "http://127.0.0.1:5173",
      "http://127.0.0.1:5174",
      "http://127.0.0.1:5175"
    ].filter(Boolean)
  )
);

app.use(cors({
  origin: allowedOrigins,
  allowedHeaders: ["Content-Type", "Authorization", "x-api-key"]
}));

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.use(express.json());

function safeTokenMatch(candidate, expected) {
  if (typeof candidate !== "string" || candidate.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
}

async function requireApiToken(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const headerKey =
    typeof req.headers["x-api-key"] === "string"
      ? req.headers["x-api-key"].trim()
      : "";

  // 1. Optional server-to-server API_TOKEN check (if configured)
  if (API_TOKEN && (safeTokenMatch(bearerToken, API_TOKEN) || safeTokenMatch(headerKey, API_TOKEN))) {
    return next();
  }

  // 2. Firebase ID Token verification for logged-in web users
  if (bearerToken) {
    try {
      const decoded = await verifyFirebaseIdToken(bearerToken);
      if (decoded) {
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

async function forwardToVeloxApi(path, { method = "GET", body } = {}) {
  const headers = {};
  if (VELOXHQ_API_TOKEN) {
    headers["x-api-key"] = VELOXHQ_API_TOKEN;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${VELOXHQ_API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { success: false, message: text || `Upstream HTTP ${response.status}` };
  }

  return { status: response.status, data };
}

// VeloxHQ database configuration
const veloxDbConfig = {
  server: process.env.VELOX_SQL_SERVER,
  port: Number(process.env.VELOX_SQL_PORT),
  database: process.env.VELOX_SQL_DATABASE,
  user: process.env.VELOX_SQL_USER,
  password: process.env.VELOX_SQL_PASSWORD,
  options: {
    encrypt: false,
    trustServerCertificate: true
  },
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000
  },
  connectionTimeout: 15000,
  requestTimeout: 30000
};

let veloxPool;

async function getVeloxPool() {
  if (veloxPool && veloxPool.connected) {
    return veloxPool;
  }

  if (!veloxPool) {
    veloxPool = new sql.ConnectionPool(veloxDbConfig);

    veloxPool.on("error", (err) => {
      console.error("VeloxHQ pool error:", err.message);
    });
  }

  if (!veloxPool.connected) {
    await veloxPool.connect();
  }

  return veloxPool;
}

// Generate inclusive date list using YYYY-MM-DD values
function getDateRange(startDate, endDate) {
  const dates = [];

  const current = new Date(`${startDate}T00:00:00.000Z`);
  const last = new Date(`${endDate}T00:00:00.000Z`);

  while (current <= last) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return dates;
}

// Basic API health check
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "MSSQL API is running",
    timestamp: new Date().toISOString()
  });
});

// VeloxHQ database connection test
app.get("/api/velox-health", requireApiToken, async (req, res) => {
  try {
    if (VELOXHQ_API_URL) {
      const upstream = await forwardToVeloxApi("/api/velox-health");
      return res.status(upstream.status).json(upstream.data);
    }

    const pool = await getVeloxPool();

    const result = await pool.request().query(`
      SELECT
        DB_NAME() AS DatabaseName,
        @@SERVERNAME AS ServerName,
        GETDATE() AS ServerDateTime
    `);

    res.json({
      success: true,
      message: "VeloxHQ connection successful",
      database: result.recordset[0]
    });

  } catch (error) {
    console.error("VeloxHQ connection failed:", error.message);

    res.status(500).json({
      success: false,
      message: "VeloxHQ connection failed",
      error: error.message
    });
  }
});

// Connection check matching /api/test-connection format
app.get("/api/test-connection", requireApiToken, async (req, res) => {
  try {
    if (VELOXHQ_API_URL) {
      const upstream = await forwardToVeloxApi("/api/velox-health");
      return res.status(upstream.status).json(
        upstream.data?.success
          ? { success: true, data: [upstream.data.database] }
          : upstream.data
      );
    }

    const pool = await getVeloxPool();

    const result = await pool.request().query(`
      SELECT
        @@SERVERNAME AS ServerName,
        DB_NAME() AS DatabaseName,
        SUSER_SNAME() AS ConnectedLogin,
        GETDATE() AS ServerDateTime
    `);

    res.json({
      success: true,
      data: result.recordset
    });
  } catch (error) {
    console.error("VeloxHQ test-connection failed:", error.message);

    res.status(500).json({
      success: false,
      message: "VeloxHQ connection failed",
      error: error.message
    });
  }
});

// Stations API
app.get("/api/stations", requireApiToken, async (req, res) => {
  try {
    if (VELOXHQ_API_URL) {
      const upstream = await forwardToVeloxApi("/api/stations");
      return res.status(upstream.status).json(upstream.data);
    }

    const pool = await getVeloxPool();

    const result = await pool.request().query(`
      SELECT
        ID AS StoreID,
        Name AS StoreName,
        StoreCode
      FROM dbo.Store
      ORDER BY Name;
    `);

    res.json({
      success: true,
      count: result.recordset.length,
      data: result.recordset
    });

  } catch (error) {
    console.error("Stations lookup failed:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve stations",
      error: error.message
    });
  }
});

// Cash Transactions API - Date Range, Shift and Station Filters
app.post("/api/cash-transactions", requireApiToken, async (req, res) => {
  try {
    if (VELOXHQ_API_URL) {
      const upstream = await forwardToVeloxApi("/api/cash-transactions", {
        method: "POST",
        body: req.body
      });
      return res.status(upstream.status).json(upstream.data);
    }

    const { startDate, endDate, shiftNo, storeId } = req.body;

    // Validate dates
    const isValidDate = (value) => {
      if (typeof value !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
      }

      const date = new Date(`${value}T00:00:00.000Z`);

      return !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
    };

    if (!isValidDate(startDate) || !isValidDate(endDate)) {
      return res.status(400).json({
        success: false,
        message: "Valid Start Date and End Date are required in YYYY-MM-DD format."
      });
    }

    if (startDate > endDate) {
      return res.status(400).json({
        success: false,
        message: "Start Date cannot be later than End Date."
      });
    }

    // Validate shift
    let selectedShift = null;

    if (
      shiftNo !== null &&
      shiftNo !== undefined &&
      shiftNo !== "" &&
      shiftNo !== "all"
    ) {
      selectedShift = Number(shiftNo);

      if (![1, 2, 3].includes(selectedShift)) {
        return res.status(400).json({
          success: false,
          message: "Shift must be 1, 2, 3, or all."
        });
      }
    }

    const pool = await getVeloxPool();

    // Retrieve available stations
    const stationResult = await pool.request().query(`
      SELECT
        ID AS StoreID,
        Name AS StoreName,
        StoreCode
      FROM dbo.Store
      ORDER BY Name;
    `);

    const allStations = stationResult.recordset;

    // Determine selected stations
    let selectedStations;

    if (
      storeId === "all" ||
      storeId === null ||
      storeId === undefined ||
      storeId === ""
    ) {
      selectedStations = allStations;
    } else {
      const selectedStoreId = Number(storeId);

      if (!Number.isInteger(selectedStoreId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid station ID."
        });
      }

      selectedStations = allStations.filter(
        (station) => station.StoreID === selectedStoreId
      );

      if (selectedStations.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Selected station was not found."
        });
      }
    }

    const dates = getDateRange(startDate, endDate);

    // Create one job for every selected date and station
    const jobs = [];

    for (const date of dates) {
      for (const station of selectedStations) {
        jobs.push({ date, station });
      }
    }

    const results = [];
    let nextJobIndex = 0;

    // Execute up to five stored procedure calls concurrently
    const worker = async () => {
      while (nextJobIndex < jobs.length) {
        const job = jobs[nextJobIndex++];

        const result = await pool.request()
          .input("TxnDate", sql.Date, job.date)
          .input("ShiftNo", sql.Int, selectedShift)
          .input("StoreID", sql.Int, job.station.StoreID)
          .execute("dbo.sp_GenerateRadarHQCashTransactions");

        const records = result.recordset || [];

        for (const record of records) {
          results.push({
            ...record,
            StationName: job.station.StoreName,
            StoreCode: job.station.StoreCode
          });
        }
      }
    };

    const workerCount = Math.min(5, jobs.length);

    await Promise.all(
      Array.from({ length: workerCount }, () => worker())
    );

    res.json({
      success: true,
      count: results.length,
      filters: {
        startDate,
        endDate,
        shiftNo: selectedShift,
        storeId: storeId || "all"
      },
      data: results
    });

  } catch (error) {
    console.error("Cash Transactions API error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to generate cash transactions.",
      error: error.message
    });
  }
});

// Start API server when run directly (e.g., `npm start`); export app for Vercel serverless
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`MSSQL API running at http://localhost:${PORT}`);
  });
}

module.exports = app;
