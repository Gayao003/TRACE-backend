const stationModel = require("../models/stationModel");

async function listStations(req, res) {
  try {
    const result = await stationModel.getAllStations();
    return res.status(result.status).json(result.data);
  } catch (error) {
    console.error("Stations lookup failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve stations."
    });
  }
}

module.exports = { listStations };
