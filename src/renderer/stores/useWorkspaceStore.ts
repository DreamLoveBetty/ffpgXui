import { create } from 'zustand';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BatchTaskState,
  type BinaryStatus,
  type CacheStats,
  type ColorAdjustmentSettings,
  type HotUpdateStatus,
  type HwAccelCapabilities,
  type JobProgressEvent,
  type JobSpec,
  type MediaInfo,
  type Preset,
  type ProjectAssetRef,
  type ProjectFileV1,
  type ProxyState,
  type SubtitleCue,
  type ThumbnailStripResult,
  type TimelineState,
  type TimelineTrack,
  type TrackClip,
  type TransformSettings,
  type WaveformResult,
  type WatermarkSettings,
  type WorkspaceModuleId
} from '@shared/types';
import {
  buildBatchConvertSpecs,
  buildBatchEditSpecs,
  FALLBACK_FORMAT_PRESETS,
  type BatchConvertTemplate,
  type BatchEditTemplate
} from '@renderer/utils/jobSpecBuilder';

export type AssetSortMode = 'order' | 'asc' | 'desc';

export interface ToastMessage {
  id: number;
  type: 'info' | 'success' | 'error';
  title: string;
  detail?: string;
}

export interface FormatConvertConfig {
  presetId: string;
  container: 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif';
  videoCodec: 'auto' | 'h264' | 'h265' | 'vp9' | 'av1' | 'copy' | 'none';
  audioCodec: 'aac' | 'mp3' | 'opus' | 'copy' | 'none';
  resolutionPreset: 'source' | '2160p' | '1080p' | '720p' | '1080x1920';
  fps: 'source' | '24' | '30' | '60';
  qualityMode: 'crf' | 'bitrate';
  crf: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  preferHardwareAccel: boolean;
  showAdvancedCommand: boolean;
  trimEnabled: boolean;
  trimStartSec: number;
  trimEndSec: number | null;
  outputDir: string | null;
  outputFileName: string;
}

export interface AudioProcessConfig {
  operation: 'extract' | 'mute' | 'replace' | 'mix-bgm' | 'normalize' | 'fade';
  outputFormat: 'mp3' | 'aac' | 'wav' | 'flac';
  gainDb: number;
  loudnorm: boolean;
  fadeInSec: number;
  fadeOutSec: number;
  bgmAssetId: string | null;
  bgmPath: string;
  muteOriginal: boolean;
  originalVolume: number;
  bgmVolume: number;
  outputDir: string | null;
  showAdvancedCommand: boolean;
}

export interface AdvancedModuleConfig {
  subTab: 'subtitle' | 'target-size' | 'frame-extract' | 'gif';
  subtitleMode: 'burn-in' | 'soft-mux';
  subtitlePath: string;
  subtitleFontSize: number;
  subtitleColor: string;
  subtitlePosition: 'bottom' | 'top';
  subtitleContainer: 'mp4' | 'mkv';
  targetSizeMb: number;
  frameMode: 'keyframes' | 'interval' | 'single';
  frameIntervalSec: number;
  frameTimestampSec: number;
  frameFormat: 'png' | 'jpg' | 'webp';
  frameOutputDir: string | null;
  gifStartSec: number;
  gifDurationSec: number;
  gifFps: number;
  gifWidth: number;
  gifPaletteMode: 'high-quality' | 'fast';
  outputDir: string | null;
  showProfessionalMode: boolean;
  customExtraArgs: string;
}

export interface BatchQueueConfig {
  concurrency: number;
  selectedPresetId: string;
  outputDir: string | null;
  convertTemplate: BatchConvertTemplate;
  editTemplate: BatchEditTemplate;
}

export interface PendingProjectLoad {
  filePath: string;
  project: ProjectFileV1;
  missingAssets: Array<{ assetId: string; filePath: string; fileName: string }>;
}

export interface SubtitlePreviewState {
  filePath: string;
  format: string;
  cues: SubtitleCue[];
  firstCueStartSec: number | null;
  lastCueEndSec: number | null;
  loading: boolean;
  error: string | null;
  showPreviewOverlay: boolean;
  showStyleFallbackWhenIdle: boolean;
}

export function createInitialSubtitlePreviewState(): SubtitlePreviewState {
  return {
    filePath: '',
    format: '',
    cues: [],
    firstCueStartSec: null,
    lastCueEndSec: null,
    loading: false,
    error: null,
    showPreviewOverlay: true,
    showStyleFallbackWhenIdle: true
  };
}

export const DEFAULT_TRANSFORM: TransformSettings = {
  scale: 1,
  uniformScale: true,
  scaleX: 1,
  scaleY: 1,
  rotationDeg: 0,
  flipH: false,
  flipV: false
};

export const DEFAULT_COLOR_ADJUSTMENT: ColorAdjustmentSettings = {
  brightness: 0,
  contrast: 1,
  saturation: 1
};

export const DEFAULT_WATERMARK: WatermarkSettings = {
  enabled: false,
  type: 'text',
  text: 'ffpgXui',
  fontSize: 24,
  fontColor: '#FFFFFF',
  position: 'bottom-right',
  opacity: 0.85,
  marginPx: 24
};

function createInitialTracks(): TimelineTrack[] {
  return [
    {
      id: 'v1',
      type: 'video',
      name: 'V1 视频轨',
      colorToken: 'dark',
      muted: false,
      locked: false,
      clips: []
    },
    {
      id: 'a1',
      type: 'audio',
      name: 'A1 原声轨',
      colorToken: 'blue',
      muted: false,
      locked: false,
      clips: []
    },
    {
      id: 'a2',
      type: 'audio',
      name: 'A2 配乐轨',
      colorToken: 'orange',
      muted: false,
      locked: false,
      clips: []
    }
  ];
}

function computeTimelineDuration(tracks: TimelineTrack[]): number {
  let maxEnd = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      const dur = Math.max(0.1, (clip.sourceOutSec - clip.sourceInSec) / Math.max(0.25, clip.speed));
      maxEnd = Math.max(maxEnd, clip.timelineStartSec + dur);
    }
  }
  return Number(maxEnd.toFixed(3));
}

function repackV1Tracks(tracks: TimelineTrack[]): TimelineTrack[] {
  return tracks.map((track) => {
    if (track.id !== 'v1') return track;
    let cursor = 0;
    const packedClips = track.clips.map((clip) => {
      const updated: TrackClip = {
        ...clip,
        timelineStartSec: Number(cursor.toFixed(3))
      };
      const dur = Math.max(0.1, (clip.sourceOutSec - clip.sourceInSec) / Math.max(0.25, clip.speed));
      cursor += dur;
      return updated;
    });
    return { ...track, clips: packedClips };
  });
}

function makeClipId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

const PROXY_STATUS_RANK: Record<ProxyState['status'], number> = {
  not_needed: 0,
  pending: 1,
  transcoding: 2,
  cancelled: 3,
  failed: 4,
  ready: 5
};

export function mergeProxyState(
  existing: ProxyState | undefined,
  incoming: ProxyState | undefined
): ProxyState | undefined {
  if (!existing) return incoming;
  if (!incoming) return existing;

  const existingRank = PROXY_STATUS_RANK[existing.status] ?? 0;
  const incomingRank = PROXY_STATUS_RANK[incoming.status] ?? 0;

  if (incomingRank > existingRank) {
    return incoming;
  }
  if (incomingRank < existingRank) {
    return existing;
  }

  if (incoming.progress > existing.progress) {
    return incoming;
  }
  if (incoming.progress < existing.progress) {
    return existing;
  }

  const existingTime = Date.parse(existing.updatedAt);
  const incomingTime = Date.parse(incoming.updatedAt);
  if (Number.isFinite(existingTime) && Number.isFinite(incomingTime)) {
    return incomingTime >= existingTime ? incoming : existing;
  }
  return incoming;
}

let proxyUnsubscribe: (() => void) | null = null;
let jobProgressUnsubscribe: (() => void) | null = null;
let batchProgressUnsubscribe: (() => void) | null = null;
let openSettingsUnsubscribe: (() => void) | null = null;
let updaterStatusUnsubscribe: (() => void) | null = null;
let toastSeq = 0;
let subtitlePreviewRequestSeq = 0;

export interface WorkspaceStoreState {
  activeModule: WorkspaceModuleId;
  lastBatchMode: 'batch-edit' | 'batch-convert';
  inspectorTab: 'video' | 'adjustment' | 'audio';
  assets: MediaInfo[];
  selectedAssetId: string | null;
  assetSortMode: AssetSortMode;
  assetThumbnails: Record<string, ThumbnailStripResult>;
  assetWaveforms: Record<string, WaveformResult>;
  proxyStates: Record<string, ProxyState>;
  timeline: TimelineState;
  playback: {
    isPlaying: boolean;
    currentTimeSec: number;
    durationSec: number;
    volume: number;
    muted: boolean;
  };
  settings: AppSettings;
  binaryStatus: BinaryStatus | null;
  hwAccel: HwAccelCapabilities | null;
  cacheStats: CacheStats | null;
  platformInfo: { platform: string; arch: string } | null;
  appVersion: string;
  updateStatus: HotUpdateStatus | null;
  presets: Preset[];
  activeJob: JobProgressEvent | null;
  isSubmittingJob: boolean;
  batchQueueAssets: MediaInfo[];
  batchState: BatchTaskState | null;
  isStartingBatch: boolean;
  currentProjectPath: string | null;
  pendingProjectLoad: PendingProjectLoad | null;
  isSettingsOpen: boolean;
  isExportOpen: boolean;
  isImporting: boolean;
  toast: ToastMessage | null;
  formatConvert: FormatConvertConfig;
  audioProcess: AudioProcessConfig;
  advanced: AdvancedModuleConfig;
  batchConfig: BatchQueueConfig;
  subtitlePreview: SubtitlePreviewState;
  seekRequest: { timeSec: number; seq: number } | null;

  setActiveModule: (module: WorkspaceModuleId) => void;
  setInspectorTab: (tab: 'video' | 'adjustment' | 'audio') => void;
  setProjectName: (name: string) => void;
  toggleAssetSort: () => void;
  setSettingsOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  showToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: () => void;
  seekToTime: (sec: number) => void;
  loadSubtitlePreview: (
    filePath: string,
    options?: { autoSeekToFirstCue?: boolean }
  ) => Promise<void>;
  updateSubtitlePreviewPrefs: (
    patch: Partial<Pick<SubtitlePreviewState, 'showPreviewOverlay' | 'showStyleFallbackWhenIdle'>>
  ) => void;

  initApp: () => Promise<void>;
  openImportDialog: () => Promise<void>;
  importFilePaths: (filePaths: string[]) => Promise<void>;
  selectAsset: (mediaId: string) => void;
  removeAsset: (mediaId: string) => void;
  fetchMediaVisuals: (media: MediaInfo) => Promise<void>;
  updateProxyState: (state: ProxyState) => void;
  exportMediaInfoJson: (media: MediaInfo) => Promise<void>;

  addMediaToTimeline: (
    media: MediaInfo,
    targetTrackId?: 'v1' | 'a1' | 'a2',
    options?: { focus?: boolean }
  ) => void;
  selectClip: (clipId: string | null) => void;
  setPlayhead: (sec: number) => void;
  setTimelineZoom: (zoom: number) => void;
  setPlaybackState: (patch: Partial<WorkspaceStoreState['playback']>) => void;
  updateClip: (clipId: string, updater: (clip: TrackClip) => TrackClip) => void;
  updateClipTransform: (clipId: string, patch: Partial<TransformSettings>) => void;
  updateClipColor: (clipId: string, patch: Partial<ColorAdjustmentSettings>) => void;
  updateClipWatermark: (clipId: string, patch: Partial<WatermarkSettings>) => void;
  resetClipProperties: (clipId: string) => void;
  splitSelectedClipAtPlayhead: () => void;
  duplicateSelectedClip: () => void;
  deleteSelectedClip: () => void;
  moveSelectedClip: (direction: 'left' | 'right') => void;
  moveClipTimelineStart: (clipId: string, nextStartSec: number) => void;
  toggleTrackMute: (trackId: string) => void;
  trimClipEdge: (clipId: string, edge: 'start' | 'end', newDurationDeltaSec: number) => void;
  setClipTrimRange: (clipId: string, nextSourceInSec: number, nextSourceOutSec: number) => boolean;

  startJobExecution: (spec: JobSpec) => Promise<{ ok: boolean; jobId?: string; safeOutputPath?: string }>;
  cancelActiveJob: () => Promise<void>;
  clearActiveJob: () => void;
  applyPresetToFormatConvert: (preset: Preset) => void;
  saveCustomPreset: (input: {
    name: string;
    description: string;
    module: WorkspaceModuleId;
    jobTemplate: Partial<JobSpec>;
  }) => Promise<boolean>;
  deleteCustomPreset: (presetId: string) => Promise<void>;

  addFilesToBatchQueue: (filePaths: string[]) => Promise<void>;
  openBatchImportDialog: () => Promise<void>;
  importAssetsToBatchQueue: () => void;
  removeBatchQueueAsset: (mediaId: string) => void;
  clearBatchQueue: () => void;
  applyPresetToBatchConvert: (preset: Preset) => void;
  startBatchQueue: () => Promise<void>;
  cancelBatchQueue: () => Promise<void>;
  cancelBatchItem: (itemId: string) => Promise<void>;
  retryBatchFailed: () => Promise<void>;

  saveProjectFile: () => Promise<void>;
  openProjectFile: (filePath?: string) => Promise<void>;
  relinkMissingAsset: (assetId: string, newFilePath: string) => void;
  confirmRestorePendingProject: (skipMissing?: boolean) => Promise<void>;
  cancelPendingProjectLoad: () => void;

  updateSettings: (patch: Partial<AppSettings>) => Promise<boolean>;
  validateFfmpegPaths: (ffmpegPath: string | null, ffprobePath: string | null) => Promise<boolean>;
  refreshHwAccel: () => Promise<void>;
  clearCache: (scope?: 'all' | 'proxy' | 'thumbnails') => Promise<void>;

  checkAppUpdate: () => Promise<void>;
  downloadAppUpdate: () => Promise<void>;
  restartAppToApplyUpdate: () => Promise<void>;
  openUpdateReleasePage: (url?: string) => Promise<void>;

  updateFormatConvert: (patch: Partial<FormatConvertConfig>) => void;
  updateAudioProcess: (patch: Partial<AudioProcessConfig>) => void;
  updateAdvancedConfig: (patch: Partial<AdvancedModuleConfig>) => void;
  updateBatchConfig: (patch: Partial<BatchQueueConfig>) => void;
}

const AUDIO_EXTENSION_RE = /\.(mp3|aac|wav|flac|m4a|ogg|opus|wma)$/i;

function buildBatchPlaceholderMediaInfo(
  filePath: string,
  errorMessage: string,
  index: number
): MediaInfo {
  const parts = filePath.split(/[/\\]/);
  const fileName = parts[parts.length - 1] || filePath;
  const dotIdx = fileName.lastIndexOf('.');
  const extension = dotIdx >= 0 ? fileName.slice(dotIdx + 1).toLowerCase() : 'mp4';
  const mediaKind = AUDIO_EXTENSION_RE.test(fileName) ? 'audio' : 'video';
  const normalizedSlug = filePath.replace(/[^a-zA-Z0-9]/g, '_').slice(-40);

  return {
    id: `batch_placeholder_${normalizedSlug}_${Date.now()}_${index}`,
    filePath,
    fileName,
    extension,
    mediaKind,
    format: {
      formatName: extension || 'unknown',
      formatLongName: '待转码探测文件',
      durationSec: 0,
      sizeBytes: 0,
      bitRate: 0,
      nbStreams: 0,
      tags: {}
    },
    streams: [],
    chapters: [],
    summary: {
      container: (extension || 'UNKNOWN').toUpperCase(),
      videoCodec: mediaKind === 'audio' ? '无视频轨' : '待检测',
      resolution: '-',
      width: 0,
      height: 0,
      fps: 0,
      audioCodec: '待检测',
      audioChannels: 0,
      sampleRate: 0,
      bitRateBps: 0,
      durationSec: 0,
      sizeBytes: 0,
      hasVideo: mediaKind === 'video',
      hasAudio: true,
      subtitleCount: 0
    },
    playability: {
      isNativePlayable: false,
      requiresProxy: false,
      reasons: [errorMessage],
      recommendedStrategy: 'direct'
    },
    streamUrl: '',
    rawFfprobe: { format: {}, streams: [] },
    probedAt: new Date().toISOString()
  };
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  activeModule: 'video-edit',
  lastBatchMode: 'batch-convert',
  inspectorTab: 'video',
  assets: [],
  selectedAssetId: null,
  assetSortMode: 'order',
  assetThumbnails: {},
  assetWaveforms: {},
  proxyStates: {},
  timeline: {
    projectName: '未命名视频项目',
    durationSec: 0,
    playheadSec: 0,
    zoomLevel: 1,
    selectedClipId: null,
    tracks: createInitialTracks()
  },
  playback: {
    isPlaying: false,
    currentTimeSec: 0,
    durationSec: 0,
    volume: 1,
    muted: false
  },
  settings: DEFAULT_APP_SETTINGS,
  binaryStatus: null,
  hwAccel: null,
  cacheStats: null,
  platformInfo: null,
  appVersion: '0.1.2',
  updateStatus: null,
  presets: FALLBACK_FORMAT_PRESETS,
  activeJob: null,
  isSubmittingJob: false,
  batchQueueAssets: [],
  batchState: null,
  isStartingBatch: false,
  currentProjectPath: null,
  pendingProjectLoad: null,
  isSettingsOpen: false,
  isExportOpen: false,
  isImporting: false,
  toast: null,
  subtitlePreview: createInitialSubtitlePreviewState(),
  seekRequest: null,
  formatConvert: {
    presetId: 'preset-universal-mp4',
    container: 'mp4',
    videoCodec: 'h264',
    audioCodec: 'aac',
    resolutionPreset: 'source',
    fps: 'source',
    qualityMode: 'crf',
    crf: 21,
    videoBitrateKbps: 6000,
    audioBitrateKbps: 128,
    preferHardwareAccel: true,
    showAdvancedCommand: false,
    trimEnabled: false,
    trimStartSec: 0,
    trimEndSec: null,
    outputDir: null,
    outputFileName: ''
  },
  audioProcess: {
    operation: 'extract',
    outputFormat: 'mp3',
    gainDb: 0,
    loudnorm: true,
    fadeInSec: 0.5,
    fadeOutSec: 1.0,
    bgmAssetId: null,
    bgmPath: '',
    muteOriginal: false,
    originalVolume: 1,
    bgmVolume: 0.35,
    outputDir: null,
    showAdvancedCommand: false
  },
  advanced: {
    subTab: 'subtitle',
    subtitleMode: 'burn-in',
    subtitlePath: '',
    subtitleFontSize: 28,
    subtitleColor: '#FFFFFF',
    subtitlePosition: 'bottom',
    subtitleContainer: 'mp4',
    targetSizeMb: 20,
    frameMode: 'interval',
    frameIntervalSec: 2,
    frameTimestampSec: 0,
    frameFormat: 'png',
    frameOutputDir: null,
    gifStartSec: 0,
    gifDurationSec: 4,
    gifFps: 15,
    gifWidth: 640,
    gifPaletteMode: 'high-quality',
    outputDir: null,
    showProfessionalMode: false,
    customExtraArgs: ''
  },
  batchConfig: {
    concurrency: 2,
    selectedPresetId: 'preset-universal-mp4',
    outputDir: null,
    convertTemplate: {
      presetId: 'preset-universal-mp4',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      crf: 21,
      preferHardwareAccel: true,
      outputDir: null
    },
    editTemplate: {
      scale: 1,
      rotationDeg: 0,
      speed: 1,
      brightness: 0,
      contrast: 1,
      saturation: 1,
      muteAudio: false,
      volume: 1,
      watermarkEnabled: false,
      watermarkText: 'ffpgXui',
      watermarkPosition: 'bottom-right',
      container: 'mp4',
      preferHardwareAccel: true,
      outputDir: null
    }
  },

  setActiveModule: (module) =>
    set((state) => ({
      activeModule: module,
      lastBatchMode:
        module === 'batch-edit' || module === 'batch-convert' ? module : state.lastBatchMode
    })),

  setInspectorTab: (tab) => set({ inspectorTab: tab }),

  setProjectName: (name) =>
    set((state) => ({
      timeline: {
        ...state.timeline,
        projectName: name.trim() || '未命名视频项目'
      }
    })),

  toggleAssetSort: () =>
    set((state) => ({
      assetSortMode:
        state.assetSortMode === 'order'
          ? 'asc'
          : state.assetSortMode === 'asc'
            ? 'desc'
            : 'order'
    })),

  setSettingsOpen: (open) => set({ isSettingsOpen: open }),

  setExportOpen: (open) => set({ isExportOpen: open }),

  showToast: (toast) => {
    toastSeq += 1;
    const id = toastSeq;
    set({ toast: { ...toast, id } });
  },

  dismissToast: () => set({ toast: null }),

  initApp: async () => {
    const api = window.ffpgx;
    if (!api) return;

    if (proxyUnsubscribe) {
      proxyUnsubscribe();
      proxyUnsubscribe = null;
    }
    if (typeof api.media?.onProxyProgress === 'function') {
      proxyUnsubscribe = api.media.onProxyProgress((proxyState) => {
        get().updateProxyState(proxyState);
      });
    }

    if (jobProgressUnsubscribe) {
      jobProgressUnsubscribe();
      jobProgressUnsubscribe = null;
    }
    if (typeof api.job?.onProgress === 'function') {
      jobProgressUnsubscribe = api.job.onProgress((event) => {
        const current = get();
        // Ignore progress events from batch queue items or already-dismissed/unrelated jobs
        if (!current.activeJob?.jobId || current.activeJob.jobId !== event.jobId) {
          return;
        }
        set({ activeJob: event });

        const { isExportOpen, activeModule } = get();
        const isJobCardVisible =
          isExportOpen ||
          activeModule === 'format-convert' ||
          activeModule === 'audio-process' ||
          activeModule === 'advanced';
        if (!isJobCardVisible) {
          if (event.status === 'completed') {
            get().showToast({
              type: 'success',
              title: event.usedFallbackSoftware ? '已自动切换兼容模式完成导出' : '视频导出完成',
              detail: event.outputPath
            });
          } else if (event.status === 'failed' && event.error) {
            get().showToast({
              type: 'error',
              title: '导出失败',
              detail: event.error.message
            });
          }
        }
      });
    }

    if (batchProgressUnsubscribe) {
      batchProgressUnsubscribe();
      batchProgressUnsubscribe = null;
    }
    if (typeof api.batch?.onProgress === 'function') {
      batchProgressUnsubscribe = api.batch.onProgress((batchState) => {
        set({ batchState });
      });
    }

    if (openSettingsUnsubscribe) {
      openSettingsUnsubscribe();
      openSettingsUnsubscribe = null;
    }
    if (typeof api.app?.onOpenSettings === 'function') {
      openSettingsUnsubscribe = api.app.onOpenSettings(() => {
        set({ isSettingsOpen: true });
      });
    }

    if (updaterStatusUnsubscribe) {
      updaterStatusUnsubscribe();
      updaterStatusUnsubscribe = null;
    }
    if (typeof api.updater?.onStatus === 'function') {
      updaterStatusUnsubscribe = api.updater.onStatus((updateStatus) => {
        set({ updateStatus });
      });
    }

    const [versionRes, platformRes, settingsRes, binaryRes, hwRes, cacheRes, presetsRes, updateRes] =
      await Promise.all([
        api.app.getVersion().catch(() => '0.1.2'),
        api.app.getPlatform().catch(() => ({ platform: 'darwin', arch: 'arm64' })),
        api.settings.get().catch(() => null),
        api.settings.getBinaryStatus().catch(() => null),
        api.settings.detectHwAccel(false).catch(() => null),
        api.settings.getCacheStats().catch(() => null),
        api.project?.listPresets ? api.project.listPresets().catch(() => null) : Promise.resolve(null),
        api.updater?.getStatus ? api.updater.getStatus().catch(() => null) : Promise.resolve(null)
      ]);

    set((state) => ({
      appVersion: typeof versionRes === 'string' ? versionRes : state.appVersion,
      platformInfo: platformRes ?? state.platformInfo,
      settings: settingsRes && settingsRes.ok ? settingsRes.data : state.settings,
      binaryStatus: binaryRes && binaryRes.ok ? binaryRes.data : state.binaryStatus,
      hwAccel: hwRes && hwRes.ok ? hwRes.data : state.hwAccel,
      cacheStats: cacheRes && cacheRes.ok ? cacheRes.data : state.cacheStats,
      presets:
        presetsRes && presetsRes.ok && presetsRes.data.length > 0 ? presetsRes.data : state.presets,
      updateStatus: updateRes && updateRes.ok ? updateRes.data : state.updateStatus,
      batchConfig:
        settingsRes && settingsRes.ok
          ? { ...state.batchConfig, concurrency: settingsRes.data.batchConcurrency }
          : state.batchConfig
    }));

    if (updateRes && updateRes.ok && updateRes.data.lastRollbackNotice) {
      get().showToast({
        type: 'info',
        title: '已自动回滚异常热更新',
        detail: updateRes.data.lastRollbackNotice
      });
    }
  },

  openImportDialog: async () => {
    const api = window.ffpgx;
    if (!api) return;
    const res = await api.dialog.openFiles({
      title: '导入视频、音频或图片素材',
      multiple: true
    });
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '无法打开文件选择器',
        detail: res.error.message
      });
      return;
    }
    if (!res.data.canceled && res.data.filePaths.length > 0) {
      await get().importFilePaths(res.data.filePaths);
    }
  },

  importFilePaths: async (filePaths) => {
    const api = window.ffpgx;
    if (!api || filePaths.length === 0) return;

    set({ isImporting: true });
    try {
      const res = await api.media.importFiles(filePaths);
      if (!res.ok) {
        get().showToast({
          type: 'error',
          title: '导入素材失败',
          detail: res.error.message
        });
        return;
      }

      const { imported, failed } = res.data;
      if (failed.length > 0) {
        get().showToast({
          type: 'error',
          title: `有 ${failed.length} 个文件未能解析`,
          detail: failed[0]?.error.message
        });
      }

      if (imported.length === 0) return;

      set((state) => {
        const nextAssets = [...state.assets];
        const nextProxyStates = { ...state.proxyStates };
        for (const item of imported) {
          const mergedProxy = mergeProxyState(nextProxyStates[item.id], item.proxy);
          const mergedItem = mergedProxy ? { ...item, proxy: mergedProxy } : item;

          const existingIndex = nextAssets.findIndex(
            (a) => a.id === item.id || a.filePath === item.filePath
          );
          if (existingIndex >= 0) {
            nextAssets[existingIndex] = mergedItem;
          } else {
            nextAssets.push(mergedItem);
          }
          if (mergedProxy) {
            nextProxyStates[item.id] = mergedProxy;
          }
        }
        return {
          assets: nextAssets,
          proxyStates: nextProxyStates,
          selectedAssetId: state.selectedAssetId ?? imported[0].id
        };
      });

      const currentState = get();
      const v1Track = currentState.timeline.tracks.find((t) => t.id === 'v1');
      const a2Track = currentState.timeline.tracks.find((t) => t.id === 'a2');
      let v1Added = Boolean(v1Track && v1Track.clips.length > 0);
      let a2Added = Boolean(a2Track && a2Track.clips.length > 0);

      for (const item of imported) {
        void get().fetchMediaVisuals(item);

        // Auto-add first video if V1 is empty, or first audio if A2 is empty
        if (item.mediaKind === 'video' && !v1Added) {
          get().addMediaToTimeline(item, 'v1', { focus: true });
          v1Added = true;
        } else if (item.mediaKind === 'audio' && !a2Added) {
          get().addMediaToTimeline(item, 'a2', { focus: !v1Added });
          a2Added = true;
        }
      }

      if (imported.length === 1) {
        const first = imported[0];
        const currentProxy = get().proxyStates[first.id] ?? first.proxy;
        if (first.playability.requiresProxy && currentProxy?.status === 'ready') {
          get().showToast({
            type: 'success',
            title: `${first.fileName} 流畅预览已就绪`,
            detail: '已切换至流畅预览模式，导出时仍将处理原始高质量源文件'
          });
        } else if (first.playability.requiresProxy) {
          get().showToast({
            type: 'info',
            title: `已导入 ${first.fileName}`,
            detail: '检测到非原生播放格式，正在后台准备流畅预览，不影响导出原画质'
          });
        } else {
          get().showToast({
            type: 'success',
            title: `已导入 ${first.fileName}`
          });
        }
      } else {
        get().showToast({
          type: 'success',
          title: `成功导入 ${imported.length} 个素材`
        });
      }
    } finally {
      set({ isImporting: false });
    }
  },

  fetchMediaVisuals: async (media) => {
    const api = window.ffpgx;
    if (!api) return;

    const tasks: Array<Promise<unknown>> = [];

    if (media.mediaKind === 'video' || media.mediaKind === 'image') {
      tasks.push(
        api.media
          .getThumbnails({
            mediaId: media.id,
            filePath: media.filePath,
            count: 8,
            width: 160,
            height: 90
          })
          .then((res) => {
            if (res.ok) {
              set((state) => ({
                assetThumbnails: { ...state.assetThumbnails, [media.id]: res.data },
                assets: state.assets.map((a) =>
                  a.id === media.id && !a.thumbnailUrl && res.data.coverUrl
                    ? { ...a, thumbnailUrl: res.data.coverUrl }
                    : a
                )
              }));
            }
          })
          .catch(() => undefined)
      );
    }

    if (media.summary.hasAudio) {
      tasks.push(
        api.media
          .getWaveform({
            mediaId: media.id,
            filePath: media.filePath,
            buckets: 96
          })
          .then((res) => {
            if (res.ok) {
              set((state) => ({
                assetWaveforms: { ...state.assetWaveforms, [media.id]: res.data }
              }));
            }
          })
          .catch(() => undefined)
      );
    }

    const knownProxyStatus = get().proxyStates[media.id]?.status ?? media.proxy?.status;
    if (
      media.playability.requiresProxy &&
      get().settings.autoProxyForNonNative &&
      knownProxyStatus !== 'pending' &&
      knownProxyStatus !== 'transcoding' &&
      knownProxyStatus !== 'ready'
    ) {
      tasks.push(
        api.media
          .requestProxy({ mediaId: media.id, filePath: media.filePath })
          .then((res) => {
            if (res.ok) {
              get().updateProxyState(res.data);
            }
          })
          .catch(() => undefined)
      );
    }

    await Promise.allSettled(tasks);
  },

  updateProxyState: (proxyState) => {
    const prevState = get().proxyStates[proxyState.mediaId];
    const merged = mergeProxyState(prevState, proxyState);
    if (!merged) return;

    set((state) => ({
      proxyStates: {
        ...state.proxyStates,
        [proxyState.mediaId]: merged
      },
      assets: state.assets.map((item) =>
        item.id === proxyState.mediaId ? { ...item, proxy: merged } : item
      )
    }));

    if (merged.status === 'ready' && prevState?.status !== 'ready') {
      const asset = get().assets.find((a) => a.id === proxyState.mediaId);
      if (asset) {
        get().showToast({
          type: 'success',
          title: `${asset.fileName} 流畅预览已就绪`,
          detail: '已切换至流畅预览模式，导出时仍将处理原始高质量源文件'
        });
      }
    }
  },

  selectAsset: (mediaId) => {
    const state = get();
    const asset = state.assets.find((a) => a.id === mediaId);
    if (!asset) return;

    set({ selectedAssetId: mediaId });

    // Check if already in timeline
    const allClips = state.timeline.tracks.flatMap((t) => t.clips);
    const existingClip = allClips.find((c) => c.mediaId === mediaId);
    if (existingClip) {
      set((prev) => ({
        timeline: {
          ...prev.timeline,
          selectedClipId: existingClip.id,
          playheadSec: existingClip.timelineStartSec
        },
        playback: {
          ...prev.playback,
          currentTimeSec: 0,
          durationSec: asset.summary.durationSec || prev.playback.durationSec
        }
      }));
      return;
    }

    // Automatically add clicked asset into active workspace timeline
    get().addMediaToTimeline(asset);
  },

  removeAsset: (mediaId) =>
    set((state) => {
      const remainingAssets = state.assets.filter((a) => a.id !== mediaId);
      const nextTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.filter((c) => c.mediaId !== mediaId)
      }));
      const remainingClipIds = new Set(nextTracks.flatMap((t) => t.clips.map((c) => c.id)));
      const nextSelectedAssetId =
        state.selectedAssetId === mediaId ? (remainingAssets[0]?.id ?? null) : state.selectedAssetId;
      return {
        assets: remainingAssets,
        selectedAssetId: nextSelectedAssetId,
        timeline: {
          ...state.timeline,
          tracks: nextTracks,
          durationSec: computeTimelineDuration(nextTracks),
          selectedClipId:
            state.timeline.selectedClipId && remainingClipIds.has(state.timeline.selectedClipId)
              ? state.timeline.selectedClipId
              : null
        }
      };
    }),

  exportMediaInfoJson: async (media) => {
    const api = window.ffpgx;
    if (!api) return;
    const res = await api.media.exportInfoJson({ mediaInfo: media });
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '导出 JSON 失败',
        detail: res.error.message
      });
      return;
    }
    if (!res.data.canceled && res.data.savedPath) {
      get().showToast({
        type: 'success',
        title: '已导出视频信息 JSON',
        detail: res.data.savedPath
      });
    }
  },

  addMediaToTimeline: (media, targetTrackId, options) => {
    const shouldFocus = options?.focus !== false;
    set((state) => {
      const duration = Math.max(1, media.summary.durationSec || 5);
      let primaryClipId: string | null = null;
      const nextTracks = state.timeline.tracks.map((track) => ({
        ...track,
        clips: [...track.clips]
      }));

      const findTrackEnd = (track: TimelineTrack): number =>
        track.clips.reduce(
          (maxEnd, clip) =>
            Math.max(
              maxEnd,
              clip.timelineStartSec + (clip.sourceOutSec - clip.sourceInSec) / Math.max(0.25, clip.speed)
            ),
          0
        );

      if (media.mediaKind === 'audio') {
        const chosenAudioId = targetTrackId === 'a1' ? 'a1' : 'a2';
        const track = nextTracks.find((t) => t.id === chosenAudioId) ?? nextTracks[1];
        if (track) {
          const clipId = makeClipId('aclip');
          primaryClipId = clipId;
          track.clips.push({
            id: clipId,
            mediaId: media.id,
            trackId: track.id,
            trackType: 'audio',
            label: media.fileName,
            sourceInSec: 0,
            sourceOutSec: duration,
            timelineStartSec: findTrackEnd(track),
            speed: 1,
            volume: 1,
            muted: false,
            fadeInSec: 0,
            fadeOutSec: 0
          });
        }
      } else {
        const v1 = nextTracks.find((t) => t.id === (targetTrackId ?? 'v1')) ?? nextTracks[0];
        const startAt = findTrackEnd(v1);
        const videoClipId = makeClipId('vclip');
        primaryClipId = videoClipId;
        v1.clips.push({
          id: videoClipId,
          mediaId: media.id,
          trackId: v1.id,
          trackType: 'video',
          label: media.fileName,
          sourceInSec: 0,
          sourceOutSec: duration,
          timelineStartSec: startAt,
          speed: 1,
          volume: 1,
          muted: false,
          fadeInSec: 0,
          fadeOutSec: 0,
          transform: { ...DEFAULT_TRANSFORM },
          color: { ...DEFAULT_COLOR_ADJUSTMENT },
          watermark: { ...DEFAULT_WATERMARK }
        });

        // If the video contains audio, populate A1 blue waveform track to match Figure 1
        if (media.summary.hasAudio) {
          const a1 = nextTracks.find((t) => t.id === 'a1');
          if (a1) {
            a1.clips.push({
              id: makeClipId('aclip'),
              mediaId: media.id,
              trackId: a1.id,
              trackType: 'audio',
              label: media.fileName,
              sourceInSec: 0,
              sourceOutSec: duration,
              timelineStartSec: startAt,
              speed: 1,
              volume: 1,
              muted: false,
              fadeInSec: 0,
              fadeOutSec: 0
            });
          }
        }
      }

      const nextDuration = computeTimelineDuration(nextTracks);
      return {
        selectedAssetId: shouldFocus ? media.id : (state.selectedAssetId ?? media.id),
        timeline: {
          ...state.timeline,
          tracks: nextTracks,
          durationSec: nextDuration,
          selectedClipId: shouldFocus
            ? (primaryClipId ?? state.timeline.selectedClipId)
            : (state.timeline.selectedClipId ?? primaryClipId)
        },
        playback: shouldFocus
          ? {
              ...state.playback,
              durationSec: duration
            }
          : state.playback
      };
    });
  },

  selectClip: (clipId) =>
    set((state) => {
      if (!clipId) {
        return { timeline: { ...state.timeline, selectedClipId: null } };
      }
      const clip = state.timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
      return {
        selectedAssetId: clip ? clip.mediaId : state.selectedAssetId,
        timeline: {
          ...state.timeline,
          selectedClipId: clipId
        }
      };
    }),

  setPlayhead: (sec) =>
    set((state) => {
      const clamped = Math.max(0, Math.min(sec, Math.max(state.timeline.durationSec, state.playback.durationSec, 0)));
      return {
        timeline: {
          ...state.timeline,
          playheadSec: clamped
        },
        playback: {
          ...state.playback,
          currentTimeSec: clamped
        }
      };
    }),

  setTimelineZoom: (zoom) =>
    set((state) => ({
      timeline: {
        ...state.timeline,
        zoomLevel: Math.max(0.4, Math.min(4, Number(zoom.toFixed(2))))
      }
    })),

  setPlaybackState: (patch) =>
    set((state) => ({
      playback: { ...state.playback, ...patch }
    })),

  seekToTime: (sec) =>
    set((state) => {
      const activeAsset =
        state.assets.find((a) => a.id === state.selectedAssetId) ?? state.assets[0] ?? null;
      const maxDuration = Math.max(
        state.playback.durationSec,
        state.timeline.durationSec,
        activeAsset?.summary.durationSec ?? 0,
        0
      );
      const safeRaw = Number.isFinite(sec) ? sec : 0;
      const clamped =
        maxDuration > 0 ? Math.max(0, Math.min(safeRaw, maxDuration)) : Math.max(0, safeRaw);
      return {
        timeline: {
          ...state.timeline,
          playheadSec: clamped
        },
        playback: {
          ...state.playback,
          currentTimeSec: clamped
        },
        seekRequest: {
          timeSec: clamped,
          seq: (state.seekRequest?.seq ?? 0) + 1
        }
      };
    }),

  loadSubtitlePreview: async (filePath, options) => {
    const trimmed = filePath.trim();
    subtitlePreviewRequestSeq += 1;
    const reqSeq = subtitlePreviewRequestSeq;

    if (!trimmed) {
      set((state) => ({
        subtitlePreview: {
          ...state.subtitlePreview,
          filePath: '',
          format: '',
          cues: [],
          firstCueStartSec: null,
          lastCueEndSec: null,
          loading: false,
          error: null
        }
      }));
      return;
    }

    const parseFn = window.ffpgx?.media?.parseSubtitle;
    if (!parseFn) {
      return;
    }

    set((state) => ({
      subtitlePreview: {
        ...state.subtitlePreview,
        filePath: trimmed,
        loading: true,
        error: null
      }
    }));

    try {
      const res = await parseFn(trimmed);
      if (reqSeq !== subtitlePreviewRequestSeq) {
        return;
      }

      if (!res.ok) {
        set((state) => ({
          subtitlePreview: {
            ...state.subtitlePreview,
            filePath: trimmed,
            format: '',
            cues: [],
            firstCueStartSec: null,
            lastCueEndSec: null,
            loading: false,
            error: res.error.message
          }
        }));
        return;
      }

      const data = res.data;
      set((state) => ({
        subtitlePreview: {
          ...state.subtitlePreview,
          filePath: data.filePath,
          format: data.format,
          cues: data.cues,
          firstCueStartSec: data.firstCueStartSec,
          lastCueEndSec: data.lastCueEndSec,
          loading: false,
          error: null
        }
      }));

      if (options?.autoSeekToFirstCue && data.firstCueStartSec !== null) {
        const latest = get();
        const activeAsset =
          latest.assets.find((a) => a.id === latest.selectedAssetId) ?? latest.assets[0] ?? null;
        const durationSec = Math.max(
          latest.playback.durationSec,
          activeAsset?.summary.durationSec ?? 0,
          0
        );
        const nowSec = latest.playback.currentTimeSec;
        const hitsExistingCue = data.cues.some(
          (cue) => nowSec >= cue.startSec - 0.02 && nowSec <= cue.endSec + 0.02
        );
        if (!hitsExistingCue && (durationSec === 0 || data.firstCueStartSec <= durationSec)) {
          get().seekToTime(data.firstCueStartSec);
        }
      }
    } catch (err) {
      if (reqSeq !== subtitlePreviewRequestSeq) {
        return;
      }
      set((state) => ({
        subtitlePreview: {
          ...state.subtitlePreview,
          filePath: trimmed,
          cues: [],
          firstCueStartSec: null,
          lastCueEndSec: null,
          loading: false,
          error: err instanceof Error ? err.message : '解析字幕文件失败'
        }
      }));
    }
  },

  updateSubtitlePreviewPrefs: (patch) =>
    set((state) => ({
      subtitlePreview: {
        ...state.subtitlePreview,
        ...patch
      }
    })),

  updateClip: (clipId, updater) =>
    set((state) => {
      const mapped = state.timeline.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => (clip.id === clipId ? updater(clip) : clip))
      }));
      const nextTracks = repackV1Tracks(mapped);
      return {
        timeline: {
          ...state.timeline,
          tracks: nextTracks,
          durationSec: computeTimelineDuration(nextTracks)
        }
      };
    }),

  updateClipTransform: (clipId, patch) => {
    get().updateClip(clipId, (clip) => {
      const base = clip.transform ?? { ...DEFAULT_TRANSFORM };
      const merged: TransformSettings = { ...base, ...patch };
      if (patch.scale !== undefined && merged.uniformScale) {
        merged.scaleX = patch.scale;
        merged.scaleY = patch.scale;
      }
      if (patch.uniformScale === true) {
        merged.scaleX = merged.scale;
        merged.scaleY = merged.scale;
      }
      return { ...clip, transform: merged };
    });
  },

  updateClipColor: (clipId, patch) => {
    get().updateClip(clipId, (clip) => ({
      ...clip,
      color: { ...(clip.color ?? DEFAULT_COLOR_ADJUSTMENT), ...patch }
    }));
  },

  updateClipWatermark: (clipId, patch) => {
    get().updateClip(clipId, (clip) => ({
      ...clip,
      watermark: { ...(clip.watermark ?? DEFAULT_WATERMARK), ...patch }
    }));
  },

  resetClipProperties: (clipId) => {
    get().updateClip(clipId, (clip) => ({
      ...clip,
      speed: 1,
      volume: 1,
      muted: false,
      fadeInSec: 0,
      fadeOutSec: 0,
      transform: { ...DEFAULT_TRANSFORM },
      color: { ...DEFAULT_COLOR_ADJUSTMENT },
      watermark: { ...DEFAULT_WATERMARK }
    }));
  },

  splitSelectedClipAtPlayhead: () => {
    const state = get();
    const { selectedClipId, playheadSec } = state.timeline;
    if (!selectedClipId) {
      get().showToast({ type: 'info', title: '请先选中要分割的片段' });
      return;
    }

    let didSplit = false;
    let newRightClipId: string | null = null;

    const nextTracks = state.timeline.tracks.map((track) => {
      const idx = track.clips.findIndex((c) => c.id === selectedClipId);
      if (idx === -1) return track;

      const target = track.clips[idx];
      const clipDuration = (target.sourceOutSec - target.sourceInSec) / Math.max(0.25, target.speed);
      const clipEnd = target.timelineStartSec + clipDuration;

      if (playheadSec <= target.timelineStartSec + 0.15 || playheadSec >= clipEnd - 0.15) {
        return track;
      }

      const offsetTimeline = playheadSec - target.timelineStartSec;
      const splitSourceSec = target.sourceInSec + offsetTimeline * target.speed;

      const leftClip: TrackClip = {
        ...target,
        sourceOutSec: Number(splitSourceSec.toFixed(3))
      };

      const rightId = makeClipId(target.trackType === 'video' ? 'vclip' : 'aclip');
      newRightClipId = rightId;
      const rightClip: TrackClip = {
        ...target,
        id: rightId,
        sourceInSec: Number(splitSourceSec.toFixed(3)),
        timelineStartSec: Number(playheadSec.toFixed(3))
      };

      didSplit = true;
      const nextClips = [...track.clips];
      nextClips.splice(idx, 1, leftClip, rightClip);
      return { ...track, clips: nextClips };
    });

    if (!didSplit) {
      get().showToast({
        type: 'info',
        title: '无法在当前位置分割',
        detail: '请将黑色播放头指针移动到选中片段的中间位置后再点击剪刀分割'
      });
      return;
    }

    set({
      timeline: {
        ...state.timeline,
        tracks: nextTracks,
        selectedClipId: newRightClipId ?? selectedClipId,
        durationSec: computeTimelineDuration(nextTracks)
      }
    });
  },

  duplicateSelectedClip: () => {
    const state = get();
    const { selectedClipId } = state.timeline;
    if (!selectedClipId) {
      get().showToast({ type: 'info', title: '请先选中要复制的片段' });
      return;
    }

    let createdId: string | null = null;
    const nextTracks = state.timeline.tracks.map((track) => {
      const target = track.clips.find((c) => c.id === selectedClipId);
      if (!target) return track;
      const trackEnd = track.clips.reduce(
        (m, c) => Math.max(m, c.timelineStartSec + (c.sourceOutSec - c.sourceInSec) / c.speed),
        0
      );
      const copyId = makeClipId(target.trackType === 'video' ? 'vclip' : 'aclip');
      createdId = copyId;
      const cloned: TrackClip = {
        ...target,
        id: copyId,
        timelineStartSec: Number(trackEnd.toFixed(3)),
        transform: target.transform ? { ...target.transform } : undefined,
        color: target.color ? { ...target.color } : undefined,
        watermark: target.watermark ? { ...target.watermark } : undefined
      };
      return { ...track, clips: [...track.clips, cloned] };
    });

    if (createdId) {
      set({
        timeline: {
          ...state.timeline,
          tracks: nextTracks,
          selectedClipId: createdId,
          durationSec: computeTimelineDuration(nextTracks)
        }
      });
    }
  },

  deleteSelectedClip: () => {
    const state = get();
    const { selectedClipId } = state.timeline;
    if (!selectedClipId) return;

    const filtered = state.timeline.tracks.map((track) => ({
      ...track,
      clips: track.clips.filter((c) => c.id !== selectedClipId)
    }));
    const nextTracks = repackV1Tracks(filtered);

    const nextFirstClip = nextTracks.flatMap((t) => t.clips)[0] ?? null;
    set({
      timeline: {
        ...state.timeline,
        tracks: nextTracks,
        selectedClipId: nextFirstClip?.id ?? null,
        durationSec: computeTimelineDuration(nextTracks)
      }
    });
  },

  moveSelectedClip: (direction) => {
    const state = get();
    const { selectedClipId } = state.timeline;
    if (!selectedClipId) return;

    let moved = false;
    const mapped = state.timeline.tracks.map((track) => {
      const idx = track.clips.findIndex((c) => c.id === selectedClipId);
      if (idx === -1) return track;
      const targetIdx = direction === 'left' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= track.clips.length) return track;

      const nextClips = [...track.clips];
      const temp = nextClips[idx];
      nextClips[idx] = nextClips[targetIdx];
      nextClips[targetIdx] = temp;
      moved = true;
      return { ...track, clips: nextClips };
    });

    if (!moved) return;
    const nextTracks = repackV1Tracks(mapped);
    set({
      timeline: {
        ...state.timeline,
        tracks: nextTracks,
        durationSec: computeTimelineDuration(nextTracks)
      }
    });
  },

  moveClipTimelineStart: (clipId, nextStartSec) => {
    const clampedStart = Math.max(0, Number(nextStartSec.toFixed(2)));
    set((state) => {
      const nextTracks = state.timeline.tracks.map((track) => {
        if (track.id === 'v1') return track;
        return {
          ...track,
          clips: track.clips.map((clip) =>
            clip.id === clipId ? { ...clip, timelineStartSec: clampedStart } : clip
          )
        };
      });
      return {
        timeline: {
          ...state.timeline,
          tracks: nextTracks,
          durationSec: computeTimelineDuration(nextTracks)
        }
      };
    });
  },

  toggleTrackMute: (trackId) =>
    set((state) => ({
      timeline: {
        ...state.timeline,
        tracks: state.timeline.tracks.map((track) =>
          track.id === trackId ? { ...track, muted: !track.muted } : track
        )
      }
    })),

  trimClipEdge: (clipId, edge, newDurationDeltaSec) => {
    get().updateClip(clipId, (clip) => {
      const minSourceSpan = 0.3;
      if (edge === 'start') {
        const maxShift = clip.sourceOutSec - clip.sourceInSec - minSourceSpan;
        const deltaSource = Math.max(-clip.sourceInSec, Math.min(newDurationDeltaSec * clip.speed, maxShift));
        const nextSourceIn = Number((clip.sourceInSec + deltaSource).toFixed(3));
        const nextTimelineStart =
          clip.trackType === 'video'
            ? clip.timelineStartSec
            : Math.max(0, Number((clip.timelineStartSec + deltaSource / clip.speed).toFixed(3)));
        return {
          ...clip,
          sourceInSec: nextSourceIn,
          timelineStartSec: nextTimelineStart
        };
      }
      const nextOut = Math.max(
        clip.sourceInSec + minSourceSpan,
        Number((clip.sourceOutSec + newDurationDeltaSec * clip.speed).toFixed(3))
      );
      return {
        ...clip,
        sourceOutSec: nextOut
      };
    });
  },

  setClipTrimRange: (clipId, nextSourceInSec, nextSourceOutSec) => {
    const state = get();
    let targetTrackId: string | null = null;
    let targetClip: TrackClip | null = null;
    for (const track of state.timeline.tracks) {
      const found = track.clips.find((c) => c.id === clipId);
      if (found) {
        targetTrackId = track.id;
        targetClip = found;
        break;
      }
    }
    if (!targetClip || !targetTrackId) {
      return false;
    }

    if (
      !Number.isFinite(nextSourceInSec) ||
      !Number.isFinite(nextSourceOutSec) ||
      nextSourceInSec < 0 ||
      nextSourceOutSec < 0
    ) {
      get().showToast({
        type: 'error',
        title: '剪切时间区间无效',
        detail: '结束时间需大于开始时间至少 0.1 秒，且不超过素材总时长'
      });
      return false;
    }

    const asset = state.assets.find((a) => a.id === targetClip.mediaId);
    const inSec = Math.max(0, Number(nextSourceInSec.toFixed(3)));
    const maxSourceDur =
      asset && asset.summary.durationSec > 0
        ? Math.max(asset.summary.durationSec, targetClip.sourceOutSec)
        : null;
    const rawOutSec = Number(nextSourceOutSec.toFixed(3));
    const outSec = maxSourceDur !== null ? Math.min(maxSourceDur, rawOutSec) : rawOutSec;
    const minSpan = 0.1;

    if (outSec - inSec < minSpan) {
      get().showToast({
        type: 'error',
        title: '剪切时间区间无效',
        detail: '结束时间需大于开始时间至少 0.1 秒，且不超过素材总时长'
      });
      return false;
    }

    let syncedA1ClipId: string | null = null;
    if (targetTrackId === 'v1') {
      const a1Track = state.timeline.tracks.find((t) => t.id === 'a1');
      const mirror = a1Track?.clips.find(
        (c) =>
          c.mediaId === targetClip.mediaId &&
          Math.abs(c.sourceInSec - targetClip.sourceInSec) < 0.05 &&
          Math.abs(c.sourceOutSec - targetClip.sourceOutSec) < 0.05 &&
          Math.abs(c.timelineStartSec - targetClip.timelineStartSec) < 0.05
      );
      if (mirror) {
        syncedA1ClipId = mirror.id;
      }
    }

    const mapped = state.timeline.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => {
        if (clip.id === clipId || (syncedA1ClipId && clip.id === syncedA1ClipId)) {
          return {
            ...clip,
            sourceInSec: inSec,
            sourceOutSec: outSec
          };
        }
        return clip;
      })
    }));

    const nextTracks = repackV1Tracks(mapped);
    const nextDuration = computeTimelineDuration(nextTracks);
    const nextPlayheadSec =
      nextDuration > 0 ? Math.min(state.timeline.playheadSec, nextDuration) : state.timeline.playheadSec;
    const nextPlaybackTimeSec =
      nextDuration > 0
        ? Math.min(state.playback.currentTimeSec, nextDuration)
        : state.playback.currentTimeSec;

    set({
      timeline: {
        ...state.timeline,
        tracks: nextTracks,
        durationSec: nextDuration,
        playheadSec: nextPlayheadSec
      },
      playback: {
        ...state.playback,
        currentTimeSec: nextPlaybackTimeSec
      }
    });
    return true;
  },

  startJobExecution: async (spec) => {
    const api = window.ffpgx;
    if (!api?.job) {
      return { ok: false };
    }

    set({
      isSubmittingJob: true,
      activeJob: {
        jobId: spec.id,
        status: 'pending',
        progress: 0,
        outputPath: spec.outputPath
      }
    });

    try {
      const res = await api.job.start(spec);
      if (!res.ok) {
        set({
          isSubmittingJob: false,
          activeJob: {
            jobId: spec.id,
            status: 'failed',
            progress: 0,
            error: res.error
          }
        });
        get().showToast({
          type: 'error',
          title: '启动导出失败',
          detail: res.error.message
        });
        return { ok: false };
      }

      set((state) => ({
        isSubmittingJob: false,
        activeJob:
          state.activeJob && state.activeJob.jobId === res.data.jobId
            ? state.activeJob
            : {
                jobId: res.data.jobId,
                status: 'running',
                progress: 0,
                outputPath: res.data.safeOutputPath
              }
      }));
      return {
        ok: true,
        jobId: res.data.jobId,
        safeOutputPath: res.data.safeOutputPath
      };
    } catch (err) {
      set({
        isSubmittingJob: false,
        activeJob: {
          jobId: spec.id,
          status: 'failed',
          progress: 0,
          error: {
            code: 'JOB_START_EXCEPTION',
            message: err instanceof Error ? err.message : '启动导出任务时发生异常',
            recoverable: true
          }
        }
      });
      return { ok: false };
    }
  },

  cancelActiveJob: async () => {
    const api = window.ffpgx;
    const jobId = get().activeJob?.jobId;
    if (!api?.job || !jobId) return;
    await api.job.cancel(jobId).catch(() => undefined);
  },

  clearActiveJob: () => set({ activeJob: null, isSubmittingJob: false }),

  applyPresetToFormatConvert: (preset) => {
    const tpl = preset.jobTemplate;
    let resolutionPreset: FormatConvertConfig['resolutionPreset'] = 'source';
    if (tpl.width === 3840 && tpl.height === 2160) resolutionPreset = '2160p';
    else if (tpl.width === 1920 && tpl.height === 1080) resolutionPreset = '1080p';
    else if (tpl.width === 1280 && tpl.height === 720) resolutionPreset = '720p';
    else if (tpl.width === 1080 && tpl.height === 1920) resolutionPreset = '1080x1920';

    const fpsVal: FormatConvertConfig['fps'] =
      tpl.fps === 24 || tpl.fps === 30 || tpl.fps === 60
        ? (String(tpl.fps) as '24' | '30' | '60')
        : 'source';

    const container =
      tpl.container === 'mp4' ||
      tpl.container === 'mov' ||
      tpl.container === 'mkv' ||
      tpl.container === 'webm' ||
      tpl.container === 'gif'
        ? tpl.container
        : 'mp4';

    set((state) => ({
      formatConvert: {
        ...state.formatConvert,
        presetId: preset.id,
        container,
        videoCodec:
          tpl.videoCodec === 'auto' ||
          tpl.videoCodec === 'h264' ||
          tpl.videoCodec === 'h265' ||
          tpl.videoCodec === 'vp9' ||
          tpl.videoCodec === 'av1' ||
          tpl.videoCodec === 'copy' ||
          tpl.videoCodec === 'none'
            ? tpl.videoCodec
            : container === 'gif'
              ? 'none'
              : 'h264',
        audioCodec:
          tpl.audioCodec === 'aac' ||
          tpl.audioCodec === 'mp3' ||
          tpl.audioCodec === 'opus' ||
          tpl.audioCodec === 'copy' ||
          tpl.audioCodec === 'none'
            ? tpl.audioCodec
            : container === 'gif'
              ? 'none'
              : 'aac',
        resolutionPreset,
        fps: fpsVal,
        qualityMode: tpl.qualityMode === 'bitrate' ? 'bitrate' : 'crf',
        crf: tpl.crf ?? state.formatConvert.crf,
        videoBitrateKbps: tpl.videoBitrateKbps ?? state.formatConvert.videoBitrateKbps,
        audioBitrateKbps: tpl.audioBitrateKbps ?? state.formatConvert.audioBitrateKbps,
        preferHardwareAccel:
          tpl.preferHardwareAccel ?? (container === 'gif' ? false : state.formatConvert.preferHardwareAccel)
      }
    }));
  },

  saveCustomPreset: async ({ name, description, module, jobTemplate }) => {
    const api = window.ffpgx;
    const trimmed = name.trim();
    if (!api?.project || !trimmed) return false;
    const preset: Preset = {
      id: `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      description: description.trim() || '用户自定义场景预设',
      category: 'custom',
      module,
      badge: '自定义',
      isBuiltIn: false,
      jobTemplate,
      createdAt: new Date().toISOString()
    };

    const res = await api.project.saveCustomPreset(preset);
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '保存预设失败',
        detail: res.error.message
      });
      return false;
    }
    set({ presets: res.data });
    get().showToast({ type: 'success', title: `已保存自定义预设「${trimmed}」` });
    return true;
  },

  deleteCustomPreset: async (presetId) => {
    const api = window.ffpgx;
    if (!api?.project) return;
    const res = await api.project.deleteCustomPreset(presetId);
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '删除预设失败',
        detail: res.error.message
      });
      return;
    }
    set((state) => ({
      presets: res.data,
      formatConvert:
        state.formatConvert.presetId === presetId
          ? { ...state.formatConvert, presetId: 'preset-universal-mp4' }
          : state.formatConvert
    }));
    get().showToast({ type: 'info', title: '已删除自定义预设' });
  },

  addFilesToBatchQueue: async (filePaths) => {
    const api = window.ffpgx;
    if (!api || filePaths.length === 0) return;
    const res = await api.media.importFiles(filePaths);
    if (!res.ok) {
      get().showToast({ type: 'error', title: '添加批量文件失败', detail: res.error.message });
      return;
    }

    const { imported, failed } = res.data;
    const missingFiles = failed.filter(
      (item) =>
        item.error.code === 'FILE_NOT_FOUND' || item.error.code === 'INVALID_FILE_TARGET'
    );
    const onDiskCorruptFiles = failed.filter(
      (item) =>
        item.error.code !== 'FILE_NOT_FOUND' && item.error.code !== 'INVALID_FILE_TARGET'
    );

    if (missingFiles.length > 0) {
      get().showToast({
        type: 'error',
        title: `有 ${missingFiles.length} 个文件未能加入队列`,
        detail: missingFiles[0]?.error.message
      });
    }

    const placeholders = onDiskCorruptFiles.map((item, idx) =>
      buildBatchPlaceholderMediaInfo(item.filePath, item.error.message, idx)
    );

    if (imported.length === 0 && placeholders.length === 0) return;

    set((state) => {
      const nextQueue = [...state.batchQueueAssets];
      const nextAssets = [...state.assets];
      for (const item of imported) {
        if (!nextQueue.some((q) => q.filePath === item.filePath)) {
          nextQueue.push(item);
        }
        if (!nextAssets.some((a) => a.filePath === item.filePath)) {
          nextAssets.push(item);
        }
      }
      for (const placeholder of placeholders) {
        if (!nextQueue.some((q) => q.filePath === placeholder.filePath)) {
          nextQueue.push(placeholder);
        }
      }
      return {
        batchQueueAssets: nextQueue,
        assets: nextAssets,
        selectedAssetId: state.selectedAssetId ?? imported[0]?.id ?? null,
        batchState: state.batchState?.status === 'running' ? state.batchState : null
      };
    });
  },

  openBatchImportDialog: async () => {
    const api = window.ffpgx;
    if (!api) return;
    const res = await api.dialog.openFiles({
      title: '选择要批量处理的视频或音频文件',
      multiple: true
    });
    if (res.ok && !res.data.canceled && res.data.filePaths.length > 0) {
      await get().addFilesToBatchQueue(res.data.filePaths);
    }
  },

  importAssetsToBatchQueue: () => {
    set((state) => {
      const nextQueue = [...state.batchQueueAssets];
      for (const asset of state.assets) {
        if (!nextQueue.some((q) => q.filePath === asset.filePath)) {
          nextQueue.push(asset);
        }
      }
      return { batchQueueAssets: nextQueue };
    });
  },

  removeBatchQueueAsset: (mediaId) =>
    set((state) => ({
      batchQueueAssets: state.batchQueueAssets.filter((item) => item.id !== mediaId)
    })),

  clearBatchQueue: () => set({ batchQueueAssets: [], batchState: null }),

  applyPresetToBatchConvert: (preset) => {
    const tpl = preset.jobTemplate;
    const container =
      tpl.container === 'mp4' ||
      tpl.container === 'mov' ||
      tpl.container === 'mkv' ||
      tpl.container === 'webm' ||
      tpl.container === 'gif'
        ? tpl.container
        : 'mp4';

    set((state) => ({
      batchConfig: {
        ...state.batchConfig,
        selectedPresetId: preset.id,
        convertTemplate: {
          ...state.batchConfig.convertTemplate,
          presetId: preset.id,
          container,
          videoCodec:
            tpl.videoCodec === 'auto' ||
            tpl.videoCodec === 'h264' ||
            tpl.videoCodec === 'h265' ||
            tpl.videoCodec === 'vp9' ||
            tpl.videoCodec === 'av1' ||
            tpl.videoCodec === 'copy' ||
            tpl.videoCodec === 'none'
              ? tpl.videoCodec
              : container === 'gif'
                ? 'none'
                : 'h264',
          audioCodec:
            tpl.audioCodec === 'aac' ||
            tpl.audioCodec === 'mp3' ||
            tpl.audioCodec === 'opus' ||
            tpl.audioCodec === 'copy' ||
            tpl.audioCodec === 'none'
              ? tpl.audioCodec
              : container === 'gif'
                ? 'none'
                : 'aac',
          crf: tpl.crf ?? state.batchConfig.convertTemplate.crf,
          width: tpl.width,
          height: tpl.height,
          fps: tpl.fps,
          preferHardwareAccel:
            tpl.preferHardwareAccel ??
            (container === 'gif' ? false : state.batchConfig.convertTemplate.preferHardwareAccel)
        }
      }
    }));
  },

  startBatchQueue: async () => {
    const api = window.ffpgx;
    const state = get();
    if (!api?.batch) return;
    const sourceItems =
      state.batchQueueAssets.length > 0 ? state.batchQueueAssets : state.assets;
    if (sourceItems.length === 0) {
      get().showToast({ type: 'info', title: '请先添加需要批量处理的文件' });
      return;
    }

    const mode: 'batch-edit' | 'batch-convert' =
      state.activeModule === 'batch-edit' ? 'batch-edit' : 'batch-convert';
    const outputDir = state.batchConfig.outputDir ?? state.settings.defaultOutputDir;

    const specs =
      mode === 'batch-edit'
        ? buildBatchEditSpecs(sourceItems, {
            ...state.batchConfig.editTemplate,
            outputDir
          })
        : buildBatchConvertSpecs(sourceItems, {
            ...state.batchConfig.convertTemplate,
            outputDir
          });

    set({ isStartingBatch: true });
    try {
      const res = await api.batch.start({
        mode,
        specs,
        concurrency: state.batchConfig.concurrency
      });
      if (!res.ok) {
        get().showToast({
          type: 'error',
          title: '启动批量队列失败',
          detail: res.error.message
        });
        return;
      }
      set({ batchState: res.data });
    } finally {
      set({ isStartingBatch: false });
    }
  },

  cancelBatchQueue: async () => {
    const api = window.ffpgx;
    const batchId = get().batchState?.batchId;
    if (!api?.batch || !batchId) return;
    await api.batch.cancel(batchId).catch(() => undefined);
  },

  cancelBatchItem: async (itemId) => {
    const api = window.ffpgx;
    const batchId = get().batchState?.batchId;
    if (!api?.batch || !batchId) return;
    await api.batch.cancelItem({ batchId, itemId }).catch(() => undefined);
  },

  retryBatchFailed: async () => {
    const api = window.ffpgx;
    const batchId = get().batchState?.batchId;
    if (!api?.batch || !batchId) return;
    const res = await api.batch.retryFailed(batchId);
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '重试失败项出错',
        detail: res.error.message
      });
      return;
    }
    set({ batchState: res.data });
  },

  saveProjectFile: async () => {
    const api = window.ffpgx;
    if (!api?.project) return;
    const state = get();
    const now = new Date().toISOString();
    const assetRefs: ProjectAssetRef[] = state.assets.map((a) => ({
      id: a.id,
      filePath: a.filePath,
      fileName: a.fileName,
      mediaKind: a.mediaKind,
      durationSec: a.summary.durationSec,
      ...(a.summary.width > 0 ? { width: a.summary.width } : {}),
      ...(a.summary.height > 0 ? { height: a.summary.height } : {}),
      sizeBytes: a.summary.sizeBytes
    }));

    const project: ProjectFileV1 = {
      schemaVersion: 1,
      appVersion: state.appVersion,
      name: state.timeline.projectName || '未命名视频项目',
      createdAt: now,
      updatedAt: now,
      activeModule: state.activeModule,
      assets: assetRefs,
      timeline: state.timeline,
      moduleParams: {
        formatConvert: state.formatConvert,
        audioProcess: state.audioProcess,
        advanced: state.advanced,
        batchConfig: state.batchConfig
      }
    };

    const res = await api.project.save({
      project,
      targetPath: state.currentProjectPath ?? undefined
    });
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '保存工程失败',
        detail: res.error.message
      });
      return;
    }
    if (!res.data.canceled && res.data.savedPath) {
      set({ currentProjectPath: res.data.savedPath });
      get().showToast({
        type: 'success',
        title: '工程已保存 (.ffpgx)',
        detail: res.data.savedPath
      });
    }
  },

  openProjectFile: async (filePath) => {
    const api = window.ffpgx;
    if (!api?.project) return;
    const res = await api.project.open(filePath);
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '打开工程失败',
        detail: res.error.message
      });
      return;
    }
    if (res.data.canceled || !res.data.project) return;

    const { filePath: openedPath, project, missingAssets } = res.data;
    set({
      pendingProjectLoad: {
        filePath: openedPath ?? '',
        project,
        missingAssets
      }
    });

    if (missingAssets.length === 0) {
      await get().confirmRestorePendingProject(false);
    }
  },

  relinkMissingAsset: (assetId, newFilePath) =>
    set((state) => {
      if (!state.pendingProjectLoad) return state;
      const parts = newFilePath.split(/[/\\]/);
      const nextFileName = parts[parts.length - 1] || newFilePath;

      const updatedAssets = state.pendingProjectLoad.project.assets.map((asset) =>
        asset.id === assetId
          ? { ...asset, filePath: newFilePath, fileName: nextFileName }
          : asset
      );
      const remainingMissing = state.pendingProjectLoad.missingAssets.filter(
        (m) => m.assetId !== assetId
      );

      return {
        pendingProjectLoad: {
          ...state.pendingProjectLoad,
          project: {
            ...state.pendingProjectLoad.project,
            assets: updatedAssets
          },
          missingAssets: remainingMissing
        }
      };
    }),

  confirmRestorePendingProject: async (skipMissing = false) => {
    const api = window.ffpgx;
    const pending = get().pendingProjectLoad;
    if (!api || !pending) return;

    const missingIdSet = new Set(pending.missingAssets.map((m) => m.assetId));
    const loadableRefs = pending.project.assets.filter(
      (a) => !skipMissing || !missingIdSet.has(a.id)
    );

    const idRemap = new Map<string, string>();
    let restoredMedia: MediaInfo[] = [];

    if (loadableRefs.length > 0) {
      const paths = loadableRefs.map((a) => a.filePath);
      const importRes = await api.media.importFiles(paths);
      if (importRes.ok) {
        restoredMedia = importRes.data.imported;
        for (const ref of loadableRefs) {
          const matched = restoredMedia.find(
            (m) => m.id === ref.id || m.filePath === ref.filePath
          );
          if (matched) {
            idRemap.set(ref.id, matched.id);
          }
        }
      }
    }

    const restoredTracks = pending.project.timeline.tracks.map((track) => ({
      ...track,
      clips: track.clips
        .filter((clip) => !skipMissing || !missingIdSet.has(clip.mediaId))
        .map((clip) => {
          const mappedId = idRemap.get(clip.mediaId) ?? clip.mediaId;
          const matchedMedia = restoredMedia.find((m) => m.id === mappedId);
          return {
            ...clip,
            mediaId: mappedId,
            ...(matchedMedia ? { label: matchedMedia.fileName } : {})
          };
        })
    }));

    const params = pending.project.moduleParams ?? {};
    set((state) => ({
      currentProjectPath: pending.filePath || state.currentProjectPath,
      pendingProjectLoad: null,
      activeModule: pending.project.activeModule,
      assets: restoredMedia,
      selectedAssetId: restoredMedia[0]?.id ?? null,
      timeline: {
        ...pending.project.timeline,
        tracks: restoredTracks,
        durationSec: computeTimelineDuration(restoredTracks)
      },
      formatConvert:
        params.formatConvert && typeof params.formatConvert === 'object'
          ? { ...state.formatConvert, ...(params.formatConvert as Partial<FormatConvertConfig>) }
          : state.formatConvert,
      audioProcess:
        params.audioProcess && typeof params.audioProcess === 'object'
          ? { ...state.audioProcess, ...(params.audioProcess as Partial<AudioProcessConfig>) }
          : state.audioProcess,
      advanced:
        params.advanced && typeof params.advanced === 'object'
          ? { ...state.advanced, ...(params.advanced as Partial<AdvancedModuleConfig>) }
          : state.advanced
    }));

    for (const item of restoredMedia) {
      void get().fetchMediaVisuals(item);
    }

    const restoredSubtitlePath = get().advanced.subtitlePath.trim();
    if (restoredSubtitlePath) {
      void get().loadSubtitlePreview(restoredSubtitlePath, { autoSeekToFirstCue: false });
    }

    get().showToast({
      type: 'success',
      title: `已恢复工程「${pending.project.name}」`,
      detail: `成功加载 ${restoredMedia.length} 个素材`
    });
  },

  cancelPendingProjectLoad: () => set({ pendingProjectLoad: null }),

  updateSettings: async (patch) => {
    const api = window.ffpgx;
    if (!api) return false;
    const res = await api.settings.update(patch);
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '保存设置失败',
        detail: res.error.message
      });
      return false;
    }
    set((state) => ({
      settings: res.data,
      batchConfig: { ...state.batchConfig, concurrency: res.data.batchConcurrency }
    }));
    return true;
  },

  validateFfmpegPaths: async (ffmpegPath, ffprobePath) => {
    const api = window.ffpgx;
    if (!api) return false;
    const res = await api.settings.validateFfmpegPath({
      ffmpegPath: ffmpegPath?.trim() || null,
      ffprobePath: ffprobePath?.trim() || null
    });
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: 'FFmpeg 路径校验失败',
        detail: res.error.message
      });
      return false;
    }
    set({ binaryStatus: res.data });
    if (res.data.resolved) {
      await get().updateSettings({
        customFfmpegPath: ffmpegPath?.trim() || null,
        customFfprobePath: ffprobePath?.trim() || null
      });
      await get().refreshHwAccel();
      get().showToast({
        type: 'success',
        title: 'FFmpeg 路径已验证并生效'
      });
      return true;
    }
    get().showToast({
      type: 'error',
      title: '未找到可用的 FFmpeg/ffprobe',
      detail: res.data.error?.message ?? '请检查所选路径是否为可执行文件'
    });
    return false;
  },

  refreshHwAccel: async () => {
    const api = window.ffpgx;
    if (!api) return;
    const res = await api.settings.detectHwAccel(true);
    if (res.ok) {
      set({ hwAccel: res.data });
    }
  },

  clearCache: async (scope = 'all') => {
    const api = window.ffpgx;
    if (!api) return;
    const res = await api.settings.clearCache(scope);
    if (res.ok) {
      set({ cacheStats: res.data });
      get().showToast({
        type: 'success',
        title: '预览缓存已清理'
      });
    } else {
      get().showToast({
        type: 'error',
        title: '清理缓存失败',
        detail: res.error.message
      });
    }
  },

  checkAppUpdate: async () => {
    const api = window.ffpgx;
    if (!api?.updater) return;
    const res = await api.updater.check();
    if (res.ok) {
      set({ updateStatus: res.data });
      if (res.data.phase === 'up-to-date') {
        get().showToast({
          type: 'success',
          title: `当前已是最新版本 (v${res.data.currentVersion})`
        });
      }
    } else {
      get().showToast({
        type: 'error',
        title: '检查更新失败',
        detail: res.error.message
      });
    }
  },

  downloadAppUpdate: async () => {
    const api = window.ffpgx;
    if (!api?.updater) return;
    const res = await api.updater.download();
    if (res.ok) {
      set({ updateStatus: res.data });
      if (res.data.phase === 'ready-to-restart') {
        get().showToast({
          type: 'success',
          title: `v${res.data.availableVersion ?? ''} 热更新已就绪`,
          detail: '点击「重启更新」立即生效，无需重装完整安装包'
        });
      }
    } else {
      get().showToast({
        type: 'error',
        title: '下载热更新失败',
        detail: res.error.message
      });
    }
  },

  restartAppToApplyUpdate: async () => {
    const api = window.ffpgx;
    if (!api?.updater) return;
    const res = await api.updater.restartToApply();
    if (!res.ok) {
      get().showToast({
        type: 'error',
        title: '重启应用更新失败',
        detail: res.error.message
      });
    }
  },

  openUpdateReleasePage: async (url) => {
    const api = window.ffpgx;
    if (!api?.updater) return;
    await api.updater.openReleasePage(url);
  },

  updateFormatConvert: (patch) =>
    set((state) => ({ formatConvert: { ...state.formatConvert, ...patch } })),

  updateAudioProcess: (patch) =>
    set((state) => ({ audioProcess: { ...state.audioProcess, ...patch } })),

  updateAdvancedConfig: (patch) =>
    set((state) => ({ advanced: { ...state.advanced, ...patch } })),

  updateBatchConfig: (patch) =>
    set((state) => ({ batchConfig: { ...state.batchConfig, ...patch } }))
}));
