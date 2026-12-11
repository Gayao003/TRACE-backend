
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const sql = require("mssql");

const app = express();
const PORT = 3001;

app.use(cors({
  origin: [
    "http://localhost:5173",
    "https://trace-centro.vercel.app",
    "http://localhost:5174",
    "http://localhost:5175",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:5175"
  ]
}));

app.use(express.json());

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
app.get("/api/velox-health", async (req, res) => {
  try {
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

// Stations API
app.get("/api/stations", async (req, res) => {
  try {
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
app.post("/api/cash-transactions", async (req, res) => {
  try {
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

// Start API server
app.listen(PORT, () => {
  console.log(`MSSQL API running at http://localhost:${PORT}`);
});
