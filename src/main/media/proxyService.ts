import { spawn, type ChildProcess } from 'node:child_process';
import { access, mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { MediaInfo, ProxyState } from '../../shared/types';
import { createErrorInfo, isErrorInfo, translateFfmpegError } from '../ffmpeg/errorTranslator';
import type { ProbeService } from '../ffmpeg/probeService';
import {
  clearDirectoryContents,
  collectDirectoryFiles,
  computeFileFingerprint,
  touchCacheFile
} from './cacheUtils';

export interface ProxyServiceOptions {
  cacheDir: string;
  probeService: ProbeService;
  resolveUrl: (localFilePath: string) => string;
  getQuotaBytes?: () => Promise<number>;
  onProgress?: (state: ProxyState) => void;
  killGraceMs?: number;
}

interface ActiveProxyTask {
  mediaId: string;
  sourcePath: string;
  tmpPath: string;
  targetPath: string;
  child: ChildProcess | null;
  cancelled: boolean;
  promise: Promise<ProxyState>;
}

const DEFAULT_QUOTA_BYTES = 4096 * 1024 * 1024; // 4 GB

/**
 * Generates lightweight 720p H.264/AAC MP4 proxy files in `<userData>/cache/proxy`
 * for non-Chromium-native media (MKV, HEVC, ProRes, AVI, etc.), with progress events,
 * graceful cancellation, and LRU quota eviction.
 */
export class ProxyService {
  private readonly cacheDir: string;
  private readonly probeService: ProbeService;
  private readonly resolveUrl: (localFilePath: string) => string;
  private readonly getQuotaBytes: () => Promise<number>;
  private readonly onProgress?: (state: ProxyState) => void;
  private readonly killGraceMs: number;
  private readonly states = new Map<string, ProxyState>();
  private readonly activeTasks = new Map<string, ActiveProxyTask>();

  constructor(options: ProxyServiceOptions) {
    this.cacheDir = options.cacheDir;
    this.probeService = options.probeService;
    this.resolveUrl = options.resolveUrl;
    this.getQuotaBytes = options.getQuotaBytes ?? (async () => DEFAULT_QUOTA_BYTES);
    this.onProgress = options.onProgress;
    this.killGraceMs = options.killGraceMs ?? 3000;
  }

  getCacheDir(): string {
    return this.cacheDir;
  }

  getProxyState(mediaId: string): ProxyState | null {
    const existing = this.states.get(mediaId);
    return existing ? { ...existing } : null;
  }

  /**
   * Checks if a cached proxy already exists on disk for a probed media file.
   */
  async findExistingProxy(mediaInfo: MediaInfo): Promise<ProxyState | null> {
    const memState = this.states.get(mediaInfo.id);
    if (memState) {
      if (memState.status === 'ready' && memState.proxyPath) {
        try {
          await access(memState.proxyPath);
          return { ...memState };
        } catch {
          // Cached file was evicted/deleted
        }
      } else if (memState.status === 'pending' || memState.status === 'transcoding') {
        return { ...memState };
      }
    }

    if (!mediaInfo.playability.requiresProxy) {
      return null;
    }

    try {
      const fp = await computeFileFingerprint(mediaInfo.filePath);
      const targetPath = join(this.cacheDir, `${fp.key}.mp4`);
      const info = await stat(targetPath);
      if (info.isFile() && info.size > 0) {
        await touchCacheFile(targetPath);
        const readyState: ProxyState = {
          mediaId: mediaInfo.id,
          sourcePath: mediaInfo.filePath,
          status: 'ready',
          progress: 100,
          proxyPath: targetPath,
          streamUrl: this.resolveUrl(targetPath),
          sizeBytes: info.size,
          updatedAt: new Date().toISOString()
        };
        this.states.set(mediaInfo.id, readyState);
        return { ...readyState };
      }
    } catch {
      // No cached proxy yet
    }

    return null;
  }

  /**
   * Starts (or attaches to) background proxy transcoding and returns the current ProxyState immediately.
   * Returns `{ state, completion }` when caller also wants to await completion (useful in tests).
   */
  async startProxy(
    ffmpegPath: string | null,
    ffprobePath: string | null,
    payload: { mediaId: string; filePath: string },
    knownMediaInfo?: MediaInfo
  ): Promise<{ state: ProxyState; completion: Promise<ProxyState> }> {
    const existingActive = this.activeTasks.get(payload.mediaId);
    if (existingActive) {
      return {
        state: this.getProxyState(payload.mediaId) ?? {
          mediaId: payload.mediaId,
          sourcePath: payload.filePath,
          status: 'transcoding',
          progress: 0,
          updatedAt: new Date().toISOString()
        },
        completion: existingActive.promise
      };
    }

    if (!ffmpegPath) {
      const failedState: ProxyState = {
        mediaId: payload.mediaId,
        sourcePath: payload.filePath,
        status: 'failed',
        progress: 0,
        updatedAt: new Date().toISOString(),
        error: createErrorInfo(
          'FFMPEG_NOT_FOUND',
          '未找到可用的 FFmpeg 可执行文件，无法生成预览代理',
          '请在设置中检查 FFmpeg 路径配置。'
        )
      };
      this.emitState(failedState);
      return { state: failedState, completion: Promise.resolve(failedState) };
    }

    const fp = await computeFileFingerprint(payload.filePath);
    const targetPath = join(this.cacheDir, `${fp.key}.mp4`);

    // Check existing disk proxy cache
    try {
      const info = await stat(targetPath);
      if (info.isFile() && info.size > 0) {
        await touchCacheFile(targetPath);
        const readyState: ProxyState = {
          mediaId: payload.mediaId,
          sourcePath: fp.resolvedPath,
          status: 'ready',
          progress: 100,
          proxyPath: targetPath,
          streamUrl: this.resolveUrl(targetPath),
          sizeBytes: info.size,
          updatedAt: new Date().toISOString()
        };
        this.emitState(readyState);
        return { state: readyState, completion: Promise.resolve(readyState) };
      }
    } catch {
      // Cache miss -> transcode
    }

    await mkdir(this.cacheDir, { recursive: true });
    const tmpPath = join(this.cacheDir, `.ffpgx.tmp.${fp.key}.${process.pid}.mp4`);

    const pendingState: ProxyState = {
      mediaId: payload.mediaId,
      sourcePath: fp.resolvedPath,
      status: 'pending',
      progress: 0,
      updatedAt: new Date().toISOString()
    };
    this.emitState(pendingState);

    const task: ActiveProxyTask = {
      mediaId: payload.mediaId,
      sourcePath: fp.resolvedPath,
      tmpPath,
      targetPath,
      child: null,
      cancelled: false,
      promise: Promise.resolve(pendingState)
    };

    const completion = this.runTranscodeTask(
      task,
      ffmpegPath,
      ffprobePath,
      knownMediaInfo
    );
    task.promise = completion;
    this.activeTasks.set(payload.mediaId, task);

    return {
      state: { ...pendingState },
      completion
    };
  }

  async cancelProxy(mediaId: string): Promise<void> {
    const active = this.activeTasks.get(mediaId);
    if (!active) {
      return;
    }

    active.cancelled = true;
    await this.terminateChildProcess(active);
    await rm(active.tmpPath, { force: true }).catch(() => undefined);

    const cancelledState: ProxyState = {
      mediaId: active.mediaId,
      sourcePath: active.sourcePath,
      status: 'cancelled',
      progress: 0,
      updatedAt: new Date().toISOString()
    };
    this.emitState(cancelledState);
    this.activeTasks.delete(mediaId);
  }

  /**
   * Cancels all active proxy transcodes and cleans up `.tmp` files on app exit.
   */
  async cleanupAll(): Promise<void> {
    const mediaIds = Array.from(this.activeTasks.keys());
    await Promise.allSettled(mediaIds.map((id) => this.cancelProxy(id)));
  }

  /**
   * Evicts oldest cached proxy `.mp4` files when directory usage exceeds quotaBytes.
   */
  async enforceQuota(
    quotaBytesOverride?: number,
    protectedPath?: string
  ): Promise<{ totalBytes: number; deletedFiles: string[] }> {
    const quotaBytes = quotaBytesOverride ?? (await this.getQuotaBytes());
    const stats = await collectDirectoryFiles(this.cacheDir);
    if (stats.totalBytes <= quotaBytes) {
      return { totalBytes: stats.totalBytes, deletedFiles: [] };
    }

    // Sort oldest access/modification time first (LRU)
    const sorted = [...stats.files].sort((a, b) => {
      const aTime = Math.max(a.atimeMs, a.mtimeMs);
      const bTime = Math.max(b.atimeMs, b.mtimeMs);
      return aTime - bTime;
    });

    let remainingBytes = stats.totalBytes;
    const deletedFiles: string[] = [];

    for (const entry of sorted) {
      if (remainingBytes <= quotaBytes) {
        break;
      }
      if (protectedPath && entry.path === protectedPath) {
        continue;
      }
      try {
        await rm(entry.path, { force: true });
        remainingBytes -= entry.size;
        deletedFiles.push(entry.path);
      } catch {
        // Ignore deletion race
      }
    }

    return {
      totalBytes: Math.max(0, remainingBytes),
      deletedFiles
    };
  }

  async getStats(): Promise<{ totalBytes: number; fileCount: number }> {
    const stats = await collectDirectoryFiles(this.cacheDir);
    return {
      totalBytes: stats.totalBytes,
      fileCount: stats.files.length
    };
  }

  async clearCache(): Promise<void> {
    await this.cleanupAll();
    this.states.clear();
    await clearDirectoryContents(this.cacheDir);
  }

  private async runTranscodeTask(
    task: ActiveProxyTask,
    ffmpegPath: string,
    ffprobePath: string | null,
    knownMediaInfo?: MediaInfo
  ): Promise<ProxyState> {
    try {
      const mediaInfo =
        knownMediaInfo ??
        (await this.probeService.probe(ffprobePath, task.sourcePath));

      if (task.cancelled) {
        return this.getProxyState(task.mediaId) ?? {
          mediaId: task.mediaId,
          sourcePath: task.sourcePath,
          status: 'cancelled',
          progress: 0,
          updatedAt: new Date().toISOString()
        };
      }

      if (!mediaInfo.playability.requiresProxy) {
        const notNeeded: ProxyState = {
          mediaId: task.mediaId,
          sourcePath: task.sourcePath,
          status: 'not_needed',
          progress: 100,
          streamUrl: this.resolveUrl(task.sourcePath),
          updatedAt: new Date().toISOString()
        };
        this.emitState(notNeeded);
        return notNeeded;
      }

      const durationSec = Math.max(0, mediaInfo.summary.durationSec);
      const hasVideo = mediaInfo.summary.hasVideo;
      const hasAudio = mediaInfo.summary.hasAudio;

      const args: string[] = ['-y', '-v', 'error', '-i', task.sourcePath];

      if (hasVideo) {
        args.push(
          '-threads',
          '4',
          '-vf',
          "scale='if(gt(ih,720),-2,trunc(iw/2)*2)':'if(gt(ih,720),720,trunc(ih/2)*2)'",
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '24',
          '-pix_fmt',
          'yuv420p'
        );
      } else {
        args.push('-vn');
      }

      if (hasAudio) {
        args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
      } else {
        args.push('-an');
      }

      args.push(
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        '-nostats',
        task.tmpPath
      );

      this.emitState({
        mediaId: task.mediaId,
        sourcePath: task.sourcePath,
        status: 'transcoding',
        progress: 1,
        updatedAt: new Date().toISOString()
      });

      const exitResult = await this.spawnTranscodeProcess(
        task,
        ffmpegPath,
        args,
        durationSec
      );

      if (task.cancelled) {
        await rm(task.tmpPath, { force: true }).catch(() => undefined);
        const cancelledState: ProxyState = {
          mediaId: task.mediaId,
          sourcePath: task.sourcePath,
          status: 'cancelled',
          progress: 0,
          updatedAt: new Date().toISOString()
        };
        this.emitState(cancelledState);
        return cancelledState;
      }

      if (exitResult.code !== 0) {
        await rm(task.tmpPath, { force: true }).catch(() => undefined);
        const failedState: ProxyState = {
          mediaId: task.mediaId,
          sourcePath: task.sourcePath,
          status: 'failed',
          progress: 0,
          updatedAt: new Date().toISOString(),
          error: translateFfmpegError(
            exitResult.stderr,
            `生成流畅预览代理失败：${basename(task.sourcePath)}`,
            'PROXY_TRANSCODE_FAILED'
          )
        };
        this.emitState(failedState);
        return failedState;
      }

      await rename(task.tmpPath, task.targetPath);
      const outStat = await stat(task.targetPath);
      await this.enforceQuota(undefined, task.targetPath);

      const readyState: ProxyState = {
        mediaId: task.mediaId,
        sourcePath: task.sourcePath,
        status: 'ready',
        progress: 100,
        proxyPath: task.targetPath,
        streamUrl: this.resolveUrl(task.targetPath),
        sizeBytes: outStat.size,
        updatedAt: new Date().toISOString()
      };
      this.emitState(readyState);
      return readyState;
    } catch (err) {
      await rm(task.tmpPath, { force: true }).catch(() => undefined);
      if (task.cancelled) {
        const cancelledState: ProxyState = {
          mediaId: task.mediaId,
          sourcePath: task.sourcePath,
          status: 'cancelled',
          progress: 0,
          updatedAt: new Date().toISOString()
        };
        this.emitState(cancelledState);
        return cancelledState;
      }
      const error = isErrorInfo(err)
        ? err
        : createErrorInfo(
            'PROXY_TRANSCODE_FAILED',
            `生成预览代理失败：${basename(task.sourcePath)}`,
            '您仍可直接导出源文件，或尝试清理代理缓存后重试。',
            err instanceof Error ? err.message : String(err)
          );
      const failedState: ProxyState = {
        mediaId: task.mediaId,
        sourcePath: task.sourcePath,
        status: 'failed',
        progress: 0,
        updatedAt: new Date().toISOString(),
        error
      };
      this.emitState(failedState);
      return failedState;
    } finally {
      this.activeTasks.delete(task.mediaId);
    }
  }

  private spawnTranscodeProcess(
    task: ActiveProxyTask,
    ffmpegPath: string,
    args: string[],
    durationSec: number
  ): Promise<{ code: number | null; stderr: string }> {
    return new Promise((resolveExit, rejectExit) => {
      const child = spawn(ffmpegPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      task.child = child;

      let stdoutBuf = '';
      let stderrBuf = '';
      let lastReportedProgress = 1;

      child.stdout.on('data', (chunk: Buffer) => {
        if (task.cancelled) {
          return;
        }
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? '';

        for (const line of lines) {
          const [key, val] = line.split('=');
          if (!key || !val) {
            continue;
          }
          if (key === 'out_time_us' || key === 'out_time_ms') {
            const rawUs = Number(val.trim());
            if (Number.isFinite(rawUs) && rawUs > 0 && durationSec > 0) {
              const outSec = rawUs / 1_000_000;
              const pct = Math.max(1, Math.min(99, Math.round((outSec / durationSec) * 100)));
              if (pct > lastReportedProgress) {
                lastReportedProgress = pct;
                this.emitState({
                  mediaId: task.mediaId,
                  sourcePath: task.sourcePath,
                  status: 'transcoding',
                  progress: pct,
                  updatedAt: new Date().toISOString()
                });
              }
            }
          }
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });

      child.once('error', (err) => {
        rejectExit(err);
      });

      child.once('close', (code) => {
        task.child = null;
        resolveExit({ code, stderr: stderrBuf });
      });
    });
  }

  private async terminateChildProcess(task: ActiveProxyTask): Promise<void> {
    const child = task.child;
    if (!child || child.killed || child.exitCode !== null) {
      return;
    }

    await new Promise<void>((resolveKill) => {
      let settled = false;
      const done = (): void => {
        if (!settled) {
          settled = true;
          resolveKill();
        }
      };

      const forceTimer = setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Process already gone
          }
        }
        done();
      }, this.killGraceMs);

      child.once('close', () => {
        clearTimeout(forceTimer);
        done();
      });

      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(forceTimer);
        done();
      }
    });
  }

  private emitState(state: ProxyState): void {
    this.states.set(state.mediaId, state);
    this.onProgress?.({ ...state });
  }
}
