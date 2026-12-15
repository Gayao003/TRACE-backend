const sql = require("mssql");
const config = require("./env");

const veloxDbConfig = {
  server: config.mssql.server,
  port: config.mssql.port,
  database: config.mssql.database,
  user: config.mssql.user,
  password: config.mssql.password,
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

module.exports = { sql, getVeloxPool };
