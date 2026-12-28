import { z } from 'zod';
import type {
  AppSettings,
  BatchTaskState,
  ErrorInfo,
  HwAccelCapabilities,
  JobMediaSource,
  JobSpec,
  MediaInfo,
  Preset,
  ProjectFileV1,
  ProxyState,
  StreamInfo,
  SubtitleCue,
  SubtitleParseResponse,
  TimelineState,
  TrackClip
} from './types';

export const WorkspaceModuleIdSchema = z.enum([
  'video-info',
  'video-edit',
  'format-convert',
  'audio-process',
  'advanced',
  'batch-edit',
  'batch-convert',
  'online-download'
]);

export const DownloadPlatformSchema = z.enum([
  'youtube',
  'x',
  'bilibili',
  'xiaohongshu',
  'douyin',
  'tiktok',
  'other'
]);

export const DownloadQualityPresetSchema = z.enum([
  'best',
  '2160p',
  '1080p',
  '720p',
  '480p',
  'audio-mp3',
  'audio-m4a'
]);

export const DownloadProxyModeSchema = z.enum(['system', 'custom', 'direct']);

export const ErrorInfoSchema: z.ZodType<ErrorInfo> = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  suggestion: z.string().optional(),
  rawStderr: z.string().optional(),
  recoverable: z.boolean().optional()
});

export const HwAccelCapabilitiesSchema: z.ZodType<HwAccelCapabilities> = z.object({
  checkedAt: z.string(),
  probeDurationMs: z.number().nonnegative(),
  platform: z.string(),
  arch: z.string(),
  availableEncoders: z.array(z.string()),
  preferredH264Encoder: z.string(),
  preferredHevcEncoder: z.string(),
  hardwareAvailable: z.boolean(),
  activeBackend: z.enum(['videotoolbox', 'nvenc', 'qsv', 'amf', 'software']),
  summaryLabel: z.string(),
  notes: z.string().optional()
});

export const StreamInfoSchema: z.ZodType<StreamInfo> = z.object({
  index: z.number().int().nonnegative(),
  codecType: z.enum(['video', 'audio', 'subtitle', 'data', 'attachment']),
  codecName: z.string(),
  codecLongName: z.string().optional(),
  profile: z.string().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  codedWidth: z.number().int().positive().optional(),
  codedHeight: z.number().int().positive().optional(),
  displayAspectRatio: z.string().optional(),
  sampleAspectRatio: z.string().optional(),
  pixelFormat: z.string().optional(),
  colorSpace: z.string().optional(),
  colorTransfer: z.string().optional(),
  colorPrimaries: z.string().optional(),
  fieldOrder: z.string().optional(),
  avgFrameRate: z.string().optional(),
  rFrameRate: z.string().optional(),
  fps: z.number().nonnegative().optional(),
  bitRate: z.number().nonnegative().optional(),
  sampleRate: z.number().int().positive().optional(),
  channels: z.number().int().positive().optional(),
  channelLayout: z.string().optional(),
  bitsPerSample: z.number().int().nonnegative().optional(),
  durationSec: z.number().nonnegative().optional(),
  nbFrames: z.number().int().nonnegative().optional(),
  language: z.string().optional(),
  title: z.string().optional(),
  isDefault: z.boolean().optional(),
  tags: z.record(z.string(), z.string()).optional(),
  disposition: z.record(z.string(), z.number()).optional(),
  raw: z.record(z.string(), z.unknown()).optional()
});

export const ProxyStateSchema: z.ZodType<ProxyState> = z.object({
  mediaId: z.string().min(1),
  sourcePath: z.string().min(1),
  status: z.enum(['not_needed', 'pending', 'transcoding', 'ready', 'failed', 'cancelled']),
  progress: z.number().min(0).max(100),
  proxyPath: z.string().optional(),
  streamUrl: z.string().optional(),
  sizeBytes: z.number().nonnegative().optional(),
  updatedAt: z.string(),
  error: ErrorInfoSchema.optional()
});

export const MediaInfoSchema: z.ZodType<MediaInfo> = z.object({
  id: z.string().min(1),
  filePath: z.string().min(1),
  fileName: z.string().min(1),
  extension: z.string(),
  mediaKind: z.enum(['video', 'audio', 'image']),
  format: z.object({
    formatName: z.string(),
    formatLongName: z.string(),
    durationSec: z.number().nonnegative(),
    sizeBytes: z.number().nonnegative(),
    bitRate: z.number().nonnegative(),
    nbStreams: z.number().int().nonnegative(),
    tags: z.record(z.string(), z.string())
  }),
  streams: z.array(StreamInfoSchema),
  chapters: z.array(
    z.object({
      id: z.number().int(),
      startSec: z.number().nonnegative(),
      endSec: z.number().nonnegative(),
      title: z.string().optional(),
      tags: z.record(z.string(), z.string()).optional()
    })
  ),
  primaryVideo: StreamInfoSchema.optional(),
  primaryAudio: StreamInfoSchema.optional(),
  summary: z.object({
    container: z.string(),
    videoCodec: z.string(),
    resolution: z.string(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative(),
    fps: z.number().nonnegative(),
    audioCodec: z.string(),
    audioChannels: z.number().int().nonnegative(),
    sampleRate: z.number().int().nonnegative(),
    bitRateBps: z.number().nonnegative(),
    durationSec: z.number().nonnegative(),
    sizeBytes: z.number().nonnegative(),
    hasVideo: z.boolean(),
    hasAudio: z.boolean(),
    subtitleCount: z.number().int().nonnegative()
  }),
  playability: z.object({
    isNativePlayable: z.boolean(),
    requiresProxy: z.boolean(),
    reasons: z.array(z.string()),
    recommendedStrategy: z.enum(['direct', 'proxy'])
  }),
  streamUrl: z.string(),
  thumbnailUrl: z.string().optional(),
  proxy: ProxyStateSchema.optional(),
  rawFfprobe: z.record(z.string(), z.unknown()),
  probedAt: z.string()
});

export const TransformSettingsSchema = z.object({
  scale: z.number().min(0.1).max(4),
  uniformScale: z.boolean(),
  scaleX: z.number().min(0.1).max(4),
  scaleY: z.number().min(0.1).max(4),
  rotationDeg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  flipH: z.boolean(),
  flipV: z.boolean(),
  crop: z
    .object({
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      width: z.number().positive(),
      height: z.number().positive()
    })
    .optional()
});

export const ColorAdjustmentSettingsSchema = z.object({
  brightness: z.number().min(-1).max(1),
  contrast: z.number().min(0).max(3),
  saturation: z.number().min(0).max(3)
});

export const WatermarkSettingsSchema = z.object({
  enabled: z.boolean(),
  type: z.enum(['text', 'image']),
  text: z.string().optional(),
  fontSize: z.number().positive().optional(),
  fontColor: z.string().optional(),
  imagePath: z.string().optional(),
  position: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center']),
  opacity: z.number().min(0).max(1),
  marginPx: z.number().nonnegative()
});

export const TrackClipSchema: z.ZodType<TrackClip> = z.object({
  id: z.string().min(1),
  mediaId: z.string().min(1),
  trackId: z.string().min(1),
  trackType: z.enum(['video', 'audio']),
  label: z.string(),
  sourceInSec: z.number().nonnegative(),
  sourceOutSec: z.number().nonnegative(),
  timelineStartSec: z.number().nonnegative(),
  speed: z.number().min(0.25).max(8),
  volume: z.number().min(0).max(4),
  muted: z.boolean(),
  fadeInSec: z.number().nonnegative(),
  fadeOutSec: z.number().nonnegative(),
  transform: TransformSettingsSchema.optional(),
  color: ColorAdjustmentSettingsSchema.optional(),
  watermark: WatermarkSettingsSchema.optional()
});

export const TimelineStateSchema: z.ZodType<TimelineState> = z.object({
  projectName: z.string().min(1),
  durationSec: z.number().nonnegative(),
  playheadSec: z.number().nonnegative(),
  zoomLevel: z.number().positive(),
  selectedClipId: z.string().nullable(),
  tracks: z.array(
    z.object({
      id: z.string().min(1),
      type: z.enum(['video', 'audio']),
      name: z.string(),
      colorToken: z.enum(['dark', 'blue', 'orange']).optional(),
      muted: z.boolean(),
      locked: z.boolean(),
      clips: z.array(TrackClipSchema)
    })
  )
});

export const JobMediaSourceSchema: z.ZodType<JobMediaSource> = z.object({
  filePath: z.string().min(1),
  durationSec: z.number().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  hasAudio: z.boolean(),
  hasVideo: z.boolean()
});

export const JobSpecSchema: z.ZodType<JobSpec> = z.object({
  id: z.string().min(1),
  kind: z.enum([
    'video-edit',
    'format-convert',
    'audio-process',
    'subtitle',
    'target-size',
    'frame-extract',
    'gif'
  ]),
  inputPaths: z.array(z.string().min(1)).min(1),
  outputPath: z.string().min(1),
  overwriteAllowed: z.literal(false).optional(),
  container: z
    .enum(['mp4', 'mov', 'mkv', 'webm', 'gif', 'mp3', 'aac', 'wav', 'flac'])
    .optional(),
  videoCodec: z.enum(['auto', 'h264', 'h265', 'vp9', 'av1', 'copy', 'none']).optional(),
  audioCodec: z.enum(['aac', 'mp3', 'opus', 'flac', 'pcm_s16le', 'copy', 'none']).optional(),
  preferHardwareAccel: z.boolean().optional(),
  forcedVideoEncoder: z.string().min(1).optional(),
  qualityMode: z.enum(['crf', 'bitrate', 'target-size']).optional(),
  crf: z.number().min(0).max(51).optional(),
  videoBitrateKbps: z.number().positive().optional(),
  audioBitrateKbps: z.number().positive().optional(),
  targetSizeMb: z.number().positive().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  fps: z.number().positive().optional(),
  pixelFormat: z.string().optional(),
  mediaSources: z.record(z.string(), JobMediaSourceSchema).optional(),
  timeline: TimelineStateSchema.optional(),
  trimStartSec: z.number().nonnegative().optional(),
  trimEndSec: z.number().nonnegative().optional(),
  speed: z.number().min(0.25).max(8).optional(),
  transform: TransformSettingsSchema.optional(),
  color: ColorAdjustmentSettingsSchema.optional(),
  watermark: WatermarkSettingsSchema.optional(),
  audioOptions: z
    .object({
      operation: z.enum(['extract', 'mute', 'replace', 'mix-bgm', 'normalize', 'fade']),
      outputFormat: z.enum(['mp3', 'aac', 'wav', 'flac']).optional(),
      bgmPath: z.string().optional(),
      originalVolume: z.number().min(0).max(4).optional(),
      bgmVolume: z.number().min(0).max(4).optional(),
      gainDb: z.number().min(-40).max(40).optional(),
      loudnorm: z.boolean().optional(),
      fadeInSec: z.number().nonnegative().optional(),
      fadeOutSec: z.number().nonnegative().optional(),
      durationSec: z.number().nonnegative().optional()
    })
    .optional(),
  subtitleOptions: z
    .object({
      mode: z.enum(['burn-in', 'soft-mux']),
      subtitlePath: z.string().min(1),
      fontSize: z.number().positive().optional(),
      fontColor: z.string().optional(),
      position: z.enum(['bottom', 'top']).optional()
    })
    .optional(),
  frameExtractOptions: z
    .object({
      mode: z.enum(['keyframes', 'interval', 'single']),
      intervalSec: z.number().positive().optional(),
      timestampSec: z.number().nonnegative().optional(),
      imageFormat: z.enum(['png', 'jpg', 'webp']),
      outputDir: z.string().min(1)
    })
    .optional(),
  gifOptions: z
    .object({
      startSec: z.number().nonnegative().optional(),
      durationSec: z.number().positive().optional(),
      fps: z.number().min(1).max(60),
      width: z.number().int().positive(),
      paletteMode: z.enum(['high-quality', 'fast'])
    })
    .optional(),
  advancedExtraArgs: z.array(z.string()).optional(),
  presetId: z.string().optional()
});

export const PresetSchema: z.ZodType<Preset> = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  category: z.enum(['platform', 'quality', 'size', 'audio', 'custom']),
  module: WorkspaceModuleIdSchema,
  badge: z.string().optional(),
  isBuiltIn: z.boolean(),
  jobTemplate: z.record(z.string(), z.unknown()) as z.ZodType<Partial<JobSpec>>,
  createdAt: z.string().optional()
});

export const ProjectFileV1Schema: z.ZodType<ProjectFileV1> = z.object({
  schemaVersion: z.literal(1),
  appVersion: z.string(),
  name: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  activeModule: WorkspaceModuleIdSchema,
  assets: z.array(
    z.object({
      id: z.string().min(1),
      filePath: z.string().min(1),
      fileName: z.string().min(1),
      mediaKind: z.enum(['video', 'audio', 'image']),
      durationSec: z.number().nonnegative(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      sizeBytes: z.number().nonnegative()
    })
  ),
  timeline: TimelineStateSchema,
  moduleParams: z.record(z.string(), z.unknown()),
  exportDefaults: z.record(z.string(), z.unknown()).optional() as z.ZodType<
    Partial<JobSpec> | undefined
  >
});

export const BatchTaskStateSchema: z.ZodType<BatchTaskState> = z.object({
  batchId: z.string().min(1),
  mode: z.enum(['batch-edit', 'batch-convert']),
  status: z.enum(['idle', 'running', 'completed', 'cancelled', 'partial_failed']),
  concurrency: z.number().int().min(1).max(4),
  totalCount: z.number().int().nonnegative(),
  completedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  cancelledCount: z.number().int().nonnegative(),
  runningCount: z.number().int().nonnegative(),
  items: z.array(
    z.object({
      id: z.string().min(1),
      sourcePath: z.string().min(1),
      fileName: z.string().min(1),
      outputPath: z.string().min(1),
      outputPaths: z.array(z.string()).optional(),
      jobSpec: JobSpecSchema.optional(),
      status: z.enum(['pending', 'running', 'completed', 'failed', 'cancelled']),
      progress: z.number().min(0).max(100),
      speed: z.string().optional(),
      elapsedMs: z.number().nonnegative().optional(),
      error: ErrorInfoSchema.optional(),
      usedFallbackSoftware: z.boolean().optional(),
      notice: z.string().optional()
    })
  ),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional()
});

export const AppSettingsSchema = z.object({
  customFfmpegPath: z.string().nullable(),
  customFfprobePath: z.string().nullable(),
  defaultOutputDir: z.string().nullable(),
  batchConcurrency: z.number().int().min(1).max(4),
  proxyCacheQuotaMb: z.number().int().min(256).max(65536),
  enableHwAccel: z.boolean(),
  autoProxyForNonNative: z.boolean(),
  showAdvancedCommandPanel: z.boolean(),
  recentProjects: z.array(z.string()),
  customYtDlpPath: z.string().nullable(),
  customJsRuntimePath: z.string().nullable(),
  defaultDownloadDir: z.string().nullable(),
  downloadConcurrency: z.number().int().min(1).max(4),
  downloadProxyMode: DownloadProxyModeSchema,
  downloadProxyUrl: z.string().nullable(),
  downloadSubfolderByPlatform: z.boolean()
}) satisfies z.ZodType<AppSettings>;

export const AppSettingsPatchSchema = AppSettingsSchema.partial() satisfies z.ZodType<
  Partial<AppSettings>
>;

export const SubtitleCueSchema: z.ZodType<SubtitleCue> = z.object({
  index: z.number().int().nonnegative(),
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative(),
  text: z.string()
});

export const SubtitleParseResponseSchema: z.ZodType<SubtitleParseResponse> = z.object({
  filePath: z.string().min(1),
  format: z.string().min(1),
  cues: z.array(SubtitleCueSchema),
  totalCount: z.number().int().nonnegative(),
  firstCueStartSec: z.number().nonnegative().nullable(),
  lastCueEndSec: z.number().nonnegative().nullable()
});

export const AddSiteBookmarkInputSchema = z.object({
  rawInput: z.string().trim().min(1),
  title: z.string().trim().max(300).optional(),
  author: z.string().trim().max(160).optional(),
  durationSec: z.number().nonnegative().optional(),
  resolution: z.string().trim().max(40).optional(),
  downloadedPath: z.string().trim().min(1).optional(),
  sourceThumbnailPath: z.string().trim().min(1).optional(),
  remoteThumbnailUrl: z.string().trim().min(1).optional()
});

export const RenameBookmarkFolderSchema = z.object({
  siteKey: z.string().trim().min(1).max(160),
  siteName: z.string().trim().min(1).max(80),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
});

export const InlineBrowserBoundsSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite(),
  height: z.number().finite(),
  visible: z.boolean()
});
