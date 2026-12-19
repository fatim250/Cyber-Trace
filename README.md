# CyberTrace (v1.0.1)

CyberTrace is a multi-tenant digital forensics and incident response (DFIR) platform available both as a **native Electron Desktop application (Windows 10/11 & Linux)** and a **browser-deployed web application** built with **TypeScript, Express, Drizzle ORM, PostgreSQL**, **Firebase Google Authentication**, **React 19 + Vite**, and a server-side **Gemini Investigation Copilot**.

## What CyberTrace Does

- **Multi-Tenant Case & Investigation Management**: Organization-isolated forensic cases, status lifecycle (`Open`, `In Progress`, `Closed`), and role-based access control (`Admin`, `Lead Investigator`, `Analyst`, `Read-Only Auditor`).
- **Evidence Registration & SHA-256 Chain of Custody**: Cryptographic SHA-256 evidence registration, live integrity verification checks (`match` / `mismatch`), and atomic custody transfer ledger entries.
- **Forensic Timelines, Findings & Threat Intel Exports**: Event timeline correlation, severity/IOC tracking, **STIX 2.1** bundle export, **MISP** event export, and printable forensic case dossiers.
- **Team Governance & Audit Logs**: Member invitations (`email_verified` enforcement), role assignment, account suspension enforcement, and immutable security audit logs.
- **AI Investigation Copilot**: Server-side Gemini Interactions API assistant supporting freeform forensic chat and 8 structured DFIR triage workflows (`case`, `evidence`, `timeline`, `ioc`, `finding`, `next_steps`, `report`, `logs`).
- **Desktop Workspace, Setup Wizard & Verified Updates**: Hardened Electron shell (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, OS `safeStorage` credential encryption, managed loopback Express process, 5-step Setup Wizard, and an in-app GitHub Releases updater with SHA-256 verification and explicit install confirmation).

## UI Modules & Workspace Navigation

- `Overview` (`/dashboard`) — Case telemetry, severity overview, recent evidence and custody checks.
- `Cases` (`/cases`) & `Case Workspace` (`/cases/:id`) — Case creation, evidence registration, SHA-256 verification, chain of custody, timeline events, IOC exports, and printable reports.
- `AI Copilot` (`/assistant`) — Context-aware streaming chat and 8 structured DFIR triage workflows.
- `Team`, `Audit Logs`, and `Settings` (`/team`, `/audit`, `/settings`) — Member RBAC governance, audit trail review, AI diagnostics & probe, and desktop PostgreSQL reconfiguration.

## Desktop Installation (Windows & Linux)

Download the release package for your operating system from **GitHub Releases** (`v1.0.1`):

| Platform | File | Notes |
| --- | --- | --- |
| **Windows 10/11 (x64)** | `CyberTrace-Setup-1.0.1.exe` | NSIS installer (Start Menu & Desktop shortcuts; preserves `%APPDATA%\CyberTrace` on upgrade/uninstall) |
| **Linux (x64 Portable)** | `CyberTrace-1.0.1.AppImage` | Single portable executable (`chmod +x` and run) |
| **Linux (x64 Package)** | `CyberTrace-1.0.1.deb` | Debian/Ubuntu `.deb` package with desktop launcher |
| **Checksums** | `SHA256SUMS.txt` | Verify installer integrity before running |

> **Unsigned Installer Notice**: Release packages are currently **unsigned** (no Authenticode or GPG certificate is configured). On Windows, SmartScreen may show *"Windows protected your PC"* — click **More info -> Run anyway** after verifying the `SHA256SUMS.txt` hash.

Detailed instructions: [docs/INSTALLATION.md](docs/INSTALLATION.md)

## Database Setup (PostgreSQL 16+)

**CyberTrace Desktop does not bundle a PostgreSQL database server.** You must provide a reachable PostgreSQL 16+ instance (local installation, Docker via `docker-compose.yml`, or hosted Cloud SQL).

1. Start PostgreSQL (example using Docker Compose for local development):
   ```bash
   cp .env.example .env
   # Set SQL_DB_NAME, SQL_USER, SQL_PASSWORD in .env
   docker compose up -d postgres
   ```
2. Initialize or upgrade the schema safely (never drops or resets existing records):
   ```bash
   npm run db:migrate
   ```
   *(Runs `drizzle/0000_initial_schema.sql` and `drizzle/0001_integrity_and_append_only.sql` transactionally, tracks applied checksums in `_cybertrace_migrations`, adopts pre-existing baseline schemas safely, and installs append-only `UPDATE` protection triggers on `custody_entries` and `audit_logs`.)*
3. Configure connection parameters (`SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, optional `SQL_SSL`) via `.env` (web/dev) or the Desktop Setup Wizard.

## AI Provider Configuration (`GEMINI_API_KEY`)

- The AI Copilot runs exclusively server-side (`server/assistant.js`) using `@google/genai` (`store: false`).
- Provide `GEMINI_API_KEY` via your host environment or `.env` file (`GEMINI_API_KEY=...`). **Never** hardcode keys or store API secrets in the repository or frontend bundles.
- All forensic case, evidence, custody, export, and audit features continue working if `GEMINI_API_KEY` is omitted.

## First-Launch Desktop Guide

1. Open **CyberTrace** from your Windows Start Menu/Desktop shortcut or Linux launcher/AppImage.
2. **Step 1 (System & Runtime)**: Confirms writable user-data directory, OS keychain availability, and bundled UI assets.
3. **Step 2 (Backend Service)**: Confirms the local loopback Express API on `127.0.0.1` (ephemeral port `0`, protected by a per-launch desktop token).
4. **Step 3 (PostgreSQL)**: Enter `SQL_HOST`, `SQL_PORT`, database name, user, password, and SSL setting, then click **Test Connection** and **Save & Restart**.
5. **Step 4 (Auth & AI Copilot)**: Reviews Firebase authentication config and whether `GEMINI_API_KEY` is detected in the environment.
6. **Step 5 (Ready)**: Opens the workspace and signs in via Firebase Google Authentication.

## Developer Setup

Requires **Node.js 22+** and **Bun 1.x** (matching `bun.lock`):

```bash
cp .env.example .env
bun install --frozen-lockfile
npm run db:migrate
npm run build
npm start
```

Development servers (Vite on `5173` proxying `/api` and `/health` to Express on `3000`):

```bash
npm run dev
npm --workspace=frontend run dev
```

## Testing & Verification Commands

- Type checks: `npm run typecheck && npm run typecheck:desktop`
- Syntax lint: `npm run lint`
- Backend, security, AI & desktop runtime tests: `npm test`
- Frontend UI tests (Vitest): `npm run test:ui`

## Release Build & GitHub Actions

- **Local Unpacked Linux Verification**: `npm run dist:dir`
- **Local Linux Installers (`AppImage` & `.deb`)**: `npm run dist:linux`
- **Local Windows Installer (`CyberTrace-Setup-1.0.1.exe`, run on Windows)**: `npm run dist:win`
- **Automated CI Releases**: `.github/workflows/release.yml` runs on `v*` tag pushes and manual `workflow_dispatch`, verifying all checks before building Linux packages (`ubuntu-latest`), Windows NSIS `.exe` (`windows-latest`), generating `SHA256SUMS.txt`, and publishing the GitHub Release.

## Troubleshooting

- **Database readiness `503` / Wizard shows offline**: Verify PostgreSQL is running, `SQL_HOST` / `SQL_PORT` / credentials are accurate, firewall allows connections, and migrations have been applied (`npm run db:migrate`).
- **Linux AppImage fails with sandbox/user-namespace error**: Run `./CyberTrace-1.0.1.AppImage --no-sandbox` or enable unprivileged user namespaces on your Linux distribution.
- **Desktop runtime logs**:
  - Windows: `%APPDATA%\CyberTrace\logs\backend.log`
  - Linux: `~/.config/CyberTrace/logs/backend.log`
- **Re-run Setup Wizard**: Open **Settings** inside CyberTrace Desktop and select **Re-open Setup Wizard**, or use the Electron **Help / View** diagnostics options.
