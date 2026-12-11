import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, parse } from 'node:path';
import type {
  ErrorInfo,
  HwAccelCapabilities,
  JobProgressEvent,
  JobSpec
} from '../../shared/types';
import { compileJobCommand, type CompiledCommand } from './commandCompiler';
import { createErrorInfo, isErrorInfo, translateFfmpegError } from './errorTranslator';
import {
  assertSafeOutputPath,
  collectProtectedInputPaths,
  resolveSafeOutputPath
} from './outputPathGuard';
import type { ProbeService } from './probeService';
import {
  rasterizeSubtitleCues,
  type RenderedSubtitleCue
} from './subtitleBurnInFallback';
import {
  ffmpegSupportsFilter,
  rasterizeTextWatermarkPng
} from './textWatermarkRasterizer';

export interface ProcessRunnerOptions {
  killGraceMs?: number;
  tempDir?: string;
  onProgress?: (event: JobProgressEvent) => void;
}

export interface RunJobContext {
  ffmpegPath: string | null;
  ffprobePath?: string | null;
  probeService?: ProbeService;
  hwAccel?: HwAccelCapabilities | null;
  enableHwAccel?: boolean;
  overrideSafeOutputPath?: string;
  onProgress?: (event: JobProgressEvent) => void;
}

interface ActiveJobRecord {
  jobId: string;
  child: ChildProcess | null;
  cancelled: boolean;
  tmpPaths: Set<string>;
  tmpDirs: Set<string>;
  completion: Promise<JobProgressEvent>;
}

/**
 * Executes compiled FFmpeg jobs with `-progress pipe:1`, two-pass target-size support,
 * subtitle burn-in rasterization fallback, atomic temp-file writes, graceful SIGTERM/SIGKILL
 * cancellation cleanup, and E-002 automatic hardware->software fallback.
 */
export class ProcessRunner {
  private readonly killGraceMs: number;
  private readonly tempDir: string;
  private readonly defaultOnProgress?: (event: JobProgressEvent) => void;
  private readonly activeJobs = new Map<string, ActiveJobRecord>();

  constructor(options: ProcessRunnerOptions = {}) {
    this.killGraceMs = options.killGraceMs ?? 3000;
    this.tempDir = options.tempDir ?? tmpdir();
    this.defaultOnProgress = options.onProgress;
  }

  isRunning(jobId: string): boolean {
    return this.activeJobs.has(jobId);
  }

  /**
   * Starts a job asynchronously and returns `{ jobId, safeOutputPath, completion }`.
   */
  async startJob(
    rawSpec: JobSpec,
    context: RunJobContext
  ): Promise<{
    jobId: string;
    safeOutputPath: string;
    completion: Promise<JobProgressEvent>;
  }> {
    if (!context.ffmpegPath) {
      throw createErrorInfo(
        'FFMPEG_NOT_FOUND',
        '未找到可用的 FFmpeg 可执行文件，无法开始导出',
        '请在右上角「设置」中检查 FFmpeg 路径配置。'
      );
    }

    if (this.activeJobs.has(rawSpec.id)) {
      throw createErrorInfo(
        'JOB_ALREADY_RUNNING',
        `任务 ${rawSpec.id} 正在执行中，请等待完成或先取消后再试`,
        '您可以点击取消按钮终止当前任务。'
      );
    }

    const emit = (event: JobProgressEvent): void => {
      context.onProgress?.(event);
      this.defaultOnProgress?.(event);
    };

    const tmpPaths = new Set<string>();
    const tmpDirs = new Set<string>();

    try {
      const spec = await this.enrichMissingMediaSources(rawSpec, context);
      const [supportsDrawtext, supportsSubtitles] = await Promise.all([
        ffmpegSupportsFilter(context.ffmpegPath, 'drawtext'),
        ffmpegSupportsFilter(context.ffmpegPath, 'subtitles')
      ]);

      const activeWm = findJobWatermark(spec);
      let tempWatermarkPng: string | undefined;
      if (
        activeWm?.enabled &&
        activeWm.type === 'text' &&
        activeWm.text?.trim() &&
        !supportsDrawtext
      ) {
        await mkdir(this.tempDir, { recursive: true });
        tempWatermarkPng = join(
          this.tempDir,
          `.ffpgx.wm.${sanitizeId(spec.id)}.${process.pid}.${Date.now()}.png`
        );
        tmpPaths.add(tempWatermarkPng);
        await rasterizeTextWatermarkPng(activeWm, tempWatermarkPng);
      }

      let renderedSubtitleCues: RenderedSubtitleCue[] | undefined;
      let subtitleTempDir: string | undefined;
      if (
        spec.kind === 'subtitle' &&
        spec.subtitleOptions?.mode === 'burn-in' &&
        !supportsSubtitles
      ) {
        subtitleTempDir = join(
          this.tempDir,
          `.ffpgx.sub.${sanitizeId(spec.id)}.${process.pid}.${Date.now()}`
        );
        tmpDirs.add(subtitleTempDir);
        renderedSubtitleCues = await rasterizeSubtitleCues({
          subtitlePath: spec.subtitleOptions.subtitlePath,
          outputDir: subtitleTempDir,
          fontSize: spec.subtitleOptions.fontSize,
          fontColor: spec.subtitleOptions.fontColor
        });
      }

      let passTempDir: string | undefined;
      let passLogPrefix: string | undefined;
      if (spec.kind === 'target-size' || spec.qualityMode === 'target-size') {
        passTempDir = join(
          this.tempDir,
          `.ffpgx.pass.${sanitizeId(spec.id)}.${process.pid}.${Date.now()}`
        );
        tmpDirs.add(passTempDir);
        await mkdir(passTempDir, { recursive: true });
        passLogPrefix = join(passTempDir, 'pass');
      }

      const previewCompiled = compileJobCommand(spec, {
        hwAccel: context.hwAccel,
        enableHwAccel: context.enableHwAccel,
        supportsDrawtext,
        supportsSubtitles,
        resolvedTextWatermarkImagePath: tempWatermarkPng,
        renderedSubtitleCues,
        passLogPrefix,
        ...(context.overrideSafeOutputPath
          ? { safeOutputPath: context.overrideSafeOutputPath }
          : {})
      });

      let actualWritePath: string;
      let frameWorkDir: string | undefined;

      if (spec.kind === 'frame-extract') {
        const frameOpts = spec.frameExtractOptions;
        if (frameOpts?.mode === 'single') {
          await mkdir(dirname(previewCompiled.safeOutputPath), { recursive: true });
          actualWritePath = buildAtomicTempOutputPath(
            previewCompiled.safeOutputPath,
            spec.id
          );
          tmpPaths.add(actualWritePath);
        } else {
          await mkdir(previewCompiled.safeOutputPath, { recursive: true });
          frameWorkDir = join(
            previewCompiled.safeOutputPath,
            `.ffpgx.frames.${sanitizeId(spec.id)}.${process.pid}.${Date.now()}`
          );
          tmpDirs.add(frameWorkDir);
          await mkdir(frameWorkDir, { recursive: true });
          const ext = frameOpts?.imageFormat ?? 'jpg';
          actualWritePath = join(frameWorkDir, `frame_%04d.${ext}`);
        }
      } else {
        await mkdir(dirname(previewCompiled.safeOutputPath), { recursive: true });
        actualWritePath = buildAtomicTempOutputPath(
          previewCompiled.safeOutputPath,
          spec.id
        );
        tmpPaths.add(actualWritePath);
      }

      const initialCompiled = compileJobCommand(spec, {
        hwAccel: context.hwAccel,
        enableHwAccel: context.enableHwAccel,
        supportsDrawtext,
        supportsSubtitles,
        resolvedTextWatermarkImagePath: tempWatermarkPng,
        renderedSubtitleCues,
        passLogPrefix,
        safeOutputPath: previewCompiled.safeOutputPath,
        actualWritePath
      });

      const record: ActiveJobRecord = {
        jobId: spec.id,
        child: null,
        cancelled: false,
        tmpPaths,
        tmpDirs,
        completion: Promise.resolve({
          jobId: spec.id,
          status: 'pending',
          progress: 0
        })
      };

      const completion = this.executeCompiledJob(
        record,
        spec,
        initialCompiled,
        context,
        {
          supportsDrawtext,
          supportsSubtitles,
          tempWatermarkPng,
          renderedSubtitleCues,
          passLogPrefix,
          frameWorkDir
        },
        emit
      );
      record.completion = completion;
      this.activeJobs.set(spec.id, record);

      return {
        jobId: spec.id,
        safeOutputPath: initialCompiled.safeOutputPath,
        completion
      };
    } catch (err) {
      await cleanupPathsAndDirs(tmpPaths, tmpDirs);
      throw err;
    }
  }

  async cancelJob(jobId: string): Promise<void> {
    const record = this.activeJobs.get(jobId);
    if (!record) {
      return;
    }
    record.cancelled = true;
    await this.terminateChild(record);
    await cleanupPathsAndDirs(record.tmpPaths, record.tmpDirs);
  }

  async cleanupAll(): Promise<void> {
    const ids = Array.from(this.activeJobs.keys());
    await Promise.allSettled(ids.map((id) => this.cancelJob(id)));
  }

  private async enrichMissingMediaSources(
    spec: JobSpec,
    context: RunJobContext
  ): Promise<JobSpec> {
    const needsDuration =
      spec.kind === 'target-size' ||
      spec.qualityMode === 'target-size' ||
      (spec.kind === 'audio-process' && !spec.audioOptions?.durationSec);

    if (!needsDuration || !context.probeService || !context.ffprobePath) {
      return spec;
    }

    const primaryPath = spec.inputPaths[0];
    if (!primaryPath) {
      return spec;
    }
    const existing = Object.values(spec.mediaSources ?? {}).find(
      (s) => s.filePath === primaryPath
    );
    if (existing && existing.durationSec > 0) {
      return spec;
    }

    const probed = await context.probeService.probe(context.ffprobePath, primaryPath);
    return {
      ...spec,
      mediaSources: {
        ...(spec.mediaSources ?? {}),
        [probed.id]: {
          filePath: probed.filePath,
          durationSec: probed.summary.durationSec,
          width: probed.summary.width || undefined,
          height: probed.summary.height || undefined,
          hasAudio: probed.summary.hasAudio,
          hasVideo: probed.summary.hasVideo
        }
      }
    };
  }

  private async executeCompiledJob(
    record: ActiveJobRecord,
    spec: JobSpec,
    initialCompiled: CompiledCommand,
    context: RunJobContext,
    assets: {
      supportsDrawtext: boolean;
      supportsSubtitles: boolean;
      tempWatermarkPng?: string;
      renderedSubtitleCues?: RenderedSubtitleCue[];
      passLogPrefix?: string;
      frameWorkDir?: string;
    },
    emit: (event: JobProgressEvent) => void
  ): Promise<JobProgressEvent> {
    const protectedInputs = collectProtectedInputPaths(spec);
    let currentCompiled = initialCompiled;
    let usedFallbackSoftware = false;

    try {
      emit({
        jobId: spec.id,
        status: 'running',
        progress: 0,
        durationSec: currentCompiled.estimatedDurationSec
      });

      // Two-pass Pass 1 (when target-size active without underflow)
      if (currentCompiled.pass1Argv && !record.cancelled) {
        const pass1Result = await this.spawnFfmpeg(
          record,
          context.ffmpegPath!,
          currentCompiled.pass1Argv,
          currentCompiled.estimatedDurationSec,
          usedFallbackSoftware,
          { minPct: 1, maxPct: 49 },
          emit
        );
        if (record.cancelled) {
          return this.emitCancelled(spec.id, emit);
        }
        if (pass1Result.code !== 0) {
          const errorInfo = translateFfmpegError(
            pass1Result.stderr,
            '目标体积压缩第一遍分析失败',
            'TARGET_SIZE_PASS1_FAILED'
          );
          const failedEvent: JobProgressEvent = {
            jobId: spec.id,
            status: 'failed',
            progress: 0,
            error: errorInfo
          };
          emit(failedEvent);
          return failedEvent;
        }
      }

      const pass2Range = currentCompiled.pass1Argv
        ? { minPct: 50, maxPct: 99 }
        : { minPct: 1, maxPct: 99 };

      let runResult = await this.spawnFfmpeg(
        record,
        context.ffmpegPath!,
        currentCompiled.argv,
        currentCompiled.estimatedDurationSec,
        usedFallbackSoftware,
        pass2Range,
        emit
      );

      // E-002: Silent fallback to software encoder if hardware encoder fails
      if (
        !record.cancelled &&
        runResult.code !== 0 &&
        currentCompiled.isHardwareEncoder &&
        currentCompiled.softwareFallbackEncoder
      ) {
        await rm(currentCompiled.actualWritePath, { force: true }).catch(
          () => undefined
        );

        const fallbackTmp = buildAtomicTempOutputPath(
          currentCompiled.safeOutputPath,
          `${spec.id}_sw`
        );
        record.tmpPaths.add(fallbackTmp);

        currentCompiled = compileJobCommand(
          {
            ...spec,
            forcedVideoEncoder: currentCompiled.softwareFallbackEncoder,
            preferHardwareAccel: false
          },
          {
            hwAccel: context.hwAccel,
            enableHwAccel: false,
            supportsDrawtext: assets.supportsDrawtext,
            supportsSubtitles: assets.supportsSubtitles,
            resolvedTextWatermarkImagePath: assets.tempWatermarkPng,
            renderedSubtitleCues: assets.renderedSubtitleCues,
            passLogPrefix: assets.passLogPrefix,
            safeOutputPath: currentCompiled.safeOutputPath,
            actualWritePath: fallbackTmp
          }
        );

        usedFallbackSoftware = true;
        emit({
          jobId: spec.id,
          status: 'running',
          progress: 1,
          durationSec: currentCompiled.estimatedDurationSec,
          usedFallbackSoftware: true,
          notice: '硬件编码启动受限，已自动切换兼容模式继续导出...'
        });

        runResult = await this.spawnFfmpeg(
          record,
          context.ffmpegPath!,
          currentCompiled.argv,
          currentCompiled.estimatedDurationSec,
          usedFallbackSoftware,
          { minPct: 1, maxPct: 99 },
          emit
        );
      }

      if (record.cancelled) {
        return this.emitCancelled(spec.id, emit);
      }

      if (runResult.code !== 0) {
        const errorInfo = translateFfmpegError(
          runResult.stderr,
          '导出媒体处理失败，请检查源文件与参数配置',
          'JOB_EXECUTION_FAILED'
        );
        const failedEvent: JobProgressEvent = {
          jobId: spec.id,
          status: 'failed',
          progress: 0,
          usedFallbackSoftware,
          error: errorInfo
        };
        emit(failedEvent);
        return failedEvent;
      }

      if (spec.kind === 'frame-extract' && assets.frameWorkDir) {
        const extractedNames = (await readdir(assets.frameWorkDir))
          .filter((n) => !n.startsWith('.'))
          .sort();
        if (extractedNames.length === 0) {
          const failedEvent: JobProgressEvent = {
            jobId: spec.id,
            status: 'failed',
            progress: 0,
            error: createErrorInfo(
              'FRAME_EXTRACT_EMPTY',
              '未能从视频中提取到任何画面帧',
              '请检查视频流是否完整，或尝试改用「按时间间隔」截帧。'
            )
          };
          emit(failedEvent);
          return failedEvent;
        }

        const baseName = parse(spec.inputPaths[0] ?? 'video').name;
        const outputPaths: string[] = [];
        for (let i = 0; i < extractedNames.length; i++) {
          const fileName = extractedNames[i]!;
          const ext = extname(fileName);
          const desired = join(
            currentCompiled.safeOutputPath,
            `${baseName}_frame_${String(i + 1).padStart(4, '0')}${ext}`
          );
          const safe = resolveSafeOutputPath({
            inputPaths: protectedInputs,
            desiredOutputPath: desired
          });
          await rename(join(assets.frameWorkDir, fileName), safe.safeOutputPath);
          outputPaths.push(safe.safeOutputPath);
        }

        const completedEvent: JobProgressEvent = {
          jobId: spec.id,
          status: 'completed',
          progress: 100,
          durationSec: currentCompiled.estimatedDurationSec,
          outputPath: currentCompiled.safeOutputPath,
          outputPaths,
          usedFallbackSoftware,
          notice: `成功提取 ${outputPaths.length} 张画面截图`
        };
        emit(completedEvent);
        return completedEvent;
      }

      // Atomic move for single file outputs (all modes except multi-frame extraction)
      assertSafeOutputPath(currentCompiled.safeOutputPath, protectedInputs);
      await rename(currentCompiled.actualWritePath, currentCompiled.safeOutputPath);
      record.tmpPaths.delete(currentCompiled.actualWritePath);

      const outputPaths =
        spec.kind === 'frame-extract' ? [currentCompiled.safeOutputPath] : undefined;

      const completedEvent: JobProgressEvent = {
        jobId: spec.id,
        status: 'completed',
        progress: 100,
        durationSec: currentCompiled.estimatedDurationSec,
        outputPath: currentCompiled.safeOutputPath,
        ...(outputPaths ? { outputPaths } : {}),
        usedFallbackSoftware,
        ...(usedFallbackSoftware
          ? { notice: '已自动切换兼容模式完成导出' }
          : currentCompiled.warnings.length > 0
            ? { notice: currentCompiled.warnings[0] }
            : {})
      };
      emit(completedEvent);
      return completedEvent;
    } catch (err) {
      if (record.cancelled) {
        return this.emitCancelled(spec.id, emit);
      }

      const errorInfo: ErrorInfo = isErrorInfo(err)
        ? err
        : createErrorInfo(
            'JOB_EXECUTION_FAILED',
            '导出任务执行出现异常',
            '请检查磁盘空间和目标目录写入权限后重试。',
            err instanceof Error ? err.message : String(err)
          );
      const failedEvent: JobProgressEvent = {
        jobId: spec.id,
        status: 'failed',
        progress: 0,
        usedFallbackSoftware,
        error: errorInfo
      };
      emit(failedEvent);
      return failedEvent;
    } finally {
      await cleanupPathsAndDirs(record.tmpPaths, record.tmpDirs);
      this.activeJobs.delete(spec.id);
    }
  }

  private emitCancelled(
    jobId: string,
    emit: (event: JobProgressEvent) => void
  ): JobProgressEvent {
    const cancelledEvent: JobProgressEvent = {
      jobId,
      status: 'cancelled',
      progress: 0,
      notice: '已取消导出并清理临时文件'
    };
    emit(cancelledEvent);
    return cancelledEvent;
  }

  private spawnFfmpeg(
    record: ActiveJobRecord,
    ffmpegPath: string,
    compiledArgv: string[],
    estimatedDurationSec: number,
    usedFallbackSoftware: boolean,
    pctWindow: { minPct: number; maxPct: number },
    emit: (event: JobProgressEvent) => void
  ): Promise<{ code: number | null; stderr: string }> {
    return new Promise((resolveExit, rejectExit) => {
      const outputTarget = compiledArgv[compiledArgv.length - 1]!;
      const args = [
        ...compiledArgv.slice(0, -1),
        '-progress',
        'pipe:1',
        '-nostats',
        outputTarget
      ];

      const child = spawn(ffmpegPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      record.child = child;

      let stdoutBuf = '';
      let stderrBuf = '';
      let lastPct = pctWindow.minPct;
      let latestFps: number | undefined;
      let latestSpeed: string | undefined;
      let latestSpeedRatio = 0;
      let latestOutSec = 0;

      const durationSec = Math.max(0, estimatedDurationSec);

      child.stdout.on('data', (chunk: Buffer) => {
        if (record.cancelled) {
          return;
        }
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? '';

        for (const line of lines) {
          const eqIdx = line.indexOf('=');
          if (eqIdx === -1) continue;
          const key = line.slice(0, eqIdx).trim();
          const val = line.slice(eqIdx + 1).trim();

          if (key === 'fps') {
            const parsedFps = Number(val);
            if (Number.isFinite(parsedFps) && parsedFps > 0) {
              latestFps = parsedFps;
            }
          } else if (key === 'speed') {
            latestSpeed = val;
            const ratio = Number(val.replace(/x$/i, ''));
            if (Number.isFinite(ratio) && ratio > 0) {
              latestSpeedRatio = ratio;
            }
          } else if (key === 'out_time_us' || key === 'out_time_ms') {
            const us = Number(val);
            if (Number.isFinite(us) && us >= 0) {
              latestOutSec = us / 1_000_000;
            }
          } else if (key === 'progress') {
            if (durationSec > 0) {
              const rawRatio =
                val === 'end' ? 1 : Math.max(0, Math.min(1, latestOutSec / durationSec));
              const mappedPct = Math.round(
                pctWindow.minPct + rawRatio * (pctWindow.maxPct - pctWindow.minPct)
              );
              const clampedPct = Math.max(pctWindow.minPct, Math.min(pctWindow.maxPct, mappedPct));
              if (clampedPct > lastPct || val === 'continue') {
                lastPct = Math.max(lastPct, clampedPct);
                const remainingMediaSec = Math.max(0, durationSec - latestOutSec);
                const etaSec =
                  latestSpeedRatio > 0
                    ? Math.round((remainingMediaSec / latestSpeedRatio) * 10) / 10
                    : undefined;
                emit({
                  jobId: record.jobId,
                  status: 'running',
                  progress: lastPct,
                  ...(latestFps !== undefined ? { fps: latestFps } : {}),
                  ...(latestSpeed ? { speed: latestSpeed } : {}),
                  outTimeSec: Math.round(latestOutSec * 100) / 100,
                  durationSec,
                  ...(etaSec !== undefined ? { etaSec } : {}),
                  ...(usedFallbackSoftware ? { usedFallbackSoftware: true } : {})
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
        record.child = null;
        rejectExit(err);
      });

      child.once('close', (code) => {
        record.child = null;
        resolveExit({ code, stderr: stderrBuf });
      });
    });
  }

  private async terminateChild(record: ActiveJobRecord): Promise<void> {
    const child = record.child;
    if (!child || child.killed || child.exitCode !== null) {
      return;
    }

    await new Promise<void>((resolveStop) => {
      let settled = false;
      const done = (): void => {
        if (!settled) {
          settled = true;
          resolveStop();
        }
      };

      const forceTimer = setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore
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
}

async function cleanupPathsAndDirs(
  tmpPaths: Set<string>,
  tmpDirs: Set<string>
): Promise<void> {
  const fileRemoves = Array.from(tmpPaths).map((p) => rm(p, { force: true }));
  const dirRemoves = Array.from(tmpDirs).map((d) =>
    rm(d, { recursive: true, force: true })
  );
  await Promise.allSettled([...fileRemoves, ...dirRemoves]);
  tmpPaths.clear();
  tmpDirs.clear();
}

export function buildAtomicTempOutputPath(safeOutputPath: string, jobId: string): string {
  const dir = dirname(safeOutputPath);
  const ext = extname(safeOutputPath) || '.mp4';
  const cleanId = sanitizeId(jobId);
  return join(dir, `.ffpgx.tmp.${cleanId}.${process.pid}${ext}`);
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'job';
}

function findJobWatermark(spec: JobSpec) {
  if (spec.watermark?.enabled) {
    return spec.watermark;
  }
  const vTracks = spec.timeline?.tracks.filter((t) => t.type === 'video') ?? [];
  for (const track of vTracks) {
    const wmClip = track.clips.find((c) => c.watermark?.enabled);
    if (wmClip?.watermark) {
      return wmClip.watermark;
    }
  }
  return null;
}
