const config = require("../config/env");
const transactionModel = require("../models/transactionModel");
const { isValidDate, getInclusiveDayCount } = require("../utils/dateUtils");

function parseReportFilters(body) {
  const { startDate, endDate, shiftNo, storeId } = body || {};

  if (!isValidDate(startDate) || !isValidDate(endDate)) {
    return { error: "Valid Start Date and End Date are required in YYYY-MM-DD format." };
  }

  if (startDate > endDate) {
    return { error: "Start Date cannot be later than End Date." };
  }

  if (getInclusiveDayCount(startDate, endDate) > config.maxDateRangeDays) {
    return { error: `Date range cannot exceed ${config.maxDateRangeDays} days per request.` };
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
      return { error: "Shift must be 1, 2, 3, or all." };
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
      return { error: "Invalid station ID." };
    }
    sanitizedStoreId = parsedStoreId;
  }

  return {
    filters: {
      startDate,
      endDate,
      shiftNo: selectedShift,
      storeId: sanitizedStoreId
    }
  };
}

function createReportHandler(modelFn, errorMessage) {
  return async (req, res) => {
    try {
      const { filters, error } = parseReportFilters(req.body);
      if (error) {
        return res.status(400).json({ success: false, message: error });
      }

      const result = await modelFn(filters);
      return res.status(result.status).json(result.data);
    } catch (err) {
      console.error(`${errorMessage}:`, err.message);
      return res.status(500).json({
        success: false,
        message: errorMessage
      });
    }
  };
}

module.exports = {
  generateCashTransactions: createReportHandler(
    transactionModel.getCashTransactions,
    "Failed to generate cash transactions."
  ),
  generateCashlessTransactions: createReportHandler(
    transactionModel.getCashlessTransactions,
    "Failed to generate cashless transactions."
  ),
  generateCreditTransactions: createReportHandler(
    transactionModel.getCreditTransactions,
    "Failed to generate credit transactions."
  ),
  generateMeterReading: createReportHandler(
    transactionModel.getMeterReadings,
    "Failed to generate meter reading report."
  )
};
