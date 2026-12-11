import { execFile } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BinaryResolutionSource, BinaryStatus, ErrorInfo } from '../../shared/types';
import { createErrorInfo } from './errorTranslator';

const execFileAsync = promisify(execFile);

export type BinaryKind = 'ffmpeg' | 'ffprobe';

export interface BinaryResolverOptions {
  platform?: NodeJS.Platform;
  arch?: string;
  isPackaged?: boolean;
  resourcesPath?: string;
  appRootPath?: string;
  pathEnv?: string;
  extraPathDirs?: string[];
  execTimeoutMs?: number;
}

export interface BinaryResolveInput {
  customFfmpegPath?: string | null;
  customFfprobePath?: string | null;
  forceRefresh?: boolean;
}

export interface SingleBinaryResolution {
  resolved: boolean;
  path: string | null;
  version: string | null;
  source: BinaryResolutionSource;
  error?: ErrorInfo;
}

const DEFAULT_TIMEOUT_MS = 3000;

/**
 * Checks if a given path exists, is a regular executable file, and responds cleanly to `-version`.
 */
export async function probeBinaryExecutable(
  candidatePath: string,
  kind: BinaryKind,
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
          'BINARY_NOT_A_FILE',
          `指定的 ${kind} 路径不是有效文件：${normalizedPath}`,
          `请选择真实的 ${kind} 可执行文件，而不是文件夹。`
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
          'BINARY_NOT_EXECUTABLE',
          `没有运行 ${kind} 的可执行权限：${normalizedPath}`,
          `请为该文件添加可执行权限（chmod +x），或重新选择有效的 ${kind} 程序。`
        )
      };
    }
    return {
      valid: false,
      path: normalizedPath,
      version: null,
      error: createErrorInfo(
        'BINARY_NOT_FOUND',
        `找不到 ${kind} 可执行文件：${normalizedPath}`,
        `请确认文件路径存在且未被删除，或在设置中留空以使用默认 ${kind}。`
      )
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(normalizedPath, ['-version'], {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 512 * 1024
    });
    const output = `${stdout ?? ''}\n${stderr ?? ''}`;
    const version = parseBinaryVersion(output, kind);
    if (!version) {
      return {
        valid: false,
        path: normalizedPath,
        version: null,
        error: createErrorInfo(
          'BINARY_INVALID_OUTPUT',
          `指定文件不是有效的 ${kind} 程序：${normalizedPath}`,
          `请选择官方静态构建或 Homebrew 安装的 ${kind} 可执行文件。`,
          output.slice(0, 500)
        )
      };
    }
    return {
      valid: true,
      path: normalizedPath,
      version
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      valid: false,
      path: normalizedPath,
      version: null,
      error: createErrorInfo(
        'BINARY_EXECUTION_FAILED',
        `无法执行 ${kind}（${normalizedPath}）`,
        '请检查文件是否完整、与当前系统架构匹配，或是否被系统安全策略拦截。',
        rawMsg
      )
    };
  }
}

export function parseBinaryVersion(output: string, kind: BinaryKind): string | null {
  const regex = new RegExp(`${kind}\\s+version\\s+([^\\s\\r\\n]+)`, 'i');
  const match = output.match(regex);
  if (match?.[1]) {
    return match[1];
  }
  return null;
}

/**
 * Resolves ffmpeg and ffprobe binaries in strict priority order:
 * 1. Custom path from user settings
 * 2. Bundled static binary under `resources/bin/<platform>-<arch>`
 * 3. System PATH in development mode (`!isPackaged`)
 */
export class BinaryResolver {
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly isPackaged: boolean;
  private readonly resourcesPath: string;
  private readonly appRootPath: string;
  private readonly pathEnv: string;
  private readonly extraPathDirs: string[];
  private readonly execTimeoutMs: number;
  private cachedKey: string | null = null;
  private cachedStatus: BinaryStatus | null = null;

  constructor(options: BinaryResolverOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.isPackaged = options.isPackaged ?? false;
    this.resourcesPath = options.resourcesPath ?? process.resourcesPath ?? process.cwd();
    this.appRootPath = options.appRootPath ?? process.cwd();
    this.pathEnv = options.pathEnv ?? process.env.PATH ?? '';
    this.extraPathDirs = this.isPackaged
      ? []
      : (options.extraPathDirs ??
        (this.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'] : []));
    this.execTimeoutMs = options.execTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  invalidateCache(): void {
    this.cachedKey = null;
    this.cachedStatus = null;
  }

  getBundledDirectory(): string {
    const baseDir = this.isPackaged ? this.resourcesPath : join(this.appRootPath, 'resources');
    return join(baseDir, 'bin', `${this.platform}-${this.arch}`);
  }

  getExecutableFileName(kind: BinaryKind): string {
    return this.platform === 'win32' ? `${kind}.exe` : kind;
  }

  async resolve(input: BinaryResolveInput = {}): Promise<BinaryStatus> {
    const customFfmpeg = normalizePath(input.customFfmpegPath);
    const customFfprobe = normalizePath(input.customFfprobePath);
    const cacheKey = `${customFfmpeg ?? ''}||${customFfprobe ?? ''}`;

    if (!input.forceRefresh && this.cachedStatus && this.cachedKey === cacheKey) {
      return { ...this.cachedStatus };
    }

    const [ffmpegRes, ffprobeRes] = await Promise.all([
      this.resolveSingle('ffmpeg', customFfmpeg),
      this.resolveSingle('ffprobe', customFfprobe)
    ]);

    const resolved = ffmpegRes.resolved && ffprobeRes.resolved;
    const error = !resolved ? ffmpegRes.error ?? ffprobeRes.error : undefined;

    const status: BinaryStatus = {
      resolved,
      ffmpegPath: ffmpegRes.path,
      ffprobePath: ffprobeRes.path,
      ffmpegVersion: ffmpegRes.version,
      ffprobeVersion: ffprobeRes.version,
      ffmpegSource: ffmpegRes.source,
      ffprobeSource: ffprobeRes.source,
      ...(error ? { error } : {})
    };

    this.cachedKey = cacheKey;
    this.cachedStatus = status;
    return { ...status };
  }

  /**
   * Validates explicitly submitted custom paths from Settings UI without silently falling back
   * when a non-empty custom path is invalid.
   */
  async validateCustomPaths(input: {
    ffmpegPath?: string | null;
    ffprobePath?: string | null;
  }): Promise<BinaryStatus> {
    const customFfmpeg = normalizePath(input.ffmpegPath);
    const customFfprobe = normalizePath(input.ffprobePath);

    const [ffmpegRes, ffprobeRes] = await Promise.all([
      customFfmpeg
        ? this.validateExplicitCustom('ffmpeg', customFfmpeg)
        : this.resolveSingle('ffmpeg', null),
      customFfprobe
        ? this.validateExplicitCustom('ffprobe', customFfprobe)
        : this.resolveSingle('ffprobe', null)
    ]);

    const resolved = ffmpegRes.resolved && ffprobeRes.resolved;
    const error = !resolved ? ffmpegRes.error ?? ffprobeRes.error : undefined;

    return {
      resolved,
      ffmpegPath: ffmpegRes.path,
      ffprobePath: ffprobeRes.path,
      ffmpegVersion: ffmpegRes.version,
      ffprobeVersion: ffprobeRes.version,
      ffmpegSource: ffmpegRes.source,
      ffprobeSource: ffprobeRes.source,
      ...(error ? { error } : {})
    };
  }

  private async validateExplicitCustom(
    kind: BinaryKind,
    customPath: string
  ): Promise<SingleBinaryResolution> {
    const check = await probeBinaryExecutable(
      customPath,
      kind,
      this.platform,
      this.execTimeoutMs
    );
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

  private async resolveSingle(
    kind: BinaryKind,
    customPath: string | null
  ): Promise<SingleBinaryResolution> {
    // 1. User-configured custom path
    let customFailure: ErrorInfo | undefined;
    if (customPath) {
      const check = await probeBinaryExecutable(
        customPath,
        kind,
        this.platform,
        this.execTimeoutMs
      );
      if (check.valid) {
        return {
          resolved: true,
          path: check.path,
          version: check.version,
          source: 'custom'
        };
      }
      customFailure = check.error;
    }

    // 2. Bundled static binary under resources/bin/<platform>-<arch>
    const bundledCandidate = join(this.getBundledDirectory(), this.getExecutableFileName(kind));
    const bundledCheck = await probeBinaryExecutable(
      bundledCandidate,
      kind,
      this.platform,
      this.execTimeoutMs
    );
    if (bundledCheck.valid) {
      return {
        resolved: true,
        path: bundledCheck.path,
        version: bundledCheck.version,
        source: 'bundled'
      };
    }

    // 3. System PATH fallback ONLY in development mode (!isPackaged)
    if (!this.isPackaged) {
      const pathCandidates = this.collectPathCandidates(kind);
      for (const candidate of pathCandidates) {
        const check = await probeBinaryExecutable(
          candidate,
          kind,
          this.platform,
          this.execTimeoutMs
        );
        if (check.valid) {
          return {
            resolved: true,
            path: check.path,
            version: check.version,
            source: 'path'
          };
        }
      }
    }

    const packagedBundledError =
      this.isPackaged && bundledCheck.error && bundledCheck.error.code !== 'BINARY_NOT_FOUND'
        ? bundledCheck.error
        : undefined;

    return {
      resolved: false,
      path: null,
      version: null,
      source: 'missing',
      error:
        customFailure ??
        packagedBundledError ??
        createErrorInfo(
          'FFMPEG_NOT_FOUND',
          this.isPackaged
            ? `未找到内置的 ${kind} 可执行文件`
            : `未找到可用的 ${kind} 可执行文件`,
          this.isPackaged
            ? `请确认应用内置组件目录（resources/bin/${this.platform}-${this.arch}，预期路径：${bundledCandidate}）完整或重新安装应用，或在右上角「设置」中手动指定本地 ${kind} 路径。`
            : `请安装 FFmpeg（如 macOS 执行 brew install ffmpeg），或在设置中手动指定 ${kind} 路径。`
        )
    };
  }

  private collectPathCandidates(kind: BinaryKind): string[] {
    const fileName = this.getExecutableFileName(kind);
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
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
