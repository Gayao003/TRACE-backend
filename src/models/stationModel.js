const config = require("../config/env");
const { getVeloxPool } = require("../config/database");
const { forwardToVeloxApi } = require("../utils/veloxProxy");

/**
 * Read-only station queries from VeloxHQ.
 */
async function getAllStations() {
  if (config.veloxHqApiUrl) {
    return forwardToVeloxApi("/api/stations");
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

  return {
    status: 200,
    data: {
      success: true,
      count: result.recordset.length,
      data: result.recordset
    }
  };
}

module.exports = { getAllStations };
