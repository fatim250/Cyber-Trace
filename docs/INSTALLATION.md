# CyberTrace Desktop v1.0.1 — Installation Guide

## Supported Platforms

- **Windows 10 / 11 (x64)**: `CyberTrace-Setup-1.0.1.exe` (NSIS installer; allows custom install directory; creates Desktop and Start Menu shortcuts; preserves `%APPDATA%\CyberTrace` configuration and encrypted database credentials on upgrade and uninstall).
- **Linux (x64)**:
  - `CyberTrace-1.0.1.AppImage` (portable AppImage bundle)
  - `CyberTrace-1.0.1.deb` (Debian / Ubuntu package with `cybertrace.desktop` application launcher)
- **Web / Server Deployment**: Browser-based deployment remains supported via `npm start` on port `3000`.
- **macOS**: Not supported or packaged in CyberTrace v1.0.1.

## Prerequisites

1. **PostgreSQL 16+ (Required — Not Bundled)**:
   - CyberTrace Desktop does **not** include an embedded PostgreSQL server. Connect it to a local PostgreSQL service, Docker PostgreSQL (`docker compose up -d postgres`), or hosted Cloud SQL PostgreSQL.
   - Initialize or safely upgrade the database schema using `npm run db:migrate` (applies `drizzle/0000_initial_schema.sql` and `drizzle/0001_integrity_and_append_only.sql` inside transactions with checksum tracking — never drops or resets data).
2. **Firebase Authentication**:
   - `firebase-applet-config.json` is bundled with the release for Google Sign-In.
3. **AI Investigation Copilot (Optional)**:
   - Set `GEMINI_API_KEY` in the runtime environment if you want Gemini AI chat and structured triage enabled. All non-AI forensic features work normally if `GEMINI_API_KEY` is omitted.

## Unsigned Installer Notice

Release installers are currently **unsigned** (no Authenticode or GPG signing certificate is configured). Always verify `SHA256SUMS.txt` before running installers:

- **Windows SmartScreen**: Windows may display *"Windows protected your PC"*. Click **More info -> Run anyway** after verifying the file hash.

## Installing on Windows 10 / 11

1. Verify the SHA-256 checksum against `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash .\CyberTrace-Setup-1.0.1.exe -Algorithm SHA256
   ```
2. Run `CyberTrace-Setup-1.0.1.exe` and choose your installation directory.
3. Launch **CyberTrace** from the Start Menu or Desktop shortcut.
4. Complete the **First-Launch Setup Wizard** (System check -> Backend check -> PostgreSQL config & Test Connection -> Auth & AI Readiness -> Sign In).

## Installing on Linux

### Option A: AppImage

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
chmod +x CyberTrace-1.0.1.AppImage
./CyberTrace-1.0.1.AppImage
```

*(If your distribution restricts unprivileged user namespaces, run `./CyberTrace-1.0.1.AppImage --no-sandbox` or enable user namespaces per your OS policy.)*

### Option B: Debian / Ubuntu (`.deb`)

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
sudo apt install ./CyberTrace-1.0.1.deb
cybertrace
```

## Updating & Backups

- **In-App Update Check**: Open **Settings -> Software Updates** in CyberTrace Desktop and click **Check for Updates**. Downloads are verified in constant time against `SHA256SUMS.txt` before installation, downgrades are blocked, and installation always requires explicit confirmation.
- **PostgreSQL Backup & Restore**: Before major upgrades, take a logical backup:
  ```bash
  pg_dump -Fc -h "$SQL_HOST" -p "${SQL_PORT:-5432}" -U "$SQL_USER" -d "$SQL_DB_NAME" -f cybertrace-backup.dump
  # Restore into an empty target database if needed:
  pg_restore -h "$SQL_HOST" -p "${SQL_PORT:-5432}" -U "$SQL_USER" -d "$SQL_DB_NAME" --clean --if-exists cybertrace-backup.dump
  ```

## Configuration & Log Locations

- **Windows**: `%APPDATA%\CyberTrace\` (`desktop-config.json`, encrypted `desktop-secrets.enc`, `logs\backend.log`, `updates\`)
- **Linux**: `~/.config/CyberTrace/` (`desktop-config.json`, encrypted `desktop-secrets.enc`, `logs/backend.log`, `updates/`)

Upgrading or uninstalling CyberTrace preserves your saved PostgreSQL host, OS-encrypted credentials, and onboarding state unless you manually remove those user data directories.
