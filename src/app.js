const express = require("express");
const cors = require("cors");
const config = require("./config/env");
const { securityHeaders } = require("./middleware/securityHeaders");
const { rateLimiter } = require("./middleware/rateLimiter");
const { readOnlyGuard } = require("./middleware/readOnlyGuard");
const apiRoutes = require("./routes/apiRoutes");

const app = express();
app.disable("x-powered-by");

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || config.allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("CORS origin not allowed"));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-api-key"]
  })
);

app.use(securityHeaders);
app.use(readOnlyGuard);
app.use(express.json({ limit: "16kb" }));
app.use(rateLimiter);

// Clean error handling for CORS & malformed JSON
app.use((err, req, res, next) => {
  if (err && err.message === "CORS origin not allowed") {
    return res.status(403).json({
      success: false,
      message: "Forbidden: origin not allowed."
    });
  }
  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON request body."
    });
  }
  return next(err);
});

app.use("/api", apiRoutes);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Endpoint not found."
  });
});

module.exports = app;
