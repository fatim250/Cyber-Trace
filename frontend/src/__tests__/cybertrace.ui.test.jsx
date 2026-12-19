import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import AiAssistantView from "../components/AiAssistantView.jsx";
import { AssistantProvider } from "../components/AssistantContext.jsx";
import DesktopOnboardingWizard from "../components/DesktopOnboardingWizard.jsx";
import LoginPage from "../components/LoginPage.jsx";
import { ReportsPage, SettingsPage } from "../components/TeamAndGovernance.jsx";

vi.mock("../lib/firebase.js", () => ({
  auth: { currentUser: null },
  googleAuthProvider: {},
}));

const mockAuthState = {
  firebaseUser: { uid: "uid-analyst-1", email: "aria@cybertrace.test" },
  profile: {
    uid: "uid-analyst-1",
    email: "aria@cybertrace.test",
    displayName: "Aria Analyst",
    organizationId: 1,
    organizationName: "Alpha Forensics",
    rbacRole: "Admin",
  },
  permissions: ["read", "write_investigations", "delete_cases", "manage_team"],
  availableRoles: ["Admin", "Lead Investigator", "Analyst", "Read-Only Auditor"],
  loading: false,
  signingIn: false,
  authError: "",
  signInWithGoogle: vi.fn(),
  signOut: vi.fn(),
  refreshProfile: vi.fn(),
  hasPermission: (perm) =>
    ["read", "write_investigations", "delete_cases", "manage_team"].includes(perm),
};

vi.mock("../components/AuthContext.jsx", () => ({
  useAuth: () => mockAuthState,
  AuthProvider: ({ children }) => <>{children}</>,
  ProtectedRoute: ({ children }) => <>{children}</>,
}));

vi.mock("../services/authToken.js", () => ({
  buildAuthHeaders: async (extra = {}) => ({
    Authorization: "Bearer test-id-token",
    ...extra,
  }),
}));

describe("CyberTrace Frontend UI Suite", () => {
  it("renders LoginPage with Google Sign-In action and tenant overview", () => {
    mockAuthState.firebaseUser = null;
    mockAuthState.profile = null;
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Digital forensics & incident response workspace/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue with Google/i })).toBeInTheDocument();

    mockAuthState.firebaseUser = { uid: "uid-analyst-1", email: "aria@cybertrace.test" };
    mockAuthState.profile = {
      uid: "uid-analyst-1",
      email: "aria@cybertrace.test",
      displayName: "Aria Analyst",
      organizationId: 1,
      organizationName: "Alpha Forensics",
      rbacRole: "Admin",
    };
  });

  it("supports interactive chat SSE metadata, fallback display, and all 8 Structured Triage workflows", async () => {
    const sseBody = [
      `data: ${JSON.stringify({ meta: { model: "gemini-3.5-flash-lite", primaryModel: "gemini-4-hydrogen", fallbackUsed: true, fallbackReason: "HTTP 429" } })}\n\n`,
      `data: ${JSON.stringify({ text: "Fact: SHA-256 verified." })}\n\n`,
      `data: ${JSON.stringify({ done: true, meta: { model: "gemini-3.5-flash-lite", primaryModel: "gemini-4-hydrogen", fallbackUsed: true, fallbackReason: "HTTP 429", latencyMs: 180 } })}\n\n`,
    ].join("");

    globalThis.fetch = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes("/api/v1/cases")) {
        return new Response(
          JSON.stringify({
            items: [{ caseNumber: "CT-2026-001", title: "SSO Token Anomaly", status: "OPEN", severity: "HIGH" }],
            total: 1,
            page: 1,
            size: 50,
          }),
          { status: 200 },
        );
      }
      if (target.includes("/api/v1/assistant/status")) {
        return new Response(
          JSON.stringify({
            configured: true,
            model: "gemini-4-hydrogen",
            primaryModel: "gemini-4-hydrogen",
            fallbackModel: "gemini-3.5-flash-lite",
          }),
          { status: 200 },
        );
      }
      if (target.includes("/api/v1/assistant/chat")) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(sseBody));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      if (target.includes("/api/v1/assistant/analyze")) {
        return new Response(
          JSON.stringify({
            analysis: {
              summary: "Evidence integrity review complete.",
              confirmedFacts: ["EV-001 SHA-256 digest matched."],
              gapsAndAssumptions: ["EV-002 custody handoff pending."],
              severityAssessment: "HIGH",
              suspectedTechniques: ["T1078 Valid Accounts"],
              extractedIocs: [{ type: "ip", value: "198.51.100.42", context: "VPN login source" }],
              recommendedNextSteps: ["Verify EV-002 hash digest."],
            },
            meta: {
              mode: "evidence",
              model: "gemini-4-hydrogen",
              primaryModel: "gemini-4-hydrogen",
              fallbackUsed: false,
              latencyMs: 220,
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(
      <MemoryRouter>
        <AssistantProvider>
          <AiAssistantView variant="page" active />
        </AssistantProvider>
      </MemoryRouter>,
    );

    const textarea = screen.getByLabelText(/Message AI Investigation Assistant/i);
    fireEvent.change(textarea, { target: { value: "Verify CT-2026-001 integrity" } });
    fireEvent.click(screen.getByRole("button", { name: /Send prompt/i }));

    await waitFor(() => {
      expect(screen.getByText(/Fact: SHA-256 verified\./i)).toBeInTheDocument();
      expect(screen.getByText(/Fallback: gemini-3\.5-flash-lite/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Structured Triage/i }));

    for (const label of [
      "Case Triage",
      "Evidence Audit",
      "Timeline Review",
      "IOC Correlation",
      "Draft Finding",
      "Next Steps",
      "Report Draft",
      "Raw Log Triage",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: "Evidence Audit" }));
    fireEvent.click(screen.getByRole("button", { name: /Run structured analysis/i }));

    await waitFor(() => {
      expect(screen.getByText(/Evidence integrity review complete\./i)).toBeInTheDocument();
      expect(screen.getByText(/EV-001 SHA-256 digest matched\./i)).toBeInTheDocument();
      expect(screen.getByText(/EV-002 custody handoff pending\./i)).toBeInTheDocument();
      expect(screen.getByText("198.51.100.42")).toBeInTheDocument();
    });
  });

  it("walks through DesktopOnboardingWizard without any API key input fields", async () => {
    const testDbConnection = vi.fn(async () => ({
      ok: true,
      latencyMs: 14,
      database: "cybertrace",
      serverVersion: "PostgreSQL 16.4",
      schemaReady: true,
      tablesFound: ["organizations", "users", "organization_members", "cases", "evidence_items", "custody_entries", "timeline_events", "audit_logs"],
      missingTables: [],
      message: "Connected to PostgreSQL (cybertrace) with all 8 CyberTrace tables verified.",
    }));
    const saveDbConfig = vi.fn(async () => ({ ok: true, databaseReady: true }));
    const completeOnboarding = vi.fn(async () => ({ ok: true }));

    window.cybertraceDesktop = {
      isDesktop: true,
      platform: "linux",
      arch: "x64",
      getOnboardingState: vi.fn(async () => ({
        needsOnboarding: true,
        onboardingCompleted: false,
        hasStoredDbPassword: false,
        database: { host: "127.0.0.1", port: 5432, database: "cybertrace", user: "postgres", ssl: false, sslRejectUnauthorized: true },
        aiPreferences: { primaryModel: "gemini-4-hydrogen", fallbackModel: "gemini-3.5-flash-lite", timeoutMs: 45000 },
        systemChecks: {
          platform: "linux",
          arch: "x64",
          nodeVersion: "22.24.0",
          electronVersion: "45.7.0",
          userDataWritable: true,
          safeStorageAvailable: true,
          frontendBundleReady: true,
        },
        firebaseStatus: { configured: true, projectId: "cybertrace-prod", authDomain: "cybertrace-prod.firebaseapp.com" },
        aiReadiness: { envConfigured: false, primaryModel: "gemini-4-hydrogen", fallbackModel: "gemini-3.5-flash-lite", timeoutMs: 45000 },
        backendStatus: { phase: "ready", backendPort: 45123, databaseReady: false },
      })),
      testDbConnection,
      saveDbConfig,
      completeOnboarding,
    };

    const onComplete = vi.fn();
    render(<DesktopOnboardingWizard onComplete={onComplete} />);

    await waitFor(() => {
      expect(screen.getByText(/Welcome to CyberTrace Desktop/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /PostgreSQL/i }));
    fireEvent.click(screen.getByRole("button", { name: /Test Connection/i }));

    await waitFor(() => {
      expect(testDbConnection).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Connection Verified/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Save & Restart Backend/i }));
    await waitFor(() => {
      expect(saveDbConfig).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /Auth & AI Copilot/i }));
    expect(screen.queryByPlaceholderText(/GEMINI_API_KEY/i)).not.toBeInTheDocument();
    expect(screen.getByText(/GEMINI_API_KEY not detected/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /5\s*Ready/i }));
    fireEvent.click(screen.getByRole("button", { name: /Launch CyberTrace Sign In/i }));
    await waitFor(() => {
      expect(completeOnboarding).toHaveBeenCalledTimes(1);
      expect(onComplete).toHaveBeenCalledTimes(1);
    });

    delete window.cybertraceDesktop;
  });

  it("renders SettingsPage AI test probe and Printable ReportsPage dossier cleanly", async () => {
    globalThis.fetch = vi.fn(async (url, init) => {
      const target = String(url);
      if (target.includes("/api/v1/cases")) {
        return new Response(
          JSON.stringify({
            items: [{ caseNumber: "CT-2026-009", title: "Cloud Key Exposure", status: "OPEN", severity: "CRITICAL" }],
            total: 1,
            page: 1,
            size: 50,
          }),
          { status: 200 },
        );
      }
      if (target.includes("/api/v1/assistant/status")) {
        return new Response(
          JSON.stringify({
            configured: true,
            primaryModel: "gemini-4-hydrogen",
            fallbackModel: "gemini-3.5-flash-lite",
            diagnostics: { requestCount: 3, fallbackCount: 1, lastLatencyMs: 210 },
          }),
          { status: 200 },
        );
      }
      if (target.includes("/api/v1/assistant/test") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ ok: true, model: "gemini-4-hydrogen", message: "Connected to gemini-4-hydrogen (115 ms)." }),
          { status: 200 },
        );
      }
      if (target.includes("/api/v1/reports/CT-2026-009")) {
        return new Response(
          JSON.stringify({
            generatedAt: "2026-12-17T10:00:00.000Z",
            case: {
              caseNumber: "CT-2026-009",
              title: "Cloud Key Exposure",
              status: "OPEN",
              severity: "CRITICAL",
              assignedTo: "Aria Analyst",
              description: "Verify rotated IAM credentials.",
              createdAt: "2026-12-17T08:00:00.000Z",
              updatedAt: "2026-12-17T09:00:00.000Z",
            },
            evidence: [],
            events: [],
            auditHistory: [],
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const settingsView = render(
      <MemoryRouter>
        <AssistantProvider>
          <SettingsPage />
        </AssistantProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Test AI Connection/i)).toBeInTheDocument();
    });
    expect(screen.queryByPlaceholderText(/GEMINI_API_KEY/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Test AI Connection/i }));
    await waitFor(() => {
      expect(screen.getByText(/Connected to gemini-4-hydrogen/i)).toBeInTheDocument();
    });

    settingsView.unmount();

    render(
      <MemoryRouter>
        <AssistantProvider>
          <ReportsPage />
        </AssistantProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/CT-2026-009 — Cloud Key Exposure/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Print \/ Save PDF/i })).toBeEnabled();
      expect(screen.getByRole("button", { name: /Export Markdown/i })).toBeEnabled();
    });
  });

  it("renders Software Updates in desktop SettingsPage with SHA-256 check and two-step install confirmation", async () => {
    const checkForUpdates = vi.fn(async () => ({
      ok: true,
      currentVersion: "1.0.1",
      latestVersion: "1.0.2",
      updateAvailable: true,
      downgradeBlocked: false,
      releaseName: "CyberTrace Desktop v1.0.2",
      releaseNotes: "Security hardening and updater refinements.",
      releaseUrl: "https://github.com/fatim250/Cyber-Trace/releases/tag/v1.0.2",
      platform: "linux",
      arch: "x64",
      selectedAsset: {
        name: "CyberTrace-1.0.2.AppImage",
        size: 180000000,
        downloadUrl: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-1.0.2.AppImage",
        format: "AppImage",
      },
      availableAssets: [
        {
          name: "CyberTrace-1.0.2.AppImage",
          size: 180000000,
          downloadUrl: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-1.0.2.AppImage",
          format: "AppImage",
        },
        {
          name: "CyberTrace-1.0.2.deb",
          size: 170000000,
          downloadUrl: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-1.0.2.deb",
          format: "deb",
        },
      ],
      checksumsAvailable: true,
      checkedAt: "2026-12-19T12:00:00.000Z",
      message: "CyberTrace 1.0.2 is available for download with SHA-256 verification.",
    }));

    const downloadUpdate = vi.fn(async () => ({
      ok: true,
      verified: true,
      version: "1.0.2",
      fileName: "CyberTrace-1.0.2.AppImage",
      filePath: "/home/user/.config/CyberTrace/updates/CyberTrace-1.0.2.AppImage",
      sha256: "a".repeat(64),
      format: "AppImage",
      message: "Downloaded and verified CyberTrace-1.0.2.AppImage (SHA-256 matched).",
    }));

    const installUpdate = vi.fn(async () => ({
      ok: true,
      launched: false,
      filePath: "/home/user/.config/CyberTrace/updates/CyberTrace-1.0.2.AppImage",
      format: "AppImage",
      message: "Verified AppImage revealed and marked executable.",
    }));

    window.cybertraceDesktop = {
      isDesktop: true,
      platform: "linux",
      arch: "x64",
      getRuntimeInfo: vi.fn(async () => ({
        appName: "CyberTrace",
        appVersion: "1.0.1",
        platform: "linux",
        arch: "x64",
        backendStatus: { phase: "ready", backendPort: 45123, databaseReady: true },
      })),
      getOnboardingState: vi.fn(async () => ({
        database: { host: "127.0.0.1", port: 5432, database: "cybertrace", ssl: false },
        systemChecks: { safeStorageAvailable: true },
        backendStatus: { phase: "ready", backendPort: 45123, databaseReady: true },
      })),
      checkForUpdates,
      downloadUpdate,
      cancelUpdateDownload: vi.fn(async () => ({ ok: true })),
      installUpdate,
      onUpdateProgress: vi.fn(() => () => {}),
    };

    render(
      <MemoryRouter>
        <AssistantProvider>
          <SettingsPage />
        </AssistantProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Check for Updates/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Check for Updates/i }));
    await waitFor(() => {
      expect(checkForUpdates).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Security hardening and updater refinements/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Download Verified Update/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Download Verified Update/i }));
    await waitFor(() => {
      expect(downloadUpdate).toHaveBeenCalledTimes(1);
      expect(screen.getByText("a".repeat(64))).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Install Verified Update/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Install Verified Update/i }));
    expect(installUpdate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Confirm & Install v1\.0\.2/i }));
    await waitFor(() => {
      expect(installUpdate).toHaveBeenCalledWith(true);
      expect(screen.getByText(/Verified AppImage revealed/i)).toBeInTheDocument();
    });

    delete window.cybertraceDesktop;
  });
});
