import { Client } from "pg";
import type { DesktopDatabaseConfig } from "./configStore.js";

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

export interface DbProbeResult {
  ok: boolean;
  latencyMs: number;
  database: string;
  serverVersion: string | null;
  schemaReady: boolean;
  tablesFound: string[];
  missingTables: string[];
  errorCode?: string;
  message: string;
}

function sanitizeDbErrorMessage(raw: string, password: string): string {
  let clean = raw || "Unable to connect to PostgreSQL.";
  if (password) {
    clean = clean.split(password).join("[REDACTED]");
  }
  return clean.slice(0, 260);
}

export async function probePostgresConnection(
  config: DesktopDatabaseConfig,
  password: string,
): Promise<DbProbeResult> {
  const startedAt = Date.now();
  const client = new Client({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password,
    ssl: config.ssl
      ? { rejectUnauthorized: config.sslRejectUnauthorized }
      : undefined,
    connectionTimeoutMillis: 8000,
    query_timeout: 8000,
  });

  try {
    await client.connect();
    const infoResult = await client.query<{ db_name: string; pg_version: string }>(
      "SELECT current_database() AS db_name, version() AS pg_version",
    );
    const tablesResult = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );

    const foundSet = new Set(tablesResult.rows.map((r) => r.table_name));
    const tablesFound = CORE_TABLES.filter((t) => foundSet.has(t));
    const missingTables = CORE_TABLES.filter((t) => !foundSet.has(t));
    const schemaReady = missingTables.length === 0;
    const latencyMs = Date.now() - startedAt;
    const dbName = infoResult.rows[0]?.db_name || config.database;
    const rawVersion = infoResult.rows[0]?.pg_version || "";
    const serverVersion = rawVersion.split(",")[0]?.trim() || null;

    return {
      ok: true,
      latencyMs,
      database: dbName,
      serverVersion,
      schemaReady,
      tablesFound,
      missingTables,
      message: schemaReady
        ? `Connected to PostgreSQL (${dbName}) with all ${CORE_TABLES.length} CyberTrace tables verified.`
        : `Connected to PostgreSQL (${dbName}), but ${missingTables.length} CyberTrace schema tables are missing (${missingTables.slice(0, 3).join(", ")}). Run Drizzle migrations before signing in.`,
    };
  } catch (error) {
    const err = error as Error & { code?: string };
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      database: config.database,
      serverVersion: null,
      schemaReady: false,
      tablesFound: [],
      missingTables: [...CORE_TABLES],
      errorCode: err.code || "db_connection_failed",
      message: sanitizeDbErrorMessage(err.message, password),
    };
  } finally {
    await client.end().catch(() => {});
  }
}
