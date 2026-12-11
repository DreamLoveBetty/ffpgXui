import type {
  JobMediaSource,
  JobSpec,
  MediaInfo,
  Preset,
  TimelineState
} from '@shared/types';

export const FALLBACK_FORMAT_PRESETS: Preset[] = [
  {
    id: 'preset-universal-mp4',
    name: '通用 MP4 高兼容 H.264',
    description: 'H.264 + AAC 通用封装，手机、微信、电视与浏览器全平台直接播放',
    category: 'platform',
    module: 'format-convert',
    badge: '推荐',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 21,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-douyin-vertical',
    name: '抖音 / 快手竖屏',
    description: '竖屏 1080×1920 · 60fps 高清流媒体，横屏素材自动安全黑边适配',
    category: 'platform',
    module: 'format-convert',
    badge: '1080×1920',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 20,
      width: 1080,
      height: 1920,
      fps: 60,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-bilibili-hq',
    name: 'B站高画质 1080p60',
    description: '1920×1080 · 60fps 高保真画质与 192k 立体声，保留暗部与运动细节',
    category: 'quality',
    module: 'format-convert',
    badge: '1080p60',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 18,
      width: 1920,
      height: 1080,
      fps: 60,
      audioBitrateKbps: 192,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-wechat-compact',
    name: '微信 / 小红书小体积压缩',
    description: '720p H.264 轻量化压缩，兼顾清晰度与快速上传分享',
    category: 'size',
    module: 'format-convert',
    badge: '小体积',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 27,
      width: 1280,
      height: 720,
      audioBitrateKbps: 96,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-hevc-compact',
    name: '高效 HEVC 省空间',
    description: 'H.265 / HEVC 编码，同画质下比 H.264 节省约 35% 存储空间',
    category: 'size',
    module: 'format-convert',
    badge: 'H.265',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'mp4',
      videoCodec: 'h265',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 24,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: true
    }
  },
  {
    id: 'preset-webm-vp9',
    name: '网页轻量 WebM VP9',
    description: 'VP9 + Opus 开源网页格式，适合博客嵌入与现代浏览器直接播放',
    category: 'platform',
    module: 'format-convert',
    badge: 'WebM',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'webm',
      videoCodec: 'vp9',
      audioCodec: 'opus',
      qualityMode: 'crf',
      crf: 30,
      audioBitrateKbps: 128,
      pixelFormat: 'yuv420p',
      preferHardwareAccel: false
    }
  },
  {
    id: 'preset-animated-gif',
    name: '高清动图 GIF',
    description: '640px · 15fps 双调色板优化 GIF 动图，适合微信表情与文档演示',
    category: 'platform',
    module: 'format-convert',
    badge: 'GIF',
    isBuiltIn: true,
    jobTemplate: {
      kind: 'format-convert',
      container: 'gif',
      videoCodec: 'none',
      audioCodec: 'none',
      width: 640,
      fps: 15,
      gifOptions: {
        fps: 15,
        width: 640,
        paletteMode: 'high-quality'
      }
    }
  }
];

export function splitDirAndName(filePath: string): { dir: string; name: string; sep: string } {
  const sep = filePath.includes('\\') && !filePath.includes('/') ? '\\' : '/';
  const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (lastSlash === -1) {
    return { dir: '', name: filePath, sep };
  }
  return {
    dir: filePath.slice(0, lastSlash),
    name: filePath.slice(lastSlash + 1),
    sep
  };
}

export function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

export function joinPath(dir: string, fileName: string): string {
  if (!dir) return fileName;
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  const cleanDir = dir.endsWith('/') || dir.endsWith('\\') ? dir.slice(0, -1) : dir;
  return `${cleanDir}${sep}${fileName}`;
}

export function suggestOutputFileName(baseName: string, container: string, suffix = '已处理'): string {
  const cleanStem = stripExtension(baseName.trim() || '未命名项目') || '未命名项目';
  return `${cleanStem}_${suffix}.${container}`;
}

export function suggestOutputPath(params: {
  primaryFilePath?: string | null;
  projectName?: string;
  defaultOutputDir?: string | null;
  container: string;
  suffix?: string;
  fileNameOverride?: string;
}): string {
  const { primaryFilePath, projectName, defaultOutputDir, container, suffix = '已处理', fileNameOverride } =
    params;

  let dir = defaultOutputDir?.trim() || '';
  let baseName = projectName || '未命名项目';

  if (primaryFilePath) {
    const parsed = splitDirAndName(primaryFilePath);
    if (!dir) {
      dir = parsed.dir;
    }
    baseName = parsed.name;
  }

  const rawName = fileNameOverride?.trim()
    ? fileNameOverride.trim()
    : suggestOutputFileName(baseName, container, suffix);

  const hasExt = /\.[a-zA-Z0-9]+$/.test(rawName);
  const finalName = hasExt ? rawName : `${rawName}.${container}`;

  return dir ? joinPath(dir, finalName) : finalName;
}

export function buildMediaSourcesMap(assets: MediaInfo[]): Record<string, JobMediaSource> {
  const map: Record<string, JobMediaSource> = {};
  for (const asset of assets) {
    map[asset.id] = {
      filePath: asset.filePath,
      durationSec: Math.max(0.05, asset.summary.durationSec || 0.1),
      ...(asset.summary.width > 0 ? { width: asset.summary.width } : {}),
      ...(asset.summary.height > 0 ? { height: asset.summary.height } : {}),
      hasAudio: asset.summary.hasAudio,
      hasVideo: asset.summary.hasVideo
    };
  }
  return map;
}

export function collectProtectedSources(
  timeline: TimelineState,
  assets: MediaInfo[],
  fallbackAsset?: MediaInfo | null
): { inputPaths: string[]; extraSourcePaths: string[] } {
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const inputSet = new Set<string>();
  const extraSet = new Set<string>();

  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      const asset = assetById.get(clip.mediaId);
      if (asset?.filePath) {
        inputSet.add(asset.filePath);
      }
      if (clip.watermark?.enabled && clip.watermark.type === 'image' && clip.watermark.imagePath) {
        extraSet.add(clip.watermark.imagePath);
      }
    }
  }

  if (inputSet.size === 0 && fallbackAsset?.filePath) {
    inputSet.add(fallbackAsset.filePath);
  }

  return {
    inputPaths: Array.from(inputSet),
    extraSourcePaths: Array.from(extraSet)
  };
}

export function resolvePresetDimensions(
  resolutionPreset: 'source' | '2160p' | '1080p' | '720p' | '1080x1920'
): { width?: number; height?: number } {
  switch (resolutionPreset) {
    case '2160p':
      return { width: 3840, height: 2160 };
    case '1080p':
      return { width: 1920, height: 1080 };
    case '720p':
      return { width: 1280, height: 720 };
    case '1080x1920':
      return { width: 1080, height: 1920 };
    case 'source':
    default:
      return {};
  }
}

export function createJobId(prefix = 'job'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export interface VideoEditExportOptions {
  timeline: TimelineState;
  assets: MediaInfo[];
  outputPath: string;
  container: 'mp4' | 'mov' | 'mkv' | 'webm';
  videoCodec: 'auto' | 'h264' | 'h265' | 'vp9' | 'av1';
  audioCodec: 'aac' | 'mp3' | 'opus';
  qualityMode: 'crf' | 'bitrate';
  crf: number;
  videoBitrateKbps?: number;
  width?: number;
  height?: number;
  fps?: number;
  preferHardwareAccel: boolean;
  presetId?: string;
}

export function buildVideoEditJobSpec(opts: VideoEditExportOptions): JobSpec {
  const mediaSources = buildMediaSourcesMap(opts.assets);
  const { inputPaths } = collectProtectedSources(opts.timeline, opts.assets, opts.assets[0] ?? null);

  return {
    id: createJobId('edit'),
    kind: 'video-edit',
    inputPaths,
    outputPath: opts.outputPath,
    overwriteAllowed: false,
    container: opts.container,
    videoCodec: opts.videoCodec,
    audioCodec: opts.audioCodec,
    preferHardwareAccel: opts.preferHardwareAccel,
    qualityMode: opts.qualityMode,
    crf: opts.qualityMode === 'crf' ? opts.crf : undefined,
    videoBitrateKbps: opts.qualityMode === 'bitrate' ? opts.videoBitrateKbps : undefined,
    audioBitrateKbps: 192,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    pixelFormat: 'yuv420p',
    mediaSources,
    timeline: opts.timeline,
    presetId: opts.presetId
  };
}

export interface FormatConvertExportOptions {
  sourceAsset: MediaInfo;
  assets: MediaInfo[];
  outputPath: string;
  presetId?: string;
  container: 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif';
  videoCodec: 'auto' | 'h264' | 'h265' | 'vp9' | 'av1' | 'copy' | 'none';
  audioCodec: 'aac' | 'mp3' | 'opus' | 'copy' | 'none';
  qualityMode: 'crf' | 'bitrate';
  crf: number;
  videoBitrateKbps: number;
  audioBitrateKbps?: number;
  width?: number;
  height?: number;
  fps?: number;
  preferHardwareAccel: boolean;
  trimEnabled?: boolean;
  trimStartSec?: number;
  trimEndSec?: number | null;
}

export function buildFormatConvertJobSpec(opts: FormatConvertExportOptions): JobSpec {
  const isGif = opts.container === 'gif';
  const trimValid =
    opts.trimEnabled &&
    opts.trimEndSec !== null &&
    opts.trimEndSec !== undefined &&
    opts.trimEndSec > (opts.trimStartSec ?? 0);

  return {
    id: createJobId('convert'),
    kind: 'format-convert',
    inputPaths: [opts.sourceAsset.filePath],
    outputPath: opts.outputPath,
    overwriteAllowed: false,
    container: opts.container,
    videoCodec: isGif ? 'none' : opts.videoCodec,
    audioCodec: isGif ? 'none' : opts.audioCodec,
    preferHardwareAccel: isGif ? false : opts.preferHardwareAccel,
    qualityMode: isGif ? undefined : opts.qualityMode,
    crf: !isGif && opts.qualityMode === 'crf' ? opts.crf : undefined,
    videoBitrateKbps: !isGif && opts.qualityMode === 'bitrate' ? opts.videoBitrateKbps : undefined,
    audioBitrateKbps: isGif ? undefined : opts.audioBitrateKbps ?? 128,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    pixelFormat: isGif ? undefined : 'yuv420p',
    mediaSources: buildMediaSourcesMap(opts.assets),
    ...(trimValid
      ? {
          trimStartSec: Math.max(0, opts.trimStartSec ?? 0),
          trimEndSec: opts.trimEndSec ?? undefined
        }
      : {}),
    ...(isGif
      ? {
          gifOptions: {
            startSec: opts.trimEnabled ? Math.max(0, opts.trimStartSec ?? 0) : undefined,
            durationSec: trimValid
              ? Math.max(0.2, (opts.trimEndSec ?? 0) - Math.max(0, opts.trimStartSec ?? 0))
              : undefined,
            fps: opts.fps ?? 15,
            width: opts.width ?? 640,
            paletteMode: 'high-quality' as const
          }
        }
      : {}),
    presetId: opts.presetId
  };
}

export function parseExtraArgs(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let hasToken = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken || current.length > 0) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (hasToken || current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export function estimateTargetSizeBitrates(
  durationSec: number,
  targetSizeMb: number,
  audioKbps = 128
): { totalKbps: number; videoKbps: number; isTooLow: boolean } {
  const safeDur = Math.max(0.5, durationSec || 4);
  const totalKbps = Math.round((targetSizeMb * 8 * 1024) / safeDur);
  const videoKbps = Math.max(0, totalKbps - audioKbps);
  return {
    totalKbps,
    videoKbps,
    isTooLow: videoKbps < 120
  };
}

export interface AudioProcessJobOptions {
  sourceAsset: MediaInfo;
  assets: MediaInfo[];
  outputPath: string;
  operation: 'extract' | 'mute' | 'replace' | 'mix-bgm' | 'normalize' | 'fade';
  outputFormat: 'mp3' | 'aac' | 'wav' | 'flac';
  bgmPath?: string;
  originalVolume: number;
  bgmVolume: number;
  gainDb: number;
  loudnorm: boolean;
  fadeInSec: number;
  fadeOutSec: number;
  extraArgs?: string[];
}

export function buildAudioProcessJobSpec(opts: AudioProcessJobOptions): JobSpec {
  const isExtract = opts.operation === 'extract';
  const isMute = opts.operation === 'mute';
  const container: JobSpec['container'] = isExtract
    ? opts.outputFormat
    : opts.sourceAsset.extension === 'mov' || opts.sourceAsset.extension === 'mkv'
      ? (opts.sourceAsset.extension as 'mov' | 'mkv')
      : 'mp4';

  const audioCodec: JobSpec['audioCodec'] = isMute
    ? 'none'
    : isExtract
      ? opts.outputFormat === 'wav'
        ? 'pcm_s16le'
        : opts.outputFormat
      : 'aac';

  return {
    id: createJobId('audio'),
    kind: 'audio-process',
    inputPaths: [opts.sourceAsset.filePath],
    outputPath: opts.outputPath,
    overwriteAllowed: false,
    container,
    videoCodec: isExtract ? 'none' : 'copy',
    audioCodec,
    audioBitrateKbps: isExtract && opts.outputFormat === 'mp3' ? 192 : 128,
    mediaSources: buildMediaSourcesMap(opts.assets),
    audioOptions: {
      operation: opts.operation,
      outputFormat: opts.outputFormat,
      ...(opts.bgmPath ? { bgmPath: opts.bgmPath } : {}),
      originalVolume: opts.originalVolume,
      bgmVolume: opts.bgmVolume,
      gainDb: opts.gainDb,
      loudnorm: opts.loudnorm,
      fadeInSec: opts.fadeInSec,
      fadeOutSec: opts.fadeOutSec,
      durationSec: opts.sourceAsset.summary.durationSec || undefined
    },
    ...(opts.extraArgs && opts.extraArgs.length > 0 ? { advancedExtraArgs: opts.extraArgs } : {})
  };
}

export interface SubtitleJobOptions {
  sourceAsset: MediaInfo;
  assets: MediaInfo[];
  outputPath: string;
  mode: 'burn-in' | 'soft-mux';
  subtitlePath: string;
  fontSize: number;
  fontColor: string;
  position: 'bottom' | 'top';
  container?: 'mp4' | 'mkv';
  preferHardwareAccel?: boolean;
  extraArgs?: string[];
}

export function buildSubtitleJobSpec(opts: SubtitleJobOptions): JobSpec {
  const container = opts.container ?? (opts.mode === 'soft-mux' && opts.sourceAsset.extension === 'mkv' ? 'mkv' : 'mp4');
  return {
    id: createJobId('sub'),
    kind: 'subtitle',
    inputPaths: [opts.sourceAsset.filePath],
    outputPath: opts.outputPath,
    overwriteAllowed: false,
    container,
    videoCodec: opts.mode === 'soft-mux' ? 'copy' : 'h264',
    audioCodec: opts.mode === 'soft-mux' ? 'copy' : 'aac',
    preferHardwareAccel: opts.mode === 'burn-in' ? opts.preferHardwareAccel ?? true : false,
    pixelFormat: opts.mode === 'burn-in' ? 'yuv420p' : undefined,
    mediaSources: buildMediaSourcesMap(opts.assets),
    subtitleOptions: {
      mode: opts.mode,
      subtitlePath: opts.subtitlePath,
      fontSize: opts.fontSize,
      fontColor: opts.fontColor,
      position: opts.position
    },
    ...(opts.extraArgs && opts.extraArgs.length > 0 ? { advancedExtraArgs: opts.extraArgs } : {})
  };
}

export interface TargetSizeJobOptions {
  sourceAsset: MediaInfo;
  assets: MediaInfo[];
  outputPath: string;
  targetSizeMb: number;
  preferHardwareAccel?: boolean;
  extraArgs?: string[];
}

export function buildTargetSizeJobSpec(opts: TargetSizeJobOptions): JobSpec {
  return {
    id: createJobId('size'),
    kind: 'target-size',
    inputPaths: [opts.sourceAsset.filePath],
    outputPath: opts.outputPath,
    overwriteAllowed: false,
    container: 'mp4',
    videoCodec: 'h264',
    audioCodec: 'aac',
    qualityMode: 'target-size',
    targetSizeMb: opts.targetSizeMb,
    audioBitrateKbps: 128,
    pixelFormat: 'yuv420p',
    preferHardwareAccel: opts.preferHardwareAccel ?? false,
    mediaSources: buildMediaSourcesMap(opts.assets),
    ...(opts.extraArgs && opts.extraArgs.length > 0 ? { advancedExtraArgs: opts.extraArgs } : {})
  };
}

export interface FrameExtractJobOptions {
  sourceAsset: MediaInfo;
  assets: MediaInfo[];
  mode: 'keyframes' | 'interval' | 'single';
  intervalSec: number;
  timestampSec: number;
  imageFormat: 'png' | 'jpg' | 'webp';
  outputDir: string;
  extraArgs?: string[];
}

export function buildFrameExtractJobSpec(opts: FrameExtractJobOptions): JobSpec {
  const stem = stripExtension(opts.sourceAsset.fileName) || 'frame';
  const desiredPath =
    opts.mode === 'single'
      ? joinPath(opts.outputDir, `${stem}_frame.${opts.imageFormat}`)
      : joinPath(opts.outputDir, `${stem}_frames`);

  return {
    id: createJobId('frame'),
    kind: 'frame-extract',
    inputPaths: [opts.sourceAsset.filePath],
    outputPath: desiredPath,
    overwriteAllowed: false,
    videoCodec: 'none',
    audioCodec: 'none',
    mediaSources: buildMediaSourcesMap(opts.assets),
    frameExtractOptions: {
      mode: opts.mode,
      ...(opts.mode === 'interval' ? { intervalSec: Math.max(0.2, opts.intervalSec) } : {}),
      ...(opts.mode === 'single' ? { timestampSec: Math.max(0, opts.timestampSec) } : {}),
      imageFormat: opts.imageFormat,
      outputDir: opts.outputDir
    },
    ...(opts.extraArgs && opts.extraArgs.length > 0 ? { advancedExtraArgs: opts.extraArgs } : {})
  };
}

export interface GifJobOptions {
  sourceAsset: MediaInfo;
  assets: MediaInfo[];
  outputPath: string;
  startSec?: number;
  durationSec?: number;
  fps: number;
  width: number;
  paletteMode: 'high-quality' | 'fast';
  extraArgs?: string[];
}

export function buildGifJobSpec(opts: GifJobOptions): JobSpec {
  return {
    id: createJobId('gif'),
    kind: 'gif',
    inputPaths: [opts.sourceAsset.filePath],
    outputPath: opts.outputPath,
    overwriteAllowed: false,
    container: 'gif',
    videoCodec: 'none',
    audioCodec: 'none',
    mediaSources: buildMediaSourcesMap(opts.assets),
    gifOptions: {
      ...(opts.startSec !== undefined && opts.startSec > 0 ? { startSec: opts.startSec } : {}),
      ...(opts.durationSec !== undefined && opts.durationSec > 0
        ? { durationSec: opts.durationSec }
        : {}),
      fps: opts.fps,
      width: opts.width,
      paletteMode: opts.paletteMode
    },
    ...(opts.extraArgs && opts.extraArgs.length > 0 ? { advancedExtraArgs: opts.extraArgs } : {})
  };
}

export interface BatchConvertTemplate {
  presetId?: string;
  container: 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif';
  videoCodec: 'auto' | 'h264' | 'h265' | 'vp9' | 'av1' | 'copy' | 'none';
  audioCodec: 'aac' | 'mp3' | 'opus' | 'copy' | 'none';
  crf: number;
  width?: number;
  height?: number;
  fps?: number;
  preferHardwareAccel: boolean;
  outputDir: string | null;
}

export interface BatchEditTemplate {
  scale: number;
  rotationDeg: 0 | 90 | 180 | 270;
  speed: number;
  brightness: number;
  contrast: number;
  saturation: number;
  muteAudio: boolean;
  volume: number;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkPosition: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
  container: 'mp4' | 'mov' | 'mkv';
  preferHardwareAccel: boolean;
  outputDir: string | null;
}

export function buildBatchConvertSpecs(
  items: MediaInfo[],
  tpl: BatchConvertTemplate
): JobSpec[] {
  const mediaSources = buildMediaSourcesMap(items);
  return items.map((item) => {
    const outPath = suggestOutputPath({
      primaryFilePath: item.filePath,
      defaultOutputDir: tpl.outputDir,
      container: tpl.container,
      suffix: '批量转换'
    });
    return buildFormatConvertJobSpec({
      sourceAsset: item,
      assets: items,
      outputPath: outPath,
      presetId: tpl.presetId,
      container: tpl.container,
      videoCodec: tpl.videoCodec,
      audioCodec: tpl.audioCodec,
      qualityMode: 'crf',
      crf: tpl.crf,
      videoBitrateKbps: 6000,
      width: tpl.width,
      height: tpl.height,
      fps: tpl.fps,
      preferHardwareAccel: tpl.preferHardwareAccel
    });
  }).map((spec) => ({ ...spec, mediaSources }));
}

export function buildBatchEditSpecs(
  items: MediaInfo[],
  tpl: BatchEditTemplate
): JobSpec[] {
  const mediaSources = buildMediaSourcesMap(items);
  return items.map((item, idx) => {
    const outPath = suggestOutputPath({
      primaryFilePath: item.filePath,
      defaultOutputDir: tpl.outputDir,
      container: tpl.container,
      suffix: '批量编辑'
    });
    const dur = Math.max(0.2, item.summary.durationSec || 4);
    const clipId = `batch_clip_${idx}_${item.id}`;
    const vClip = {
      id: clipId,
      mediaId: item.id,
      trackId: 'v1',
      trackType: 'video' as const,
      label: item.fileName,
      sourceInSec: 0,
      sourceOutSec: dur,
      timelineStartSec: 0,
      speed: tpl.speed,
      volume: tpl.volume,
      muted: tpl.muteAudio,
      fadeInSec: 0,
      fadeOutSec: 0,
      transform: {
        scale: tpl.scale,
        uniformScale: true,
        scaleX: tpl.scale,
        scaleY: tpl.scale,
        rotationDeg: tpl.rotationDeg,
        flipH: false,
        flipV: false
      },
      color: {
        brightness: tpl.brightness,
        contrast: tpl.contrast,
        saturation: tpl.saturation
      },
      watermark: {
        enabled: tpl.watermarkEnabled && tpl.watermarkText.trim().length > 0,
        type: 'text' as const,
        text: tpl.watermarkText,
        fontSize: 24,
        fontColor: '#FFFFFF',
        position: tpl.watermarkPosition,
        opacity: 0.85,
        marginPx: 24
      }
    };

    const timeline: TimelineState = {
      projectName: `批量编辑_${item.fileName}`,
      durationSec: Number((dur / Math.max(0.25, tpl.speed)).toFixed(3)),
      playheadSec: 0,
      zoomLevel: 1,
      selectedClipId: clipId,
      tracks: [
        {
          id: 'v1',
          type: 'video',
          name: 'V1 视频轨',
          colorToken: 'dark',
          muted: false,
          locked: false,
          clips: [vClip]
        }
      ]
    };

    return {
      id: createJobId(`bedit_${idx}`),
      kind: 'video-edit',
      inputPaths: [item.filePath],
      outputPath: outPath,
      overwriteAllowed: false,
      container: tpl.container,
      videoCodec: 'auto',
      audioCodec: tpl.muteAudio ? 'none' : 'aac',
      preferHardwareAccel: tpl.preferHardwareAccel,
      qualityMode: 'crf',
      crf: 21,
      pixelFormat: 'yuv420p',
      mediaSources,
      timeline
    };
  });
}
