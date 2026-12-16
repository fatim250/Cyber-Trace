import type { NextFunction, Request, Response } from "express";

import type { AuthenticatedPrincipal } from "../auth/rbac.ts";
import { DomainError, type CyberTraceRepository } from "../db/repository.ts";
import { adminAuth } from "../lib/firebase-admin.ts";

export interface VerifiedTokenPayload {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string;
}

export type TokenVerifier = (token: string) => Promise<VerifiedTokenPayload>;

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedPrincipal;
  requestId?: string;
}

export const defaultTokenVerifier: TokenVerifier = async (token: string) => {
  const decoded = await adminAuth.verifyIdToken(token);
  return {
    uid: decoded.uid,
    email: decoded.email,
    emailVerified: decoded.email_verified === true,
    name: decoded.name,
    picture: decoded.picture,
  };
};

export function createRequireAuth(
  repository: CyberTraceRepository,
  verifyToken: TokenVerifier = defaultTokenVerifier,
) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        error: {
          code: "unauthorized",
          message: "Authentication required. Please sign in with Google.",
        },
      });
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token || token.length > 8192) {
      return res.status(401).json({
        error: {
          code: "unauthorized",
          message: "Authentication token is invalid or empty.",
        },
      });
    }

    let decoded: VerifiedTokenPayload;
    try {
      decoded = await verifyToken(token);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "invalid_token";
      console.warn(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "warn",
          event: "auth_token_rejected",
          requestId: req.requestId || null,
          path: req.path,
          reason: reason.slice(0, 120),
        }),
      );
      return res.status(401).json({
        error: {
          code: "invalid_token",
          message: "Session expired or invalid. Please sign in again.",
        },
      });
    }

    if (!decoded || typeof decoded.uid !== "string" || !decoded.uid.trim()) {
      return res.status(401).json({
        error: {
          code: "invalid_token",
          message: "Verified token did not include a valid user identifier.",
        },
      });
    }

    const email = decoded.email || `${decoded.uid}@users.cybertrace.local`;
    const displayName = decoded.name || email.split("@")[0] || "CyberTrace Analyst";

    try {
      const principal = await repository.syncAuthenticatedUser({
        uid: decoded.uid,
        email,
        emailVerified: decoded.emailVerified,
        displayName,
        photoUrl: decoded.picture || null,
      });
      req.auth = principal;
      return next();
    } catch (error) {
      if (error instanceof DomainError) {
        return res.status(error.status).json({
          error: {
            code: error.code,
            message: error.message,
          },
        });
      }
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "error",
          event: "auth_profile_hydration_failed",
          requestId: req.requestId || null,
          reason: error instanceof Error ? error.message.slice(0, 120) : "unknown_error",
        }),
      );
      return res.status(503).json({
        error: {
          code: "service_unavailable",
          message: "Could not load your CyberTrace workspace profile. Please retry.",
        },
      });
    }
  };
}
