import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

declare global {
  var _postgresPool: Pool | undefined;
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

export const createPool = () => {
  if (!global._postgresPool) {
    const parsedPort = Number(process.env.SQL_PORT);
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      port: Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 5432,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      ssl: resolveSslConfig(),
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on("error", (err) => {
      console.error("Unexpected error on idle SQL pool client:", err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

export async function closePool() {
  if (global._postgresPool) {
    const active = global._postgresPool;
    global._postgresPool = undefined;
    await active.end();
  }
}
