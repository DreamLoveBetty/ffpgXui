import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants, createWriteStream, existsSync } from 'node:fs';
import { access, chmod, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type {
  DownloadBinarySource,
  DownloadEngineStatus,
  ErrorInfo,
  JsRuntimeKind
} from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';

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

const DEFAULT_TIMEOUT_MS = 8000;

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

    this.cachedKey = cacheKey;
    this.cachedStatus = status;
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
   * Downloads and SHA-256-verifies the latest official standalone yt-dlp release
   * into `<userData>/bin/<platform>-<arch>/yt-dlp(.exe)` so packaged apps stay
   * up-to-date without mutating read-only app bundles.
   */
  async updateYtDlp(options: {
    channel?: 'stable' | 'nightly';
    proxyUrl?: string | null;
    ffmpegPath?: string | null;
    customJsRuntimePath?: string | null;
  } = {}): Promise<DownloadEngineStatus> {
    const channel = options.channel === 'nightly' ? 'nightly' : 'stable';
    const repo = channel === 'nightly' ? 'yt-dlp/yt-dlp-nightly-builds' : 'yt-dlp/yt-dlp';
    const assetName =
      this.platform === 'win32'
        ? 'yt-dlp.exe'
        : this.platform === 'darwin'
          ? 'yt-dlp_macos'
          : 'yt-dlp';
    const baseUrl = `https://github.com/${repo}/releases/latest/download`;
    const binaryUrl = `${baseUrl}/${assetName}`;
    const checksumUrl = `${baseUrl}/SHA2-256SUMS`;

    const stagingDir = await mkdtemp(join(tmpdir(), 'ffpgx-ytdlp-update-'));
    try {
      const checksumText = await fetchTextWithOptionalProxy(checksumUrl, options.proxyUrl);
      const expectedSha = parseSha256Line(checksumText, assetName);
      if (!expectedSha) {
        throw createErrorInfo(
          'YTDLP_UPDATE_CHECKSUM_MISSING',
          '未在官方发布清单中找到当前平台的 SHA-256 校验值',
          '请稍后重试，或手动下载官方 yt-dlp 并在设置中指定路径。'
        );
      }

      const stagedBin = join(stagingDir, this.getExecutableFileName('yt-dlp'));
      await downloadFileWithOptionalProxy(binaryUrl, stagedBin, options.proxyUrl);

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

      const probe = await probeYtDlpExecutable(stagedBin, this.platform, 15000);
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
      const destPath = join(destDir, this.getExecutableFileName('yt-dlp'));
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
      return this.resolve({
        customYtDlpPath: null,
        customJsRuntimePath: options.customJsRuntimePath,
        ffmpegPath: options.ffmpegPath,
        forceRefresh: true
      });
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

async function fetchTextWithOptionalProxy(
  url: string,
  proxyUrl?: string | null
): Promise<string> {
  const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const proxyArgs = proxyUrl ? ['--proxy', proxyUrl] : [];
  try {
    const { stdout } = await execFileAsync(
      curlCmd,
      ['-fsSL', '--connect-timeout', '20', '--max-time', '60', '--retry', '2', ...proxyArgs, url],
      { timeout: 70000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    return stdout;
  } catch (err) {
    if (proxyUrl) {
      throw err;
    }
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText} while fetching ${url}`);
    }
    return res.text();
  }
}

async function downloadFileWithOptionalProxy(
  url: string,
  destPath: string,
  proxyUrl?: string | null
): Promise<void> {
  const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const proxyArgs = proxyUrl ? ['--proxy', proxyUrl] : [];
  try {
    await execFileAsync(
      curlCmd,
      [
        '-fL',
        '--silent',
        '--show-error',
        '--connect-timeout',
        '20',
        '--max-time',
        '300',
        '--retry',
        '2',
        ...proxyArgs,
        '-o',
        destPath,
        url
      ],
      { timeout: 310000, windowsHide: true }
    );
    return;
  } catch (err) {
    if (proxyUrl) {
      throw err;
    }
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText} while downloading ${url}`);
    }
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(destPath));
  }
}
