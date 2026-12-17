import { buildAuthHeaders } from "./authToken.js";

const RAW_API_BASE_URL = import.meta.env.VITE_CYBERTRACE_API_URL?.trim() || "";
const NORMALIZED_BASE_URL = RAW_API_BASE_URL.replace(/\/+$/, "");

export function resolveApiUrl(path = "") {
  if (!path) return NORMALIZED_BASE_URL || "/";
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${NORMALIZED_BASE_URL}${normalizedPath}`;
}

export function extractApiErrorMessage(payload, statusCode, fallbackMessage) {
  const apiError = payload?.error;
  if (typeof apiError?.message === "string" && apiError.message.trim()) {
    return apiError.message;
  }
  const detail = payload?.detail;
  if (statusCode === 404 && detail === "Not Found") {
    return "API route not found (HTTP 404).";
  }
  if ((statusCode === 502 || statusCode === 503) && typeof detail !== "string") {
    return `Service is unavailable (HTTP ${statusCode}).`;
  }
  if (typeof detail === "string" && detail.trim()) {
    return detail;
  }
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => item?.msg).filter((msg) => typeof msg === "string");
    if (messages.length > 0) return messages.join(" ");
  }
  return fallbackMessage || `Request failed (HTTP ${statusCode}).`;
}

export async function apiRequest(path, options = {}) {
  let response;
  try {
    const headers = await buildAuthHeaders({
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    });
    response = await fetch(resolveApiUrl(path), {
      ...options,
      headers,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (error instanceof TypeError) {
      throw new Error(options.networkErrorMessage || "Cannot reach the CyberTrace API server.");
    }
    throw error;
  }

  if (response.status === 204) return null;

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      if (response.ok) {
        throw new Error("Unsupported server response format.");
      }
    }
  }

  if (!response.ok) {
    throw new Error(extractApiErrorMessage(payload, response.status, options.fallbackErrorMessage));
  }

  if (options.requireJson && payload === null) {
    throw new Error("The server returned an empty response.");
  }

  return payload;
}
