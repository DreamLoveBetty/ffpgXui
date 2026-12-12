import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type {
  AppSettings,
  ErrorInfo,
  HotUpdateManifest,
  HotUpdateStatus
} from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';
import { extractTarGz } from './tarGz';
import {
  compareSemver,
  getVersionBundleDir,
  readHotUpdateStateSync,
  validateExtractedBundleDirSync,
  writeHotUpdateStateSync,
  type HotUpdateBootContext
} from './hotUpdateState';

const execFileAsync = promisify(execFile);

const DEFAULT_RELEASE_URL = 'https://github.com/DreamLoveBetty/ffpgXui/releases/latest';
const DEFAULT_MANIFEST_URL =
  process.env['FFPGX_HOTUPDATE_MANIFEST_URL'] ||
  'https://github.com/DreamLoveBetty/ffpgXui/releases/latest/download/hotupdate-manifest.json';

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;

export interface FetchUpdateBytesOptions {
  proxyMode: AppSettings['downloadProxyMode'];
  proxyUrl?: string | null;
  timeoutMs: number;
  maxBytes: number;
  onProgress?: (percent: number) => void;
}

export type FetchUpdateBytesFn = (
  url: string,
  options: FetchUpdateBytesOptions
) => Promise<Buffer>;

export interface HotUpdateManagerDeps {
  bootContext: HotUpdateBootContext;
  getSettings: () => Promise<AppSettings>;
  relaunchApp: () => void;
  onStatusChange?: (status: HotUpdateStatus) => void;
  manifestUrl?: string;
  fetchBytes?: FetchUpdateBytesFn;
}

function isValidManifestObject(raw: unknown): raw is HotUpdateManifest {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<HotUpdateManifest>;
  if (obj.schemaVersion !== 1) return false;
  if (typeof obj.version !== 'string' || !/^\d+\.\d+\.\d+/.test(obj.version.trim())) return false;
  if (typeof obj.minShellVersion !== 'string' || !/^\d+\.\d+\.\d+/.test(obj.minShellVersion.trim())) {
    return false;
  }
  if (typeof obj.bundleUrl !== 'string' || !/^https?:\/\//i.test(obj.bundleUrl)) return false;
  if (typeof obj.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(obj.sha256.trim())) return false;
  if (typeof obj.sizeBytes !== 'number' || !Number.isFinite(obj.sizeBytes) || obj.sizeBytes <= 0) {
    return false;
  }
  return true;
}

async function defaultFetchBytes(url: string, options: FetchUpdateBytesOptions): Promise<Buffer> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported update URL protocol: ${parsed.protocol}`);
  }

  if (options.proxyMode === 'custom' && options.proxyUrl?.trim()) {
    const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
    options.onProgress?.(20);
    const maxTimeSec = String(Math.max(5, Math.ceil(options.timeoutMs / 1000)));
    const { stdout } = await execFileAsync(
      curlCmd,
      [
        '--http1.1',
        '-fsSL',
        '--max-filesize',
        String(options.maxBytes),
        '--connect-timeout',
        '10',
        '--max-time',
        maxTimeSec,
        '--proxy',
        options.proxyUrl.trim(),
        '--',
        url
      ],
      {
        encoding: 'buffer',
        timeout: options.timeoutMs + 2000,
        windowsHide: true,
        maxBuffer: options.maxBytes + 64 * 1024
      }
    );
    options.onProgress?.(90);
    const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    if (buf.length === 0 || buf.length > options.maxBytes) {
      throw new Error('Downloaded update payload exceeded limits');
    }
    return buf;
  }

  type FetchLike = (targetUrl: string, init?: RequestInit) => Promise<Response>;
  let fetchFn: FetchLike = (targetUrl, init) => globalThis.fetch(targetUrl, init);

  if (options.proxyMode === 'system' && Boolean(process.versions.electron)) {
    try {
      const electron = await import('electron');
      if (electron.net && typeof electron.net.fetch === 'function') {
        const netFetch = electron.net.fetch.bind(electron.net);
        fetchFn = (targetUrl, init) => netFetch(targetUrl, init);
      }
    } catch {
      // Fallback to Node global fetch in unit tests
    }
  }

  const res = await fetchFn(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(options.timeoutMs)
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }

  const lenRaw = res.headers.get('content-length');
  const expectedTotal = lenRaw ? Number.parseInt(lenRaw, 10) : 0;
  if (Number.isFinite(expectedTotal) && expectedTotal > options.maxBytes) {
    throw new Error('Update package exceeds size limit');
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length === 0 || buf.length > options.maxBytes) {
      throw new Error('Invalid downloaded payload size');
    }
    options.onProgress?.(90);
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    received += chunk.length;
    if (received > options.maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('Update package exceeds size limit');
    }
    chunks.push(chunk);
    if (expectedTotal > 0) {
      const pct = Math.min(90, Math.round((received / expectedTotal) * 90));
      options.onProgress?.(pct);
    }
  }

  if (received === 0) {
    throw new Error('Empty update payload');
  }
  options.onProgress?.(90);
  return Buffer.concat(chunks);
}

/**
 * Coordinates incremental `out/` hot-update checks, SHA256 verification,
 * crash-safe atomic staging, and app relaunch without requiring paid code-signing certificates.
 */
export class HotUpdateManager {
  private readonly deps: HotUpdateManagerDeps;
  private readonly manifestUrl: string;
  private status: HotUpdateStatus;
  private latestManifest: HotUpdateManifest | null = null;
  private inFlightDownload: Promise<HotUpdateStatus> | null = null;

  constructor(deps: HotUpdateManagerDeps) {
    this.deps = deps;
    this.manifestUrl = deps.manifestUrl ?? DEFAULT_MANIFEST_URL;

    const state = readHotUpdateStateSync(deps.bootContext.updatesRootDir);
    const hasPendingReady = Boolean(
      state.pendingVersion &&
        compareSemver(state.pendingVersion, deps.bootContext.activeVersion) > 0 &&
        validateExtractedBundleDirSync(
          getVersionBundleDir(deps.bootContext.updatesRootDir, state.pendingVersion),
          state.pendingVersion,
          deps.bootContext.shellVersion
        )
    );

    this.status = {
      phase: hasPendingReady ? 'ready-to-restart' : 'idle',
      currentVersion: deps.bootContext.activeVersion,
      shellVersion: deps.bootContext.shellVersion,
      isHotLoaded: deps.bootContext.isHotLoaded,
      ...(hasPendingReady && state.pendingVersion
        ? { availableVersion: state.pendingVersion }
        : {}),
      releaseUrl: DEFAULT_RELEASE_URL,
      ...(deps.bootContext.lastRollbackNotice
        ? { lastRollbackNotice: deps.bootContext.lastRollbackNotice }
        : {})
    };
  }

  getStatus(): HotUpdateStatus {
    return { ...this.status };
  }

  private setStatus(next: Partial<HotUpdateStatus>, emit = true): HotUpdateStatus {
    this.status = {
      ...this.status,
      ...next,
      currentVersion: this.deps.bootContext.activeVersion,
      shellVersion: this.deps.bootContext.shellVersion,
      isHotLoaded: this.deps.bootContext.isHotLoaded
    };
    if (emit) {
      this.deps.onStatusChange?.(this.getStatus());
    }
    return this.getStatus();
  }

  async checkForUpdates(options?: { silent?: boolean }): Promise<HotUpdateStatus> {
    const silent = Boolean(options?.silent);
    if (this.inFlightDownload) {
      return this.getStatus();
    }

    if (!silent) {
      this.setStatus({ phase: 'checking', error: undefined });
    }

    try {
      const settings = await this.deps.getSettings();
      const fetchFn = this.deps.fetchBytes ?? defaultFetchBytes;
      const rawBuf = await fetchFn(this.manifestUrl, {
        proxyMode: settings.downloadProxyMode,
        proxyUrl: settings.downloadProxyUrl,
        timeoutMs: 12000,
        maxBytes: MAX_MANIFEST_BYTES
      });

      const parsed = JSON.parse(rawBuf.toString('utf8')) as unknown;
      if (!isValidManifestObject(parsed)) {
        throw createErrorInfo(
          'HOTUPDATE_INVALID_MANIFEST',
          '热更新清单格式无效',
          '请联系发布者检查 GitHub Release 中的 hotupdate-manifest.json。'
        );
      }

      this.latestManifest = parsed;
      const checkedAt = new Date().toISOString();
      const state = readHotUpdateStateSync(this.deps.bootContext.updatesRootDir);
      const blocked = new Set(state.blockedVersions);

      // Version is <= currently active version OR was previously rolled back due to boot failure
      if (
        compareSemver(parsed.version, this.deps.bootContext.activeVersion) <= 0 ||
        blocked.has(parsed.version)
      ) {
        return this.setStatus({
          phase: 'up-to-date',
          availableVersion: undefined,
          minShellVersion: parsed.minShellVersion,
          bundleSizeBytes: parsed.sizeBytes,
          releaseNotes: parsed.notes,
          releaseUrl: parsed.releaseUrl || DEFAULT_RELEASE_URL,
          checkedAt,
          error: undefined
        });
      }

      // Base Electron shell or native FFmpeg binary requires a full installer upgrade
      if (compareSemver(this.deps.bootContext.shellVersion, parsed.minShellVersion) < 0) {
        return this.setStatus({
          phase: 'shell-upgrade-required',
          availableVersion: parsed.version,
          minShellVersion: parsed.minShellVersion,
          bundleSizeBytes: parsed.sizeBytes,
          releaseNotes: parsed.notes,
          releaseUrl: parsed.releaseUrl || DEFAULT_RELEASE_URL,
          checkedAt,
          error: undefined
        });
      }

      // Already downloaded & verified on disk waiting for restart
      if (
        state.pendingVersion === parsed.version &&
        validateExtractedBundleDirSync(
          getVersionBundleDir(this.deps.bootContext.updatesRootDir, parsed.version),
          parsed.version,
          this.deps.bootContext.shellVersion
        )
      ) {
        return this.setStatus({
          phase: 'ready-to-restart',
          availableVersion: parsed.version,
          minShellVersion: parsed.minShellVersion,
          bundleSizeBytes: parsed.sizeBytes,
          releaseNotes: parsed.notes,
          releaseUrl: parsed.releaseUrl || DEFAULT_RELEASE_URL,
          downloadProgress: 100,
          checkedAt,
          error: undefined
        });
      }

      return this.setStatus({
        phase: 'available',
        availableVersion: parsed.version,
        minShellVersion: parsed.minShellVersion,
        bundleSizeBytes: parsed.sizeBytes,
        releaseNotes: parsed.notes,
        releaseUrl: parsed.releaseUrl || DEFAULT_RELEASE_URL,
        checkedAt,
        error: undefined
      });
    } catch (err) {
      if (silent) {
        return this.getStatus();
      }
      const errorInfo: ErrorInfo =
        err && typeof err === 'object' && 'code' in err && 'message' in err
          ? (err as ErrorInfo)
          : createErrorInfo(
              'HOTUPDATE_CHECK_FAILED',
              '检查更新失败，请检查网络连接或代理设置',
              err instanceof Error ? err.message : String(err)
            );

      return this.setStatus({
        phase: 'error',
        error: errorInfo,
        checkedAt: new Date().toISOString()
      });
    }
  }

  async downloadAndStageUpdate(): Promise<HotUpdateStatus> {
    if (this.inFlightDownload) {
      return this.inFlightDownload;
    }

    const runner = this.performDownloadAndStage().finally(() => {
      this.inFlightDownload = null;
    });
    this.inFlightDownload = runner;
    return runner;
  }

  private async performDownloadAndStage(): Promise<HotUpdateStatus> {
    if (!this.latestManifest) {
      const checked = await this.checkForUpdates({ silent: false });
      if (checked.phase !== 'available') {
        return checked;
      }
    }

    const manifest = this.latestManifest;
    if (!manifest) {
      return this.getStatus();
    }

    if (compareSemver(this.deps.bootContext.shellVersion, manifest.minShellVersion) < 0) {
      return this.setStatus({ phase: 'shell-upgrade-required' });
    }

    let stagingDir: string | null = null;
    try {
      this.setStatus({
        phase: 'downloading',
        downloadProgress: 0,
        error: undefined
      });

      const settings = await this.deps.getSettings();
      const fetchFn = this.deps.fetchBytes ?? defaultFetchBytes;
      const gzBuffer = await fetchFn(manifest.bundleUrl, {
        proxyMode: settings.downloadProxyMode,
        proxyUrl: settings.downloadProxyUrl,
        timeoutMs: 60000,
        maxBytes: MAX_BUNDLE_BYTES,
        onProgress: (pct) => {
          this.setStatus({ phase: 'downloading', downloadProgress: pct });
        }
      });

      this.setStatus({ phase: 'downloading', downloadProgress: 95 });

      const actualSha = createHash('sha256').update(gzBuffer).digest('hex').toLowerCase();
      if (actualSha !== manifest.sha256.toLowerCase()) {
        throw createErrorInfo(
          'HOTUPDATE_CHECKSUM_MISMATCH',
          '更新包 SHA256 校验未通过，已放弃应用以防文件损坏',
          `期望校验值 ${manifest.sha256.slice(0, 12)}...，实际收到 ${actualSha.slice(0, 12)}...`
        );
      }

      const versionsRoot = join(this.deps.bootContext.updatesRootDir, 'versions');
      await mkdir(versionsRoot, { recursive: true });
      stagingDir = join(versionsRoot, `.staging-${manifest.version}-${Date.now()}`);
      await extractTarGz(gzBuffer, stagingDir, { maxTotalBytes: 64 * 1024 * 1024 });

      const meta = validateExtractedBundleDirSync(
        stagingDir,
        manifest.version,
        this.deps.bootContext.shellVersion
      );
      if (!meta) {
        throw createErrorInfo(
          'HOTUPDATE_INVALID_BUNDLE',
          '热更新压缩包目录结构不完整或壳版本不兼容',
          '建议前往发布页手动下载最新完整安装包。'
        );
      }

      const targetDir = getVersionBundleDir(this.deps.bootContext.updatesRootDir, manifest.version);
      if (existsSync(targetDir)) {
        await rm(targetDir, { recursive: true, force: true });
      }
      await rename(stagingDir, targetDir);
      stagingDir = null;

      const prevState = readHotUpdateStateSync(this.deps.bootContext.updatesRootDir);
      const prevGood =
        this.deps.bootContext.isHotLoaded &&
        this.deps.bootContext.activeVersion !== manifest.version
          ? this.deps.bootContext.activeVersion
          : prevState.lastGoodVersion;

      writeHotUpdateStateSync(this.deps.bootContext.updatesRootDir, {
        ...prevState,
        activeVersion: manifest.version,
        pendingVersion: manifest.version,
        bootAttempts: 0,
        lastGoodVersion: prevGood,
        lastRollbackReason: undefined,
        updatedAt: new Date().toISOString()
      });

      return this.setStatus({
        phase: 'ready-to-restart',
        availableVersion: manifest.version,
        minShellVersion: manifest.minShellVersion,
        bundleSizeBytes: manifest.sizeBytes,
        releaseNotes: manifest.notes,
        releaseUrl: manifest.releaseUrl || DEFAULT_RELEASE_URL,
        downloadProgress: 100,
        error: undefined
      });
    } catch (err) {
      if (stagingDir) {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      }
      const errorInfo: ErrorInfo =
        err && typeof err === 'object' && 'code' in err && 'message' in err
          ? (err as ErrorInfo)
          : createErrorInfo(
              'HOTUPDATE_DOWNLOAD_FAILED',
              '下载或解压热更新包失败',
              err instanceof Error ? err.message : String(err)
            );
      return this.setStatus({
        phase: 'error',
        error: errorInfo
      });
    }
  }

  restartAndApplyUpdate(): void {
    const state = readHotUpdateStateSync(this.deps.bootContext.updatesRootDir);
    const targetVersion = state.pendingVersion ?? this.status.availableVersion;
    if (
      this.status.phase !== 'ready-to-restart' &&
      (!targetVersion ||
        !validateExtractedBundleDirSync(
          getVersionBundleDir(this.deps.bootContext.updatesRootDir, targetVersion),
          targetVersion,
          this.deps.bootContext.shellVersion
        ))
    ) {
      throw createErrorInfo('HOTUPDATE_NOT_READY', '暂无已就绪的热更新包可供重启应用');
    }
    this.deps.relaunchApp();
  }
}
