import { execFile } from 'node:child_process';
import { access, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { BinaryResolver } from '@main/ffmpeg/binaryResolver';
import { HwAccelDetector } from '@main/ffmpeg/hwAccelDetector';
import { ProbeService } from '@main/ffmpeg/probeService';
import { ProcessRunner } from '@main/ffmpeg/processRunner';
import type { IpcContext, IpcRouter } from '@main/ipc';
import { createBatchIpcRegistrar } from '@main/ipc/batchIpc';
import { MediaRuntime } from '@main/media/mediaRuntime';
import { BatchScheduler } from '@main/queue/batchScheduler';
import { IpcChannels, type IpcChannelName } from '@shared/ipc';
import type { BatchTaskState, JobSpec } from '@shared/types';

const execFileAsync = promisify(execFile);
const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('BatchScheduler, batchIpc & E-003 Validation', () => {
  const tempDirs: string[] = [];
  const schedulers: BatchScheduler[] = [];
  const runtimes: MediaRuntime[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-e003-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(schedulers.splice(0).map((s) => s.cleanupAll()));
    await Promise.all(runtimes.splice(0).map((r) => r.shutdown()));
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('E-003: handles 5-item concurrent queue with 1 corrupt input and 1 live cancellation without temp residue or zombie ffmpeg', async () => {
    const outDir = await makeTempDir();
    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const probe = new ProbeService();
    const detector = new HwAccelDetector();
    const hwAccel = await detector.detect(bins.ffmpegPath);
    const runner = new ProcessRunner({ tempDir: outDir });

    const progressHistory: BatchTaskState[] = [];
    const scheduler = new BatchScheduler({
      processRunner: runner,
      probeService: probe,
      getFfmpegPath: async () => bins.ffmpegPath,
      getFfprobePath: async () => bins.ffprobePath,
      getHwAccel: async () => hwAccel,
      getEnableHwAccel: async () => true,
      onProgress: (state) => progressHistory.push(state)
    });
    schedulers.push(scheduler);

    const specs: JobSpec[] = [
      {
        id: 'b_item_1_ok',
        kind: 'format-convert',
        inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
        outputPath: join(outDir, 'out_1.mp4'),
        container: 'mp4',
        videoCodec: 'h264',
        width: 1280,
        height: 720,
        trimStartSec: 0,
        trimEndSec: 1.5,
        advancedExtraArgs: ['-threads', '2']
      },
      {
        id: 'b_item_2_corrupt',
        kind: 'format-convert',
        inputPaths: [`${FIXTURES_DIR}/sample_corrupt.mp4`],
        outputPath: join(outDir, 'out_2_corrupt.mp4'),
        container: 'mp4',
        videoCodec: 'h264'
      },
      {
        id: 'b_item_3_cancel_me',
        kind: 'format-convert',
        inputPaths: [`${FIXTURES_DIR}/sample_4k.mp4`],
        outputPath: join(outDir, 'out_3_cancelled.mp4'),
        container: 'mp4',
        videoCodec: 'h265',
        trimStartSec: 0,
        trimEndSec: 1.5,
        preferHardwareAccel: false, // slower software x265 so cancellation catches it mid-flight
        advancedExtraArgs: ['-threads', '2']
      },
      {
        id: 'b_item_4_ok',
        kind: 'format-convert',
        inputPaths: [`${FIXTURES_DIR}/sample_hevc.mkv`],
        outputPath: join(outDir, 'out_4.mp4'),
        container: 'mp4',
        videoCodec: 'h264',
        trimStartSec: 0,
        trimEndSec: 1.5,
        advancedExtraArgs: ['-threads', '2']
      },
      {
        id: 'b_item_5_ok',
        kind: 'format-convert',
        inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
        outputPath: join(outDir, 'out_5.mp4'),
        container: 'mp4',
        videoCodec: 'h264',
        width: 854,
        height: 480,
        trimStartSec: 0,
        trimEndSec: 1.2,
        advancedExtraArgs: ['-threads', '2']
      }
    ];

    const initialState = await scheduler.startBatch({
      mode: 'batch-convert',
      specs,
      concurrency: 3
    });
    expect(initialState.totalCount).toBe(5);
    expect(initialState.concurrency).toBe(3);

    // Wait briefly until item 3 starts running (or settle), then cancel item 3 cleanly
    const waitStart = Date.now();
    while (Date.now() - waitStart < 3000) {
      const current = scheduler.getState(initialState.batchId);
      const item3 = current?.items.find((i) => i.id === 'b_item_3_cancel_me');
      if (item3?.status === 'running') {
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    await scheduler.cancelItem(initialState.batchId, 'b_item_3_cancel_me');

    const finalState = await scheduler.waitForBatch(initialState.batchId);
    expect(finalState.status).toBe('partial_failed');
    expect(finalState.completedCount).toBe(3);
    expect(finalState.failedCount).toBe(1);
    expect(finalState.cancelledCount).toBe(1);

    // Corrupt item isolated with Chinese error message
    const corruptItem = finalState.items.find((i) => i.id === 'b_item_2_corrupt')!;
    expect(corruptItem.status).toBe('failed');
    expect(corruptItem.error?.message).toBeTruthy();
    expect(/[\u4e00-\u9fa5]/.test(corruptItem.error!.message)).toBe(true);

    // Cancelled item clean
    const cancelledItem = finalState.items.find((i) => i.id === 'b_item_3_cancel_me')!;
    expect(cancelledItem.status).toBe('cancelled');
    await expect(access(join(outDir, 'out_3_cancelled.mp4'))).rejects.toThrow();

    // All 3 valid outputs exist and pass ffprobe
    for (const okId of ['b_item_1_ok', 'b_item_4_ok', 'b_item_5_ok']) {
      const item = finalState.items.find((i) => i.id === okId)!;
      expect(item.status).toBe('completed');
      const info = await probe.probe(bins.ffprobePath, item.outputPath);
      expect(info.summary.videoCodec).toBe('h264');
      expect(info.summary.hasVideo).toBe(true);
    }

    // Zero leftover .ffpgx.* temp files or passlog dirs
    const leftover = (await readdir(outDir)).filter((f) => f.startsWith('.ffpgx.'));
    expect(leftover).toHaveLength(0);

    // Verify no orphan ffmpeg process writing into outDir remains
    if (process.platform !== 'win32') {
      const { stdout } = await execFileAsync('ps', ['-axo', 'pid,command']);
      const lingering = stdout
        .split('\n')
        .filter((line) => line.includes(outDir) && line.includes('ffmpeg'));
      expect(lingering).toHaveLength(0);
    }

    // Test retryFailed: retries failed/cancelled items while keeping completed items intact
    const retriedStart = await scheduler.retryFailed(initialState.batchId);
    expect(retriedStart.completedCount).toBe(3);
    const afterRetry = await scheduler.waitForBatch(initialState.batchId);
    // item 3 (cancelled before) should now succeed on retry; item 2 (corrupt) stays failed
    expect(afterRetry.completedCount).toBe(4);
    expect(afterRetry.failedCount).toBe(1);
    await expect(access(join(outDir, 'out_3_cancelled.mp4'))).resolves.toBeUndefined();
  }, 120000);

  it('prevents output path collisions within the same batch and runs batchIpc roundtrip', async () => {
    const userDataDir = await makeTempDir();
    const outDir = await makeTempDir();
    const emitted: Array<{ channel: IpcChannelName; payload: unknown }> = [];

    const runtime = new MediaRuntime({
      userDataDir,
      isPackaged: false,
      resourcesPath: process.cwd(),
      appRootPath: process.cwd(),
      onBatchProgress: (state) =>
        emitted.push({ channel: IpcChannels.BATCH_PROGRESS, payload: state })
    });
    runtimes.push(runtime);

    const handlers = new Map<IpcChannelName, (event: unknown, ...args: unknown[]) => unknown>();
    const router: IpcRouter = {
      handle(ch, handler) {
        handlers.set(ch, handler as (event: unknown, ...args: unknown[]) => unknown);
      }
    };
    const ctx: IpcContext = {
      getMainWindow: () => null,
      registerCleanup: () => () => undefined,
      emitToRenderer: (ch, payload) => emitted.push({ channel: ch, payload })
    };

    await createBatchIpcRegistrar({ getRuntime: async () => runtime })(router, ctx);

    const invoke = async <T>(ch: IpcChannelName, ...args: unknown[]): Promise<T> => {
      return (await handlers.get(ch)!({}, ...args)) as T;
    };

    const desiredSamePath = join(outDir, 'same_name.mp4');
    const startRes = await invoke<{ ok: true; data: BatchTaskState }>(IpcChannels.BATCH_START, {
      mode: 'batch-edit',
      concurrency: 2,
      specs: [
        {
          id: 'be_1',
          kind: 'video-edit',
          inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
          outputPath: desiredSamePath,
          trimStartSec: 0,
          trimEndSec: 1.0,
          color: { brightness: 0.05, contrast: 1.1, saturation: 1.1 }
        },
        {
          id: 'be_2',
          kind: 'video-edit',
          inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
          outputPath: desiredSamePath, // collides with item 1!
          trimStartSec: 1.0,
          trimEndSec: 2.0
        }
      ]
    });

    expect(startRes.ok).toBe(true);
    expect(startRes.data.items[0]?.outputPath).toBe(desiredSamePath);
    expect(startRes.data.items[1]?.outputPath).toBe(join(outDir, 'same_name_已处理.mp4'));

    const finalBatch = await runtime.batchScheduler.waitForBatch(startRes.data.batchId);
    expect(finalBatch.status).toBe('completed');
    expect(finalBatch.completedCount).toBe(2);
    expect(emitted.some((e) => e.channel === IpcChannels.BATCH_PROGRESS)).toBe(true);
  }, 30000);
});
