# Changelog

## v1.0.0 — CyberTrace Desktop & Hardened Platform Release

### Added
- **Cross-Platform Desktop Application (Electron)**:
  - Hardened Electron shell (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, loopback origin enforcement, strict CSP, and guarded Firebase/Google OAuth popup flow).
  - Automatic managed local backend (`BackendManager`) binding strictly to `127.0.0.1` with per-launch desktop token authentication, rotating logs in `userData/logs/backend.log`, bounded crash recovery, and graceful shutdown.
  - Persistent `userData` configuration (`DesktopConfigStore`) encrypting PostgreSQL passwords via OS keychain `safeStorage` and preserving settings across upgrades.
  - 5-step **First-Launch Setup Wizard** with live PostgreSQL connection & schema table probe (`dbProbe`), Firebase readiness verification, and non-secret AI model preferences.
  - Packaging configuration (`electron-builder.yml`) for **Windows 10/11** (`CyberTrace-Setup-1.0.0.exe` NSIS installer) and **Linux** (`CyberTrace-1.0.0.AppImage` and `CyberTrace-1.0.0.deb`), plus GitHub Actions release workflow (`desktop-release.yml`) with `SHA256SUMS.txt`.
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
