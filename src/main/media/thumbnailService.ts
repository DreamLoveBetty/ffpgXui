import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type {
  MediaInfo,
  ThumbnailFrame,
  ThumbnailStripRequest,
  ThumbnailStripResult,
  WaveformRequest,
  WaveformResult
} from '../../shared/types';
import type { ProbeService } from '../ffmpeg/probeService';
import { createErrorInfo } from '../ffmpeg/errorTranslator';
import {
  clearDirectoryContents,
  collectDirectoryFiles,
  computeFileFingerprint,
  touchCacheFile
} from './cacheUtils';

const execFileAsync = promisify(execFile);

interface ThumbnailManifest {
  mediaId: string;
  coverFile?: string;
  frames: Array<{
    timestampSec: number;
    fileName: string;
    width: number;
    height: number;
  }>;
}

interface WaveformManifest {
  mediaId: string;
  peaks: number[];
  durationSec: number;
  sampleRate: number;
  channels: number;
}

export interface ThumbnailServiceOptions {
  cacheDir: string;
  probeService: ProbeService;
  resolveUrl: (localFilePath: string) => string;
  execTimeoutMs?: number;
}

/**
 * Extracts and disk-caches media cover thumbnails, timeline filmstrips, and audio waveform peaks.
 */
export class ThumbnailService {
  private readonly cacheDir: string;
  private readonly probeService: ProbeService;
  private readonly resolveUrl: (localFilePath: string) => string;
  private readonly execTimeoutMs: number;
  private readonly inFlightThumbnails = new Map<string, Promise<ThumbnailStripResult>>();
  private readonly inFlightWaveforms = new Map<string, Promise<WaveformResult>>();
  private readonly inFlightCovers = new Map<string, Promise<string | undefined>>();

  constructor(options: ThumbnailServiceOptions) {
    this.cacheDir = options.cacheDir;
    this.probeService = options.probeService;
    this.resolveUrl = options.resolveUrl;
    this.execTimeoutMs = options.execTimeoutMs ?? 20000;
  }

  getCacheDir(): string {
    return this.cacheDir;
  }

  /**
   * Quickly extracts or returns a cached cover thumbnail URL for AssetDrawer display.
   */
  async getCoverThumbnailUrl(
    ffmpegPath: string | null,
    mediaInfo: MediaInfo
  ): Promise<string | undefined> {
    if (!ffmpegPath || mediaInfo.mediaKind === 'audio' || !mediaInfo.summary.hasVideo) {
      return undefined;
    }

    const fp = await computeFileFingerprint(mediaInfo.filePath);
    const cacheFile = join(this.cacheDir, `${fp.key}_cover.jpg`);
    const dedupKey = cacheFile;

    const existingPromise = this.inFlightCovers.get(dedupKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      try {
        await access(cacheFile);
        await touchCacheFile(cacheFile);
        return this.resolveUrl(cacheFile);
      } catch {
        // Cache miss -> extract below
      }

      await mkdir(this.cacheDir, { recursive: true });
      const seekSec =
        mediaInfo.mediaKind === 'image'
          ? 0
          : Math.min(Math.max(mediaInfo.summary.durationSec * 0.15, 0), Math.max(0, mediaInfo.summary.durationSec - 0.1));

      try {
        await this.extractSingleFrame(ffmpegPath, mediaInfo.filePath, cacheFile, seekSec, 320, 180);
        return this.resolveUrl(cacheFile);
      } catch {
        // Retry at t=0 in case short clip failed seek
        try {
          await this.extractSingleFrame(ffmpegPath, mediaInfo.filePath, cacheFile, 0, 320, 180);
          return this.resolveUrl(cacheFile);
        } catch {
          return undefined;
        }
      }
    })();

    this.inFlightCovers.set(dedupKey, task);
    try {
      return await task;
    } finally {
      this.inFlightCovers.delete(dedupKey);
    }
  }

  /**
   * Extracts or reuses a durable JPEG cover frame at a caller-specified local path.
   */
  async extractCoverToFile(
    ffmpegPath: string | null,
    videoFilePath: string,
    outputPath: string,
    durationSec?: number
  ): Promise<string | undefined> {
    if (!ffmpegPath || !videoFilePath || !existsSync(videoFilePath)) {
      return undefined;
    }

    const existingPromise = this.inFlightCovers.get(outputPath);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      try {
        await access(outputPath);
        await touchCacheFile(outputPath);
        return outputPath;
      } catch {
        // Cache miss -> extract below
      }

      await mkdir(dirname(outputPath), { recursive: true });
      const seekSec =
        durationSec && Number.isFinite(durationSec) && durationSec > 0
          ? Math.min(Math.max(durationSec * 0.15, 0), Math.max(0, durationSec - 0.1))
          : 1.0;

      try {
        await this.extractSingleFrame(ffmpegPath, videoFilePath, outputPath, seekSec, 320, 180);
        return outputPath;
      } catch {
        try {
          await this.extractSingleFrame(ffmpegPath, videoFilePath, outputPath, 0, 320, 180);
          return outputPath;
        } catch {
          return undefined;
        }
      }
    })();

    this.inFlightCovers.set(outputPath, task);
    try {
      return await task;
    } finally {
      this.inFlightCovers.delete(outputPath);
    }
  }

  /**
   * Extracts an evenly spaced strip of filmstrip thumbnails for the timeline V1 track.
   */
  async getThumbnails(
    ffmpegPath: string | null,
    ffprobePath: string | null,
    req: ThumbnailStripRequest,
    knownMediaInfo?: MediaInfo
  ): Promise<ThumbnailStripResult> {
    if (!ffmpegPath) {
      throw createErrorInfo(
        'FFMPEG_NOT_FOUND',
        '未找到可用的 FFmpeg 可执行文件，无法生成缩略图',
        '请在设置中检查 FFmpeg 路径配置。'
      );
    }

    const count = clampInt(req.count ?? 10, 1, 60);
    const width = clampInt(req.width ?? 160, 48, 640);
    const height = clampInt(req.height ?? 90, 36, 360);

    const fp = await computeFileFingerprint(req.filePath);
    const entryDir = join(this.cacheDir, `${fp.key}_strip_${count}_${width}x${height}`);
    const manifestPath = join(entryDir, 'manifest.json');
    const dedupKey = entryDir;

    const existingPromise = this.inFlightThumbnails.get(dedupKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async (): Promise<ThumbnailStripResult> => {
      // 1. Check disk cache
      const cachedManifest = await this.tryReadThumbnailManifest(manifestPath, entryDir);
      if (cachedManifest) {
        await touchCacheFile(manifestPath);
        const frames: ThumbnailFrame[] = cachedManifest.frames.map((item) => ({
          timestampSec: item.timestampSec,
          url: this.resolveUrl(join(entryDir, item.fileName)),
          width: item.width,
          height: item.height
        }));
        const coverUrl = cachedManifest.coverFile
          ? this.resolveUrl(join(entryDir, cachedManifest.coverFile))
          : frames[0]?.url;
        return {
          mediaId: req.mediaId,
          frames,
          ...(coverUrl ? { coverUrl } : {}),
          cached: true
        };
      }

      // 2. Probe media if not supplied
      const mediaInfo =
        knownMediaInfo ?? (await this.probeService.probe(ffprobePath, fp.resolvedPath));

      if (!mediaInfo.summary.hasVideo) {
        return {
          mediaId: req.mediaId,
          frames: [],
          cached: false
        };
      }

      await mkdir(entryDir, { recursive: true });
      const duration = Math.max(0, mediaInfo.summary.durationSec);
      const timestamps =
        mediaInfo.mediaKind === 'image' || duration <= 0.05
          ? [0]
          : computeEvenTimestamps(duration, count);

      const extracted = await runBounded(timestamps, 4, async (ts, idx) => {
        const fileName = `frame_${String(idx).padStart(3, '0')}.jpg`;
        const outPath = join(entryDir, fileName);
        try {
          await this.extractSingleFrame(ffmpegPath, fp.resolvedPath, outPath, ts, width, height);
        } catch {
          // Fallback to timestamp 0 if tail seek misses keyframe
          await this.extractSingleFrame(ffmpegPath, fp.resolvedPath, outPath, 0, width, height);
        }
        return {
          timestampSec: Math.round(ts * 1000) / 1000,
          fileName,
          width,
          height
        };
      });

      const coverFile = extracted[0]?.fileName;
      const manifest: ThumbnailManifest = {
        mediaId: req.mediaId,
        ...(coverFile ? { coverFile } : {}),
        frames: extracted
      };
      await writeFile(manifestPath, JSON.stringify(manifest), 'utf8');

      const frames: ThumbnailFrame[] = extracted.map((item) => ({
        timestampSec: item.timestampSec,
        url: this.resolveUrl(join(entryDir, item.fileName)),
        width: item.width,
        height: item.height
      }));

      return {
        mediaId: req.mediaId,
        frames,
        ...(coverFile ? { coverUrl: this.resolveUrl(join(entryDir, coverFile)) } : {}),
        cached: false
      };
    })();

    this.inFlightThumbnails.set(dedupKey, task);
    try {
      return await task;
    } finally {
      this.inFlightThumbnails.delete(dedupKey);
    }
  }

  /**
   * Extracts normalized audio waveform peak values (`0..1`) via FFmpeg PCM pipe.
   */
  async getWaveform(
    ffmpegPath: string | null,
    ffprobePath: string | null,
    req: WaveformRequest,
    knownMediaInfo?: MediaInfo
  ): Promise<WaveformResult> {
    if (!ffmpegPath) {
      throw createErrorInfo(
        'FFMPEG_NOT_FOUND',
        '未找到可用的 FFmpeg 可执行文件，无法提取音频波形',
        '请在设置中检查 FFmpeg 路径配置。'
      );
    }

    const buckets = clampInt(req.buckets ?? 200, 16, 2000);
    const fp = await computeFileFingerprint(req.filePath);
    const streamSelector = req.streamIndex !== undefined ? `s${req.streamIndex}` : 'default';
    const cachePath = join(this.cacheDir, `${fp.key}_wave_${buckets}_${streamSelector}.json`);

    const existingPromise = this.inFlightWaveforms.get(cachePath);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async (): Promise<WaveformResult> => {
      try {
        const raw = await readFile(cachePath, 'utf8');
        const parsed = JSON.parse(raw) as WaveformManifest;
        if (Array.isArray(parsed.peaks)) {
          await touchCacheFile(cachePath);
          return {
            mediaId: req.mediaId,
            peaks: parsed.peaks,
            durationSec: parsed.durationSec,
            sampleRate: parsed.sampleRate,
            channels: parsed.channels,
            cached: true
          };
        }
      } catch {
        // Cache miss
      }

      const mediaInfo =
        knownMediaInfo ?? (await this.probeService.probe(ffprobePath, fp.resolvedPath));

      const audioStreams = mediaInfo.streams.filter((s) => s.codecType === 'audio');
      const targetAudio =
        req.streamIndex !== undefined
          ? audioStreams.find((s) => s.index === req.streamIndex)
          : mediaInfo.primaryAudio ?? audioStreams[0];

      if (!targetAudio) {
        return {
          mediaId: req.mediaId,
          peaks: [],
          durationSec: mediaInfo.summary.durationSec,
          sampleRate: 0,
          channels: 0,
          cached: false
        };
      }

      const durationSec = targetAudio.durationSec ?? mediaInfo.summary.durationSec;
      // Keep PCM size small even for long videos (~200-8000 Hz adaptive)
      const pcmRate =
        durationSec > 120
          ? clampInt(Math.round((buckets * 12) / durationSec), 1000, 8000)
          : 8000;

      const mapSpec = req.streamIndex !== undefined ? `0:${req.streamIndex}` : '0:a:0';
      const pcmBuffer = await this.decodeMonoPcmS16Le(
        ffmpegPath,
        fp.resolvedPath,
        mapSpec,
        pcmRate
      );

      const peaks = computePeaksFromS16Le(pcmBuffer, buckets);
      const manifest: WaveformManifest = {
        mediaId: req.mediaId,
        peaks,
        durationSec,
        sampleRate: targetAudio.sampleRate ?? pcmRate,
        channels: targetAudio.channels ?? 1
      };

      await mkdir(this.cacheDir, { recursive: true });
      await writeFile(cachePath, JSON.stringify(manifest), 'utf8');

      return {
        mediaId: req.mediaId,
        peaks,
        durationSec,
        sampleRate: manifest.sampleRate,
        channels: manifest.channels,
        cached: false
      };
    })();

    this.inFlightWaveforms.set(cachePath, task);
    try {
      return await task;
    } finally {
      this.inFlightWaveforms.delete(cachePath);
    }
  }

  async getStats(): Promise<{ totalBytes: number; fileCount: number }> {
    const stats = await collectDirectoryFiles(this.cacheDir);
    return {
      totalBytes: stats.totalBytes,
      fileCount: stats.files.length
    };
  }

  async clearCache(): Promise<void> {
    await clearDirectoryContents(this.cacheDir);
  }

  private async tryReadThumbnailManifest(
    manifestPath: string,
    entryDir: string
  ): Promise<ThumbnailManifest | null> {
    try {
      const text = await readFile(manifestPath, 'utf8');
      const parsed = JSON.parse(text) as ThumbnailManifest;
      if (!Array.isArray(parsed.frames) || parsed.frames.length === 0) {
        return null;
      }
      await Promise.all(parsed.frames.map((frame) => access(join(entryDir, frame.fileName))));
      return parsed;
    } catch {
      return null;
    }
  }

  private async extractSingleFrame(
    ffmpegPath: string,
    inputPath: string,
    outputPath: string,
    timestampSec: number,
    width: number,
    height: number
  ): Promise<void> {
    const tmpPath = `${outputPath}.tmp.${process.pid}.${Date.now()}.jpg`;
    const args: string[] = ['-y', '-v', 'error', '-threads', '1'];
    if (timestampSec > 0) {
      args.push('-ss', timestampSec.toFixed(3));
    }
    args.push(
      '-i',
      inputPath,
      '-frames:v',
      '1',
      '-vf',
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      '-q:v',
      '5',
      tmpPath
    );

    try {
      await execFileAsync(ffmpegPath, args, {
        timeout: this.execTimeoutMs,
        windowsHide: true,
        maxBuffer: 1024 * 1024
      });
      const { rename } = await import('node:fs/promises');
      await rename(tmpPath, outputPath);
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  private decodeMonoPcmS16Le(
    ffmpegPath: string,
    inputPath: string,
    mapSpec: string,
    sampleRate: number
  ): Promise<Buffer> {
    return new Promise((resolveBuffer, rejectBuffer) => {
      const child = spawn(
        ffmpegPath,
        [
          '-v',
          'error',
          '-i',
          inputPath,
          '-map',
          mapSpec,
          '-vn',
          '-ac',
          '1',
          '-ar',
          String(sampleRate),
          '-f',
          's16le',
          'pipe:1'
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      );

      const chunks: Buffer[] = [];
      let stderrText = '';

      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        rejectBuffer(
          createErrorInfo(
            'WAVEFORM_TIMEOUT',
            '提取音频波形超时',
            '请确认媒体文件未损坏，或稍后重试。'
          )
        );
      }, this.execTimeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });

      child.stderr.on('data', (chunk: Buffer) => {
        stderrText += chunk.toString('utf8');
      });

      child.once('error', (err) => {
        clearTimeout(timer);
        rejectBuffer(err);
      });

      child.once('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolveBuffer(Buffer.concat(chunks));
        } else {
          rejectBuffer(
            createErrorInfo(
              'WAVEFORM_FAILED',
              '提取音频波形失败',
              '请检查源文件音轨是否正常。',
              stderrText.trim() || undefined
            )
          );
        }
      });
    });
  }
}

export function computePeaksFromS16Le(pcm: Buffer, buckets: number): number[] {
  const sampleCount = Math.floor(pcm.length / 2);
  if (sampleCount <= 0 || buckets <= 0) {
    return new Array(Math.max(0, buckets)).fill(0);
  }

  const peaks: number[] = [];
  const step = sampleCount / buckets;

  for (let i = 0; i < buckets; i++) {
    const startSample = Math.floor(i * step);
    const endSample = Math.max(startSample + 1, Math.min(sampleCount, Math.floor((i + 1) * step)));
    let maxAbs = 0;
    for (let s = startSample; s < endSample; s++) {
      const value = Math.abs(pcm.readInt16LE(s * 2));
      if (value > maxAbs) {
        maxAbs = value;
      }
    }
    const normalized = Math.min(1, maxAbs / 32768);
    peaks.push(Math.round(normalized * 1000) / 1000);
  }

  return peaks;
}

function computeEvenTimestamps(durationSec: number, count: number): number[] {
  if (count <= 1) {
    return [Math.min(durationSec * 0.15, Math.max(0, durationSec - 0.05))];
  }
  const safeMax = Math.max(0, durationSec - 0.05);
  const timestamps: number[] = [];
  for (let i = 0; i < count; i++) {
    const ratio = (i + 0.5) / count;
    timestamps.push(Math.min(safeMax, Math.max(0, durationSec * ratio)));
  }
  return timestamps;
}

async function runBounded<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current], current);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}
