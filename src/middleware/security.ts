import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export interface SecurityMiddlewareOptions {
  allowedOrigins?: string[];
  enableRequestLogs?: boolean;
}

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  keyGenerator?: (req: Request) => string;
}

export interface RequestWithContext extends Request {
  requestId?: string;
}

const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{8,64}$/;

export function parseAllowedOrigins(raw = process.env.CORS_ALLOWED_ORIGINS || ""): Set<string> {
  const set = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      set.add(parsed.origin);
    } catch {
      // Ignore malformed origin entries safely
    }
  }
  return set;
}

function getRequestHostOrigin(req: Request): string | null {
  const host = req.get("host");
  if (!host) return null;
  const forwardedProto = req.headers["x-forwarded-proto"];
  const proto =
    typeof forwardedProto === "string" && forwardedProto.trim()
      ? forwardedProto.split(",")[0].trim()
      : req.protocol || "http";
  return `${proto}://${host}`;
}

export function createCorsMiddleware(configuredOrigins?: string[]) {
  const explicitAllowed =
    configuredOrigins !== undefined
      ? new Set(
          configuredOrigins
            .map((item) => {
              try {
                return new URL(item.trim()).origin;
              } catch {
                return "";
              }
            })
            .filter(Boolean),
        )
      : parseAllowedOrigins();

  return (req: Request, res: Response, next: NextFunction) => {
    const originHeader = req.headers.origin;
    if (!originHeader || typeof originHeader !== "string") {
      return next();
    }

    let normalizedOrigin = "";
    try {
      normalizedOrigin = new URL(originHeader).origin;
    } catch {
      return res.status(403).json({
        error: {
          code: "cors_forbidden",
          message: "Malformed Origin header rejected by CORS policy.",
        },
      });
    }

    const sameOrigin = getRequestHostOrigin(req);
    const isSameOrigin = sameOrigin !== null && normalizedOrigin === sameOrigin;
    const isExplicitlyAllowed = explicitAllowed.has(normalizedOrigin);

    if (!isSameOrigin && !isExplicitlyAllowed) {
      res.setHeader("Vary", "Origin");
      return res.status(403).json({
        error: {
          code: "cors_forbidden",
          message: "Cross-origin request denied by CyberTrace CORS policy.",
        },
      });
    }

    res.setHeader("Access-Control-Allow-Origin", normalizedOrigin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, X-Request-Id, X-CyberTrace-Desktop-Token",
    );
    res.setHeader("Access-Control-Max-Age", "600");

    if (req.method === "OPTIONS") {
      return res.status(204).send();
    }
    return next();
  };
}

export function createDesktopTokenMiddleware(expectedToken?: string) {
  const token = expectedToken?.trim() || "";
  if (!token) {
    return (_req: Request, _res: Response, next: NextFunction) => next();
  }
  const expectedBuf = Buffer.from(token, "utf8");

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "OPTIONS") {
      return next();
    }
    const rawHeader = req.headers["x-cybertrace-desktop-token"];
    const supplied = typeof rawHeader === "string" ? rawHeader.trim() : "";
    if (!supplied) {
      return res.status(401).json({
        error: {
          code: "desktop_token_required",
          message: "Desktop session token is required to access the local CyberTrace backend.",
        },
      });
    }
    const suppliedBuf = Buffer.from(supplied, "utf8");
    if (
      suppliedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(suppliedBuf, expectedBuf)
    ) {
      return res.status(401).json({
        error: {
          code: "desktop_token_invalid",
          message: "Invalid desktop session token.",
        },
      });
    }
    return next();
  };
}

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

  const forwardedProto = req.headers["x-forwarded-proto"];
  const isHttps =
    req.secure || (typeof forwardedProto === "string" && forwardedProto.split(",")[0].trim() === "https");
  if (isHttps) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  if (req.path.startsWith("/api/") || req.path.startsWith("/health")) {
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    if (!res.getHeader("Cache-Control")) {
      res.setHeader("Cache-Control", "no-store");
    }
  }

  return next();
}

export function createRequestCorrelationMiddleware(options: { enableLogs?: boolean } = {}) {
  const enableLogs = options.enableLogs ?? process.env.CYBERTRACE_REQUEST_LOGS !== "false";

  return (req: RequestWithContext, res: Response, next: NextFunction) => {
    const incomingId = req.headers["x-request-id"];
    const requestId =
      typeof incomingId === "string" && SAFE_REQUEST_ID_PATTERN.test(incomingId.trim())
        ? incomingId.trim()
        : crypto.randomUUID();

    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);

    if (!enableLogs) {
      return next();
    }

    const startedAt = process.hrtime.bigint();
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const auth = (req as Request & { auth?: { uid?: string; organizationId?: number } }).auth;
      const entry = {
        ts: new Date().toISOString(),
        level: res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
        event: "http_request",
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        orgId: auth?.organizationId ?? null,
        uid: auth?.uid ? `${auth.uid.slice(0, 6)}...` : null,
      };
      console.log(JSON.stringify(entry));
    });

    return next();
  };
}

export function createRateLimiter(options: RateLimiterOptions) {
  const windowMs = Math.max(1000, options.windowMs);
  const max = Math.max(1, options.max);
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [key, bucket] of buckets.entries()) {
        if (bucket.resetAt <= now) {
          buckets.delete(key);
        }
      }
    }

    const identity =
      options.keyGenerator?.(req) ||
      (req as Request & { auth?: { uid?: string } }).auth?.uid ||
      req.ip ||
      req.socket?.remoteAddress ||
      "anonymous";

    const bucketKey = `${options.keyPrefix}:${identity}`;
    const existing = buckets.get(bucketKey);

    let bucket: { count: number; resetAt: number };
    if (!existing || existing.resetAt <= now) {
      bucket = { count: 1, resetAt: now + windowMs };
      buckets.set(bucketKey, bucket);
    } else {
      existing.count += 1;
      bucket = existing;
    }

    const remaining = Math.max(0, max - bucket.count);
    const resetSeconds = Math.ceil((bucket.resetAt - now) / 1000);

    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      res.setHeader("Retry-After", String(Math.max(1, resetSeconds)));
      return res.status(429).json({
        error: {
          code: "rate_limit_exceeded",
          message: "Rate limit exceeded. Please wait briefly before retrying.",
        },
      });
    }

    return next();
  };
}
