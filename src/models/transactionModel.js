const config = require("../config/env");
const { sql, getVeloxPool } = require("../config/database");
const { forwardToVeloxApi } = require("../utils/veloxProxy");
const { getDateRange } = require("../utils/dateUtils");

/**
 * Read-only cash transaction report queries from VeloxHQ.
 */
async function getCashTransactions({ startDate, endDate, shiftNo, storeId }) {
  if (config.veloxHqApiUrl) {
    return forwardToVeloxApi("/api/cash-transactions", {
      method: "POST",
      body: { startDate, endDate, shiftNo, storeId }
    });
  }

  const pool = await getVeloxPool();
  const stationResult = await pool.request().query(`
    SELECT
      ID AS StoreID,
      Name AS StoreName,
      StoreCode
    FROM dbo.Store
    ORDER BY Name;
  `);

  const allStations = stationResult.recordset;
  let selectedStations;

  if (storeId === "all") {
    selectedStations = allStations;
  } else {
    selectedStations = allStations.filter((s) => s.StoreID === storeId);
    if (selectedStations.length === 0) {
      return {
        status: 400,
        data: { success: false, message: "Selected station was not found." }
      };
    }
  }

  const dates = getDateRange(startDate, endDate);
  const jobs = [];
  for (const date of dates) {
    for (const station of selectedStations) {
      jobs.push({ date, station });
    }
  }

  const results = [];
  let nextJobIndex = 0;

  const worker = async () => {
    while (nextJobIndex < jobs.length) {
      const job = jobs[nextJobIndex++];
      const result = await pool
        .request()
        .input("TxnDate", sql.Date, job.date)
        .input("ShiftNo", sql.Int, shiftNo)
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
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    status: 200,
    data: {
      success: true,
      count: results.length,
      filters: { startDate, endDate, shiftNo, storeId },
      data: results
    }
  };
}

module.exports = { getCashTransactions };
