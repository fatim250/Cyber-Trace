import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  type BrowserWindowConstructorOptions,
  type IpcMainInvokeEvent,
} from "electron";

import { buildApplicationMenu } from "./menu.js";
import type { DesktopRuntimeInfo, DesktopStatusPayload } from "./preload.cjs";
import {
  buildDesktopCspHeader,
  isAllowedIpcSenderUrl,
  isAllowedOAuthPopupUrl,
  isLoopbackOrigin,
  redactUrlQuery,
  sanitizeExternalUrl,
} from "./security.js";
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
    path.join(__dirname, "assets", ...parts),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function loadFirebaseAuthDomain(rootDir: string): string {
  const candidates = [
    process.env.CYBERTRACE_FIREBASE_CONFIG?.trim(),
    path.join(rootDir, "firebase-applet-config.json"),
    path.join(process.resourcesPath || rootDir, "firebase-applet-config.json"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as { authDomain?: string };
        if (parsed?.authDomain) {
          return parsed.authDomain.trim();
        }
      }
    } catch {
      // Ignore malformed candidate and fall through
    }
  }
  return "";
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
const firebaseAuthDomain = loadFirebaseAuthDomain(appRootDir);
const loadingHtmlPath = fs.existsSync(path.join(appRootDir, "desktop", "loading.html"))
  ? path.join(appRootDir, "desktop", "loading.html")
  : path.join(__dirname, "loading.html");
const loadingFileUrl = pathToFileURL(loadingHtmlPath).toString();

let mainWindow: BrowserWindow | null = null;
let activeBackendPort: number | null = null;
let isQuitting = false;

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

  // Strict main-window navigation guard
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

  // Allow Firebase/Google OAuth popups in-app; open safe https links externally; deny all else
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
    // Stage D will wire BackendManager.restart() here
    return { ok: false, error: "Local backend manager will be connected in Stage D." };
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
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reload();
      }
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

app.on("before-quit", () => {
  isQuitting = true;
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

    // Optional Stage C override URL (Stage D wires managed loopback backend here)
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
    } else {
      await mainWindow.loadFile(loadingHtmlPath);
      broadcastStatus({
        phase: "starting",
        message: "Desktop shell ready. Backend process manager will connect in Stage D.",
        backendPort: null,
        databaseReady: false,
      });
    }
  });
}
