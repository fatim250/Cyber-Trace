# CyberTrace Desktop v1.0.0 — Installation Guide

## Supported Platforms

- **Windows 10 / 11 (x64)**: `CyberTrace-Setup-1.0.0.exe` (NSIS installer; allows custom install directory; preserves `%APPDATA%\CyberTrace` user configuration and database settings on upgrades and uninstall).
- **Linux (x64)**:
  - `CyberTrace-1.0.0.AppImage` (portable executable bundle)
  - `CyberTrace-1.0.0.deb` (Debian / Ubuntu package)
- **Web / Server Deployment**: Browser-based deployment remains fully supported via `npm start` on port `3000`.
- **macOS**: Not supported or validated in CyberTrace v1.0.0.

## Prerequisites

1. **PostgreSQL 16+** (local PostgreSQL instance or hosted Cloud SQL PostgreSQL).
   - Ensure the database schema has been initialized using `drizzle/0000_initial_schema.sql` (or `npx drizzle-kit push --config=src/db/drizzle.config.ts`).
2. **Firebase Authentication**:
   - `firebase-applet-config.json` is bundled with the release for Google Sign-In.
3. **AI Investigation Copilot (Optional)**:
   - Set `GEMINI_API_KEY` in the runtime environment if you want Gemini AI chat and structured triage enabled. The full forensic workspace works normally if `GEMINI_API_KEY` is omitted.

## Installing on Windows 10 / 11

1. Verify the SHA-256 checksum against `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash .\CyberTrace-Setup-1.0.0.exe -Algorithm SHA256
   ```
2. Run `CyberTrace-Setup-1.0.0.exe` and choose your installation directory.
3. Launch **CyberTrace** from the Start Menu or Desktop shortcut.
4. Complete the **First-Launch Setup Wizard** (System check -> Backend check -> PostgreSQL config & Test Connection -> Auth & AI Readiness -> Sign In).

## Installing on Linux

### Option A: AppImage

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
chmod +x CyberTrace-1.0.0.AppImage
./CyberTrace-1.0.0.AppImage
```

*(If your distribution restricts unprivileged user namespaces, run with `--no-sandbox` or enable user namespaces according to your OS policy.)*

### Option B: Debian / Ubuntu (`.deb`)

```bash
sudo apt install ./CyberTrace-1.0.0.deb
cybertrace
```

## Configuration & Log Locations

- **Windows**: `%APPDATA%\CyberTrace\` (`desktop-config.json`, encrypted `desktop-secrets.enc`, `logs\backend.log`)
- **Linux**: `~/.config/CyberTrace/` (`desktop-config.json`, encrypted `desktop-secrets.enc`, `logs/backend.log`)

Upgrading CyberTrace preserves your saved PostgreSQL host, encrypted credentials, and onboarding completion state.
