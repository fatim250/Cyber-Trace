import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";

import {
  analyzeWithAssistant,
  formatGeminiError,
  getAssistantStatus,
  neutralizeFenceTags,
  streamAssistantChat,
  testAssistantConnection,
} from "../server/assistant.js";
import {
  listRolePermissions,
  RBAC_ROLES,
  requirePermission,
  type RbacRole,
} from "./auth/rbac.ts";
import {
  DomainError,
  pgRepository,
  type CyberTraceRepository,
} from "./db/repository.ts";
import {
  createRequireAuth,
  defaultTokenVerifier,
  type AuthenticatedRequest,
  type TokenVerifier,
} from "./middleware/auth.ts";
import {
  createCorsMiddleware,
  createDesktopTokenMiddleware,
  createRateLimiter,
  createRequestCorrelationMiddleware,
  securityHeaders,
  type RequestWithContext,
} from "./middleware/security.ts";
import { buildMispEvent, buildStix21Bundle } from "./services/iocExport.ts";
import {
  CASE_SEVERITIES,
  CASE_STATUSES,
  makeDetail,
  parseAssistantAnalyzePayload,
  parseAssistantChatPayload,
  parseCaseCreatePayload,
  parseCaseUpdatePayload,
  parseCustodyCreatePayload,
  parseEvidenceCreatePayload,
  parseEvidenceVerifyPayload,
  parseEventCreatePayload,
  parseEventUpdatePayload,
  parseOrganizationUpdatePayload,
  parseTeamAddPayload,
  parseTeamUpdatePayload,
  validationError,
} from "./validation/schemas.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveRootDir(): string {
  const oneUp = path.resolve(__dirname, "..");
  if (fs.existsSync(path.join(oneUp, "package.json"))) {
    return oneUp;
  }
  const twoUp = path.resolve(__dirname, "..", "..");
  if (fs.existsSync(path.join(twoUp, "package.json"))) {
    return twoUp;
  }
  return oneUp;
}

const ROOT_DIR = resolveRootDir();
const DEFAULT_FRONTEND_DIST_DIR = path.join(ROOT_DIR, "frontend", "dist");

function handleRouteError(
  req: RequestWithContext,
  res: Response,
  error: unknown,
  fallbackMessage: string,
) {
  if (error instanceof DomainError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message },
    });
  }
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      event: "route_error",
      requestId: req.requestId || null,
      path: req.path,
      message: error instanceof Error ? error.message.slice(0, 160) : fallbackMessage,
    }),
  );
  return res.status(500).json({
    error: { code: "internal_error", message: fallbackMessage },
  });
}

async function safeRecordAudit(
  repository: CyberTraceRepository,
  orgId: number,
  entry: Parameters<CyberTraceRepository["recordAuditEvent"]>[1],
) {
  try {
    await repository.recordAuditEvent(orgId, entry);
  } catch (error) {
    console.warn(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "warn",
        event: "audit_log_write_failed",
        action: entry.action,
        message: error instanceof Error ? error.message.slice(0, 120) : "unknown",
      }),
    );
  }
}

export interface CreateAppOptions {
  repository?: CyberTraceRepository;
  verifyToken?: TokenVerifier;
  serveFrontend?: boolean;
  frontendDistDir?: string;
  allowFrontendAutoBuild?: boolean;
  desktopToken?: string;
  allowedOrigins?: string[];
  rateLimitMax?: number;
  aiRateLimitMax?: number;
  rateLimitWindowMs?: number;
  enableRequestLogs?: boolean;
  assistantClientFactory?: unknown;
}

export function createApp(options: CreateAppOptions = {}) {
  const repository = options.repository ?? pgRepository;
  const verifyToken = options.verifyToken ?? defaultTokenVerifier;
  const serveFrontend = options.serveFrontend ?? true;
  const frontendDistDir =
    options.frontendDistDir ??
    (process.env.CYBERTRACE_FRONTEND_DIST?.trim()
      ? path.resolve(process.env.CYBERTRACE_FRONTEND_DIST.trim())
      : DEFAULT_FRONTEND_DIST_DIR);
  const desktopToken = options.desktopToken ?? process.env.CYBERTRACE_DESKTOP_TOKEN;
  const requireDesktopToken = createDesktopTokenMiddleware(desktopToken);

  const rateLimitWindowMs =
    options.rateLimitWindowMs ?? (Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000);
  const apiRateLimitMax = options.rateLimitMax ?? (Number(process.env.RATE_LIMIT_MAX) || 180);
  const aiRateLimitMax = options.aiRateLimitMax ?? (Number(process.env.AI_RATE_LIMIT_MAX) || 30);

  const app = express();
  app.disable("x-powered-by");

  app.use(createRequestCorrelationMiddleware({ enableLogs: options.enableRequestLogs }));
  app.use(securityHeaders);
  app.use(createCorsMiddleware(options.allowedOrigins));
  app.use(express.json({ limit: "2mb" }));

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      err instanceof SyntaxError &&
      "status" in err &&
      (err as { status?: number }).status === 400 &&
      "body" in err
    ) {
      return res
        .status(422)
        .json(validationError([makeDetail(["body"], "Invalid JSON payload.", "json_invalid")]));
    }
    return next(err);
  });

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/health/ready", requireDesktopToken, async (_req, res) => {
    try {
      await repository.checkReadiness();
      return res.json({ status: "ready", checks: { database: "ok" } });
    } catch {
      return res.status(503).json({
        status: "unavailable",
        checks: { database: "unavailable" },
      });
    }
  });

  const apiLimiter = createRateLimiter({
    windowMs: rateLimitWindowMs,
    max: apiRateLimitMax,
    keyPrefix: "api",
  });
  const aiLimiter = createRateLimiter({
    windowMs: rateLimitWindowMs,
    max: aiRateLimitMax,
    keyPrefix: "ai",
  });

  const requireAuth = createRequireAuth(repository, verifyToken);
  app.use("/api/v1", requireDesktopToken, requireAuth, apiLimiter);

  // Authenticated User & Organization Profile
  app.get("/api/v1/auth/me", (req: AuthenticatedRequest, res) => {
    const auth = req.auth!;
    res.json({
      user: auth,
      permissions: listRolePermissions(auth.rbacRole),
      availableRoles: RBAC_ROLES,
    });
  });

  app.patch(
    "/api/v1/organization",
    requirePermission("manage_team"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseOrganizationUpdatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      const auth = req.auth!;
      try {
        const updated = await repository.updateOrganization(auth.organizationId, parsed.data!.name, auth);
        return res.json(updated);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not update organization settings.");
      }
    },
  );

  // Dashboard Overview
  app.get(
    "/api/v1/dashboard/overview",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      try {
        const overview = await repository.buildDashboardOverview(req.auth!);
        return res.json(overview);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not load dashboard overview.");
      }
    },
  );

  // Cases CRUD
  app.get(
    "/api/v1/cases",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      const details: Array<{ location: string[]; message: string; type: string }> = [];
      const rawQ = req.query.q;
      const q = typeof rawQ === "string" ? rawQ.trim() : "";
      if (q.length > 200) {
        details.push(makeDetail(["query", "q"], "String should have at most 200 characters", "string_too_long"));
      }

      const rawStatus = req.query.status;
      let statusFilter: string | null = null;
      if (typeof rawStatus === "string" && rawStatus !== "") {
        if (!CASE_STATUSES.has(rawStatus)) {
          details.push(makeDetail(["query", "status"], "Invalid status filter.", "enum"));
        } else {
          statusFilter = rawStatus;
        }
      }

      const rawSeverity = req.query.severity;
      let severityFilter: string | null = null;
      if (typeof rawSeverity === "string" && rawSeverity !== "") {
        if (!CASE_SEVERITIES.has(rawSeverity)) {
          details.push(makeDetail(["query", "severity"], "Invalid severity filter.", "enum"));
        } else {
          severityFilter = rawSeverity;
        }
      }

      const page = req.query.page !== undefined ? Number(req.query.page) : 1;
      const size = req.query.size !== undefined ? Number(req.query.size) : 50;
      const skip = req.query.skip !== undefined ? Number(req.query.skip) : null;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : null;

      if (!Number.isInteger(page) || page < 1) {
        details.push(makeDetail(["query", "page"], "Input should be greater than or equal to 1", "greater_than_equal"));
      }
      if (!Number.isInteger(size) || size < 1 || size > 100) {
        details.push(makeDetail(["query", "size"], "Input should be between 1 and 100", "value_error"));
      }
      if (skip !== null && (!Number.isInteger(skip) || skip < 0)) {
        details.push(makeDetail(["query", "skip"], "Input should be greater than or equal to 0", "greater_than_equal"));
      }
      if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
        details.push(makeDetail(["query", "limit"], "Input should be between 1 and 100", "value_error"));
      }

      if (details.length > 0) {
        return res.status(422).json(validationError(details));
      }

      const effectiveSize = limit !== null ? limit : size;
      const effectiveSkip = skip !== null ? skip : (page - 1) * effectiveSize;

      try {
        const result = await repository.listCases(req.auth!.organizationId, {
          q,
          status: statusFilter,
          severity: severityFilter,
          skip: effectiveSkip,
          limit: effectiveSize,
        });
        return res.json(result);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not fetch cases.");
      }
    },
  );

  app.get(
    "/api/v1/cases/metrics",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      try {
        const metrics = await repository.getCaseMetrics(req.auth!.organizationId);
        return res.json(metrics);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not fetch case metrics.");
      }
    },
  );

  app.post(
    "/api/v1/cases",
    requirePermission("write_investigations"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseCaseCreatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      try {
        const created = await repository.createCase(req.auth!.organizationId, parsed.data!, req.auth!);
        return res.status(201).json(created);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not create case.");
      }
    },
  );

  app.get(
    "/api/v1/cases/:caseId",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      try {
        const detail = await repository.getCaseDetail(req.auth!.organizationId, String(req.params.caseId));
        if (!detail) {
          return res.status(404).json({ error: { code: "not_found", message: "Case not found." } });
        }
        return res.json(detail);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not load case detail.");
      }
    },
  );

  app.patch(
    "/api/v1/cases/:caseId",
    requirePermission("write_investigations"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseCaseUpdatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      try {
        const updated = await repository.updateCase(
          req.auth!.organizationId,
          String(req.params.caseId),
          parsed.data!,
          req.auth!,
        );
        if (!updated) {
          return res.status(404).json({ error: { code: "not_found", message: "Case not found." } });
        }
        return res.json(updated);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not update case.");
      }
    },
  );

  app.delete(
    "/api/v1/cases/:caseId",
    requirePermission("delete_cases"),
    async (req: AuthenticatedRequest, res) => {
      try {
        const deleted = await repository.deleteCase(
          req.auth!.organizationId,
          String(req.params.caseId),
          req.auth!,
        );
        if (!deleted) {
          return res.status(404).json({ error: { code: "not_found", message: "Case not found." } });
        }
        return res.status(204).send();
      } catch (error) {
        return handleRouteError(req, res, error, "Could not delete case.");
      }
    },
  );

  // Evidence Repository, SHA-256 Verification, and Chain of Custody
  app.get(
    "/api/v1/evidence",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      const caseNumber = typeof req.query.caseNumber === "string" ? req.query.caseNumber.trim().slice(0, 64) : "";
      const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "";
      try {
        const result = await repository.listEvidence(req.auth!.organizationId, { caseNumber, q });
        return res.json(result);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not load evidence items.");
      }
    },
  );

  app.post(
    "/api/v1/evidence",
    requirePermission("write_investigations"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseEvidenceCreatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }

      try {
        const record = await repository.createEvidence(
          req.auth!.organizationId,
          parsed.data!,
          req.auth!,
        );
        return res.status(201).json(record);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not register evidence item.");
      }
    },
  );

  app.post(
    "/api/v1/evidence/:evidenceId/verify",
    requirePermission("write_investigations"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseEvidenceVerifyPayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      try {
        const updated = await repository.verifyEvidence(
          req.auth!.organizationId,
          String(req.params.evidenceId),
          parsed.data!.observedSha256,
          req.auth!,
        );
        if (!updated) {
          return res.status(404).json({ error: { code: "not_found", message: "Evidence item not found." } });
        }
        return res.json(updated);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not verify evidence item.");
      }
    },
  );

  app.post(
    "/api/v1/evidence/:evidenceId/custody",
    requirePermission("write_investigations"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseCustodyCreatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      try {
        const updated = await repository.addCustodyEntry(
          req.auth!.organizationId,
          String(req.params.evidenceId),
          parsed.data!,
          req.auth!,
        );
        if (!updated) {
          return res.status(404).json({ error: { code: "not_found", message: "Evidence item not found." } });
        }
        return res.json(updated);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not record custody entry.");
      }
    },
  );

  // Timeline Events, Findings, and IOC Correlation / Export
  app.get(
    "/api/v1/events",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      const caseNumber = typeof req.query.caseNumber === "string" ? req.query.caseNumber.trim().slice(0, 64) : "";
      const recordType = typeof req.query.recordType === "string" ? req.query.recordType.trim().slice(0, 64) : "";
      const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "";
      try {
        const result = await repository.listEvents(req.auth!.organizationId, { caseNumber, recordType, q });
        return res.json(result);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not load timeline events.");
      }
    },
  );

  app.post(
    "/api/v1/events",
    requirePermission("write_investigations"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseEventCreatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }

      try {
        const record = await repository.createEvent(
          req.auth!.organizationId,
          parsed.data!,
          req.auth!,
        );
        return res.status(201).json(record);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not log timeline event.");
      }
    },
  );

  app.patch(
    "/api/v1/events/:eventId",
    requirePermission("write_investigations"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseEventUpdatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      try {
        const updated = await repository.updateEvent(
          req.auth!.organizationId,
          String(req.params.eventId),
          parsed.data!,
          req.auth!,
        );
        if (!updated) {
          return res.status(404).json({ error: { code: "not_found", message: "Event not found." } });
        }
        return res.json(updated);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not update timeline event.");
      }
    },
  );

  app.get(
    "/api/v1/iocs",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      const caseNumber = typeof req.query.caseNumber === "string" ? req.query.caseNumber.trim().slice(0, 64) : "";
      try {
        const result = await repository.listIocs(req.auth!.organizationId, { caseNumber });
        return res.json(result);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not load indicators.");
      }
    },
  );

  app.get(
    "/api/v1/iocs/export",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      const format = typeof req.query.format === "string" ? req.query.format.trim().toLowerCase() : "stix";
      const caseNumber =
        typeof req.query.caseNumber === "string"
          ? req.query.caseNumber.trim().toUpperCase().slice(0, 64)
          : "";

      if (format !== "stix" && format !== "misp") {
        return res
          .status(422)
          .json(validationError([makeDetail(["query", "format"], "Supported export formats are 'stix' or 'misp'.")]));
      }

      try {
        const { items } = await repository.listIocs(req.auth!.organizationId, { caseNumber });
        const scopeSlug = (caseNumber || "workspace").replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
        res.setHeader("X-Content-Type-Options", "nosniff");

        await safeRecordAudit(repository, req.auth!.organizationId, {
          caseNumber: caseNumber || null,
          action: "IOC_EXPORTED",
          actor: req.auth!.displayName,
          actorUid: req.auth!.uid,
          changesJson: {
            format,
            indicatorCount: items.length,
            correlationId: req.requestId || null,
          },
        });

        if (format === "stix") {
          const bundle = buildStix21Bundle(items, {
            organizationName: req.auth!.organizationName,
            caseNumber: caseNumber || undefined,
          });
          res.setHeader("Content-Type", "application/stix+json; charset=utf-8");
          res.setHeader("Content-Disposition", `attachment; filename="cybertrace-${scopeSlug}-stix21.json"`);
          return res.json(bundle);
        }

        const mispEvent = buildMispEvent(items, {
          organizationName: req.auth!.organizationName,
          caseNumber: caseNumber || undefined,
        });
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="cybertrace-${scopeSlug}-misp.json"`);
        return res.json(mispEvent);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not export indicators.");
      }
    },
  );

  // Cyber Teams & RBAC Administration
  app.get(
    "/api/v1/team",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await repository.listTeam(req.auth!.organizationId);
        return res.json(result);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not load team roster.");
      }
    },
  );

  app.post(
    "/api/v1/team",
    requirePermission("manage_team"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseTeamAddPayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }

      try {
        const created = await repository.addTeamMember(
          req.auth!.organizationId,
          parsed.data!,
          req.auth!,
        );
        return res.status(201).json(created);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not add team member.");
      }
    },
  );

  app.patch(
    "/api/v1/team/:memberCode",
    requirePermission("manage_team"),
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseTeamUpdatePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }

      try {
        const updated = await repository.updateTeamMember(
          req.auth!.organizationId,
          String(req.params.memberCode),
          parsed.data! as { rbacRole?: RbacRole; status?: string; jobTitle?: string; team?: string },
          req.auth!,
        );
        if (!updated) {
          return res.status(404).json({ error: { code: "not_found", message: "Team member not found." } });
        }
        return res.json(updated);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not update team member.");
      }
    },
  );

  // Global Audit Logs
  app.get(
    "/api/v1/audit-logs",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "";
      const action = typeof req.query.action === "string" ? req.query.action.trim().slice(0, 64) : "";
      try {
        const result = await repository.listAuditLogs(req.auth!.organizationId, { q, action });
        return res.json(result);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not load audit logs.");
      }
    },
  );

  // Case Forensic Report
  app.get(
    "/api/v1/reports/:caseId",
    requirePermission("read"),
    async (req: AuthenticatedRequest, res) => {
      try {
        const report = await repository.getCaseReport(req.auth!.organizationId, String(req.params.caseId));
        if (!report) {
          return res.status(404).json({ error: { code: "not_found", message: "Case not found." } });
        }
        const reportCase = (report as { case?: { id?: number; caseNumber?: string } }).case;
        await safeRecordAudit(repository, req.auth!.organizationId, {
          caseId: reportCase?.id ?? null,
          caseNumber: reportCase?.caseNumber ?? String(req.params.caseId),
          action: "REPORT_GENERATED",
          actor: req.auth!.displayName,
          actorUid: req.auth!.uid,
          changesJson: {
            correlationId: req.requestId || null,
          },
        });
        return res.json(report);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not generate case report.");
      }
    },
  );

  // Gemini AI Investigation Assistant (server-side only, tenant-scoped)
  app.get("/api/v1/assistant/status", requirePermission("read"), (_req, res) => {
    res.json(getAssistantStatus());
  });

  app.post(
    "/api/v1/assistant/test",
    requirePermission("read"),
    aiLimiter,
    async (_req, res) => {
      const probe = await testAssistantConnection({
        clientFactory: options.assistantClientFactory as never,
      });
      return res.json(probe);
    },
  );

  app.post(
    "/api/v1/assistant/chat",
    requirePermission("read"),
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseAssistantChatPayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      const { messages, caseId, extraContext } = parsed.data!;

      const auth = req.auth!;
      let contextText: string;
      try {
        contextText = await repository.buildAssistantContext(auth.organizationId, caseId);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not assemble investigation context for AI assistant.");
      }

      if (extraContext) {
        contextText += `\n\n<untrusted_artifact_logs>\n${neutralizeFenceTags(extraContext)}\n</untrusted_artifact_logs>`;
      }

      let closed = false;
      const abortController = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) {
          closed = true;
          abortController.abort();
        }
      });

      let chatSession: Awaited<ReturnType<typeof streamAssistantChat>> | null = null;
      try {
        chatSession = await streamAssistantChat({
          messages,
          contextText,
          actor: `${auth.displayName} (${auth.rbacRole})`,
          abortSignal: abortController.signal,
          clientFactory: options.assistantClientFactory as never,
        });
        if (closed) return;

        const {
          stream,
          provider,
          model,
          primaryModel,
          fallbackUsed,
          fallbackReason,
          recordCompletion,
        } = chatSession;

        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();

        res.write(
          `data: ${JSON.stringify({
            meta: { provider, model, primaryModel, fallbackUsed, fallbackReason },
          })}\n\n`,
        );

        let usageSummary: { inputTokens: number; outputTokens: number; totalTokens: number } | null = null;

        for await (const rawEvent of stream as AsyncIterable<Record<string, unknown>>) {
          if (closed) break;
          const event = rawEvent as {
            event_type?: string;
            delta?: { type?: string; text?: string };
            text?: string;
            interaction?: {
              usage?: {
                total_input_tokens?: number;
                total_output_tokens?: number;
                input_tokens?: number;
                output_tokens?: number;
                total_tokens?: number;
              };
            };
          };

          const text =
            event?.event_type === "step.delta" && event?.delta?.type === "text"
              ? event.delta.text
              : typeof event?.text === "string"
                ? event.text
                : "";

          if (text) {
            res.write(`data: ${JSON.stringify({ text })}\n\n`);
          }

          if (event?.event_type === "interaction.completed" && event.interaction?.usage) {
            const u = event.interaction.usage;
            const inputTokens = Number(u.total_input_tokens ?? u.input_tokens) || 0;
            const outputTokens = Number(u.total_output_tokens ?? u.output_tokens) || 0;
            const totalTokens = Number(u.total_tokens) || inputTokens + outputTokens;
            usageSummary = { inputTokens, outputTokens, totalTokens };
          }
        }

        if (!closed) {
          const completionStats = recordCompletion(usageSummary as never);
          res.write(
            `data: ${JSON.stringify({
              done: true,
              meta: {
                provider,
                model,
                primaryModel,
                fallbackUsed,
                fallbackReason,
                latencyMs: completionStats.latencyMs,
                usage: completionStats.usage,
              },
            })}\n\n`,
          );
          res.end();
        }
      } catch (error) {
        if (chatSession?.recordStreamError) {
          chatSession.recordStreamError(error);
        }
        const formatted = formatGeminiError(error);
        if (!res.headersSent) {
          return res
            .status(formatted.status)
            .json({ error: { code: formatted.code, message: formatted.message } });
        }
        if (!closed) {
          res.write(`data: ${JSON.stringify({ error: formatted.message, code: formatted.code })}\n\n`);
          res.end();
        }
      }
    },
  );

  app.post(
    "/api/v1/assistant/analyze",
    requirePermission("read"),
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      const parsed = parseAssistantAnalyzePayload(req.body);
      if (parsed.errors) {
        return res.status(422).json(validationError(parsed.errors));
      }
      const { mode, input, caseId, extraContext } = parsed.data!;
      const auth = req.auth!;
      let contextText: string;
      try {
        contextText = await repository.buildAssistantContext(auth.organizationId, caseId);
      } catch (error) {
        return handleRouteError(req, res, error, "Could not assemble investigation context for AI triage.");
      }

      if (extraContext) {
        contextText += `\n\n<untrusted_artifact_logs>\n${neutralizeFenceTags(extraContext)}\n</untrusted_artifact_logs>`;
      }

      try {
        const { analysis, meta } = await analyzeWithAssistant({
          mode,
          input,
          contextText,
          actor: `${auth.displayName} (${auth.rbacRole})`,
          clientFactory: options.assistantClientFactory as never,
        });
        return res.json({ analysis, meta });
      } catch (error) {
        const formatted = formatGeminiError(error);
        return res
          .status(formatted.status)
          .json({ error: { code: formatted.code, message: formatted.message } });
      }
    },
  );

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "API route not found." } });
  });

  if (serveFrontend) {
    const indexHtmlPath = path.join(frontendDistDir, "index.html");
    const isDesktopMode =
      process.env.CYBERTRACE_DESKTOP_MODE === "1" || Boolean(desktopToken?.trim());
    const allowAutoBuild =
      options.allowFrontendAutoBuild ??
      (!isDesktopMode && process.env.NODE_ENV !== "production");
    let buildInFlight: Promise<void> | null = null;

    const ensureFrontendBuilt = () => {
      if (fs.existsSync(indexHtmlPath)) return Promise.resolve();
      if (!allowAutoBuild) {
        return Promise.reject(
          new DomainError(
            503,
            "frontend_unavailable",
            "Frontend bundle is not built. Run npm run build:frontend or reinstall the application.",
          ),
        );
      }
      if (!buildInFlight) {
        buildInFlight = new Promise((resolve, reject) => {
          const child = spawn("npm", ["run", "build:frontend"], {
            cwd: ROOT_DIR,
            stdio: "inherit",
          });
          child.on("exit", (code) => {
            buildInFlight = null;
            if (code === 0) resolve();
            else reject(new Error(`Frontend build exited with code ${code}`));
          });
          child.on("error", (err) => {
            buildInFlight = null;
            reject(err);
          });
        });
      }
      return buildInFlight;
    };

    const staticMiddleware = express.static(frontendDistDir);

    app.use((req, res, next) => {
      ensureFrontendBuilt()
        .then(() => {
          staticMiddleware(req, res, (err) => {
            if (err) return next(err);
            if (req.method === "GET" || req.method === "HEAD") {
              return res.sendFile(indexHtmlPath);
            }
            return next();
          });
        })
        .catch((err) => {
          if (err instanceof DomainError) {
            return res.status(err.status).json({
              error: { code: err.code, message: err.message },
            });
          }
          return next(err);
        });
    });
  }

  app.use((err: unknown, req: RequestWithContext, res: Response, _next: NextFunction) => {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "unhandled_error",
        requestId: req.requestId || null,
        message: err instanceof Error ? err.message.slice(0, 160) : "unknown_error",
      }),
    );
    if (res.headersSent) return;
    return res.status(500).json({
      error: { code: "internal_error", message: "An unexpected server error occurred." },
    });
  });

  return app;
}
