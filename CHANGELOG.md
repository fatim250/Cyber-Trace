# Changelog

## v1.0.1 — Production Readiness & Verified Updater Release

### Added
- **In-App Desktop Updater (GitHub Releases)**:
  - Added `desktop/services/updater.ts`, preload bridge methods, and the **Software Updates** panel inside desktop **Settings**.
  - Checks `https://api.github.com/repos/fatim250/Cyber-Trace/releases/latest` with strict HTTPS host allowlisting (including redirects), semantic version comparison that blocks downgrades, OS/architecture package selection (`.exe`, `.AppImage`, `.deb`), confined streaming downloads with cancel/cleanup, constant-time SHA-256 verification against `SHA256SUMS.txt`, and explicit two-step confirmation with pre-launch digest re-verification.
- **Database Integrity & Safe Migration Runner**:
  - Added idempotent migration `drizzle/0001_integrity_and_append_only.sql` enforcing database-level `BEFORE UPDATE` protection triggers on `custody_entries` and `audit_logs` plus supporting lookup indexes.
  - Added transactional migration runner `scripts/migrate.ts` (`npm run db:migrate`) with PostgreSQL advisory locking, checksum tracking (`_cybertrace_migrations`), and safe adoption of existing baseline schemas without dropping or resetting data.
- **Regression Test Coverage**:
  - Added `server/tests/desktop_updater.test.ts` and `server/tests/integrity_guards.test.ts`, expanded `server/tests/ai_assistant.test.ts`, and added a desktop Software Updates UI test in `frontend/src/__tests__/cybertrace.ui.test.jsx`.

### Fixed & Hardened
- Enforced fail-closed email verification (`emailVerified !== true`) before claiming pending organization invitations.
- Prevented suspending the last remaining active Admin in an organization (in addition to blocking demotion).
- Joined active (`isDeleted = false`) parent cases in `verifyEvidence`, `addCustodyEntry`, and `updateEvent` mutations.
- Returned explicit `scope: "case_not_found"` context from `buildAssistantContext` instead of falling back silently to workspace overview data when a requested case does not exist.
- Hardened AI Investigation Copilot (`server/assistant.js` & `src/app.ts`) by neutralizing embedded untrusted fence tags, expanding secret redaction (`sk-`, `ghp_`, `Bearer`, `AIza`), adding read-only advisory rule #8, exposing `provider: "Google Gemini"` metadata, supporting HTTP `404` fallback when a separate fallback model is configured, and parsing structured JSON from `interaction.steps` or markdown-fenced outputs.
- Expanded secret redaction in `desktop/services/backendManager.ts` backend logs to scrub `sk-`, `ghp_`, and `Bearer` tokens.
- Corrected the v1.0.0 changelog workflow reference from `desktop-release.yml` to `.github/workflows/release.yml`.

## v1.0.0 — CyberTrace Desktop & Hardened Platform Release

### Added
- **Cross-Platform Desktop Application (Electron)**:
  - Hardened Electron shell (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, loopback origin enforcement, strict CSP, and guarded Firebase/Google OAuth popup flow).
  - Automatic managed local backend (`BackendManager`) binding strictly to `127.0.0.1` with per-launch desktop token authentication, rotating logs in `userData/logs/backend.log`, bounded crash recovery, and graceful shutdown.
  - Persistent `userData` configuration (`DesktopConfigStore`) encrypting PostgreSQL passwords via OS keychain `safeStorage` and preserving settings across upgrades.
  - 5-step **First-Launch Setup Wizard** with live PostgreSQL connection & schema table probe (`dbProbe`), Firebase readiness verification, and non-secret AI model preferences.
  - Packaging configuration (`electron-builder.yml`) for **Windows 10/11** (`CyberTrace-Setup-1.0.0.exe` NSIS installer) and **Linux** (`CyberTrace-1.0.0.AppImage` and `CyberTrace-1.0.0.deb`), plus GitHub Actions release workflow (`.github/workflows/release.yml`) with `SHA256SUMS.txt`.
- **AI Investigation Copilot Upgrade**:
  - Migrated to `@google/genai` Interactions API (`ai.interactions.create`, `store: false`) with structured JSON schema outputs (`confirmedFacts`, `gapsAndAssumptions`, `extractedIocs`, `recommendedNextSteps`).
  - Added all 8 DFIR workflow modes (`case`, `evidence`, `timeline`, `ioc`, `finding`, `next_steps`, `report`, `logs`), configurable primary/fallback models, explicit fallback transparency in chat & triage UI, retry recovery, and `POST /api/v1/assistant/test` connection diagnostics.
- **Database Migrations & Automated Tests**:
  - Generated baseline SQL migration `drizzle/0000_initial_schema.sql`.
  - Added automated test suites for AI Copilot (`ai_assistant.test.ts`), schema/RBAC contracts (`repository.test.ts`), desktop runtime (`desktop_runtime.test.ts`), desktop security (`desktop_security.test.ts`), and Vitest React UI tests (`cybertrace.ui.test.jsx`).

### Fixed
- Blocked suspended organization members on authenticated API requests.
- Enforced `email_verified` checks before auto-linking pending team invitations.
- Ordered API authentication before rate limiting so rate limits key cleanly on verified user principals.
- Wired `dotenv/config` and `SQL_PORT` / `SQL_SSL` configuration cleanly in `server.ts` and `src/db/index.ts`.
- Updated Vite dev proxy port to `5173` targeting Express on `3000` and unified frontend API requests via `apiClient.js`.
- Removed unused `frontend/src/data/demoDashboard.js` dead artifact.
