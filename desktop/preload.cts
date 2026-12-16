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
  restartBackend(): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("cybertrace:restart-backend");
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
