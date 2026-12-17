const config = require("../config/env");
const { sql, getVeloxPool } = require("../config/database");
const { forwardToVeloxApi } = require("../utils/veloxProxy");
const { getDateRange } = require("../utils/dateUtils");

const REPORT_CONFIG = {
  cash: {
    endpoint: "/api/cash-transactions",
    procedure: "dbo.sp_GenerateRadarHQCashTransactions",
    expandAllShifts: false,
    includeTxnDate: false
  },
  cashless: {
    endpoint: "/api/cashless-transactions",
    procedure: "dbo.sp_GenerateRadarHQCashlessTransactions",
    expandAllShifts: false,
    includeTxnDate: false
  },
  credit: {
    endpoint: "/api/credit-transactions",
    procedure: "dbo.sp_GenerateRadarHQCreditSalesTransactions",
    expandAllShifts: false,
    includeTxnDate: false
  },
  meterReading: {
    endpoint: "/api/meter-reading",
    procedure: "dbo.sp_RadarHQMeterReading",
    expandAllShifts: true,
    includeTxnDate: true
  }
};

/**
 * Read-only transaction & meter-reading report queries from VeloxHQ.
 */
async function executeReport(reportType, { startDate, endDate, shiftNo, storeId }) {
  const cfg = REPORT_CONFIG[reportType];
  if (!cfg) {
    throw new Error(`Unknown report type: ${reportType}`);
  }

  if (config.veloxHqApiUrl) {
    return forwardToVeloxApi(cfg.endpoint, {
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
  const shifts = cfg.expandAllShifts
    ? (shiftNo === null ? [1, 2, 3] : [shiftNo])
    : [shiftNo];

  const jobs = [];
  for (const date of dates) {
    for (const station of selectedStations) {
      for (const shift of shifts) {
        jobs.push({ date, station, shift });
      }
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
        .input("ShiftNo", sql.Int, job.shift)
        .input("StoreID", sql.Int, job.station.StoreID)
        .execute(cfg.procedure);

      const records = result.recordset || [];
      for (const record of records) {
        results.push({
          ...record,
          ...(cfg.includeTxnDate ? { TxnDate: job.date } : {}),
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

module.exports = {
  getCashTransactions: (params) => executeReport("cash", params),
  getCashlessTransactions: (params) => executeReport("cashless", params),
  getCreditTransactions: (params) => executeReport("credit", params),
  getMeterReadings: (params) => executeReport("meterReading", params)
};
