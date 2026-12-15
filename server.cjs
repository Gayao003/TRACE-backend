const app = require("./src/app");
const config = require("./src/config/env");

if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`MSSQL API (read-only) running at http://localhost:${config.port}`);
  });
}

module.exports = app;
