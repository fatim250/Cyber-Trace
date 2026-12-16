const DEFAULT_OAUTH_HOSTS = new Set([
  "accounts.google.com",
  "apis.google.com",
  "accounts.youtube.com",
  "ssl.gstatic.com",
  "gsi.gstatic.com",
]);

export function normalizeAuthDomain(authDomain?: string | null): string {
  const trimmed = (authDomain || "").trim().toLowerCase();
  if (!trimmed) return "";
  return trimmed.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

export function isLoopbackOrigin(urlString: string, expectedPort?: number | null): boolean {
  if (!urlString) return false;
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") return false;
  if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    return false;
  }
  if (expectedPort !== undefined && expectedPort !== null) {
    return Number(parsed.port) === expectedPort;
  }
  return Boolean(parsed.port);
}

export function isAllowedOAuthPopupUrl(urlString: string, authDomain?: string | null): boolean {
  if (urlString === "about:blank") return true;
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (DEFAULT_OAUTH_HOSTS.has(host)) {
    return true;
  }
  const normalizedAuthDomain = normalizeAuthDomain(authDomain);
  if (normalizedAuthDomain && host === normalizedAuthDomain) {
    return true;
  }
  return false;
}

export function isSafeExternalHttpUrl(urlString: string): boolean {
  if (!urlString) return false;
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  return parsed.protocol === "https:";
}

export function sanitizeExternalUrl(urlString: string): string | null {
  if (!isSafeExternalHttpUrl(urlString)) return null;
  try {
    return new URL(urlString).toString();
  } catch {
    return null;
  }
}

export function isAllowedIpcSenderUrl(
  urlString: string,
  expectedPort: number | null,
  loadingFileUrl?: string | null,
): boolean {
  if (!urlString) return false;
  if (expectedPort !== null && isLoopbackOrigin(urlString, expectedPort)) {
    return true;
  }
  if (loadingFileUrl) {
    try {
      const senderUrl = new URL(urlString);
      const expectedLoadingUrl = new URL(loadingFileUrl);
      if (
        senderUrl.protocol === "file:" &&
        expectedLoadingUrl.protocol === "file:" &&
        senderUrl.pathname === expectedLoadingUrl.pathname
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function buildDesktopCspHeader(appOrigin: string, authDomain?: string | null): string {
  const safeOrigin = (() => {
    try {
      return new URL(appOrigin).origin;
    } catch {
      return "'self'";
    }
  })();

  const normalizedDomain = normalizeAuthDomain(authDomain);
  const authHostSource = normalizedDomain ? `https://${normalizedDomain}` : "";
  const frameSources = ["'self'", "https://accounts.google.com", authHostSource]
    .filter(Boolean)
    .join(" ");
  const connectSources = [
    "'self'",
    safeOrigin,
    "https://identitytoolkit.googleapis.com",
    "https://securetoken.googleapis.com",
    "https://www.googleapis.com",
    "https://*.firebaseio.com",
    authHostSource,
  ]
    .filter(Boolean)
    .join(" ");

  return [
    "default-src 'self'",
    "script-src 'self' https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https://*.googleusercontent.com https://*.ggpht.com",
    `connect-src ${connectSources}`,
    `frame-src ${frameSources}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function redactUrlQuery(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "[invalid-url]";
  }
}
