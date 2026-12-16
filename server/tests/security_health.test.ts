import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { formatGeminiError } from "../assistant.js";
import { createApp } from "../../src/app.ts";
import type { AuthenticatedPrincipal } from "../../src/auth/rbac.ts";
import { DomainError, type CyberTraceRepository } from "../../src/db/repository.ts";
import type { TokenVerifier } from "../../src/middleware/auth.ts";

function buildSecurityTestHarness(overrides: Partial<CyberTraceRepository> = {}) {
  const principals: Record<string, AuthenticatedPrincipal> = {
    "uid-org1-admin": {
      uid: "uid-org1-admin",
      email: "admin@org1.test",
      displayName: "Org1 Admin",
      photoUrl: null,
      organizationId: 10,
      organizationName: "Org One SOC",
      organizationSlug: "org-one",
      memberId: 1,
      memberCode: "TM-001",
      rbacRole: "Admin",
      jobTitle: "SOC Lead",
      team: "DFIR",
    },
    "uid-org2-admin": {
      uid: "uid-org2-admin",
      email: "admin@org2.test",
      displayName: "Org2 Admin",
      photoUrl: null,
      organizationId: 20,
      organizationName: "Org Two SOC",
      organizationSlug: "org-two",
      memberId: 2,
      memberCode: "TM-001",
      rbacRole: "Admin",
      jobTitle: "SOC Lead",
      team: "DFIR",
    },
  };

  let dbHealthy = true;
  const auditEntries: Array<{ orgId: number; action: string; caseNumber?: string | null }> = [];
  const evidenceStore = [
    {
      orgId: 10,
      id: "EV-2026-001",
      caseNumber: "CT-2026-100",
      name: "auth.jsonl",
      artifactType: "Authentication Log",
      sourceHost: "idp-01",
      sizeBytes: 2048,
      expectedSha256: "a".repeat(64),
      observedSha256: null as string | null,
      comparisonPerformed: false,
      algorithm: "SHA-256",
      sha256Matches: null as boolean | null,
      collectedBy: "Org1 Admin",
      collectedAt: "2026-12-01T10:00:00.000Z",
      verifiedAt: null as string | null,
      custodyChain: [] as Array<{
        id: number;
        action: string;
        custodian: string;
        notes: string;
        timestamp: string;
      }>,
    },
  ];

  const repo: CyberTraceRepository = {
    async checkReadiness() {
      if (!dbHealthy) {
        throw new Error("ECONNREFUSED postgres://secret:pass@db.internal:5432/cybertrace");
      }
    },
    async recordAuditEvent(orgId, entry) {
      auditEntries.push({ orgId, action: entry.action, caseNumber: entry.caseNumber });
    },
    async syncAuthenticatedUser(input) {
      const found = principals[input.uid];
      if (!found) throw new DomainError(401, "unauthorized", "Unknown user");
      return found;
    },
    async updateOrganization(orgId, name) {
      return { id: orgId, name, slug: "org-slug" };
    },
    async buildDashboardOverview(auth) {
      return { currentUser: auth, cases: [], metrics: {} };
    },
    async listCases() {
      return { items: [], total: 0, page: 1, size: 50 };
    },
    async getCaseMetrics() {
      return { totalCases: 0, openCases: 0, criticalCases: 0, resolvedCases: 0 };
    },
    async createCase(_orgId, data) {
      return {
        id: 1,
        caseNumber: "CT-2026-100",
        title: data.title,
        description: data.description,
        status: data.status,
        severity: data.severity,
        assignedTo: data.assignedTo,
        reporterName: data.reporterName,
        isDeleted: false,
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
      };
    },
    async getCaseDetail(orgId, identifier) {
      if (orgId === 10 && identifier === "CT-2026-100") {
        return { id: 1, caseNumber: "CT-2026-100", title: "Org1 Case" };
      }
      return null;
    },
    async updateCase() {
      return null;
    },
    async deleteCase() {
      return false;
    },
    async listEvidence(orgId) {
      const items = evidenceStore
        .filter((e) => e.orgId === orgId)
        .map(({ orgId: _o, ...rest }) => rest);
      return { items, total: items.length };
    },
    async createEvidence(_orgId, data, actor) {
      return {
        id: "EV-2026-002",
        caseNumber: data.caseNumber,
        name: data.name,
        artifactType: data.artifactType,
        sourceHost: data.sourceHost,
        sizeBytes: data.sizeBytes,
        expectedSha256: data.expectedSha256,
        observedSha256: data.observedSha256,
        comparisonPerformed: Boolean(data.observedSha256),
        algorithm: "SHA-256",
        sha256Matches: data.observedSha256 ? data.observedSha256 === data.expectedSha256 : null,
        collectedBy: actor.displayName,
        collectedAt: "2026-12-01T10:00:00.000Z",
        verifiedAt: null,
        custodyChain: [],
      };
    },
    async verifyEvidence(orgId, evidenceCode, observedSha256, actor) {
      const item = evidenceStore.find((e) => e.orgId === orgId && e.id === evidenceCode);
      if (!item) return null;
      item.observedSha256 = observedSha256;
      item.comparisonPerformed = true;
      item.sha256Matches = item.expectedSha256 === observedSha256;
      item.verifiedAt = new Date().toISOString();
      item.custodyChain.push({
        id: item.custodyChain.length + 1,
        action: "Verified",
        custodian: actor.displayName,
        notes: item.sha256Matches ? "Matched" : "Mismatch",
        timestamp: item.verifiedAt,
      });
      auditEntries.push({ orgId, action: "EVIDENCE_VERIFIED", caseNumber: item.caseNumber });
      const { orgId: _o, ...rest } = item;
      return rest;
    },
    async addCustodyEntry(orgId, evidenceCode, data) {
      const item = evidenceStore.find((e) => e.orgId === orgId && e.id === evidenceCode);
      if (!item) return null;
      item.custodyChain.push({
        id: item.custodyChain.length + 1,
        action: data.action,
        custodian: data.custodian,
        notes: data.notes,
        timestamp: new Date().toISOString(),
      });
      const { orgId: _o, ...rest } = item;
      return rest;
    },
    async listEvents() {
      return { items: [], total: 0 };
    },
    async createEvent(_orgId, data) {
      return {
        id: "EVT-0001",
        caseNumber: data.caseNumber,
        occurredAt: new Date().toISOString(),
        eventType: data.eventType,
        recordType: data.recordType,
        description: data.description,
        sourceEvidence: data.sourceEvidence,
        analysisStatus: data.analysisStatus,
        indicators: data.indicators,
      };
    },
    async updateEvent() {
      return null;
    },
    async listIocs() {
      return { items: [], total: 0 };
    },
    async listTeam() {
      return { items: [], total: 0 };
    },
    async addTeamMember(_orgId, data) {
      return { id: "TM-099", ...data };
    },
    async updateTeamMember() {
      return null;
    },
    async listAuditLogs(orgId) {
      const items = auditEntries
        .filter((a) => a.orgId === orgId)
        .map((a, idx) => ({
          id: idx + 1,
          caseId: null,
          caseNumber: a.caseNumber || null,
          action: a.action,
          actor: "Tester",
          actorUid: null,
          changesJson: {},
          createdAt: new Date().toISOString(),
        }));
      return { items, total: items.length };
    },
    async getCaseReport(orgId, identifier) {
      if (orgId === 10 && identifier === "CT-2026-100") {
        return {
          generatedAt: new Date().toISOString(),
          case: { id: 1, caseNumber: "CT-2026-100", title: "Org1 Case" },
          evidence: [],
          events: [],
          auditHistory: [],
        };
      }
      return null;
    },
    async buildAssistantContext() {
      return "{}";
    },
    ...overrides,
  };

  return {
    repo,
    auditEntries,
    setDbHealthy(next: boolean) {
      dbHealthy = next;
    },
  };
}

const verifyTestToken: TokenVerifier = async (token: string) => {
  if (token === "expired-token") {
    throw new Error("Firebase ID token has expired.");
  }
  if (token === "org1-admin") {
    return { uid: "uid-org1-admin", email: "admin@org1.test", name: "Org1 Admin" };
  }
  if (token === "org2-admin") {
    return { uid: "uid-org2-admin", email: "admin@org2.test", name: "Org2 Admin" };
  }
  throw new Error("Invalid signature");
};

describe("Security Hardening, Health Readiness, Validation & AI Error Handling", () => {
  let server: http.Server;
  let baseUrl = "";
  const harness = buildSecurityTestHarness();

  before(async () => {
    const app = createApp({
      repository: harness.repo,
      verifyToken: verifyTestToken,
      serveFrontend: false,
      allowedOrigins: ["https://soc.cybertrace.example"],
      rateLimitMax: 100,
      aiRateLimitMax: 2,
      enableRequestLogs: false,
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  it("sets strict security headers and correlation X-Request-Id without X-Powered-By", async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { "X-Request-Id": "req-corr-12345" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-powered-by"), null);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
    assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
    assert.equal(res.headers.get("x-request-id"), "req-corr-12345");
  });

  it("enforces strict CORS allowlist and rejects unauthorized origins without leaking wildcard", async () => {
    const denied = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://evil-attacker.example" },
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);

    const allowed = await fetch(`${baseUrl}/health`, {
      method: "OPTIONS",
      headers: { Origin: "https://soc.cybertrace.example" },
    });
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://soc.cybertrace.example");
  });

  it("reports real PostgreSQL readiness on /health/ready and returns sanitized 503 when unavailable", async () => {
    harness.setDbHealthy(true);
    const okRes = await fetch(`${baseUrl}/health/ready`);
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { status: string; checks: { database: string } };
    assert.equal(okBody.status, "ready");
    assert.equal(okBody.checks.database, "ok");

    harness.setDbHealthy(false);
    const downRes = await fetch(`${baseUrl}/health/ready`);
    assert.equal(downRes.status, 503);
    const rawDown = await downRes.text();
    assert.ok(!rawDown.includes("db.internal"));
    assert.ok(!rawDown.includes("secret"));
    const downBody = JSON.parse(rawDown) as { status: string; checks: { database: string } };
    assert.equal(downBody.status, "unavailable");
    assert.equal(downBody.checks.database, "unavailable");
    harness.setDbHealthy(true);
  });

  it("rejects missing, malformed, and expired tokens cleanly", async () => {
    const missing = await fetch(`${baseUrl}/api/v1/cases`);
    assert.equal(missing.status, 401);

    const emptyBearer = await fetch(`${baseUrl}/api/v1/cases`, {
      headers: { Authorization: "Bearer   " },
    });
    assert.equal(emptyBearer.status, 401);

    const expired = await fetch(`${baseUrl}/api/v1/cases`, {
      headers: { Authorization: "Bearer expired-token" },
    });
    assert.equal(expired.status, 401);
    const body = (await expired.json()) as { error: { code: string } };
    assert.equal(body.error.code, "invalid_token");
  });

  it("blocks mass assignment (extra_forbidden) on strict validated payloads", async () => {
    const res = await fetch(`${baseUrl}/api/v1/evidence`, {
      method: "POST",
      headers: {
        Authorization: "Bearer org1-admin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "artifact.log",
        caseNumber: "CT-2026-100",
        expectedSha256: "a".repeat(64),
        organizationId: 9999,
      }),
    });
    assert.equal(res.status, 422);
    const body = (await res.json()) as { error: { code: string; details: Array<{ type: string }> } };
    assert.equal(body.error.code, "validation_error");
    assert.equal(body.error.details[0].type, "extra_forbidden");

    const teamInvalidStatus = await fetch(`${baseUrl}/api/v1/team/TM-001`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer org1-admin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "InjectedStatus" }),
    });
    assert.equal(teamInvalidStatus.status, 422);
  });

  it("handles SHA-256 verification match/mismatch, cross-org isolation, and report/export audit logging", async () => {
    // Org2 cannot verify Org1's evidence or transfer custody or fetch Org1's report
    const crossVerify = await fetch(`${baseUrl}/api/v1/evidence/EV-2026-001/verify`, {
      method: "POST",
      headers: {
        Authorization: "Bearer org2-admin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ observedSha256: "a".repeat(64) }),
    });
    assert.equal(crossVerify.status, 404);

    const crossCustody = await fetch(`${baseUrl}/api/v1/evidence/EV-2026-001/custody`, {
      method: "POST",
      headers: {
        Authorization: "Bearer org2-admin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "Transferred", custodian: "Attacker", notes: "Cross-org" }),
    });
    assert.equal(crossCustody.status, 404);

    const crossReport = await fetch(`${baseUrl}/api/v1/reports/CT-2026-100`, {
      headers: { Authorization: "Bearer org2-admin" },
    });
    assert.equal(crossReport.status, 404);

    // Org1 SHA-256 mismatch detection
    const mismatchRes = await fetch(`${baseUrl}/api/v1/evidence/EV-2026-001/verify`, {
      method: "POST",
      headers: {
        Authorization: "Bearer org1-admin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ observedSha256: "b".repeat(64) }),
    });
    assert.equal(mismatchRes.status, 200);
    const mismatchBody = (await mismatchRes.json()) as { sha256Matches: boolean; comparisonPerformed: boolean };
    assert.equal(mismatchBody.comparisonPerformed, true);
    assert.equal(mismatchBody.sha256Matches, false);

    // Org1 SHA-256 exact match
    const matchRes = await fetch(`${baseUrl}/api/v1/evidence/EV-2026-001/verify`, {
      method: "POST",
      headers: {
        Authorization: "Bearer org1-admin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ observedSha256: "a".repeat(64) }),
    });
    assert.equal(matchRes.status, 200);
    const matchBody = (await matchRes.json()) as { sha256Matches: boolean };
    assert.equal(matchBody.sha256Matches, true);

    // Org1 report generation + IOC export record audit events
    const reportRes = await fetch(`${baseUrl}/api/v1/reports/CT-2026-100`, {
      headers: { Authorization: "Bearer org1-admin" },
    });
    assert.equal(reportRes.status, 200);

    const exportRes = await fetch(`${baseUrl}/api/v1/iocs/export?format=stix`, {
      headers: { Authorization: "Bearer org1-admin" },
    });
    assert.equal(exportRes.status, 200);

    const org1Audits = harness.auditEntries.filter((a) => a.orgId === 10).map((a) => a.action);
    assert.ok(org1Audits.includes("EVIDENCE_VERIFIED"));
    assert.ok(org1Audits.includes("REPORT_GENERATED"));
    assert.ok(org1Audits.includes("IOC_EXPORTED"));
  });

  it("enforces AI route validation and rate limits cleanly", async () => {
    const invalidAi = await fetch(`${baseUrl}/api/v1/assistant/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer org1-admin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ messages: [] }),
    });
    assert.equal(invalidAi.status, 422);

    // aiRateLimitMax is 2; 3rd request hits 429 rate limit cleanly
    await fetch(`${baseUrl}/api/v1/assistant/analyze`, {
      method: "POST",
      headers: { Authorization: "Bearer org1-admin", "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "case", input: "Check" }),
    });
    const limited = await fetch(`${baseUrl}/api/v1/assistant/analyze`, {
      method: "POST",
      headers: { Authorization: "Bearer org1-admin", "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "case", input: "Check 2" }),
    });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get("retry-after"));
  });

  it("sanitizes DB errors and maps Gemini timeout/key errors safely", async () => {
    const errHarness = buildSecurityTestHarness({
      async listCases() {
        throw new Error("relation \"cases\" leaked internal SQL detail");
      },
    });
    const errApp = createApp({
      repository: errHarness.repo,
      verifyToken: verifyTestToken,
      serveFrontend: false,
      enableRequestLogs: false,
    });
    const errServer = http.createServer(errApp);
    await new Promise<void>((resolve) => errServer.listen(0, "127.0.0.1", () => resolve()));
    const errUrl = `http://127.0.0.1:${(errServer.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${errUrl}/api/v1/cases`, {
        headers: { Authorization: "Bearer org1-admin" },
      });
      assert.equal(res.status, 500);
      const raw = await res.text();
      assert.ok(!raw.includes("relation"));
    } finally {
      await new Promise<void>((resolve) => errServer.close(() => resolve()));
    }

    const timeoutErr = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
    });
    const formattedTimeout = formatGeminiError(timeoutErr);
    assert.equal(formattedTimeout.status, 504);
    assert.equal(formattedTimeout.code, "ai_timeout");

    const keyLeakErr = new Error("Failed call using key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz12345");
    const formattedKeyLeak = formatGeminiError(keyLeakErr);
    assert.ok(!formattedKeyLeak.message.includes("AIzaSy"));
  });

  it("enforces X-CyberTrace-Desktop-Token on /health/ready and /api/v1 when configured", async () => {
    const desktopHarness = buildSecurityTestHarness();
    const desktopApp = createApp({
      repository: desktopHarness.repo,
      verifyToken: verifyTestToken,
      serveFrontend: true,
      frontendDistDir: "/tmp/cybertrace-nonexistent-dist-dir",
      allowFrontendAutoBuild: false,
      desktopToken: "desktop-secret-session-token",
      enableRequestLogs: false,
    });
    const desktopServer = http.createServer(desktopApp);
    await new Promise<void>((resolve) => desktopServer.listen(0, "127.0.0.1", () => resolve()));
    const desktopUrl = `http://127.0.0.1:${(desktopServer.address() as AddressInfo).port}`;

    try {
      const openHealth = await fetch(`${desktopUrl}/health`);
      assert.equal(openHealth.status, 200);

      const readyMissing = await fetch(`${desktopUrl}/health/ready`);
      assert.equal(readyMissing.status, 401);
      const readyMissingBody = (await readyMissing.json()) as { error: { code: string } };
      assert.equal(readyMissingBody.error.code, "desktop_token_required");

      const readyInvalid = await fetch(`${desktopUrl}/health/ready`, {
        headers: { "X-CyberTrace-Desktop-Token": "wrong-token" },
      });
      assert.equal(readyInvalid.status, 401);
      const readyInvalidBody = (await readyInvalid.json()) as { error: { code: string } };
      assert.equal(readyInvalidBody.error.code, "desktop_token_invalid");

      const readyValid = await fetch(`${desktopUrl}/health/ready`, {
        headers: { "X-CyberTrace-Desktop-Token": "desktop-secret-session-token" },
      });
      assert.equal(readyValid.status, 200);

      const apiMissingToken = await fetch(`${desktopUrl}/api/v1/cases`, {
        headers: { Authorization: "Bearer org1-admin" },
      });
      assert.equal(apiMissingToken.status, 401);

      const apiAuthorized = await fetch(`${desktopUrl}/api/v1/cases`, {
        headers: {
          "X-CyberTrace-Desktop-Token": "desktop-secret-session-token",
          Authorization: "Bearer org1-admin",
        },
      });
      assert.equal(apiAuthorized.status, 200);

      const missingFrontend = await fetch(`${desktopUrl}/`);
      assert.equal(missingFrontend.status, 503);
      const missingFrontendBody = (await missingFrontend.json()) as { error: { code: string } };
      assert.equal(missingFrontendBody.error.code, "frontend_unavailable");
    } finally {
      await new Promise<void>((resolve) => desktopServer.close(() => resolve()));
    }
  });

  it("propagates suspended and email-verification DomainErrors cleanly from auth sync", async () => {
    let observedEmailVerified: boolean | undefined;
    const authHarness = buildSecurityTestHarness({
      async syncAuthenticatedUser(input) {
        observedEmailVerified = input.emailVerified;
        if (input.uid === "uid-suspended") {
          throw new DomainError(403, "account_suspended", "Account is suspended.");
        }
        if (input.emailVerified === false) {
          throw new DomainError(403, "email_verification_required", "Email verification required.");
        }
        return desktopDefaultPrincipal();
      },
    });
    function desktopDefaultPrincipal(): AuthenticatedPrincipal {
      return {
        uid: "uid-org1-admin",
        email: "admin@org1.test",
        displayName: "Org1 Admin",
        photoUrl: null,
        organizationId: 10,
        organizationName: "Org One SOC",
        organizationSlug: "org-one",
        memberId: 1,
        memberCode: "TM-001",
        rbacRole: "Admin",
        jobTitle: "SOC Lead",
        team: "DFIR",
      };
    }

    const authVerifier: TokenVerifier = async (token: string) => {
      if (token === "suspended-token") {
        return { uid: "uid-suspended", email: "susp@org1.test", emailVerified: true };
      }
      if (token === "unverified-token") {
        return { uid: "uid-unverified", email: "unver@org1.test", emailVerified: false };
      }
      throw new Error("Invalid token");
    };

    const authApp = createApp({
      repository: authHarness.repo,
      verifyToken: authVerifier,
      serveFrontend: false,
      enableRequestLogs: false,
    });
    const authServer = http.createServer(authApp);
    await new Promise<void>((resolve) => authServer.listen(0, "127.0.0.1", () => resolve()));
    const authUrl = `http://127.0.0.1:${(authServer.address() as AddressInfo).port}`;

    try {
      const suspendedRes = await fetch(`${authUrl}/api/v1/cases`, {
        headers: { Authorization: "Bearer suspended-token" },
      });
      assert.equal(suspendedRes.status, 403);
      assert.equal(observedEmailVerified, true);
      const suspendedBody = (await suspendedRes.json()) as { error: { code: string } };
      assert.equal(suspendedBody.error.code, "account_suspended");

      const unverifiedRes = await fetch(`${authUrl}/api/v1/cases`, {
        headers: { Authorization: "Bearer unverified-token" },
      });
      assert.equal(unverifiedRes.status, 403);
      assert.equal(observedEmailVerified, false);
      const unverifiedBody = (await unverifiedRes.json()) as { error: { code: string } };
      assert.equal(unverifiedBody.error.code, "email_verification_required");
    } finally {
      await new Promise<void>((resolve) => authServer.close(() => resolve()));
    }
  });
});
