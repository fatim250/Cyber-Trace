# CyberTrace

CyberTrace is a multi-tenant digital forensics and incident response (DFIR) platform built with **TypeScript, Express, Drizzle ORM, PostgreSQL**, **Firebase Google Authentication**, **React 19 + Vite**, and a server-side **Gemini Investigation Assistant**.

## Architecture Overview

- **Backend Entry & HTTP App**: `server.ts` starts Express on `PORT` (default `3000`) via `createApp()` in `src/app.ts`.
- **Database Layer (PostgreSQL + Drizzle ORM)**:
  - `src/db/index.ts` manages the `pg.Pool` connection using structured `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME` environment variables.
  - `src/db/schema.ts` defines 8 relational tables (`organizations`, `users`, `organization_members`, `cases`, `evidence_items`, `custody_entries`, `timeline_events`, `audit_logs`) with organization scoping, foreign keys, and indexes.
  - `src/db/repository.ts` wraps multi-step mutations in `db.transaction(...)` for atomic audit and custody updates.
  - `src/db/drizzle.config.ts` targets PostgreSQL (`drizzle-kit push` / migrations under `drizzle/`).
- **Authentication & Authorization**:
  - `src/middleware/auth.ts` verifies Firebase ID tokens via `firebase-admin` (`src/lib/firebase-admin.ts`) and rejects missing, malformed, or expired Bearer tokens.
  - `src/auth/rbac.ts` enforces 4 database-derived roles per organization: `Admin`, `Lead Investigator`, `Analyst`, and `Read-Only Auditor`.
- **Security & Validation**:
  - `src/middleware/security.ts` applies HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, API CSP), strict `CORS_ALLOWED_ORIGINS` enforcement, `X-Request-Id` correlation logging, and configurable rate limiting.
  - `src/validation/schemas.ts` validates request bodies and rejects unexpected extra properties (`extra_forbidden`) against mass assignment.
- **Threat Intel & AI Assistant**:
  - `src/services/iocExport.ts` builds STIX 2.1 bundles and MISP event exports (`/api/v1/iocs/export`).
  - `server/assistant.js` provides server-side Gemini streaming chat and structured log/case triage (`/api/v1/assistant/status`, `/chat`, `/analyze`) with bounded timeouts and untrusted-data isolation.
- **Frontend (`frontend/`)**:
  - React 19 + React Router + Tailwind CSS v4 + dark SOC design tokens (`frontend/src/styles.css`).
  - Protected routes (`frontend/src/components/AuthContext.jsx`), case management, SHA-256 verification workspace, chain-of-custody ledger, timeline & log workbench, digital footprint IOC view, cyber team RBAC, audit logs, printable reports, and Forensic AI Command Room.

## Local Development Setup

1. **Copy environment template**:

   ```bash
   cp .env.example .env
   ```

   Configure `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`, and optionally `GEMINI_API_KEY` (server-side AI secret).

2. **Start local PostgreSQL 16 (optional Docker workflow)**:

   ```bash
   docker compose up -d --wait postgres
   ```

3. **Install dependencies & push PostgreSQL schema**:

   ```bash
   npm install
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```

4. **Build frontend & start the Express server**:

   ```bash
   npm run build
   npm start
   ```

   During frontend development with Vite (`npm --workspace=frontend run dev`), `/api` proxies cleanly to `http://127.0.0.1:3000` (`frontend/vite.config.js`).

## Health, Testing & Verification

- **Liveness**: `GET /health` returns `{ "status": "ok" }`.
- **Database Readiness**: `GET /health/ready` executes a bounded `SELECT 1` probe against PostgreSQL and returns `200 { "status": "ready", "checks": { "database": "ok" } }` or `503` if PostgreSQL is unreachable.
- **Run Automated Tests**:
  ```bash
  npm test
  ```
- **Run Syntax & Build Verification**:
  ```bash
  npm run lint && npm run build
  ```

## Safe Schema Migrations & Rollback

Before running schema changes on a populated PostgreSQL database:

1. Take a logical backup first:
   ```bash
   pg_dump -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -d "$SQL_DB_NAME" -Fc -f backup-before-migration.dump
   ```
2. Review diffs with `npx drizzle-kit generate --config=src/db/drizzle.config.ts` and inspect generated SQL before applying.
3. To roll back a failed schema migration cleanly, restore from your pre-migration dump:
   ```bash
   pg_restore -h "$SQL_HOST" -U "$SQL_ADMIN_USER" -d "$SQL_DB_NAME" --clean --if-exists backup-before-migration.dump
   ```

## Security & Operational Scope Notes

- **Audit Trail**: Audit events are recorded in PostgreSQL `audit_logs` on every mutation, report generation, and IOC export as an append-only application convention (not cryptographically hash-chained WORM storage).
- **Evidence Integrity**: SHA-256 verification compares observed digests against registered expected digests to verify bit-level integrity; source authenticity and physical acquisition custody remain operational investigator responsibilities.
