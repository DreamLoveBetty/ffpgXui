import type {
  AddSiteBookmarkInput,
  AddSiteBookmarkResult,
  AppSettings,
  BatchTaskState,
  BinaryStatus,
  CacheStats,
  DownloadEngineStatus,
  DownloadPlatform,
  DownloadProbeResult,
  DownloadProgressPayload,
  DownloadStartRequest,
  DownloadTaskRecord,
  ErrorInfo,
  HotUpdateStatus,
  HwAccelCapabilities,
  InlineBrowserBounds,
  InlineBrowserState,
  JobProgressEvent,
  JobSpec,
  MediaInfo,
  PlatformAuthState,
  Preset,
  ProjectFileV1,
  ProxyState,
  SiteBookmarksSnapshot,
  SubtitleParseResponse,
  ThumbnailStripRequest,
  ThumbnailStripResult,
  WaveformRequest,
  WaveformResult,
  YtDlpUpdateProgress
} from './types';

/**
 * Structured IPC result envelope so rich ErrorInfo (code, Chinese message,
 * suggestion, rawStderr) survives Electron IPC serialization cleanly.
 */
export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ErrorInfo };

export function okResult<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

export function errResult<T = never>(error: ErrorInfo): IpcResult<T> {
  return { ok: false, error };
}

/**
 * Whitelisted IPC channel names across M1–M3.
 * Kept runtime-dependency-free so sandboxed preload scripts can import it safely.
 */
export const IpcChannels = {
  // App & OS utilities
  APP_GET_VERSION: 'app:getVersion',
  APP_GET_PLATFORM: 'app:getPlatform',
  APP_REVEAL_IN_FINDER: 'app:revealInFinder',
  APP_GET_LEGAL_INFO: 'app:getLegalInfo',
  APP_OPEN_SETTINGS: 'app:openSettings',
  APP_SET_NATIVE_THEME: 'app:setNativeTheme',
  APP_UPDATE_GET_STATUS: 'app:update:getStatus',
  APP_UPDATE_CHECK: 'app:update:check',
  APP_UPDATE_DOWNLOAD: 'app:update:download',
  APP_UPDATE_RESTART: 'app:update:restart',
  APP_UPDATE_OPEN_RELEASE: 'app:update:openRelease',
  APP_UPDATE_STATUS: 'app:update:status',

  // Native file/directory dialogs
  DIALOG_OPEN_FILES: 'dialog:openFiles',
  DIALOG_OPEN_DIRECTORY: 'dialog:openDirectory',
  DIALOG_SAVE_FILE: 'dialog:saveFile',

  // Media probing, stream URL, thumbnails, waveforms & proxy
  MEDIA_PROBE: 'media:probe',
  MEDIA_IMPORT_FILES: 'media:importFiles',
  MEDIA_EXPORT_INFO_JSON: 'media:exportInfoJson',
  MEDIA_GET_STREAM_URL: 'media:getStreamUrl',
  MEDIA_GET_THUMBNAILS: 'media:getThumbnails',
  MEDIA_GET_WAVEFORM: 'media:getWaveform',
  MEDIA_GET_PROXY_STATE: 'media:getProxyState',
  MEDIA_REQUEST_PROXY: 'media:requestProxy',
  MEDIA_CANCEL_PROXY: 'media:cancelProxy',
  MEDIA_PROXY_PROGRESS: 'media:proxyProgress',
  MEDIA_PARSE_SUBTITLE: 'media:parseSubtitle',

  // Settings, FFmpeg binary resolution, hardware acceleration & cache
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_GET_BINARY_STATUS: 'settings:getBinaryStatus',
  SETTINGS_VALIDATE_FFMPEG_PATH: 'settings:validateFfmpegPath',
  SETTINGS_DETECT_HW_ACCEL: 'settings:detectHwAccel',
  SETTINGS_GET_CACHE_STATS: 'settings:getCacheStats',
  SETTINGS_CLEAR_CACHE: 'settings:clearCache',

  // Single job execution & command preview (M2–M3)
  JOB_PREVIEW_COMMAND: 'job:previewCommand',
  JOB_START: 'job:start',
  JOB_CANCEL: 'job:cancel',
  JOB_RESOLVE_SAFE_OUTPUT_PATH: 'job:resolveSafeOutputPath',
  JOB_PROGRESS: 'job:progress',

  // Batch queue execution (M3)
  BATCH_START: 'batch:start',
  BATCH_CANCEL: 'batch:cancel',
  BATCH_CANCEL_ITEM: 'batch:cancelItem',
  BATCH_RETRY_FAILED: 'batch:retryFailed',
  BATCH_GET_STATE: 'batch:getState',
  BATCH_PROGRESS: 'batch:progress',

  // Project (.ffpgx) & presets persistence (M3)
  PROJECT_SAVE: 'project:save',
  PROJECT_OPEN: 'project:open',
  PRESET_LIST: 'preset:list',
  PRESET_SAVE_CUSTOM: 'preset:saveCustom',
  PRESET_DELETE_CUSTOM: 'preset:deleteCustom',

  // Online video downloader (yt-dlp + isolated platform auth)
  DOWNLOAD_GET_ENGINE_STATUS: 'download:getEngineStatus',
  DOWNLOAD_VALIDATE_PATHS: 'download:validatePaths',
  DOWNLOAD_UPDATE_YTDLP: 'download:updateYtDlp',
  DOWNLOAD_YTDLP_UPDATE_PROGRESS: 'download:ytDlpUpdateProgress',
  DOWNLOAD_PROBE_URL: 'download:probeUrl',
  DOWNLOAD_START: 'download:start',
  DOWNLOAD_LIST: 'download:list',
  DOWNLOAD_CANCEL: 'download:cancel',
  DOWNLOAD_RETRY: 'download:retry',
  DOWNLOAD_REMOVE: 'download:remove',
  DOWNLOAD_CLEAR_COMPLETED: 'download:clearCompleted',
  DOWNLOAD_OPEN_PLATFORM_DIR: 'download:openPlatformDir',
  DOWNLOAD_GET_AUTH_STATES: 'download:getAuthStates',
  DOWNLOAD_OPEN_LOGIN_WINDOW: 'download:openLoginWindow',
  DOWNLOAD_IMPORT_COOKIES_FILE: 'download:importCookiesFile',
  DOWNLOAD_LOGOUT_PLATFORM: 'download:logoutPlatform',
  DOWNLOAD_PROGRESS: 'download:progress',
  DOWNLOAD_AUTH_UPDATED: 'download:authUpdated',
  DOWNLOAD_BOOKMARKS_GET: 'download:bookmarks:get',
  DOWNLOAD_BOOKMARKS_ADD: 'download:bookmarks:add',
  DOWNLOAD_BOOKMARKS_RENAME_FOLDER: 'download:bookmarks:renameFolder',
  DOWNLOAD_BOOKMARKS_REMOVE_FOLDER: 'download:bookmarks:removeFolder',
  DOWNLOAD_BOOKMARKS_REMOVE_PAGE: 'download:bookmarks:removePage',
  DOWNLOAD_BOOKMARKS_MUTE_PROMPT: 'download:bookmarks:mutePrompt',
  DOWNLOAD_BOOKMARKS_UPDATED: 'download:bookmarks:updated',
  DOWNLOAD_BROWSER_GET_STATE: 'download:browser:getState',
  DOWNLOAD_BROWSER_OPEN: 'download:browser:open',
  DOWNLOAD_BROWSER_NAVIGATE: 'download:browser:navigate',
  DOWNLOAD_BROWSER_BACK: 'download:browser:back',
  DOWNLOAD_BROWSER_FORWARD: 'download:browser:forward',
  DOWNLOAD_BROWSER_RELOAD: 'download:browser:reload',
  DOWNLOAD_BROWSER_SET_BOUNDS: 'download:browser:setBounds',
  DOWNLOAD_BROWSER_POPOUT: 'download:browser:popout',
  DOWNLOAD_BROWSER_BOOKMARK_CURRENT: 'download:browser:bookmarkCurrent',
  DOWNLOAD_BROWSER_CLOSE: 'download:browser:close',
  DOWNLOAD_BROWSER_STATE: 'download:browser:state'
} as const;

export type IpcChannelName = (typeof IpcChannels)[keyof typeof IpcChannels];

export interface OpenFilesOptions {
  title?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
  multiple?: boolean;
}

export interface OpenDirectoryOptions {
  title?: string;
}

export interface SaveFileOptions {
  title?: string;
  defaultPath?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
}

export interface MediaImportResponse {
  imported: MediaInfo[];
  failed: Array<{ filePath: string; error: ErrorInfo }>;
}

export interface StreamUrlResponse {
  url: string;
  token: string;
}

export interface ExportJsonPayload {
  mediaInfo: MediaInfo;
  targetPath?: string;
}

export interface ExportJsonResponse {
  canceled: boolean;
  savedPath: string | null;
}

export interface ValidateFfmpegPathPayload {
  ffmpegPath?: string | null;
  ffprobePath?: string | null;
}

export interface ValidateDownloadPathPayload {
  ytDlpPath?: string | null;
  jsRuntimePath?: string | null;
}

export interface UpdateYtDlpPayload {
  channel?: 'stable' | 'nightly';
}

export interface OpenLoginWindowResponse {
  platform: DownloadPlatform;
  loggedIn: boolean;
  canceled: boolean;
  authState: PlatformAuthState;
}

export interface ProjectOpenResponse {
  canceled: boolean;
  filePath: string | null;
  project: ProjectFileV1 | null;
  missingAssets: Array<{ assetId: string; filePath: string; fileName: string }>;
}

export interface JobPreviewResponse {
  argv: string[];
  commandLine: string;
  safeOutputPath: string;
  selectedVideoEncoder: string;
  isHardwareEncoder: boolean;
  warnings: string[];
}

export interface SafeOutputPathPayload {
  inputPaths: string[];
  desiredOutputPath: string;
  extraSourcePaths?: string[];
}

export interface SafeOutputPathResponse {
  safeOutputPath: string;
  renamedFromCollision: boolean;
}

export interface LegalInfoResponse {
  license: string;
  thirdPartyNotices: string;
}

export type HostPlatform = 'darwin' | 'win32' | 'linux' | (string & {});

export type AppTheme = 'light' | 'dark';

/**
 * Typed preload bridge exposed on `window.ffpgx`.
 */
export interface WindowApi {
  app: {
    getVersion: () => Promise<string>;
    getPlatform: () => Promise<{ platform: HostPlatform; arch: string }>;
    revealInFinder: (filePath: string) => Promise<IpcResult<void>>;
    getPathForFile: (file: File) => string;
    getLegalInfo: () => Promise<IpcResult<LegalInfoResponse>>;
    onOpenSettings: (listener: () => void) => () => void;
    setNativeTheme: (theme: AppTheme) => Promise<IpcResult<{ theme: AppTheme }>>;
  };
  dialog: {
    openFiles: (
      options?: OpenFilesOptions
    ) => Promise<IpcResult<{ canceled: boolean; filePaths: string[] }>>;
    openDirectory: (
      options?: OpenDirectoryOptions
    ) => Promise<IpcResult<{ canceled: boolean; dirPath: string | null }>>;
    saveFile: (
      options?: SaveFileOptions
    ) => Promise<IpcResult<{ canceled: boolean; filePath: string | null }>>;
  };
  media: {
    probe: (filePath: string) => Promise<IpcResult<MediaInfo>>;
    importFiles: (filePaths: string[]) => Promise<IpcResult<MediaImportResponse>>;
    exportInfoJson: (payload: ExportJsonPayload) => Promise<IpcResult<ExportJsonResponse>>;
    getStreamUrl: (filePath: string) => Promise<IpcResult<StreamUrlResponse>>;
    getThumbnails: (req: ThumbnailStripRequest) => Promise<IpcResult<ThumbnailStripResult>>;
    getWaveform: (req: WaveformRequest) => Promise<IpcResult<WaveformResult>>;
    getProxyState: (mediaId: string) => Promise<IpcResult<ProxyState | null>>;
    requestProxy: (payload: { mediaId: string; filePath: string }) => Promise<IpcResult<ProxyState>>;
    cancelProxy: (mediaId: string) => Promise<IpcResult<void>>;
    parseSubtitle: (filePath: string) => Promise<IpcResult<SubtitleParseResponse>>;
    onProxyProgress: (listener: (state: ProxyState) => void) => () => void;
  };
  settings: {
    get: () => Promise<IpcResult<AppSettings>>;
    update: (patch: Partial<AppSettings>) => Promise<IpcResult<AppSettings>>;
    getBinaryStatus: () => Promise<IpcResult<BinaryStatus>>;
    validateFfmpegPath: (payload: ValidateFfmpegPathPayload) => Promise<IpcResult<BinaryStatus>>;
    detectHwAccel: (forceRefresh?: boolean) => Promise<IpcResult<HwAccelCapabilities>>;
    getCacheStats: () => Promise<IpcResult<CacheStats>>;
    clearCache: (scope?: 'all' | 'proxy' | 'thumbnails') => Promise<IpcResult<CacheStats>>;
  };
  job: {
    previewCommand: (spec: JobSpec) => Promise<IpcResult<JobPreviewResponse>>;
    start: (spec: JobSpec) => Promise<IpcResult<{ jobId: string; safeOutputPath: string }>>;
    cancel: (jobId: string) => Promise<IpcResult<void>>;
    resolveSafeOutputPath: (
      payload: SafeOutputPathPayload
    ) => Promise<IpcResult<SafeOutputPathResponse>>;
    onProgress: (listener: (event: JobProgressEvent) => void) => () => void;
  };
  batch: {
    start: (payload: {
      mode: 'batch-edit' | 'batch-convert';
      specs: JobSpec[];
      concurrency?: number;
    }) => Promise<IpcResult<BatchTaskState>>;
    cancel: (batchId: string) => Promise<IpcResult<void>>;
    cancelItem: (payload: { batchId: string; itemId: string }) => Promise<IpcResult<void>>;
    retryFailed: (batchId: string) => Promise<IpcResult<BatchTaskState>>;
    getState: (batchId: string) => Promise<IpcResult<BatchTaskState | null>>;
    onProgress: (listener: (state: BatchTaskState) => void) => () => void;
  };
  project: {
    save: (payload: {
      project: ProjectFileV1;
      targetPath?: string;
    }) => Promise<IpcResult<{ canceled: boolean; savedPath: string | null }>>;
    open: (filePath?: string) => Promise<IpcResult<ProjectOpenResponse>>;
    listPresets: () => Promise<IpcResult<Preset[]>>;
    saveCustomPreset: (preset: Preset) => Promise<IpcResult<Preset[]>>;
    deleteCustomPreset: (presetId: string) => Promise<IpcResult<Preset[]>>;
  };
  download: {
    getEngineStatus: (forceRefresh?: boolean) => Promise<IpcResult<DownloadEngineStatus>>;
    validatePaths: (
      payload: ValidateDownloadPathPayload
    ) => Promise<IpcResult<DownloadEngineStatus>>;
    updateYtDlp: (payload?: UpdateYtDlpPayload) => Promise<IpcResult<DownloadEngineStatus>>;
    probeUrl: (rawInput: string) => Promise<IpcResult<DownloadProbeResult>>;
    start: (request: DownloadStartRequest) => Promise<IpcResult<DownloadTaskRecord[]>>;
    list: () => Promise<IpcResult<{ tasks: DownloadTaskRecord[]; defaultDownloadDir: string }>>;
    cancel: (taskId: string) => Promise<IpcResult<DownloadTaskRecord | null>>;
    retry: (taskId: string) => Promise<IpcResult<DownloadTaskRecord | null>>;
    remove: (payload: {
      taskId: string;
      deleteFile?: boolean;
    }) => Promise<IpcResult<DownloadTaskRecord[]>>;
    clearCompleted: (
      platform?: DownloadPlatform | 'all'
    ) => Promise<IpcResult<DownloadTaskRecord[]>>;
    openPlatformDir: (platform?: DownloadPlatform | 'all') => Promise<IpcResult<string>>;
    getAuthStates: () => Promise<IpcResult<PlatformAuthState[]>>;
    openLoginWindow: (platform: DownloadPlatform) => Promise<IpcResult<OpenLoginWindowResponse>>;
    importCookiesFile: (payload: {
      platform: DownloadPlatform;
      filePath?: string;
    }) => Promise<IpcResult<{ canceled: boolean; authState: PlatformAuthState }>>;
    logoutPlatform: (platform: DownloadPlatform) => Promise<IpcResult<PlatformAuthState>>;
    onProgress: (listener: (payload: DownloadProgressPayload) => void) => () => void;
    onAuthUpdated: (listener: (states: PlatformAuthState[]) => void) => () => void;
    onYtDlpUpdateProgress: (listener: (progress: YtDlpUpdateProgress) => void) => () => void;
    getBookmarks: () => Promise<IpcResult<SiteBookmarksSnapshot>>;
    addBookmark: (input: AddSiteBookmarkInput) => Promise<IpcResult<AddSiteBookmarkResult>>;
    renameBookmarkFolder: (payload: {
      siteKey: string;
      siteName: string;
      color?: string;
    }) => Promise<IpcResult<SiteBookmarksSnapshot>>;
    removeBookmarkFolder: (siteKey: string) => Promise<IpcResult<SiteBookmarksSnapshot>>;
    removeBookmarkPage: (payload: {
      siteKey: string;
      pageId: string;
    }) => Promise<IpcResult<SiteBookmarksSnapshot>>;
    muteBookmarkPrompt: (siteKey: string) => Promise<IpcResult<SiteBookmarksSnapshot>>;
    onBookmarksUpdated: (listener: (snapshot: SiteBookmarksSnapshot) => void) => () => void;
    getBrowserState: () => Promise<IpcResult<InlineBrowserState>>;
    openBrowser: (url: string) => Promise<IpcResult<InlineBrowserState>>;
    navigateBrowser: (url: string) => Promise<IpcResult<InlineBrowserState>>;
    goBackBrowser: () => Promise<IpcResult<InlineBrowserState>>;
    goForwardBrowser: () => Promise<IpcResult<InlineBrowserState>>;
    reloadBrowser: () => Promise<IpcResult<InlineBrowserState>>;
    setBrowserBounds: (bounds: InlineBrowserBounds) => Promise<IpcResult<InlineBrowserState>>;
    popoutBrowser: (url?: string) => Promise<IpcResult<InlineBrowserState>>;
    bookmarkCurrentBrowserPage: () => Promise<IpcResult<AddSiteBookmarkResult>>;
    closeBrowser: () => Promise<IpcResult<InlineBrowserState>>;
    onBrowserStateUpdated: (listener: (state: InlineBrowserState) => void) => () => void;
  };
  updater: {
    getStatus: () => Promise<IpcResult<HotUpdateStatus>>;
    check: () => Promise<IpcResult<HotUpdateStatus>>;
    download: () => Promise<IpcResult<HotUpdateStatus>>;
    restartToApply: () => Promise<IpcResult<void>>;
    openReleasePage: (url?: string) => Promise<IpcResult<void>>;
    onStatus: (listener: (status: HotUpdateStatus) => void) => () => void;
  };
}

declare global {
  interface Window {
    ffpgx: WindowApi;
  }
}
