import { create } from 'zustand';
import type {
  AddSiteBookmarkInput,
  DownloadEngineStatus,
  DownloadPlatform,
  DownloadPlatformFilter,
  DownloadProbeResult,
  DownloadQualityPreset,
  DownloadStartRequest,
  DownloadTaskRecord,
  ErrorInfo,
  InlineBrowserState,
  PlatformAuthState,
  SiteBookmarksSnapshot,
  YtDlpUpdateProgress
} from '@shared/types';
import {
  PLATFORM_UI_MAP,
  extractClientUrlsWithPlatform,
  resolveClientSiteKey
} from '@renderer/utils/downloadHelpers';
import { useWorkspaceStore } from './useWorkspaceStore';

export type DownloadStatusFilter = 'all' | 'active' | 'completed' | 'attention';
export type DownloadSubView = 'queue' | 'bookmarks' | 'browser';

const INITIAL_BROWSER_STATE: InlineBrowserState = {
  isOpen: false,
  visible: false,
  url: '',
  title: '',
  siteKey: null,
  siteName: null,
  isLoading: false,
  canGoBack: false,
  canGoForward: false,
  blockedPopupCount: 0,
  errorText: null
};

const EMPTY_BOOKMARKS: SiteBookmarksSnapshot = {
  folders: [],
  mutedPromptSiteKeys: []
};

interface DownloadStoreState {
  initialized: boolean;
  engineStatus: DownloadEngineStatus | null;
  tasks: DownloadTaskRecord[];
  defaultDownloadDir: string;
  authStates: PlatformAuthState[];

  rawUrlInput: string;
  qualityPreset: DownloadQualityPreset;
  selectedFormatId: string;
  downloadSubtitles: boolean;
  activePlatformTab: DownloadPlatformFilter;
  statusFilter: DownloadStatusFilter;
  searchQuery: string;

  probeResult: DownloadProbeResult | null;
  probeError: ErrorInfo | null;
  probeErrorPlatform: DownloadPlatform | null;
  isProbing: boolean;
  isStarting: boolean;
  isUpdatingYtDlp: boolean;
  ytDlpUpdateProgress: YtDlpUpdateProgress | null;
  loggingInPlatform: DownloadPlatform | null;
  isAccountModalOpen: boolean;
  isSupportedSitesModalOpen: boolean;

  subView: DownloadSubView;
  browserReturnSubView: 'queue' | 'bookmarks';
  bookmarks: SiteBookmarksSnapshot;
  selectedFolderSiteKey: string | null;
  folderSearchQuery: string;
  pendingBookmarkPromptTask: DownloadTaskRecord | null;
  browserState: InlineBrowserState;
  isAddingBookmark: boolean;
  isBookmarkingBrowserPage: boolean;

  setRawUrlInput: (value: string) => void;
  setQualityPreset: (preset: DownloadQualityPreset) => void;
  setSelectedFormatId: (formatId: string) => void;
  setDownloadSubtitles: (enabled: boolean) => void;
  setActivePlatformTab: (tab: DownloadPlatformFilter) => void;
  setStatusFilter: (filter: DownloadStatusFilter) => void;
  setSearchQuery: (query: string) => void;
  setAccountModalOpen: (open: boolean) => void;
  setSupportedSitesModalOpen: (open: boolean) => void;
  setSubView: (view: DownloadSubView) => void;
  selectBookmarkFolder: (siteKey: string | null) => void;
  setFolderSearchQuery: (query: string) => void;
  clearProbe: () => void;

  addBookmark: (input: AddSiteBookmarkInput) => Promise<boolean>;
  bookmarkTask: (task: DownloadTaskRecord) => Promise<boolean>;
  acceptBookmarkPrompt: () => Promise<boolean>;
  dismissBookmarkPrompt: (muteSite?: boolean) => Promise<void>;
  renameBookmarkFolder: (siteKey: string, siteName: string, color?: string) => Promise<boolean>;
  removeBookmarkFolder: (siteKey: string) => Promise<void>;
  removeBookmarkPage: (siteKey: string, pageId: string) => Promise<void>;

  openBrowserView: () => void;
  openInInlineBrowser: (url: string) => Promise<void>;
  navigateInlineBrowser: (url: string) => Promise<void>;
  browserBack: () => Promise<void>;
  browserForward: () => Promise<void>;
  browserReload: () => Promise<void>;
  bookmarkCurrentBrowserPage: () => Promise<boolean>;
  downloadCurrentBrowserPage: () => Promise<boolean>;
  popoutInlineBrowser: (url?: string) => Promise<void>;
  closeInlineBrowser: () => Promise<void>;

  initDownload: () => Promise<void>;
  refreshEngineStatus: (forceRefresh?: boolean) => Promise<void>;
  validateDownloadPaths: (
    ytDlpPath: string | null,
    jsRuntimePath: string | null
  ) => Promise<boolean>;
  updateYtDlp: (channel?: 'stable' | 'nightly') => Promise<boolean>;

  probeUrl: (rawInput?: string) => Promise<DownloadProbeResult | null>;
  startDownload: (overrides?: Partial<DownloadStartRequest>) => Promise<boolean>;
  cancelTask: (taskId: string) => Promise<void>;
  retryTask: (taskId: string) => Promise<void>;
  removeTask: (taskId: string, deleteFile?: boolean) => Promise<void>;
  clearCompleted: (platform?: DownloadPlatformFilter) => Promise<void>;
  openPlatformDir: (platform?: DownloadPlatformFilter) => Promise<void>;

  openLoginWindow: (
    platform: DownloadPlatform,
    options?: { retryTaskId?: string; reprobeUrl?: string }
  ) => Promise<boolean>;
  importCookiesFile: (
    platform: DownloadPlatform,
    options?: { retryTaskId?: string; reprobeUrl?: string }
  ) => Promise<boolean>;
  logoutPlatform: (platform: DownloadPlatform) => Promise<void>;
}

let progressUnsubscribe: (() => void) | null = null;
let authUnsubscribe: (() => void) | null = null;
let ytDlpUpdateProgressUnsubscribe: (() => void) | null = null;
let bookmarksUnsubscribe: (() => void) | null = null;
let browserStateUnsubscribe: (() => void) | null = null;
const seenCompletedTaskIds = new Set<string>();

const DEFAULT_AUTH_STATES: PlatformAuthState[] = [
  { platform: 'youtube', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
  { platform: 'x', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
  { platform: 'bilibili', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
  {
    platform: 'xiaohongshu',
    loggedIn: false,
    authSource: 'none',
    cookieCount: 0,
    cookiesFilePath: null
  },
  { platform: 'douyin', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
  { platform: 'tiktok', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
  { platform: 'other', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null }
];

export const useDownloadStore = create<DownloadStoreState>((set, get) => ({
  initialized: false,
  engineStatus: null,
  tasks: [],
  defaultDownloadDir: '',
  authStates: DEFAULT_AUTH_STATES,

  rawUrlInput: '',
  qualityPreset: 'best',
  selectedFormatId: '',
  downloadSubtitles: false,
  activePlatformTab: 'all',
  statusFilter: 'all',
  searchQuery: '',

  probeResult: null,
  probeError: null,
  probeErrorPlatform: null,
  isProbing: false,
  isStarting: false,
  isUpdatingYtDlp: false,
  ytDlpUpdateProgress: null,
  loggingInPlatform: null,
  isAccountModalOpen: false,
  isSupportedSitesModalOpen: false,

  subView: 'queue',
  browserReturnSubView: 'bookmarks',
  bookmarks: EMPTY_BOOKMARKS,
  selectedFolderSiteKey: null,
  folderSearchQuery: '',
  pendingBookmarkPromptTask: null,
  browserState: INITIAL_BROWSER_STATE,
  isAddingBookmark: false,
  isBookmarkingBrowserPage: false,

  setRawUrlInput: (value) =>
    set({
      rawUrlInput: value,
      ...(value.trim().length === 0
        ? { probeResult: null, probeError: null, probeErrorPlatform: null, selectedFormatId: '' }
        : {})
    }),
  setQualityPreset: (preset) => set({ qualityPreset: preset, selectedFormatId: '' }),
  setSelectedFormatId: (formatId) => set({ selectedFormatId: formatId }),
  setDownloadSubtitles: (enabled) => set({ downloadSubtitles: enabled }),
  setActivePlatformTab: (tab) => set({ activePlatformTab: tab }),
  setStatusFilter: (filter) => set({ statusFilter: filter }),
  setSearchQuery: (query) => set({ searchQuery: query }),
  setAccountModalOpen: (open) => set({ isAccountModalOpen: open }),
  setSupportedSitesModalOpen: (open) => set({ isSupportedSitesModalOpen: open }),
  setSubView: (subView) =>
    set((state) => ({
      subView,
      ...(subView === 'queue' || subView === 'bookmarks'
        ? { browserReturnSubView: subView }
        : { browserReturnSubView: state.browserReturnSubView })
    })),
  selectBookmarkFolder: (siteKey) =>
    set({
      selectedFolderSiteKey: siteKey,
      folderSearchQuery: '',
      ...(siteKey ? { subView: 'bookmarks' } : {})
    }),
  setFolderSearchQuery: (folderSearchQuery) => set({ folderSearchQuery }),
  clearProbe: () =>
    set({ probeResult: null, probeError: null, probeErrorPlatform: null, selectedFormatId: '' }),

  initDownload: async () => {
    const api = window.ffpgx?.download;
    if (!api) return;

    seenCompletedTaskIds.clear();

    if (progressUnsubscribe) {
      progressUnsubscribe();
      progressUnsubscribe = null;
    }
    if (typeof api.onProgress === 'function') {
      progressUnsubscribe = api.onProgress((payload) => {
        const state = get();
        let nextPromptTask = state.pendingBookmarkPromptTask;

        const completedCandidates = payload.updatedTask
          ? payload.updatedTask.status === 'completed'
            ? [payload.updatedTask]
            : []
          : payload.tasks.filter((t) => t.status === 'completed');

        for (const task of completedCandidates) {
          if (seenCompletedTaskIds.has(task.id)) continue;
          seenCompletedTaskIds.add(task.id);
          const siteInfo = resolveClientSiteKey(task.normalizedUrl || task.sourceUrl, task.siteName);
          if (!siteInfo) continue;
          const alreadyBookmarked = state.bookmarks.folders.some(
            (f) => f.siteKey === siteInfo.siteKey
          );
          const isMuted = state.bookmarks.mutedPromptSiteKeys.includes(siteInfo.siteKey);
          if (!alreadyBookmarked && !isMuted) {
            nextPromptTask = task;
          }
        }

        set({
          tasks: payload.tasks,
          ...(nextPromptTask !== state.pendingBookmarkPromptTask
            ? { pendingBookmarkPromptTask: nextPromptTask }
            : {})
        });
      });
    }

    if (authUnsubscribe) {
      authUnsubscribe();
      authUnsubscribe = null;
    }
    if (typeof api.onAuthUpdated === 'function') {
      authUnsubscribe = api.onAuthUpdated((states) => {
        set({ authStates: states });
      });
    }

    if (ytDlpUpdateProgressUnsubscribe) {
      ytDlpUpdateProgressUnsubscribe();
      ytDlpUpdateProgressUnsubscribe = null;
    }
    if (typeof api.onYtDlpUpdateProgress === 'function') {
      ytDlpUpdateProgressUnsubscribe = api.onYtDlpUpdateProgress((progress) => {
        set({ ytDlpUpdateProgress: progress });
      });
    }

    if (bookmarksUnsubscribe) {
      bookmarksUnsubscribe();
      bookmarksUnsubscribe = null;
    }
    if (typeof api.onBookmarksUpdated === 'function') {
      bookmarksUnsubscribe = api.onBookmarksUpdated((snapshot) => {
        set((state) => {
          const stillHasSelected =
            state.selectedFolderSiteKey &&
            snapshot.folders.some((f) => f.siteKey === state.selectedFolderSiteKey);
          const promptSite = state.pendingBookmarkPromptTask
            ? resolveClientSiteKey(
                state.pendingBookmarkPromptTask.normalizedUrl ||
                  state.pendingBookmarkPromptTask.sourceUrl,
                state.pendingBookmarkPromptTask.siteName
              )
            : null;
          const clearPrompt =
            promptSite &&
            (snapshot.folders.some((f) => f.siteKey === promptSite.siteKey) ||
              snapshot.mutedPromptSiteKeys.includes(promptSite.siteKey));
          return {
            bookmarks: snapshot,
            selectedFolderSiteKey: stillHasSelected ? state.selectedFolderSiteKey : null,
            ...(clearPrompt ? { pendingBookmarkPromptTask: null } : {})
          };
        });
      });
    }

    if (browserStateUnsubscribe) {
      browserStateUnsubscribe();
      browserStateUnsubscribe = null;
    }
    if (typeof api.onBrowserStateUpdated === 'function') {
      browserStateUnsubscribe = api.onBrowserStateUpdated((browserState) => {
        set({ browserState });
      });
    }

    const [engineRes, listRes, authRes, bookmarksRes, browserRes] = await Promise.all([
      api.getEngineStatus(false).catch(() => null),
      api.list().catch(() => null),
      api.getAuthStates().catch(() => null),
      typeof api.getBookmarks === 'function' ? api.getBookmarks().catch(() => null) : Promise.resolve(null),
      typeof api.getBrowserState === 'function'
        ? api.getBrowserState().catch(() => null)
        : Promise.resolve(null)
    ]);

    if (listRes && listRes.ok) {
      for (const task of listRes.data.tasks) {
        if (task.status === 'completed') {
          seenCompletedTaskIds.add(task.id);
        }
      }
    }

    set((state) => ({
      initialized: true,
      engineStatus: engineRes && engineRes.ok ? engineRes.data : state.engineStatus,
      tasks: listRes && listRes.ok ? listRes.data.tasks : state.tasks,
      defaultDownloadDir:
        listRes && listRes.ok ? listRes.data.defaultDownloadDir : state.defaultDownloadDir,
      authStates: authRes && authRes.ok ? authRes.data : state.authStates,
      bookmarks: bookmarksRes && bookmarksRes.ok ? bookmarksRes.data : state.bookmarks,
      browserState: browserRes && browserRes.ok ? browserRes.data : state.browserState
    }));
  },

  refreshEngineStatus: async (forceRefresh = true) => {
    const api = window.ffpgx?.download;
    if (!api) return;
    const res = await api.getEngineStatus(forceRefresh);
    if (res.ok) {
      set({ engineStatus: res.data });
    }
  },

  validateDownloadPaths: async (ytDlpPath, jsRuntimePath) => {
    const api = window.ffpgx?.download;
    if (!api) return false;
    const res = await api.validatePaths({
      ytDlpPath: ytDlpPath?.trim() || null,
      jsRuntimePath: jsRuntimePath?.trim() || null
    });
    if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '下载引擎路径校验失败',
        detail: res.error.message
      });
      return false;
    }
    set({ engineStatus: res.data });
    if (res.data.resolved) {
      await useWorkspaceStore.getState().updateSettings({
        customYtDlpPath: ytDlpPath?.trim() || null,
        customJsRuntimePath: jsRuntimePath?.trim() || null
      });
      useWorkspaceStore.getState().showToast({
        type: 'success',
        title: '下载内核路径已校验并保存'
      });
      return true;
    }
    useWorkspaceStore.getState().showToast({
      type: 'error',
      title: '未找到可用的 yt-dlp 或 JS 运行时',
      detail: res.data.error?.message ?? '请检查所选路径是否为有效可执行文件'
    });
    return false;
  },

  updateYtDlp: async (channel = 'stable') => {
    const api = window.ffpgx?.download;
    if (!api) return false;
    set({
      isUpdatingYtDlp: true,
      ytDlpUpdateProgress: {
        phase: 'checking',
        channel,
        message: '正在检查官方最新版本...'
      }
    });
    try {
      const res = await api.updateYtDlp({ channel });
      if (!res.ok) {
        useWorkspaceStore.getState().showToast({
          type: 'error',
          title: 'yt-dlp 更新失败',
          detail: res.error.message
        });
        return false;
      }
      set({ engineStatus: res.data });
      if (res.data.alreadyUpToDate) {
        useWorkspaceStore.getState().showToast({
          type: 'info',
          title: `yt-dlp 已是最新版本 (${res.data.ytDlpVersion ?? '最新'})`,
          detail: 'SHA-256 校验一致，无需重复下载'
        });
      } else {
        useWorkspaceStore.getState().showToast({
          type: 'success',
          title: `yt-dlp 已更新至 ${res.data.ytDlpVersion ?? '最新版本'}`,
          detail: '已保存至应用数据目录，无需重启即可生效'
        });
      }
      return true;
    } finally {
      set({ isUpdatingYtDlp: false, ytDlpUpdateProgress: null });
    }
  },

  probeUrl: async (overrideInput) => {
    const api = window.ffpgx?.download;
    if (!api) return null;
    const input = (overrideInput ?? get().rawUrlInput).trim();
    if (!input) return null;

    const detected = extractClientUrlsWithPlatform(input);
    const firstPlatform = detected[0]?.platform ?? null;

    set({ isProbing: true, probeError: null, probeErrorPlatform: null });
    try {
      const res = await api.probeUrl(input);
      if (!res.ok) {
        set({
          probeResult: null,
          probeError: res.error,
          probeErrorPlatform: firstPlatform
        });
        return null;
      }
      set({
        probeResult: res.data,
        probeError: null,
        probeErrorPlatform: null,
        selectedFormatId: ''
      });
      return res.data;
    } finally {
      set({ isProbing: false });
    }
  },

  startDownload: async (overrides = {}) => {
    const api = window.ffpgx?.download;
    if (!api) return false;
    const state = get();
    const rawInput = (overrides.rawInput ?? state.rawUrlInput).trim();
    if (!rawInput) {
      useWorkspaceStore.getState().showToast({
        type: 'info',
        title: '请先粘贴视频链接',
        detail: '支持 YouTube、X、B 站、小红书、抖音、TikTok 及 yt-dlp 通用站点链接'
      });
      return false;
    }

    const appSettings = useWorkspaceStore.getState().settings;
    const probeMatchesRawInput =
      Boolean(state.probeResult) &&
      (rawInput === state.probeResult!.normalizedUrl || rawInput === state.probeResult!.inputUrl);
    const resolvedSiteNameHint =
      overrides.siteNameHint ?? (probeMatchesRawInput ? state.probeResult?.siteName : undefined);
    set({ isStarting: true });
    try {
      const req: DownloadStartRequest = {
        rawInput,
        qualityPreset: overrides.qualityPreset ?? state.qualityPreset,
        formatId: overrides.formatId ?? (state.selectedFormatId || undefined),
        downloadSubtitles: overrides.downloadSubtitles ?? state.downloadSubtitles,
        outputRootDir: overrides.outputRootDir ?? appSettings.defaultDownloadDir,
        subfolderByPlatform:
          overrides.subfolderByPlatform ?? appSettings.downloadSubfolderByPlatform,
        platformHint:
          overrides.platformHint ??
          (probeMatchesRawInput ? state.probeResult?.platform : undefined),
        ...(resolvedSiteNameHint ? { siteNameHint: resolvedSiteNameHint } : {})
      };
      const res = await api.start(req);
      if (!res.ok) {
        useWorkspaceStore.getState().showToast({
          type: 'error',
          title: '无法启动下载任务',
          detail: res.error.message
        });
        return false;
      }

      const created = res.data;
      set((prev) => {
        const existingIds = new Set(created.map((t) => t.id));
        return {
          tasks: [...created, ...prev.tasks.filter((t) => !existingIds.has(t.id))],
          rawUrlInput: '',
          probeResult: null,
          probeError: null,
          probeErrorPlatform: null,
          selectedFormatId: ''
        };
      });

      const singleLabel =
        created[0]?.platform === 'other' && created[0]?.siteName
          ? created[0].siteName
          : created[0]
            ? PLATFORM_UI_MAP[created[0].platform].shortLabel
            : '';

      useWorkspaceStore.getState().showToast({
        type: 'success',
        title:
          created.length === 1
            ? `已加入 ${singleLabel} 下载队列`
            : `已将 ${created.length} 个在线视频加入下载队列`,
        detail: '公开视频默认免登下载，若遇权限或风控将自动提示登录或导入 cookies.txt'
      });
      return true;
    } finally {
      set({ isStarting: false });
    }
  },

  cancelTask: async (taskId) => {
    const api = window.ffpgx?.download;
    if (!api) return;
    const res = await api.cancel(taskId);
    if (res.ok && res.data) {
      set((state) => ({
        tasks: state.tasks.map((t) => (t.id === taskId ? res.data! : t))
      }));
    }
  },

  retryTask: async (taskId) => {
    const api = window.ffpgx?.download;
    if (!api) return;
    const res = await api.retry(taskId);
    if (res.ok && res.data) {
      set((state) => ({
        tasks: state.tasks.map((t) => (t.id === taskId ? res.data! : t))
      }));
    } else if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '重试下载失败',
        detail: res.error.message
      });
    }
  },

  removeTask: async (taskId, deleteFile = false) => {
    const api = window.ffpgx?.download;
    if (!api) return;
    const res = await api.remove({ taskId, deleteFile });
    if (res.ok) {
      set({ tasks: res.data });
    }
  },

  clearCompleted: async (platform = 'all') => {
    const api = window.ffpgx?.download;
    if (!api) return;
    const res = await api.clearCompleted(platform);
    if (res.ok) {
      set({ tasks: res.data });
      useWorkspaceStore.getState().showToast({
        type: 'info',
        title: '已清理已完成记录',
        detail: '本地已下载的视频文件不会被删除'
      });
    }
  },

  openPlatformDir: async (platform = 'all') => {
    const api = window.ffpgx?.download;
    if (!api) return;
    const res = await api.openPlatformDir(platform);
    if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '无法打开下载目录',
        detail: res.error.message
      });
    }
  },

  openLoginWindow: async (platform, options = {}) => {
    const api = window.ffpgx?.download;
    if (!api) return false;
    set({ loggingInPlatform: platform });
    try {
      const res = await api.openLoginWindow(platform);
      if (!res.ok) {
        useWorkspaceStore.getState().showToast({
          type: 'error',
          title: `打开 ${PLATFORM_UI_MAP[platform].label} 登录窗口失败`,
          detail: res.error.message
        });
        return false;
      }

      set((state) => ({
        authStates: state.authStates.map((item) =>
          item.platform === platform ? res.data.authState : item
        )
      }));

      if (res.data.loggedIn) {
        useWorkspaceStore.getState().showToast({
          type: 'success',
          title: `${PLATFORM_UI_MAP[platform].label} 隔离会话登录成功`,
          detail: options.retryTaskId
            ? '正在使用已登录会话自动重试下载...'
            : options.reprobeUrl
              ? '正在使用已登录会话重新解析高清画质...'
              : '后续需要权限或高清流的该平台任务将自动复用此会话'
        });

        if (options.retryTaskId) {
          await get().retryTask(options.retryTaskId);
        } else if (options.reprobeUrl) {
          await get().probeUrl(options.reprobeUrl);
        }
        return true;
      }

      if (!res.data.canceled) {
        useWorkspaceStore.getState().showToast({
          type: 'info',
          title: `未检测到 ${PLATFORM_UI_MAP[platform].label} 登录态`,
          detail: '请完成扫码或账号登录后关闭窗口，或在账号管理中导入 cookies.txt'
        });
      }
      return false;
    } finally {
      set({ loggingInPlatform: null });
    }
  },

  importCookiesFile: async (platform, options = {}) => {
    const api = window.ffpgx?.download;
    if (!api) return false;
    const res = await api.importCookiesFile({ platform });
    if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '导入 cookies.txt 失败',
        detail: res.error.message
      });
      return false;
    }
    if (res.data.canceled) return false;

    set((state) => ({
      authStates: state.authStates.map((item) =>
        item.platform === platform ? res.data.authState : item
      )
    }));

    useWorkspaceStore.getState().showToast({
      type: 'success',
      title: `已导入 ${PLATFORM_UI_MAP[platform].label} cookies.txt`
    });

    if (options.retryTaskId) {
      await get().retryTask(options.retryTaskId);
    } else if (options.reprobeUrl) {
      await get().probeUrl(options.reprobeUrl);
    }
    return true;
  },

  logoutPlatform: async (platform) => {
    const api = window.ffpgx?.download;
    if (!api) return;
    const res = await api.logoutPlatform(platform);
    if (res.ok) {
      set((state) => ({
        authStates: state.authStates.map((item) =>
          item.platform === platform ? res.data : item
        )
      }));
      useWorkspaceStore.getState().showToast({
        type: 'info',
        title: `已清除 ${PLATFORM_UI_MAP[platform].label} 登录会话`,
        detail: '后续公开视频将恢复免登下载模式'
      });
    }
  },

  addBookmark: async (input) => {
    const api = window.ffpgx?.download;
    if (!api?.addBookmark) return false;
    set({ isAddingBookmark: true });
    try {
      const res = await api.addBookmark(input);
      if (!res.ok) {
        useWorkspaceStore.getState().showToast({
          type: 'error',
          title: '添加站点收藏失败',
          detail: res.error.message
        });
        return false;
      }
      set({ bookmarks: res.data.snapshot });
      useWorkspaceStore.getState().showToast({
        type: 'success',
        title: res.data.createdFolder
          ? `已新建「${res.data.folder.siteName}」收藏文件夹`
          : `已归类到「${res.data.folder.siteName}」文件夹`,
        detail: res.data.page?.title
      });
      return true;
    } finally {
      set({ isAddingBookmark: false });
    }
  },

  bookmarkTask: async (task) => {
    const ok = await get().addBookmark({
      rawInput: task.normalizedUrl || task.sourceUrl,
      title: task.title,
      author: task.author,
      durationSec: task.durationSec,
      resolution: task.resolution,
      downloadedPath: task.outputPath,
      sourceThumbnailPath: task.thumbnailPath,
      remoteThumbnailUrl:
        task.thumbnailUrl && /^https?:\/\//i.test(task.thumbnailUrl) && !task.thumbnailUrl.includes('127.0.0.1')
          ? task.thumbnailUrl
          : undefined
    });
    if (ok && get().pendingBookmarkPromptTask?.id === task.id) {
      set({ pendingBookmarkPromptTask: null });
    }
    return ok;
  },

  acceptBookmarkPrompt: async () => {
    const task = get().pendingBookmarkPromptTask;
    if (!task) return false;
    return get().bookmarkTask(task);
  },

  dismissBookmarkPrompt: async (muteSite = false) => {
    const task = get().pendingBookmarkPromptTask;
    set({ pendingBookmarkPromptTask: null });
    if (muteSite && task) {
      const siteInfo = resolveClientSiteKey(task.normalizedUrl || task.sourceUrl, task.siteName);
      const api = window.ffpgx?.download;
      if (siteInfo && api?.muteBookmarkPrompt) {
        const res = await api.muteBookmarkPrompt(siteInfo.siteKey);
        if (res.ok) {
          set({ bookmarks: res.data });
        }
      }
    }
  },

  renameBookmarkFolder: async (siteKey, siteName, color) => {
    const api = window.ffpgx?.download;
    if (!api?.renameBookmarkFolder) return false;
    const res = await api.renameBookmarkFolder({ siteKey, siteName, color });
    if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '更新站点文件夹失败',
        detail: res.error.message
      });
      return false;
    }
    set({ bookmarks: res.data });
    return true;
  },

  removeBookmarkFolder: async (siteKey) => {
    const api = window.ffpgx?.download;
    if (!api?.removeBookmarkFolder) return;
    const res = await api.removeBookmarkFolder(siteKey);
    if (res.ok) {
      set((state) => ({
        bookmarks: res.data,
        selectedFolderSiteKey:
          state.selectedFolderSiteKey === siteKey ? null : state.selectedFolderSiteKey
      }));
      useWorkspaceStore.getState().showToast({
        type: 'info',
        title: '已删除该站点收藏文件夹'
      });
    }
  },

  removeBookmarkPage: async (siteKey, pageId) => {
    const api = window.ffpgx?.download;
    if (!api?.removeBookmarkPage) return;
    const res = await api.removeBookmarkPage({ siteKey, pageId });
    if (res.ok) {
      set({ bookmarks: res.data });
    }
  },

  openBrowserView: () => {
    const state = get();
    const returnView =
      state.subView === 'queue' || state.subView === 'bookmarks'
        ? state.subView
        : state.browserReturnSubView;
    if (state.browserState.isOpen && state.browserState.url) {
      set({ subView: 'browser', browserReturnSubView: returnView });
      return;
    }
    const activeFolder = state.selectedFolderSiteKey
      ? state.bookmarks.folders.find((f) => f.siteKey === state.selectedFolderSiteKey)
      : null;
    if (activeFolder) {
      void get().openInInlineBrowser(activeFolder.homeUrl);
      return;
    }
    if (state.bookmarks.folders[0]) {
      void get().openInInlineBrowser(state.bookmarks.folders[0].homeUrl);
      return;
    }
    set({ subView: 'browser', browserReturnSubView: returnView });
  },

  openInInlineBrowser: async (url) => {
    const api = window.ffpgx?.download;
    if (!api?.openBrowser) return;
    const currentSubView = get().subView;
    const returnView =
      currentSubView === 'queue' || currentSubView === 'bookmarks'
        ? currentSubView
        : get().browserReturnSubView;
    set({
      subView: 'browser',
      browserReturnSubView: returnView,
      isSupportedSitesModalOpen: false
    });
    const res = await api.openBrowser(url);
    if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '打开内置浏览器失败',
        detail: res.error.message
      });
      return;
    }
    set({ browserState: res.data });
  },

  navigateInlineBrowser: async (url) => {
    const api = window.ffpgx?.download;
    if (!api?.navigateBrowser) return;
    const res = await api.navigateBrowser(url);
    if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '页面跳转失败',
        detail: res.error.message
      });
      return;
    }
    set({ browserState: res.data });
  },

  browserBack: async () => {
    const api = window.ffpgx?.download;
    if (!api?.goBackBrowser) return;
    const res = await api.goBackBrowser();
    if (res.ok) set({ browserState: res.data });
  },

  browserForward: async () => {
    const api = window.ffpgx?.download;
    if (!api?.goForwardBrowser) return;
    const res = await api.goForwardBrowser();
    if (res.ok) set({ browserState: res.data });
  },

  browserReload: async () => {
    const api = window.ffpgx?.download;
    if (!api?.reloadBrowser) return;
    const res = await api.reloadBrowser();
    if (res.ok) set({ browserState: res.data });
  },

  bookmarkCurrentBrowserPage: async () => {
    const api = window.ffpgx?.download;
    if (!api?.bookmarkCurrentBrowserPage) return false;
    set({ isBookmarkingBrowserPage: true });
    try {
      const res = await api.bookmarkCurrentBrowserPage();
      if (!res.ok) {
        useWorkspaceStore.getState().showToast({
          type: 'error',
          title: '收藏当前页面失败',
          detail: res.error.message
        });
        return false;
      }
      set({ bookmarks: res.data.snapshot });
      useWorkspaceStore.getState().showToast({
        type: 'success',
        title: `已收藏到「${res.data.folder.siteName}」文件夹`,
        detail: res.data.page?.title
      });
      return true;
    } finally {
      set({ isBookmarkingBrowserPage: false });
    }
  },

  downloadCurrentBrowserPage: async () => {
    const currentUrl = get().browserState.url?.trim();
    if (!currentUrl) {
      useWorkspaceStore.getState().showToast({
        type: 'info',
        title: '当前页面暂无可下载链接'
      });
      return false;
    }
    const ok = await get().startDownload({ rawInput: currentUrl });
    if (ok) {
      useWorkspaceStore.getState().showToast({
        type: 'success',
        title: '已将当前浏览页加入下载队列',
        detail: '已自动复用当前内置浏览器会话 Cookie，可随时切回下载队列查看进度'
      });
    }
    return ok;
  },

  popoutInlineBrowser: async (url) => {
    const api = window.ffpgx?.download;
    if (!api?.popoutBrowser) return;
    const res = await api.popoutBrowser(url);
    if (!res.ok) {
      useWorkspaceStore.getState().showToast({
        type: 'error',
        title: '拆出独立浏览窗口失败',
        detail: res.error.message
      });
      return;
    }
    set({ browserState: res.data });
  },

  closeInlineBrowser: async () => {
    const api = window.ffpgx?.download;
    if (api?.closeBrowser) {
      const res = await api.closeBrowser();
      if (res.ok) {
        set({ browserState: res.data });
      }
    } else {
      set({ browserState: INITIAL_BROWSER_STATE });
    }
    set({ subView: get().browserReturnSubView });
  }
}));
