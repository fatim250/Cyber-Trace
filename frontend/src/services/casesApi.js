import { apiRequest } from "./apiClient.js";

const CASES_BASE = "/api/v1/cases";

function request(path = "", options = {}) {
  return apiRequest(`${CASES_BASE}${path}`, {
    ...options,
    requireJson: options.method !== "DELETE",
    networkErrorMessage: "Cannot reach the Cases API.",
  });
}

function validateCase(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    typeof value.caseNumber !== "string" ||
    typeof value.title !== "string" ||
    typeof value.status !== "string"
  ) {
    throw new Error("The case API returned a record in an unsupported format.");
  }
  return value;
}

export async function getCaseMetrics({ signal } = {}) {
  const result = await request("/metrics", { signal });
  const fields = ["totalCases", "openCases", "criticalCases", "resolvedCases"];
  if (!fields.every((field) => Number.isInteger(result?.[field]) && result[field] >= 0)) {
    throw new Error("The case metrics API returned an unsupported format.");
  }
  return result;
}

export async function getCases({ query = "", status = "", severity = "", skip = 0, limit = 50, signal } = {}) {
  const params = new URLSearchParams({ skip: String(skip), limit: String(limit) });
  if (query.trim()) params.set("q", query.trim());
  if (status) params.set("status", status);
  if (severity) params.set("severity", severity);

  const result = await request(`?${params.toString()}`, { signal });
  if (
    !Array.isArray(result.items) ||
    !Number.isInteger(result.total) ||
    !Number.isInteger(result.page) ||
    !Number.isInteger(result.size)
  ) {
    throw new Error("The case API returned a list in an unsupported format.");
  }
  return { ...result, items: result.items.map(validateCase) };
}

export async function getCase(caseNumber, { signal } = {}) {
  return validateCase(await request(`/${encodeURIComponent(caseNumber)}`, { signal }));
}

export async function createCase(values) {
  return validateCase(await request("", { method: "POST", body: JSON.stringify(values) }));
}

export async function updateCase(caseNumber, values) {
  return validateCase(
    await request(`/${encodeURIComponent(caseNumber)}`, {
      method: "PATCH",
      body: JSON.stringify(values),
    }),
  );
}

export async function deleteCase(caseNumber) {
  await request(`/${encodeURIComponent(caseNumber)}`, { method: "DELETE" });
}
