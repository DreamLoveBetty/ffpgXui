import { access, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BinaryResolver } from '@main/ffmpeg/binaryResolver';
import { ProbeService } from '@main/ffmpeg/probeService';
import { createMediaId } from '@main/media/cacheUtils';
import { ProxyService } from '@main/media/proxyService';
import { RangeMediaServer } from '@main/media/rangeServer';
import { ThumbnailService } from '@main/media/thumbnailService';
import type { ProxyState } from '@shared/types';

const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('ThumbnailService & ProxyService (E-001 integration)', () => {
  const tempDirs: string[] = [];
  const activeServers: RangeMediaServer[] = [];
  const activeProxies: ProxyService[] = [];

  async function setupEnv() {
    const rootDir = await mkdtemp(join(tmpdir(), 'ffpgx-media-'));
    tempDirs.push(rootDir);

    const resolver = new BinaryResolver({ isPackaged: false, appRootPath: process.cwd() });
    const bins = await resolver.resolve();
    const probeService = new ProbeService();
    const rangeServer = new RangeMediaServer();
    await rangeServer.start();
    activeServers.push(rangeServer);

    const resolveUrl = (filePath: string) => rangeServer.getStreamUrl(filePath).url;

    const thumbnailService = new ThumbnailService({
      cacheDir: join(rootDir, 'thumbnails'),
      probeService,
      resolveUrl
    });

    const events: ProxyState[] = [];
    const proxyService = new ProxyService({
      cacheDir: join(rootDir, 'proxy'),
      probeService,
      resolveUrl,
      onProgress: (state) => events.push(state)
    });
    activeProxies.push(proxyService);

    return {
      rootDir,
      bins,
      probeService,
      rangeServer,
      thumbnailService,
      proxyService,
      events
    };
  }

  afterEach(async () => {
    await Promise.all(activeProxies.splice(0).map((p) => p.cleanupAll()));
    await Promise.all(activeServers.splice(0).map((s) => s.stop()));
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('extracts filmstrip thumbnails and waveform peaks with disk caching', async () => {
    const { bins, thumbnailService } = await setupEnv();
    const videoPath = `${FIXTURES_DIR}/sample_1080p.mp4`;
    const mediaId = createMediaId(videoPath);

    // 1. Filmstrip thumbnails (first run -> uncached, second -> cached)
    const strip1 = await thumbnailService.getThumbnails(bins.ffmpegPath, bins.ffprobePath, {
      mediaId,
      filePath: videoPath,
      count: 6,
      width: 160,
      height: 90
    });
    expect(strip1.cached).toBe(false);
    expect(strip1.frames).toHaveLength(6);
    expect(strip1.coverUrl).toBeTruthy();

    // Verify first frame URL resolves through RangeMediaServer to valid JPEG bytes (FF D8 FF)
    const frameRes = await fetch(strip1.frames[0]!.url);
    expect(frameRes.status).toBe(200);
    expect(frameRes.headers.get('content-type')).toBe('image/jpeg');
    const jpegBytes = Buffer.from(await frameRes.arrayBuffer());
    expect(jpegBytes[0]).toBe(0xff);
    expect(jpegBytes[1]).toBe(0xd8);
    expect(jpegBytes[2]).toBe(0xff);

    const strip2 = await thumbnailService.getThumbnails(bins.ffmpegPath, bins.ffprobePath, {
      mediaId,
      filePath: videoPath,
      count: 6,
      width: 160,
      height: 90
    });
    expect(strip2.cached).toBe(true);
    expect(strip2.frames).toHaveLength(6);

    // 2. Audio waveform peaks for MP4 & standalone MP3
    const wave1 = await thumbnailService.getWaveform(bins.ffmpegPath, bins.ffprobePath, {
      mediaId,
      filePath: videoPath,
      buckets: 120
    });
    expect(wave1.cached).toBe(false);
    expect(wave1.peaks).toHaveLength(120);
    expect(Math.max(...wave1.peaks)).toBeGreaterThan(0.05);
    expect(Math.min(...wave1.peaks)).toBeGreaterThanOrEqual(0);

    const wave2 = await thumbnailService.getWaveform(bins.ffmpegPath, bins.ffprobePath, {
      mediaId,
      filePath: videoPath,
      buckets: 120
    });
    expect(wave2.cached).toBe(true);
    expect(wave2.peaks).toEqual(wave1.peaks);

    const mp3Path = `${FIXTURES_DIR}/bgm.mp3`;
    const mp3Wave = await thumbnailService.getWaveform(bins.ffmpegPath, bins.ffprobePath, {
      mediaId: createMediaId(mp3Path),
      filePath: mp3Path,
      buckets: 80
    });
    expect(mp3Wave.peaks).toHaveLength(80);
    expect(Math.max(...mp3Wave.peaks)).toBeGreaterThan(0.1);

    // 3. Direct cover extraction to caller-specified file path (JPEG FF D8 FF)
    const customCoverOut = join(thumbnailService.getCacheDir(), 'downloads', 'direct_cover.jpg');
    const extractedCoverPath = await thumbnailService.extractCoverToFile(
      bins.ffmpegPath,
      videoPath,
      customCoverOut,
      4
    );
    expect(extractedCoverPath).toBe(customCoverOut);
    const customCoverBytes = await readFile(customCoverOut);
    expect(customCoverBytes[0]).toBe(0xff);
    expect(customCoverBytes[1]).toBe(0xd8);
    expect(customCoverBytes[2]).toBe(0xff);
  });

  it('transcodes MKV/HEVC fixture into Chromium-native 720p H.264/AAC MP4 proxy and streams via Range', async () => {
    const { bins, probeService, proxyService, events } = await setupEnv();
    const mkvPath = `${FIXTURES_DIR}/sample_hevc.mkv`;
    const mediaId = createMediaId(mkvPath);

    const sourceInfo = await probeService.probe(bins.ffprobePath, mkvPath);
    expect(sourceInfo.playability.requiresProxy).toBe(true);

    const { state, completion } = await proxyService.startProxy(
      bins.ffmpegPath,
      bins.ffprobePath,
      { mediaId, filePath: mkvPath },
      sourceInfo
    );
    expect(['pending', 'transcoding', 'ready']).toContain(state.status);

    const finalState = await completion;
    expect(finalState.status).toBe('ready');
    expect(finalState.progress).toBe(100);
    expect(finalState.proxyPath).toBeTruthy();
    expect(finalState.streamUrl).toContain('http://127.0.0.1:');

    // Probe generated proxy to confirm 720p H.264 + AAC Chromium-native playability
    const proxyInfo = await probeService.probe(bins.ffprobePath, finalState.proxyPath!);
    expect(proxyInfo.summary.videoCodec).toBe('h264');
    expect(proxyInfo.summary.audioCodec).toBe('aac');
    expect(proxyInfo.summary.height).toBeLessThanOrEqual(720);
    expect(proxyInfo.playability.isNativePlayable).toBe(true);
    expect(proxyInfo.playability.requiresProxy).toBe(false);

    // Verify Range 206 streaming works against the generated proxy
    const rangeRes = await fetch(finalState.streamUrl!, {
      headers: { Range: 'bytes=0-1023' }
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-type')).toBe('video/mp4');
    const bytes = await rangeRes.arrayBuffer();
    expect(bytes.byteLength).toBe(1024);

    // Verify progress events were emitted
    expect(events.some((e) => e.status === 'ready' && e.progress === 100)).toBe(true);

    // Second request immediately hits disk cache
    const second = await proxyService.startProxy(
      bins.ffmpegPath,
      bins.ffprobePath,
      { mediaId, filePath: mkvPath },
      sourceInfo
    );
    expect(second.state.status).toBe('ready');
    expect(second.state.proxyPath).toBe(finalState.proxyPath);
  });

  it('cancels running proxy cleanly with zero leftover .tmp files and enforces LRU quota', async () => {
    const { rootDir, bins, probeService, proxyService } = await setupEnv();
    const mkvPath = `${FIXTURES_DIR}/sample_hevc.mkv`;
    const mediaId = createMediaId(mkvPath);

    const { completion } = await proxyService.startProxy(bins.ffmpegPath, bins.ffprobePath, {
      mediaId,
      filePath: mkvPath
    });
    await proxyService.cancelProxy(mediaId);
    const afterCancel = await completion;
    expect(['cancelled', 'ready']).toContain(afterCancel.status);

    // Ensure no .ffpgx.tmp.* files remain in proxy cache directory
    const proxyDir = join(rootDir, 'proxy');
    const files = await readdir(proxyDir).catch(() => []);
    expect(files.filter((f) => f.startsWith('.ffpgx.tmp.'))).toHaveLength(0);

    // Test LRU quota eviction independently
    const oldFile = join(proxyDir, 'old.mp4');
    const midFile = join(proxyDir, 'mid.mp4');
    const newFile = join(proxyDir, 'new.mp4');
    await writeFile(oldFile, Buffer.alloc(600, 1));
    await writeFile(midFile, Buffer.alloc(600, 2));
    await writeFile(newFile, Buffer.alloc(600, 3));

    const nowSec = Date.now() / 1000;
    await utimes(oldFile, nowSec - 300, nowSec - 300);
    await utimes(midFile, nowSec - 150, nowSec - 150);
    await utimes(newFile, nowSec, nowSec);

    const evicted = await proxyService.enforceQuota(1250);
    expect(evicted.deletedFiles).toContain(oldFile);
    expect(evicted.totalBytes).toBeLessThanOrEqual(1250);
    await expect(access(oldFile)).rejects.toThrow();
    await expect(access(newFile)).resolves.toBeUndefined();
    expect(probeService).toBeDefined();
  });
});
