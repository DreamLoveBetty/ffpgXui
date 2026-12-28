/**
 * Shared domain types for ffpgXui main, preload, and renderer processes.
 */

export type WorkspaceModuleId =
  | 'video-info'
  | 'video-edit'
  | 'format-convert'
  | 'audio-process'
  | 'advanced'
  | 'batch-edit'
  | 'batch-convert'
  | 'online-download';

export interface ErrorInfo {
  code: string;
  /** Consumer-friendly Chinese explanation of what went wrong. */
  message: string;
  /** Actionable Chinese next-step suggestion for non-technical users. */
  suggestion?: string;
  /** Raw technical details / FFmpeg stderr for optional inspection. */
  rawStderr?: string;
  recoverable?: boolean;
}

export type BinaryResolutionSource = 'custom' | 'bundled' | 'path' | 'missing';

export interface BinaryStatus {
  resolved: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  ffmpegVersion: string | null;
  ffprobeVersion: string | null;
  ffmpegSource: BinaryResolutionSource;
  ffprobeSource: BinaryResolutionSource;
  error?: ErrorInfo;
}

export type HwEncoderKind = 'videotoolbox' | 'nvenc' | 'qsv' | 'amf' | 'software';

export interface HwAccelCapabilities {
  checkedAt: string;
  probeDurationMs: number;
  platform: string;
  arch: string;
  availableEncoders: string[];
  preferredH264Encoder: string;
  preferredHevcEncoder: string;
  hardwareAvailable: boolean;
  activeBackend: HwEncoderKind;
  summaryLabel: string;
  notes?: string;
}

export type StreamType = 'video' | 'audio' | 'subtitle' | 'data' | 'attachment';

export interface StreamInfo {
  index: number;
  codecType: StreamType;
  codecName: string;
  codecLongName?: string;
  profile?: string;
  width?: number;
  height?: number;
  codedWidth?: number;
  codedHeight?: number;
  displayAspectRatio?: string;
  sampleAspectRatio?: string;
  pixelFormat?: string;
  colorSpace?: string;
  colorTransfer?: string;
  colorPrimaries?: string;
  fieldOrder?: string;
  avgFrameRate?: string;
  rFrameRate?: string;
  fps?: number;
  bitRate?: number;
  sampleRate?: number;
  channels?: number;
  channelLayout?: string;
  bitsPerSample?: number;
  durationSec?: number;
  nbFrames?: number;
  language?: string;
  title?: string;
  isDefault?: boolean;
  tags?: Record<string, string>;
  disposition?: Record<string, number>;
  raw?: Record<string, unknown>;
}

export interface ChapterInfo {
  id: number;
  startSec: number;
  endSec: number;
  title?: string;
  tags?: Record<string, string>;
}

export interface MediaFormatInfo {
  formatName: string;
  formatLongName: string;
  durationSec: number;
  sizeBytes: number;
  bitRate: number;
  nbStreams: number;
  tags: Record<string, string>;
}

export interface NativePlayability {
  isNativePlayable: boolean;
  requiresProxy: boolean;
  reasons: string[];
  recommendedStrategy: 'direct' | 'proxy';
}

export type ProxyStatus =
  | 'not_needed'
  | 'pending'
  | 'transcoding'
  | 'ready'
  | 'failed'
  | 'cancelled';

export interface ProxyState {
  mediaId: string;
  sourcePath: string;
  status: ProxyStatus;
  progress: number;
  proxyPath?: string;
  streamUrl?: string;
  sizeBytes?: number;
  updatedAt: string;
  error?: ErrorInfo;
}

export interface MediaSummary {
  container: string;
  videoCodec: string;
  resolution: string;
  width: number;
  height: number;
  fps: number;
  audioCodec: string;
  audioChannels: number;
  sampleRate: number;
  bitRateBps: number;
  durationSec: number;
  sizeBytes: number;
  hasVideo: boolean;
  hasAudio: boolean;
  subtitleCount: number;
}

export interface MediaInfo {
  id: string;
  filePath: string;
  fileName: string;
  extension: string;
  mediaKind: 'video' | 'audio' | 'image';
  format: MediaFormatInfo;
  streams: StreamInfo[];
  chapters: ChapterInfo[];
  primaryVideo?: StreamInfo;
  primaryAudio?: StreamInfo;
  summary: MediaSummary;
  playability: NativePlayability;
  streamUrl: string;
  thumbnailUrl?: string;
  proxy?: ProxyState;
  rawFfprobe: Record<string, unknown>;
  probedAt: string;
}

export interface ThumbnailFrame {
  timestampSec: number;
  url: string;
  width: number;
  height: number;
}

export interface ThumbnailStripRequest {
  mediaId: string;
  filePath: string;
  count?: number;
  width?: number;
  height?: number;
}

export interface ThumbnailStripResult {
  mediaId: string;
  frames: ThumbnailFrame[];
  coverUrl?: string;
  cached: boolean;
}

export interface WaveformRequest {
  mediaId: string;
  filePath: string;
  buckets?: number;
  streamIndex?: number;
}

export interface WaveformResult {
  mediaId: string;
  peaks: number[];
  durationSec: number;
  sampleRate: number;
  channels: number;
  cached: boolean;
}

export interface TransformSettings {
  scale: number;
  uniformScale: boolean;
  scaleX: number;
  scaleY: number;
  rotationDeg: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  crop?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface ColorAdjustmentSettings {
  brightness: number;
  contrast: number;
  saturation: number;
}

export interface WatermarkSettings {
  enabled: boolean;
  type: 'text' | 'image';
  text?: string;
  fontSize?: number;
  fontColor?: string;
  imagePath?: string;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
  opacity: number;
  marginPx: number;
}

export interface TrackClip {
  id: string;
  mediaId: string;
  trackId: string;
  trackType: 'video' | 'audio';
  label: string;
  sourceInSec: number;
  sourceOutSec: number;
  timelineStartSec: number;
  speed: number;
  volume: number;
  muted: boolean;
  fadeInSec: number;
  fadeOutSec: number;
  transform?: TransformSettings;
  color?: ColorAdjustmentSettings;
  watermark?: WatermarkSettings;
}

export interface TimelineTrack {
  id: string;
  type: 'video' | 'audio';
  name: string;
  colorToken?: 'dark' | 'blue' | 'orange';
  muted: boolean;
  locked: boolean;
  clips: TrackClip[];
}

export interface TimelineState {
  projectName: string;
  durationSec: number;
  playheadSec: number;
  zoomLevel: number;
  selectedClipId: string | null;
  tracks: TimelineTrack[];
}

export type JobKind =
  | 'video-edit'
  | 'format-convert'
  | 'audio-process'
  | 'subtitle'
  | 'target-size'
  | 'frame-extract'
  | 'gif';

export interface JobMediaSource {
  filePath: string;
  durationSec: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  hasVideo: boolean;
}

export interface JobSpec {
  id: string;
  kind: JobKind;
  inputPaths: string[];
  outputPath: string;
  overwriteAllowed?: false;
  container?: 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif' | 'mp3' | 'aac' | 'wav' | 'flac';
  videoCodec?: 'auto' | 'h264' | 'h265' | 'vp9' | 'av1' | 'copy' | 'none';
  audioCodec?: 'aac' | 'mp3' | 'opus' | 'flac' | 'pcm_s16le' | 'copy' | 'none';
  preferHardwareAccel?: boolean;
  forcedVideoEncoder?: string;
  qualityMode?: 'crf' | 'bitrate' | 'target-size';
  crf?: number;
  videoBitrateKbps?: number;
  audioBitrateKbps?: number;
  targetSizeMb?: number;
  width?: number;
  height?: number;
  fps?: number;
  pixelFormat?: string;
  mediaSources?: Record<string, JobMediaSource>;
  timeline?: TimelineState;
  trimStartSec?: number;
  trimEndSec?: number;
  speed?: number;
  transform?: TransformSettings;
  color?: ColorAdjustmentSettings;
  watermark?: WatermarkSettings;
  audioOptions?: {
    operation: 'extract' | 'mute' | 'replace' | 'mix-bgm' | 'normalize' | 'fade';
    outputFormat?: 'mp3' | 'aac' | 'wav' | 'flac';
    bgmPath?: string;
    originalVolume?: number;
    bgmVolume?: number;
    gainDb?: number;
    loudnorm?: boolean;
    fadeInSec?: number;
    fadeOutSec?: number;
    durationSec?: number;
  };
  subtitleOptions?: {
    mode: 'burn-in' | 'soft-mux';
    subtitlePath: string;
    fontSize?: number;
    fontColor?: string;
    position?: 'bottom' | 'top';
  };
  frameExtractOptions?: {
    mode: 'keyframes' | 'interval' | 'single';
    intervalSec?: number;
    timestampSec?: number;
    imageFormat: 'png' | 'jpg' | 'webp';
    outputDir: string;
  };
  gifOptions?: {
    startSec?: number;
    durationSec?: number;
    fps: number;
    width: number;
    paletteMode: 'high-quality' | 'fast';
  };
  advancedExtraArgs?: string[];
  presetId?: string;
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  category: 'platform' | 'quality' | 'size' | 'audio' | 'custom';
  module: WorkspaceModuleId;
  badge?: string;
  isBuiltIn: boolean;
  jobTemplate: Partial<JobSpec>;
  createdAt?: string;
}

export interface ProjectAssetRef {
  id: string;
  filePath: string;
  fileName: string;
  mediaKind: 'video' | 'audio' | 'image';
  durationSec: number;
  width?: number;
  height?: number;
  sizeBytes: number;
}

export interface ProjectFileV1 {
  schemaVersion: 1;
  appVersion: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  activeModule: WorkspaceModuleId;
  assets: ProjectAssetRef[];
  timeline: TimelineState;
  moduleParams: Record<string, unknown>;
  exportDefaults?: Partial<JobSpec>;
}

export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface JobProgressEvent {
  jobId: string;
  status: JobStatus;
  progress: number;
  fps?: number;
  speed?: string;
  outTimeSec?: number;
  durationSec?: number;
  etaSec?: number;
  usedFallbackSoftware?: boolean;
  notice?: string;
  outputPath?: string;
  outputPaths?: string[];
  error?: ErrorInfo;
}

export interface BatchTaskItem {
  id: string;
  sourcePath: string;
  fileName: string;
  outputPath: string;
  outputPaths?: string[];
  jobSpec?: JobSpec;
  status: JobStatus;
  progress: number;
  speed?: string;
  elapsedMs?: number;
  error?: ErrorInfo;
  usedFallbackSoftware?: boolean;
  notice?: string;
}

export interface BatchTaskState {
  batchId: string;
  mode: 'batch-edit' | 'batch-convert';
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'partial_failed';
  concurrency: number;
  totalCount: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  runningCount: number;
  items: BatchTaskItem[];
  startedAt?: string;
  finishedAt?: string;
}

export interface CacheStats {
  cacheDir: string;
  proxyCacheDir: string;
  thumbnailCacheDir: string;
  totalBytes: number;
  proxyBytes: number;
  thumbnailBytes: number;
  quotaBytes: number;
  fileCount: number;
}

export type DownloadPlatform =
  | 'youtube'
  | 'x'
  | 'bilibili'
  | 'xiaohongshu'
  | 'douyin'
  | 'tiktok'
  | 'other';

export type DownloadPlatformFilter = 'all' | DownloadPlatform;

export type DownloadQualityPreset =
  | 'best'
  | '2160p'
  | '1080p'
  | '720p'
  | '480p'
  | 'audio-mp3'
  | 'audio-m4a';

export type DownloadTaskStatus =
  | 'probing'
  | 'queued'
  | 'downloading'
  | 'merging'
  | 'completed'
  | 'failed'
  | 'auth_required'
  | 'cancelled';

export type DownloadBinarySource = 'custom' | 'user-updated' | 'bundled' | 'path' | 'missing';

export type DownloadProxyMode = 'system' | 'custom' | 'direct';

export type JsRuntimeKind = 'deno' | 'node' | 'quickjs' | 'none';

export interface DownloadEngineStatus {
  resolved: boolean;
  ytDlpPath: string | null;
  ytDlpVersion: string | null;
  ytDlpSource: DownloadBinarySource;
  jsRuntimeKind: JsRuntimeKind;
  jsRuntimePath: string | null;
  jsRuntimeVersion: string | null;
  jsRuntimeSource: DownloadBinarySource;
  ffmpegPath: string | null;
  ffmpegReady: boolean;
  alreadyUpToDate?: boolean;
  error?: ErrorInfo;
}

export type YtDlpUpdatePhase =
  | 'checking'
  | 'up-to-date'
  | 'downloading'
  | 'verifying'
  | 'completed'
  | 'error';

export interface YtDlpUpdateProgress {
  phase: YtDlpUpdatePhase;
  channel: 'stable' | 'nightly';
  percent?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message: string;
}

export interface PlatformAuthState {
  platform: DownloadPlatform;
  loggedIn: boolean;
  authSource: 'none' | 'session' | 'cookies-file';
  cookieCount: number;
  cookiesFilePath?: string | null;
  updatedAt?: string;
}

export interface DownloadFormatOption {
  formatId: string;
  label: string;
  height?: number;
  fps?: number;
  ext: string;
  filesizeBytes?: number;
  requiresLogin?: boolean;
  isAudioOnly?: boolean;
}

export interface DownloadProbeResult {
  inputUrl: string;
  normalizedUrl: string;
  platform: DownloadPlatform;
  siteName?: string;
  extractorKey: string;
  title: string;
  author?: string;
  durationSec?: number;
  thumbnailUrl?: string;
  maxHeight?: number;
  formats: DownloadFormatOption[];
  usedAuth: boolean;
  needsLoginForHd?: boolean;
  hdLoginHint?: string;
  isPlaylist?: boolean;
  playlistCount?: number;
}

export interface DownloadTaskRecord {
  id: string;
  platform: DownloadPlatform;
  siteName?: string;
  sourceUrl: string;
  normalizedUrl: string;
  title: string;
  author?: string;
  durationSec?: number;
  resolution?: string;
  qualityPreset: DownloadQualityPreset;
  formatId?: string;
  audioOnly: boolean;
  downloadSubtitles: boolean;
  thumbnailUrl?: string;
  thumbnailPath?: string;
  outputDir: string;
  outputPath?: string;
  fileSizeBytes?: number;
  status: DownloadTaskStatus;
  progress: number;
  speedText?: string;
  etaText?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  usedAuth: boolean;
  needsLoginForHd?: boolean;
  hdLoginHint?: string;
  notice?: string;
  error?: ErrorInfo;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface DownloadStartRequest {
  rawInput: string;
  qualityPreset: DownloadQualityPreset;
  formatId?: string;
  downloadSubtitles?: boolean;
  outputRootDir?: string | null;
  subfolderByPlatform?: boolean;
  platformHint?: DownloadPlatform;
  siteNameHint?: string;
}

export interface DownloadProgressPayload {
  tasks: DownloadTaskRecord[];
  updatedTask?: DownloadTaskRecord;
}

export interface SiteBookmarkPage {
  id: string;
  url: string;
  normalizedUrl: string;
  title: string;
  author?: string;
  durationSec?: number;
  resolution?: string;
  isHomePage?: boolean;
  downloadedPath?: string;
  thumbnailUrl?: string;
  thumbnailPath?: string;
  remoteThumbnailUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SiteBookmarkFolder {
  siteKey: string;
  siteName: string;
  domain: string;
  homeUrl: string;
  platform: DownloadPlatform;
  color: string;
  badgeText: string;
  pages: SiteBookmarkPage[];
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SiteBookmarksSnapshot {
  folders: SiteBookmarkFolder[];
  mutedPromptSiteKeys: string[];
}

export interface AddSiteBookmarkInput {
  rawInput: string;
  title?: string;
  author?: string;
  durationSec?: number;
  resolution?: string;
  downloadedPath?: string;
  sourceThumbnailPath?: string;
  remoteThumbnailUrl?: string;
}

export interface AddSiteBookmarkResult {
  snapshot: SiteBookmarksSnapshot;
  folder: SiteBookmarkFolder;
  page?: SiteBookmarkPage;
  createdFolder: boolean;
}

export interface InlineBrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}

export interface InlineBrowserState {
  isOpen: boolean;
  visible: boolean;
  url: string;
  title: string;
  siteKey: string | null;
  siteName: string | null;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  blockedPopupCount: number;
  errorText?: string | null;
}

export interface AppSettings {
  customFfmpegPath: string | null;
  customFfprobePath: string | null;
  defaultOutputDir: string | null;
  batchConcurrency: number;
  proxyCacheQuotaMb: number;
  enableHwAccel: boolean;
  autoProxyForNonNative: boolean;
  showAdvancedCommandPanel: boolean;
  recentProjects: string[];
  customYtDlpPath: string | null;
  customJsRuntimePath: string | null;
  defaultDownloadDir: string | null;
  downloadConcurrency: number;
  downloadProxyMode: DownloadProxyMode;
  downloadProxyUrl: string | null;
  downloadSubfolderByPlatform: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  customFfmpegPath: null,
  customFfprobePath: null,
  defaultOutputDir: null,
  batchConcurrency: 2,
  proxyCacheQuotaMb: 4096,
  enableHwAccel: true,
  autoProxyForNonNative: true,
  showAdvancedCommandPanel: false,
  recentProjects: [],
  customYtDlpPath: null,
  customJsRuntimePath: null,
  defaultDownloadDir: null,
  downloadConcurrency: 2,
  downloadProxyMode: 'system',
  downloadProxyUrl: null,
  downloadSubfolderByPlatform: true
};

export const SUPPORTED_VIDEO_EXTENSIONS = [
  'mp4',
  'mov',
  'mkv',
  'webm',
  'avi',
  'm4v',
  'flv',
  'ts',
  'mts',
  'm2ts',
  'wmv',
  'mpg',
  'mpeg',
  '3gp'
] as const;

export const SUPPORTED_AUDIO_EXTENSIONS = [
  'mp3',
  'aac',
  'm4a',
  'wav',
  'flac',
  'ogg',
  'opus',
  'wma',
  'aiff'
] as const;

export const SUPPORTED_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'bmp'] as const;

export const SUPPORTED_SUBTITLE_EXTENSIONS = ['srt', 'ass', 'ssa', 'vtt'] as const;

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface SubtitleParseResponse {
  filePath: string;
  format: string;
  cues: SubtitleCue[];
  totalCount: number;
  firstCueStartSec: number | null;
  lastCueEndSec: number | null;
}

export type HotUpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'shell-upgrade-required'
  | 'downloading'
  | 'ready-to-restart'
  | 'error';

export interface HotUpdateManifest {
  schemaVersion: 1;
  version: string;
  minShellVersion: string;
  publishedAt: string;
  bundleFile: string;
  bundleUrl: string;
  sha256: string;
  sizeBytes: number;
  releaseUrl: string;
  notes?: string;
}

export interface HotUpdateStatus {
  phase: HotUpdatePhase;
  currentVersion: string;
  shellVersion: string;
  isHotLoaded: boolean;
  availableVersion?: string;
  minShellVersion?: string;
  bundleSizeBytes?: number;
  releaseNotes?: string;
  releaseUrl?: string;
  downloadProgress?: number;
  checkedAt?: string;
  lastRollbackNotice?: string;
  error?: ErrorInfo;
}
