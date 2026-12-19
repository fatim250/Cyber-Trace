import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  safeStorage,
  screen,
  session,
  shell,
  type BrowserWindowConstructorOptions,
  type IpcMainInvokeEvent,
} from "electron";

import { buildApplicationMenu } from "./menu.js";
import type {
  DesktopAiPreferencesInput,
  DesktopDatabaseConfigInput,
  DesktopOnboardingState,
  DesktopRuntimeInfo,
  DesktopStatusPayload,
} from "./preload.cjs";
import {
  buildDesktopCspHeader,
  isAllowedIpcSenderUrl,
  isAllowedOAuthPopupUrl,
  isLoopbackOrigin,
  redactUrlQuery,
  sanitizeExternalUrl,
} from "./security.js";
import { BackendManager } from "./services/backendManager.js";
import { DesktopConfigStore, type DesktopDatabaseConfig } from "./services/configStore.js";
import { probePostgresConnection } from "./services/dbProbe.js";
import { DesktopUpdater } from "./services/updater.js";
import { loadWindowState, saveWindowState } from "./windowState.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveAppRootDir(): string {
  const candidates = [
    path.resolve(__dirname, ".."),
    app.getAppPath(),
    process.cwd(),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "package.json"))) {
      return dir;
    }
  }
  return path.resolve(__dirname, "..");
}

function resolveDesktopAsset(...parts: string[]): string | undefined {
  const rootDir = resolveAppRootDir();
  const candidates = [
    path.join(rootDir, "desktop", "assets", ...parts),
    path.join(process.resourcesPath || rootDir, "desktop", "assets", ...parts),
    path.join(__dirname, "assets", ...parts),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function loadFirebaseConfigSummary(rootDir: string): {
  configured: boolean;
  projectId: string | null;
  authDomain: string | null;
} {
  const candidates = [
    process.env.CYBERTRACE_FIREBASE_CONFIG?.trim(),
    path.join(rootDir, "firebase-applet-config.json"),
    path.join(process.resourcesPath || rootDir, "firebase-applet-config.json"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as {
          projectId?: string;
          authDomain?: string;
          apiKey?: string;
        };
        if (parsed?.projectId && parsed?.authDomain && parsed?.apiKey) {
          return {
            configured: true,
            projectId: parsed.projectId.trim(),
            authDomain: parsed.authDomain.trim(),
          };
        }
      }
    } catch {
      // Ignore malformed candidate and continue
    }
  }

  return { configured: false, projectId: null, authDomain: null };
}

function hasEnvAiApiKey(): boolean {
  return Boolean(
    process.env.GEMINI_API_KEY?.trim() ||
      process.env.AI_assistan?.trim() ||
      process.env.AI_ASSISTANT?.trim() ||
      process.env.AI_ASSISTANT_API_KEY?.trim(),
  );
}

// Keep "localhost" bound deterministically to 127.0.0.1 for Firebase Authorized Domains
app.commandLine.appendSwitch("host-resolver-rules", "MAP localhost 127.0.0.1");

if (process.platform === "win32") {
  app.setAppUserModelId("com.cybertrace.desktop");
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

const appRootDir = resolveAppRootDir();
const isDev = process.env.CYBERTRACE_DESKTOP_DEV === "1" || !app.isPackaged;
const firebaseSummary = loadFirebaseConfigSummary(appRootDir);
const firebaseAuthDomain = firebaseSummary.authDomain || "";
const loadingHtmlPath = fs.existsSync(path.join(appRootDir, "desktop", "loading.html"))
  ? path.join(appRootDir, "desktop", "loading.html")
  : path.join(__dirname, "loading.html");
const loadingFileUrl = pathToFileURL(loadingHtmlPath).toString();

let mainWindow: BrowserWindow | null = null;
let activeBackendPort: number | null = null;
let isQuitting = false;
let configStore: DesktopConfigStore | null = null;
let backendManager: BackendManager | null = null;
let desktopUpdater: DesktopUpdater | null = null;

let currentStatus: DesktopStatusPayload = {
  phase: "starting",
  message: "Initializing CyberTrace Desktop shell...",
  backendPort: null,
  databaseReady: false,
};

function getLogsDirectory(): string {
  const logsDir = path.join(app.getPath("userData"), "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  return logsDir;
}

function getWindowStatePath(): string {
  return path.join(app.getPath("userData"), "window-state.json");
}

function getConfigStore(): DesktopConfigStore {
  if (!configStore) {
    configStore = new DesktopConfigStore({
      userDataDir: app.getPath("userData"),
      safeStorage,
    });
  }
  return configStore;
}

function getBackendManager(): BackendManager {
  if (!backendManager) {
    backendManager = new BackendManager({
      appRootDir,
      logsDir: getLogsDirectory(),
      configStore: getConfigStore(),
      isPackaged: app.isPackaged,
      onStatusChange: (next) => {
        activeBackendPort = next.backendPort ?? activeBackendPort;
        if (next.phase === "stopped" || next.phase === "error") {
          activeBackendPort = null;
        }
        broadcastStatus(next);
      },
    });
  }
  return backendManager;
}

function getDesktopUpdater(): DesktopUpdater {
  if (!desktopUpdater) {
    desktopUpdater = new DesktopUpdater({
      currentVersion: app.getVersion(),
      userDataDir: app.getPath("userData"),
      platform: process.platform,
      arch: process.arch,
      onProgress: (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("cybertrace:update-progress", progress);
        }
      },
      openInstaller: async (filePath, format) => {
        if (process.platform === "win32" && format === "exe") {
          const openErr = await shell.openPath(filePath);
          if (openErr) {
            shell.showItemInFolder(filePath);
            return {
              ok: false,
              launched: false,
              filePath,
              format,
              error: openErr,
              message: `Could not launch installer automatically (${openErr}). File revealed in folder.`,
            };
          }
          return {
            ok: true,
            launched: true,
            filePath,
            format,
            message: "Installer launched. Close CyberTrace if prompted by Windows Setup.",
          };
        }

        // Linux: avoid silent privilege escalation; reveal verified package for manual install/launch
        shell.showItemInFolder(filePath);
        return {
          ok: true,
          launched: false,
          filePath,
          format,
          message:
            format === "deb"
              ? `Verified .deb package revealed. Install with: sudo apt install "${filePath}"`
              : `Verified AppImage revealed and marked executable. Run "${filePath}" to launch the new version.`,
        };
      },
    });
  }
  return desktopUpdater;
}

function broadcastStatus(next: DesktopStatusPayload) {
  currentStatus = next;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("cybertrace:status-changed", next);
  }
}

function assertTrustedIpcSender(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  if (!isAllowedIpcSenderUrl(senderUrl, activeBackendPort, loadingFileUrl)) {
    throw new Error(`Untrusted IPC sender rejected: ${redactUrlQuery(senderUrl)}`);
  }
}

function sanitizeDbInput(raw: unknown, fallback: DesktopDatabaseConfig): DesktopDatabaseConfig & { password?: string } {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<DesktopDatabaseConfigInput>;
  const port = Number(input.port);
  return {
    host: typeof input.host === "string" && input.host.trim() ? input.host.trim().slice(0, 255) : fallback.host,
    port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : fallback.port,
    database:
      typeof input.database === "string" && input.database.trim()
        ? input.database.trim().slice(0, 128)
        : fallback.database,
    user: typeof input.user === "string" && input.user.trim() ? input.user.trim().slice(0, 128) : fallback.user,
    ssl: typeof input.ssl === "boolean" ? input.ssl : fallback.ssl,
    sslRejectUnauthorized:
      typeof input.sslRejectUnauthorized === "boolean"
        ? input.sslRejectUnauthorized
        : fallback.sslRejectUnauthorized,
    password: typeof input.password === "string" ? input.password : undefined,
  };
}

function checkUserDataWritable(): boolean {
  try {
    const dir = app.getPath("userData");
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function hardenOAuthPopup(popupWindow: BrowserWindow) {
  const { webContents } = popupWindow;

  webContents.on("will-navigate", (event, targetUrl) => {
    if (
      isAllowedOAuthPopupUrl(targetUrl, firebaseAuthDomain) ||
      isLoopbackOrigin(targetUrl, activeBackendPort)
    ) {
      return;
    }
    event.preventDefault();
    console.warn(`Blocked untrusted popup navigation to ${redactUrlQuery(targetUrl)}`);
  });

  webContents.on("will-redirect", (event, targetUrl) => {
    if (
      isAllowedOAuthPopupUrl(targetUrl, firebaseAuthDomain) ||
      isLoopbackOrigin(targetUrl, activeBackendPort)
    ) {
      return;
    }
    event.preventDefault();
    console.warn(`Blocked untrusted popup redirect to ${redactUrlQuery(targetUrl)}`);
  });

  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
}

function configureSessionSecurity() {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    const allowedFromApp =
      permission === "fullscreen" ||
      permission === "clipboard-sanitized-write";
    return allowedFromApp && isLoopbackOrigin(requestingOrigin, activeBackendPort);
  });

  defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    const allowed =
      (permission === "fullscreen" || permission === "clipboard-sanitized-write") &&
      isLoopbackOrigin(url, activeBackendPort);
    callback(allowed);
  });

  defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const manager = backendManager;
    if (manager && activeBackendPort && isLoopbackOrigin(details.url, activeBackendPort)) {
      const parsed = new URL(details.url);
      if (parsed.pathname.startsWith("/api/") || parsed.pathname === "/health/ready") {
        const headers = { ...(details.requestHeaders || {}) };
        headers["X-CyberTrace-Desktop-Token"] = manager.getDesktopToken();
        callback({ requestHeaders: headers });
        return;
      }
    }
    callback({});
  });

  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (
      details.resourceType === "mainFrame" &&
      isLoopbackOrigin(details.url, activeBackendPort)
    ) {
      const origin = new URL(details.url).origin;
      const headers = { ...(details.responseHeaders || {}) };
      delete headers["Content-Security-Policy"];
      delete headers["content-security-policy"];
      headers["Content-Security-Policy"] = [buildDesktopCspHeader(origin, firebaseAuthDomain)];
      callback({ responseHeaders: headers });
      return;
    }
    callback({});
  });
}

function createMainWindow(): BrowserWindow {
  const displays = screen.getAllDisplays().map((d) => d.workArea);
  const savedBounds = loadWindowState(
    getWindowStatePath(),
    { width: 1380, height: 880, isMaximized: false },
    displays,
  );

  const iconFile =
    process.platform === "win32"
      ? resolveDesktopAsset("icon.ico") || resolveDesktopAsset("icon.png")
      : resolveDesktopAsset("icon.png");

  const preloadPath = path.join(__dirname, "preload.cjs");

  const windowOptions: BrowserWindowConstructorOptions = {
    x: savedBounds.x,
    y: savedBounds.y,
    width: savedBounds.width,
    height: savedBounds.height,
    minWidth: 1024,
    minHeight: 680,
    title: "CyberTrace Desktop",
    backgroundColor: "#080e18",
    show: false,
    ...(iconFile ? { icon: iconFile } : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: true,
    },
  };

  const win = new BrowserWindow(windowOptions);

  if (savedBounds.isMaximized) {
    win.maximize();
  }

  win.once("ready-to-show", () => {
    win.show();
  });

  const persistCurrentBounds = () => {
    if (win.isDestroyed()) return;
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    saveWindowState(getWindowStatePath(), {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      isMaximized,
    });
  };

  win.on("close", persistCurrentBounds);
  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.webContents.on("will-navigate", (event, targetUrl) => {
    if (
      isLoopbackOrigin(targetUrl, activeBackendPort) ||
      targetUrl === loadingFileUrl
    ) {
      return;
    }
    event.preventDefault();
    const safeExternal = sanitizeExternalUrl(targetUrl);
    if (safeExternal) {
      void shell.openExternal(safeExternal);
    } else {
      console.warn(`Blocked unsafe main-window navigation to ${redactUrlQuery(targetUrl)}`);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedOAuthPopupUrl(url, firebaseAuthDomain)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: win,
          modal: false,
          backgroundColor: "#0f172a",
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false,
          },
        },
      };
    }

    const safeExternal = sanitizeExternalUrl(url);
    if (safeExternal) {
      void shell.openExternal(safeExternal);
    }
    return { action: "deny" };
  });

  win.webContents.on("did-create-window", (childWindow) => {
    hardenOAuthPopup(childWindow);
  });

  return win;
}

async function restartAndReloadWindow(): Promise<{ ok: boolean; port?: number; databaseReady?: boolean; error?: string }> {
  try {
    const manager = getBackendManager();
    const { port, databaseReady } = await manager.restart();
    activeBackendPort = port;
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(`http://localhost:${port}/`);
    }
    return { ok: true, port, databaseReady };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to restart local forensic backend.",
    };
  }
}

function registerIpcHandlers() {
  ipcMain.handle("cybertrace:get-runtime-info", (event): DesktopRuntimeInfo => {
    assertTrustedIpcSender(event);
    return {
      appName: app.getName(),
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      backendStatus: currentStatus,
      userDataPath: app.getPath("userData"),
      logsPath: getLogsDirectory(),
    };
  });

  ipcMain.handle("cybertrace:get-logs-path", (event): string => {
    assertTrustedIpcSender(event);
    return getLogsDirectory();
  });

  ipcMain.handle("cybertrace:open-logs-folder", async (event) => {
    assertTrustedIpcSender(event);
    const logsDir = getLogsDirectory();
    const errMessage = await shell.openPath(logsDir);
    if (errMessage) {
      return { ok: false, path: logsDir, error: errMessage };
    }
    return { ok: true, path: logsDir };
  });

  ipcMain.handle("cybertrace:open-external", async (event, rawUrl: unknown) => {
    assertTrustedIpcSender(event);
    if (typeof rawUrl !== "string") {
      return { ok: false, error: "Invalid external URL argument." };
    }
    const safeUrl = sanitizeExternalUrl(rawUrl);
    if (!safeUrl) {
      return { ok: false, error: "Only HTTPS external URLs are permitted." };
    }
    await shell.openExternal(safeUrl);
    return { ok: true };
  });

  ipcMain.handle("cybertrace:restart-backend", async (event) => {
    assertTrustedIpcSender(event);
    return restartAndReloadWindow();
  });

  ipcMain.handle("cybertrace:get-onboarding-state", async (event): Promise<DesktopOnboardingState> => {
    assertTrustedIpcSender(event);
    const store = getConfigStore();
    const cfg = store.loadConfig();
    const manager = getBackendManager();
    const databaseReady = manager.getPort() ? await manager.refreshReadiness() : false;
    const frontendIndex = path.join(appRootDir, "frontend", "dist", "index.html");

    const updatedStatus: DesktopStatusPayload = {
      ...currentStatus,
      databaseReady,
    };
    currentStatus = updatedStatus;

    return {
      needsOnboarding: !cfg.onboardingCompleted || !databaseReady,
      onboardingCompleted: cfg.onboardingCompleted,
      onboardingCompletedAt: cfg.onboardingCompletedAt,
      hasStoredDbPassword: store.hasDatabasePassword(),
      database: cfg.database,
      aiPreferences: cfg.aiPreferences,
      systemChecks: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.versions.node,
        electronVersion: process.versions.electron,
        userDataWritable: checkUserDataWritable(),
        safeStorageAvailable: store.isSafeStorageAvailable(),
        frontendBundleReady: fs.existsSync(frontendIndex),
      },
      firebaseStatus: firebaseSummary,
      aiReadiness: {
        envConfigured: hasEnvAiApiKey(),
        primaryModel: cfg.aiPreferences.primaryModel,
        fallbackModel: cfg.aiPreferences.fallbackModel,
        timeoutMs: cfg.aiPreferences.timeoutMs,
      },
      backendStatus: updatedStatus,
    };
  });

  ipcMain.handle("cybertrace:test-db-connection", async (event, rawConfig: unknown) => {
    assertTrustedIpcSender(event);
    const store = getConfigStore();
    const current = store.loadConfig();
    const parsed = sanitizeDbInput(rawConfig, current.database);
    const effectivePassword =
      parsed.password !== undefined && parsed.password.length > 0
        ? parsed.password
        : store.loadDatabasePassword();
    return probePostgresConnection(parsed, effectivePassword);
  });

  ipcMain.handle(
    "cybertrace:save-db-config",
    async (event, rawConfig: unknown, rawOptions?: { restart?: boolean }) => {
      assertTrustedIpcSender(event);
      try {
        const store = getConfigStore();
        const current = store.loadConfig();
        const parsed = sanitizeDbInput(rawConfig, current.database);
        store.saveDatabaseConfig(parsed, parsed.password);
        if (rawOptions?.restart !== false) {
          const restarted = await restartAndReloadWindow();
          return {
            ok: restarted.ok,
            databaseReady: restarted.databaseReady,
            error: restarted.error,
          };
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Could not save database configuration.",
        };
      }
    },
  );

  ipcMain.handle(
    "cybertrace:save-ai-preferences",
    async (event, rawPrefs: unknown, rawOptions?: { restart?: boolean }) => {
      assertTrustedIpcSender(event);
      try {
        const store = getConfigStore();
        const prefs = (rawPrefs && typeof rawPrefs === "object" ? rawPrefs : {}) as Partial<DesktopAiPreferencesInput>;
        const updated = store.saveAiPreferences(prefs);
        if (rawOptions?.restart) {
          await restartAndReloadWindow();
        }
        return { ok: true, aiPreferences: updated.aiPreferences };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Could not save AI preferences.",
        };
      }
    },
  );

  ipcMain.handle("cybertrace:complete-onboarding", async (event) => {
    assertTrustedIpcSender(event);
    const store = getConfigStore();
    const updated = store.markOnboardingCompleted(true);
    return {
      ok: true,
      onboardingCompletedAt: updated.onboardingCompletedAt,
    };
  });

  ipcMain.handle("cybertrace:reopen-onboarding", async (event) => {
    assertTrustedIpcSender(event);
    const store = getConfigStore();
    store.markOnboardingCompleted(false);
    return { ok: true };
  });

  ipcMain.handle("cybertrace:check-for-updates", async (event) => {
    assertTrustedIpcSender(event);
    return getDesktopUpdater().checkForUpdates();
  });

  ipcMain.handle("cybertrace:download-update", async (event, rawOptions?: unknown) => {
    assertTrustedIpcSender(event);
    const opts =
      rawOptions && typeof rawOptions === "object"
        ? (rawOptions as { preferredFormat?: unknown })
        : {};
    const preferredFormat =
      opts.preferredFormat === "AppImage" || opts.preferredFormat === "deb"
        ? opts.preferredFormat
        : undefined;
    return getDesktopUpdater().downloadUpdate({ preferredFormat });
  });

  ipcMain.handle("cybertrace:cancel-update-download", async (event) => {
    assertTrustedIpcSender(event);
    return getDesktopUpdater().cancelDownload();
  });

  ipcMain.handle("cybertrace:install-update", async (event, rawConfirmed: unknown) => {
    assertTrustedIpcSender(event);
    return getDesktopUpdater().installVerifiedUpdate(rawConfirmed === true);
  });
}

function setupApplicationMenu() {
  const menu = buildApplicationMenu({
    isDev,
    onNavigateRoute: (routePath) => {
      if (!mainWindow || mainWindow.isDestroyed() || !activeBackendPort) return;
      const safePath = routePath.startsWith("/") ? routePath : `/${routePath}`;
      void mainWindow.loadURL(`http://localhost:${activeBackendPort}${safePath}`);
    },
    onReload: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reload();
      }
    },
    onOpenLogsFolder: () => {
      void shell.openPath(getLogsDirectory());
    },
    onRestartBackend: () => {
      void restartAndReloadWindow();
    },
    onShowAbout: () => {
      const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const detail = [
        `Version: ${app.getVersion()}`,
        `Electron: ${process.versions.electron}`,
        `Platform: ${process.platform} (${process.arch})`,
        `User Data: ${app.getPath("userData")}`,
      ].join("\n");
      if (parent) {
        void dialog.showMessageBox(parent, {
          type: "info",
          title: "About CyberTrace Desktop",
          message: "CyberTrace Desktop",
          detail,
        });
      } else {
        void dialog.showMessageBox({
          type: "info",
          title: "About CyberTrace Desktop",
          message: "CyberTrace Desktop",
          detail,
        });
      }
    },
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
  });
  Menu.setApplicationMenu(menu);
}

app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on("before-quit", (event) => {
  if (isQuitting) return;
  isQuitting = true;
  if (backendManager) {
    event.preventDefault();
    void backendManager.stop().finally(() => {
      app.quit();
    });
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" || isQuitting) {
    app.quit();
  }
});

if (gotSingleInstanceLock) {
  void app.whenReady().then(async () => {
    registerIpcHandlers();
    configureSessionSecurity();
    setupApplicationMenu();

    mainWindow = createMainWindow();

    const configuredUrl = process.env.CYBERTRACE_DESKTOP_URL?.trim();
    if (configuredUrl && isLoopbackOrigin(configuredUrl)) {
      const parsed = new URL(configuredUrl);
      activeBackendPort = Number(parsed.port);
      broadcastStatus({
        phase: "ready",
        message: "Connected to local CyberTrace backend.",
        backendPort: activeBackendPort,
        databaseReady: true,
      });
      await mainWindow.loadURL(parsed.toString());
      return;
    }

    await mainWindow.loadFile(loadingHtmlPath);
    const manager = getBackendManager();
    try {
      const { port, databaseReady } = await manager.start();
      activeBackendPort = port;
      if (mainWindow && !mainWindow.isDestroyed()) {
        await mainWindow.loadURL(`http://localhost:${port}/`);
      }
      broadcastStatus({
        phase: "ready",
        message: databaseReady
          ? "CyberTrace services and PostgreSQL are connected."
          : "CyberTrace local service started. Complete database setup to continue.",
        backendPort: port,
        databaseReady,
      });
    } catch (err) {
      broadcastStatus({
        phase: "error",
        message: err instanceof Error ? err.message : "Failed to start local CyberTrace backend.",
        backendPort: null,
        databaseReady: false,
      });
    }
  });
}
