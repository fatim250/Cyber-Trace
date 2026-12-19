import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

export interface DesktopStatusPayload {
  phase: "starting" | "ready" | "error" | "stopped";
  message: string;
  backendPort?: number | null;
  databaseReady?: boolean;
}

export interface DesktopRuntimeInfo {
  appName: string;
  appVersion: string;
  platform: NodeJS.Platform;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  backendStatus: DesktopStatusPayload;
  userDataPath: string;
  logsPath: string;
}

export interface DesktopDatabaseConfigInput {
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
  ssl: boolean;
  sslRejectUnauthorized: boolean;
}

export interface DesktopAiPreferencesInput {
  primaryModel: string;
  fallbackModel: string;
  timeoutMs: number;
}

export interface DesktopDbProbeResponse {
  ok: boolean;
  latencyMs: number;
  database: string;
  serverVersion: string | null;
  schemaReady: boolean;
  tablesFound: string[];
  missingTables: string[];
  errorCode?: string;
  message: string;
}

export interface DesktopOnboardingState {
  needsOnboarding: boolean;
  onboardingCompleted: boolean;
  onboardingCompletedAt: string | null;
  hasStoredDbPassword: boolean;
  database: {
    host: string;
    port: number;
    database: string;
    user: string;
    ssl: boolean;
    sslRejectUnauthorized: boolean;
  };
  aiPreferences: DesktopAiPreferencesInput;
  systemChecks: {
    platform: NodeJS.Platform;
    arch: string;
    nodeVersion: string;
    electronVersion: string;
    userDataWritable: boolean;
    safeStorageAvailable: boolean;
    frontendBundleReady: boolean;
  };
  firebaseStatus: {
    configured: boolean;
    projectId: string | null;
    authDomain: string | null;
  };
  aiReadiness: {
    envConfigured: boolean;
    primaryModel: string;
    fallbackModel: string;
    timeoutMs: number;
  };
  backendStatus: DesktopStatusPayload;
}

export interface DesktopUpdateAssetInfo {
  name: string;
  size: number;
  downloadUrl: string;
  format: "exe" | "AppImage" | "deb";
}

export interface DesktopUpdateCheckResult {
  ok: boolean;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  downgradeBlocked: boolean;
  releaseName: string | null;
  releaseNotes: string;
  releaseUrl: string | null;
  publishedAt: string | null;
  platform: NodeJS.Platform;
  arch: string;
  selectedAsset: DesktopUpdateAssetInfo | null;
  availableAssets: DesktopUpdateAssetInfo[];
  checksumsAvailable: boolean;
  checkedAt: string;
  error?: string;
  message: string;
}

export interface DesktopUpdateProgressPayload {
  phase: "downloading" | "verifying" | "verified" | "cancelled" | "error";
  fileName: string | null;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface DesktopUpdateDownloadResult {
  ok: boolean;
  verified: boolean;
  cancelled?: boolean;
  version?: string;
  fileName?: string;
  filePath?: string;
  sha256?: string;
  format?: "exe" | "AppImage" | "deb";
  error?: string;
  message: string;
}

export interface DesktopUpdateInstallResult {
  ok: boolean;
  launched?: boolean;
  filePath?: string;
  format?: "exe" | "AppImage" | "deb";
  error?: string;
  message: string;
}

const cybertraceDesktopApi = Object.freeze({
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
  getRuntimeInfo(): Promise<DesktopRuntimeInfo> {
    return ipcRenderer.invoke("cybertrace:get-runtime-info");
  },
  getLogsPath(): Promise<string> {
    return ipcRenderer.invoke("cybertrace:get-logs-path");
  },
  openLogsFolder(): Promise<{ ok: boolean; path?: string; error?: string }> {
    return ipcRenderer.invoke("cybertrace:open-logs-folder");
  },
  openExternal(url: string): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("cybertrace:open-external", url);
  },
  restartBackend(): Promise<{ ok: boolean; port?: number; databaseReady?: boolean; error?: string }> {
    return ipcRenderer.invoke("cybertrace:restart-backend");
  },
  getOnboardingState(): Promise<DesktopOnboardingState> {
    return ipcRenderer.invoke("cybertrace:get-onboarding-state");
  },
  testDbConnection(config: DesktopDatabaseConfigInput): Promise<DesktopDbProbeResponse> {
    return ipcRenderer.invoke("cybertrace:test-db-connection", config);
  },
  saveDbConfig(
    config: DesktopDatabaseConfigInput,
    options?: { restart?: boolean },
  ): Promise<{ ok: boolean; databaseReady?: boolean; error?: string }> {
    return ipcRenderer.invoke("cybertrace:save-db-config", config, options);
  },
  saveAiPreferences(
    prefs: DesktopAiPreferencesInput,
    options?: { restart?: boolean },
  ): Promise<{ ok: boolean; aiPreferences?: DesktopAiPreferencesInput; error?: string }> {
    return ipcRenderer.invoke("cybertrace:save-ai-preferences", prefs, options);
  },
  completeOnboarding(): Promise<{ ok: boolean; onboardingCompletedAt?: string | null }> {
    return ipcRenderer.invoke("cybertrace:complete-onboarding");
  },
  reopenOnboarding(): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("cybertrace:reopen-onboarding");
  },
  checkForUpdates(): Promise<DesktopUpdateCheckResult> {
    return ipcRenderer.invoke("cybertrace:check-for-updates");
  },
  downloadUpdate(options?: { preferredFormat?: "AppImage" | "deb" }): Promise<DesktopUpdateDownloadResult> {
    return ipcRenderer.invoke("cybertrace:download-update", options);
  },
  cancelUpdateDownload(): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("cybertrace:cancel-update-download");
  },
  installUpdate(confirmed: boolean): Promise<DesktopUpdateInstallResult> {
    return ipcRenderer.invoke("cybertrace:install-update", confirmed);
  },
  onUpdateProgress(listener: (payload: DesktopUpdateProgressPayload) => void): () => void {
    if (typeof listener !== "function") {
      return () => {};
    }
    const wrapped = (_event: IpcRendererEvent, payload: DesktopUpdateProgressPayload) => {
      listener(payload);
    };
    ipcRenderer.on("cybertrace:update-progress", wrapped);
    return () => {
      ipcRenderer.removeListener("cybertrace:update-progress", wrapped);
    };
  },
  onStatusChange(listener: (payload: DesktopStatusPayload) => void): () => void {
    if (typeof listener !== "function") {
      return () => {};
    }
    const wrapped = (_event: IpcRendererEvent, payload: DesktopStatusPayload) => {
      listener(payload);
    };
    ipcRenderer.on("cybertrace:status-changed", wrapped);
    return () => {
      ipcRenderer.removeListener("cybertrace:status-changed", wrapped);
    };
  },
});

contextBridge.exposeInMainWorld("cybertraceDesktop", cybertraceDesktopApi);
