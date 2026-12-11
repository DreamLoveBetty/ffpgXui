import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { MediaInfoSchema } from '../../shared/schemas';
import {
  SUPPORTED_AUDIO_EXTENSIONS,
  SUPPORTED_IMAGE_EXTENSIONS,
  type ChapterInfo,
  type MediaFormatInfo,
  type MediaInfo,
  type MediaSummary,
  type NativePlayability,
  type StreamInfo,
  type StreamType
} from '../../shared/types';
import { createMediaId } from '../media/cacheUtils';
import { createErrorInfo, isErrorInfo, translateFfmpegError } from './errorTranslator';

const execFileAsync = promisify(execFile);

const AUDIO_EXT_SET = new Set<string>(SUPPORTED_AUDIO_EXTENSIONS);
const IMAGE_EXT_SET = new Set<string>(SUPPORTED_IMAGE_EXTENSIONS);

const NON_NATIVE_CONTAINERS = new Set<string>([
  'mkv',
  'avi',
  'flv',
  'wmv',
  'ts',
  'mts',
  'm2ts',
  'mpg',
  'mpeg',
  '3gp',
  'rmvb',
  'vob',
  'asf'
]);

const NON_NATIVE_VIDEO_CODECS = new Set<string>([
  'hevc',
  'h265',
  'prores',
  'dnxhd',
  'dnxhr',
  'mpeg2video',
  'mpeg1video',
  'msmpeg4v3',
  'msmpeg4v2',
  'wmv3',
  'wmv2',
  'vc1',
  'rawvideo',
  'ffv1',
  'utvideo',
  'huffyuv',
  'cinepak',
  'flv1',
  'vp6',
  'vp6f'
]);

const NATIVE_VIDEO_CODECS = new Set<string>(['h264', 'avc1', 'vp8', 'vp9', 'av1']);
const NATIVE_AUDIO_CODECS = new Set<string>([
  'aac',
  'mp3',
  'mp3float',
  'opus',
  'vorbis',
  'flac',
  'pcm_s16le',
  'pcm_u8',
  'pcm_f32le'
]);
const NON_NATIVE_AUDIO_CONTAINERS = new Set<string>(['wma', 'aiff', 'ape', 'dsf']);

export interface ProbeServiceOptions {
  execTimeoutMs?: number;
}

/**
 * Evaluates whether a probed media file can be played smoothly natively in Chromium `<video>`/`<audio>`
 * or requires background proxy transcoding to H.264/AAC MP4.
 */
export function evaluateNativePlayability(input: {
  extension: string;
  mediaKind: 'video' | 'audio' | 'image';
  formatName: string;
  primaryVideo?: StreamInfo;
  primaryAudio?: StreamInfo;
}): NativePlayability {
  if (input.mediaKind === 'image') {
    return {
      isNativePlayable: true,
      requiresProxy: false,
      reasons: [],
      recommendedStrategy: 'direct'
    };
  }

  const ext = input.extension.toLowerCase();
  const reasons: string[] = [];

  if (input.mediaKind === 'audio') {
    if (NON_NATIVE_AUDIO_CONTAINERS.has(ext)) {
      reasons.push(`音频格式 ${ext.toUpperCase()} 不是浏览器原生支持格式`);
    }
    const audioCodec = input.primaryAudio?.codecName?.toLowerCase();
    if (audioCodec && !NATIVE_AUDIO_CODECS.has(audioCodec)) {
      reasons.push(`音频编码 ${audioCodec} 需要转换后才能稳定预览`);
    }
    const requiresProxy = reasons.length > 0;
    return {
      isNativePlayable: !requiresProxy,
      requiresProxy,
      reasons,
      recommendedStrategy: requiresProxy ? 'proxy' : 'direct'
    };
  }

  // Video media checks
  if (NON_NATIVE_CONTAINERS.has(ext) || /\bmatroska\b|\bavi\b|\bflv\b|\bmpegts\b|\basf\b/i.test(input.formatName)) {
    if (ext !== 'webm') {
      reasons.push(`封装容器 ${ext.toUpperCase() || input.formatName} 非 Chromium 原生流式容器`);
    }
  }

  const videoCodec = input.primaryVideo?.codecName?.toLowerCase() ?? '';
  if (videoCodec) {
    if (NON_NATIVE_VIDEO_CODECS.has(videoCodec)) {
      reasons.push(`视频编码 ${videoCodec.toUpperCase()} 跨平台浏览器兼容性受限，需生成流畅代理预览`);
    } else if (!NATIVE_VIDEO_CODECS.has(videoCodec)) {
      reasons.push(`视频编码 ${videoCodec} 非标准网页原生编码`);
    }
  }

  const pixFmt = input.primaryVideo?.pixelFormat?.toLowerCase() ?? '';
  if (pixFmt && /(10le|10be|12le|12be|422|444|gbrp|rgb|rgba|bgra)/i.test(pixFmt)) {
    reasons.push(`像素格式 ${pixFmt}（高色深或非 4:2:0 采样）可能导致浏览器解码异常`);
  }

  if (ext === 'mov') {
    const audioCodec = input.primaryAudio?.codecName?.toLowerCase() ?? '';
    if (videoCodec && videoCodec !== 'h264') {
      reasons.push(`MOV 文件使用 ${videoCodec.toUpperCase()} 编码，建议生成轻量 MP4 代理`);
    } else if (audioCodec && !NATIVE_AUDIO_CODECS.has(audioCodec)) {
      reasons.push(`MOV 音频轨道（${audioCodec}）需转码以保证预览有声`);
    }
  }

  if (ext === 'webm') {
    if (videoCodec && !['vp8', 'vp9', 'av1'].includes(videoCodec)) {
      reasons.push(`WebM 视频编码 ${videoCodec} 非标准 WebM 编码`);
    }
  }

  const requiresProxy = reasons.length > 0;
  return {
    isNativePlayable: !requiresProxy,
    requiresProxy,
    reasons,
    recommendedStrategy: requiresProxy ? 'proxy' : 'direct'
  };
}

/**
 * Pure mapper converting raw `ffprobe` JSON into structured `MediaInfo`.
 */
export function mapFfprobeToMediaInfo(
  rawJson: Record<string, unknown>,
  filePath: string,
  fileSizeBytes?: number,
  streamUrl = ''
): MediaInfo {
  const resolvedPath = resolve(filePath);
  const fileName = basename(resolvedPath);
  const extension = extname(resolvedPath).replace(/^\./, '').toLowerCase();

  const rawFormat = isRecord(rawJson.format) ? rawJson.format : {};
  const rawStreams = Array.isArray(rawJson.streams) ? rawJson.streams.filter(isRecord) : [];
  const rawChapters = Array.isArray(rawJson.chapters) ? rawJson.chapters.filter(isRecord) : [];

  const streams: StreamInfo[] = rawStreams.map((stream, fallbackIdx) => mapStream(stream, fallbackIdx));
  const chapters: ChapterInfo[] = rawChapters.map((chapter, idx) => mapChapter(chapter, idx));

  const nonAttachedVideos = streams.filter(
    (s) => s.codecType === 'video' && s.disposition?.attached_pic !== 1
  );
  const audioStreams = streams.filter((s) => s.codecType === 'audio');
  const subtitleStreams = streams.filter((s) => s.codecType === 'subtitle');

  const formatName = asNonEmptyString(rawFormat.format_name) ?? (extension || 'unknown');
  const formatLongName = asNonEmptyString(rawFormat.format_long_name) ?? formatName;

  let mediaKind: 'video' | 'audio' | 'image' = 'video';
  if (
    (IMAGE_EXT_SET.has(extension) || /\b(image2|png_pipe|jpeg_pipe|webp_pipe|bmp_pipe)\b/i.test(formatName)) &&
    audioStreams.length === 0
  ) {
    mediaKind = 'image';
  } else if (nonAttachedVideos.length > 0) {
    mediaKind = 'video';
  } else if (audioStreams.length > 0 || AUDIO_EXT_SET.has(extension)) {
    mediaKind = 'audio';
  }

  const primaryVideo =
    nonAttachedVideos.find((s) => s.isDefault) ??
    nonAttachedVideos[0] ??
    (mediaKind === 'image' ? streams.find((s) => s.codecType === 'video') : undefined);
  const primaryAudio = audioStreams.find((s) => s.isDefault) ?? audioStreams[0];

  const streamMaxDuration = streams.reduce(
    (max, item) => Math.max(max, item.durationSec ?? 0),
    0
  );
  const durationSec = Math.max(
    0,
    parseNonNegativeFloat(rawFormat.duration) ?? streamMaxDuration
  );
  const sizeBytes = Math.max(
    0,
    parseNonNegativeInt(rawFormat.size) ?? fileSizeBytes ?? 0
  );
  const bitRate = Math.max(
    0,
    parseNonNegativeFloat(rawFormat.bit_rate) ??
      (durationSec > 0 && sizeBytes > 0 ? Math.round((sizeBytes * 8) / durationSec) : 0)
  );

  const format: MediaFormatInfo = {
    formatName,
    formatLongName,
    durationSec,
    sizeBytes,
    bitRate,
    nbStreams: parseNonNegativeInt(rawFormat.nb_streams) ?? streams.length,
    tags: normalizeStringRecord(rawFormat.tags)
  };

  const containerLabel = formatContainerLabel(extension, formatName);
  const width = primaryVideo?.width ?? 0;
  const height = primaryVideo?.height ?? 0;

  const summary: MediaSummary = {
    container: containerLabel,
    videoCodec: primaryVideo?.codecName ?? (mediaKind === 'audio' ? '无视频轨' : '未知'),
    resolution: width > 0 && height > 0 ? `${width}×${height}` : '-',
    width,
    height,
    fps: primaryVideo?.fps ?? 0,
    audioCodec: primaryAudio?.codecName ?? '无音轨',
    audioChannels: primaryAudio?.channels ?? 0,
    sampleRate: primaryAudio?.sampleRate ?? 0,
    bitRateBps: bitRate,
    durationSec,
    sizeBytes,
    hasVideo: Boolean(primaryVideo),
    hasAudio: Boolean(primaryAudio),
    subtitleCount: subtitleStreams.length
  };

  const playability = evaluateNativePlayability({
    extension,
    mediaKind,
    formatName,
    primaryVideo,
    primaryAudio
  });

  const mediaInfo: MediaInfo = {
    id: createMediaId(resolvedPath),
    filePath: resolvedPath,
    fileName,
    extension,
    mediaKind,
    format,
    streams,
    chapters,
    ...(primaryVideo ? { primaryVideo } : {}),
    ...(primaryAudio ? { primaryAudio } : {}),
    summary,
    playability,
    streamUrl,
    rawFfprobe: rawJson,
    probedAt: new Date().toISOString()
  };

  return MediaInfoSchema.parse(mediaInfo);
}

/**
 * Executes `ffprobe` on local media files and maps outputs to `MediaInfo`.
 */
export class ProbeService {
  private readonly execTimeoutMs: number;

  constructor(options: ProbeServiceOptions = {}) {
    this.execTimeoutMs = options.execTimeoutMs ?? 15000;
  }

  async probe(
    ffprobePath: string | null,
    filePath: string,
    streamUrl = ''
  ): Promise<MediaInfo> {
    if (!ffprobePath) {
      throw createErrorInfo(
        'FFPROBE_NOT_FOUND',
        '未找到可用的 ffprobe 可执行文件，无法解析媒体信息',
        '请在右上角「设置」中检查 FFmpeg / ffprobe 路径配置。'
      );
    }

    const resolvedPath = resolve(filePath);
    let fileStat;
    try {
      fileStat = await stat(resolvedPath);
      if (!fileStat.isFile()) {
        throw createErrorInfo(
          'INVALID_FILE_TARGET',
          `目标路径不是文件：${resolvedPath}`,
          '请选择具体的音视频文件，而不是目录。'
        );
      }
      if (fileStat.size === 0) {
        throw createErrorInfo(
          'EMPTY_FILE',
          `文件为空（0 字节）：${basename(resolvedPath)}`,
          '请确认文件是否已完整保存或下载。'
        );
      }
    } catch (err) {
      if (isErrorInfo(err)) {
        throw err;
      }
      throw createErrorInfo(
        'FILE_NOT_FOUND',
        `无法访问媒体文件：${resolvedPath}`,
        '请检查文件是否存在、未被移动或已授权访问。'
      );
    }

    try {
      const { stdout } = await execFileAsync(
        ffprobePath,
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          '-show_chapters',
          resolvedPath
        ],
        {
          timeout: this.execTimeoutMs,
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024
        }
      );

      let parsed: unknown;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        throw createErrorInfo(
          'FFPROBE_PARSE_ERROR',
          `无法解析 ${basename(resolvedPath)} 的媒体结构数据`,
          '该文件可能不是有效的音视频媒体文件或已损坏。',
          stdout.slice(0, 500)
        );
      }

      if (!isRecord(parsed) || (!Array.isArray(parsed.streams) && !isRecord(parsed.format))) {
        throw createErrorInfo(
          'INVALID_MEDIA_DATA',
          `文件 ${basename(resolvedPath)} 不包含有效媒体流`,
          '请确认文件格式受 FFmpeg 支持且未损坏。'
        );
      }

      return mapFfprobeToMediaInfo(parsed, resolvedPath, fileStat.size, streamUrl);
    } catch (err) {
      if (isErrorInfo(err)) {
        throw err;
      }
      const stderr =
        (err as { stderr?: string })?.stderr ??
        (err instanceof Error ? err.message : String(err));
      throw translateFfmpegError(
        stderr,
        `读取媒体文件信息失败：${basename(resolvedPath)}`,
        'FFPROBE_FAILED'
      );
    }
  }
}

function mapStream(raw: Record<string, unknown>, fallbackIndex: number): StreamInfo {
  const codecTypeRaw = asNonEmptyString(raw.codec_type) ?? 'data';
  const codecType: StreamType = isValidStreamType(codecTypeRaw) ? codecTypeRaw : 'data';
  const tags = normalizeStringRecord(raw.tags);
  const disposition = normalizeNumberRecord(raw.disposition);

  const avgFrameRate = asNonEmptyString(raw.avg_frame_rate);
  const rFrameRate = asNonEmptyString(raw.r_frame_rate);
  const fps = parseFrameRate(avgFrameRate) ?? parseFrameRate(rFrameRate);

  const width = parsePositiveInt(raw.width);
  const height = parsePositiveInt(raw.height);
  const codedWidth = parsePositiveInt(raw.coded_width);
  const codedHeight = parsePositiveInt(raw.coded_height);
  const sampleRate = parsePositiveInt(raw.sample_rate);
  const channels = parsePositiveInt(raw.channels);
  const bitsPerSample =
    parseNonNegativeInt(raw.bits_per_sample) ?? parseNonNegativeInt(raw.bits_per_raw_sample);
  const nbFrames = parseNonNegativeInt(raw.nb_frames);
  const bitRate = parseNonNegativeFloat(raw.bit_rate);
  const durationSec =
    parseNonNegativeFloat(raw.duration) ?? parseTagDurationSec(tags.DURATION ?? tags.duration);

  const stream: StreamInfo = {
    index: parseNonNegativeInt(raw.index) ?? fallbackIndex,
    codecType,
    codecName: asNonEmptyString(raw.codec_name) ?? 'unknown',
    ...(asNonEmptyString(raw.codec_long_name) ? { codecLongName: asNonEmptyString(raw.codec_long_name) } : {}),
    ...(asNonEmptyString(raw.profile) ? { profile: asNonEmptyString(raw.profile) } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(codedWidth !== undefined ? { codedWidth } : {}),
    ...(codedHeight !== undefined ? { codedHeight } : {}),
    ...(asNonEmptyString(raw.display_aspect_ratio)
      ? { displayAspectRatio: asNonEmptyString(raw.display_aspect_ratio) }
      : {}),
    ...(asNonEmptyString(raw.sample_aspect_ratio)
      ? { sampleAspectRatio: asNonEmptyString(raw.sample_aspect_ratio) }
      : {}),
    ...(asNonEmptyString(raw.pix_fmt) ? { pixelFormat: asNonEmptyString(raw.pix_fmt) } : {}),
    ...(asNonEmptyString(raw.color_space) ? { colorSpace: asNonEmptyString(raw.color_space) } : {}),
    ...(asNonEmptyString(raw.color_transfer)
      ? { colorTransfer: asNonEmptyString(raw.color_transfer) }
      : {}),
    ...(asNonEmptyString(raw.color_primaries)
      ? { colorPrimaries: asNonEmptyString(raw.color_primaries) }
      : {}),
    ...(asNonEmptyString(raw.field_order) ? { fieldOrder: asNonEmptyString(raw.field_order) } : {}),
    ...(avgFrameRate ? { avgFrameRate } : {}),
    ...(rFrameRate ? { rFrameRate } : {}),
    ...(fps !== undefined ? { fps } : {}),
    ...(bitRate !== undefined ? { bitRate } : {}),
    ...(sampleRate !== undefined ? { sampleRate } : {}),
    ...(channels !== undefined ? { channels } : {}),
    ...(asNonEmptyString(raw.channel_layout)
      ? { channelLayout: asNonEmptyString(raw.channel_layout) }
      : {}),
    ...(bitsPerSample !== undefined ? { bitsPerSample } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(nbFrames !== undefined ? { nbFrames } : {}),
    ...(tags.language ? { language: tags.language } : {}),
    ...(tags.title ? { title: tags.title } : {}),
    isDefault: disposition.default === 1,
    tags,
    disposition,
    raw
  };

  return stream;
}

function mapChapter(raw: Record<string, unknown>, idx: number): ChapterInfo {
  const tags = normalizeStringRecord(raw.tags);
  const startSec = parseNonNegativeFloat(raw.start_time) ?? 0;
  const endSec = Math.max(startSec, parseNonNegativeFloat(raw.end_time) ?? startSec);
  return {
    id: parseNonNegativeInt(raw.id) ?? idx,
    startSec,
    endSec,
    ...(tags.title ? { title: tags.title } : {}),
    tags
  };
}

function formatContainerLabel(extension: string, formatName: string): string {
  if (extension) {
    return extension.toUpperCase();
  }
  const first = formatName.split(',')[0]?.trim();
  return first ? first.toUpperCase() : 'UNKNOWN';
}

export function parseFrameRate(rate?: string): number | undefined {
  if (!rate || !rate.includes('/')) {
    const num = Number(rate);
    return Number.isFinite(num) && num > 0 ? Math.round(num * 1000) / 1000 : undefined;
  }
  const [numStr, denStr] = rate.split('/');
  const num = Number(numStr);
  const den = Number(denStr);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) {
    return undefined;
  }
  return Math.round((num / den) * 1000) / 1000;
}

function parseTagDurationSec(raw?: string): number | undefined {
  if (!raw) {
    return undefined;
  }
  const match = raw.trim().match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (!match) {
    return undefined;
  }
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total >= 0 ? total : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidStreamType(value: string): value is StreamType {
  return (
    value === 'video' ||
    value === 'audio' ||
    value === 'subtitle' ||
    value === 'data' ||
    value === 'attachment'
  );
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePositiveInt(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return undefined;
  }
  return Math.trunc(num);
}

function parseNonNegativeInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return undefined;
  }
  return Math.trunc(num);
}

function parseNonNegativeFloat(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return undefined;
  }
  return num;
}

function normalizeStringRecord(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (val !== undefined && val !== null) {
      out[key] = String(val);
    }
  }
  return out;
}

function normalizeNumberRecord(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) {
    return {};
  }
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw)) {
    const num = Number(val);
    if (Number.isFinite(num)) {
      out[key] = num;
    }
  }
  return out;
}
