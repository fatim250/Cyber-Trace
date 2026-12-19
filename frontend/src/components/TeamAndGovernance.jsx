import { useCallback, useEffect, useState } from "react";

import { useAssistant } from "./AssistantContext.jsx";
import { useAuth } from "./AuthContext.jsx";
import Icon from "./Icon.jsx";
import WorkspaceLayout from "./WorkspaceLayout.jsx";
import { getCases } from "../services/casesApi.js";
import {
  addTeamMember,
  getAssistantStatus,
  getAuditLogs,
  getCaseReport,
  getTeam,
  getWorkspacePrefs,
  saveWorkspacePrefs,
  testAssistantConnection,
  updateOrganizationName,
  updateTeamMember,
} from "../services/workspaceApi.js";

function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function InvestigatorsPage() {
  const { profile, availableRoles, hasPermission, refreshProfile } = useAuth();
  const canManageTeam = hasPermission("manage_team");
  const [team, setTeam] = useState([]);
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [updatingId, setUpdatingId] = useState("");
  const [form, setForm] = useState({
    name: "",
    role: "",
    rbacRole: "Analyst",
    team: "Digital Forensics",
    specialization: "",
    status: "Active",
    email: "",
  });
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [teamRes, caseRes] = await Promise.all([getTeam(), getCases({ limit: 50 })]);
      setTeam(teamRes.items || []);
      setCases(caseRes.items || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load team roster.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdd = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const added = await addTeamMember(form);
      setNotice(`Invited ${added.name} (${added.rbacRole}) to ${profile?.organizationName || "your organization"}.`);
      setShowAdd(false);
      setForm({
        name: "",
        role: "",
        rbacRole: "Analyst",
        team: "Digital Forensics",
        specialization: "",
        status: "Active",
        email: "",
      });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add team member.");
    }
  };

  const handleRoleChange = async (member, nextRole) => {
    setUpdatingId(member.id);
    setError("");
    try {
      await updateTeamMember(member.id, { rbacRole: nextRole });
      setNotice(`Updated ${member.name}'s RBAC role to ${nextRole}.`);
      await Promise.all([load(), refreshProfile()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update RBAC role.");
    } finally {
      setUpdatingId("");
    }
  };

  return (
    <WorkspaceLayout mode={loading ? "loading" : "live"} cases={cases} pageTitle="Cyber Teams" showSearch={false}>
      <div className="page-heading">
        <div>
          <span className="eyebrow">TEAM GOVERNANCE & RBAC</span>
          <h1>Cyber Teams & Investigators</h1>
          <p>
            Manage {profile?.organizationName || "your organization"}'s DFIR, SOC, and Threat Intel members. Teammates invited by email automatically inherit their assigned RBAC role upon signing in with Google.
          </p>
        </div>
        {canManageTeam && (
          <button type="button" className="primary-button" onClick={() => setShowAdd(true)}>
            <Icon name="plus" size={15} /> Invite member
          </button>
        )}
      </div>

      {notice && <div className="case-success-notice" role="status">{notice}</div>}
      {error && (
        <div className="dashboard-error" role="alert">
          <Icon name="findings" size={16} />
          <div><strong>Team governance error</strong><p>{error}</p></div>
        </div>
      )}

      <div className="team-grid">
        {!loading && team.length === 0 ? (
          <section className="panel">
            <div className="case-empty">
              <span className="empty-state-mark"><Icon name="cases" size={18} /></span>
              <strong>No investigators registered</strong>
              <p>Invite a team member by Google email to assign workspace access and track case ownership.</p>
            </div>
          </section>
        ) : team.map((member) => {
          const isCurrentUser =
            profile?.email && member.email?.toLowerCase() === profile.email.toLowerCase();
          return (
            <article className="panel team-card" key={member.id}>
              <div className="team-card-head">
                <div>
                  <h3>
                    {member.name}
                    {isCurrentUser && <span className="team-you-tag"> · You</span>}
                  </h3>
                  <p>{member.role} · {member.team}</p>
                </div>
                <span className={`status-badge ${member.status === "On Call" ? "status-under-review" : "status-resolved"}`}>
                  {member.status}
                </span>
              </div>
              <dl className="team-card-meta">
                <div><dt>RBAC Role</dt><dd><strong>{member.rbacRole || "Analyst"}</strong></dd></div>
                <div><dt>Account status</dt><dd>{member.linkedAccount ? "Google verified" : "Pending sign-in"}</dd></div>
                <div><dt>Specialization</dt><dd>{member.specialization}</dd></div>
                <div><dt>Active cases</dt><dd className="tabular-nums">{member.activeCaseCount}</dd></div>
                <div><dt>Email</dt><dd className="mono-cell">{member.email}</dd></div>
              </dl>
              {canManageTeam && (
                <div className="team-card-actions team-rbac-row">
                  <label className="team-role-picker">
                    <span>Access level</span>
                    <select
                      aria-label={`RBAC role for ${member.name}`}
                      value={member.rbacRole || "Analyst"}
                      disabled={updatingId === member.id}
                      onChange={(e) => handleRoleChange(member, e.target.value)}
                    >
                      {availableRoles.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {showAdd && canManageTeam && (
        <div className="case-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setShowAdd(false)}>
          <section className="panel case-modal" role="dialog" aria-modal="true" aria-label="Invite team member">
            <div className="case-modal-heading">
              <div>
                <h2>Invite cyber team member</h2>
                <p>Pre-assign an RBAC role to a colleague's Google account email so they join your organization automatically.</p>
              </div>
              <button className="icon-button" type="button" onClick={() => setShowAdd(false)} aria-label="Close">
                <Icon name="close" size={18} />
              </button>
            </div>
            <form className="case-form case-modal-form" onSubmit={handleAdd}>
              <div className="case-form-row">
                <label>
                  <span>Full name <b aria-hidden="true">*</b></span>
                  <input required value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
                </label>
                <label>
                  <span>Google email <b aria-hidden="true">*</b></span>
                  <input
                    required
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="analyst@company.com"
                  />
                </label>
              </div>
              <div className="case-form-row">
                <label>
                  <span>Job title <b aria-hidden="true">*</b></span>
                  <input
                    required
                    value={form.role}
                    onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))}
                    placeholder="e.g. Incident Responder"
                  />
                </label>
                <label>
                  <span>RBAC role</span>
                  <select value={form.rbacRole} onChange={(e) => setForm((p) => ({ ...p, rbacRole: e.target.value }))}>
                    {availableRoles.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="case-form-row">
                <label>
                  <span>Team / Unit</span>
                  <select value={form.team} onChange={(e) => setForm((p) => ({ ...p, team: e.target.value }))}>
                    <option>Digital Forensics</option>
                    <option>Threat Detection</option>
                    <option>Incident Response</option>
                    <option>Threat Intel</option>
                    <option>Cloud Security</option>
                  </select>
                </label>
                <label>
                  <span>Availability</span>
                  <select value={form.status} onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}>
                    <option>Active</option>
                    <option>On Call</option>
                    <option>Offline</option>
                  </select>
                </label>
              </div>
              <label>
                <span>Specialization</span>
                <input
                  value={form.specialization}
                  onChange={(e) => setForm((p) => ({ ...p, specialization: e.target.value }))}
                  placeholder="e.g. Kubernetes & Cloud Logs"
                />
              </label>
              <div className="case-form-actions">
                <button type="button" className="secondary-button" onClick={() => setShowAdd(false)}>Cancel</button>
                <button type="submit" className="primary-button">Invite member</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </WorkspaceLayout>
  );
}

export function AuditLogsPage() {
  const [logs, setLogs] = useState([]);
  const [cases, setCases] = useState([]);
  const [query, setQuery] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [logRes, caseRes] = await Promise.all([
        getAuditLogs({ query, action: actionFilter }),
        getCases({ limit: 50 }),
      ]);
      setLogs(logRes.items || []);
      setCases(caseRes.items || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load audit logs.");
    } finally {
      setLoading(false);
    }
  }, [actionFilter, query]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <WorkspaceLayout
      mode={loading ? "loading" : error ? "unavailable" : "live"}
      cases={cases}
      query={query}
      onQueryChange={setQuery}
      pageTitle="Audit Logs"
    >
      <div className="page-heading">
        <div>
          <span className="eyebrow">GOVERNANCE & ACCOUNTABILITY</span>
          <h1>Audit Logs</h1>
          <p>Append-only chronological audit trail of verified user mutations across cases, evidence hashes, custody transfers, exports, and RBAC updates.</p>
        </div>
      </div>

      {error && (
        <div className="dashboard-error" role="alert">
          <Icon name="findings" size={16} />
          <div><strong>Audit log error</strong><p>{error}</p></div>
        </div>
      )}

      <section className="panel">
        <div className="case-list-toolbar">
          <div>
            <h2>Recorded actions</h2>
            <p className="tabular-nums">{logs.length} audit event{logs.length === 1 ? "" : "s"}</p>
          </div>
          <div className="case-list-controls">
            <select
              aria-label="Filter by action"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="compact-select"
            >
              <option value="">All actions</option>
              <option value="CASE_CREATED">Case Created</option>
              <option value="CASE_UPDATED">Case Updated</option>
              <option value="CASE_STATUS_CHANGED">Status Changed</option>
              <option value="CASE_DELETED">Case Deleted</option>
              <option value="EVIDENCE_ADDED">Evidence Added</option>
              <option value="EVIDENCE_VERIFIED">Evidence Verified</option>
              <option value="CUSTODY_TRANSFERRED">Custody Transferred</option>
              <option value="EVENT_LOGGED">Event Logged</option>
              <option value="EVENT_UPDATED">Event Updated</option>
              <option value="IOC_EXPORTED">IOC Bundle Exported</option>
              <option value="REPORT_GENERATED">Report Generated</option>
              <option value="MEMBER_INVITED">Member Invited</option>
              <option value="MEMBER_ACTIVATED">Member Activated</option>
              <option value="MEMBER_ROLE_UPDATED">Role Updated</option>
              <option value="ORGANIZATION_UPDATED">Organization Updated</option>
            </select>
            <button type="button" className="secondary-button" onClick={load}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
          </div>
        </div>

        {loading ? (
          <div className="case-loading">Loading audit logs…</div>
        ) : logs.length === 0 ? (
          <div className="case-empty">
            <span className="empty-state-mark"><Icon name="timeline" size={18} /></span>
            <strong>No audit records match</strong>
            <p>Adjust your search term or action filter to inspect organization audit events.</p>
          </div>
        ) : (
          <>
            <div className="table-scroll desktop-table-wrap">
              <table className="cases-table">
                <thead>
                  <tr>
                    <th>TIMESTAMP</th>
                    <th>CASE</th>
                    <th>ACTION</th>
                    <th>VERIFIED ACTOR</th>
                    <th>DETAILS</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((entry) => (
                    <tr key={entry.id}>
                      <td className="mono-cell">{formatDateTime(entry.createdAt)}</td>
                      <td className="case-id mono-cell">{entry.caseNumber || "Org"}</td>
                      <td><strong>{entry.action}</strong></td>
                      <td>{entry.actor}</td>
                      <td className="mono-cell">{JSON.stringify(entry.changesJson)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-card-list">
              {logs.map((entry) => (
                <article className="mobile-data-card" key={entry.id}>
                  <div className="mobile-card-top">
                    <span className="case-id mono-cell">{entry.caseNumber || "Org"}</span>
                    <span className="mobile-card-meta">{formatDateTime(entry.createdAt)}</span>
                  </div>
                  <strong>{entry.action}</strong>
                  <p className="mobile-card-meta">Actor: {entry.actor}</p>
                  <p className="mobile-card-hash mono-cell">{JSON.stringify(entry.changesJson)}</p>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </WorkspaceLayout>
  );
}

export function ReportsPage() {
  const { openAssistant } = useAssistant();
  const { profile } = useAuth();
  const [cases, setCases] = useState([]);
  const [selectedCase, setSelectedCase] = useState("");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    getCases({ limit: 50 })
      .then((res) => {
        setCases(res.items || []);
        if (res.items?.[0]) setSelectedCase(res.items[0].caseNumber);
      })
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : "Could not load workspace cases.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedCase) return;
    setLoading(true);
    setError("");
    getCaseReport(selectedCase)
      .then(setReport)
      .catch((cause) => {
        setReport(null);
        setError(cause instanceof Error ? cause.message : "Could not load forensic report.");
      })
      .finally(() => setLoading(false));
  }, [selectedCase]);

  const buildMarkdown = () => {
    if (!report) return "";
    const c = report.case;
    const lines = [
      `# CyberTrace Forensic Investigation Report`,
      ``,
      `- **Organization:** ${profile?.organizationName || "CyberTrace"}`,
      `- **Case Number:** ${c.caseNumber}`,
      `- **Title:** ${c.title}`,
      `- **Status:** ${c.status}`,
      `- **Severity:** ${c.severity}`,
      `- **Assigned Investigator:** ${c.assignedTo || "Unassigned"}`,
      `- **Generated By:** ${profile?.displayName || "Investigator"} (${profile?.rbacRole || "Analyst"})`,
      `- **Generated At:** ${report.generatedAt}`,
      ``,
      `## Executive Summary`,
      c.description || "No description provided.",
      ``,
      `## Evidence & SHA-256 Verification (${report.evidence.length})`,
      ...report.evidence.map(
        (ev) =>
          `- **${ev.id}** (${ev.name}) | Host: ${ev.sourceHost} | SHA-256: \`${ev.expectedSha256}\` | Verified: ${ev.comparisonPerformed ? (ev.sha256Matches ? "PASS" : "MISMATCH") : "PENDING"}`,
      ),
      ``,
      `## Timeline Events & Findings (${report.events.length})`,
      ...report.events.map(
        (ev) => `- [${ev.occurredAt}] **${ev.recordType}** (${ev.eventType}): ${ev.description} (Source: ${ev.sourceEvidence})`,
      ),
    ];
    return lines.join("\n");
  };

  const downloadFile = (content, filename, type) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <WorkspaceLayout
      mode={loading ? "loading" : "live"}
      cases={cases}
      selectedCaseId={selectedCase}
      onSelectCase={setSelectedCase}
      pageTitle="Reports"
      showSearch={false}
    >
      <div className="page-heading no-print">
        <div>
          <span className="eyebrow">DOCUMENTATION & HANDOFF</span>
          <h1>Investigation Reports</h1>
          <p>Export structured forensic reports, SHA-256 evidence ledgers, or print an executive PDF dossier.</p>
        </div>
        <div className="page-heading-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={!selectedCase}
            onClick={() =>
              openAssistant({
                caseId: selectedCase,
                prompt: "Draft a complete executive and technical forensic handoff report for this case, noting verified SHA-256 evidence and open actions.",
              })
            }
          >
            <Icon name="assistant" size={15} /> AI Brief
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!report}
            onClick={() => window.print()}
          >
            <Icon name="reports" size={14} /> Print / Save PDF
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!report}
            onClick={() => downloadFile(JSON.stringify(report, null, 2), `${selectedCase}-report.json`, "application/json")}
          >
            <Icon name="download" size={14} /> Export JSON
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!report}
            onClick={() => downloadFile(buildMarkdown(), `${selectedCase}-report.md`, "text/markdown")}
          >
            <Icon name="download" size={14} /> Export Markdown
          </button>
        </div>
      </div>

      {error && (
        <div className="dashboard-error no-print" role="alert">
          <Icon name="findings" size={16} />
          <div><strong>Report error</strong><p>{error}</p></div>
        </div>
      )}

      {!loading && !error && cases.length === 0 && (
        <section className="panel no-print">
          <div className="case-empty">
            <span className="empty-state-mark"><Icon name="reports" size={18} /></span>
            <strong>No investigation cases available</strong>
            <p>Create an investigation case first to assemble and export a forensic dossier.</p>
          </div>
        </section>
      )}

      {report && (
        <>
          <div className="case-detail-grid no-print">
            <section className="panel case-detail-panel">
              <h2>{report.case.caseNumber} — {report.case.title}</h2>
              <p>{report.case.description || "No description provided."}</p>
              <dl className="case-detail-list">
                <div><dt>Status</dt><dd>{report.case.status}</dd></div>
                <div><dt>Severity</dt><dd>{report.case.severity}</dd></div>
                <div><dt>Lead Engineer</dt><dd>{report.case.assignedTo || "Unassigned"}</dd></div>
                <div><dt>Evidence items</dt><dd className="tabular-nums">{report.evidence.length}</dd></div>
                <div><dt>Timeline events</dt><dd className="tabular-nums">{report.events.length}</dd></div>
                <div><dt>Audit entries</dt><dd className="tabular-nums">{report.auditHistory.length}</dd></div>
              </dl>
            </section>

            <section className="panel case-detail-panel">
              <h2>Markdown preview</h2>
              <pre className="report-preview mono-input">{buildMarkdown()}</pre>
            </section>
          </div>

          <article className="printable-report-dossier" aria-label="Printable forensic dossier">
            <header className="print-dossier-header">
              <div>
                <p className="print-org-line">{profile?.organizationName || "CyberTrace"} · Forensic Investigation Dossier</p>
                <h1>{report.case.caseNumber}: {report.case.title}</h1>
              </div>
              <div className="print-dossier-meta">
                <span>Generated {formatDateTime(report.generatedAt)}</span>
                <span>Prepared by {profile?.displayName || "Investigator"} ({profile?.rbacRole || "Analyst"})</span>
              </div>
            </header>

            <section className="print-section">
              <h2>1. Executive Overview</h2>
              <p>{report.case.description || "No description provided."}</p>
              <dl className="print-meta-grid">
                <div><dt>Case Number</dt><dd>{report.case.caseNumber}</dd></div>
                <div><dt>Status</dt><dd>{report.case.status}</dd></div>
                <div><dt>Severity</dt><dd>{report.case.severity}</dd></div>
                <div><dt>Assigned Lead</dt><dd>{report.case.assignedTo || "Unassigned"}</dd></div>
                <div><dt>Created</dt><dd>{formatDateTime(report.case.createdAt)}</dd></div>
                <div><dt>Last Updated</dt><dd>{formatDateTime(report.case.updatedAt)}</dd></div>
              </dl>
            </section>

            <section className="print-section">
              <h2>2. Evidence & SHA-256 Verification Ledger ({report.evidence.length})</h2>
              {report.evidence.length === 0 ? (
                <p>No evidence items registered for this case.</p>
              ) : (
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Artifact</th>
                      <th>Host</th>
                      <th>Expected SHA-256</th>
                      <th>Verification</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.evidence.map((ev) => (
                      <tr key={ev.id}>
                        <td>{ev.id}</td>
                        <td>{ev.name}</td>
                        <td>{ev.sourceHost}</td>
                        <td className="mono-cell">{ev.expectedSha256}</td>
                        <td>{!ev.comparisonPerformed ? "PENDING" : ev.sha256Matches ? "PASS" : "MISMATCH"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="print-section">
              <h2>3. Chronological Timeline & Findings ({report.events.length})</h2>
              {report.events.length === 0 ? (
                <p>No timeline events logged for this case.</p>
              ) : (
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>Type</th>
                      <th>Classification</th>
                      <th>Description</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.events.map((ev) => (
                      <tr key={ev.id}>
                        <td>{formatDateTime(ev.occurredAt)}</td>
                        <td>{ev.eventType}</td>
                        <td>{ev.recordType}</td>
                        <td>{ev.description}</td>
                        <td>{ev.sourceEvidence}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </article>
        </>
      )}
    </WorkspaceLayout>
  );
}

export function SettingsPage() {
  const { openAssistant } = useAssistant();
  const { profile, hasPermission, refreshProfile, signOut } = useAuth();
  const canManageTeam = hasPermission("manage_team");
  const desktopApi = typeof window !== "undefined" ? window.cybertraceDesktop : null;

  const [cases, setCases] = useState([]);
  const [aiStatus, setAiStatus] = useState(null);
  const [aiProbe, setAiProbe] = useState(null);
  const [testingAi, setTestingAi] = useState(false);

  const [desktopInfo, setDesktopInfo] = useState(null);
  const [onboardingState, setOnboardingState] = useState(null);
  const [desktopBusy, setDesktopBusy] = useState("");
  const [dbProbe, setDbProbe] = useState(null);

  const [updateCheck, setUpdateCheck] = useState(null);
  const [updateFormat, setUpdateFormat] = useState("");
  const [updateProgress, setUpdateProgress] = useState(null);
  const [updateDownload, setUpdateDownload] = useState(null);
  const [updateInstallStatus, setUpdateInstallStatus] = useState(null);
  const [confirmInstall, setConfirmInstall] = useState(false);

  const [orgName, setOrgName] = useState(profile?.organizationName || "");
  const [prefs, setPrefs] = useState(() => getWorkspacePrefs());
  const [savedNotice, setSavedNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setOrgName(profile?.organizationName || "");
  }, [profile?.organizationName]);

  const loadSettingsData = useCallback(async () => {
    const [caseRes, statusRes] = await Promise.all([
      getCases({ limit: 50 }).catch(() => ({ items: [] })),
      getAssistantStatus().catch(() => ({ configured: false })),
    ]);
    setCases(caseRes.items || []);
    setAiStatus(statusRes);

    if (desktopApi?.getRuntimeInfo && desktopApi?.getOnboardingState) {
      const [rt, ob] = await Promise.all([
        desktopApi.getRuntimeInfo().catch(() => null),
        desktopApi.getOnboardingState().catch(() => null),
      ]);
      setDesktopInfo(rt);
      setOnboardingState(ob);
    }
  }, [desktopApi]);

  useEffect(() => {
    loadSettingsData();
  }, [loadSettingsData]);

  useEffect(() => {
    if (!desktopApi?.onUpdateProgress) return undefined;
    return desktopApi.onUpdateProgress((payload) => {
      setUpdateProgress(payload);
    });
  }, [desktopApi]);

  const handleCheckForUpdates = async () => {
    if (!desktopApi?.checkForUpdates) return;
    setDesktopBusy("check-update");
    setUpdateInstallStatus(null);
    setConfirmInstall(false);
    setError("");
    try {
      const res = await desktopApi.checkForUpdates();
      setUpdateCheck(res);
      if (res?.selectedAsset?.format) {
        setUpdateFormat(res.selectedAsset.format);
      }
      if (!res?.ok) {
        setError(res?.message || "Could not check for updates.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check for updates.");
    } finally {
      setDesktopBusy("");
    }
  };

  const handleDownloadUpdate = async () => {
    if (!desktopApi?.downloadUpdate) return;
    setDesktopBusy("download-update");
    setUpdateDownload(null);
    setUpdateInstallStatus(null);
    setConfirmInstall(false);
    setError("");
    try {
      const options =
        updateFormat === "AppImage" || updateFormat === "deb"
          ? { preferredFormat: updateFormat }
          : undefined;
      const res = await desktopApi.downloadUpdate(options);
      setUpdateDownload(res);
      if (!res?.ok && !res?.cancelled) {
        setError(res?.message || "Update download failed.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Update download failed.");
    } finally {
      setDesktopBusy("");
    }
  };

  const handleCancelUpdateDownload = async () => {
    if (!desktopApi?.cancelUpdateDownload) return;
    await desktopApi.cancelUpdateDownload();
  };

  const handleInstallVerifiedUpdate = async () => {
    if (!desktopApi?.installUpdate) return;
    setDesktopBusy("install-update");
    setConfirmInstall(false);
    setError("");
    try {
      const res = await desktopApi.installUpdate(true);
      setUpdateInstallStatus(res);
      if (!res?.ok) {
        setError(res?.message || "Could not launch verified update.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not launch verified update.");
    } finally {
      setDesktopBusy("");
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError("");
    saveWorkspacePrefs(prefs);
    try {
      if (canManageTeam && orgName.trim() && orgName.trim() !== profile?.organizationName) {
        await updateOrganizationName(orgName.trim());
        await refreshProfile();
      }
      setSavedNotice("Workspace settings saved.");
      window.setTimeout(() => setSavedNotice(""), 2500);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save organization settings.");
    }
  };

  const handleTestAiConnection = async () => {
    setTestingAi(true);
    setError("");
    try {
      const res = await testAssistantConnection();
      setAiProbe(res);
      const refreshedStatus = await getAssistantStatus().catch(() => null);
      if (refreshedStatus) setAiStatus(refreshedStatus);
    } catch (cause) {
      setAiProbe({
        ok: false,
        message: cause instanceof Error ? cause.message : "AI connection test failed.",
      });
    } finally {
      setTestingAi(false);
    }
  };

  const handleTestDesktopDb = async () => {
    if (!desktopApi?.testDbConnection || !onboardingState?.database) return;
    setDesktopBusy("test-db");
    setError("");
    try {
      const res = await desktopApi.testDbConnection(onboardingState.database);
      setDbProbe(res);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Database test failed.");
    } finally {
      setDesktopBusy("");
    }
  };

  const handleRestartDesktopBackend = async () => {
    if (!desktopApi?.restartBackend) return;
    setDesktopBusy("restart-backend");
    setError("");
    try {
      const res = await desktopApi.restartBackend();
      if (!res.ok) {
        setError(res.error || "Could not restart local backend.");
      } else {
        setSavedNotice(`Local backend restarted on 127.0.0.1:${res.port}.`);
        await loadSettingsData();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not restart local backend.");
    } finally {
      setDesktopBusy("");
    }
  };

  return (
    <WorkspaceLayout mode="live" cases={cases} pageTitle="Settings" showSearch={false}>
      <div className="page-heading">
        <div>
          <span className="eyebrow">WORKSPACE CONFIGURATION</span>
          <h1>Settings</h1>
          <p>Review your verified Google account, RBAC role, AI Copilot diagnostics, and workspace runtime.</p>
        </div>
        <button type="button" className="secondary-button" onClick={signOut}>
          Sign out
        </button>
      </div>

      {savedNotice && <div className="case-success-notice" role="status">{savedNotice}</div>}
      {error && (
        <div className="dashboard-error" role="alert">
          <Icon name="findings" size={16} />
          <div><strong>Settings error</strong><p>{error}</p></div>
        </div>
      )}

      <div className="settings-stack">
        <section className="panel settings-ai-card">
          <div className="case-list-toolbar">
            <div>
              <h2>Authenticated investigator profile</h2>
              <p>Identity is verified via Google Sign-In and enforced server-side for every audit log entry.</p>
            </div>
          </div>
          <dl className="case-detail-list">
            <div><dt>Investigator</dt><dd>{profile?.displayName}</dd></div>
            <div><dt>Email</dt><dd className="mono-cell">{profile?.email}</dd></div>
            <div><dt>Organization</dt><dd>{profile?.organizationName}</dd></div>
            <div><dt>RBAC Role</dt><dd><strong>{profile?.rbacRole}</strong></dd></div>
          </dl>
        </section>

        <form className="panel case-form" onSubmit={handleSave}>
          {canManageTeam && (
            <label>
              <span>Organization display name</span>
              <input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                maxLength={120}
                required
              />
              <small>Shown in workspace headers, STIX/MISP threat bundles, and printed forensic reports.</small>
            </label>
          )}

          <label>
            <span>Default new-case severity</span>
            <select
              value={prefs.defaultSeverity}
              onChange={(e) => setPrefs((p) => ({ ...p, defaultSeverity: e.target.value }))}
            >
              <option value="LOW">Low</option>
              <option value="MEDIUM">Medium</option>
              <option value="HIGH">High</option>
              <option value="CRITICAL">Critical</option>
            </select>
          </label>

          <div className="case-form-actions">
            <button type="submit" className="primary-button">Save settings</button>
          </div>
        </form>

        <section className="panel settings-ai-card">
          <div className="case-list-toolbar">
            <div>
              <h2>AI Investigation Copilot</h2>
              <p>Server-side Gemini Interactions integration grounded strictly in your organization's cases, evidence, and logs.</p>
            </div>
            {aiStatus && (
              <span className={`ai-conn-meta ${aiStatus.configured ? "is-ready" : "is-offline"}`}>
                {aiStatus.configured ? "AI Ready" : "Setup Needed"}
              </span>
            )}
          </div>

          <dl className="case-detail-list">
            <div><dt>Provider</dt><dd>{aiStatus?.provider || "Google Gemini"}</dd></div>
            <div><dt>Primary Model</dt><dd className="mono-cell">{aiStatus?.primaryModel || aiStatus?.model || "gemini-4-hydrogen"}</dd></div>
            <div><dt>Fallback Model</dt><dd className="mono-cell">{aiStatus?.fallbackModel || "gemini-3.5-flash-lite"}</dd></div>
            <div><dt>Requests / Fallbacks</dt><dd className="tabular-nums">{aiStatus?.diagnostics?.requestCount ?? 0} / {aiStatus?.diagnostics?.fallbackCount ?? 0}</dd></div>
            <div><dt>Last Latency</dt><dd className="tabular-nums">{aiStatus?.diagnostics?.lastLatencyMs ? `${aiStatus.diagnostics.lastLatencyMs} ms` : "—"}</dd></div>
          </dl>

          <p className="settings-ai-note">
            {aiStatus?.configured
              ? "Server GEMINI_API_KEY is configured. Keys remain server-side only and are never exposed in the UI."
              : "AI service is awaiting external server GEMINI_API_KEY environment configuration."}
          </p>

          {aiProbe && (
            <div className={`wizard-probe-box${aiProbe.ok ? "" : " is-fail"}`} role="status">
              <strong>{aiProbe.ok ? "AI Connection Verified" : "AI Connection Check Failed"}</strong>
              <p>{aiProbe.message}</p>
            </div>
          )}

          <div className="wizard-inline-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={testingAi}
              onClick={handleTestAiConnection}
            >
              <Icon name="refresh" size={14} /> {testingAi ? "Testing AI…" : "Test AI Connection"}
            </button>
            <button type="button" className="secondary-button" onClick={() => openAssistant({})}>
              <Icon name="assistant" size={15} /> Open AI Workbench
            </button>
          </div>
        </section>

        {desktopApi && (
          <section className="panel settings-ai-card" aria-label="Desktop Runtime and Database">
            <div className="case-list-toolbar">
              <div>
                <h2>Desktop Runtime & PostgreSQL</h2>
                <p>Manage local loopback forensic services, database connectivity, diagnostic logs, and initial setup.</p>
              </div>
              <span className={`ai-conn-meta ${onboardingState?.backendStatus?.databaseReady ? "is-ready" : "is-offline"}`}>
                {onboardingState?.backendStatus?.databaseReady ? "DB Connected" : "Check DB"}
              </span>
            </div>

            <dl className="case-detail-list">
              <div>
                <dt>Application Version</dt>
                <dd className="mono-cell">
                  {desktopInfo?.appVersion || "1.0.1"} ({desktopInfo?.platform || desktopApi.platform} / {desktopInfo?.arch || desktopApi.arch})
                </dd>
              </div>
              <div>
                <dt>Local Backend</dt>
                <dd className="mono-cell tabular-nums">
                  {onboardingState?.backendStatus?.backendPort
                    ? `127.0.0.1:${onboardingState.backendStatus.backendPort} (${onboardingState.backendStatus.phase})`
                    : onboardingState?.backendStatus?.phase || "starting"}
                </dd>
              </div>
              <div>
                <dt>PostgreSQL Target</dt>
                <dd className="mono-cell">
                  {onboardingState?.database
                    ? `${onboardingState.database.host}:${onboardingState.database.port}/${onboardingState.database.database}`
                    : "Not configured"}
                </dd>
              </div>
              <div>
                <dt>TLS / Keychain</dt>
                <dd>
                  {onboardingState?.database?.ssl ? "SSL Enabled" : "SSL Off"} ·{" "}
                  {onboardingState?.systemChecks?.safeStorageAvailable ? "OS Keychain Active" : "Fallback Storage"}
                </dd>
              </div>
            </dl>

            {dbProbe && (
              <div className={`wizard-probe-box${dbProbe.ok ? "" : " is-fail"}`} role="status">
                <strong>
                  {dbProbe.ok ? "PostgreSQL Verified" : "PostgreSQL Probe Failed"} · {dbProbe.latencyMs} ms
                </strong>
                <p>{dbProbe.message}</p>
              </div>
            )}

            <div className="wizard-inline-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={desktopBusy === "test-db"}
                onClick={handleTestDesktopDb}
              >
                {desktopBusy === "test-db" ? "Testing DB…" : "Test Database"}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={desktopBusy === "restart-backend"}
                onClick={handleRestartDesktopBackend}
              >
                <Icon name="refresh" size={14} /> {desktopBusy === "restart-backend" ? "Restarting…" : "Restart Local Backend"}
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => desktopApi.openLogsFolder?.()}
              >
                Open Logs Folder
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => window.dispatchEvent(new CustomEvent("cybertrace:open-desktop-onboarding"))}
              >
                Run Setup Wizard
              </button>
            </div>
          </section>
        )}

        {desktopApi?.checkForUpdates && (
          <section className="panel settings-ai-card" aria-label="Software Updates">
            <div className="case-list-toolbar">
              <div>
                <h2>Software Updates</h2>
                <p>Check official GitHub Releases for newer CyberTrace Desktop builds and verify SHA-256 checksums before installing.</p>
              </div>
              {updateCheck && (
                <span
                  className={`ai-conn-meta ${
                    updateDownload?.verified
                      ? "is-ready"
                      : updateCheck.updateAvailable
                        ? "is-ready"
                        : "is-offline"
                  }`}
                >
                  {updateDownload?.verified
                    ? "Verified Ready"
                    : updateCheck.updateAvailable
                      ? `v${updateCheck.latestVersion} Available`
                      : updateCheck.downgradeBlocked
                        ? "Newer Local Build"
                        : updateCheck.ok
                          ? "Up to Date"
                          : "Check Failed"}
                </span>
              )}
            </div>

            <dl className="case-detail-list">
              <div>
                <dt>Current Version</dt>
                <dd className="mono-cell">{updateCheck?.currentVersion || desktopInfo?.appVersion || "1.0.1"}</dd>
              </div>
              <div>
                <dt>Latest Release</dt>
                <dd className="mono-cell">{updateCheck?.latestVersion || "Not checked"}</dd>
              </div>
              <div>
                <dt>Target Package</dt>
                <dd className="mono-cell">
                  {updateCheck?.selectedAsset?.name || (updateCheck?.ok ? "None required" : "—")}
                </dd>
              </div>
              <div>
                <dt>Checksum Source</dt>
                <dd>{updateCheck ? (updateCheck.checksumsAvailable ? "SHA256SUMS.txt present" : "Unavailable") : "GitHub Releases"}</dd>
              </div>
            </dl>

            {updateCheck?.message && (
              <div
                className={`wizard-probe-box${updateCheck.ok ? "" : " is-fail"}`}
                role="status"
              >
                <strong>{updateCheck.releaseName || "Update Check"}</strong>
                <p>{updateCheck.message}</p>
              </div>
            )}

            {updateCheck?.updateAvailable && updateCheck.releaseNotes && (
              <div className="wizard-probe-box">
                <strong>Release Notes (v{updateCheck.latestVersion})</strong>
                <pre className="mono-input">{updateCheck.releaseNotes.slice(0, 2000)}</pre>
              </div>
            )}

            {updateCheck?.updateAvailable && updateCheck.availableAssets?.length > 1 && (
              <label>
                <span>Linux installer format</span>
                <select
                  value={updateFormat || updateCheck.selectedAsset?.format || "AppImage"}
                  onChange={(e) => setUpdateFormat(e.target.value)}
                  disabled={desktopBusy === "download-update"}
                >
                  {updateCheck.availableAssets.map((asset) => (
                    <option key={asset.name} value={asset.format}>
                      {asset.format} — {asset.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {updateProgress && (
              <div className={`wizard-probe-box${updateProgress.phase === "error" ? " is-fail" : ""}`} role="status">
                <strong>
                  {updateProgress.phase === "verified"
                    ? "SHA-256 Verified"
                    : updateProgress.phase === "verifying"
                      ? "Verifying Integrity"
                      : updateProgress.phase === "downloading"
                        ? `Downloading · ${updateProgress.percent}%`
                        : updateProgress.phase === "cancelled"
                          ? "Download Cancelled"
                          : "Update Error"}
                </strong>
                <p>{updateProgress.message}</p>
              </div>
            )}

            {updateDownload?.verified && (
              <div className="wizard-probe-box" role="status">
                <strong>Verified Digest ({updateDownload.fileName})</strong>
                <p className="mono-cell">{updateDownload.sha256}</p>
              </div>
            )}

            {updateInstallStatus && (
              <div className={`wizard-probe-box${updateInstallStatus.ok ? "" : " is-fail"}`} role="status">
                <strong>{updateInstallStatus.ok ? "Ready to Install" : "Install Failed"}</strong>
                <p>{updateInstallStatus.message}</p>
              </div>
            )}

            <div className="wizard-inline-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={desktopBusy === "check-update" || desktopBusy === "download-update"}
                onClick={handleCheckForUpdates}
              >
                <Icon name="refresh" size={14} /> {desktopBusy === "check-update" ? "Checking…" : "Check for Updates"}
              </button>

              {updateCheck?.updateAvailable &&
                updateCheck?.selectedAsset &&
                updateCheck?.checksumsAvailable &&
                desktopBusy !== "download-update" &&
                !updateDownload?.verified && (
                  <button
                    type="button"
                    className="primary-button"
                    onClick={handleDownloadUpdate}
                  >
                    Download Verified Update
                  </button>
                )}

              {desktopBusy === "download-update" && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={handleCancelUpdateDownload}
                >
                  Cancel Download
                </button>
              )}

              {updateDownload?.verified && !confirmInstall && (
                <button
                  type="button"
                  className="primary-button"
                  disabled={desktopBusy === "install-update"}
                  onClick={() => setConfirmInstall(true)}
                >
                  Install Verified Update
                </button>
              )}

              {updateDownload?.verified && confirmInstall && (
                <>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={desktopBusy === "install-update"}
                    onClick={handleInstallVerifiedUpdate}
                  >
                    Confirm & Install v{updateDownload.version}
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setConfirmInstall(false)}
                  >
                    Cancel
                  </button>
                </>
              )}

              {updateCheck?.releaseUrl && desktopApi.openExternal && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => desktopApi.openExternal(updateCheck.releaseUrl)}
                >
                  View Release on GitHub
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </WorkspaceLayout>
  );
}
