import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { BackendManager, resolveBackendEntry } from "../../desktop/services/backendManager.ts";
import { DesktopConfigStore, type SafeStorageAdapter } from "../../desktop/services/configStore.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cybertrace-desktop-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Desktop ConfigStore & BackendManager Runtime", () => {
  it("persists database and AI preferences while preserving userData across upgrades", () => {
    const userDataDir = makeTempDir();
    const fakeSafeStorage: SafeStorageAdapter = {
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(`ENC:${plain}`, "utf8"),
      decryptString: (buf) => buf.toString("utf8").replace(/^ENC:/, ""),
    };

    const store = new DesktopConfigStore({
      userDataDir,
      safeStorage: fakeSafeStorage,
      env: {},
    });

    const initial = store.loadConfig();
    assert.equal(initial.onboardingCompleted, false);
    assert.equal(initial.database.port, 5432);

    store.saveDatabaseConfig(
      {
        host: "db.forensics.internal",
        port: 5433,
        database: "cybertrace_prod",
        user: "dfir_service",
        ssl: true,
        sslRejectUnauthorized: false,
      },
      "SuperSecretDbPass!42",
    );
    store.saveAiPreferences({
      primaryModel: "gemini-4-hydrogen",
      fallbackModel: "gemini-3.5-flash-lite",
      timeoutMs: 60000,
    });
    store.markOnboardingCompleted(true);

    // Re-instantiate store (simulating an app upgrade)
    const upgradedStore = new DesktopConfigStore({
      userDataDir,
      safeStorage: fakeSafeStorage,
      env: {},
    });
    const loaded = upgradedStore.loadConfig();
    assert.equal(loaded.onboardingCompleted, true);
    assert.ok(loaded.onboardingCompletedAt);
    assert.equal(loaded.database.host, "db.forensics.internal");
    assert.equal(loaded.database.port, 5433);
    assert.equal(loaded.database.database, "cybertrace_prod");
    assert.equal(loaded.database.ssl, true);
    assert.equal(loaded.database.sslRejectUnauthorized, false);
    assert.equal(loaded.aiPreferences.timeoutMs, 60000);
    assert.equal(upgradedStore.loadDatabasePassword(), "SuperSecretDbPass!42");

    // Ensure raw config and secret files do not store plaintext password when safeStorage is active
    const configText = fs.readFileSync(upgradedStore.configPath, "utf8");
    const secretText = fs.readFileSync(upgradedStore.secretPath, "utf8");
    assert.equal(configText.includes("SuperSecretDbPass!42"), false);
    assert.equal(secretText.includes("SuperSecretDbPass!42"), false);
    assert.ok(secretText.includes('"safeStorage"'));
  });

  it("manages backend child startup, loopback port discovery, log redaction, and graceful stop", async () => {
    const tempRoot = makeTempDir();
    const userDataDir = makeTempDir();
    const logsDir = path.join(userDataDir, "logs");

    fs.mkdirSync(path.join(tempRoot, "dist-server"), { recursive: true });
    fs.writeFileSync(path.join(tempRoot, "dist-server", "server.js"), "// stub", "utf8");

    const entry = resolveBackendEntry(tempRoot, true);
    assert.equal(entry.mode, "compiled");

    const store = new DesktopConfigStore({
      userDataDir,
      env: {},
    });
    store.saveDatabaseConfig(
      {
        host: "127.0.0.1",
        port: 5432,
        database: "cybertrace",
        user: "postgres",
        ssl: false,
        sslRejectUnauthorized: true,
      },
      "LeakCheckPassword999",
    );

    const statuses: string[] = [];
    let capturedEnv: NodeJS.ProcessEnv | undefined;

    class MockChild extends EventEmitter {
      stdout = new EventEmitter();
      stderr = new EventEmitter();
      killed = false;
      kill(signal?: string) {
        this.killed = true;
        setImmediate(() => this.emit("exit", 0, signal || "SIGTERM"));
        return true;
      }
    }

    const mockChild = new MockChild();
    const manager = new BackendManager({
      appRootDir: tempRoot,
      logsDir,
      configStore: store,
      isPackaged: true,
      onStatusChange: (status) => statuses.push(status.phase),
      spawnProcess: ((_cmd: string, _args: string[], opts: { env?: NodeJS.ProcessEnv }) => {
        capturedEnv = opts.env;
        setImmediate(() => {
          mockChild.stdout.emit("data", Buffer.from("Booting LeakCheckPassword999\n"));
          mockChild.stdout.emit("data", Buffer.from('CYBERTRACE_READY {"host":"127.0.0.1","port":45123}\n'));
        });
        return mockChild;
      }) as never,
      fetchImpl: (async (url: string | URL | Request) => {
        const target = String(url);
        if (target.endsWith("/health")) {
          return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
        }
        return new Response(JSON.stringify({ status: "ready" }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await manager.start();
    assert.equal(result.port, 45123);
    assert.equal(result.databaseReady, true);
    assert.equal(capturedEnv?.ELECTRON_RUN_AS_NODE, "1");
    assert.equal(capturedEnv?.CYBERTRACE_DESKTOP_MODE, "1");
    assert.equal(capturedEnv?.PORT, "0");
    assert.equal(capturedEnv?.HOST, "127.0.0.1");
    assert.ok(capturedEnv?.CYBERTRACE_DESKTOP_TOKEN && capturedEnv.CYBERTRACE_DESKTOP_TOKEN.length >= 32);

    const logContent = fs.readFileSync(path.join(logsDir, "backend.log"), "utf8");
    assert.equal(logContent.includes("LeakCheckPassword999"), false);
    assert.ok(logContent.includes("[REDACTED]"));

    await manager.stop();
    assert.equal(mockChild.killed, true);
    assert.ok(statuses.includes("starting"));
    assert.ok(statuses.includes("ready"));
    assert.ok(statuses.includes("stopped"));
  });

  it("disables implicit Electron Builder publishing across scripts and config", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8")) as {
      version: string;
      scripts: Record<string, string>;
    };
    for (const scriptName of ["dist:dir", "dist:linux", "dist:win"]) {
      const cmd = pkg.scripts[scriptName] || "";
      assert.ok(
        cmd.includes("--publish never"),
        `Expected ${scriptName} to include --publish never, got: ${cmd}`,
      );
    }

    const builderYml = fs.readFileSync(path.resolve("electron-builder.yml"), "utf8");
    assert.match(builderYml, /^publish:\s*null\s*$/m);

    const workflowYml = fs.readFileSync(path.resolve(".github/workflows/release.yml"), "utf8");
    assert.match(workflowYml, /^permissions:\s*\n\s+contents:\s*read/m);
    assert.match(workflowYml, /publish-release:[\s\S]*?contents:\s*write/);
    assert.match(workflowYml, /SHA256SUMS\.txt/);
    assert.match(workflowYml, /softprops\/action-gh-release@v2/);
  });
});
