const path = require("path");

require("dotenv").config({
  path: path.resolve(__dirname, "../../.env")
});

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

const allowedEmails = new Set(
  (process.env.ALLOWED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);

const allowedEmailDomains = new Set(
  (process.env.ALLOWED_EMAIL_DOMAINS || "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean)
);

module.exports = {
  port: Number(process.env.PORT) || 3001,
  apiToken: (process.env.API_TOKEN || "").trim(),
  firebaseProjectId: (process.env.FIREBASE_PROJECT_ID || "velox-visa").trim(),
  veloxHqApiUrl: (process.env.VELOXHQ_API_URL || "").trim().replace(/\/+$/, ""),
  veloxHqApiToken: (process.env.VELOXHQ_API_TOKEN || "").trim(),
  allowedOrigins,
  allowedEmails,
  allowedEmailDomains,
  maxDateRangeDays: 93,
  rateLimitWindowMs: 60 * 1000,
  rateLimitMaxRequests: 60,
  mssql: {
    server: process.env.VELOX_SQL_SERVER,
    port: Number(process.env.VELOX_SQL_PORT),
    database: process.env.VELOX_SQL_DATABASE,
    user: process.env.VELOX_SQL_USER,
    password: process.env.VELOX_SQL_PASSWORD
  }
};
