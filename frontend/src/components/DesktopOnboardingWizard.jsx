import { useCallback, useEffect, useState } from "react";

import Icon from "./Icon.jsx";

const WIZARD_STEPS = [
  { id: "system", label: "System & Runtime" },
  { id: "backend", label: "Backend Service" },
  { id: "database", label: "PostgreSQL" },
  { id: "auth_ai", label: "Auth & AI Copilot" },
  { id: "finish", label: "Ready" },
];

export default function DesktopOnboardingWizard({ initialState = null, onComplete, onCancel = null }) {
  const desktop = typeof window !== "undefined" ? window.cybertraceDesktop : null;

  const [stepIndex, setStepIndex] = useState(0);
  const [state, setState] = useState(initialState);
  const [loading, setLoading] = useState(!initialState);
  const [busyAction, setBusyAction] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [dbForm, setDbForm] = useState({
    host: initialState?.database?.host || "127.0.0.1",
    port: String(initialState?.database?.port || 5432),
    database: initialState?.database?.database || "cybertrace",
    user: initialState?.database?.user || "postgres",
    password: "",
    ssl: Boolean(initialState?.database?.ssl),
    sslRejectUnauthorized: initialState?.database?.sslRejectUnauthorized !== false,
  });

  const [aiPrefs, setAiPrefs] = useState({
    primaryModel: initialState?.aiPreferences?.primaryModel || "gemini-4-hydrogen",
    fallbackModel: initialState?.aiPreferences?.fallbackModel || "gemini-3.5-flash-lite",
    timeoutMs: String(initialState?.aiPreferences?.timeoutMs || 45000),
  });

  const [dbProbe, setDbProbe] = useState(null);

  const refreshOnboardingState = useCallback(async () => {
    if (!desktop?.getOnboardingState) return;
    setLoading(true);
    try {
      const next = await desktop.getOnboardingState();
      setState(next);
      setDbForm((prev) => ({
        ...prev,
        host: next.database.host,
        port: String(next.database.port),
        database: next.database.database,
        user: next.database.user,
        ssl: next.database.ssl,
        sslRejectUnauthorized: next.database.sslRejectUnauthorized,
      }));
      setAiPrefs({
        primaryModel: next.aiPreferences.primaryModel,
        fallbackModel: next.aiPreferences.fallbackModel,
        timeoutMs: String(next.aiPreferences.timeoutMs),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read desktop runtime state.");
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!initialState) {
      refreshOnboardingState();
    }
  }, [initialState, refreshOnboardingState]);

  const buildDbPayload = () => ({
    host: dbForm.host.trim(),
    port: Number(dbForm.port) || 5432,
    database: dbForm.database.trim(),
    user: dbForm.user.trim(),
    password: dbForm.password || undefined,
    ssl: Boolean(dbForm.ssl),
    sslRejectUnauthorized: Boolean(dbForm.sslRejectUnauthorized),
  });

  const handleTestDatabase = async () => {
    if (!desktop?.testDbConnection) return;
    setBusyAction("test-db");
    setError("");
    setNotice("");
    try {
      const result = await desktop.testDbConnection(buildDbPayload());
      setDbProbe(result);
      if (!result.ok) {
        setError(result.message);
      } else {
        setNotice(result.message);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Database connection test failed.");
    } finally {
      setBusyAction("");
    }
  };

  const handleSaveDatabase = async () => {
    if (!desktop?.saveDbConfig) return;
    setBusyAction("save-db");
    setError("");
    setNotice("");
    try {
      const res = await desktop.saveDbConfig(buildDbPayload(), { restart: true });
      if (!res.ok) {
        setError(res.error || "Could not save database configuration.");
      } else {
        setNotice(
          res.databaseReady
            ? "Database configuration saved and local service verified."
            : "Database configuration saved. Verify schema migrations if tables are missing.",
        );
        await refreshOnboardingState();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save database configuration.");
    } finally {
      setBusyAction("");
    }
  };

  const handleRestartBackend = async () => {
    if (!desktop?.restartBackend) return;
    setBusyAction("restart-backend");
    setError("");
    setNotice("");
    try {
      const res = await desktop.restartBackend();
      if (!res.ok) {
        setError(res.error || "Backend restart failed.");
      } else {
        setNotice(`Local forensic service running on 127.0.0.1:${res.port}.`);
        await refreshOnboardingState();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not restart backend.");
    } finally {
      setBusyAction("");
    }
  };

  const handleSaveAiPrefs = async () => {
    if (!desktop?.saveAiPreferences) return;
    setBusyAction("save-ai");
    setError("");
    setNotice("");
    try {
      const res = await desktop.saveAiPreferences(
        {
          primaryModel: aiPrefs.primaryModel,
          fallbackModel: aiPrefs.fallbackModel,
          timeoutMs: Number(aiPrefs.timeoutMs) || 45000,
        },
        { restart: true },
      );
      if (!res.ok) {
        setError(res.error || "Could not save AI preferences.");
      } else {
        setNotice("AI Copilot model and timeout preferences saved.");
        await refreshOnboardingState();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save AI preferences.");
    } finally {
      setBusyAction("");
    }
  };

  const handleFinish = async () => {
    if (!desktop?.completeOnboarding) {
      onComplete?.();
      return;
    }
    setBusyAction("finish");
    setError("");
    try {
      await desktop.completeOnboarding();
      onComplete?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not finalize setup.");
    } finally {
      setBusyAction("");
    }
  };

  const activeStep = WIZARD_STEPS[stepIndex];
  const backendReady = state?.backendStatus?.phase === "ready";
  const dbReady = Boolean(state?.backendStatus?.databaseReady || (dbProbe?.ok && dbProbe?.schemaReady));

  return (
    <div className="auth-screen wizard-screen">
      <section className="panel wizard-shell" aria-label="CyberTrace Desktop Setup Wizard">
        <header className="wizard-header">
          <div className="wizard-title-group">
            <span className="brand-mark">
              <Icon name="shield" size={20} />
            </span>
            <div>
              <span className="eyebrow">CYBERTRACE DESKTOP · INITIAL SETUP</span>
              <h1>Forensic Workstation Configuration</h1>
            </div>
          </div>
          {onCancel && (
            <button type="button" className="secondary-button" onClick={onCancel}>
              Close setup
            </button>
          )}
        </header>

        <nav className="wizard-stepper" aria-label="Setup steps">
          {WIZARD_STEPS.map((step, idx) => (
            <button
              key={step.id}
              type="button"
              className={`wizard-step-tab${idx === stepIndex ? " is-active" : ""}${idx < stepIndex ? " is-complete" : ""}`}
              onClick={() => {
                setError("");
                setNotice("");
                setStepIndex(idx);
              }}
            >
              <span className="wizard-step-num tabular-nums">{idx + 1}</span>
              <span>{step.label}</span>
            </button>
          ))}
        </nav>

        {notice && (
          <div className="case-success-notice" role="status">
            {notice}
          </div>
        )}
        {error && (
          <div className="dashboard-error" role="alert">
            <Icon name="findings" size={16} />
            <div>
              <strong>Configuration check notice</strong>
              <p>{error}</p>
            </div>
          </div>
        )}

        {loading ? (
          <div className="case-loading">Inspecting desktop runtime environment…</div>
        ) : (
          <div className="wizard-body">
            {activeStep.id === "system" && (
              <div className="wizard-panel">
                <h2>Welcome to CyberTrace Desktop</h2>
                <p>
                  Verify workstation integrity, encrypted credential storage, and bundled UI assets before linking your PostgreSQL database.
                </p>
                <dl className="wizard-check-grid">
                  <div>
                    <dt>Operating System</dt>
                    <dd className="mono-cell">
                      {state?.systemChecks?.platform} ({state?.systemChecks?.arch})
                    </dd>
                  </div>
                  <div>
                    <dt>Desktop Runtime</dt>
                    <dd className="mono-cell">
                      Electron {state?.systemChecks?.electronVersion} · Node {state?.systemChecks?.nodeVersion}
                    </dd>
                  </div>
                  <div>
                    <dt>Local Storage Permissions</dt>
                    <dd className={state?.systemChecks?.userDataWritable ? "text-ok" : "text-err"}>
                      {state?.systemChecks?.userDataWritable ? "Writable userData folder" : "Permission issue"}
                    </dd>
                  </div>
                  <div>
                    <dt>OS Credential Encryption</dt>
                    <dd>
                      {state?.systemChecks?.safeStorageAvailable
                        ? "OS keychain safeStorage active"
                        : "Keychain unavailable (restricted mode fallback)"}
                    </dd>
                  </div>
                  <div>
                    <dt>UI Bundle Status</dt>
                    <dd className={state?.systemChecks?.frontendBundleReady ? "text-ok" : "text-err"}>
                      {state?.systemChecks?.frontendBundleReady ? "Verified built bundle" : "Dev / unbuilt"}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {activeStep.id === "backend" && (
              <div className="wizard-panel">
                <h2>Managed Local Backend Service</h2>
                <p>
                  CyberTrace Desktop runs the Express API strictly on loopback <code className="ai-inline-code">127.0.0.1</code> with a per-launch desktop token and automatic log rotation.
                </p>
                <dl className="wizard-check-grid">
                  <div>
                    <dt>Service Phase</dt>
                    <dd className={backendReady ? "text-ok" : "text-warn"}>
                      {state?.backendStatus?.phase || "starting"}
                    </dd>
                  </div>
                  <div>
                    <dt>Loopback Port</dt>
                    <dd className="mono-cell tabular-nums">
                      {state?.backendStatus?.backendPort ? `127.0.0.1:${state.backendStatus.backendPort}` : "Pending"}
                    </dd>
                  </div>
                  <div>
                    <dt>Database Readiness</dt>
                    <dd className={state?.backendStatus?.databaseReady ? "text-ok" : "text-warn"}>
                      {state?.backendStatus?.databaseReady ? "Connected & Ready" : "Awaiting PostgreSQL verification"}
                    </dd>
                  </div>
                </dl>
                <div className="wizard-inline-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busyAction === "restart-backend"}
                    onClick={handleRestartBackend}
                  >
                    <Icon name="refresh" size={14} />
                    {busyAction === "restart-backend" ? "Restarting…" : "Restart local backend"}
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => desktop?.openLogsFolder?.()}
                  >
                    Open logs folder
                  </button>
                </div>
              </div>
            )}

            {activeStep.id === "database" && (
              <div className="wizard-panel">
                <h2>PostgreSQL Connection</h2>
                <p>
                  Configure your CyberTrace PostgreSQL instance (local PostgreSQL or hosted Cloud SQL). Credentials are stored securely in your user profile and preserved across application upgrades.
                </p>

                <div className="case-form wizard-form">
                  <div className="case-form-row">
                    <label>
                      <span>PostgreSQL Host</span>
                      <input
                        value={dbForm.host}
                        onChange={(e) => setDbForm((p) => ({ ...p, host: e.target.value }))}
                        placeholder="127.0.0.1 or Cloud SQL IP"
                      />
                    </label>
                    <label>
                      <span>Port</span>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={dbForm.port}
                        onChange={(e) => setDbForm((p) => ({ ...p, port: e.target.value }))}
                      />
                    </label>
                  </div>

                  <div className="case-form-row">
                    <label>
                      <span>Database Name</span>
                      <input
                        value={dbForm.database}
                        onChange={(e) => setDbForm((p) => ({ ...p, database: e.target.value }))}
                        placeholder="cybertrace"
                      />
                    </label>
                    <label>
                      <span>Database User</span>
                      <input
                        value={dbForm.user}
                        onChange={(e) => setDbForm((p) => ({ ...p, user: e.target.value }))}
                        placeholder="postgres"
                      />
                    </label>
                  </div>

                  <label>
                    <span>
                      Database Password{" "}
                      {state?.hasStoredDbPassword ? "(stored securely — leave blank to keep current)" : ""}
                    </span>
                    <input
                      type="password"
                      value={dbForm.password}
                      onChange={(e) => setDbForm((p) => ({ ...p, password: e.target.value }))}
                      placeholder={state?.hasStoredDbPassword ? "••••••••••••" : "Enter PostgreSQL password"}
                      autoComplete="off"
                    />
                  </label>

                  <div className="wizard-checkbox-row">
                    <label className="wizard-checkbox">
                      <input
                        type="checkbox"
                        checked={dbForm.ssl}
                        onChange={(e) => setDbForm((p) => ({ ...p, ssl: e.target.checked }))}
                      />
                      <span>Enable TLS / SSL connection</span>
                    </label>
                    <label className="wizard-checkbox">
                      <input
                        type="checkbox"
                        checked={dbForm.sslRejectUnauthorized}
                        disabled={!dbForm.ssl}
                        onChange={(e) => setDbForm((p) => ({ ...p, sslRejectUnauthorized: e.target.checked }))}
                      />
                      <span>Verify server TLS certificate strictly</span>
                    </label>
                  </div>

                  {dbProbe && (
                    <div className="wizard-probe-box">
                      <strong>
                        {dbProbe.ok ? "Connection Verified" : "Connection Failed"} · {dbProbe.latencyMs} ms
                      </strong>
                      <p>
                        {dbProbe.serverVersion ? `${dbProbe.serverVersion} · ` : ""}
                        Schema tables: {dbProbe.tablesFound?.length || 0}/8 verified
                      </p>
                      {dbProbe.missingTables?.length > 0 && (
                        <small>
                          Missing tables: {dbProbe.missingTables.join(", ")}. Apply{" "}
                          <code className="ai-inline-code">drizzle/0000_initial_schema.sql</code> to initialize schema.
                        </small>
                      )}
                    </div>
                  )}

                  <div className="wizard-inline-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busyAction === "test-db" || busyAction === "save-db"}
                      onClick={handleTestDatabase}
                    >
                      {busyAction === "test-db" ? "Testing connection…" : "Test Connection"}
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      disabled={busyAction === "save-db" || busyAction === "test-db"}
                      onClick={handleSaveDatabase}
                    >
                      {busyAction === "save-db" ? "Saving & restarting…" : "Save & Restart Backend"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeStep.id === "auth_ai" && (
              <div className="wizard-panel">
                <h2>Authentication & AI Copilot</h2>
                <p>
                  CyberTrace authenticates analysts via Google Sign-In and executes Gemini AI requests strictly through the local server using environment credentials.
                </p>

                <dl className="wizard-check-grid">
                  <div>
                    <dt>Firebase Authentication</dt>
                    <dd className={state?.firebaseStatus?.configured ? "text-ok" : "text-err"}>
                      {state?.firebaseStatus?.configured
                        ? `Configured (${state.firebaseStatus.projectId})`
                        : "firebase-applet-config.json missing"}
                    </dd>
                  </div>
                  <div>
                    <dt>Auth Domain</dt>
                    <dd className="mono-cell">{state?.firebaseStatus?.authDomain || "Not set"}</dd>
                  </div>
                  <div>
                    <dt>AI Copilot Server Environment</dt>
                    <dd className={state?.aiReadiness?.envConfigured ? "text-ok" : "text-warn"}>
                      {state?.aiReadiness?.envConfigured
                        ? "GEMINI_API_KEY detected in environment"
                        : "GEMINI_API_KEY not detected (core DFIR workspace operates normally without AI)"}
                    </dd>
                  </div>
                </dl>

                <div className="case-form wizard-form">
                  <div className="case-form-row">
                    <label>
                      <span>Primary Gemini Model</span>
                      <select
                        value={aiPrefs.primaryModel}
                        onChange={(e) => setAiPrefs((p) => ({ ...p, primaryModel: e.target.value }))}
                      >
                        <option value="gemini-4-hydrogen">gemini-4-hydrogen (Recommended)</option>
                        <option value="gemini-4-pro">gemini-4-pro</option>
                        <option value="gemini-3-pro-preview">gemini-3-pro-preview</option>
                      </select>
                    </label>
                    <label>
                      <span>Fallback Model</span>
                      <select
                        value={aiPrefs.fallbackModel}
                        onChange={(e) => setAiPrefs((p) => ({ ...p, fallbackModel: e.target.value }))}
                      >
                        <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast)</option>
                        <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                      </select>
                    </label>
                  </div>
                  <label>
                    <span>AI Request Timeout (ms)</span>
                    <input
                      type="number"
                      min={5000}
                      max={120000}
                      step={5000}
                      value={aiPrefs.timeoutMs}
                      onChange={(e) => setAiPrefs((p) => ({ ...p, timeoutMs: e.target.value }))}
                    />
                  </label>
                  <div className="wizard-inline-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busyAction === "save-ai"}
                      onClick={handleSaveAiPrefs}
                    >
                      {busyAction === "save-ai" ? "Saving…" : "Save AI model preferences"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeStep.id === "finish" && (
              <div className="wizard-panel">
                <h2>Workstation Readiness Summary</h2>
                <p>
                  Review service status below before launching CyberTrace Sign-In. You can adjust database or desktop diagnostics later from Settings.
                </p>
                <dl className="wizard-check-grid">
                  <div>
                    <dt>Local Backend Service</dt>
                    <dd className={backendReady ? "text-ok" : "text-warn"}>
                      {backendReady ? `Online (port ${state?.backendStatus?.backendPort})` : "Starting / check logs"}
                    </dd>
                  </div>
                  <div>
                    <dt>PostgreSQL Database</dt>
                    <dd className={dbReady ? "text-ok" : "text-warn"}>
                      {dbReady ? `Ready (${dbForm.host}:${dbForm.port}/${dbForm.database})` : "Test & save connection before signing in"}
                    </dd>
                  </div>
                  <div>
                    <dt>Firebase Auth</dt>
                    <dd className={state?.firebaseStatus?.configured ? "text-ok" : "text-err"}>
                      {state?.firebaseStatus?.configured ? "Ready for Google Sign-In" : "Config missing"}
                    </dd>
                  </div>
                  <div>
                    <dt>AI Copilot</dt>
                    <dd>
                      {state?.aiReadiness?.envConfigured
                        ? `Ready (${aiPrefs.primaryModel})`
                        : "Optional (no GEMINI_API_KEY in environment)"}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </div>
        )}

        <footer className="wizard-footer">
          <button
            type="button"
            className="secondary-button"
            disabled={stepIndex === 0}
            onClick={() => {
              setError("");
              setNotice("");
              setStepIndex((i) => Math.max(0, i - 1));
            }}
          >
            Previous
          </button>

          <div className="wizard-footer-right">
            {stepIndex < WIZARD_STEPS.length - 1 ? (
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  setError("");
                  setNotice("");
                  setStepIndex((i) => Math.min(WIZARD_STEPS.length - 1, i + 1));
                }}
              >
                Continue
              </button>
            ) : (
              <button
                type="button"
                className="primary-button"
                disabled={busyAction === "finish"}
                onClick={handleFinish}
              >
                {busyAction === "finish" ? "Launching…" : "Launch CyberTrace Sign In"}
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
