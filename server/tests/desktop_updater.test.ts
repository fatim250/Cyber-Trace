import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import {
  compareSemver,
  DesktopUpdater,
  digestsMatchConstantTime,
  isAllowedUpdateUrl,
  isNewerVersion,
  parseSemver,
  parseSha256Sums,
  sanitizeUpdateFilename,
  selectReleaseAssets,
} from "../../desktop/services/updater.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cybertrace-updater-"));
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(content: Buffer | string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Desktop GitHub Releases Updater", () => {
  it("parses semantic versions strictly and blocks downgrades", () => {
    assert.deepEqual(parseSemver("v1.0.1")?.raw, "1.0.1");
    assert.equal(compareSemver("1.0.2", "1.0.1"), 1);
    assert.equal(compareSemver("1.0.1", "1.0.1"), 0);
    assert.equal(compareSemver("1.0.0", "1.0.1"), -1);
    assert.equal(compareSemver("1.1.0-rc.1", "1.1.0"), -1);
    assert.equal(isNewerVersion("v1.0.2", "1.0.1"), true);
    assert.equal(isNewerVersion("v1.0.0", "1.0.1"), false);
    assert.equal(isNewerVersion("invalid-tag", "1.0.1"), false);
  });

  it("enforces HTTPS GitHub host allowlist and safe filenames", () => {
    assert.equal(isAllowedUpdateUrl("https://api.github.com/repos/fatim250/Cyber-Trace/releases/latest"), true);
    assert.equal(isAllowedUpdateUrl("https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-1.0.2.AppImage"), true);
    assert.equal(isAllowedUpdateUrl("https://objects.githubusercontent.com/path/file"), true);
    assert.equal(isAllowedUpdateUrl("https://release-assets.githubusercontent.com/path/file"), true);

    assert.equal(isAllowedUpdateUrl("http://github.com/fatim250/Cyber-Trace/releases"), false);
    assert.equal(isAllowedUpdateUrl("https://evil.example.com/CyberTrace-1.0.2.AppImage"), false);
    assert.equal(isAllowedUpdateUrl("https://user:pass@github.com/file"), false);

    assert.equal(sanitizeUpdateFilename("CyberTrace-Setup-1.0.2.exe"), "CyberTrace-Setup-1.0.2.exe");
    assert.equal(sanitizeUpdateFilename("../evil.exe"), null);
    assert.equal(sanitizeUpdateFilename("sub/file.deb"), null);
    assert.equal(sanitizeUpdateFilename("sub\\file.exe"), null);
  });

  it("selects matching OS/architecture assets and parses SHA256SUMS.txt", () => {
    const assets = [
      {
        name: "CyberTrace-Setup-1.0.2.exe",
        size: 1000,
        browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-Setup-1.0.2.exe",
      },
      {
        name: "CyberTrace-1.0.2.AppImage",
        size: 2000,
        browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-1.0.2.AppImage",
      },
      {
        name: "CyberTrace-1.0.2.deb",
        size: 1500,
        browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-1.0.2.deb",
      },
      {
        name: "SHA256SUMS.txt",
        size: 256,
        browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/SHA256SUMS.txt",
      },
    ];

    const win = selectReleaseAssets(assets, "1.0.2", "win32", "x64");
    assert.equal(win.selectedAsset?.name, "CyberTrace-Setup-1.0.2.exe");
    assert.ok(win.checksumsAsset);

    const linux = selectReleaseAssets(assets, "1.0.2", "linux", "x64", { preferredFormat: "deb" });
    assert.equal(linux.selectedAsset?.name, "CyberTrace-1.0.2.deb");
    assert.equal(linux.availableAssets.length, 2);

    const mac = selectReleaseAssets(assets, "1.0.2", "darwin", "arm64");
    assert.equal(mac.selectedAsset, null);

    const digest = "a".repeat(64);
    const parsed = parseSha256Sums(`${digest}  CyberTrace-1.0.2.AppImage\n`);
    assert.equal(parsed.get("CyberTrace-1.0.2.AppImage"), digest);
    assert.equal(digestsMatchConstantTime(digest, digest.toUpperCase()), true);
    assert.equal(digestsMatchConstantTime(digest, "b".repeat(64)), false);
  });

  it("blocks downgrades and untrusted redirects cleanly", async () => {
    const updater = new DesktopUpdater({
      currentVersion: "1.0.2",
      userDataDir: makeTempDir(),
      platform: "linux",
      arch: "x64",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            tag_name: "v1.0.1",
            name: "Older Release",
            assets: [],
          }),
          { status: 200 },
        ),
    });

    const older = await updater.checkForUpdates();
    assert.equal(older.ok, true);
    assert.equal(older.updateAvailable, false);
    assert.equal(older.downgradeBlocked, true);

    const redirectUpdater = new DesktopUpdater({
      currentVersion: "1.0.1",
      userDataDir: makeTempDir(),
      platform: "linux",
      arch: "x64",
      fetchImpl: async () =>
        new Response("", {
          status: 302,
          headers: { location: "https://attacker.example.com/fake.json" },
        }),
    });

    const badRedirect = await redirectUpdater.checkForUpdates();
    assert.equal(badRedirect.ok, false);
    assert.match(badRedirect.message, /untrusted host/i);
  });

  it("downloads, verifies SHA-256, requires explicit confirmation, and guards against on-disk tampering", async () => {
    const payload = Buffer.from("CyberTrace-Mock-AppImage-Binary-Content");
    const expectedHash = sha256Hex(payload);
    const userDataDir = makeTempDir();
    let launchedFile: string | null = null;
    const progressPhases: string[] = [];

    const updater = new DesktopUpdater({
      currentVersion: "1.0.1",
      userDataDir,
      platform: "linux",
      arch: "x64",
      onProgress: (p) => progressPhases.push(p.phase),
      openInstaller: async (filePath) => {
        launchedFile = filePath;
        return { ok: true, launched: false, filePath, format: "AppImage", message: "Revealed" };
      },
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("/releases/latest")) {
          return new Response(
            JSON.stringify({
              tag_name: "v1.0.2",
              name: "CyberTrace Desktop v1.0.2",
              body: "Bug fixes and integrity updates.",
              html_url: "https://github.com/fatim250/Cyber-Trace/releases/tag/v1.0.2",
              assets: [
                {
                  name: "CyberTrace-1.0.2.AppImage",
                  size: payload.byteLength,
                  browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-1.0.2.AppImage",
                },
                {
                  name: "SHA256SUMS.txt",
                  size: 120,
                  browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/SHA256SUMS.txt",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/SHA256SUMS.txt")) {
          return new Response(`${expectedHash}  CyberTrace-1.0.2.AppImage\n`, { status: 200 });
        }
        if (url.endsWith("/CyberTrace-1.0.2.AppImage")) {
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(payload);
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { "content-length": String(payload.byteLength) },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const check = await updater.checkForUpdates();
    assert.equal(check.ok, true);
    assert.equal(check.updateAvailable, true);
    assert.equal(check.selectedAsset?.name, "CyberTrace-1.0.2.AppImage");
    assert.equal(check.checksumsAvailable, true);

    const download = await updater.downloadUpdate();
    assert.equal(download.ok, true);
    assert.equal(download.verified, true);
    assert.equal(download.sha256, expectedHash);
    assert.ok(progressPhases.includes("verifying"));
    assert.ok(progressPhases.includes("verified"));

    const refused = await updater.installVerifiedUpdate(false);
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "confirmation_required");
    assert.equal(launchedFile, null);

    // Tamper with downloaded file before confirmed install -> must delete & refuse!
    const tamperedPath = download.filePath!;
    fs.writeFileSync(tamperedPath, "tampered-bytes");
    const tamperResult = await updater.installVerifiedUpdate(true);
    assert.equal(tamperResult.ok, false);
    assert.equal(tamperResult.error, "checksum_mismatch");
    assert.equal(fs.existsSync(tamperedPath), false);
    assert.equal(launchedFile, null);

    // Re-download and confirm install succeeds cleanly
    const redownload = await updater.downloadUpdate();
    assert.equal(redownload.verified, true);
    const install = await updater.installVerifiedUpdate(true);
    assert.equal(install.ok, true);
    assert.equal(launchedFile, redownload.filePath);
  });

  it("discards downloads when SHA-256 checksum mismatches or SHA256SUMS.txt lacks the asset", async () => {
    const userDataDir = makeTempDir();
    const updater = new DesktopUpdater({
      currentVersion: "1.0.1",
      userDataDir,
      platform: "win32",
      arch: "x64",
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("/releases/latest")) {
          return new Response(
            JSON.stringify({
              tag_name: "v1.0.2",
              assets: [
                {
                  name: "CyberTrace-Setup-1.0.2.exe",
                  size: 16,
                  browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/CyberTrace-Setup-1.0.2.exe",
                },
                {
                  name: "SHA256SUMS.txt",
                  size: 100,
                  browser_download_url: "https://github.com/fatim250/Cyber-Trace/releases/download/v1.0.2/SHA256SUMS.txt",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/SHA256SUMS.txt")) {
          return new Response(`${"0".repeat(64)}  CyberTrace-Setup-1.0.2.exe\n`, { status: 200 });
        }
        return new Response("bad-binary-payload", { status: 200 });
      },
    });

    await updater.checkForUpdates();
    const res = await updater.downloadUpdate();
    assert.equal(res.ok, false);
    assert.equal(res.verified, false);
    assert.match(res.message, /mismatch/i);
    assert.equal(fs.existsSync(path.join(userDataDir, "updates", "CyberTrace-Setup-1.0.2.exe")), false);
    assert.equal(fs.existsSync(path.join(userDataDir, "updates", "CyberTrace-Setup-1.0.2.exe.part")), false);
  });
});
