import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSafeOutputPath,
  collectProtectedInputPaths,
  isPathCollidingWithInputs,
  resolveSafeOutputPath
} from '@main/ffmpeg/outputPathGuard';

describe('outputPathGuard', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-guard-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('prevents overwriting source files with case-insensitive macOS/Windows matching', () => {
    const dir = '/Users/demo/Videos';
    const input = `${dir}/Clip.MP4`;

    expect(isPathCollidingWithInputs(`${dir}/clip.mp4`, [input], 'darwin')).toBe(true);
    expect(isPathCollidingWithInputs(`${dir}/clip.mp4`, [input], 'win32')).toBe(true);

    const res = resolveSafeOutputPath({
      inputPaths: [input],
      desiredOutputPath: `${dir}/clip.mp4`,
      existsFn: () => false,
      platform: 'darwin'
    });
    expect(res.renamedFromCollision).toBe(true);
    expect(res.safeOutputPath).toBe(`${dir}/clip_已处理.mp4`);

    expect(() => assertSafeOutputPath(`${dir}/CLIP.mp4`, [input], 'darwin')).toThrowError(
      /禁止覆盖原文件/
    );
  });

  it('collects extra mediaSources, watermark image, BGM, and subtitle paths', () => {
    const protectedPaths = collectProtectedInputPaths({
      inputPaths: ['/tmp/main.mp4'],
      mediaSources: {
        m1: { filePath: '/tmp/main.mp4', durationSec: 4, hasAudio: true, hasVideo: true },
        m2: { filePath: '/tmp/broll.mp4', durationSec: 3, hasAudio: false, hasVideo: true }
      },
      watermark: {
        enabled: true,
        type: 'image',
        imagePath: '/tmp/logo.png',
        position: 'top-right',
        opacity: 0.8,
        marginPx: 16
      },
      audioOptions: {
        operation: 'mix-bgm',
        bgmPath: '/tmp/bgm.mp3'
      },
      subtitleOptions: {
        mode: 'burn-in',
        subtitlePath: '/tmp/sub.srt'
      }
    });

    expect(protectedPaths).toHaveLength(5);
    expect(protectedPaths).toContain('/tmp/broll.mp4');
    expect(protectedPaths).toContain('/tmp/logo.png');
    expect(protectedPaths).toContain('/tmp/bgm.mp3');
    expect(protectedPaths).toContain('/tmp/sub.srt');
  });

  it('increments suffixes cleanly without duplicating _已处理 when files exist on disk', async () => {
    const dir = await makeTempDir();
    const src = join(dir, 'movie.mp4');
    const processed = join(dir, 'movie_已处理.mp4');
    const processed1 = join(dir, 'movie_已处理_1.mp4');
    await writeFile(src, 'src');
    await writeFile(processed, 'p0');
    await writeFile(processed1, 'p1');

    const res1 = resolveSafeOutputPath({
      inputPaths: [src],
      desiredOutputPath: src
    });
    expect(res1.renamedFromCollision).toBe(true);
    expect(res1.safeOutputPath).toBe(join(dir, 'movie_已处理_2.mp4'));

    // Also avoid double _已处理_已处理 if caller already passed _已处理
    const res2 = resolveSafeOutputPath({
      inputPaths: [src],
      desiredOutputPath: processed
    });
    expect(res2.renamedFromCollision).toBe(true);
    expect(res2.safeOutputPath).toBe(join(dir, 'movie_已处理_2.mp4'));
  });
});
