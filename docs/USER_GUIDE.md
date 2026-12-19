# CyberTrace v1.0.1 — Investigator User Guide

## 1. First-Launch Setup (Desktop)

On first launch, CyberTrace Desktop opens the **Forensic Workstation Setup Wizard**:
1. **System & Runtime**: Confirms writable profile directory, OS credential keychain (`safeStorage`), and bundled assets.
2. **Backend Service**: Verifies the local Express loopback server (`127.0.0.1`) is running.
3. **PostgreSQL**: Enter host, port, database name, user, password, and TLS options. Click **Test Connection** to verify both PostgreSQL reachability and schema tables (`8/8`), then click **Save & Restart Backend**.
4. **Auth & AI Copilot**: Reviews Firebase authentication status and optional AI model/timeout preferences (`GEMINI_API_KEY` is read strictly from server environment variables).
5. **Ready**: Click **Launch CyberTrace Sign In** to authenticate with Google.

You can reopen the Setup Wizard or inspect backend logs anytime from **Settings -> Desktop Runtime & PostgreSQL** or the application **File / Help** menu.

## 2. Role-Based Access Control (RBAC)

- **Admin**: Full access including organization settings, team invitations, and role assignments.
- **Lead Investigator**: Manage cases, evidence, custody, timeline, exports, and delete cases.
- **Analyst**: Create/update cases, register/verify SHA-256 evidence, log custody & timeline events, export STIX/MISP, run AI Copilot.
- **Read-Only Auditor**: Inspect all organization cases, evidence ledgers, timelines, audit logs, reports, and IOC exports without mutating records.

## 3. Core Forensic Workflows

- **Case Management**: Create, filter, update, and track incidents (`OPEN`, `IN_PROGRESS`, `ESCALATED`, `RESOLVED`, `CLOSED`).
- **Evidence & SHA-256 Verification**: Register digital artifacts with expected SHA-256 digests, compute client-side file hashes, compare observed vs. expected digests, and record immutable custody transfers.
- **Timeline, Findings & IOCs**: Log Recorded Facts vs. Analytical Findings, attach IOCs (`ip`, `domain`, `hash`, `user`, `url`, `email`), correlate cross-case indicators, and export **STIX 2.1** bundles or **MISP** events.
- **Reports**: Preview Markdown reports, export JSON or Markdown dossiers, and print clean executive PDF dossiers (`Print / Save PDF`).

## 4. AI Investigation Copilot

Open the **AI Assistant** drawer from any screen or navigate to `/assistant` for the full workbench:
- **Saved Threads**: Persisted per user and organization so analysts can keep separate investigation conversations.
- **Interactive Chat**: Streams responses grounded strictly in active case telemetry and optional attached logs, displaying the active Gemini model (or fallback model if primary rate-limits).
- **Structured Triage (8 Workflows)**: Choose **Case Triage**, **Evidence Audit**, **Timeline Review**, **IOC Correlation**, **Draft Finding**, **Next Steps**, **Report Draft**, or **Raw Log Triage** to generate structured findings (`confirmedFacts`, `gapsAndAssumptions`, `extractedIocs`, `recommendedNextSteps`) and save them directly to the case timeline.
- **Connection Test**: Run **Test AI Connection** inside **Settings** to verify model availability and latency.
- **Read-Only Advisory Boundary**: The AI Copilot (`Google Gemini`) can analyze cases, evidence, timelines, and logs, but it never modifies database records, evidence hashes, or custody entries directly. Human analysts explicitly approve and save any drafted findings.

## 5. Desktop Software Updates

In CyberTrace Desktop, open **Settings -> Software Updates**:
1. Click **Check for Updates** to query the official GitHub Releases feed (`fatim250/Cyber-Trace`).
2. If a newer version is available (downgrades are blocked automatically), review the release notes and choose your installer format on Linux (`AppImage` or `.deb`).
3. Click **Download Verified Update**. CyberTrace downloads both the installer and `SHA256SUMS.txt`, verifying the file digest before keeping it on disk.
4. Click **Install Verified Update**, then confirm to launch (Windows) or reveal the verified package (Linux) with a final integrity check.
