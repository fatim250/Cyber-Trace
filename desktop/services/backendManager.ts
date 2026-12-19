import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { DesktopStatusPayload } from "../preload.cjs";
import type { DesktopConfigStore } from "./configStore.js";

const MAX_LOG_SIZE_BYTES = 2 * 1024 * 1024;
const READY_LINE_PREFIX = "CYBERTRACE_READY ";
const STARTUP_TIMEOUT_MS = 20000;
const STOP_GRACE_TIMEOUT_MS = 4000;
const MAX_AUTO_RESTARTS = 3;

export interface BackendLaunchSpec {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
}

export interface BackendManagerOptions {
  appRootDir: string;
  logsDir: string;
  configStore: DesktopConfigStore;
  isPackaged: boolean;
  onStatusChange?: (status: DesktopStatusPayload) => void;
  spawnProcess?: typeof spawn;
  fetchImpl?: typeof fetch;
}

function redactSecrets(line: string, secrets: string[]): string {
  let clean = line;
  for (const secret of secrets) {
    if (secret && secret.length >= 3) {
      clean = clean.split(secret).join("[REDACTED]");
    }
  }
  return clean
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]")
    .replace(/\bsk-[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]")
    .replace(/\bghp_[0-9A-Za-z]{20,}/g, "[REDACTED_TOKEN]")
    .replace(/\bBearer\s+[0-9A-Za-z._~+/-]+=*/gi, "Bearer [REDACTED_TOKEN]");
}

function rotateLogIfOversized(logFilePath: string): void {
  try {
    if (!fs.existsSync(logFilePath)) return;
    const stats = fs.statSync(logFilePath);
    if (stats.size < MAX_LOG_SIZE_BYTES) return;
    const secondBackup = `${logFilePath}.2`;
    const firstBackup = `${logFilePath}.1`;
    if (fs.existsSync(secondBackup)) fs.unlinkSync(secondBackup);
    if (fs.existsSync(firstBackup)) fs.renameSync(firstBackup, secondBackup);
    fs.renameSync(logFilePath, firstBackup);
  } catch {
    // Best-effort log rotation
  }
}

export function resolveBackendEntry(appRootDir: string, isPackaged: boolean): {
  mode: "compiled" | "tsx";
  entryFile: string;
  tsxCliPath?: string;
} {
  const distServerEntry = path.join(appRootDir, "dist-server", "server.js");
  const sourceServerEntry = path.join(appRootDir, "server.ts");

  if (isPackaged || fs.existsSync(distServerEntry)) {
    return { mode: "compiled", entryFile: distServerEntry };
  }

  const tsxCliCandidate = path.join(appRootDir, "node_modules", "tsx", "dist", "cli.mjs");
  if (fs.existsSync(sourceServerEntry) && fs.existsSync(tsxCliCandidate)) {
    return { mode: "tsx", entryFile: sourceServerEntry, tsxCliPath: tsxCliCandidate };
  }

  return { mode: "compiled", entryFile: distServerEntry };
}

export class BackendManager {
  private readonly appRootDir: string;
  private readonly logsDir: string;
  private readonly configStore: DesktopConfigStore;
  private readonly isPackaged: boolean;
  private readonly onStatusChange?: (status: DesktopStatusPayload) => void;
  private readonly spawnProcess: typeof spawn;
  private readonly fetchImpl: typeof fetch;

  private child: ChildProcess | null = null;
  private desktopToken: string = crypto.randomBytes(32).toString("hex");
  private activePort: number | null = null;
  private databaseReady = false;
  private intentionalStop = false;
  private unexpectedRestartCount = 0;
  private startPromise: Promise<{ port: number; databaseReady: boolean }> | null = null;

  constructor(options: BackendManagerOptions) {
    this.appRootDir = options.appRootDir;
    this.logsDir = options.logsDir;
    this.configStore = options.configStore;
    this.isPackaged = options.isPackaged;
    this.onStatusChange = options.onStatusChange;
    this.spawnProcess = options.spawnProcess || spawn;
    this.fetchImpl = options.fetchImpl || fetch;
  }

  getDesktopToken(): string {
    return this.desktopToken;
  }

  getPort(): number | null {
    return this.activePort;
  }

  isDatabaseReady(): boolean {
    return this.databaseReady;
  }

  buildChildEnv(): { env: NodeJS.ProcessEnv; secretsToRedact: string[] } {
    const config = this.configStore.loadConfig();
    const dbPassword = this.configStore.loadDatabasePassword();
    const frontendDistDir = path.join(this.appRootDir, "frontend", "dist");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: "0",
      HOST: "127.0.0.1",
      CYBERTRACE_DESKTOP_MODE: "1",
      CYBERTRACE_DESKTOP_TOKEN: this.desktopToken,
      CYBERTRACE_FRONTEND_DIST: frontendDistDir,
      NODE_ENV: this.isPackaged ? "production" : process.env.NODE_ENV || "development",
      SQL_HOST: config.database.host,
      SQL_PORT: String(config.database.port),
      SQL_DB_NAME: config.database.database,
      SQL_USER: config.database.user,
      SQL_PASSWORD: dbPassword,
      SQL_SSL: config.database.ssl ? "true" : "false",
      SQL_SSL_REJECT_UNAUTHORIZED: config.database.sslRejectUnauthorized ? "true" : "false",
      CYBERTRACE_AI_PRIMARY_MODEL: config.aiPreferences.primaryModel,
      CYBERTRACE_AI_FALLBACK_MODEL: config.aiPreferences.fallbackModel,
      ASSISTANT_TIMEOUT_MS: String(config.aiPreferences.timeoutMs),
    };

    const firebaseCandidate = this.isPackaged
      ? path.join(process.resourcesPath || this.appRootDir, "firebase-applet-config.json")
      : path.join(this.appRootDir, "firebase-applet-config.json");
    if (fs.existsSync(firebaseCandidate)) {
      env.CYBERTRACE_FIREBASE_CONFIG = firebaseCandidate;
    }

    return {
      env,
      secretsToRedact: [dbPassword, this.desktopToken, process.env.GEMINI_API_KEY || ""].filter(Boolean),
    };
  }

  private emitStatus(status: DesktopStatusPayload): void {
    this.onStatusChange?.(status);
  }

  private appendLogLine(line: string): void {
    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      const logPath = path.join(this.logsDir, "backend.log");
      rotateLogIfOversized(logPath);
      fs.appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`, "utf8");
    } catch {
      // Avoid crashing desktop shell on log write failures
    }
  }

  async refreshReadiness(): Promise<boolean> {
    if (!this.activePort) {
      this.databaseReady = false;
      return false;
    }
    try {
      const res = await this.fetchImpl(`http://127.0.0.1:${this.activePort}/health/ready`, {
        headers: {
          "X-CyberTrace-Desktop-Token": this.desktopToken,
        },
        signal: AbortSignal.timeout(4000),
      });
      this.databaseReady = res.ok;
      return res.ok;
    } catch {
      this.databaseReady = false;
      return false;
    }
  }

  async start(): Promise<{ port: number; databaseReady: boolean }> {
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.startInternal().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startInternal(): Promise<{ port: number; databaseReady: boolean }> {
    this.intentionalStop = false;
    this.desktopToken = crypto.randomBytes(32).toString("hex");
    this.activePort = null;
    this.databaseReady = false;

    this.emitStatus({
      phase: "starting",
      message: "Starting local CyberTrace forensic service...",
      backendPort: null,
      databaseReady: false,
    });

    const entry = resolveBackendEntry(this.appRootDir, this.isPackaged);
    if (!fs.existsSync(entry.entryFile)) {
      const errMsg = `Compiled backend entrypoint missing (${entry.entryFile}). Run npm run build:backend.`;
      this.appendLogLine(`[error] ${errMsg}`);
      this.emitStatus({
        phase: "error",
        message: errMsg,
        backendPort: null,
        databaseReady: false,
      });
      throw new Error(errMsg);
    }

    const { env, secretsToRedact } = this.buildChildEnv();
    const args = entry.mode === "tsx" && entry.tsxCliPath ? [entry.tsxCliPath, entry.entryFile] : [entry.entryFile];

    const child = this.spawnProcess(process.execPath, args, {
      cwd: this.appRootDir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;

    const port = await new Promise<number>((resolve, reject) => {
      let settled = false;
      let stdoutBuffer = "";

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("Timed out waiting for local CyberTrace backend startup."));
        }
      }, STARTUP_TIMEOUT_MS);

      const handleLine = (source: "stdout" | "stderr", rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        const safeLine = redactSecrets(line, secretsToRedact);
        this.appendLogLine(`[${source}] ${safeLine}`);

        if (source === "stdout" && line.startsWith(READY_LINE_PREFIX) && !settled) {
          try {
            const payload = JSON.parse(line.slice(READY_LINE_PREFIX.length)) as { port?: number };
            if (typeof payload.port === "number" && payload.port > 0) {
              settled = true;
              clearTimeout(timeout);
              resolve(payload.port);
            }
          } catch {
            // Keep reading in case partial line
          }
        }
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        stdoutBuffer += chunk.toString("utf8");
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() || "";
        for (const line of lines) handleLine("stdout", line);
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const lines = chunk.toString("utf8").split(/\r?\n/);
        for (const line of lines) handleLine("stderr", line);
      });

      child.once("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      });

      child.once("exit", (code, signal) => {
        this.appendLogLine(`[lifecycle] backend exited (code=${code ?? "null"}, signal=${signal ?? "null"})`);
        if (this.child === child) {
          this.child = null;
        }
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(`Local backend exited during startup (code=${code ?? "unknown"}).`));
          return;
        }
        if (!this.intentionalStop) {
          this.activePort = null;
          this.databaseReady = false;
          void this.handleUnexpectedExit();
        }
      });
    });

    this.activePort = port;
    this.unexpectedRestartCount = 0;

    // Verify /health responds, then probe /health/ready non-fatally so onboarding wizard can launch cleanly
    await this.waitForHttpHealth(port);
    const dbReady = await this.refreshReadiness();

    this.emitStatus({
      phase: "ready",
      message: dbReady
        ? "CyberTrace services and PostgreSQL are connected."
        : "CyberTrace local service started. Complete database setup to continue.",
      backendPort: port,
      databaseReady: dbReady,
    });

    return { port, databaseReady: dbReady };
  }

  private async waitForHttpHealth(port: number): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const res = await this.fetchImpl(`http://127.0.0.1:${port}/health`, {
          signal: AbortSignal.timeout(1500),
        });
        if (res.ok) return;
      } catch {
        // Retry shortly
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error("Local backend failed /health verification.");
  }

  private async handleUnexpectedExit(): Promise<void> {
    if (this.unexpectedRestartCount >= MAX_AUTO_RESTARTS) {
      this.emitStatus({
        phase: "error",
        message: "Local forensic backend stopped unexpectedly. Check logs or retry startup.",
        backendPort: null,
        databaseReady: false,
      });
      return;
    }

    this.unexpectedRestartCount += 1;
    const delayMs = 600 * this.unexpectedRestartCount;
    this.emitStatus({
      phase: "starting",
      message: `Recovering local backend (attempt ${this.unexpectedRestartCount}/${MAX_AUTO_RESTARTS})...`,
      backendPort: null,
      databaseReady: false,
    });
    await new Promise((r) => setTimeout(r, delayMs));
    if (!this.intentionalStop) {
      try {
        await this.start();
      } catch (err) {
        this.emitStatus({
          phase: "error",
          message: err instanceof Error ? err.message : "Failed to restart local backend.",
          backendPort: null,
          databaseReady: false,
        });
      }
    }
  }

  async stop(): Promise<void> {
    this.intentionalStop = true;
    this.activePort = null;
    this.databaseReady = false;

    const proc = this.child;
    if (!proc) {
      this.emitStatus({
        phase: "stopped",
        message: "Local forensic backend stopped.",
        backendPort: null,
        databaseReady: false,
      });
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            proc.kill("SIGKILL");
          } catch {
            // Ignore already exited
          }
          resolve();
        }
      }, STOP_GRACE_TIMEOUT_MS);

      proc.once("exit", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      });

      try {
        proc.kill("SIGTERM");
      } catch {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve();
        }
      }
    });

    this.child = null;
    this.emitStatus({
      phase: "stopped",
      message: "Local forensic backend stopped.",
      backendPort: null,
      databaseReady: false,
    });
  }

  async restart(): Promise<{ port: number; databaseReady: boolean }> {
    await this.stop();
    return this.start();
  }
}
