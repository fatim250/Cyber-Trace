import { RBAC_ROLES, RBAC_ROLE_SET, type RbacRole } from "../auth/rbac.ts";

export const CASE_STATUSES = new Set(["OPEN", "IN_PROGRESS", "ESCALATED", "RESOLVED", "CLOSED"]);
export const CASE_SEVERITIES = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);

export const CUSTODY_ACTIONS = new Set([
  "Collected",
  "Transferred",
  "Verified",
  "Analyzed",
  "Sealed",
  "Archived",
]);

export const EVENT_RECORD_TYPES = new Set(["Recorded fact", "Analytical finding"]);

export const EVENT_ANALYSIS_STATUSES = new Set([
  "Not analyzed",
  "Pending review",
  "Requires review",
  "Reviewed",
  "Not applicable",
]);

export const TEAM_MEMBER_STATUSES = new Set([
  "Active",
  "On Call",
  "Offline",
  "Suspended",
  "Invited",
]);

export const IOC_TYPES = new Set(["ip", "domain", "hash", "user", "url", "email"]);

export interface ValidationDetail {
  location: string[];
  message: string;
  type: string;
}

export function makeDetail(location: string[], message: string, type = "value_error"): ValidationDetail {
  return { location, message, type };
}

export function validationError(details: ValidationDetail[]) {
  return {
    error: {
      code: "validation_error",
      message: details[0]?.message || "Request validation failed.",
      details,
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function checkAllowedKeys(
  body: Record<string, unknown>,
  allowed: Set<string>,
  details: ValidationDetail[],
) {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      details.push(makeDetail(["body", key], "Extra inputs are not permitted", "extra_forbidden"));
    }
  }
}

function normalizeOptionalString(
  value: unknown,
  fieldName: string,
  maxLength: number,
  details: ValidationDetail[],
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    details.push(makeDetail(["body", fieldName], "Input should be a valid string", "string_type"));
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    details.push(
      makeDetail(
        ["body", fieldName],
        `String should have at most ${maxLength} characters`,
        "string_too_long",
      ),
    );
    return undefined;
  }
  return trimmed || null;
}

function requireNonEmptyString(
  value: unknown,
  fieldName: string,
  requiredMessage: string,
  maxLength: number,
  details: ValidationDetail[],
): string {
  if (value === undefined || value === null) {
    details.push(makeDetail(["body", fieldName], requiredMessage, "missing"));
    return "";
  }
  if (typeof value !== "string") {
    details.push(makeDetail(["body", fieldName], "Input should be a valid string", "string_type"));
    return "";
  }
  const trimmed = value.trim();
  if (!trimmed) {
    details.push(makeDetail(["body", fieldName], requiredMessage, "string_too_short"));
    return "";
  }
  if (trimmed.length > maxLength) {
    details.push(
      makeDetail(
        ["body", fieldName],
        `String should have at most ${maxLength} characters`,
        "string_too_long",
      ),
    );
    return "";
  }
  return trimmed;
}

const CASE_FIELDS = new Set([
  "title",
  "description",
  "status",
  "severity",
  "assignedTo",
  "assigned_to",
  "reporterName",
  "reporter_name",
]);

export function parseCaseCreatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, CASE_FIELDS, details);

  const title = requireNonEmptyString(body.title, "title", "A case title is required.", 200, details);
  const description = normalizeOptionalString(body.description, "description", 10000, details);
  const rawAssignedTo = body.assignedTo !== undefined ? body.assignedTo : body.assigned_to;
  const assignedTo = normalizeOptionalString(rawAssignedTo, "assignedTo", 160, details);
  const rawReporterName = body.reporterName !== undefined ? body.reporterName : body.reporter_name;
  const reporterName = normalizeOptionalString(rawReporterName, "reporterName", 160, details);

  let status = "OPEN";
  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !CASE_STATUSES.has(body.status.trim())) {
      details.push(makeDetail(["body", "status"], "Invalid case status.", "enum"));
    } else {
      status = body.status.trim();
    }
  }

  let severity = "MEDIUM";
  if (body.severity !== undefined) {
    if (typeof body.severity !== "string" || !CASE_SEVERITIES.has(body.severity.trim())) {
      details.push(makeDetail(["body", "severity"], "Invalid case severity.", "enum"));
    } else {
      severity = body.severity.trim();
    }
  }

  if (details.length > 0) return { errors: details };

  return {
    data: {
      title,
      description: description ?? null,
      status,
      severity,
      assignedTo: assignedTo ?? null,
      reporterName: reporterName ?? null,
    },
  };
}

export function parseCaseUpdatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const keys = Object.keys(body);
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, CASE_FIELDS, details);

  if (keys.length === 0) {
    details.push(makeDetail(["body"], "At least one case field must be provided.", "value_error"));
  }

  const updates: Record<string, string | null> = {};

  if ("title" in body) {
    if (body.title === null) {
      details.push(makeDetail(["body", "title"], "Title cannot be null.", "value_error"));
    } else if (typeof body.title !== "string") {
      details.push(makeDetail(["body", "title"], "Input should be a valid string", "string_type"));
    } else {
      const trimmed = body.title.trim();
      if (!trimmed) {
        details.push(makeDetail(["body", "title"], "A case title cannot be blank.", "string_too_short"));
      } else if (trimmed.length > 200) {
        details.push(makeDetail(["body", "title"], "String should have at most 200 characters", "string_too_long"));
      } else {
        updates.title = trimmed;
      }
    }
  }

  if ("description" in body) {
    const val = normalizeOptionalString(body.description, "description", 10000, details);
    if (val !== undefined) updates.description = val;
  }

  if ("assignedTo" in body || "assigned_to" in body) {
    const raw = "assignedTo" in body ? body.assignedTo : body.assigned_to;
    const val = normalizeOptionalString(raw, "assignedTo", 160, details);
    if (val !== undefined) updates.assignedTo = val;
  }

  if ("reporterName" in body || "reporter_name" in body) {
    const raw = "reporterName" in body ? body.reporterName : body.reporter_name;
    const val = normalizeOptionalString(raw, "reporterName", 160, details);
    if (val !== undefined) updates.reporterName = val;
  }

  if ("status" in body) {
    if (body.status === null) {
      details.push(makeDetail(["body", "status"], "Status cannot be null.", "value_error"));
    } else if (typeof body.status !== "string" || !CASE_STATUSES.has(body.status.trim())) {
      details.push(makeDetail(["body", "status"], "Invalid case status.", "enum"));
    } else {
      updates.status = body.status.trim();
    }
  }

  if ("severity" in body) {
    if (body.severity === null) {
      details.push(makeDetail(["body", "severity"], "Severity cannot be null.", "value_error"));
    } else if (typeof body.severity !== "string" || !CASE_SEVERITIES.has(body.severity.trim())) {
      details.push(makeDetail(["body", "severity"], "Invalid case severity.", "enum"));
    } else {
      updates.severity = body.severity.trim();
    }
  }

  if (details.length > 0) return { errors: details };
  return { data: updates };
}

const ORG_UPDATE_FIELDS = new Set(["name"]);

export function parseOrganizationUpdatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, ORG_UPDATE_FIELDS, details);
  const name = requireNonEmptyString(
    body.name,
    "name",
    "Organization name must be between 1 and 120 characters.",
    120,
    details,
  );
  if (details.length > 0) return { errors: details };
  return { data: { name } };
}

const EVIDENCE_CREATE_FIELDS = new Set([
  "name",
  "caseNumber",
  "artifactType",
  "sourceHost",
  "sizeBytes",
  "expectedSha256",
  "observedSha256",
  "notes",
]);

export function parseEvidenceCreatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, EVIDENCE_CREATE_FIELDS, details);

  const name = requireNonEmptyString(body.name, "name", "Evidence name is required.", 255, details);
  const caseNumber = requireNonEmptyString(
    body.caseNumber,
    "caseNumber",
    "A valid active case number is required.",
    64,
    details,
  );
  const artifactType =
    normalizeOptionalString(body.artifactType, "artifactType", 80, details) || "Log Artifact";
  const sourceHost =
    normalizeOptionalString(body.sourceHost, "sourceHost", 160, details) || "Unspecified host";
  const notes = normalizeOptionalString(body.notes, "notes", 2000, details) || "";

  let sizeBytes = 0;
  if (body.sizeBytes !== undefined && body.sizeBytes !== null && body.sizeBytes !== "") {
    const parsedSize = Number(body.sizeBytes);
    if (!Number.isFinite(parsedSize) || parsedSize < 0 || parsedSize > 1e14) {
      details.push(makeDetail(["body", "sizeBytes"], "Size bytes must be a non-negative finite integer."));
    } else {
      sizeBytes = Math.trunc(parsedSize);
    }
  }

  const expectedSha256 =
    typeof body.expectedSha256 === "string" ? body.expectedSha256.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) {
    details.push(
      makeDetail(["body", "expectedSha256"], "Expected SHA-256 must be a 64-character hex digest."),
    );
  }

  let observedSha256: string | null = null;
  if (body.observedSha256 !== undefined && body.observedSha256 !== null && body.observedSha256 !== "") {
    if (typeof body.observedSha256 !== "string") {
      details.push(makeDetail(["body", "observedSha256"], "Observed SHA-256 must be a string.", "string_type"));
    } else {
      const cleaned = body.observedSha256.trim().toLowerCase();
      if (cleaned) {
        if (!/^[a-f0-9]{64}$/.test(cleaned)) {
          details.push(
            makeDetail(["body", "observedSha256"], "Observed SHA-256 must be a 64-character hex digest."),
          );
        } else {
          observedSha256 = cleaned;
        }
      }
    }
  }

  if (details.length > 0) return { errors: details };

  return {
    data: {
      name,
      caseNumber,
      artifactType,
      sourceHost,
      sizeBytes,
      expectedSha256,
      observedSha256,
      notes,
    },
  };
}

const EVIDENCE_VERIFY_FIELDS = new Set(["observedSha256"]);

export function parseEvidenceVerifyPayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, EVIDENCE_VERIFY_FIELDS, details);

  const observedSha256 =
    typeof body.observedSha256 === "string" ? body.observedSha256.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(observedSha256)) {
    details.push(
      makeDetail(["body", "observedSha256"], "Observed SHA-256 must be a 64-character hex digest."),
    );
  }

  if (details.length > 0) return { errors: details };
  return { data: { observedSha256 } };
}

const CUSTODY_CREATE_FIELDS = new Set(["action", "custodian", "notes"]);

export function parseCustodyCreatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, CUSTODY_CREATE_FIELDS, details);

  const action = requireNonEmptyString(
    body.action,
    "action",
    "Custody action and custodian are required.",
    64,
    details,
  );
  if (action && !CUSTODY_ACTIONS.has(action)) {
    details.push(
      makeDetail(
        ["body", "action"],
        `Custody action must be one of: ${Array.from(CUSTODY_ACTIONS).join(", ")}.`,
        "enum",
      ),
    );
  }

  const custodian = requireNonEmptyString(
    body.custodian,
    "custodian",
    "Custody action and custodian are required.",
    160,
    details,
  );
  const notes = normalizeOptionalString(body.notes, "notes", 2000, details) || "";

  if (details.length > 0) return { errors: details };
  return { data: { action, custodian, notes } };
}

const EVENT_CREATE_FIELDS = new Set([
  "caseNumber",
  "eventType",
  "recordType",
  "description",
  "sourceEvidence",
  "analysisStatus",
  "indicators",
]);

export function parseEventCreatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, EVENT_CREATE_FIELDS, details);

  const caseNumber = requireNonEmptyString(
    body.caseNumber,
    "caseNumber",
    "A valid active case number is required.",
    64,
    details,
  );
  const description = requireNonEmptyString(
    body.description,
    "description",
    "Event description is required.",
    5000,
    details,
  );
  const eventType =
    normalizeOptionalString(body.eventType, "eventType", 80, details) || "Investigation update";
  const sourceEvidence =
    normalizeOptionalString(body.sourceEvidence, "sourceEvidence", 255, details) ||
    "Manual analyst entry";

  let recordType = "Recorded fact";
  if (body.recordType !== undefined && body.recordType !== null && body.recordType !== "") {
    if (typeof body.recordType !== "string" || !EVENT_RECORD_TYPES.has(body.recordType.trim())) {
      details.push(
        makeDetail(
          ["body", "recordType"],
          "Record type must be 'Recorded fact' or 'Analytical finding'.",
          "enum",
        ),
      );
    } else {
      recordType = body.recordType.trim();
    }
  }

  let analysisStatus = "Pending review";
  if (body.analysisStatus !== undefined && body.analysisStatus !== null && body.analysisStatus !== "") {
    if (
      typeof body.analysisStatus !== "string" ||
      !EVENT_ANALYSIS_STATUSES.has(body.analysisStatus.trim())
    ) {
      details.push(makeDetail(["body", "analysisStatus"], "Invalid analysis status.", "enum"));
    } else {
      analysisStatus = body.analysisStatus.trim();
    }
  }

  const normalizedIndicators: Array<{ type: string; value: string }> = [];
  if (body.indicators !== undefined) {
    if (!Array.isArray(body.indicators)) {
      details.push(makeDetail(["body", "indicators"], "Indicators must be an array.", "list_type"));
    } else if (body.indicators.length > 50) {
      details.push(makeDetail(["body", "indicators"], "At most 50 indicators can be attached.", "too_long"));
    } else {
      for (const item of body.indicators) {
        if (!isPlainObject(item) || typeof item.type !== "string" || typeof item.value !== "string") {
          details.push(makeDetail(["body", "indicators"], "Each indicator must have string type and value."));
          break;
        }
        const t = item.type.trim().toLowerCase();
        const v = item.value.trim();
        if (!v) continue;
        if (!IOC_TYPES.has(t) || v.length > 512) {
          details.push(
            makeDetail(["body", "indicators"], "Indicator type or value exceeds permitted format."),
          );
          break;
        }
        normalizedIndicators.push({ type: t, value: v });
      }
    }
  }

  if (details.length > 0) return { errors: details };

  return {
    data: {
      caseNumber,
      eventType,
      recordType,
      description,
      sourceEvidence,
      analysisStatus,
      indicators: normalizedIndicators,
    },
  };
}

const EVENT_UPDATE_FIELDS = new Set(["analysisStatus", "recordType"]);

export function parseEventUpdatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, EVENT_UPDATE_FIELDS, details);

  if (Object.keys(body).length === 0) {
    details.push(makeDetail(["body"], "At least one event update field is required."));
  }

  let analysisStatus: string | undefined;
  if ("analysisStatus" in body && body.analysisStatus !== undefined) {
    if (
      typeof body.analysisStatus !== "string" ||
      !EVENT_ANALYSIS_STATUSES.has(body.analysisStatus.trim())
    ) {
      details.push(makeDetail(["body", "analysisStatus"], "Invalid analysis status.", "enum"));
    } else {
      analysisStatus = body.analysisStatus.trim();
    }
  }

  let recordType: string | undefined;
  if ("recordType" in body && body.recordType !== undefined) {
    if (typeof body.recordType !== "string" || !EVENT_RECORD_TYPES.has(body.recordType.trim())) {
      details.push(
        makeDetail(
          ["body", "recordType"],
          "Record type must be 'Recorded fact' or 'Analytical finding'.",
          "enum",
        ),
      );
    } else {
      recordType = body.recordType.trim();
    }
  }

  if (details.length > 0) return { errors: details };
  return { data: { analysisStatus, recordType } };
}

const TEAM_ADD_FIELDS = new Set([
  "name",
  "role",
  "rbacRole",
  "team",
  "specialization",
  "status",
  "email",
]);

export function parseTeamAddPayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, TEAM_ADD_FIELDS, details);

  const name = requireNonEmptyString(
    body.name,
    "name",
    "Team member name and job title are required.",
    120,
    details,
  );
  const role = requireNonEmptyString(
    body.role,
    "role",
    "Team member name and job title are required.",
    120,
    details,
  );

  let rbacRole = "Analyst";
  if (body.rbacRole !== undefined) {
    if (typeof body.rbacRole !== "string" || !RBAC_ROLE_SET.has(body.rbacRole.trim())) {
      details.push(
        makeDetail(["body", "rbacRole"], `RBAC role must be one of: ${RBAC_ROLES.join(", ")}.`, "enum"),
      );
    } else {
      rbacRole = body.rbacRole.trim();
    }
  }

  let status = "Active";
  if (body.status !== undefined && body.status !== null && body.status !== "") {
    if (typeof body.status !== "string" || !TEAM_MEMBER_STATUSES.has(body.status.trim())) {
      details.push(makeDetail(["body", "status"], "Invalid team member availability status.", "enum"));
    } else {
      status = body.status.trim();
    }
  }

  const team =
    normalizeOptionalString(body.team, "team", 100, details) || "Security Operations";
  const specialization =
    normalizeOptionalString(body.specialization, "specialization", 160, details) || "General DFIR";

  let email = "";
  if (typeof body.email === "string" && body.email.trim()) {
    const candidate = body.email.trim().toLowerCase();
    if (candidate.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
      details.push(makeDetail(["body", "email"], "A valid email address is required."));
    } else {
      email = candidate;
    }
  } else if (name) {
    email = `${name.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "") || "member"}@cybertrace.local`;
  }

  if (details.length > 0) return { errors: details };

  return {
    data: { name, role, rbacRole, team, specialization, status, email },
  };
}

const TEAM_UPDATE_FIELDS = new Set(["rbacRole", "status", "role", "team"]);

export function parseTeamUpdatePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, TEAM_UPDATE_FIELDS, details);

  if (Object.keys(body).length === 0) {
    details.push(makeDetail(["body"], "At least one team member field must be provided."));
  }

  let rbacRole: RbacRole | undefined;
  if ("rbacRole" in body && body.rbacRole !== undefined) {
    if (typeof body.rbacRole !== "string" || !RBAC_ROLE_SET.has(body.rbacRole.trim())) {
      details.push(
        makeDetail(["body", "rbacRole"], `RBAC role must be one of: ${RBAC_ROLES.join(", ")}.`, "enum"),
      );
    } else {
      rbacRole = body.rbacRole.trim() as RbacRole;
    }
  }

  let status: string | undefined;
  if ("status" in body && body.status !== undefined) {
    if (typeof body.status !== "string" || !TEAM_MEMBER_STATUSES.has(body.status.trim())) {
      details.push(makeDetail(["body", "status"], "Invalid team member status.", "enum"));
    } else {
      status = body.status.trim();
    }
  }

  let jobTitle: string | undefined;
  if ("role" in body && body.role !== undefined) {
    const val = normalizeOptionalString(body.role, "role", 120, details);
    if (val) jobTitle = val;
  }

  let team: string | undefined;
  if ("team" in body && body.team !== undefined) {
    const val = normalizeOptionalString(body.team, "team", 100, details);
    if (val) team = val;
  }

  if (details.length > 0) return { errors: details };
  return { data: { rbacRole, status, jobTitle, team } };
}

const ASSISTANT_CHAT_FIELDS = new Set(["messages", "caseId", "extraContext"]);
const ASSISTANT_ANALYZE_FIELDS = new Set(["mode", "input", "caseId", "extraContext"]);
export const ASSISTANT_MODES = new Set([
  "case",
  "evidence",
  "timeline",
  "ioc",
  "finding",
  "next_steps",
  "report",
  "logs",
]);

export function parseAssistantChatPayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, ASSISTANT_CHAT_FIELDS, details);

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    details.push(makeDetail(["body", "messages"], "Messages array is required."));
  } else if (body.messages.length > 30) {
    details.push(makeDetail(["body", "messages"], "At most 30 conversation turns are permitted per request."));
  } else {
    for (const msg of body.messages) {
      if (!isPlainObject(msg) || typeof msg.content !== "string" || !msg.content.trim()) {
        details.push(makeDetail(["body", "messages"], "Each message must include non-empty string content."));
        break;
      }
      if (msg.content.length > 12000) {
        details.push(makeDetail(["body", "messages"], "Message content exceeds 12,000 characters."));
        break;
      }
    }
  }

  const caseId = normalizeOptionalString(body.caseId, "caseId", 64, details) ?? undefined;
  const extraContext = normalizeOptionalString(body.extraContext, "extraContext", 12000, details) ?? "";

  if (details.length > 0) return { errors: details };
  return {
    data: {
      messages: (body.messages as Array<{ role?: string; content: string }>).map((m) => ({
        role: m.role === "assistant" || m.role === "model" ? "assistant" : "user",
        content: m.content.trim(),
      })),
      caseId,
      extraContext,
    },
  };
}

export function parseAssistantAnalyzePayload(body: unknown) {
  if (!isPlainObject(body)) {
    return { errors: [makeDetail(["body"], "Request body must be a JSON object", "dict_type")] };
  }
  const details: ValidationDetail[] = [];
  checkAllowedKeys(body, ASSISTANT_ANALYZE_FIELDS, details);

  let mode = "case";
  if (body.mode !== undefined) {
    if (typeof body.mode !== "string" || !ASSISTANT_MODES.has(body.mode.trim())) {
      details.push(
        makeDetail(
          ["body", "mode"],
          `Analysis mode must be one of: ${Array.from(ASSISTANT_MODES).join(", ")}.`,
          "enum",
        ),
      );
    } else {
      mode = body.mode.trim();
    }
  }

  const input = normalizeOptionalString(body.input, "input", 15000, details) ?? "";
  const caseId = normalizeOptionalString(body.caseId, "caseId", 64, details) ?? undefined;
  const extraContext = normalizeOptionalString(body.extraContext, "extraContext", 12000, details) ?? "";

  if (details.length > 0) return { errors: details };
  return { data: { mode, input, caseId, extraContext } };
}
