import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants, existsSync } from 'node:fs';
import { access, chmod, mkdir, mkdtemp, open, readFile, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type {
  DownloadBinarySource,
  DownloadEngineStatus,
  DownloadProxyMode,
  ErrorInfo,
  JsRuntimeKind,
  YtDlpUpdateProgress
} from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';
import {
  fetchWithRetry,
  isElectronRuntime,
  resolveProxiedFetch
} from './electronProxyFetch';

const execFileAsync = promisify(execFile);

export interface DownloadBinaryResolverOptions {
  userDataDir: string;
  platform?: NodeJS.Platform;
  arch?: string;
  isPackaged?: boolean;
  resourcesPath?: string;
  appRootPath?: string;
  pathEnv?: string;
  extraPathDirs?: string[];
  execTimeoutMs?: number;
}

export interface DownloadBinaryResolveInput {
  customYtDlpPath?: string | null;
  customJsRuntimePath?: string | null;
  ffmpegPath?: string | null;
  forceRefresh?: boolean;
}

interface SingleYtDlpResolution {
  resolved: boolean;
  path: string | null;
  version: string | null;
  source: DownloadBinarySource;
  error?: ErrorInfo;
}

interface SingleJsRuntimeResolution {
  resolved: boolean;
  kind: JsRuntimeKind;
  path: string | null;
  version: string | null;
  source: DownloadBinarySource;
  error?: ErrorInfo;
}

const DEFAULT_TIMEOUT_MS = 20000;

export function parseYtDlpVersion(output: string): string | null {
  const firstLine = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return null;
  const dateMatch = firstLine.match(/(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)/);
  if (dateMatch?.[1]) {
    return dateMatch[1];
  }
  const genericMatch = firstLine.match(/yt-dlp\s+([^\s]+)/i);
  return genericMatch?.[1] ?? null;
}

export function parseJsRuntimeVersion(
  output: string
): { kind: JsRuntimeKind; version: string } | null {
  const text = output.trim();
  if (!text) return null;
  const denoMatch = text.match(/^deno\s+([^\s\r\n]+)/im);
  if (denoMatch?.[1]) {
    return { kind: 'deno', version: denoMatch[1] };
  }
  const qjsMatch = text.match(/quickjs(?:-ng)?[^\d\r\n]*(\d[\w.-]*)/i);
  if (qjsMatch?.[1]) {
    return { kind: 'quickjs', version: qjsMatch[1] };
  }
  const nodeMatch = text.match(/^v?(\d+\.\d+\.\d+(?:[-+][\w.]+)?)$/m);
  if (nodeMatch?.[1]) {
    return { kind: 'node', version: nodeMatch[1] };
  }
  return null;
}

export async function probeYtDlpExecutable(
  candidatePath: string,
  platform: NodeJS.Platform = process.platform,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<{ valid: boolean; path: string; version: string | null; error?: ErrorInfo }> {
  const normalizedPath = resolve(candidatePath.trim());
  try {
    const fileStat = await stat(normalizedPath);
    if (!fileStat.isFile()) {
      return {
        valid: false,
        path: normalizedPath,
        version: null,
        error: createErrorInfo(
          'YTDLP_NOT_A_FILE',
          `指定的 yt-dlp 路径不是有效文件：${normalizedPath}`,
          '请选择真实的 yt-dlp 可执行文件，而不是文件夹。'
        )
      };
    }
    if (platform !== 'win32') {
      await access(normalizedPath, fsConstants.X_OK);
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EACCES') {
      return {
        valid: false,
        path: normalizedPath,
        version: null,
        error: createErrorInfo(
          'YTDLP_NOT_EXECUTABLE',
          `没有运行 yt-dlp 的可执行权限：${normalizedPath}`,
          '请为该文件添加可执行权限（chmod +x），或在设置中留空使用内置版本。'
        )
      };
    }
    return {
      valid: false,
      path: normalizedPath,
      version: null,
      error: createErrorInfo(
        'YTDLP_NOT_FOUND',
        `找不到 yt-dlp 可执行文件：${normalizedPath}`,
        '请确认路径存在，或在设置中点击「检查并更新 yt-dlp」自动下载内核。'
      )
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(normalizedPath, ['--version'], {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 256 * 1024
    });
    const output = `${stdout ?? ''}\n${stderr ?? ''}`;
    const version = parseYtDlpVersion(output);
    if (!version) {
      return {
        valid: false,
        path: normalizedPath,
        version: null,
        error: createErrorInfo(
          'YTDLP_INVALID_OUTPUT',
          `指定文件不是有效的 yt-dlp 程序：${normalizedPath}`,
          '请选择官方 yt-dlp 可执行文件，或在设置中点击「恢复默认解析」。',
          output.slice(0, 400)
        )
      };
    }
    return { valid: true, path: normalizedPath, version };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      valid: false,
      path: normalizedPath,
      version: null,
      error: createErrorInfo(
        'YTDLP_EXECUTION_FAILED',
        `无法执行 yt-dlp（${normalizedPath}）`,
        '请检查文件是否完整或与当前系统架构匹配。',
        rawMsg
      )
    };
  }
}

export async function probeJsRuntimeExecutable(
  candidatePath: string,
  platform: NodeJS.Platform = process.platform,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<{
  valid: boolean;
  kind: JsRuntimeKind;
  path: string;
  version: string | null;
  error?: ErrorInfo;
}> {
  const normalizedPath = resolve(candidatePath.trim());
  try {
    const fileStat = await stat(normalizedPath);
    if (!fileStat.isFile()) {
      return {
        valid: false,
        kind: 'none',
        path: normalizedPath,
        version: null,
        error: createErrorInfo(
          'JS_RUNTIME_NOT_A_FILE',
          `指定的 JS 运行时路径不是有效文件：${normalizedPath}`,
          '请选择 deno、qjs 或 node 可执行文件。'
        )
      };
    }
    if (platform !== 'win32') {
      await access(normalizedPath, fsConstants.X_OK);
    }
  } catch {
    return {
      valid: false,
      kind: 'none',
      path: normalizedPath,
      version: null,
      error: createErrorInfo(
        'JS_RUNTIME_NOT_FOUND',
        `找不到 JS 运行时可执行文件：${normalizedPath}`,
        '请确认路径存在，或留空以自动使用内置 Deno 运行时。'
      )
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(normalizedPath, ['--version'], {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 256 * 1024
    });
    const output = `${stdout ?? ''}\n${stderr ?? ''}`;
    const parsed = parseJsRuntimeVersion(output);
    if (!parsed) {
      return {
        valid: false,
        kind: 'none',
        path: normalizedPath,
        version: null,
        error: createErrorInfo(
          'JS_RUNTIME_INVALID',
          `指定文件不是受支持的 JS 运行时（Deno / QuickJS / Node）：${normalizedPath}`,
          '建议使用内置 Deno 运行时。',
          output.slice(0, 400)
        )
      };
    }
    return {
      valid: true,
      kind: parsed.kind,
      path: normalizedPath,
      version: parsed.version
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      valid: false,
      kind: 'none',
      path: normalizedPath,
      version: null,
      error: createErrorInfo(
        'JS_RUNTIME_EXECUTION_FAILED',
        `无法执行 JS 运行时（${normalizedPath}）`,
        '请检查文件完整性或留空以恢复默认解析。',
        rawMsg
      )
    };
  }
}

/**
 * Resolves `yt-dlp` and the JavaScript runtime (`deno` / `quickjs` / `node`) in strict priority:
 * 1. User-configured custom path in Settings
 * 2. Hot-updated binary under `<userData>/bin/<platform>-<arch>`
 * 3. Bundled binary under `resources/bin/<platform>-<arch>`
 * 4. System PATH fallback in development mode (`!isPackaged`)
 */
export class DownloadBinaryResolver {
  private readonly userDataDir: string;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly isPackaged: boolean;
  private readonly resourcesPath: string;
  private readonly appRootPath: string;
  private readonly pathEnv: string;
  private readonly extraPathDirs: string[];
  private readonly execTimeoutMs: number;
  private cachedKey: string | null = null;
  private cachedStatus: DownloadEngineStatus | null = null;

  constructor(options: DownloadBinaryResolverOptions) {
    this.userDataDir = options.userDataDir;
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.isPackaged = options.isPackaged ?? false;
    this.resourcesPath = options.resourcesPath ?? process.resourcesPath ?? process.cwd();
    this.appRootPath = options.appRootPath ?? process.cwd();
    this.pathEnv = options.pathEnv ?? process.env.PATH ?? '';
    this.extraPathDirs = this.isPackaged
      ? []
      : (options.extraPathDirs ??
        (this.platform === 'darwin'
          ? ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
          : []));
    this.execTimeoutMs = options.execTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  invalidateCache(): void {
    this.cachedKey = null;
    this.cachedStatus = null;
  }

  getUserUpdatedDirectory(): string {
    return join(this.userDataDir, 'bin', `${this.platform}-${this.arch}`);
  }

  getBundledDirectory(): string {
    const baseDir = this.isPackaged ? this.resourcesPath : join(this.appRootPath, 'resources');
    return join(baseDir, 'bin', `${this.platform}-${this.arch}`);
  }

  getExecutableFileName(name: string): string {
    return this.platform === 'win32' ? `${name}.exe` : name;
  }

  async resolve(input: DownloadBinaryResolveInput = {}): Promise<DownloadEngineStatus> {
    const customYtDlp = normalizePath(input.customYtDlpPath);
    const customJs = normalizePath(input.customJsRuntimePath);
    const ffmpegPath = normalizePath(input.ffmpegPath);
    const cacheKey = `${customYtDlp ?? ''}||${customJs ?? ''}||${ffmpegPath ?? ''}`;

    if (!input.forceRefresh && this.cachedStatus && this.cachedKey === cacheKey) {
      return { ...this.cachedStatus };
    }

    const [ytRes, jsRes] = await Promise.all([
      this.resolveYtDlp(customYtDlp),
      this.resolveJsRuntime(customJs)
    ]);

    const status: DownloadEngineStatus = {
      resolved: ytRes.resolved,
      ytDlpPath: ytRes.path,
      ytDlpVersion: ytRes.version,
      ytDlpSource: ytRes.source,
      jsRuntimeKind: jsRes.kind,
      jsRuntimePath: jsRes.path,
      jsRuntimeVersion: jsRes.version,
      jsRuntimeSource: jsRes.source,
      ffmpegPath,
      ffmpegReady: Boolean(ffmpegPath),
      ...(!ytRes.resolved && ytRes.error ? { error: ytRes.error } : {})
    };

    if (status.resolved) {
      this.cachedKey = cacheKey;
      this.cachedStatus = status;
    } else {
      this.cachedKey = null;
      this.cachedStatus = null;
    }
    return { ...status };
  }

  async validateCustomPaths(input: {
    ytDlpPath?: string | null;
    jsRuntimePath?: string | null;
    ffmpegPath?: string | null;
  }): Promise<DownloadEngineStatus> {
    const customYt = normalizePath(input.ytDlpPath);
    const customJs = normalizePath(input.jsRuntimePath);
    const ffmpegPath = normalizePath(input.ffmpegPath);

    const [ytRes, jsRes] = await Promise.all([
      customYt ? this.validateExplicitYtDlp(customYt) : this.resolveYtDlp(null),
      customJs ? this.validateExplicitJsRuntime(customJs) : this.resolveJsRuntime(null)
    ]);

    const error = !ytRes.resolved
      ? ytRes.error
      : customJs && !jsRes.resolved
        ? jsRes.error
        : undefined;

    return {
      resolved: ytRes.resolved && (!customJs || jsRes.resolved),
      ytDlpPath: ytRes.path,
      ytDlpVersion: ytRes.version,
      ytDlpSource: ytRes.source,
      jsRuntimeKind: jsRes.kind,
      jsRuntimePath: jsRes.path,
      jsRuntimeVersion: jsRes.version,
      jsRuntimeSource: jsRes.source,
      ffmpegPath,
      ffmpegReady: Boolean(ffmpegPath),
      ...(error ? { error } : {})
    };
  }

  /**
   * Checks upstream SHA-256 sums before downloading; skips transfer if the active local
   * binary already matches, and otherwise downloads with system-proxy-aware HTTP or
   * 6-way concurrent Range transfers with live progress reporting.
   */
  async updateYtDlp(options: {
    channel?: 'stable' | 'nightly';
    proxyMode?: DownloadProxyMode;
    proxyUrl?: string | null;
    ffmpegPath?: string | null;
    customJsRuntimePath?: string | null;
    onProgress?: (progress: YtDlpUpdateProgress) => void;
    baseUrlOverride?: string;
    force?: boolean;
  } = {}): Promise<DownloadEngineStatus> {
    const channel = options.channel === 'nightly' ? 'nightly' : 'stable';
    const proxyMode: DownloadProxyMode =
      options.proxyMode ?? (options.proxyUrl?.trim() ? 'custom' : 'system');
    const proxyUrl = proxyMode === 'custom' ? options.proxyUrl?.trim() || null : null;
    const repo = channel === 'nightly' ? 'yt-dlp/yt-dlp-nightly-builds' : 'yt-dlp/yt-dlp';
    const assetName =
      this.platform === 'win32'
        ? 'yt-dlp.exe'
        : this.platform === 'darwin'
          ? 'yt-dlp_macos'
          : 'yt-dlp';
    const baseUrl =
      options.baseUrlOverride?.replace(/\/+$/, '') ||
      `https://github.com/${repo}/releases/latest/download`;
    const binaryUrl = `${baseUrl}/${assetName}`;
    const checksumUrl = `${baseUrl}/SHA2-256SUMS`;
    const emit = (progress: YtDlpUpdateProgress): void => {
      options.onProgress?.(progress);
    };

    const stagingDir = await mkdtemp(join(tmpdir(), 'ffpgx-ytdlp-update-'));
    try {
      emit({
        phase: 'checking',
        channel,
        message: '正在获取官方校验清单并比对本地版本...'
      });

      const checksumText = await fetchTextWithProxy(checksumUrl, proxyMode, proxyUrl, 20000);
      const expectedSha = parseSha256Line(checksumText, assetName);
      if (!expectedSha) {
        throw createErrorInfo(
          'YTDLP_UPDATE_CHECKSUM_MISSING',
          '未在官方发布清单中找到当前平台的 SHA-256 校验值',
          '请稍后重试，或手动下载官方 yt-dlp 并在设置中指定路径。'
        );
      }

      const binName = this.getExecutableFileName('yt-dlp');
      const userUpdatedPath = join(this.getUserUpdatedDirectory(), binName);
      const bundledPath = join(this.getBundledDirectory(), binName);

      if (!options.force) {
        if (existsSync(userUpdatedPath)) {
          const userSha = await computeSha256(userUpdatedPath).catch(() => null);
          if (userSha === expectedSha) {
            const check = await probeYtDlpExecutable(userUpdatedPath, this.platform, this.execTimeoutMs);
            if (check.valid) {
              this.invalidateCache();
              const resolved = await this.resolve({
                customYtDlpPath: null,
                customJsRuntimePath: options.customJsRuntimePath,
                ffmpegPath: options.ffmpegPath,
                forceRefresh: true
              });
              emit({
                phase: 'up-to-date',
                channel,
                percent: 100,
                message: `已是最新版本 (${resolved.ytDlpVersion ?? check.version ?? ''})`
              });
              return { ...resolved, alreadyUpToDate: true };
            }
          }
        }

        if (existsSync(bundledPath)) {
          const bundledSha = await computeSha256(bundledPath).catch(() => null);
          if (bundledSha === expectedSha) {
            const check = await probeYtDlpExecutable(bundledPath, this.platform, this.execTimeoutMs);
            if (check.valid) {
              if (existsSync(userUpdatedPath)) {
                await rm(userUpdatedPath, { force: true }).catch(() => undefined);
              }
              this.invalidateCache();
              const resolved = await this.resolve({
                customYtDlpPath: null,
                customJsRuntimePath: options.customJsRuntimePath,
                ffmpegPath: options.ffmpegPath,
                forceRefresh: true
              });
              emit({
                phase: 'up-to-date',
                channel,
                percent: 100,
                message: `已是最新版本 (${resolved.ytDlpVersion ?? check.version ?? ''})`
              });
              return { ...resolved, alreadyUpToDate: true };
            }
          }
        }
      }

      const stagedBin = join(stagingDir, binName);
      emit({
        phase: 'downloading',
        channel,
        percent: 0,
        message: '发现新版本，正在并发下载 yt-dlp 内核...'
      });

      await downloadBinaryWithProgress(binaryUrl, stagedBin, {
        proxyMode,
        proxyUrl,
        concurrency: 6,
        onProgress: (downloadedBytes, totalBytes) => {
          const percent =
            totalBytes && totalBytes > 0
              ? Math.min(99, Math.max(0, Math.round((downloadedBytes / totalBytes) * 100)))
              : undefined;
          emit({
            phase: 'downloading',
            channel,
            ...(percent !== undefined ? { percent } : {}),
            downloadedBytes,
            ...(totalBytes ? { totalBytes } : {}),
            message:
              percent !== undefined
                ? `正在下载 yt-dlp 内核 (${percent}%)`
                : '正在下载 yt-dlp 内核...'
          });
        }
      });

      emit({
        phase: 'verifying',
        channel,
        percent: 100,
        message: '正在校验 SHA-256 并运行启动自检...'
      });

      const actualSha = await computeSha256(stagedBin);
      if (actualSha !== expectedSha) {
        throw createErrorInfo(
          'YTDLP_UPDATE_CHECKSUM_MISMATCH',
          '下载的 yt-dlp 更新包 SHA-256 校验未通过，已自动丢弃',
          '请检查网络环境后重试更新。',
          `expected=${expectedSha}, actual=${actualSha}`
        );
      }

      if (this.platform !== 'win32') {
        await chmod(stagedBin, 0o755);
      }

      const probe = await probeYtDlpExecutable(stagedBin, this.platform, 25000);
      if (!probe.valid) {
        throw (
          probe.error ??
          createErrorInfo(
            'YTDLP_UPDATE_VERIFY_FAILED',
            '新下载的 yt-dlp 无法正常启动自检',
            '已保留原有内核不受影响，请稍后重试。'
          )
        );
      }

      const destDir = this.getUserUpdatedDirectory();
      await mkdir(destDir, { recursive: true });
      const destPath = join(destDir, binName);
      const tmpDest = `${destPath}.new.${Date.now()}`;
      await rename(stagedBin, tmpDest).catch(async () => {
        // Cross-device rename fallback
        const buf = await readFile(stagedBin);
        const { writeFile } = await import('node:fs/promises');
        await writeFile(tmpDest, buf);
        if (this.platform !== 'win32') {
          await chmod(tmpDest, 0o755);
        }
      });
      await rename(tmpDest, destPath);
      if (this.platform !== 'win32') {
        await chmod(destPath, 0o755);
      }

      this.invalidateCache();
      const finalStatus = await this.resolve({
        customYtDlpPath: null,
        customJsRuntimePath: options.customJsRuntimePath,
        ffmpegPath: options.ffmpegPath,
        forceRefresh: true
      });
      emit({
        phase: 'completed',
        channel,
        percent: 100,
        message: `yt-dlp 已更新至 ${finalStatus.ytDlpVersion ?? probe.version ?? ''}`
      });
      return { ...finalStatus, alreadyUpToDate: false };
    } catch (err) {
      emit({
        phase: 'error',
        channel,
        message: err instanceof Error ? err.message : '更新 yt-dlp 失败'
      });
      throw err;
    } finally {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async validateExplicitYtDlp(customPath: string): Promise<SingleYtDlpResolution> {
    const check = await probeYtDlpExecutable(customPath, this.platform, this.execTimeoutMs);
    if (check.valid) {
      return {
        resolved: true,
        path: check.path,
        version: check.version,
        source: 'custom'
      };
    }
    return {
      resolved: false,
      path: null,
      version: null,
      source: 'missing',
      error: check.error
    };
  }

  private async validateExplicitJsRuntime(customPath: string): Promise<SingleJsRuntimeResolution> {
    const check = await probeJsRuntimeExecutable(customPath, this.platform, this.execTimeoutMs);
    if (check.valid) {
      return {
        resolved: true,
        kind: check.kind,
        path: check.path,
        version: check.version,
        source: 'custom'
      };
    }
    return {
      resolved: false,
      kind: 'none',
      path: null,
      version: null,
      source: 'missing',
      error: check.error
    };
  }

  private async resolveYtDlp(customPath: string | null): Promise<SingleYtDlpResolution> {
    let customFailure: ErrorInfo | undefined;
    if (customPath) {
      const check = await probeYtDlpExecutable(customPath, this.platform, this.execTimeoutMs);
      if (check.valid) {
        return { resolved: true, path: check.path, version: check.version, source: 'custom' };
      }
      customFailure = check.error;
    }

    const binName = this.getExecutableFileName('yt-dlp');

    // 2. User-updated binary in <userData>/bin/<platform>-<arch>
    const userUpdatedPath = join(this.getUserUpdatedDirectory(), binName);
    if (existsSync(userUpdatedPath)) {
      const check = await probeYtDlpExecutable(userUpdatedPath, this.platform, this.execTimeoutMs);
      if (check.valid) {
        return {
          resolved: true,
          path: check.path,
          version: check.version,
          source: 'user-updated'
        };
      }
    }

    // 3. Bundled binary in resources/bin/<platform>-<arch>
    const bundledPath = join(this.getBundledDirectory(), binName);
    if (existsSync(bundledPath)) {
      const check = await probeYtDlpExecutable(bundledPath, this.platform, this.execTimeoutMs);
      if (check.valid) {
        return { resolved: true, path: check.path, version: check.version, source: 'bundled' };
      }
    }

    // 4. Development mode system PATH fallback
    if (!this.isPackaged) {
      for (const candidate of this.collectPathCandidates('yt-dlp')) {
        if (!existsSync(candidate)) continue;
        const check = await probeYtDlpExecutable(candidate, this.platform, this.execTimeoutMs);
        if (check.valid) {
          return { resolved: true, path: check.path, version: check.version, source: 'path' };
        }
      }
    }

    return {
      resolved: false,
      path: null,
      version: null,
      source: 'missing',
      error:
        customFailure ??
        createErrorInfo(
          'YTDLP_NOT_FOUND',
          '未检测到可用的 yt-dlp 下载内核',
          '请点击「设置 → 一键下载/更新 yt-dlp」，或运行 `pnpm ytdlp:fetch` 拉取内置二进制。'
        )
    };
  }

  private async resolveJsRuntime(customPath: string | null): Promise<SingleJsRuntimeResolution> {
    if (customPath) {
      const check = await probeJsRuntimeExecutable(customPath, this.platform, this.execTimeoutMs);
      if (check.valid) {
        return {
          resolved: true,
          kind: check.kind,
          path: check.path,
          version: check.version,
          source: 'custom'
        };
      }
    }

    const denoName = this.getExecutableFileName('deno');
    const userDeno = join(this.getUserUpdatedDirectory(), denoName);
    if (existsSync(userDeno)) {
      const check = await probeJsRuntimeExecutable(userDeno, this.platform, this.execTimeoutMs);
      if (check.valid) {
        return {
          resolved: true,
          kind: check.kind,
          path: check.path,
          version: check.version,
          source: 'user-updated'
        };
      }
    }

    const bundledDeno = join(this.getBundledDirectory(), denoName);
    if (existsSync(bundledDeno)) {
      const check = await probeJsRuntimeExecutable(bundledDeno, this.platform, this.execTimeoutMs);
      if (check.valid) {
        return {
          resolved: true,
          kind: check.kind,
          path: check.path,
          version: check.version,
          source: 'bundled'
        };
      }
    }

    if (!this.isPackaged) {
      for (const name of ['deno', 'qjs', 'node']) {
        for (const candidate of this.collectPathCandidates(name)) {
          if (!existsSync(candidate)) continue;
          const check = await probeJsRuntimeExecutable(candidate, this.platform, this.execTimeoutMs);
          if (check.valid) {
            return {
              resolved: true,
              kind: check.kind,
              path: check.path,
              version: check.version,
              source: 'path'
            };
          }
        }
      }
    }

    return {
      resolved: false,
      kind: 'none',
      path: null,
      version: null,
      source: 'missing'
    };
  }

  private collectPathCandidates(name: string): string[] {
    const fileName = this.getExecutableFileName(name);
    const seen = new Set<string>();
    const dirs = [
      ...this.pathEnv
        .split(delimiter)
        .map((item) => item.trim())
        .filter(Boolean),
      ...this.extraPathDirs
    ];

    const candidates: string[] = [];
    for (const dir of dirs) {
      const full = resolve(dir, fileName);
      if (!seen.has(full)) {
        seen.add(full);
        candidates.push(full);
      }
    }
    return candidates;
  }
}

function normalizePath(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseSha256Line(text: string, assetName: string): string | null {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const [, hash, fileField] = match;
    const cleaned = fileField.trim().replace(/^\.\//, '');
    if (cleaned === assetName || cleaned.endsWith(`/${assetName}`)) {
      return hash.toLowerCase();
    }
  }
  return null;
}

async function computeSha256(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  const buf = await readFile(filePath);
  hash.update(buf);
  return hash.digest('hex').toLowerCase();
}

function shouldUseCliCurl(proxyMode: DownloadProxyMode, proxyUrl?: string | null): boolean {
  return !isElectronRuntime() && proxyMode === 'custom' && Boolean(proxyUrl?.trim());
}

async function fetchTextWithProxy(
  url: string,
  proxyMode: DownloadProxyMode,
  proxyUrl?: string | null,
  timeoutMs = 20000
): Promise<string> {
  if (shouldUseCliCurl(proxyMode, proxyUrl)) {
    const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const { stdout } = await execFileAsync(
      curlCmd,
      [
        '--http1.1',
        '-fsSL',
        '--connect-timeout',
        '15',
        '--max-time',
        String(Math.max(5, Math.ceil(timeoutMs / 1000))),
        '--retry',
        '3',
        '--retry-all-errors',
        '--retry-delay',
        '1',
        '--proxy',
        proxyUrl!.trim(),
        '--',
        url
      ],
      { timeout: timeoutMs + 5000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    return stdout;
  }

  const fetchFn = await resolveProxiedFetch(proxyMode, proxyUrl);
  const res = await fetchWithRetry(
    fetchFn,
    url,
    () => ({
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    }),
    { retries: 2, baseDelayMs: 400 }
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} while fetching ${url}`);
  }
  return res.text();
}

function parseContentRangeTotal(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const match = headerValue.trim().match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (!match?.[1]) return null;
  const total = Number.parseInt(match[1], 10);
  return Number.isFinite(total) && total > 0 ? total : null;
}

async function probeRangeSupport(
  url: string,
  proxyMode: DownloadProxyMode,
  proxyUrl: string | null
): Promise<{ supported: boolean; totalBytes: number | null; finalUrl: string }> {
  if (shouldUseCliCurl(proxyMode, proxyUrl)) {
    const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const nullDev = process.platform === 'win32' ? 'NUL' : '/dev/null';
    try {
      const { stdout } = await execFileAsync(
        curlCmd,
        [
          '--http1.1',
          '-fsSL',
          '--connect-timeout',
          '15',
          '--max-time',
          '20',
          '--proxy',
          proxyUrl!,
          '-r',
          '0-0',
          '-D',
          '-',
          '-o',
          nullDev,
          '--',
          url
        ],
        { timeout: 25000, windowsHide: true, maxBuffer: 512 * 1024 }
      );
      const matches = Array.from(stdout.matchAll(/^content-range:\s*bytes\s+0-0\/(\d+)/gim));
      const last = matches[matches.length - 1];
      const total = last?.[1] ? Number.parseInt(last[1], 10) : null;
      return {
        supported: Boolean(total && total > 0),
        totalBytes: total && total > 0 ? total : null,
        finalUrl: url
      };
    } catch {
      return { supported: false, totalBytes: null, finalUrl: url };
    }
  }

  try {
    const fetchFn = await resolveProxiedFetch(proxyMode, proxyUrl);
    const res = await fetchWithRetry(
      fetchFn,
      url,
      () => ({
        redirect: 'follow',
        headers: { Range: 'bytes=0-0' },
        signal: AbortSignal.timeout(20000)
      }),
      { retries: 2, baseDelayMs: 400 }
    );
    const totalFromRange = parseContentRangeTotal(res.headers.get('content-range'));
    const totalFromLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    await res.body?.cancel().catch(() => undefined);
    const finalUrl = /^https?:\/\//i.test(res.url ?? '') ? res.url : url;

    if (res.status === 206 && totalFromRange) {
      return {
        supported: true,
        totalBytes: totalFromRange,
        finalUrl
      };
    }
    return {
      supported: false,
      totalBytes: Number.isFinite(totalFromLength) && totalFromLength > 0 ? totalFromLength : null,
      finalUrl
    };
  } catch {
    return { supported: false, totalBytes: null, finalUrl: url };
  }
}

async function downloadRangeChunk(options: {
  url: string;
  start: number;
  end: number;
  fh: FileHandle;
  proxyMode: DownloadProxyMode;
  proxyUrl: string | null;
  onBytes: (delta: number) => void;
}): Promise<void> {
  if (shouldUseCliCurl(options.proxyMode, options.proxyUrl)) {
    const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(
        curlCmd,
        [
          '--http1.1',
          '-fL',
          '--silent',
          '--show-error',
          '--connect-timeout',
          '20',
          '--speed-time',
          '30',
          '--speed-limit',
          '1024',
          '--max-time',
          '180',
          '--proxy',
          options.proxyUrl!,
          '-r',
          `${options.start}-${options.end}`,
          '--',
          options.url
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      );

      let writeOffset = options.start;
      let writeChain = Promise.resolve();
      const stderrChunks: Buffer[] = [];
      let failed = false;

      const fail = (err: Error): void => {
        if (failed) return;
        failed = true;
        child.kill();
        rejectPromise(err);
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const offset = writeOffset;
        writeOffset += buf.length;
        options.onBytes(buf.length);
        writeChain = writeChain.then(async () => {
          await options.fh.write(buf, 0, buf.length, offset);
        });
        writeChain.catch(fail);
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });

      child.once('error', (err) => fail(err));
      child.once('close', (code) => {
        if (failed) return;
        void writeChain
          .then(() => {
            const written = writeOffset - options.start;
            const expected = options.end - options.start + 1;
            if (code !== 0 || written !== expected) {
              const stderrMsg = Buffer.concat(stderrChunks).toString('utf8').trim();
              rejectPromise(
                new Error(
                  stderrMsg || `Range download failed (${options.start}-${options.end}, exit=${code})`
                )
              );
              return;
            }
            resolvePromise();
          })
          .catch(rejectPromise);
      });
    });
    return;
  }

  const fetchFn = await resolveProxiedFetch(options.proxyMode, options.proxyUrl);
  const res = await fetchWithRetry(
    fetchFn,
    options.url,
    () => ({
      redirect: 'follow',
      headers: { Range: `bytes=${options.start}-${options.end}` },
      signal: AbortSignal.timeout(180000)
    }),
    { retries: 1, baseDelayMs: 400 }
  );
  if (res.status !== 206 || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP ${res.status} while downloading range ${options.start}-${options.end}`);
  }

  const reader = res.body.getReader();
  let writeOffset = options.start;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    await options.fh.write(chunk, 0, chunk.length, writeOffset);
    writeOffset += chunk.length;
    options.onBytes(chunk.length);
  }
  const expected = options.end - options.start + 1;
  if (writeOffset - options.start !== expected) {
    throw new Error(`Incomplete range chunk ${options.start}-${options.end}`);
  }
}

async function downloadSingleStream(
  url: string,
  destPath: string,
  proxyMode: DownloadProxyMode,
  proxyUrl: string | null,
  knownTotalBytes: number | null,
  onProgress: (downloadedBytes: number, totalBytes?: number) => void
): Promise<void> {
  if (shouldUseCliCurl(proxyMode, proxyUrl)) {
    const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const fh = await open(destPath, 'w');
    let downloaded = 0;
    try {
      await new Promise<void>((resolvePromise, rejectPromise) => {
        const child = spawn(
          curlCmd,
          [
            '--http1.1',
            '-fL',
            '--silent',
            '--show-error',
            '--connect-timeout',
            '20',
            '--speed-time',
            '30',
            '--speed-limit',
            '1024',
            '--max-time',
            '180',
            '--proxy',
            proxyUrl!,
            '--',
            url
          ],
          { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let writeOffset = 0;
        let writeChain = Promise.resolve();
        const stderrChunks: Buffer[] = [];
        let failed = false;

        const fail = (err: Error): void => {
          if (failed) return;
          failed = true;
          child.kill();
          rejectPromise(err);
        };

        child.stdout?.on('data', (chunk: Buffer) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const offset = writeOffset;
          writeOffset += buf.length;
          downloaded += buf.length;
          onProgress(downloaded, knownTotalBytes ?? undefined);
          writeChain = writeChain.then(async () => {
            await fh.write(buf, 0, buf.length, offset);
          });
          writeChain.catch(fail);
        });

        child.stderr?.on('data', (chunk: Buffer) => {
          stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        child.once('error', (err) => fail(err));
        child.once('close', (code) => {
          if (failed) return;
          void writeChain
            .then(() => {
              if (code !== 0 || downloaded === 0) {
                const stderrMsg = Buffer.concat(stderrChunks).toString('utf8').trim();
                rejectPromise(new Error(stderrMsg || `curl exited with code ${code}`));
                return;
              }
              resolvePromise();
            })
            .catch(rejectPromise);
        });
      });
    } finally {
      await fh.close().catch(() => undefined);
    }
    return;
  }

  const fetchFn = await resolveProxiedFetch(proxyMode, proxyUrl);
  const res = await fetchWithRetry(
    fetchFn,
    url,
    () => ({
      redirect: 'follow',
      signal: AbortSignal.timeout(180000)
    }),
    { retries: 2, baseDelayMs: 500 }
  );
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} ${res.statusText} while downloading ${url}`);
  }
  const lenRaw = res.headers.get('content-length');
  const headerTotal = lenRaw ? Number.parseInt(lenRaw, 10) : 0;
  const totalBytes =
    Number.isFinite(headerTotal) && headerTotal > 0 ? headerTotal : knownTotalBytes ?? undefined;

  const fh = await open(destPath, 'w');
  let downloaded = 0;
  let offset = 0;
  try {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      await fh.write(chunk, 0, chunk.length, offset);
      offset += chunk.length;
      downloaded += chunk.length;
      onProgress(downloaded, totalBytes);
    }
  } finally {
    await fh.close().catch(() => undefined);
  }
}

async function downloadBinaryWithProgress(
  url: string,
  destPath: string,
  options: {
    proxyMode: DownloadProxyMode;
    proxyUrl: string | null;
    concurrency: number;
    onProgress: (downloadedBytes: number, totalBytes?: number) => void;
  }
): Promise<void> {
  const probe = await probeRangeSupport(url, options.proxyMode, options.proxyUrl);
  const minParallelBytes = 2 * 1024 * 1024;

  let lastEmitMs = 0;
  const throttledProgress = (downloaded: number, total?: number): void => {
    const now = Date.now();
    if (now - lastEmitMs >= 150 || (total && downloaded >= total)) {
      lastEmitMs = now;
      options.onProgress(downloaded, total);
    }
  };

  if (probe.supported && probe.totalBytes && probe.totalBytes >= minParallelBytes) {
    const totalBytes = probe.totalBytes;
    const workers = Math.max(1, Math.min(options.concurrency, 6));
    const chunkSize = Math.ceil(totalBytes / workers);
    const ranges: Array<{ start: number; end: number }> = [];
    for (let start = 0; start < totalBytes; start += chunkSize) {
      ranges.push({
        start,
        end: Math.min(totalBytes - 1, start + chunkSize - 1)
      });
    }

    const chunkProgress = new Array<number>(ranges.length).fill(0);
    const fh = await open(destPath, 'w');
    try {
      await fh.truncate(totalBytes);
      await Promise.all(
        ranges.map(async (range, idx) => {
          const expectedLen = range.end - range.start + 1;
          let lastErr: unknown = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            chunkProgress[idx] = 0;
            try {
              await downloadRangeChunk({
                url: probe.finalUrl,
                start: range.start,
                end: range.end,
                fh,
                proxyMode: options.proxyMode,
                proxyUrl: options.proxyUrl,
                onBytes: (delta) => {
                  chunkProgress[idx] = Math.min(expectedLen, (chunkProgress[idx] ?? 0) + delta);
                  const totalDone = chunkProgress.reduce((sum, n) => sum + n, 0);
                  throttledProgress(totalDone, totalBytes);
                }
              });
              return;
            } catch (err) {
              lastErr = err;
            }
          }
          throw lastErr;
        })
      );
    } finally {
      await fh.close().catch(() => undefined);
    }

    const st = await stat(destPath);
    if (st.size !== totalBytes) {
      throw new Error(`Downloaded size mismatch: expected=${totalBytes}, actual=${st.size}`);
    }
    options.onProgress(totalBytes, totalBytes);
    return;
  }

  await downloadSingleStream(
    probe.finalUrl,
    destPath,
    options.proxyMode,
    options.proxyUrl,
    probe.totalBytes,
    throttledProgress
  );
}
