import { create } from 'zustand';
import type {
  DownloadEngineStatus,
  DownloadPlatform,
  DownloadPlatformFilter,
  DownloadProbeResult,
  DownloadQualityPreset,
  DownloadStartRequest,
  DownloadTaskRecord,
  ErrorInfo,
  PlatformAuthState,
  YtDlpUpdateProgress
} from '@shared/types';
import { PLATFORM_UI_MAP, extractClientUrlsWithPlatform } from '@renderer/utils/downloadHelpers';
import { useWorkspaceStore } from './useWorkspaceStore';

export type DownloadStatusFilter = 'all' | 'active' | 'completed' | 'attention';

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

  setRawUrlInput: (value: string) => void;
  setQualityPreset: (preset: DownloadQualityPreset) => void;
  setSelectedFormatId: (formatId: string) => void;
  setDownloadSubtitles: (enabled: boolean) => void;
  setActivePlatformTab: (tab: DownloadPlatformFilter) => void;
  setStatusFilter: (filter: DownloadStatusFilter) => void;
  setSearchQuery: (query: string) => void;
  setAccountModalOpen: (open: boolean) => void;
  clearProbe: () => void;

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
  clearProbe: () =>
    set({ probeResult: null, probeError: null, probeErrorPlatform: null, selectedFormatId: '' }),

  initDownload: async () => {
    const api = window.ffpgx?.download;
    if (!api) return;

    if (progressUnsubscribe) {
      progressUnsubscribe();
      progressUnsubscribe = null;
    }
    if (typeof api.onProgress === 'function') {
      progressUnsubscribe = api.onProgress((payload) => {
        set({ tasks: payload.tasks });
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

    const [engineRes, listRes, authRes] = await Promise.all([
      api.getEngineStatus(false).catch(() => null),
      api.list().catch(() => null),
      api.getAuthStates().catch(() => null)
    ]);

    set((state) => ({
      initialized: true,
      engineStatus: engineRes && engineRes.ok ? engineRes.data : state.engineStatus,
      tasks: listRes && listRes.ok ? listRes.data.tasks : state.tasks,
      defaultDownloadDir:
        listRes && listRes.ok ? listRes.data.defaultDownloadDir : state.defaultDownloadDir,
      authStates: authRes && authRes.ok ? authRes.data : state.authStates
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
  }
}));
