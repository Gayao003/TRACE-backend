const config = require("../config/env");

async function forwardToVeloxApi(endpointPath, { method = "GET", body } = {}) {
  const headers = {};
  if (config.veloxHqApiToken) {
    headers["x-api-key"] = config.veloxHqApiToken;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${config.veloxHqApiUrl}${endpointPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { success: false, message: "Upstream service returned an invalid response." };
  }

  return { status: response.status, data };
}

module.exports = { forwardToVeloxApi };
