import { describe, expect, it } from 'vitest';
import { BinaryResolver } from '@main/ffmpeg/binaryResolver';
import {
  evaluateNativePlayability,
  mapFfprobeToMediaInfo,
  ProbeService
} from '@main/ffmpeg/probeService';
import { MediaInfoSchema } from '@shared/schemas';

const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('ProbeService & NativePlayability', () => {
  it('marks H.264/AAC MP4 as native playable and MKV/HEVC/ProRes/10-bit as requiring proxy', () => {
    const mp4Playability = evaluateNativePlayability({
      extension: 'mp4',
      mediaKind: 'video',
      formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
      primaryVideo: { index: 0, codecType: 'video', codecName: 'h264', pixelFormat: 'yuv420p' },
      primaryAudio: { index: 1, codecType: 'audio', codecName: 'aac' }
    });
    expect(mp4Playability.isNativePlayable).toBe(true);
    expect(mp4Playability.requiresProxy).toBe(false);

    const mkvHevc = evaluateNativePlayability({
      extension: 'mkv',
      mediaKind: 'video',
      formatName: 'matroska,webm',
      primaryVideo: { index: 0, codecType: 'video', codecName: 'hevc', pixelFormat: 'yuv420p' },
      primaryAudio: { index: 1, codecType: 'audio', codecName: 'aac' }
    });
    expect(mkvHevc.isNativePlayable).toBe(false);
    expect(mkvHevc.requiresProxy).toBe(true);
    expect(mkvHevc.recommendedStrategy).toBe('proxy');
    expect(mkvHevc.reasons.length).toBeGreaterThanOrEqual(2);

    const tenBitMp4 = evaluateNativePlayability({
      extension: 'mp4',
      mediaKind: 'video',
      formatName: 'mov,mp4,m4a',
      primaryVideo: { index: 0, codecType: 'video', codecName: 'h264', pixelFormat: 'yuv420p10le' }
    });
    expect(tenBitMp4.requiresProxy).toBe(true);

    const proresMov = evaluateNativePlayability({
      extension: 'mov',
      mediaKind: 'video',
      formatName: 'mov,mp4,m4a',
      primaryVideo: { index: 0, codecType: 'video', codecName: 'prores', pixelFormat: 'yuv422p10le' }
    });
    expect(proresMov.requiresProxy).toBe(true);
  });

  it('ignores attached_pic streams when mapping audio files with album art', () => {
    const mapped = mapFfprobeToMediaInfo(
      {
        format: {
          format_name: 'mp3',
          format_long_name: 'MP2/3',
          duration: '120.5',
          size: '3000000',
          bit_rate: '192000',
          nb_streams: 2,
          tags: { title: 'Song' }
        },
        streams: [
          {
            index: 0,
            codec_type: 'audio',
            codec_name: 'mp3',
            sample_rate: '44100',
            channels: 2,
            disposition: { default: 1 }
          },
          {
            index: 1,
            codec_type: 'video',
            codec_name: 'mjpeg',
            width: 500,
            height: 500,
            disposition: { attached_pic: 1 }
          }
        ],
        chapters: [{ id: 0, start_time: '0.0', end_time: '60.0', tags: { title: 'Part 1' } }]
      },
      '/tmp/song.mp3'
    );

    expect(mapped.mediaKind).toBe('audio');
    expect(mapped.summary.hasVideo).toBe(false);
    expect(mapped.summary.hasAudio).toBe(true);
    expect(mapped.chapters).toHaveLength(1);
    expect(mapped.chapters[0]?.title).toBe('Part 1');
  });

  it('probes real 1080p, 4K, HEVC MKV, and MP3 fixtures cleanly', async () => {
    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const probeService = new ProbeService();

    const info1080 = await probeService.probe(
      bins.ffprobePath,
      `${FIXTURES_DIR}/sample_1080p.mp4`
    );
    expect(() => MediaInfoSchema.parse(info1080)).not.toThrow();
    expect(info1080.mediaKind).toBe('video');
    expect(info1080.summary.width).toBe(1920);
    expect(info1080.summary.height).toBe(1080);
    expect(info1080.summary.videoCodec).toBe('h264');
    expect(info1080.summary.audioCodec).toBe('aac');
    expect(info1080.playability.isNativePlayable).toBe(true);
    expect(info1080.playability.requiresProxy).toBe(false);

    const info4k = await probeService.probe(bins.ffprobePath, `${FIXTURES_DIR}/sample_4k.mp4`);
    expect(info4k.summary.width).toBe(3840);
    expect(info4k.summary.height).toBe(2160);
    expect(info4k.playability.requiresProxy).toBe(false);

    const infoHevcMkv = await probeService.probe(
      bins.ffprobePath,
      `${FIXTURES_DIR}/sample_hevc.mkv`
    );
    expect(infoHevcMkv.summary.videoCodec).toBe('hevc');
    expect(infoHevcMkv.playability.isNativePlayable).toBe(false);
    expect(infoHevcMkv.playability.requiresProxy).toBe(true);

    const infoMp3 = await probeService.probe(bins.ffprobePath, `${FIXTURES_DIR}/bgm.mp3`);
    expect(infoMp3.mediaKind).toBe('audio');
    expect(infoMp3.summary.hasVideo).toBe(false);
    expect(infoMp3.summary.hasAudio).toBe(true);
    expect(infoMp3.summary.sampleRate).toBe(44100);
    expect(infoMp3.playability.isNativePlayable).toBe(true);

    await expect(
      probeService.probe(bins.ffprobePath, `${FIXTURES_DIR}/nonexistent.mp4`)
    ).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
  });
});
