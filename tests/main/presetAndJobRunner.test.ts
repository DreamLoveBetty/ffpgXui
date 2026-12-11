import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BinaryResolver } from '@main/ffmpeg/binaryResolver';
import { HwAccelDetector } from '@main/ffmpeg/hwAccelDetector';
import { ProbeService } from '@main/ffmpeg/probeService';
import { ProcessRunner } from '@main/ffmpeg/processRunner';
import type { IpcContext, IpcRouter } from '@main/ipc';
import { createJobIpcRegistrar } from '@main/ipc/jobIpc';
import { createPresetIpcRegistrar } from '@main/ipc/presetIpc';
import { MediaRuntime } from '@main/media/mediaRuntime';
import { PresetStore } from '@main/storage/presetStore';
import { IpcChannels, type IpcChannelName, type JobPreviewResponse } from '@shared/ipc';
import type { JobProgressEvent, JobSpec, Preset } from '@shared/types';

const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('PresetStore, ProcessRunner & E-002 Integration', () => {
  const tempDirs: string[] = [];
  const runners: ProcessRunner[] = [];
  const runtimes: MediaRuntime[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-m2-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(runners.splice(0).map((r) => r.cleanupAll()));
    await Promise.all(runtimes.splice(0).map((rt) => rt.shutdown()));
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('exposes all 7 built-in consumer presets and persists custom presets', async () => {
    const dir = await makeTempDir();
    const store = new PresetStore({ configDir: dir });

    const builtins = await store.listPresets();
    expect(builtins.length).toBe(7);
    const ids = builtins.map((p) => p.id);
    expect(ids).toContain('preset-douyin-vertical');
    expect(ids).toContain('preset-bilibili-hq');
    expect(ids).toContain('preset-wechat-compact');
    expect(ids).toContain('preset-universal-mp4');
    expect(ids).toContain('preset-hevc-compact');
    expect(ids).toContain('preset-webm-vp9');
    expect(ids).toContain('preset-animated-gif');

    const withCustom = await store.saveCustomPreset({
      id: 'custom-1',
      name: '我的自定义预设',
      description: '测试自定义',
      category: 'custom',
      module: 'format-convert',
      isBuiltIn: false,
      jobTemplate: { container: 'mp4', crf: 19 }
    });
    expect(withCustom).toHaveLength(8);

    await expect(store.deleteCustomPreset('preset-douyin-vertical')).rejects.toMatchObject({
      code: 'BUILTIN_PRESET_READONLY'
    });

    const afterDel = await store.deleteCustomPreset('custom-1');
    expect(afterDel).toHaveLength(7);
  });

  it('E-002: detects hardware encoder <500ms and silently falls back to libx264 when injected hardware encoder fails', async () => {
    const outDir = await makeTempDir();
    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const detector = new HwAccelDetector();
    const hwAccel = await detector.detect(bins.ffmpegPath, true);
    expect(hwAccel.probeDurationMs).toBeLessThan(500);

    const events: JobProgressEvent[] = [];
    const runner = new ProcessRunner({
      tempDir: outDir,
      onProgress: (ev) => events.push(ev)
    });
    runners.push(runner);

    const desiredOut = join(outDir, 'e002_fallback.mp4');
    const started = await runner.startJob(
      {
        id: 'e002_fault_injection',
        kind: 'format-convert',
        inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
        outputPath: desiredOut,
        container: 'mp4',
        forcedVideoEncoder: 'nonexistent_hw_videotoolbox_nvenc',
        trimStartSec: 0,
        trimEndSec: 1.5,
        audioCodec: 'aac'
      },
      { ffmpegPath: bins.ffmpegPath, hwAccel, enableHwAccel: true }
    );

    const finalEvent = await started.completion;
    expect(finalEvent.status).toBe('completed');
    expect(finalEvent.progress).toBe(100);
    expect(finalEvent.usedFallbackSoftware).toBe(true);
    expect(finalEvent.notice).toContain('兼容模式');
    expect(finalEvent.outputPath).toBe(desiredOut);

    const probe = new ProbeService();
    const info = await probe.probe(bins.ffprobePath, desiredOut);
    expect(info.summary.videoCodec).toBe('h264');
    expect(info.summary.audioCodec).toBe('aac');
    expect(info.summary.width).toBe(1920);
    expect(info.summary.height).toBe(1080);

    // Ensure zero leftover .ffpgx.tmp.* files
    const files = await readdir(outDir);
    expect(files.filter((f) => f.startsWith('.ffpgx.tmp.'))).toHaveLength(0);
  });

  it('exports real multi-clip video edit (split + speed + scale + color + text watermark + A2 BGM) verified by ffprobe', async () => {
    const outDir = await makeTempDir();
    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const detector = new HwAccelDetector();
    const hwAccel = await detector.detect(bins.ffmpegPath);
    const runner = new ProcessRunner({ tempDir: outDir });
    runners.push(runner);

    const srcVideo = `${FIXTURES_DIR}/sample_1080p.mp4`;
    const srcBgm = `${FIXTURES_DIR}/bgm.mp3`;
    const desiredOut = join(outDir, 'edited_timeline.mp4');

    const started = await runner.startJob(
      {
        id: 'm2_timeline_edit',
        kind: 'video-edit',
        inputPaths: [srcVideo, srcBgm],
        outputPath: desiredOut,
        container: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        preferHardwareAccel: true,
        mediaSources: {
          vid1: {
            filePath: srcVideo,
            durationSec: 4,
            width: 1920,
            height: 1080,
            hasAudio: true,
            hasVideo: true
          },
          bgm1: {
            filePath: srcBgm,
            durationSec: 5,
            hasAudio: true,
            hasVideo: false
          }
        },
        timeline: {
          projectName: 'M2验收工程',
          durationSec: 2.5,
          playheadSec: 0,
          zoomLevel: 1,
          selectedClipId: 'vc1',
          tracks: [
            {
              id: 'v1',
              type: 'video',
              name: 'V1 视频轨',
              muted: false,
              locked: false,
              clips: [
                {
                  id: 'vc1',
                  mediaId: 'vid1',
                  trackId: 'v1',
                  trackType: 'video',
                  label: '段落1',
                  sourceInSec: 0,
                  sourceOutSec: 1.5,
                  timelineStartSec: 0,
                  speed: 1,
                  volume: 0.7,
                  muted: false,
                  fadeInSec: 0.2,
                  fadeOutSec: 0,
                  transform: {
                    scale: 0.8,
                    uniformScale: true,
                    scaleX: 0.8,
                    scaleY: 0.8,
                    rotationDeg: 0,
                    flipH: false,
                    flipV: false
                  },
                  color: { brightness: 0.05, contrast: 1.15, saturation: 1.2 },
                  watermark: {
                    enabled: true,
                    type: 'text',
                    text: 'ffpgXui 演示水印',
                    fontSize: 28,
                    fontColor: '#FFFFFF',
                    position: 'bottom-right',
                    opacity: 0.9,
                    marginPx: 20
                  }
                },
                {
                  id: 'vc2',
                  mediaId: 'vid1',
                  trackId: 'v1',
                  trackType: 'video',
                  label: '段落2',
                  sourceInSec: 2.0,
                  sourceOutSec: 3.5,
                  timelineStartSec: 1.5,
                  speed: 1.5,
                  volume: 0.7,
                  muted: false,
                  fadeInSec: 0,
                  fadeOutSec: 0.2
                }
              ]
            },
            {
              id: 'a1',
              type: 'audio',
              name: 'A1 原声轨',
              muted: false,
              locked: false,
              clips: [
                {
                  id: 'ac1_mirror',
                  mediaId: 'vid1',
                  trackId: 'a1',
                  trackType: 'audio',
                  label: '原声',
                  sourceInSec: 0,
                  sourceOutSec: 4,
                  timelineStartSec: 0,
                  speed: 1,
                  volume: 1,
                  muted: false,
                  fadeInSec: 0,
                  fadeOutSec: 0
                }
              ]
            },
            {
              id: 'a2',
              type: 'audio',
              name: 'A2 配乐轨',
              muted: false,
              locked: false,
              clips: [
                {
                  id: 'ac2_bgm',
                  mediaId: 'bgm1',
                  trackId: 'a2',
                  trackType: 'audio',
                  label: 'bgm.mp3',
                  sourceInSec: 0,
                  sourceOutSec: 2.2,
                  timelineStartSec: 0.2,
                  speed: 1,
                  volume: 0.45,
                  muted: false,
                  fadeInSec: 0.3,
                  fadeOutSec: 0.3
                }
              ]
            }
          ]
        }
      },
      { ffmpegPath: bins.ffmpegPath, hwAccel, enableHwAccel: true }
    );

    const finalEvent = await started.completion;
    expect(finalEvent.status).toBe('completed');
    expect(finalEvent.outputPath).toBe(desiredOut);

    const probe = new ProbeService();
    const outInfo = await probe.probe(bins.ffprobePath, desiredOut);
    expect(outInfo.summary.videoCodec).toBe('h264');
    expect(outInfo.summary.audioCodec).toBe('aac');
    expect(outInfo.summary.width).toBe(1536); // 1920 * 0.8 = 1536
    expect(outInfo.summary.height).toBe(864); // 1080 * 0.8 = 864
    // 1.5s / 1.0 + 1.5s / 1.5 = 2.5s
    expect(outInfo.summary.durationSec).toBeGreaterThan(2.2);
    expect(outInfo.summary.durationSec).toBeLessThan(2.9);

    // Ensure no temp watermark or output temp files remain
    const remaining = await readdir(outDir);
    expect(remaining.filter((f) => f.startsWith('.ffpgx.'))).toHaveLength(0);
  });

  it('executes Douyin vertical & WeChat compact preset conversions and verifies jobIpc + presetIpc', async () => {
    const userDataDir = await makeTempDir();
    const outDir = await makeTempDir();
    const emitted: Array<{ channel: IpcChannelName; payload: unknown }> = [];

    const runtime = new MediaRuntime({
      userDataDir,
      isPackaged: false,
      resourcesPath: process.cwd(),
      appRootPath: process.cwd(),
      onJobProgress: (ev) => emitted.push({ channel: IpcChannels.JOB_PROGRESS, payload: ev })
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

    await createPresetIpcRegistrar({ getRuntime: async () => runtime })(router, ctx);
    await createJobIpcRegistrar({ getRuntime: async () => runtime })(router, ctx);

    const invoke = async <T>(ch: IpcChannelName, ...args: unknown[]): Promise<T> => {
      return (await handlers.get(ch)!({}, ...args)) as T;
    };

    const presetsRes = await invoke<{ ok: true; data: Preset[] }>(IpcChannels.PRESET_LIST);
    expect(presetsRes.ok).toBe(true);
    const douyinPreset = presetsRes.data.find((p) => p.id === 'preset-douyin-vertical')!;
    const wechatPreset = presetsRes.data.find((p) => p.id === 'preset-wechat-compact')!;
    expect(douyinPreset).toBeDefined();
    expect(wechatPreset).toBeDefined();

    const douyinSpec: JobSpec = {
      id: 'job_douyin',
      kind: 'format-convert',
      inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
      outputPath: join(outDir, 'douyin_out.mp4'),
      trimStartSec: 0,
      trimEndSec: 1.5,
      ...douyinPreset.jobTemplate
    };

    const previewRes = await invoke<{ ok: true; data: JobPreviewResponse }>(
      IpcChannels.JOB_PREVIEW_COMMAND,
      douyinSpec
    );
    expect(previewRes.ok).toBe(true);
    expect(previewRes.data.commandLine).toContain('ffmpeg');
    expect(previewRes.data.safeOutputPath).toBe(join(outDir, 'douyin_out.mp4'));

    const startRes = await invoke<{
      ok: true;
      data: { jobId: string; safeOutputPath: string };
    }>(IpcChannels.JOB_START, douyinSpec);
    expect(startRes.ok).toBe(true);

    // Wait for completion event via emitted JOB_PROGRESS
    const waitForJob = async (jobId: string): Promise<JobProgressEvent> => {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const done = emitted
          .map((e) => e.payload as JobProgressEvent)
          .find(
            (ev) =>
              ev.jobId === jobId &&
              (ev.status === 'completed' || ev.status === 'failed' || ev.status === 'cancelled')
          );
        if (done) return done;
        await new Promise((r) => setTimeout(r, 40));
      }
      throw new Error(`Timed out waiting for job ${jobId}`);
    };

    const douyinDone = await waitForJob('job_douyin');
    expect(douyinDone.status).toBe('completed');

    const bins = await runtime.resolveBinaries();
    const douyinProbe = await runtime.probeService.probe(
      bins.ffprobePath,
      douyinDone.outputPath!
    );
    expect(douyinProbe.summary.width).toBe(1080);
    expect(douyinProbe.summary.height).toBe(1920);
    expect(douyinProbe.summary.fps).toBe(60);
    expect(douyinProbe.summary.videoCodec).toBe('h264');
    expect(douyinProbe.summary.audioCodec).toBe('aac');

    // Also run WeChat compact preset
    const wechatSpec: JobSpec = {
      id: 'job_wechat',
      kind: 'format-convert',
      inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
      outputPath: join(outDir, 'wechat_out.mp4'),
      trimStartSec: 0,
      trimEndSec: 1.5,
      ...wechatPreset.jobTemplate
    };
    await invoke(IpcChannels.JOB_START, wechatSpec);
    const wechatDone = await waitForJob('job_wechat');
    expect(wechatDone.status).toBe('completed');

    const wechatProbe = await runtime.probeService.probe(
      bins.ffprobePath,
      wechatDone.outputPath!
    );
    expect(wechatProbe.summary.width).toBe(1280);
    expect(wechatProbe.summary.height).toBe(720);
    expect(wechatProbe.summary.videoCodec).toBe('h264');

    // Also run HEVC compact and GIF presets
    const hevcPreset = presetsRes.data.find((p) => p.id === 'preset-hevc-compact')!;
    const gifPreset = presetsRes.data.find((p) => p.id === 'preset-animated-gif')!;
    await invoke(IpcChannels.JOB_START, {
      id: 'job_hevc',
      kind: 'format-convert',
      inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
      outputPath: join(outDir, 'hevc_out.mp4'),
      trimStartSec: 0,
      trimEndSec: 1.0,
      ...hevcPreset.jobTemplate
    });
    const hevcDone = await waitForJob('job_hevc');
    expect(hevcDone.status).toBe('completed');
    const hevcProbe = await runtime.probeService.probe(
      bins.ffprobePath,
      hevcDone.outputPath!
    );
    expect(hevcProbe.summary.videoCodec).toBe('hevc');

    await invoke(IpcChannels.JOB_START, {
      id: 'job_gif',
      kind: 'format-convert',
      inputPaths: [`${FIXTURES_DIR}/sample_1080p.mp4`],
      outputPath: join(outDir, 'anim_out.gif'),
      trimStartSec: 0,
      trimEndSec: 1.0,
      ...gifPreset.jobTemplate
    });
    const gifDone = await waitForJob('job_gif');
    expect(gifDone.status).toBe('completed');
    const gifProbe = await runtime.probeService.probe(
      bins.ffprobePath,
      gifDone.outputPath!
    );
    expect(gifProbe.summary.videoCodec).toBe('gif');
    expect(gifProbe.summary.width).toBe(640);
  }, 20000);

  it('cancels an active export job cleanly with zero leftover temp files', async () => {
    const outDir = await makeTempDir();
    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const runner = new ProcessRunner({ tempDir: outDir });
    runners.push(runner);

    const outPath = join(outDir, 'cancelled_export.mp4');
    const started = await runner.startJob(
      {
        id: 'job_to_cancel',
        kind: 'format-convert',
        inputPaths: [`${FIXTURES_DIR}/sample_4k.mp4`],
        outputPath: outPath,
        container: 'mp4',
        videoCodec: 'h265',
        preferHardwareAccel: false
      },
      { ffmpegPath: bins.ffmpegPath, enableHwAccel: false }
    );

    await runner.cancelJob('job_to_cancel');
    const result = await started.completion;
    expect(['cancelled', 'completed']).toContain(result.status);

    const files = await readdir(outDir);
    expect(files.filter((f) => f.startsWith('.ffpgx.'))).toHaveLength(0);
  });
});
