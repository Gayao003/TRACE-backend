const WRITE_METHODS = new Set(["PUT", "PATCH", "DELETE"]);

/**
 * Enforces that this MSSQL API is strictly read-only.
 * All create/edit/delete operations belong in Firebase Firestore.
 */
function readOnlyGuard(req, res, next) {
  if (WRITE_METHODS.has(req.method.toUpperCase())) {
    return res.status(405).json({
      success: false,
      message: "Method not allowed: MSSQL API is strictly read-only."
    });
  }
  return next();
}

module.exports = { readOnlyGuard };
