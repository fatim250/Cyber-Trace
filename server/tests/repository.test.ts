import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hasPermission, normalizeRbacRole, RBAC_ROLES } from "../../src/auth/rbac.ts";
import {
  ASSISTANT_MODES,
  parseAssistantAnalyzePayload,
  parseAssistantChatPayload,
  parseCaseCreatePayload,
  parseEvidenceCreatePayload,
  parseEvidenceVerifyPayload,
} from "../../src/validation/schemas.ts";

describe("CyberTrace Validation Schemas & RBAC Contracts", () => {
  it("validates all 8 AI investigation workflow modes and rejects unknown modes", () => {
    assert.equal(ASSISTANT_MODES.size, 8);
    for (const mode of ["case", "evidence", "timeline", "ioc", "finding", "next_steps", "report", "logs"]) {
      const parsed = parseAssistantAnalyzePayload({ mode, input: "Review artifact" });
      assert.equal(parsed.errors, undefined);
      assert.equal(parsed.data?.mode, mode);
    }
    const invalid = parseAssistantAnalyzePayload({ mode: "exploit_target" });
    assert.ok(invalid.errors && invalid.errors.length > 0);
  });

  it("rejects extra forbidden keys and malformed SHA-256 digests", () => {
    const extraKey = parseCaseCreatePayload({ title: "Test", organizationId: 999 });
    assert.ok(extraKey.errors && extraKey.errors.some((d) => d.type === "extra_forbidden"));

    const badHash = parseEvidenceCreatePayload({
      name: "disk.raw",
      caseNumber: "CT-2026-001",
      expectedSha256: "not-a-sha256",
    });
    assert.ok(badHash.errors && badHash.errors.length > 0);

    const goodHash = parseEvidenceVerifyPayload({
      observedSha256: "a".repeat(64),
    });
    assert.equal(goodHash.errors, undefined);
    assert.equal(goodHash.data?.observedSha256, "a".repeat(64));
  });

  it("enforces strict RBAC permission matrix across all 4 roles", () => {
    assert.deepEqual([...RBAC_ROLES], ["Admin", "Lead Investigator", "Analyst", "Read-Only Auditor"]);
    assert.equal(normalizeRbacRole("unknown-role", "Analyst"), "Analyst");

    assert.equal(hasPermission("Read-Only Auditor", "read"), true);
    assert.equal(hasPermission("Read-Only Auditor", "write_investigations"), false);
    assert.equal(hasPermission("Analyst", "write_investigations"), true);
    assert.equal(hasPermission("Analyst", "delete_cases"), false);
    assert.equal(hasPermission("Lead Investigator", "delete_cases"), true);
    assert.equal(hasPermission("Lead Investigator", "manage_team"), false);
    assert.equal(hasPermission("Admin", "manage_team"), true);
  });

  it("bounds assistant chat history length and validates message objects", () => {
    const ok = parseAssistantChatPayload({
      messages: [
        { role: "user", content: "Summarize timeline gaps." },
        { role: "model", content: "Checking CT-2026-001." },
      ],
    });
    assert.equal(ok.errors, undefined);
    assert.equal(ok.data?.messages[1].role, "assistant");

    const empty = parseAssistantChatPayload({ messages: [] });
    assert.ok(empty.errors && empty.errors.length > 0);
  });
});
