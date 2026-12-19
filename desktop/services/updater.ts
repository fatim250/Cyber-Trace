import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const OFFICIAL_RELEASES_API_URL =
  "https://api.github.com/repos/fatim250/Cyber-Trace/releases/latest";

const ALLOWED_UPDATE_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

const MAX_REDIRECTS = 5;
const MAX_CHECKSUMS_BYTES = 256 * 1024;
const MAX_DOWNLOAD_BYTES = 600 * 1024 * 1024;
const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]+$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  raw: string;
}

export interface GitHubReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

export interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

export interface UpdateAssetInfo {
  name: string;
  size: number;
  downloadUrl: string;
  format: "exe" | "AppImage" | "deb";
}

export interface UpdateCheckResult {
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
  selectedAsset: UpdateAssetInfo | null;
  availableAssets: UpdateAssetInfo[];
  checksumsAvailable: boolean;
  checkedAt: string;
  error?: string;
  message: string;
}

export interface UpdateProgressPayload {
  phase: "downloading" | "verifying" | "verified" | "cancelled" | "error";
  fileName: string | null;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface UpdateDownloadResult {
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

export interface UpdateInstallResult {
  ok: boolean;
  launched?: boolean;
  filePath?: string;
  format?: "exe" | "AppImage" | "deb";
  error?: string;
  message: string;
}

export interface DesktopUpdaterOptions {
  currentVersion: string;
  userDataDir: string;
  platform?: NodeJS.Platform;
  arch?: string;
  isAppImage?: boolean;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (progress: UpdateProgressPayload) => void;
  openInstaller?: (filePath: string, format: "exe" | "AppImage" | "deb") => Promise<UpdateInstallResult>;
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = String(raw || "").trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
    raw: cleaned,
  };
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return 0;

  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i++) {
    const partA = a.prerelease[i];
    const partB = b.prerelease[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;

    const numA = /^\d+$/.test(partA) ? Number(partA) : NaN;
    const numB = /^\d+$/.test(partB) ? Number(partB) : NaN;
    if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
      return numA > numB ? 1 : -1;
    }
    if (!Number.isNaN(numA)) return -1;
    if (!Number.isNaN(numB)) return 1;
    return partA > partB ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const parsedCandidate = parseSemver(candidate);
  const parsedCurrent = parseSemver(current);
  if (!parsedCandidate || !parsedCurrent) return false;
  return compareSemver(parsedCandidate.raw, parsedCurrent.raw) > 0;
}

export function isAllowedUpdateUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  return ALLOWED_UPDATE_HOSTS.has(parsed.hostname.toLowerCase());
}

export function sanitizeUpdateFilename(name: string): string | null {
  const trimmed = String(name || "").trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (trimmed.includes("/") || trimmed.includes("\\")) return null;
  if (path.basename(trimmed) !== trimmed) return null;
  if (!SAFE_FILENAME_RE.test(trimmed)) return null;
  return trimmed;
}

export function parseSha256Sums(text: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = String(text || "").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const rawName = match[2].trim().replace(/^\.\//, "");
    const safeName = sanitizeUpdateFilename(rawName);
    if (safeName && SHA256_HEX_RE.test(hash)) {
      map.set(safeName, hash);
    }
  }
  return map;
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export function digestsMatchConstantTime(expectedHex: string, actualHex: string): boolean {
  if (!SHA256_HEX_RE.test(expectedHex) || !SHA256_HEX_RE.test(actualHex)) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "hex");
  const actualBuf = Buffer.from(actualHex.toLowerCase(), "hex");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function selectReleaseAssets(
  assets: GitHubReleaseAsset[],
  version: string,
  platform: NodeJS.Platform,
  arch: string,
  options?: { isAppImage?: boolean; preferredFormat?: "AppImage" | "deb" },
): {
  selectedAsset: UpdateAssetInfo | null;
  availableAssets: UpdateAssetInfo[];
  checksumsAsset: GitHubReleaseAsset | null;
} {
  const safeVersion = parseSemver(version)?.raw || version.replace(/^v/i, "");
  const byName = new Map<string, GitHubReleaseAsset>();
  for (const asset of Array.isArray(assets) ? assets : []) {
    const safeName = sanitizeUpdateFilename(asset?.name || "");
    if (safeName && isAllowedUpdateUrl(asset?.browser_download_url || "")) {
      byName.set(safeName, { ...asset, name: safeName });
    }
  }

  const checksumsAsset = byName.get("SHA256SUMS.txt") || null;
  const availableAssets: UpdateAssetInfo[] = [];

  if (platform === "win32" && arch === "x64") {
    const exeName = `CyberTrace-Setup-${safeVersion}.exe`;
    const match = byName.get(exeName);
    if (match) {
      availableAssets.push({
        name: match.name,
        size: Number(match.size) || 0,
        downloadUrl: match.browser_download_url,
        format: "exe",
      });
    }
  } else if (platform === "linux" && arch === "x64") {
    const appImageName = `CyberTrace-${safeVersion}.AppImage`;
    const debName = `CyberTrace-${safeVersion}.deb`;
    const appImage = byName.get(appImageName);
    const deb = byName.get(debName);
    if (appImage) {
      availableAssets.push({
        name: appImage.name,
        size: Number(appImage.size) || 0,
        downloadUrl: appImage.browser_download_url,
        format: "AppImage",
      });
    }
    if (deb) {
      availableAssets.push({
        name: deb.name,
        size: Number(deb.size) || 0,
        downloadUrl: deb.browser_download_url,
        format: "deb",
      });
    }
  }

  let selectedAsset: UpdateAssetInfo | null = null;
  if (availableAssets.length > 0) {
    if (options?.preferredFormat) {
      selectedAsset = availableAssets.find((a) => a.format === options.preferredFormat) || null;
    }
    if (!selectedAsset && platform === "linux") {
      if (options?.isAppImage) {
        selectedAsset =
          availableAssets.find((a) => a.format === "AppImage") || availableAssets[0];
      } else {
        selectedAsset =
          availableAssets.find((a) => a.format === "AppImage") ||
          availableAssets.find((a) => a.format === "deb") ||
          availableAssets[0];
      }
    }
    if (!selectedAsset) {
      selectedAsset = availableAssets[0];
    }
  }

  return { selectedAsset, availableAssets, checksumsAsset };
}

interface VerifiedDownloadRecord {
  version: string;
  fileName: string;
  filePath: string;
  sha256: string;
  format: "exe" | "AppImage" | "deb";
}

export class DesktopUpdater {
  private readonly currentVersion: string;
  private readonly updatesDir: string;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly isAppImage: boolean;
  private readonly apiUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onProgress?: (progress: UpdateProgressPayload) => void;
  private readonly openInstaller?: DesktopUpdaterOptions["openInstaller"];

  private lastCheck: {
    version: string;
    availableAssets: UpdateAssetInfo[];
    checksumsUrl: string | null;
  } | null = null;
  private activeAbortController: AbortController | null = null;
  private verifiedDownload: VerifiedDownloadRecord | null = null;

  constructor(options: DesktopUpdaterOptions) {
    this.currentVersion = parseSemver(options.currentVersion)?.raw || options.currentVersion;
    this.updatesDir = path.resolve(options.userDataDir, "updates");
    this.platform = options.platform || process.platform;
    this.arch = options.arch || process.arch;
    this.isAppImage = options.isAppImage ?? Boolean(process.env.APPIMAGE);
    this.apiUrl = options.apiUrl || OFFICIAL_RELEASES_API_URL;
    this.fetchImpl = options.fetchImpl || fetch;
    this.onProgress = options.onProgress;
    this.openInstaller = options.openInstaller;
  }

  getUpdatesDir(): string {
    return this.updatesDir;
  }

  getVerifiedDownload(): VerifiedDownloadRecord | null {
    return this.verifiedDownload ? { ...this.verifiedDownload } : null;
  }

  private resolveConfinedPath(fileName: string): string {
    const safeName = sanitizeUpdateFilename(fileName);
    if (!safeName) {
      throw new Error("Invalid update asset filename.");
    }
    fs.mkdirSync(this.updatesDir, { recursive: true });
    const resolved = path.resolve(this.updatesDir, safeName);
    if (!resolved.startsWith(`${this.updatesDir}${path.sep}`)) {
      throw new Error("Update target path escaped the application updates directory.");
    }
    return resolved;
  }

  private async fetchWithAllowlistedRedirects(
    initialUrl: string,
    options?: { accept?: string; signal?: AbortSignal; timeoutMs?: number },
  ): Promise<Response> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isAllowedUpdateUrl(currentUrl)) {
        throw new Error("Blocked update request to an untrusted host or non-HTTPS URL.");
      }

      const timeoutSignal = options?.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined;
      const signal =
        options?.signal && timeoutSignal
          ? AbortSignal.any([options.signal, timeoutSignal])
          : options?.signal || timeoutSignal;

      const res = await this.fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal,
        headers: {
          Accept: options?.accept || "application/octet-stream",
          "User-Agent": `CyberTrace-Desktop/${this.currentVersion}`,
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new Error(`Update server returned HTTP ${res.status} without a redirect target.`);
        }
        const resolvedNext = new URL(location, currentUrl).toString();
        if (!isAllowedUpdateUrl(resolvedNext)) {
          throw new Error("Blocked update redirect to an untrusted host or non-HTTPS URL.");
        }
        currentUrl = resolvedNext;
        continue;
      }

      return res;
    }

    throw new Error("Too many redirects while contacting the CyberTrace release server.");
  }

  async checkForUpdates(): Promise<UpdateCheckResult> {
    const checkedAt = new Date().toISOString();
    try {
      const res = await this.fetchWithAllowlistedRedirects(this.apiUrl, {
        accept: "application/vnd.github+json",
        timeoutMs: 15000,
      });

      if (res.status === 404) {
        return {
          ok: true,
          currentVersion: this.currentVersion,
          latestVersion: null,
          updateAvailable: false,
          downgradeBlocked: false,
          releaseName: null,
          releaseNotes: "",
          releaseUrl: null,
          publishedAt: null,
          platform: this.platform,
          arch: this.arch,
          selectedAsset: null,
          availableAssets: [],
          checksumsAvailable: false,
          checkedAt,
          message: "No published GitHub release was found yet for CyberTrace.",
        };
      }

      if (!res.ok) {
        throw new Error(`GitHub Releases API returned HTTP ${res.status}.`);
      }

      const payload = (await res.json()) as GitHubReleasePayload;
      if (payload.draft || payload.prerelease) {
        return {
          ok: true,
          currentVersion: this.currentVersion,
          latestVersion: null,
          updateAvailable: false,
          downgradeBlocked: false,
          releaseName: null,
          releaseNotes: "",
          releaseUrl: null,
          publishedAt: null,
          platform: this.platform,
          arch: this.arch,
          selectedAsset: null,
          availableAssets: [],
          checksumsAvailable: false,
          checkedAt,
          message: "No stable release is currently published.",
        };
      }

      const parsedLatest = parseSemver(payload.tag_name || "");
      if (!parsedLatest) {
        throw new Error("Latest release tag is not a valid semantic version.");
      }

      const comparison = compareSemver(parsedLatest.raw, this.currentVersion);
      const updateAvailable = comparison > 0;
      const downgradeBlocked = comparison < 0;

      const { selectedAsset, availableAssets, checksumsAsset } = selectReleaseAssets(
        payload.assets || [],
        parsedLatest.raw,
        this.platform,
        this.arch,
        { isAppImage: this.isAppImage },
      );

      this.lastCheck = updateAvailable
        ? {
            version: parsedLatest.raw,
            availableAssets,
            checksumsUrl: checksumsAsset?.browser_download_url || null,
          }
        : null;

      const safeReleaseUrl =
        payload.html_url && isAllowedUpdateUrl(payload.html_url) ? payload.html_url : null;

      let message = `CyberTrace ${this.currentVersion} is up to date.`;
      if (downgradeBlocked) {
        message = `Installed version (${this.currentVersion}) is newer than the latest published release (${parsedLatest.raw}). Downgrades are blocked.`;
      } else if (updateAvailable && !selectedAsset) {
        message = `Version ${parsedLatest.raw} is available, but no compatible installer exists for ${this.platform} (${this.arch}).`;
      } else if (updateAvailable && !checksumsAsset) {
        message = `Version ${parsedLatest.raw} is available, but SHA256SUMS.txt is missing so automatic download is blocked.`;
      } else if (updateAvailable) {
        message = `CyberTrace ${parsedLatest.raw} is available for download with SHA-256 verification.`;
      }

      return {
        ok: true,
        currentVersion: this.currentVersion,
        latestVersion: parsedLatest.raw,
        updateAvailable,
        downgradeBlocked,
        releaseName: typeof payload.name === "string" ? payload.name.slice(0, 160) : null,
        releaseNotes: typeof payload.body === "string" ? payload.body.slice(0, 12000) : "",
        releaseUrl: safeReleaseUrl,
        publishedAt: typeof payload.published_at === "string" ? payload.published_at : null,
        platform: this.platform,
        arch: this.arch,
        selectedAsset,
        availableAssets,
        checksumsAvailable: Boolean(checksumsAsset),
        checkedAt,
        message,
      };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : "Could not check GitHub Releases for updates.";
      return {
        ok: false,
        currentVersion: this.currentVersion,
        latestVersion: null,
        updateAvailable: false,
        downgradeBlocked: false,
        releaseName: null,
        releaseNotes: "",
        releaseUrl: null,
        publishedAt: null,
        platform: this.platform,
        arch: this.arch,
        selectedAsset: null,
        availableAssets: [],
        checksumsAvailable: false,
        checkedAt,
        error: errorMsg,
        message: errorMsg,
      };
    }
  }

  cancelDownload(): { ok: boolean } {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
      return { ok: true };
    }
    return { ok: false };
  }

  async downloadUpdate(options?: { preferredFormat?: "AppImage" | "deb" }): Promise<UpdateDownloadResult> {
    if (!this.lastCheck) {
      return {
        ok: false,
        verified: false,
        error: "no_update_checked",
        message: "Check for updates first before downloading an installer.",
      };
    }

    if (!isNewerVersion(this.lastCheck.version, this.currentVersion)) {
      return {
        ok: false,
        verified: false,
        error: "downgrade_blocked",
        message: "Selected release is not newer than the installed version.",
      };
    }

    const asset = options?.preferredFormat
      ? this.lastCheck.availableAssets.find((a) => a.format === options.preferredFormat) || null
      : this.lastCheck.availableAssets[0] || null;

    if (!asset) {
      return {
        ok: false,
        verified: false,
        error: "unsupported_platform",
        message: `No compatible installer package was found for ${this.platform} (${this.arch}).`,
      };
    }

    if (!this.lastCheck.checksumsUrl || !isAllowedUpdateUrl(this.lastCheck.checksumsUrl)) {
      return {
        ok: false,
        verified: false,
        error: "missing_checksums",
        message: "SHA256SUMS.txt is missing from this release. Download refused for safety.",
      };
    }

    if (this.activeAbortController) {
      return {
        ok: false,
        verified: false,
        error: "download_in_progress",
        message: "An update download is already in progress.",
      };
    }

    const controller = new AbortController();
    this.activeAbortController = controller;
    this.verifiedDownload = null;

    let finalPath = "";
    let partPath = "";

    try {
      finalPath = this.resolveConfinedPath(asset.name);
      partPath = this.resolveConfinedPath(`${asset.name}.part`);

      // 1. Download and parse SHA256SUMS.txt first so we never keep an asset with no expected hash
      const sumsRes = await this.fetchWithAllowlistedRedirects(this.lastCheck.checksumsUrl, {
        accept: "text/plain",
        signal: controller.signal,
        timeoutMs: 15000,
      });
      if (!sumsRes.ok) {
        throw new Error(`Could not download SHA256SUMS.txt (HTTP ${sumsRes.status}).`);
      }
      const sumsText = await sumsRes.text();
      if (Buffer.byteLength(sumsText, "utf8") > MAX_CHECKSUMS_BYTES) {
        throw new Error("SHA256SUMS.txt exceeded the maximum permitted size.");
      }
      const checksums = parseSha256Sums(sumsText);
      const expectedSha256 = checksums.get(asset.name);
      if (!expectedSha256) {
        throw new Error(`SHA256SUMS.txt does not contain an entry for ${asset.name}.`);
      }

      // 2. Stream installer download to .part file
      const res = await this.fetchWithAllowlistedRedirects(asset.downloadUrl, {
        accept: "application/octet-stream",
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`Update download failed (HTTP ${res.status}).`);
      }

      const declaredTotal = Number(res.headers.get("content-length")) || asset.size || 0;
      if (declaredTotal > MAX_DOWNLOAD_BYTES) {
        throw new Error("Update package exceeds the maximum permitted download size.");
      }

      const writer = fs.createWriteStream(partPath, { mode: 0o600 });
      const hash = crypto.createHash("sha256");
      let receivedBytes = 0;

      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          receivedBytes += value.byteLength;
          if (receivedBytes > MAX_DOWNLOAD_BYTES) {
            throw new Error("Update download exceeded the maximum permitted file size.");
          }

          hash.update(value);
          await new Promise<void>((resolve, reject) => {
            writer.write(value, (writeErr) => (writeErr ? reject(writeErr) : resolve()));
          });

          const totalBytes = declaredTotal > 0 ? declaredTotal : receivedBytes;
          const percent = Math.min(99, Math.round((receivedBytes / Math.max(totalBytes, 1)) * 100));
          this.onProgress?.({
            phase: "downloading",
            fileName: asset.name,
            receivedBytes,
            totalBytes,
            percent,
            message: `Downloading ${asset.name} (${percent}%)…`,
          });
        }

        await new Promise<void>((resolve, reject) => {
          writer.end((endErr?: Error | null) => (endErr ? reject(endErr) : resolve()));
        });
      } catch (streamErr) {
        writer.destroy();
        throw streamErr;
      }

      // 3. Verify SHA-256 checksum in constant time
      this.onProgress?.({
        phase: "verifying",
        fileName: asset.name,
        receivedBytes,
        totalBytes: receivedBytes,
        percent: 100,
        message: "Verifying SHA-256 checksum against SHA256SUMS.txt…",
      });

      const actualSha256 = hash.digest("hex");
      if (!digestsMatchConstantTime(expectedSha256, actualSha256)) {
        safeUnlink(partPath);
        throw new Error(
          `SHA-256 checksum mismatch for ${asset.name}. The downloaded file was discarded.`,
        );
      }

      if (fs.existsSync(finalPath)) {
        safeUnlink(finalPath);
      }
      fs.renameSync(partPath, finalPath);

      this.verifiedDownload = {
        version: this.lastCheck.version,
        fileName: asset.name,
        filePath: finalPath,
        sha256: actualSha256,
        format: asset.format,
      };

      this.onProgress?.({
        phase: "verified",
        fileName: asset.name,
        receivedBytes,
        totalBytes: receivedBytes,
        percent: 100,
        message: `Verified ${asset.name} (SHA-256 matched). Ready to install.`,
      });

      return {
        ok: true,
        verified: true,
        version: this.lastCheck.version,
        fileName: asset.name,
        filePath: finalPath,
        sha256: actualSha256,
        format: asset.format,
        message: `Downloaded and verified ${asset.name} (SHA-256 matched).`,
      };
    } catch (err) {
      safeUnlink(partPath);
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError"));
      const msg = isAbort
        ? "Update download cancelled."
        : err instanceof Error
          ? err.message
          : "Update download failed.";

      this.onProgress?.({
        phase: isAbort ? "cancelled" : "error",
        fileName: asset.name,
        receivedBytes: 0,
        totalBytes: 0,
        percent: 0,
        message: msg,
      });

      return {
        ok: false,
        verified: false,
        cancelled: isAbort,
        error: isAbort ? "cancelled" : "download_failed",
        message: msg,
      };
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
    }
  }

  async installVerifiedUpdate(confirmed: boolean): Promise<UpdateInstallResult> {
    if (confirmed !== true) {
      return {
        ok: false,
        error: "confirmation_required",
        message: "Explicit user confirmation is required before installing an update.",
      };
    }

    const record = this.verifiedDownload;
    if (!record) {
      return {
        ok: false,
        error: "no_verified_update",
        message: "No SHA-256 verified update package is ready to install.",
      };
    }

    const resolved = this.resolveConfinedPath(record.fileName);
    if (resolved !== record.filePath || !fs.existsSync(resolved)) {
      this.verifiedDownload = null;
      return {
        ok: false,
        error: "update_file_missing",
        message: "The verified update package could not be found on disk. Please download it again.",
      };
    }

    // Re-verify SHA-256 immediately before launching to guard against on-disk tampering
    const currentHash = await computeFileSha256(resolved);
    if (!digestsMatchConstantTime(record.sha256, currentHash)) {
      safeUnlink(resolved);
      this.verifiedDownload = null;
      return {
        ok: false,
        error: "checksum_mismatch",
        message: "Update file failed final SHA-256 integrity re-check and was deleted.",
      };
    }

    if (record.format === "AppImage" && this.platform === "linux") {
      try {
        fs.chmodSync(resolved, 0o755);
      } catch {
        // Non-fatal if filesystem ignores chmod
      }
    }

    if (this.openInstaller) {
      return this.openInstaller(resolved, record.format);
    }

    return {
      ok: true,
      launched: false,
      filePath: resolved,
      format: record.format,
      message: `Verified update saved at ${resolved}.`,
    };
  }
}

function safeUnlink(targetPath: string): void {
  if (!targetPath) return;
  try {
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  } catch {
    // Best-effort cleanup
  }
}
