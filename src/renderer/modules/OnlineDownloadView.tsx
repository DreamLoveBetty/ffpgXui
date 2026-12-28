import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  CloudDownload,
  Download,
  FolderOpen,
  Globe,
  KeyRound,
  ListVideo,
  Loader2,
  Lock,
  LogOut,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Subtitles,
  Upload,
  Video,
  X,
  XCircle
} from 'lucide-react';
import type {
  DownloadQualityPreset,
  DownloadTaskRecord
} from '@shared/types';
import { DownloadTaskCard } from '@renderer/components/Download/DownloadTaskCard';
import { InlineBrowserPanel } from '@renderer/components/Download/InlineBrowserPanel';
import { SiteBookmarkPageCard } from '@renderer/components/Download/SiteBookmarkPageCard';
import { SiteFolderPocketCard } from '@renderer/components/Download/SiteFolderPocketCard';
import {
  MiniFolderGlyph,
  SiteFolderSidebar
} from '@renderer/components/Download/SiteFolderSidebar';
import { useDownloadStore, type DownloadStatusFilter } from '@renderer/stores/useDownloadStore';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import {
  PLATFORM_FILTER_TABS,
  PLATFORM_ORDER,
  PLATFORM_UI_MAP,
  QUALITY_PRESET_OPTIONS,
  extractClientUrlsWithPlatform,
  normalizeClientBookmarkUrl,
  resolveClientSiteKey
} from '@renderer/utils/downloadHelpers';
import {
  formatBytes,
  formatTimecode,
  getRevealInFolderLabel
} from '@renderer/utils/formatters';

const PROXY_MODE_LABELS: Record<string, string> = {
  system: '系统代理',
  custom: '自定义代理',
  direct: '直连'
};

export function OnlineDownloadView() {
  const settings = useWorkspaceStore((s) => s.settings);
  const platform = useWorkspaceStore((s) => s.platformInfo?.platform);
  const updateSettings = useWorkspaceStore((s) => s.updateSettings);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const importFilePaths = useWorkspaceStore((s) => s.importFilePaths);
  const addFilesToBatchQueue = useWorkspaceStore((s) => s.addFilesToBatchQueue);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const engineStatus = useDownloadStore((s) => s.engineStatus);
  const tasks = useDownloadStore((s) => s.tasks);
  const defaultDownloadDir = useDownloadStore((s) => s.defaultDownloadDir);
  const authStates = useDownloadStore((s) => s.authStates);
  const rawUrlInput = useDownloadStore((s) => s.rawUrlInput);
  const qualityPreset = useDownloadStore((s) => s.qualityPreset);
  const selectedFormatId = useDownloadStore((s) => s.selectedFormatId);
  const downloadSubtitles = useDownloadStore((s) => s.downloadSubtitles);
  const activePlatformTab = useDownloadStore((s) => s.activePlatformTab);
  const statusFilter = useDownloadStore((s) => s.statusFilter);
  const searchQuery = useDownloadStore((s) => s.searchQuery);
  const probeResult = useDownloadStore((s) => s.probeResult);
  const probeError = useDownloadStore((s) => s.probeError);
  const probeErrorPlatform = useDownloadStore((s) => s.probeErrorPlatform);
  const isProbing = useDownloadStore((s) => s.isProbing);
  const isStarting = useDownloadStore((s) => s.isStarting);
  const loggingInPlatform = useDownloadStore((s) => s.loggingInPlatform);
  const isAccountModalOpen = useDownloadStore((s) => s.isAccountModalOpen);
  const subView = useDownloadStore((s) => s.subView);
  const bookmarks = useDownloadStore((s) => s.bookmarks);
  const selectedFolderSiteKey = useDownloadStore((s) => s.selectedFolderSiteKey);
  const folderSearchQuery = useDownloadStore((s) => s.folderSearchQuery);
  const pendingBookmarkPromptTask = useDownloadStore((s) => s.pendingBookmarkPromptTask);
  const browserState = useDownloadStore((s) => s.browserState);
  const isAddingBookmark = useDownloadStore((s) => s.isAddingBookmark);

  const setRawUrlInput = useDownloadStore((s) => s.setRawUrlInput);
  const setQualityPreset = useDownloadStore((s) => s.setQualityPreset);
  const setSelectedFormatId = useDownloadStore((s) => s.setSelectedFormatId);
  const setDownloadSubtitles = useDownloadStore((s) => s.setDownloadSubtitles);
  const setActivePlatformTab = useDownloadStore((s) => s.setActivePlatformTab);
  const setStatusFilter = useDownloadStore((s) => s.setStatusFilter);
  const setSearchQuery = useDownloadStore((s) => s.setSearchQuery);
  const setAccountModalOpen = useDownloadStore((s) => s.setAccountModalOpen);
  const setSubView = useDownloadStore((s) => s.setSubView);
  const selectBookmarkFolder = useDownloadStore((s) => s.selectBookmarkFolder);
  const setFolderSearchQuery = useDownloadStore((s) => s.setFolderSearchQuery);
  const clearProbe = useDownloadStore((s) => s.clearProbe);
  const probeUrl = useDownloadStore((s) => s.probeUrl);
  const startDownload = useDownloadStore((s) => s.startDownload);
  const cancelTask = useDownloadStore((s) => s.cancelTask);
  const retryTask = useDownloadStore((s) => s.retryTask);
  const removeTask = useDownloadStore((s) => s.removeTask);
  const clearCompleted = useDownloadStore((s) => s.clearCompleted);
  const openPlatformDir = useDownloadStore((s) => s.openPlatformDir);
  const openLoginWindow = useDownloadStore((s) => s.openLoginWindow);
  const importCookiesFile = useDownloadStore((s) => s.importCookiesFile);
  const logoutPlatform = useDownloadStore((s) => s.logoutPlatform);
  const addBookmark = useDownloadStore((s) => s.addBookmark);
  const bookmarkTask = useDownloadStore((s) => s.bookmarkTask);
  const acceptBookmarkPrompt = useDownloadStore((s) => s.acceptBookmarkPrompt);
  const dismissBookmarkPrompt = useDownloadStore((s) => s.dismissBookmarkPrompt);
  const renameBookmarkFolder = useDownloadStore((s) => s.renameBookmarkFolder);
  const removeBookmarkFolder = useDownloadStore((s) => s.removeBookmarkFolder);
  const removeBookmarkPage = useDownloadStore((s) => s.removeBookmarkPage);
  const openInInlineBrowser = useDownloadStore((s) => s.openInInlineBrowser);

  const [expandedStderrId, setExpandedStderrId] = useState<string | null>(null);
  const [failedProbeThumbUrl, setFailedProbeThumbUrl] = useState<string | null>(null);
  const [bookmarkUrlInput, setBookmarkUrlInput] = useState('');
  const [showFolderAddInput, setShowFolderAddInput] = useState(false);
  const [folderAddUrl, setFolderAddUrl] = useState('');
  const [browserSidebarVisible, setBrowserSidebarVisible] = useState(true);

  const revealLabel = getRevealInFolderLabel(platform, 'show');
  const detectedUrls = useMemo(() => extractClientUrlsWithPlatform(rawUrlInput), [rawUrlInput]);
  const supportedDetected = useMemo(
    () => detectedUrls.filter((item) => item.platform !== null),
    [detectedUrls]
  );
  const unsupportedCount = detectedUrls.length - supportedDetected.length;

  const platformCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: tasks.length,
      youtube: 0,
      x: 0,
      bilibili: 0,
      xiaohongshu: 0,
      douyin: 0,
      tiktok: 0,
      other: 0
    };
    for (const task of tasks) {
      counts[task.platform] = (counts[task.platform] ?? 0) + 1;
    }
    return counts;
  }, [tasks]);

  const loggedInCount = useMemo(
    () => authStates.filter((s) => s.loggedIn).length,
    [authStates]
  );

  const totalBookmarkedPages = useMemo(
    () => bookmarks.folders.reduce((sum, folder) => sum + folder.pages.length, 0),
    [bookmarks.folders]
  );

  const bookmarkedNormalizedUrls = useMemo(() => {
    const set = new Set<string>();
    for (const folder of bookmarks.folders) {
      for (const page of folder.pages) {
        set.add(page.normalizedUrl);
      }
    }
    return set;
  }, [bookmarks.folders]);

  const completedOutputByUrl = useMemo(() => {
    const map = new Map<string, string>();
    for (const task of tasks) {
      if (task.status === 'completed' && task.outputPath) {
        map.set(normalizeClientBookmarkUrl(task.normalizedUrl || task.sourceUrl), task.outputPath);
      }
    }
    return map;
  }, [tasks]);

  const activeFolder = useMemo(
    () =>
      selectedFolderSiteKey
        ? bookmarks.folders.find((f) => f.siteKey === selectedFolderSiteKey) ?? null
        : null,
    [bookmarks.folders, selectedFolderSiteKey]
  );

  const filteredFolderPages = useMemo(() => {
    if (!activeFolder) return [];
    const q = folderSearchQuery.trim().toLowerCase();
    if (!q) return activeFolder.pages;
    return activeFolder.pages.filter((page) => {
      const hay = `${page.title} ${page.author ?? ''} ${page.url} ${page.resolution ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeFolder, folderSearchQuery]);

  const promptSiteInfo = useMemo(() => {
    if (!pendingBookmarkPromptTask) return null;
    return resolveClientSiteKey(
      pendingBookmarkPromptTask.normalizedUrl || pendingBookmarkPromptTask.sourceUrl,
      pendingBookmarkPromptTask.siteName
    );
  }, [pendingBookmarkPromptTask]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (activePlatformTab !== 'all' && task.platform !== activePlatformTab) {
        return false;
      }
      if (statusFilter === 'active') {
        if (
          task.status !== 'probing' &&
          task.status !== 'queued' &&
          task.status !== 'downloading' &&
          task.status !== 'merging'
        ) {
          return false;
        }
      } else if (statusFilter === 'completed') {
        if (task.status !== 'completed') return false;
      } else if (statusFilter === 'attention') {
        if (task.status !== 'auth_required' && task.status !== 'failed') return false;
      }
      if (q) {
        const hay = `${task.title} ${task.author ?? ''} ${task.siteName ?? ''} ${task.sourceUrl} ${task.outputPath ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, activePlatformTab, statusFilter, searchQuery]);

  const effectiveRootDir = settings.defaultDownloadDir || defaultDownloadDir || '~/Downloads/ffpgXui';

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setRawUrlInput(rawUrlInput.trim() ? `${rawUrlInput.trim()}\n${text.trim()}` : text.trim());
      } else {
        showToast({ type: 'info', title: '剪贴板为空' });
      }
    } catch {
      showToast({
        type: 'info',
        title: '请直接在输入框内使用快捷键粘贴（⌘V / Ctrl+V）'
      });
    }
  };

  const handleBrowseDownloadDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择在线视频下载保存根目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      await updateSettings({ defaultDownloadDir: res.data.dirPath });
    }
  };

  const handleImportToAssets = async (task: DownloadTaskRecord) => {
    if (!task.outputPath) return;
    await importFilePaths([task.outputPath]);
  };

  const handleSendToBatchConvert = async (task: DownloadTaskRecord) => {
    if (!task.outputPath) return;
    await addFilesToBatchQueue([task.outputPath]);
    setActiveModule('batch-convert');
  };

  const handleSelectProbeFormat = (formatId: string) => {
    if (formatId === '__login_hd__' && probeResult) {
      void openLoginWindow(probeResult.platform, { reprobeUrl: probeResult.normalizedUrl });
      return;
    }
    setSelectedFormatId(formatId);
  };

  const handleQuickAddBookmark = async () => {
    const trimmed = bookmarkUrlInput.trim();
    if (!trimmed) return;
    const ok = await addBookmark({ rawInput: trimmed });
    if (ok) {
      setBookmarkUrlInput('');
    }
  };

  const handlePasteBookmarkClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setBookmarkUrlInput(text.trim());
      } else {
        showToast({ type: 'info', title: '剪贴板为空' });
      }
    } catch {
      showToast({
        type: 'info',
        title: '请在收藏网址框内使用快捷键粘贴（⌘V / Ctrl+V）'
      });
    }
  };

  const handleAddPageInsideFolder = async () => {
    const trimmed = folderAddUrl.trim();
    if (!trimmed) return;
    const ok = await addBookmark({ rawInput: trimmed });
    if (ok) {
      setFolderAddUrl('');
      setShowFolderAddInput(false);
    }
  };

  const handleOpenBrowserTab = () => {
    if (browserState.isOpen && browserState.url) {
      setSubView('browser');
      return;
    }
    if (activeFolder) {
      void openInInlineBrowser(activeFolder.homeUrl);
      return;
    }
    if (bookmarks.folders[0]) {
      void openInInlineBrowser(bookmarks.folders[0].homeUrl);
      return;
    }
    setSubView('browser');
  };

  const isExpandedBookmarksThreeColumn = subView === 'bookmarks' && Boolean(activeFolder);
  const isBrowserView = subView === 'browser';

  const renderSmartPromptBanner = () => {
    if (!pendingBookmarkPromptTask || !promptSiteInfo) return null;
    return (
      <div
        role="region"
        aria-label="下载完成站点收藏提示"
        className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.09] px-4 py-2 text-[11px] text-amber-950 dark:text-amber-100"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span className="truncate font-medium">
            刚下载完来自「{promptSiteInfo.siteName} ({promptSiteInfo.siteKey})」的视频，是否将该站点加入收藏文件夹？
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void acceptBookmarkPrompt()}
            className="pressable flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
          >
            <Star className="h-3 w-3 fill-current" />
            <span>加入站点收藏</span>
          </button>
          <button
            type="button"
            onClick={() => void dismissBookmarkPrompt(true)}
            className="glass-chip pressable rounded-full px-2.5 py-1 text-[10px] font-medium text-ink-3 hover:text-ink"
          >
            不再提示
          </button>
          <button
            type="button"
            aria-label="暂时关闭收藏提示"
            onClick={() => void dismissBookmarkPrompt(false)}
            className="rounded-lg p-1 text-ink-muted hover:bg-black/5 hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  };

  const renderModeSwitcher = () => (
    <div
      role="group"
      aria-label="在线下载视图切换"
      className="glass-segment-track flex items-center gap-1 rounded-full p-1"
    >
      <button
        type="button"
        aria-pressed={subView === 'queue'}
        onClick={() => setSubView('queue')}
        className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] transition-all ${
          subView === 'queue'
            ? 'glass-segment-thumb font-semibold text-ink'
            : 'font-medium text-ink-3 hover:text-ink'
        }`}
      >
        <ListVideo className="h-3.5 w-3.5" />
        <span>下载队列</span>
        <span className="text-[10px] tabular-nums opacity-70">{tasks.length}</span>
      </button>

      <button
        type="button"
        aria-pressed={subView === 'bookmarks'}
        onClick={() => setSubView('bookmarks')}
        className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] transition-all ${
          subView === 'bookmarks'
            ? 'glass-segment-thumb font-semibold text-ink'
            : 'font-medium text-ink-3 hover:text-ink'
        }`}
      >
        <Star
          className={`h-3.5 w-3.5 ${
            subView === 'bookmarks' ? 'fill-[#EA580C] text-[#EA580C]' : ''
          }`}
        />
        <span>站点收藏</span>
        {bookmarks.folders.length > 0 && (
          <span className="text-[10px] tabular-nums opacity-70">
            {bookmarks.folders.length}站·{totalBookmarkedPages}页
          </span>
        )}
      </button>

      <button
        type="button"
        aria-pressed={subView === 'browser'}
        onClick={handleOpenBrowserTab}
        className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] transition-all ${
          subView === 'browser'
            ? 'glass-segment-thumb font-semibold text-ink'
            : 'font-medium text-ink-3 hover:text-ink'
        }`}
      >
        <Globe className="h-3.5 w-3.5" />
        <span>内置浏览器</span>
        {browserState.isOpen && (
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        )}
      </button>
    </div>
  );

  return (
    <section
      aria-label="在线视频下载工作区"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5"
    >
      {/* State 2 (Expanded Folder 3-Column) & State 3 (Built-in Browser) */}
      {isExpandedBookmarksThreeColumn && activeFolder ? (
        <div className="flex min-h-0 min-w-0 flex-1 gap-2.5">
          {/* Middle Column: Categorized Site Folders Drawer */}
          <SiteFolderSidebar
            folders={bookmarks.folders}
            selectedSiteKey={activeFolder.siteKey}
            browserOpen={browserState.isOpen}
            onBackToOverview={() => selectBookmarkFolder(null)}
            onSelectFolder={(key) => selectBookmarkFolder(key)}
            onQuickAddUrl={(raw) => addBookmark({ rawInput: raw })}
            onGoToQueue={() => setSubView('queue')}
            onGoToBrowser={handleOpenBrowserTab}
          />

          {/* Right Column: Active Folder Header + 4-Cards-Per-Row Detailed Grid */}
          <div className="glass-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* Folder Header Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line/[0.07] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <MiniFolderGlyph color={activeFolder.color} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="truncate text-[15px] font-bold text-ink">
                      {activeFolder.siteName}
                    </h1>
                    <span className="glass-chip rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums text-ink-3">
                      {activeFolder.pages.length} 个收藏页面
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-ink-muted">{activeFolder.domain}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="glass-input flex items-center gap-1.5 rounded-full px-3 py-1">
                  <Search className="h-3.5 w-3.5 text-ink-subtle" />
                  <input
                    type="text"
                    aria-label="在当前文件夹内搜索"
                    value={folderSearchQuery}
                    onChange={(e) => setFolderSearchQuery(e.target.value)}
                    placeholder="在当前文件夹内搜索..."
                    className="w-40 bg-transparent text-[11px] text-ink placeholder:text-ink-subtle focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void openInInlineBrowser(activeFolder.homeUrl)}
                  className="pressable flex items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>浏览站点首页</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowFolderAddInput((prev) => !prev)}
                  className="glass-chip pressable flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold text-ink hover:bg-surface"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>添加页面</span>
                </button>
              </div>
            </div>

            {/* Optional Add-Page Bar Inside Active Folder */}
            {showFolderAddInput && (
              <div className="flex items-center gap-2 border-b border-line/[0.07] bg-surface/55 px-4 py-2.5">
                <input
                  type="text"
                  autoFocus
                  aria-label="添加当前站点页面链接"
                  value={folderAddUrl}
                  onChange={(e) => setFolderAddUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleAddPageInsideFolder();
                    if (e.key === 'Escape') setShowFolderAddInput(false);
                  }}
                  placeholder={`粘贴 ${activeFolder.siteName} 或任意视频页链接，自动按站点归类...`}
                  className="glass-input min-w-0 flex-1 rounded-xl px-3 py-1.5 text-[11px] text-ink placeholder:text-ink-subtle"
                />
                <button
                  type="button"
                  disabled={isAddingBookmark || !folderAddUrl.trim()}
                  onClick={() => void handleAddPageInsideFolder()}
                  className="pressable rounded-full bg-primary px-3.5 py-1.5 text-[11px] font-semibold text-on-primary disabled:opacity-45"
                >
                  加入收藏
                </button>
                <button
                  type="button"
                  aria-label="关闭添加页面输入框"
                  onClick={() => setShowFolderAddInput(false)}
                  className="rounded-lg p-1 text-ink-muted hover:bg-fill hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Right Workspace Scrollable 4-Columns Card Grid */}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {filteredFolderPages.length === 0 ? (
                <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-line/[0.14] bg-surface/40 p-6 text-center">
                  <Star className="mb-2 h-8 w-8 text-ink-subtle" />
                  <div className="text-[13px] font-semibold text-ink">
                    {folderSearchQuery.trim()
                      ? '未匹配到相关收藏页面'
                      : `「${activeFolder.siteName}」文件夹内暂无具体页面`}
                  </div>
                  <div className="mt-1 text-[11px] text-ink-muted">
                    点击右上角「浏览站点首页」在内置浏览器逛站时可随时收藏任意视频页，或点击「添加页面」粘贴链接。
                  </div>
                </div>
              ) : (
                <div
                  data-testid="folder-pages-grid"
                  className="grid grid-cols-2 content-start gap-3.5 lg:grid-cols-4"
                >
                  {filteredFolderPages.map((page) => (
                    <SiteBookmarkPageCard
                      key={page.id}
                      folder={activeFolder}
                      page={page}
                      downloadedOutputPath={completedOutputByUrl.get(page.normalizedUrl)}
                      onBrowsePage={(url) => void openInInlineBrowser(url)}
                      onDownloadPage={(url) => void startDownload({ rawInput: url })}
                      onImportLocalVideo={(filePath) => void importFilePaths([filePath])}
                      onRemovePage={(siteKey, pageId) => void removeBookmarkPage(siteKey, pageId)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : isBrowserView ? (
        <div className="flex min-h-0 min-w-0 flex-1 gap-2.5">
          {browserSidebarVisible && bookmarks.folders.length > 0 && (
            <SiteFolderSidebar
              folders={bookmarks.folders}
              selectedSiteKey={browserState.siteKey ?? selectedFolderSiteKey}
              browserOpen={browserState.isOpen}
              onBackToOverview={() => {
                selectBookmarkFolder(null);
                setSubView('bookmarks');
              }}
              onSelectFolder={(siteKey) => {
                selectBookmarkFolder(siteKey);
                setSubView('bookmarks');
              }}
              onQuickAddUrl={(raw) => addBookmark({ rawInput: raw })}
              onGoToQueue={() => setSubView('queue')}
              onGoToBrowser={() => setSubView('browser')}
            />
          )}

          <InlineBrowserPanel
            browserState={browserState}
            sidebarVisible={browserSidebarVisible}
            onToggleSidebar={() => setBrowserSidebarVisible((prev) => !prev)}
            onBackToBookmarks={() => setSubView('bookmarks')}
          />
        </div>
      ) : (
        <>
          {/* Shared Top Header for Queue View & State 1 Folder Overview */}
          <div className="glass-panel flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="flex items-center gap-3">
              <div className="glass-chip flex h-9 w-9 items-center justify-center !rounded-xl text-ink">
                <CloudDownload className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-[15px] font-bold text-ink">在线视频下载</h1>
                  <span className="glass-chip hidden px-2 py-0.5 text-[10px] font-medium text-ink-3 xl:inline-flex">
                    YouTube · X · B站 · 小红书 · 抖音 · TikTok · 通用站点
                  </span>
                </div>
                <p className="text-[11px] text-ink-muted">
                  {subView === 'bookmarks'
                    ? '按站点文件夹自动归类收藏，点击文件夹展开查看全部页面并内置浏览'
                    : '支持 6 大核心平台及 PornHub / XVideos / XHamster 等 1,700+ 站点，按平台/站点名自动建子目录归档'}
                </p>
              </div>
            </div>

            {renderModeSwitcher()}

            <div className="flex flex-wrap items-center gap-2">
              {/* Engine Status Pill */}
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="glass-chip pressable flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium text-ink-2 hover:text-ink"
                title="点击前往设置检查或更新 yt-dlp / Deno 内核"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    engineStatus?.resolved ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                <span>
                  {engineStatus?.resolved
                    ? `yt-dlp ${engineStatus.ytDlpVersion ?? ''}${
                        engineStatus.jsRuntimeKind !== 'none'
                          ? ` · ${engineStatus.jsRuntimeKind}`
                          : ''
                      }`
                    : 'yt-dlp 未就绪'}
                </span>
              </button>

              {/* Proxy Mode Pill */}
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="glass-chip pressable flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium text-ink-2 hover:text-ink"
                title="点击配置下载代理"
              >
                <Globe className="h-3.5 w-3.5 text-ink-muted" />
                <span>{PROXY_MODE_LABELS[settings.downloadProxyMode] ?? '系统代理'}</span>
              </button>

              {/* Per-Platform Isolated Auth Manager */}
              <button
                type="button"
                onClick={() => setAccountModalOpen(true)}
                className="glass-chip pressable flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-ink hover:bg-surface/90"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>
                  平台账号{loggedInCount > 0 ? ` (${loggedInCount} 已登录)` : '（免登模式）'}
                </span>
              </button>
            </div>
          </div>

          {/* Non-Blocking Post-Download Smart Bookmark Prompt Banner */}
          {renderSmartPromptBanner()}

          {subView === 'bookmarks' ? (
            <>
              {/* State 1: Compact Quick-Add Bookmark Bar */}
              <div className="glass-panel flex items-center gap-2 px-4 py-2.5">
                <div className="glass-composer flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-1.5">
                  <input
                    type="text"
                    aria-label="收藏站点网址输入框"
                    value={bookmarkUrlInput}
                    onChange={(e) => setBookmarkUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleQuickAddBookmark();
                    }}
                    placeholder="粘贴任意站点首页或视频页链接，自动按主域名归入对应站点文件夹..."
                    className="min-w-0 flex-1 border-0 bg-transparent text-[12px] text-ink placeholder:text-ink-subtle shadow-none focus:outline-none focus:ring-0"
                  />
                  {bookmarkUrlInput.trim() && (
                    <button
                      type="button"
                      aria-label="清空收藏网址输入"
                      onClick={() => setBookmarkUrlInput('')}
                      className="rounded-lg p-1 text-ink-muted hover:bg-fill hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handlePasteBookmarkClipboard()}
                  className="glass-chip pressable flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-ink-2 hover:text-ink"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  <span>粘贴</span>
                </button>

                <button
                  type="button"
                  disabled={isAddingBookmark || !bookmarkUrlInput.trim()}
                  onClick={() => void handleQuickAddBookmark()}
                  className="pressable flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-primary px-4 text-[11px] font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-45"
                >
                  {isAddingBookmark ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>添加收藏</span>
                </button>
              </div>

              {/* State 1: 5-Columns Tactile Site Folder Pockets Grid */}
              <div className="glass-panel min-h-0 flex-1 overflow-y-auto p-5">
                {bookmarks.folders.length === 0 ? (
                  <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-line/[0.14] bg-surface/40 p-8 text-center">
                    <Star className="mb-3 h-9 w-9 text-ink-subtle" />
                    <div className="text-[14px] font-semibold text-ink">还没有收藏的站点文件夹</div>
                    <div className="mt-1.5 max-w-md text-[11px] leading-relaxed text-ink-muted">
                      在上方输入或粘贴任意网站首页/视频页链接，或者下载完任意视频后点击「加入站点收藏」；同一个网站的不同视频页会自动归类到同一个彩色文件夹中，点击即可展开卡片并在内置浏览器中直接浏览与一键下载。
                    </div>
                  </div>
                ) : (
                  <div
                    data-testid="site-folders-grid"
                    className="grid grid-cols-2 content-start gap-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
                  >
                    {bookmarks.folders.map((folder) => (
                      <SiteFolderPocketCard
                        key={folder.siteKey}
                        folder={folder}
                        onOpenFolder={(siteKey) => selectBookmarkFolder(siteKey)}
                        onBrowseHome={(homeUrl) => void openInInlineBrowser(homeUrl)}
                        onRenameFolder={(siteKey, nextName) =>
                          void renameBookmarkFolder(siteKey, nextName)
                        }
                        onDeleteFolder={(siteKey) => void removeBookmarkFolder(siteKey)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>

      {/* URL Input & Options Composer */}
      <div className="glass-panel space-y-3 p-4">
        <div className="glass-composer flex items-center gap-2 rounded-2xl px-3.5 py-2">
          <textarea
            aria-label="视频链接输入框"
            rows={2}
            value={rawUrlInput}
            onChange={(e) => setRawUrlInput(e.target.value)}
            placeholder="粘贴视频链接或 App 分享文案（支持多行批量粘贴，自动识别 YouTube / X / B站 / 小红书 / 抖音 / TikTok 及通用站点）..."
            className="min-w-0 flex-1 resize-none border-0 bg-transparent text-[12px] leading-relaxed text-ink placeholder:text-ink-subtle shadow-none focus:outline-none focus:ring-0"
          />
          <div className="flex shrink-0 items-center gap-2">
            {rawUrlInput.trim() && (
              <button
                type="button"
                aria-label="清空链接输入"
                onClick={() => setRawUrlInput('')}
                className="rounded-lg p-1.5 text-ink-muted hover:bg-fill hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <div className="h-6 w-px bg-line/[0.08]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => void handlePasteClipboard()}
              className="glass-chip pressable flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[11px] font-medium text-ink-2 hover:text-ink"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>粘贴</span>
            </button>
          </div>
        </div>

        {/* Live Platform Detection Chips */}
        {detectedUrls.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-ink-muted">已识别：</span>
            {supportedDetected.slice(0, 6).map((item) => {
              const pInfo = PLATFORM_UI_MAP[item.platform!];
              const chipLabel =
                item.platform === 'other' && item.siteName ? item.siteName : pInfo.shortLabel;
              return (
                <span
                  key={item.url}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${pInfo.badgeClass}`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: pInfo.dotColor }}
                  />
                  <span>{chipLabel}</span>
                </span>
              );
            })}
            {supportedDetected.length > 6 && (
              <span className="text-[10px] text-ink-muted">
                等共 {supportedDetected.length} 条链接
              </span>
            )}
            {unsupportedCount > 0 && (
              <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] text-amber-700">
                跳过 {unsupportedCount} 条不支持平台的链接
              </span>
            )}
          </div>
        )}

        {/* Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Quality Preset */}
            <label className="flex items-center gap-1.5 text-[11px] text-ink-muted">
              <span>画质/格式</span>
              <select
                aria-label="选择下载画质"
                value={qualityPreset}
                onChange={(e) => setQualityPreset(e.target.value as DownloadQualityPreset)}
                className="glass-input rounded-xl pl-3 py-1.5 text-[11px] font-medium text-ink"
              >
                {QUALITY_PRESET_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Subfolder by Platform Toggle */}
            <button
              type="button"
              aria-pressed={settings.downloadSubfolderByPlatform}
              onClick={() =>
                void updateSettings({
                  downloadSubfolderByPlatform: !settings.downloadSubfolderByPlatform
                })
              }
              className={`pressable flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                settings.downloadSubfolderByPlatform
                  ? 'border-primary/30 bg-primary/10 text-ink'
                  : 'glass-chip text-ink-muted'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>按平台建子目录</span>
            </button>

            {/* Subtitles Toggle */}
            <button
              type="button"
              aria-pressed={downloadSubtitles}
              onClick={() => setDownloadSubtitles(!downloadSubtitles)}
              className={`pressable flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                downloadSubtitles
                  ? 'border-primary/30 bg-primary/10 text-ink'
                  : 'glass-chip text-ink-muted'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" />
              <span>内嵌字幕</span>
            </button>

            {/* Download Directory Picker */}
            <button
              type="button"
              onClick={() => void handleBrowseDownloadDir()}
              title={effectiveRootDir}
              className="glass-chip pressable flex max-w-[240px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] text-ink-3 hover:text-ink"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-mono text-[10px]">{effectiveRootDir}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isProbing || supportedDetected.length === 0}
              onClick={() => void probeUrl()}
              className="glass-chip pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-ink hover:bg-surface/90 disabled:opacity-45"
            >
              {isProbing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>{isProbing ? '解析中...' : '解析详情'}</span>
            </button>

            <button
              type="button"
              disabled={isStarting || supportedDetected.length === 0}
              onClick={() => void startDownload()}
              className="pressable flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-[12px] font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-45"
            >
              {isStarting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>
                {supportedDetected.length > 1
                  ? `批量下载 (${supportedDetected.length})`
                  : '开始下载'}
              </span>
            </button>
          </div>
        </div>

        {/* Parsed Preview Banner */}
        {probeResult && (
          <div className="rounded-2xl border border-line/[0.1] bg-surface/75 p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                {probeResult.thumbnailUrl && failedProbeThumbUrl !== probeResult.thumbnailUrl ? (
                  <img
                    src={probeResult.thumbnailUrl}
                    alt={probeResult.title}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedProbeThumbUrl(probeResult.thumbnailUrl ?? null)}
                    className="h-14 w-24 shrink-0 rounded-lg border border-line/[0.08] object-cover"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-14 w-24 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-line/[0.08] bg-fill/80 text-ink-muted">
                    <Video
                      className="h-4 w-4"
                      style={{ color: PLATFORM_UI_MAP[probeResult.platform].dotColor }}
                    />
                    <span className="text-[9px] font-semibold leading-none">
                      {probeResult.platform === 'other' && probeResult.siteName
                        ? probeResult.siteName
                        : PLATFORM_UI_MAP[probeResult.platform].shortLabel}
                    </span>
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        PLATFORM_UI_MAP[probeResult.platform].badgeClass
                      }`}
                    >
                      {probeResult.platform === 'other' && probeResult.siteName
                        ? probeResult.siteName
                        : PLATFORM_UI_MAP[probeResult.platform].shortLabel}
                    </span>
                    <span className="truncate text-[12px] font-bold text-ink">
                      {probeResult.title}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                    {probeResult.author && <span>UP主/作者：{probeResult.author}</span>}
                    {probeResult.durationSec ? (
                      <span>时长 {formatTimecode(probeResult.durationSec)}</span>
                    ) : null}
                    {probeResult.maxHeight ? <span>当前最高 {probeResult.maxHeight}p</span> : null}
                    <span>{probeResult.usedAuth ? '已使用隔离登录态' : '免登游客模式'}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {probeResult.formats.length > 0 && (
                  <select
                    aria-label="选择已解析具体格式"
                    value={selectedFormatId}
                    onChange={(e) => handleSelectProbeFormat(e.target.value)}
                    className="glass-input rounded-xl pl-3 py-1 text-[11px] text-ink"
                  >
                    <option value="">跟随上方预设（推荐）</option>
                    {probeResult.formats.map((fmt) => (
                      <option key={fmt.formatId} value={fmt.formatId}>
                        {fmt.label}
                        {fmt.filesizeBytes ? ` · ${formatBytes(fmt.filesizeBytes)}` : ''}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void startDownload({
                      rawInput: probeResult.normalizedUrl,
                      platformHint: probeResult.platform,
                      siteNameHint: probeResult.siteName
                    })
                  }
                  className="pressable rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
                >
                  立即下载
                </button>
                <button
                  type="button"
                  aria-label="关闭解析预览"
                  onClick={clearProbe}
                  className="rounded-lg p-1 text-ink-muted hover:bg-fill hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {probeResult.needsLoginForHd && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>{probeResult.hdLoginHint}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void openLoginWindow(probeResult.platform, {
                      reprobeUrl: probeResult.normalizedUrl
                    })
                  }
                  className="pressable rounded-full bg-amber-600 px-3 py-1 text-[10px] font-semibold text-white hover:bg-amber-700"
                >
                  登录 {PLATFORM_UI_MAP[probeResult.platform].shortLabel} 解锁高清
                </button>
              </div>
            )}
          </div>
        )}

        {/* Probe Error Banner */}
        {probeError && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-[11px] ${
              probeError.code === 'DOWNLOAD_AUTH_REQUIRED'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-950 dark:text-amber-200'
                : 'border-rose-500/25 bg-rose-500/10 text-rose-900 dark:text-rose-200'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 font-semibold">
                {probeError.code === 'DOWNLOAD_AUTH_REQUIRED' ? (
                  <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                )}
                <span>{probeError.message}</span>
              </div>
              {probeError.suggestion && (
                <div className="text-[10px] opacity-85">{probeError.suggestion}</div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {probeError.code === 'DOWNLOAD_AUTH_REQUIRED' && probeErrorPlatform && (
                <>
                  {PLATFORM_UI_MAP[probeErrorPlatform].supportsLoginWindow && (
                    <button
                      type="button"
                      onClick={() =>
                        void openLoginWindow(probeErrorPlatform, { reprobeUrl: rawUrlInput })
                      }
                      className="pressable flex items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                    >
                      <KeyRound className="h-3 w-3" />
                      <span>
                        登录 {PLATFORM_UI_MAP[probeErrorPlatform].shortLabel} 并重新解析
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void importCookiesFile(probeErrorPlatform, { reprobeUrl: rawUrlInput })
                    }
                    className="glass-chip pressable rounded-full px-2.5 py-1 text-[10px] font-medium text-ink"
                  >
                    导入 cookies.txt
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label="关闭解析错误"
                onClick={clearProbe}
                className="rounded-lg p-1 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Categorized Task List Card */}
      <div className="glass-panel flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Platform Category Tabs + Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line/[0.07] px-4 py-2.5">
          <div
            role="tablist"
            aria-label="按平台分类"
            className="glass-segment-track flex flex-wrap items-center gap-1 rounded-xl p-1"
          >
            {PLATFORM_FILTER_TABS.map((tab) => {
              const active = activePlatformTab === tab.id;
              const count = platformCounts[tab.id] ?? 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActivePlatformTab(tab.id)}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] transition-all ${
                    active
                      ? 'glass-segment-thumb font-semibold text-ink'
                      : 'font-medium text-ink-3 hover:text-ink'
                  }`}
                >
                  {tab.id !== 'all' && (
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: PLATFORM_UI_MAP[tab.id].dotColor }}
                    />
                  )}
                  <span>{tab.label}</span>
                  <span className="rounded-full bg-fill px-1.5 py-0.2 text-[9px] tabular-nums text-ink-muted">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" />
              <input
                type="text"
                aria-label="筛选下载记录"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索标题或作者..."
                className="glass-input w-40 rounded-full py-1 pl-7 pr-3 text-[11px] text-ink placeholder:text-ink-subtle"
              />
            </div>

            {/* Status filter */}
            <select
              aria-label="按下载状态筛选"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as DownloadStatusFilter)}
              className="glass-input rounded-full pl-3 py-1 text-[11px] text-ink"
            >
              <option value="all">全部状态</option>
              <option value="active">进行中</option>
              <option value="completed">已完成</option>
              <option value="attention">需登录 / 失败</option>
            </select>

            <button
              type="button"
              onClick={() => void openPlatformDir(activePlatformTab)}
              className="glass-chip pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:text-ink"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>打开目录</span>
            </button>

            {tasks.some((t) => t.status === 'completed') && (
              <button
                type="button"
                onClick={() => void clearCompleted(activePlatformTab)}
                className="glass-chip pressable rounded-full px-2.5 py-1 text-[11px] text-ink-muted hover:text-rose-600"
              >
                清理已完成
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Task Cards */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {filteredTasks.length === 0 ? (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-line/[0.14] bg-surface/40 p-6 text-center">
              <CloudDownload className="mb-2.5 h-8 w-8 text-ink-subtle" />
              <div className="text-[13px] font-semibold text-ink">
                {activePlatformTab === 'all'
                  ? '暂无在线视频下载记录'
                  : `暂无 ${PLATFORM_UI_MAP[activePlatformTab].label} 下载记录`}
              </div>
              <div className="mt-1 max-w-md text-[11px] leading-relaxed text-ink-muted">
                {activePlatformTab === 'all'
                  ? '在上方粘贴 YouTube、X、B 站、小红书、抖音、TikTok 或 PornHub / XVideos / XHamster 等站点链接即可开始下载；完成后可按平台/站点目录自动归档，并一键导入素材库。'
                  : `支持 ${PLATFORM_UI_MAP[activePlatformTab].sampleHint}。${PLATFORM_UI_MAP[activePlatformTab].loginHint}`}
              </div>
              {!engineStatus?.resolved && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="pressable mt-3 flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-[11px] font-semibold text-on-primary"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>前往设置配置或下载 yt-dlp 内核</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 content-start gap-3.5 xl:grid-cols-2">
              {filteredTasks.map((task) => (
                <DownloadTaskCard
                  key={task.id}
                  task={task}
                  revealLabel={revealLabel}
                  isLoggingThisPlatform={loggingInPlatform === task.platform}
                  expandedStderr={expandedStderrId === task.id}
                  onCancel={(id) => void cancelTask(id)}
                  onRetry={(id) => void retryTask(id)}
                  onRemove={(id) => void removeTask(id, false)}
                  onImportToAssets={(item) => void handleImportToAssets(item)}
                  onSendToBatchConvert={(item) => void handleSendToBatchConvert(item)}
                  onRevealInFinder={(outputPath) =>
                    void window.ffpgx?.app.revealInFinder(outputPath)
                  }
                  onOpenLoginWindow={(p, taskId) =>
                    void openLoginWindow(p, { retryTaskId: taskId })
                  }
                  onImportCookies={(p, taskId) =>
                    void importCookiesFile(p, { retryTaskId: taskId })
                  }
                  onToggleStderr={(id) =>
                    setExpandedStderrId(expandedStderrId === id ? null : id)
                  }
                  isBookmarked={bookmarkedNormalizedUrls.has(
                    normalizeClientBookmarkUrl(task.normalizedUrl || task.sourceUrl)
                  )}
                  onBookmarkTask={(item) => void bookmarkTask(item)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
            </>
          )}
        </>
      )}

      {/* Per-Platform Isolated Account & Cookie Modal */}
      {isAccountModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="平台隔离登录管理"
          className="glass-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setAccountModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-panel-strong flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-[24px]"
          >
            <div className="flex items-center justify-between border-b border-line/[0.07] px-5 py-4">
              <div>
                <h2 className="text-[15px] font-bold text-ink">平台隔离登录与 Cookie 管理</h2>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  公开视频默认免登直下；仅私有内容、风控或高清画质解锁时按需登录，各平台会话完全隔离
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭平台账号管理"
                onClick={() => setAccountModalOpen(false)}
                className="glass-chip pressable flex h-8 w-8 items-center justify-center rounded-full text-ink-3 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {PLATFORM_ORDER.map((pid) => {
                const pInfo = PLATFORM_UI_MAP[pid];
                const auth = authStates.find((s) => s.platform === pid);
                const loggedIn = Boolean(auth?.loggedIn);
                const isBusy = loggingInPlatform === pid;

                return (
                  <div
                    key={pid}
                    className="rounded-2xl border border-line/[0.08] bg-surface/60 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: pInfo.dotColor }}
                        />
                        <span className="text-[13px] font-bold text-ink">{pInfo.label}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            loggedIn
                              ? 'bg-emerald-500/12 text-emerald-700'
                              : 'bg-fill text-ink-muted'
                          }`}
                        >
                          {loggedIn
                            ? auth?.authSource === 'cookies-file'
                              ? '已导入 cookies.txt'
                              : '已登录（隔离会话）'
                            : '未登录（免登模式）'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {pInfo.supportsLoginWindow && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void openLoginWindow(pid)}
                            className="pressable flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <KeyRound className="h-3 w-3" />
                            )}
                            <span>{isBusy ? '等待登录...' : loggedIn ? '重新登录' : '隔离窗口登录'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void importCookiesFile(pid)}
                          className="glass-chip pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium text-ink-2 hover:text-ink"
                          title="支持导入 Netscape 格式 cookies.txt 作为备用方案"
                        >
                          <Upload className="h-3 w-3" />
                          <span>cookies.txt</span>
                        </button>
                        {loggedIn && (
                          <button
                            type="button"
                            onClick={() => void logoutPlatform(pid)}
                            className="glass-chip pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium text-rose-600 hover:bg-rose-50"
                          >
                            <LogOut className="h-3 w-3" />
                            <span>清除</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-[11px] leading-relaxed text-ink-muted">{pInfo.loginHint}</p>
                    {loggedIn && auth?.authSource === 'cookies-file' && auth.cookiesFilePath && (
                      <div className="selectable-text truncate font-mono text-[10px] text-ink-subtle">
                        文件：{auth.cookiesFilePath}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex items-start gap-2 rounded-xl border border-line/[0.07] bg-surface/50 p-3 text-[11px] text-ink-muted">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>
                  隔离登录窗口仅在本地保存对应平台会话分区，不会上传或读取您系统默认浏览器的全局密码与钥匙串；若
                  YouTube 账号触发 Google 内置浏览器风控，也可点击「cookies.txt」导入手动导出的 Cookie 文件。
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
