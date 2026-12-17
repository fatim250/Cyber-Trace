import { apiRequest } from "./apiClient.js";

const DASHBOARD_PATH = "/api/v1/dashboard/overview";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateDashboardPayload(payload) {
  const valid =
    isRecord(payload) &&
    isRecord(payload.metrics) &&
    Array.isArray(payload.cases) &&
    isRecord(payload.evidenceIntegrity) &&
    Array.isArray(payload.evidenceIntegrity.verificationChecks) &&
    Array.isArray(payload.activityEvents) &&
    isRecord(payload.analytics);

  if (!valid) {
    throw new Error("The dashboard API returned data in an unsupported format.");
  }

  return payload;
}

export async function loadDashboardData({ signal } = {}) {
  const payload = validateDashboardPayload(
    await apiRequest(DASHBOARD_PATH, {
      signal,
      requireJson: true,
      fallbackErrorMessage: "Dashboard data could not be loaded.",
    }),
  );
  return { mode: "live", data: payload };
}
