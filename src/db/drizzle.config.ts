import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";

dotenv.config();

const sqlHost = process.env.SQL_HOST;
const sqlDbName = process.env.SQL_DB_NAME;
const parsedPort = Number(process.env.SQL_PORT);
const sqlPort = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 5432;
const user = process.env.SQL_ADMIN_USER || process.env.SQL_USER;
const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD;
const sqlSsl =
  process.env.SQL_SSL?.trim().toLowerCase() === "true" ||
  process.env.SQL_SSL?.trim().toLowerCase() === "require"
    ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED !== "false" }
    : false;

if (!sqlHost) {
  throw new Error("SQL_HOST must be set in environment variables.");
}
if (!sqlDbName) {
  throw new Error("SQL_DB_NAME must be set in environment variables.");
}
if (!user) {
  throw new Error("SQL_ADMIN_USER or SQL_USER must be set in environment variables.");
}
if (!password) {
  throw new Error("SQL_ADMIN_PASSWORD or SQL_PASSWORD must be set in environment variables.");
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["public"],
  dbCredentials: {
    host: sqlHost,
    port: sqlPort,
    user,
    password,
    database: sqlDbName,
    ssl: sqlSsl,
  },
  verbose: true,
});
