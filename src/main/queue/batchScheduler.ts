import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import type {
  BatchTaskItem,
  BatchTaskState,
  HwAccelCapabilities,
  JobSpec
} from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import {
  collectProtectedInputPaths,
  normalizePathForComparison,
  resolveSafeOutputPath
} from '../ffmpeg/outputPathGuard';
import type { ProbeService } from '../ffmpeg/probeService';
import type { ProcessRunner } from '../ffmpeg/processRunner';

export interface BatchSchedulerDeps {
  processRunner: ProcessRunner;
  probeService: ProbeService;
  getFfmpegPath: () => Promise<string | null>;
  getFfprobePath: () => Promise<string | null>;
  getHwAccel: () => Promise<HwAccelCapabilities | null>;
  getEnableHwAccel: () => Promise<boolean>;
  onProgress?: (state: BatchTaskState) => void;
}

interface InternalBatchItem {
  item: BatchTaskItem;
  baseSpec: JobSpec;
  activeRunnerJobId: string | null;
  cancelled: boolean;
  attempt: number;
}

interface InternalBatchRecord {
  batchId: string;
  mode: 'batch-edit' | 'batch-convert';
  status: BatchTaskState['status'];
  concurrency: number;
  items: InternalBatchItem[];
  cancelled: boolean;
  startedAt: string;
  finishedAt?: string;
  runPromise: Promise<BatchTaskState>;
}

/**
 * Manages concurrent FFmpeg batch queues with configurable concurrency (1-4),
 * per-item anti-overwrite output reservation, single-item failure isolation,
 * graceful cancellation with zero temp residue, and failed-item retries.
 */
export class BatchScheduler {
  private readonly deps: BatchSchedulerDeps;
  private readonly batches = new Map<string, InternalBatchRecord>();

  constructor(deps: BatchSchedulerDeps) {
    this.deps = deps;
  }

  getState(batchId: string): BatchTaskState | null {
    const rec = this.batches.get(batchId);
    return rec ? this.snapshot(rec) : null;
  }

  async startBatch(payload: {
    mode: 'batch-edit' | 'batch-convert';
    specs: JobSpec[];
    concurrency?: number;
  }): Promise<BatchTaskState> {
    if (!Array.isArray(payload.specs) || payload.specs.length === 0) {
      throw createErrorInfo(
        'EMPTY_BATCH_QUEUE',
        '批量任务队列为空，无法启动',
        '请至少添加一个媒体文件到批量处理列表。'
      );
    }

    const batchId = `batch_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const concurrency = clampConcurrency(payload.concurrency ?? 2);
    const reservedNorms = new Set<string>();

    const internalItems: InternalBatchItem[] = payload.specs.map((spec, index) => {
      const itemId = spec.id || `${batchId}_item_${index + 1}`;
      const sourcePath = spec.inputPaths[0] ?? '';
      const protectedSources = collectProtectedInputPaths(spec);
      const safeOut = resolveSafeOutputPath({
        inputPaths: protectedSources,
        desiredOutputPath: spec.outputPath,
        existsFn: (candidate) =>
          existsSync(candidate) ||
          reservedNorms.has(normalizePathForComparison(candidate))
      }).safeOutputPath;

      reservedNorms.add(normalizePathForComparison(safeOut));

      const normalizedSpec: JobSpec = {
        ...spec,
        id: itemId,
        outputPath: safeOut
      };

      const taskItem: BatchTaskItem = {
        id: itemId,
        sourcePath,
        fileName: basename(sourcePath || `task_${index + 1}`),
        outputPath: safeOut,
        jobSpec: normalizedSpec,
        status: 'pending',
        progress: 0
      };

      return {
        item: taskItem,
        baseSpec: normalizedSpec,
        activeRunnerJobId: null,
        cancelled: false,
        attempt: 0
      };
    });

    const record: InternalBatchRecord = {
      batchId,
      mode: payload.mode,
      status: 'running',
      concurrency,
      items: internalItems,
      cancelled: false,
      startedAt: new Date().toISOString(),
      runPromise: Promise.resolve({} as BatchTaskState)
    };

    this.batches.set(batchId, record);
    const initial = this.snapshot(record);
    this.emit(record);

    record.runPromise = this.executeQueue(record);
    return initial;
  }

  /**
   * Awaits completion of a running batch (primarily helpful for deterministic testing).
   */
  async waitForBatch(batchId: string): Promise<BatchTaskState> {
    const rec = this.batches.get(batchId);
    if (!rec) {
      throw createErrorInfo('BATCH_NOT_FOUND', `找不到批量任务 ${batchId}`);
    }
    return rec.runPromise;
  }

  async cancelItem(batchId: string, itemId: string): Promise<void> {
    const rec = this.batches.get(batchId);
    if (!rec) return;

    const entry = rec.items.find((i) => i.item.id === itemId);
    if (!entry) return;

    if (
      entry.item.status === 'completed' ||
      entry.item.status === 'failed' ||
      entry.item.status === 'cancelled'
    ) {
      return;
    }

    entry.cancelled = true;
    if (entry.item.status === 'pending') {
      entry.item.status = 'cancelled';
      entry.item.progress = 0;
      entry.item.notice = '已取消';
      this.emit(rec);
      return;
    }

    const runnerJobId = entry.activeRunnerJobId;
    if (runnerJobId) {
      await this.deps.processRunner.cancelJob(runnerJobId);
    }
    entry.item.status = 'cancelled';
    entry.item.progress = 0;
    entry.item.notice = '已取消并清理临时文件';
    this.emit(rec);
  }

  async cancelBatch(batchId: string): Promise<void> {
    const rec = this.batches.get(batchId);
    if (!rec) return;

    rec.cancelled = true;
    const runningTargets: InternalBatchItem[] = [];

    for (const entry of rec.items) {
      if (entry.item.status === 'pending') {
        entry.cancelled = true;
        entry.item.status = 'cancelled';
        entry.item.progress = 0;
        entry.item.notice = '队列已取消';
      } else if (entry.item.status === 'running') {
        entry.cancelled = true;
        runningTargets.push(entry);
      }
    }
    this.emit(rec);

    await Promise.allSettled(
      runningTargets.map((entry) => this.cancelItem(batchId, entry.item.id))
    );
  }

  async retryFailed(batchId: string): Promise<BatchTaskState> {
    const rec = this.batches.get(batchId);
    if (!rec) {
      throw createErrorInfo('BATCH_NOT_FOUND', `找不到批量任务 ${batchId}`);
    }

    // Ensure previous run settled before re-queuing
    await rec.runPromise.catch(() => undefined);

    const reservedNorms = new Set<string>(
      rec.items
        .filter((e) => e.item.status === 'completed')
        .map((e) => normalizePathForComparison(e.item.outputPath))
    );

    let resetCount = 0;
    for (const entry of rec.items) {
      if (entry.item.status === 'failed' || entry.item.status === 'cancelled') {
        const protectedSources = collectProtectedInputPaths(entry.baseSpec);
        const safeOut = resolveSafeOutputPath({
          inputPaths: protectedSources,
          desiredOutputPath: entry.baseSpec.outputPath,
          existsFn: (candidate) =>
            existsSync(candidate) ||
            reservedNorms.has(normalizePathForComparison(candidate))
        }).safeOutputPath;
        reservedNorms.add(normalizePathForComparison(safeOut));

        entry.cancelled = false;
        entry.activeRunnerJobId = null;
        entry.item.outputPath = safeOut;
        entry.baseSpec = { ...entry.baseSpec, outputPath: safeOut };
        entry.item.jobSpec = entry.baseSpec;
        entry.item.status = 'pending';
        entry.item.progress = 0;
        entry.item.speed = undefined;
        entry.item.elapsedMs = undefined;
        entry.item.error = undefined;
        entry.item.notice = undefined;
        entry.item.usedFallbackSoftware = undefined;
        resetCount++;
      }
    }

    if (resetCount > 0) {
      rec.cancelled = false;
      rec.status = 'running';
      rec.finishedAt = undefined;
      this.emit(rec);
      rec.runPromise = this.executeQueue(rec);
    }

    return this.snapshot(rec);
  }

  async cleanupAll(): Promise<void> {
    const ids = Array.from(this.batches.keys());
    await Promise.allSettled(ids.map((id) => this.cancelBatch(id)));
  }

  private async executeQueue(rec: InternalBatchRecord): Promise<BatchTaskState> {
    const pendingEntries = rec.items.filter((e) => e.item.status === 'pending');
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (cursor < pendingEntries.length) {
        if (rec.cancelled) {
          return;
        }
        const entry = pendingEntries[cursor++];
        if (!entry || entry.cancelled || entry.item.status !== 'pending') {
          continue;
        }
        await this.runSingleItem(rec, entry);
      }
    };

    const workerCount = Math.min(rec.concurrency, Math.max(1, pendingEntries.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    rec.finishedAt = new Date().toISOString();
    rec.status = computeFinalBatchStatus(rec);
    this.emit(rec);
    return this.snapshot(rec);
  }

  private async runSingleItem(
    rec: InternalBatchRecord,
    entry: InternalBatchItem
  ): Promise<void> {
    const startedMs = Date.now();
    entry.attempt += 1;
    const runnerJobId = `${entry.item.id}_a${entry.attempt}`;
    entry.activeRunnerJobId = runnerJobId;
    entry.item.status = 'running';
    entry.item.progress = 1;
    this.emit(rec);

    try {
      const [ffmpegPath, ffprobePath, hwAccel, enableHwAccel] = await Promise.all([
        this.deps.getFfmpegPath(),
        this.deps.getFfprobePath(),
        this.deps.getHwAccel(),
        this.deps.getEnableHwAccel()
      ]);

      if (entry.cancelled || rec.cancelled) {
        entry.item.status = 'cancelled';
        entry.item.progress = 0;
        this.emit(rec);
        return;
      }

      const executionSpec: JobSpec = {
        ...entry.baseSpec,
        id: runnerJobId
      };

      let lastEmittedPct = 1;
      const started = await this.deps.processRunner.startJob(executionSpec, {
        ffmpegPath,
        ffprobePath,
        probeService: this.deps.probeService,
        hwAccel,
        enableHwAccel,
        overrideSafeOutputPath: entry.item.outputPath,
        onProgress: (ev) => {
          if (entry.cancelled) return;
          if (ev.status === 'running') {
            entry.item.progress = Math.max(entry.item.progress, ev.progress);
            entry.item.speed = ev.speed;
            entry.item.elapsedMs = Date.now() - startedMs;
            if (ev.usedFallbackSoftware) {
              entry.item.usedFallbackSoftware = true;
            }
            if (ev.notice) {
              entry.item.notice = ev.notice;
            }
            if (entry.item.progress >= lastEmittedPct + 2 || ev.notice) {
              lastEmittedPct = entry.item.progress;
              this.emit(rec);
            }
          }
        }
      });

      entry.item.outputPath = started.safeOutputPath;
      const finalEvent = await started.completion;
      entry.item.elapsedMs = Date.now() - startedMs;

      if (entry.cancelled || finalEvent.status === 'cancelled') {
        entry.item.status = 'cancelled';
        entry.item.progress = 0;
        entry.item.notice = finalEvent.notice ?? '已取消并清理临时文件';
      } else if (finalEvent.status === 'completed') {
        entry.item.status = 'completed';
        entry.item.progress = 100;
        if (finalEvent.outputPath) {
          entry.item.outputPath = finalEvent.outputPath;
        }
        if (finalEvent.outputPaths) {
          entry.item.outputPaths = finalEvent.outputPaths;
        }
        entry.item.usedFallbackSoftware = finalEvent.usedFallbackSoftware;
        entry.item.notice = finalEvent.notice;
      } else {
        entry.item.status = 'failed';
        entry.item.progress = 0;
        entry.item.error =
          finalEvent.error ??
          createErrorInfo('BATCH_ITEM_FAILED', '任务处理失败', '请检查源文件是否完好。');
      }
    } catch (err) {
      entry.item.elapsedMs = Date.now() - startedMs;
      if (entry.cancelled || rec.cancelled) {
        entry.item.status = 'cancelled';
        entry.item.progress = 0;
        entry.item.notice = '已取消并清理临时文件';
      } else {
        entry.item.status = 'failed';
        entry.item.progress = 0;
        entry.item.error = toErrorInfo(
          err,
          'BATCH_ITEM_FAILED',
          `处理文件失败：${entry.item.fileName}`
        );
      }
    } finally {
      entry.activeRunnerJobId = null;
      this.emit(rec);
    }
  }

  private emit(rec: InternalBatchRecord): void {
    this.deps.onProgress?.(this.snapshot(rec));
  }

  private snapshot(rec: InternalBatchRecord): BatchTaskState {
    let completedCount = 0;
    let failedCount = 0;
    let cancelledCount = 0;
    let runningCount = 0;

    const items = rec.items.map(({ item }) => {
      if (item.status === 'completed') completedCount++;
      else if (item.status === 'failed') failedCount++;
      else if (item.status === 'cancelled') cancelledCount++;
      else if (item.status === 'running') runningCount++;
      return { ...item };
    });

    const status =
      runningCount > 0 || items.some((i) => i.status === 'pending')
        ? 'running'
        : computeFinalBatchStatus(rec);

    return {
      batchId: rec.batchId,
      mode: rec.mode,
      status,
      concurrency: rec.concurrency,
      totalCount: items.length,
      completedCount,
      failedCount,
      cancelledCount,
      runningCount,
      items,
      startedAt: rec.startedAt,
      ...(rec.finishedAt ? { finishedAt: rec.finishedAt } : {})
    };
  }
}

function computeFinalBatchStatus(rec: InternalBatchRecord): BatchTaskState['status'] {
  const hasRunningOrPending = rec.items.some(
    (e) => e.item.status === 'running' || e.item.status === 'pending'
  );
  if (hasRunningOrPending) {
    return 'running';
  }
  const anyFailed = rec.items.some((e) => e.item.status === 'failed');
  const anyCancelled = rec.items.some((e) => e.item.status === 'cancelled');

  if (rec.cancelled && anyCancelled) {
    return 'cancelled';
  }
  if (anyFailed) {
    return 'partial_failed';
  }
  if (anyCancelled) {
    return 'cancelled';
  }
  return 'completed';
}

function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) return 2;
  return Math.max(1, Math.min(4, Math.round(value)));
}
