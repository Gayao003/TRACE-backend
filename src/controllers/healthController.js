const config = require("../config/env");
const { getVeloxPool } = require("../config/database");
const { forwardToVeloxApi } = require("../utils/veloxProxy");

function getHealth(req, res) {
  res.json({
    success: true,
    message: "MSSQL API is running (read-only)",
    timestamp: new Date().toISOString()
  });
}

async function getVeloxHealth(req, res) {
  try {
    if (config.veloxHqApiUrl) {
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

    return res.json({
      success: true,
      message: "VeloxHQ connection successful",
      database: result.recordset[0]
    });
  } catch (error) {
    console.error("VeloxHQ connection failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Database service unavailable."
    });
  }
}

async function testConnection(req, res) {
  try {
    if (config.veloxHqApiUrl) {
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

    return res.json({
      success: true,
      data: result.recordset
    });
  } catch (error) {
    console.error("VeloxHQ test-connection failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Database service unavailable."
    });
  }
}

module.exports = { getHealth, getVeloxHealth, testConnection };
