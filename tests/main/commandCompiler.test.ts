import { describe, expect, it } from 'vitest';
import { compileJobCommand } from '@main/ffmpeg/commandCompiler';
import {
  buildAtempoChain,
  buildFilterGraph,
  escapeDrawtextText
} from '@main/ffmpeg/filterGraphBuilder';
import type { HwAccelCapabilities, JobSpec } from '@shared/types';

const MOCK_HW_DARWIN: HwAccelCapabilities = {
  checkedAt: '2026-12-09T00:00:00Z',
  probeDurationMs: 180,
  platform: 'darwin',
  arch: 'arm64',
  availableEncoders: ['h264_videotoolbox', 'hevc_videotoolbox', 'libx264', 'libx265'],
  preferredH264Encoder: 'h264_videotoolbox',
  preferredHevcEncoder: 'hevc_videotoolbox',
  hardwareAvailable: true,
  activeBackend: 'videotoolbox',
  summaryLabel: 'VideoToolbox 硬件加速'
};

describe('FilterGraphBuilder & CommandCompiler', () => {
  it('chains atempo cleanly across 0.25x to 8x speed range', () => {
    expect(buildAtempoChain(1)).toEqual([]);
    expect(buildAtempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5000']);
    expect(buildAtempoChain(4)).toEqual(['atempo=2.0', 'atempo=2.0000']);
    expect(buildAtempoChain(1.5)).toEqual(['atempo=1.5000']);
  });

  it('escapes drawtext characters safely without shell interpolation', () => {
    expect(escapeDrawtextText("ffpgXui: 100% '测试' [v1]")).toBe(
      "ffpgXui\\: 100\\% \\'测试\\' \\[v1\\]"
    );
  });

  it('compiles multi-clip video-edit timeline with transform, color, watermark, A1 dedup, and A2 BGM', () => {
    const spec: JobSpec = {
      id: 'job_complex_1',
      kind: 'video-edit',
      inputPaths: ['/tmp/main.mp4', '/tmp/bgm.mp3'],
      outputPath: '/tmp/main.mp4', // intentionally collides with input!
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      preferHardwareAccel: true,
      mediaSources: {
        m_main: {
          filePath: '/tmp/main.mp4',
          durationSec: 10,
          width: 1920,
          height: 1080,
          hasAudio: true,
          hasVideo: true
        },
        m_bgm: {
          filePath: '/tmp/bgm.mp3',
          durationSec: 30,
          hasAudio: true,
          hasVideo: false
        }
      },
      timeline: {
        projectName: 'Test Edit',
        durationSec: 4,
        playheadSec: 0,
        zoomLevel: 1,
        selectedClipId: 'v1_c1',
        tracks: [
          {
            id: 'v1',
            type: 'video',
            name: 'V1',
            muted: false,
            locked: false,
            clips: [
              {
                id: 'v1_c1',
                mediaId: 'm_main',
                trackId: 'v1',
                trackType: 'video',
                label: 'Clip 1',
                sourceInSec: 0,
                sourceOutSec: 2,
                timelineStartSec: 0,
                speed: 1,
                volume: 0.8,
                muted: false,
                fadeInSec: 0.2,
                fadeOutSec: 0,
                transform: {
                  scale: 1,
                  uniformScale: true,
                  scaleX: 1,
                  scaleY: 1,
                  rotationDeg: 90,
                  flipH: true,
                  flipV: false,
                  crop: { x: 10, y: 10, width: 1000, height: 1000 }
                },
                color: { brightness: 0.1, contrast: 1.2, saturation: 1.1 },
                watermark: {
                  enabled: true,
                  type: 'text',
                  text: '我的水印',
                  fontSize: 28,
                  fontColor: '#FFFFFF',
                  position: 'bottom-right',
                  opacity: 0.85,
                  marginPx: 24
                }
              },
              {
                id: 'v1_c2',
                mediaId: 'm_main',
                trackId: 'v1',
                trackType: 'video',
                label: 'Clip 2',
                sourceInSec: 4,
                sourceOutSec: 6,
                timelineStartSec: 2,
                speed: 2,
                volume: 1,
                muted: false,
                fadeInSec: 0,
                fadeOutSec: 0.2
              }
            ]
          },
          {
            id: 'a1',
            type: 'audio',
            name: 'A1',
            muted: false,
            locked: false,
            clips: [
              {
                id: 'a1_mirror',
                mediaId: 'm_main',
                trackId: 'a1',
                trackType: 'audio',
                label: 'Main Audio',
                sourceInSec: 0,
                sourceOutSec: 10,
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
            name: 'A2',
            muted: false,
            locked: false,
            clips: [
              {
                id: 'a2_bgm',
                mediaId: 'm_bgm',
                trackId: 'a2',
                trackType: 'audio',
                label: 'BGM',
                sourceInSec: 1,
                sourceOutSec: 4,
                timelineStartSec: 0.5,
                speed: 1,
                volume: 0.4,
                muted: false,
                fadeInSec: 0.5,
                fadeOutSec: 0.5
              }
            ]
          }
        ]
      }
    };

    const compiled = compileJobCommand(spec, {
      hwAccel: MOCK_HW_DARWIN,
      enableHwAccel: true,
      supportsDrawtext: true,
      existsFn: () => false
    });

    // Anti-overwrite protection automatically adjusted output path
    expect(compiled.safeOutputPath).toBe('/tmp/main_已处理.mp4');
    expect(compiled.warnings.some((w) => w.includes('已处理'))).toBe(true);
    expect(compiled.selectedVideoEncoder).toBe('h264_videotoolbox');
    expect(compiled.isHardwareEncoder).toBe(true);
    expect(compiled.softwareFallbackEncoder).toBe('libx264');

    // Argv includes VideoToolbox -q:v, -movflags +faststart, and filter_complex
    expect(compiled.argv).toContain('-q:v');
    expect(compiled.argv).not.toContain('-crf');
    expect(compiled.argv).toContain('-movflags');
    expect(compiled.argv).toContain('+faststart');

    const fcIndex = compiled.argv.indexOf('-filter_complex');
    const fc = compiled.argv[fcIndex + 1]!;
    expect(fc).toContain('concat=n=2:v=1:a=1');
    expect(fc).toContain('transpose=1');
    expect(fc).toContain('hflip');
    expect(fc).toContain('eq=brightness=0.100:contrast=1.200:saturation=1.100');
    expect(fc).toContain('drawtext=');
    expect(fc).toContain('atempo=2.0000');
    expect(fc).toContain('adelay=500:all=1');
    expect(fc).toContain('amix=inputs=2:duration=first:dropout_transition=0:normalize=0');
    // Mirror A1 was deduplicated into V1 audio, so only 2 inputs exist in amix (not 3!)
    expect(fc).not.toContain('inputs=3');
  });

  it('compiles format-convert variants: WebM VP9, GIF palettegen, and stream-copy safety downgrade', () => {
    const webmCompiled = compileJobCommand(
      {
        id: 'job_webm',
        kind: 'format-convert',
        inputPaths: ['/tmp/in.mp4'],
        outputPath: '/tmp/out.webm',
        container: 'webm',
        videoCodec: 'vp9',
        audioCodec: 'aac', // should auto-switch to opus for WebM
        crf: 30
      },
      { existsFn: () => false }
    );
    expect(webmCompiled.selectedVideoEncoder).toBe('libvpx-vp9');
    expect(webmCompiled.selectedAudioEncoder).toBe('libopus');
    expect(webmCompiled.argv).toContain('-b:v');
    expect(webmCompiled.argv).toContain('0');

    const gifGraph = buildFilterGraph({
      id: 'job_gif',
      kind: 'format-convert',
      inputPaths: ['/tmp/in.mp4'],
      outputPath: '/tmp/out.gif',
      container: 'gif',
      gifOptions: { fps: 15, width: 480, paletteMode: 'high-quality' }
    });
    expect(gifGraph.hasAudioOutput).toBe(false);
    expect(gifGraph.filterComplex).toContain('palettegen');
    expect(gifGraph.filterComplex).toContain('paletteuse');

    const copyWithResize = compileJobCommand(
      {
        id: 'job_copy_resize',
        kind: 'format-convert',
        inputPaths: ['/tmp/in.mp4'],
        outputPath: '/tmp/out.mp4',
        container: 'mp4',
        videoCodec: 'copy',
        width: 1280,
        height: 720
      },
      { existsFn: () => false }
    );
    expect(copyWithResize.selectedVideoEncoder).toBe('libx264');
    expect(copyWithResize.warnings.some((w) => w.includes('自动切换为 H.264'))).toBe(true);
  });

  it('compiles image watermark overlay when resolvedTextWatermarkImagePath is supplied', () => {
    const compiled = compileJobCommand(
      {
        id: 'job_wm_png',
        kind: 'video-edit',
        inputPaths: ['/tmp/in.mp4'],
        outputPath: '/tmp/out.mp4',
        watermark: {
          enabled: true,
          type: 'text',
          text: '中文水印',
          position: 'top-left',
          opacity: 0.75,
          marginPx: 20
        }
      },
      {
        supportsDrawtext: false,
        resolvedTextWatermarkImagePath: '/tmp/wm.png',
        existsFn: () => false
      }
    );
    const fc = compiled.argv[compiled.argv.indexOf('-filter_complex') + 1]!;
    expect(compiled.argv).toContain('/tmp/wm.png');
    expect(fc).toContain('overlay=20:20:eof_action=repeat');
    expect(fc).toContain('colorchannelmixer=aa=0.750');
  });
});
