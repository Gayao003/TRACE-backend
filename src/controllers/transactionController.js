const config = require("../config/env");
const transactionModel = require("../models/transactionModel");
const { isValidDate, getInclusiveDayCount } = require("../utils/dateUtils");

async function generateCashTransactions(req, res) {
  try {
    const { startDate, endDate, shiftNo, storeId } = req.body || {};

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

    if (getInclusiveDayCount(startDate, endDate) > config.maxDateRangeDays) {
      return res.status(400).json({
        success: false,
        message: `Date range cannot exceed ${config.maxDateRangeDays} days per request.`
      });
    }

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

    let sanitizedStoreId = "all";
    if (
      storeId !== "all" &&
      storeId !== null &&
      storeId !== undefined &&
      storeId !== ""
    ) {
      const parsedStoreId = Number(storeId);
      if (!Number.isInteger(parsedStoreId) || parsedStoreId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid station ID."
        });
      }
      sanitizedStoreId = parsedStoreId;
    }

    const result = await transactionModel.getCashTransactions({
      startDate,
      endDate,
      shiftNo: selectedShift,
      storeId: sanitizedStoreId
    });

    return res.status(result.status).json(result.data);
  } catch (error) {
    console.error("Cash Transactions API error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to generate cash transactions."
    });
  }
}

module.exports = { generateCashTransactions };
