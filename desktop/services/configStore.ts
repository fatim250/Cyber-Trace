import fs from "node:fs";
import path from "node:path";

export interface DesktopDatabaseConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: boolean;
  sslRejectUnauthorized: boolean;
}

export interface DesktopAiPreferences {
  primaryModel: string;
  fallbackModel: string;
  timeoutMs: number;
}

export interface DesktopLaunchPreferences {
  restoreLastRoute: boolean;
}

export interface DesktopStoredConfig {
  version: number;
  onboardingCompleted: boolean;
  onboardingCompletedAt: string | null;
  database: DesktopDatabaseConfig;
  aiPreferences: DesktopAiPreferences;
  launchPreferences: DesktopLaunchPreferences;
}

export interface SafeStorageAdapter {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface StoredSecretEnvelope {
  scheme: "safeStorage" | "obfuscated-fallback";
  payload: string;
  updatedAt: string;
}

const CONFIG_VERSION = 1;
const CONFIG_FILE_NAME = "desktop-config.json";
const SECRET_FILE_NAME = "desktop-secrets.enc";

function defaultConfigFromEnv(env: NodeJS.ProcessEnv = process.env): DesktopStoredConfig {
  const parsedPort = Number(env.SQL_PORT);
  const parsedTimeout = Number(env.ASSISTANT_TIMEOUT_MS);
  const sslRaw = (env.SQL_SSL || "").trim().toLowerCase();
  const sslEnabled = sslRaw === "true" || sslRaw === "1" || sslRaw === "require";

  return {
    version: CONFIG_VERSION,
    onboardingCompleted: false,
    onboardingCompletedAt: null,
    database: {
      host: env.SQL_HOST?.trim() || "127.0.0.1",
      port: Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 5432,
      database: env.SQL_DB_NAME?.trim() || "cybertrace",
      user: env.SQL_USER?.trim() || "postgres",
      ssl: sslEnabled,
      sslRejectUnauthorized: env.SQL_SSL_REJECT_UNAUTHORIZED !== "false",
    },
    aiPreferences: {
      primaryModel: env.CYBERTRACE_AI_PRIMARY_MODEL?.trim() || "gemini-4-hydrogen",
      fallbackModel: env.CYBERTRACE_AI_FALLBACK_MODEL?.trim() || "gemini-3.5-flash-lite",
      timeoutMs:
        Number.isFinite(parsedTimeout) && parsedTimeout >= 5000 && parsedTimeout <= 120000
          ? Math.trunc(parsedTimeout)
          : 45000,
    },
    launchPreferences: {
      restoreLastRoute: true,
    },
  };
}

function writeAtomicFile(filePath: string, content: string, mode = 0o600): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, content, { encoding: "utf8", mode });
  try {
    fs.chmodSync(tempPath, mode);
  } catch {
    // chmod may be a no-op on Windows filesystems
  }
  fs.renameSync(tempPath, filePath);
}

function sanitizeDatabaseConfig(
  raw: Partial<DesktopDatabaseConfig> | undefined,
  fallback: DesktopDatabaseConfig,
): DesktopDatabaseConfig {
  const port = Number(raw?.port);
  return {
    host: typeof raw?.host === "string" && raw.host.trim() ? raw.host.trim().slice(0, 255) : fallback.host,
    port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : fallback.port,
    database:
      typeof raw?.database === "string" && raw.database.trim()
        ? raw.database.trim().slice(0, 128)
        : fallback.database,
    user: typeof raw?.user === "string" && raw.user.trim() ? raw.user.trim().slice(0, 128) : fallback.user,
    ssl: typeof raw?.ssl === "boolean" ? raw.ssl : fallback.ssl,
    sslRejectUnauthorized:
      typeof raw?.sslRejectUnauthorized === "boolean"
        ? raw.sslRejectUnauthorized
        : fallback.sslRejectUnauthorized,
  };
}

function sanitizeAiPreferences(
  raw: Partial<DesktopAiPreferences> | undefined,
  fallback: DesktopAiPreferences,
): DesktopAiPreferences {
  const timeoutMs = Number(raw?.timeoutMs);
  return {
    primaryModel:
      typeof raw?.primaryModel === "string" && raw.primaryModel.trim()
        ? raw.primaryModel.trim().slice(0, 100)
        : fallback.primaryModel,
    fallbackModel:
      typeof raw?.fallbackModel === "string" && raw.fallbackModel.trim()
        ? raw.fallbackModel.trim().slice(0, 100)
        : fallback.fallbackModel,
    timeoutMs:
      Number.isFinite(timeoutMs) && timeoutMs >= 5000 && timeoutMs <= 120000
        ? Math.trunc(timeoutMs)
        : fallback.timeoutMs,
  };
}

export class DesktopConfigStore {
  readonly userDataDir: string;
  readonly configPath: string;
  readonly secretPath: string;
  private readonly safeStorage?: SafeStorageAdapter;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: {
    userDataDir: string;
    safeStorage?: SafeStorageAdapter;
    env?: NodeJS.ProcessEnv;
  }) {
    this.userDataDir = options.userDataDir;
    this.configPath = path.join(this.userDataDir, CONFIG_FILE_NAME);
    this.secretPath = path.join(this.userDataDir, SECRET_FILE_NAME);
    this.safeStorage = options.safeStorage;
    this.env = options.env || process.env;
  }

  hasExistingConfigFile(): boolean {
    return fs.existsSync(this.configPath);
  }

  isSafeStorageAvailable(): boolean {
    try {
      return Boolean(this.safeStorage?.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  loadConfig(): DesktopStoredConfig {
    const defaults = defaultConfigFromEnv(this.env);
    try {
      if (!fs.existsSync(this.configPath)) {
        return defaults;
      }
      const parsed = JSON.parse(fs.readFileSync(this.configPath, "utf8")) as Partial<DesktopStoredConfig>;
      return {
        version: typeof parsed.version === "number" ? parsed.version : CONFIG_VERSION,
        onboardingCompleted: Boolean(parsed.onboardingCompleted),
        onboardingCompletedAt:
          typeof parsed.onboardingCompletedAt === "string" ? parsed.onboardingCompletedAt : null,
        database: sanitizeDatabaseConfig(parsed.database, defaults.database),
        aiPreferences: sanitizeAiPreferences(parsed.aiPreferences, defaults.aiPreferences),
        launchPreferences: {
          restoreLastRoute:
            typeof parsed.launchPreferences?.restoreLastRoute === "boolean"
              ? parsed.launchPreferences.restoreLastRoute
              : defaults.launchPreferences.restoreLastRoute,
        },
      };
    } catch {
      return defaults;
    }
  }

  saveConfig(next: DesktopStoredConfig): DesktopStoredConfig {
    const current = this.loadConfig();
    const sanitized: DesktopStoredConfig = {
      version: CONFIG_VERSION,
      onboardingCompleted: Boolean(next.onboardingCompleted),
      onboardingCompletedAt: next.onboardingCompletedAt || null,
      database: sanitizeDatabaseConfig(next.database, current.database),
      aiPreferences: sanitizeAiPreferences(next.aiPreferences, current.aiPreferences),
      launchPreferences: {
        restoreLastRoute:
          typeof next.launchPreferences?.restoreLastRoute === "boolean"
            ? next.launchPreferences.restoreLastRoute
            : current.launchPreferences.restoreLastRoute,
      },
    };
    writeAtomicFile(this.configPath, `${JSON.stringify(sanitized, null, 2)}\n`, 0o600);
    return sanitized;
  }

  saveDatabaseConfig(
    partialDb: Partial<DesktopDatabaseConfig>,
    password?: string | null,
  ): DesktopStoredConfig {
    const current = this.loadConfig();
    const updated = this.saveConfig({
      ...current,
      database: sanitizeDatabaseConfig(partialDb, current.database),
    });
    if (typeof password === "string" && password.length > 0) {
      this.saveDatabasePassword(password);
    }
    return updated;
  }

  saveAiPreferences(partialAi: Partial<DesktopAiPreferences>): DesktopStoredConfig {
    const current = this.loadConfig();
    return this.saveConfig({
      ...current,
      aiPreferences: sanitizeAiPreferences(partialAi, current.aiPreferences),
    });
  }

  markOnboardingCompleted(completed = true): DesktopStoredConfig {
    const current = this.loadConfig();
    return this.saveConfig({
      ...current,
      onboardingCompleted: completed,
      onboardingCompletedAt: completed ? current.onboardingCompletedAt || new Date().toISOString() : null,
    });
  }

  hasDatabasePassword(): boolean {
    return Boolean(this.loadDatabasePassword());
  }

  saveDatabasePassword(password: string): void {
    const canEncrypt = this.isSafeStorageAvailable();
    const envelope: StoredSecretEnvelope = canEncrypt && this.safeStorage
      ? {
          scheme: "safeStorage",
          payload: this.safeStorage.encryptString(password).toString("base64"),
          updatedAt: new Date().toISOString(),
        }
      : {
          scheme: "obfuscated-fallback",
          payload: Buffer.from(password, "utf8").toString("base64"),
          updatedAt: new Date().toISOString(),
        };
    writeAtomicFile(this.secretPath, `${JSON.stringify(envelope, null, 2)}\n`, 0o600);
  }

  loadDatabasePassword(): string {
    try {
      if (fs.existsSync(this.secretPath)) {
        const envelope = JSON.parse(
          fs.readFileSync(this.secretPath, "utf8"),
        ) as Partial<StoredSecretEnvelope>;
        if (typeof envelope.payload === "string" && envelope.payload.length > 0) {
          if (envelope.scheme === "safeStorage" && this.safeStorage && this.isSafeStorageAvailable()) {
            return this.safeStorage.decryptString(Buffer.from(envelope.payload, "base64"));
          }
          if (envelope.scheme === "obfuscated-fallback") {
            return Buffer.from(envelope.payload, "base64").toString("utf8");
          }
        }
      }
    } catch {
      // Fall back to environment password if secret store cannot be decoded
    }
    return this.env.SQL_PASSWORD || "";
  }
}
