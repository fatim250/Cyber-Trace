import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { runMigrations } from "../../scripts/migrate.ts";

describe("PostgreSQL Migration & Repository Integrity Guards", () => {
  it("provides idempotent append-only UPDATE protection SQL without destructive statements", () => {
    const sqlPath = path.resolve("drizzle/0001_integrity_and_append_only.sql");
    const sqlText = fs.readFileSync(sqlPath, "utf8");

    assert.match(sqlText, /CREATE OR REPLACE FUNCTION "cybertrace_prevent_row_update"/i);
    assert.match(sqlText, /BEFORE UPDATE ON "custody_entries"/i);
    assert.match(sqlText, /BEFORE UPDATE ON "audit_logs"/i);
    assert.match(sqlText, /CREATE INDEX IF NOT EXISTS/i);
    assert.equal(/\bDROP\s+TABLE\b/i.test(sqlText), false);
    assert.equal(/\bTRUNCATE\b/i.test(sqlText), false);
  });

  it("adopts existing baseline schema safely, applies new migrations once, and skips repeats", async () => {
    const applied = new Map<string, string>();
    const executedSql: string[] = [];

    const mockClient = {
      async query(sql: string, params?: unknown[]) {
        const text = sql.trim();
        if (text.startsWith("SELECT \"filename\", \"checksum\"")) {
          return {
            rows: [...applied.entries()].map(([filename, checksum]) => ({ filename, checksum })),
          };
        }
        if (text.includes("FROM information_schema.tables")) {
          return {
            rows: [
              "organizations",
              "users",
              "organization_members",
              "cases",
              "evidence_items",
              "custody_entries",
              "timeline_events",
              "audit_logs",
            ].map((table_name) => ({ table_name })),
          };
        }
        if (text.startsWith("INSERT INTO \"_cybertrace_migrations\"")) {
          applied.set(String(params?.[0]), String(params?.[1]));
          return { rows: [] };
        }
        if (text.includes("cybertrace_prevent_row_update")) {
          executedSql.push(text);
        }
        return { rows: [] };
      },
      release() {},
    };

    const mockPool = {
      async connect() {
        return mockClient;
      },
    };

    const first = await runMigrations(mockPool as never);
    assert.deepEqual(first.adopted, ["0000_initial_schema.sql"]);
    assert.deepEqual(first.applied, ["0001_integrity_and_append_only.sql"]);
    assert.equal(executedSql.length, 1);

    const second = await runMigrations(mockPool as never);
    assert.deepEqual(second.adopted, []);
    assert.deepEqual(second.applied, []);
    assert.deepEqual(second.skipped, [
      "0000_initial_schema.sql",
      "0001_integrity_and_append_only.sql",
    ]);
  });

  it("rejects tampered already-applied migration checksums", async () => {
    const mockClient = {
      async query(sql: string) {
        if (sql.includes("SELECT \"filename\", \"checksum\"")) {
          return {
            rows: [{ filename: "0001_integrity_and_append_only.sql", checksum: "0".repeat(64) }],
          };
        }
        if (sql.includes("FROM information_schema.tables")) {
          return { rows: [] };
        }
        return { rows: [] };
      },
      release() {},
    };
    const mockPool = {
      async connect() {
        return mockClient;
      },
    };

    await assert.rejects(
      () => runMigrations(mockPool as never),
      /checksum mismatch/i,
    );
  });

  it("enforces fail-closed email verification, active Admin suspension guard, soft-delete joins, and case_not_found AI context", () => {
    const repoSource = fs.readFileSync(path.resolve("src/db/repository.ts"), "utf8");

    assert.ok(repoSource.includes("if (emailVerified !== true)"));
    assert.equal(repoSource.includes("if (emailVerified === false)"), false);
    assert.ok(repoSource.includes("Cannot suspend the last remaining active Admin in this organization."));
    assert.ok(repoSource.includes('scope: "case_not_found"'));
    assert.ok(repoSource.includes("requestedCaseNotFound: true"));
    const joinCount = (repoSource.match(/eq\(cases\.isDeleted, false\)/g) || []).length;
    assert.ok(joinCount >= 6, `Expected non-deleted case guards across queries/mutations, found ${joinCount}`);
  });
});
