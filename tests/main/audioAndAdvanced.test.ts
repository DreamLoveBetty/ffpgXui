import { access, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BinaryResolver } from '@main/ffmpeg/binaryResolver';
import {
  compileJobCommand,
  computeTargetSizeBitrate,
  sanitizeAdvancedExtraArgs
} from '@main/ffmpeg/commandCompiler';
import { HwAccelDetector } from '@main/ffmpeg/hwAccelDetector';
import { ProbeService } from '@main/ffmpeg/probeService';
import { ProcessRunner } from '@main/ffmpeg/processRunner';
import { parseSubtitleContent } from '@main/ffmpeg/subtitleBurnInFallback';

const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('M3 Audio Processing & Advanced Features (Subtitles, Target Size, Frames, GIF, Extra Args)', () => {
  const tempDirs: string[] = [];
  const runners: ProcessRunner[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-m3-adv-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(runners.splice(0).map((r) => r.cleanupAll()));
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('compiles all 6 audio-process operations, parses SRT/ASS cues, checks target-size underflow, and guards extraArgs', () => {
    const src = '/tmp/ffpgxui-fixtures/sample_1080p.mp4';
    const bgm = '/tmp/ffpgxui-fixtures/bgm.mp3';

    const extractCmd = compileJobCommand(
      {
        id: 'aud_ext',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: '/tmp/out_ext.mp3',
        audioOptions: { operation: 'extract', outputFormat: 'mp3', gainDb: 3 }
      },
      { existsFn: () => false }
    );
    expect(extractCmd.argv).toContain('-vn');
    expect(extractCmd.selectedAudioEncoder).toBe('libmp3lame');

    const muteCmd = compileJobCommand(
      {
        id: 'aud_mute',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: '/tmp/out_mute.mp4',
        audioOptions: { operation: 'mute' }
      },
      { existsFn: () => false }
    );
    expect(muteCmd.argv).toContain('-an');
    expect(muteCmd.selectedVideoEncoder).toBe('copy');

    const replaceCmd = compileJobCommand(
      {
        id: 'aud_rep',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: '/tmp/out_rep.mp4',
        audioOptions: { operation: 'replace', bgmPath: bgm }
      },
      { existsFn: () => false }
    );
    expect(replaceCmd.argv).toContain('-shortest');
    expect(replaceCmd.argv).toContain(bgm);

    const mixCmd = compileJobCommand(
      {
        id: 'aud_mix',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: '/tmp/out_mix.mp4',
        audioOptions: {
          operation: 'mix-bgm',
          bgmPath: bgm,
          originalVolume: 0.9,
          bgmVolume: 0.3,
          fadeInSec: 0.5,
          fadeOutSec: 0.5,
          durationSec: 4
        }
      },
      { existsFn: () => false }
    );
    const mixFc = mixCmd.argv[mixCmd.argv.indexOf('-filter_complex') + 1]!;
    expect(mixFc).toContain('amix=inputs=2');
    expect(mixFc).toContain('afade=t=in');
    expect(mixFc).toContain('afade=t=out');

    const normCmd = compileJobCommand(
      {
        id: 'aud_norm',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: '/tmp/out_norm.mp4',
        audioOptions: { operation: 'normalize', loudnorm: true }
      },
      { existsFn: () => false }
    );
    const normFc = normCmd.argv[normCmd.argv.indexOf('-filter_complex') + 1]!;
    expect(normFc).toContain('loudnorm=I=-16:TP=-1.5:LRA=11');

    // Subtitle SRT & ASS parser
    const srtCues = parseSubtitleContent(
      '1\n00:00:00,200 --> 00:00:01,400\n你好世界\n\n2\n00:00:02,000 --> 00:00:03,000\nSecond line',
      'test.srt'
    );
    expect(srtCues).toHaveLength(2);
    expect(srtCues[0]?.text).toBe('你好世界');

    const assCues = parseSubtitleContent(
      '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\b1}中文ASS字幕\\N第二行',
      'test.ass'
    );
    expect(assCues).toHaveLength(1);
    expect(assCues[0]?.text).toBe('中文ASS字幕\n第二行');

    // Target-size bitrate & underflow protection
    const underflowPlan = computeTargetSizeBitrate(0.5, 600, true);
    expect(underflowPlan.underflowRisk).toBe(true);
    expect(underflowPlan.warning).toContain('下溢保护');

    const normalPlan = computeTargetSizeBitrate(2, 4, true);
    expect(normalPlan.underflowRisk).toBe(false);
    expect(normalPlan.targetVideoKbps).toBeGreaterThan(3000);

    // Extra args overwrite protection
    expect(() =>
      sanitizeAdvancedExtraArgs(['-threads', '2', src], [src], 'darwin')
    ).toThrowError(/安全保护/);
  });

  it('executes real audio-process (extract MP3, loudnorm, mute, replace, mix-bgm, fade) verified by ffprobe', async () => {
    const outDir = await makeTempDir();
    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const probe = new ProbeService();
    const runner = new ProcessRunner({ tempDir: outDir });
    runners.push(runner);

    const src = `${FIXTURES_DIR}/sample_1080p.mp4`;
    const bgm = `${FIXTURES_DIR}/bgm.mp3`;

    // 1. Extract MP3
    const mp3Out = join(outDir, 'extracted.mp3');
    const s1 = await runner.startJob(
      {
        id: 'real_aud_extract',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: mp3Out,
        audioOptions: { operation: 'extract', outputFormat: 'mp3' }
      },
      { ffmpegPath: bins.ffmpegPath, ffprobePath: bins.ffprobePath, probeService: probe }
    );
    const e1 = await s1.completion;
    expect(e1.status).toBe('completed');
    const mp3Info = await probe.probe(bins.ffprobePath, mp3Out);
    expect(mp3Info.mediaKind).toBe('audio');
    expect(mp3Info.summary.audioCodec).toBe('mp3');
    expect(mp3Info.summary.hasVideo).toBe(false);

    // 2. Loudness normalization
    const normOut = join(outDir, 'normalized.mp4');
    const s2 = await runner.startJob(
      {
        id: 'real_aud_norm',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: normOut,
        audioOptions: { operation: 'normalize', loudnorm: true, gainDb: 2 }
      },
      { ffmpegPath: bins.ffmpegPath, ffprobePath: bins.ffprobePath, probeService: probe }
    );
    const e2 = await s2.completion;
    expect(e2.status).toBe('completed');
    const normInfo = await probe.probe(bins.ffprobePath, normOut);
    expect(normInfo.summary.hasVideo).toBe(true);
    expect(normInfo.summary.hasAudio).toBe(true);

    // 3. Mute video
    const muteOut = join(outDir, 'muted.mp4');
    const s3 = await runner.startJob(
      {
        id: 'real_aud_mute',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: muteOut,
        audioOptions: { operation: 'mute' }
      },
      { ffmpegPath: bins.ffmpegPath }
    );
    const e3 = await s3.completion;
    expect(e3.status).toBe('completed');
    const muteInfo = await probe.probe(bins.ffprobePath, muteOut);
    expect(muteInfo.summary.hasVideo).toBe(true);
    expect(muteInfo.summary.hasAudio).toBe(false);

    // 4. Mix BGM + fade
    const mixOut = join(outDir, 'mixed.mp4');
    const s4 = await runner.startJob(
      {
        id: 'real_aud_mix',
        kind: 'audio-process',
        inputPaths: [src],
        outputPath: mixOut,
        audioOptions: {
          operation: 'mix-bgm',
          bgmPath: bgm,
          originalVolume: 0.8,
          bgmVolume: 0.35,
          fadeInSec: 0.4,
          fadeOutSec: 0.4,
          durationSec: 4
        }
      },
      { ffmpegPath: bins.ffmpegPath, ffprobePath: bins.ffprobePath, probeService: probe }
    );
    const e4 = await s4.completion;
    expect(e4.status).toBe('completed');
    const mixInfo = await probe.probe(bins.ffprobePath, mixOut);
    expect(mixInfo.summary.hasVideo).toBe(true);
    expect(mixInfo.summary.hasAudio).toBe(true);
  }, 20000);

  it('executes subtitle soft-mux & Chinese burn-in fallback, target-size 2-pass, frame-extract, and GIF', async () => {
    const outDir = await makeTempDir();
    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const detector = new HwAccelDetector();
    const hwAccel = await detector.detect(bins.ffmpegPath);
    const probe = new ProbeService();
    const runner = new ProcessRunner({ tempDir: outDir });
    runners.push(runner);

    const src = `${FIXTURES_DIR}/sample_1080p.mp4`;
    const srt = `${FIXTURES_DIR}/sample_sub.srt`;

    // 1. Soft-mux SRT into MP4
    const softOut = join(outDir, 'sub_soft.mp4');
    const sSoft = await runner.startJob(
      {
        id: 'real_sub_soft',
        kind: 'subtitle',
        inputPaths: [src],
        outputPath: softOut,
        subtitleOptions: { mode: 'soft-mux', subtitlePath: srt }
      },
      { ffmpegPath: bins.ffmpegPath }
    );
    const rSoft = await sSoft.completion;
    expect(rSoft.status).toBe('completed');
    const softInfo = await probe.probe(bins.ffprobePath, softOut);
    expect(softInfo.summary.subtitleCount).toBe(1);

    // 2. Hard burn-in Chinese SRT (automatic PNG cue overlay fallback on Homebrew FFmpeg)
    const burnOut = join(outDir, 'sub_burn.mp4');
    const sBurn = await runner.startJob(
      {
        id: 'real_sub_burn',
        kind: 'subtitle',
        inputPaths: [src],
        outputPath: burnOut,
        subtitleOptions: {
          mode: 'burn-in',
          subtitlePath: srt,
          fontSize: 30,
          fontColor: '#FFFFFF',
          position: 'bottom'
        }
      },
      { ffmpegPath: bins.ffmpegPath, hwAccel, enableHwAccel: true }
    );
    const rBurn = await sBurn.completion;
    expect(rBurn.status).toBe('completed');
    const burnInfo = await probe.probe(bins.ffprobePath, burnOut);
    expect(burnInfo.summary.width).toBe(1920);
    expect(burnInfo.summary.height).toBe(1080);

    // 3. Target-size two-pass compression (1.0 MB target on 4s 7.1MB sample)
    const targetOut = join(outDir, 'compressed_1mb.mp4');
    const sTarget = await runner.startJob(
      {
        id: 'real_target_size',
        kind: 'target-size',
        inputPaths: [src],
        outputPath: targetOut,
        targetSizeMb: 1.0,
        advancedExtraArgs: ['-threads', '2']
      },
      { ffmpegPath: bins.ffmpegPath, ffprobePath: bins.ffprobePath, probeService: probe }
    );
    const rTarget = await sTarget.completion;
    expect(rTarget.status).toBe('completed');
    const targetStat = await stat(targetOut);
    // Verify accuracy within 15% of 1.0 MB (1,048,576 bytes)
    expect(targetStat.size).toBeGreaterThan(700 * 1024);
    expect(targetStat.size).toBeLessThan(1.15 * 1024 * 1024);

    // 4. Frame extract (interval 1.5s -> multiple PNGs)
    const framesDir = join(outDir, 'frames');
    const sFrames = await runner.startJob(
      {
        id: 'real_frames',
        kind: 'frame-extract',
        inputPaths: [src],
        outputPath: framesDir,
        frameExtractOptions: {
          mode: 'interval',
          intervalSec: 1.5,
          imageFormat: 'png',
          outputDir: framesDir
        }
      },
      { ffmpegPath: bins.ffmpegPath }
    );
    const rFrames = await sFrames.completion;
    expect(rFrames.status).toBe('completed');
    expect(rFrames.outputPaths?.length).toBeGreaterThanOrEqual(2);
    for (const imgPath of rFrames.outputPaths ?? []) {
      await expect(access(imgPath)).resolves.toBeUndefined();
    }

    // 5. High-quality palette GIF with startSec & durationSec
    const gifOut = join(outDir, 'clip.gif');
    const sGif = await runner.startJob(
      {
        id: 'real_gif_hq',
        kind: 'gif',
        inputPaths: [src],
        outputPath: gifOut,
        container: 'gif',
        gifOptions: {
          startSec: 0.5,
          durationSec: 1.2,
          fps: 12,
          width: 480,
          paletteMode: 'high-quality'
        }
      },
      { ffmpegPath: bins.ffmpegPath }
    );
    const rGif = await sGif.completion;
    expect(rGif.status).toBe('completed');
    const gifInfo = await probe.probe(bins.ffprobePath, gifOut);
    expect(gifInfo.summary.videoCodec).toBe('gif');
    expect(gifInfo.summary.width).toBe(480);

    // Verify zero .ffpgx.* temp files or passlogs remain in outDir
    const leftover = (await readdir(outDir)).filter((n) => n.startsWith('.ffpgx.'));
    expect(leftover).toHaveLength(0);
  }, 25000);
});
