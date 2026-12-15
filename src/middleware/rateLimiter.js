const config = require("../config/env");

const rateLimitStore = new Map();

function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function rateLimiter(req, res, next) {
  const now = Date.now();
  const key = `${getClientIp(req)}:${req.user?.sub || "anon"}`;
  const entry = rateLimitStore.get(key);

  if (!entry || now > entry.resetAt) {
    rateLimitStore.set(key, {
      count: 1,
      resetAt: now + config.rateLimitWindowMs
    });
    return next();
  }

  entry.count += 1;
  if (entry.count > config.rateLimitMaxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader("Retry-After", String(retryAfterSec));
    return res.status(429).json({
      success: false,
      message: "Too many requests. Please slow down and try again shortly."
    });
  }

  return next();
}

module.exports = { rateLimiter };
