# CyberTrace (v1.0.0)

CyberTrace is a multi-tenant digital forensics and incident response (DFIR) platform available both as a **cross-platform Electron Desktop application (Windows 10/11 & Linux)** and a **browser-deployed web application** powered by **TypeScript, Express, Drizzle ORM, PostgreSQL**, **Firebase Google Authentication**, **React 19 + Vite**, and a server-side **Gemini Investigation Copilot**.

## Architecture Overview

- **Backend Entry & HTTP App**: `server.ts` starts Express on `PORT` (default `3000`, or ephemeral loopback port `0` in Desktop mode) via `createApp()` in `src/app.ts`.
- **Database Layer (PostgreSQL + Drizzle ORM)**:
  - `src/db/index.ts` manages the `pg.Pool` connection using structured `SQL_HOST`, `SQL_PORT`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, and `SQL_SSL` environment variables.
  - `src/db/schema.ts` and `drizzle/0000_initial_schema.sql` define 8 relational tables (`organizations`, `users`, `organization_members`, `cases`, `evidence_items`, `custody_entries`, `timeline_events`, `audit_logs`) with organization scoping, foreign keys, and indexes.
  - `src/db/repository.ts` wraps multi-step mutations in `db.transaction(...)` for atomic audit and custody updates.
- **Authentication & Authorization**:
  - `src/middleware/auth.ts` verifies Firebase ID tokens via `firebase-admin` (`src/lib/firebase-admin.ts`), enforces suspended-user blocking, requires `email_verified` before linking pending invitations, and rejects missing or expired Bearer tokens.
  - `src/auth/rbac.ts` enforces 4 database-derived roles per organization: `Admin`, `Lead Investigator`, `Analyst`, and `Read-Only Auditor`.
- **Security & Validation**:
  - `src/middleware/security.ts` applies HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, API CSP), strict `CORS_ALLOWED_ORIGINS` enforcement, per-launch desktop token checks, `X-Request-Id` correlation logging, and post-auth rate limiting.
  - `src/validation/schemas.ts` validates request bodies and rejects unexpected extra properties (`extra_forbidden`) against mass assignment.
- **Threat Intel & AI Investigation Copilot**:
  - `src/services/iocExport.ts` builds STIX 2.1 bundles and MISP event exports (`/api/v1/iocs/export`).
  - `server/assistant.js` implements the `@google/genai` Interactions API (`ai.interactions.create`, `store: false`) with streaming chat, structured 8-workflow triage (`case`, `evidence`, `timeline`, `ioc`, `finding`, `next_steps`, `report`, `logs`), configurable fallback model reporting, untrusted-data isolation, and `POST /api/v1/assistant/test`.
- **Desktop Application (`desktop/`)**:
  - Hardened Electron main & preload runtime (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, loopback origin guard, safe OAuth popup rules).
  - `desktop/services/backendManager.ts` manages the local Express service with automatic log rotation (`userData/logs/backend.log`), `desktop/services/configStore.ts` encrypts DB passwords via OS `safeStorage`, and `desktop/services/dbProbe.ts` powers the **First-Launch Setup Wizard**.
- **Frontend (`frontend/`)**:
  - React 19 + React Router + Tailwind CSS v4 + dark DFIR design system (`frontend/src/styles.css`).

## Local Development Setup

1. **Copy environment template**:

   ```bash
   cp .env.example .env
   ```

   Configure `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, and optionally `GEMINI_API_KEY` (server-side AI secret).

2. **Install dependencies & push PostgreSQL schema**:

   ```bash
   npm install
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```

3. **Build & run web mode**:

   ```bash
   npm run build
   npm start
   ```

   During frontend development (`npm --workspace=frontend run dev` on port `5173`), `/api` and `/health` proxy cleanly to `http://127.0.0.1:3000`.

## Desktop Packaging & Releases

- **Unpacked Linux Desktop Build Check**: `npm run dist:dir`
- **Linux Installers (`AppImage` & `.deb`)**: `npm run dist:linux`
- **Windows 10/11 Installer (`NSIS .exe`, run on Windows)**: `npm run dist:win`
- Automated cross-platform CI builds & `SHA256SUMS.txt` generation live in `.github/workflows/desktop-release.yml`.

See:
- [Installation Guide](docs/INSTALLATION.md)
- [Investigator User Guide](docs/USER_GUIDE.md)
- [Changelog](CHANGELOG.md)

## Health, Testing & Verification

- **Liveness**: `GET /health` returns `{ "status": "ok" }`.
- **Database Readiness**: `GET /health/ready` probes PostgreSQL and returns `200` or `503`.
- **Backend, AI, Desktop & Security Tests**: `npm test`
- **Frontend UI Tests (Vitest)**: `npm run test:ui`
- **Typecheck & Lint**: `npm run typecheck && npm run typecheck:desktop && npm run lint`

## Safe Schema Migrations & Rollback

Before running schema changes on a populated PostgreSQL database:

1. Take a logical backup first (`pg_dump -Fc`).
2. Generate and inspect SQL diffs (`npx drizzle-kit generate --config=src/db/drizzle.config.ts`).
3. Restore from your pre-migration dump (`pg_restore --clean --if-exists`) if rollback is required.

