import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { IpcChannels, type WindowApi } from '../shared/ipc';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => {
    listener(payload);
  };
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api: WindowApi = {
  app: {
    getVersion: () => ipcRenderer.invoke(IpcChannels.APP_GET_VERSION),
    getPlatform: () => ipcRenderer.invoke(IpcChannels.APP_GET_PLATFORM),
    revealInFinder: (filePath) => ipcRenderer.invoke(IpcChannels.APP_REVEAL_IN_FINDER, filePath),
    getPathForFile: (file) => webUtils.getPathForFile(file),
    getLegalInfo: () => ipcRenderer.invoke(IpcChannels.APP_GET_LEGAL_INFO),
    onOpenSettings: (listener) => subscribe(IpcChannels.APP_OPEN_SETTINGS, () => listener()),
    setNativeTheme: (theme) => ipcRenderer.invoke(IpcChannels.APP_SET_NATIVE_THEME, theme)
  },
  dialog: {
    openFiles: (options) => ipcRenderer.invoke(IpcChannels.DIALOG_OPEN_FILES, options),
    openDirectory: (options) => ipcRenderer.invoke(IpcChannels.DIALOG_OPEN_DIRECTORY, options),
    saveFile: (options) => ipcRenderer.invoke(IpcChannels.DIALOG_SAVE_FILE, options)
  },
  media: {
    probe: (filePath) => ipcRenderer.invoke(IpcChannels.MEDIA_PROBE, filePath),
    importFiles: (filePaths) => ipcRenderer.invoke(IpcChannels.MEDIA_IMPORT_FILES, filePaths),
    exportInfoJson: (payload) => ipcRenderer.invoke(IpcChannels.MEDIA_EXPORT_INFO_JSON, payload),
    getStreamUrl: (filePath) => ipcRenderer.invoke(IpcChannels.MEDIA_GET_STREAM_URL, filePath),
    getThumbnails: (req) => ipcRenderer.invoke(IpcChannels.MEDIA_GET_THUMBNAILS, req),
    getWaveform: (req) => ipcRenderer.invoke(IpcChannels.MEDIA_GET_WAVEFORM, req),
    getProxyState: (mediaId) => ipcRenderer.invoke(IpcChannels.MEDIA_GET_PROXY_STATE, mediaId),
    requestProxy: (payload) => ipcRenderer.invoke(IpcChannels.MEDIA_REQUEST_PROXY, payload),
    cancelProxy: (mediaId) => ipcRenderer.invoke(IpcChannels.MEDIA_CANCEL_PROXY, mediaId),
    parseSubtitle: (filePath) => ipcRenderer.invoke(IpcChannels.MEDIA_PARSE_SUBTITLE, filePath),
    onProxyProgress: (listener) => subscribe(IpcChannels.MEDIA_PROXY_PROGRESS, listener)
  },
  settings: {
    get: () => ipcRenderer.invoke(IpcChannels.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IpcChannels.SETTINGS_UPDATE, patch),
    getBinaryStatus: () => ipcRenderer.invoke(IpcChannels.SETTINGS_GET_BINARY_STATUS),
    validateFfmpegPath: (payload) =>
      ipcRenderer.invoke(IpcChannels.SETTINGS_VALIDATE_FFMPEG_PATH, payload),
    detectHwAccel: (forceRefresh) =>
      ipcRenderer.invoke(IpcChannels.SETTINGS_DETECT_HW_ACCEL, forceRefresh),
    getCacheStats: () => ipcRenderer.invoke(IpcChannels.SETTINGS_GET_CACHE_STATS),
    clearCache: (scope) => ipcRenderer.invoke(IpcChannels.SETTINGS_CLEAR_CACHE, scope)
  },
  job: {
    previewCommand: (spec) => ipcRenderer.invoke(IpcChannels.JOB_PREVIEW_COMMAND, spec),
    start: (spec) => ipcRenderer.invoke(IpcChannels.JOB_START, spec),
    cancel: (jobId) => ipcRenderer.invoke(IpcChannels.JOB_CANCEL, jobId),
    resolveSafeOutputPath: (payload) =>
      ipcRenderer.invoke(IpcChannels.JOB_RESOLVE_SAFE_OUTPUT_PATH, payload),
    onProgress: (listener) => subscribe(IpcChannels.JOB_PROGRESS, listener)
  },
  batch: {
    start: (payload) => ipcRenderer.invoke(IpcChannels.BATCH_START, payload),
    cancel: (batchId) => ipcRenderer.invoke(IpcChannels.BATCH_CANCEL, batchId),
    cancelItem: (payload) => ipcRenderer.invoke(IpcChannels.BATCH_CANCEL_ITEM, payload),
    retryFailed: (batchId) => ipcRenderer.invoke(IpcChannels.BATCH_RETRY_FAILED, batchId),
    getState: (batchId) => ipcRenderer.invoke(IpcChannels.BATCH_GET_STATE, batchId),
    onProgress: (listener) => subscribe(IpcChannels.BATCH_PROGRESS, listener)
  },
  project: {
    save: (payload) => ipcRenderer.invoke(IpcChannels.PROJECT_SAVE, payload),
    open: (filePath) => ipcRenderer.invoke(IpcChannels.PROJECT_OPEN, filePath),
    listPresets: () => ipcRenderer.invoke(IpcChannels.PRESET_LIST),
    saveCustomPreset: (preset) => ipcRenderer.invoke(IpcChannels.PRESET_SAVE_CUSTOM, preset),
    deleteCustomPreset: (presetId) => ipcRenderer.invoke(IpcChannels.PRESET_DELETE_CUSTOM, presetId)
  },
  download: {
    getEngineStatus: (forceRefresh) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_GET_ENGINE_STATUS, forceRefresh),
    validatePaths: (payload) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_VALIDATE_PATHS, payload),
    updateYtDlp: (payload) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_UPDATE_YTDLP, payload),
    probeUrl: (rawInput) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_PROBE_URL, rawInput),
    start: (request) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_START, request),
    list: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_LIST),
    cancel: (taskId) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_CANCEL, taskId),
    retry: (taskId) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_RETRY, taskId),
    remove: (payload) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_REMOVE, payload),
    clearCompleted: (platform) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_CLEAR_COMPLETED, platform),
    openPlatformDir: (platform) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_OPEN_PLATFORM_DIR, platform),
    getAuthStates: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_GET_AUTH_STATES),
    openLoginWindow: (platform) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_OPEN_LOGIN_WINDOW, platform),
    importCookiesFile: (payload) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_IMPORT_COOKIES_FILE, payload),
    logoutPlatform: (platform) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_LOGOUT_PLATFORM, platform),
    onProgress: (listener) => subscribe(IpcChannels.DOWNLOAD_PROGRESS, listener),
    onAuthUpdated: (listener) => subscribe(IpcChannels.DOWNLOAD_AUTH_UPDATED, listener),
    onYtDlpUpdateProgress: (listener) =>
      subscribe(IpcChannels.DOWNLOAD_YTDLP_UPDATE_PROGRESS, listener),
    getBookmarks: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BOOKMARKS_GET),
    addBookmark: (input) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BOOKMARKS_ADD, input),
    renameBookmarkFolder: (payload) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_BOOKMARKS_RENAME_FOLDER, payload),
    removeBookmarkFolder: (siteKey) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_BOOKMARKS_REMOVE_FOLDER, siteKey),
    removeBookmarkPage: (payload) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_BOOKMARKS_REMOVE_PAGE, payload),
    muteBookmarkPrompt: (siteKey) =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_BOOKMARKS_MUTE_PROMPT, siteKey),
    onBookmarksUpdated: (listener) => subscribe(IpcChannels.DOWNLOAD_BOOKMARKS_UPDATED, listener),
    getBrowserState: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_GET_STATE),
    openBrowser: (url) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_OPEN, url),
    navigateBrowser: (url) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_NAVIGATE, url),
    goBackBrowser: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_BACK),
    goForwardBrowser: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_FORWARD),
    reloadBrowser: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_RELOAD),
    setBrowserBounds: (bounds) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_SET_BOUNDS, bounds),
    popoutBrowser: (url) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_POPOUT, url),
    bookmarkCurrentBrowserPage: () =>
      ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_BOOKMARK_CURRENT),
    closeBrowser: () => ipcRenderer.invoke(IpcChannels.DOWNLOAD_BROWSER_CLOSE),
    onBrowserStateUpdated: (listener) => subscribe(IpcChannels.DOWNLOAD_BROWSER_STATE, listener)
  },
  updater: {
    getStatus: () => ipcRenderer.invoke(IpcChannels.APP_UPDATE_GET_STATUS),
    check: () => ipcRenderer.invoke(IpcChannels.APP_UPDATE_CHECK),
    download: () => ipcRenderer.invoke(IpcChannels.APP_UPDATE_DOWNLOAD),
    restartToApply: () => ipcRenderer.invoke(IpcChannels.APP_UPDATE_RESTART),
    openReleasePage: (url) => ipcRenderer.invoke(IpcChannels.APP_UPDATE_OPEN_RELEASE, url),
    onStatus: (listener) => subscribe(IpcChannels.APP_UPDATE_STATUS, listener)
  }
};

contextBridge.exposeInMainWorld('ffpgx', api);
