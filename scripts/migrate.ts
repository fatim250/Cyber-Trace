import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config({ quiet: true });

const CORE_TABLES = [
  "organizations",
  "users",
  "organization_members",
  "cases",
  "evidence_items",
  "custody_entries",
  "timeline_events",
  "audit_logs",
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const DRIZZLE_DIR = path.join(ROOT_DIR, "drizzle");

function sha256(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

function normalizeSql(raw: string): string {
  return raw.replaceAll("--> statement-breakpoint", "\n");
}

function resolveSslConfig() {
  const raw = process.env.SQL_SSL?.trim().toLowerCase();
  if (raw === "true" || raw === "1" || raw === "require") {
    return {
      rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED !== "false",
    };
  }
  return undefined;
}

export interface MigrationResult {
  applied: string[];
  adopted: string[];
  skipped: string[];
}

export async function runMigrations(
  pool: pg.Pool,
  migrationsDir: string = DRIZZLE_DIR,
): Promise<MigrationResult> {
  const client = await pool.connect();
  const result: MigrationResult = {
    applied: [],
    adopted: [],
    skipped: [],
  };

  try {
    await client.query("SELECT pg_advisory_lock(78421001)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS "_cybertrace_migrations" (
        "filename" TEXT PRIMARY KEY,
        "checksum" TEXT NOT NULL,
        "applied_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "mode" TEXT NOT NULL DEFAULT 'executed'
      )
    `);

    const appliedRows = await client.query<{ filename: string; checksum: string }>(
      `SELECT "filename", "checksum" FROM "_cybertrace_migrations"`,
    );
    const appliedMap = new Map<string, string>();
    for (const row of appliedRows.rows) {
      appliedMap.set(row.filename, row.checksum);
    }

    const tableRows = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name = ANY($1::text[])`,
      [CORE_TABLES],
    );
    const existingTables = new Set(tableRows.rows.map((r) => r.table_name));
    const hasCompleteBaseline = CORE_TABLES.every((t) => existingTables.has(t));

    const files = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    for (const filename of files) {
      const fullPath = path.join(migrationsDir, filename);
      const rawSql = fs.readFileSync(fullPath, "utf8");
      const checksum = sha256(rawSql);

      const previousChecksum = appliedMap.get(filename);
      if (previousChecksum) {
        if (previousChecksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch for ${filename}. Applied migrations must never be modified in place.`,
          );
        }
        result.skipped.push(filename);
        continue;
      }

      if (filename === "0000_initial_schema.sql" && hasCompleteBaseline) {
        await client.query(
          `INSERT INTO "_cybertrace_migrations" ("filename", "checksum", "mode")
           VALUES ($1, $2, 'baseline_adopted')`,
          [filename, checksum],
        );
        result.adopted.push(filename);
        continue;
      }

      const executableSql = normalizeSql(rawSql);
      await client.query("BEGIN");
      try {
        await client.query(executableSql);
        await client.query(
          `INSERT INTO "_cybertrace_migrations" ("filename", "checksum", "mode")
           VALUES ($1, $2, 'executed')`,
          [filename, checksum],
        );
        await client.query("COMMIT");
        result.applied.push(filename);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(
          `Migration ${filename} failed and was rolled back: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return result;
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock(78421001)");
    } catch {
      // Ignore unlock errors on closed connections
    }
    client.release();
  }
}

async function main() {
  const host = process.env.SQL_HOST?.trim();
  const database = process.env.SQL_DB_NAME?.trim();
  const user = process.env.SQL_USER?.trim();

  if (!host || !database || !user) {
    console.error(
      "Missing PostgreSQL environment configuration. Set SQL_HOST, SQL_DB_NAME, SQL_USER (and SQL_PASSWORD if required).",
    );
    process.exitCode = 1;
    return;
  }

  const parsedPort = Number(process.env.SQL_PORT);
  const pool = new pg.Pool({
    host,
    port: Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 5432,
    database,
    user,
    password: process.env.SQL_PASSWORD,
    ssl: resolveSslConfig(),
    connectionTimeoutMillis: 15000,
    max: 1,
  });

  try {
    const res = await runMigrations(pool);
    console.log(
      JSON.stringify(
        {
          ok: true,
          applied: res.applied,
          adopted: res.adopted,
          skipped: res.skipped,
        },
        null,
        2,
      ),
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectRun) {
  void main();
}
