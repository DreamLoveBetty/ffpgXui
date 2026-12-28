import type { BrowserWindow, ProxyConfig, WebContentsView } from 'electron';
import type {
  AddSiteBookmarkResult,
  AppSettings,
  DownloadProxyMode,
  InlineBrowserBounds,
  InlineBrowserState
} from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';
import {
  detectPlatformFromUrl,
  normalizeLooseUrlInput,
  PLATFORM_META,
  resolveSiteGroupingFromUrl
} from './platformDetector';
import type { SiteBookmarkManager } from './siteBookmarkManager';

export type WindowOpenDecision = 'navigate-in-place' | 'block-ad' | 'block';

const ALLOWED_OAUTH_HOST_SUFFIXES = [
  'accounts.google.com',
  'passport.bilibili.com',
  'api.twitter.com',
  'open.weixin.qq.com',
  'login.tiktok.com',
  'sso.douyin.com',
  'passport.douyin.com'
];

export function buildElectronProxyConfig(
  mode: DownloadProxyMode,
  proxyUrl?: string | null
): ProxyConfig {
  if (mode === 'direct') {
    return { mode: 'direct' };
  }
  if (mode === 'custom' && proxyUrl?.trim()) {
    return {
      mode: 'fixed_servers',
      proxyRules: proxyUrl.trim()
    };
  }
  return { mode: 'system' };
}

/**
 * Allows `target="_blank"` video cards on the same site (e.g. Bilibili/PornHub/XVideos)
 * and standard OAuth login flows to navigate smoothly in-place while blocking third-party ad popups.
 */
export function decideWindowOpenAction(
  currentUrl: string,
  popupUrl: string
): WindowOpenDecision {
  try {
    const parsedPopup = new URL(popupUrl.trim());
    if (parsedPopup.protocol !== 'http:' && parsedPopup.protocol !== 'https:') {
      return 'block';
    }

    const popupHost = parsedPopup.hostname.toLowerCase();
    if (
      ALLOWED_OAUTH_HOST_SUFFIXES.some(
        (suffix) => popupHost === suffix || popupHost.endsWith(`.${suffix}`)
      )
    ) {
      return 'navigate-in-place';
    }

    const currentGroup = resolveSiteGroupingFromUrl(currentUrl);
    const popupGroup = resolveSiteGroupingFromUrl(popupUrl);
    if (currentGroup && popupGroup && currentGroup.siteKey === popupGroup.siteKey) {
      return 'navigate-in-place';
    }

    return 'block-ad';
  } catch {
    return 'block';
  }
}

export function createInitialInlineBrowserState(): InlineBrowserState {
  return {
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
}

export interface InlineBrowserManagerDeps {
  getMainWindow: () => BrowserWindow | null;
  getSettings: () => Promise<AppSettings>;
  bookmarkManager: SiteBookmarkManager;
  onStateChanged?: (state: InlineBrowserState) => void;
}

/**
 * Manages an embedded native Electron `WebContentsView` docked into the Online Download workspace,
 * synchronized with download proxy settings, platform session partitions, and live bookmarking.
 */
export class InlineBrowserManager {
  private readonly deps: InlineBrowserManagerDeps;
  private view: WebContentsView | null = null;
  private attachedWindow: BrowserWindow | null = null;
  private currentPartition: string | null = null;
  private lastBounds: InlineBrowserBounds = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    visible: false
  };
  private popoutWindows = new Set<BrowserWindow>();
  private state: InlineBrowserState = createInitialInlineBrowserState();

  constructor(deps: InlineBrowserManagerDeps) {
    this.deps = deps;
  }

  getState(): InlineBrowserState {
    return { ...this.state };
  }

  async open(rawInput: string): Promise<InlineBrowserState> {
    return this.navigate(rawInput);
  }

  async navigate(rawInput: string): Promise<InlineBrowserState> {
    const urls = normalizeLooseUrlInput(rawInput);
    if (urls.length === 0) {
      throw createErrorInfo(
        'BROWSER_INVALID_URL',
        '请输入有效的网站地址',
        '例如 https://www.bilibili.com/ 或 vimeo.com。'
      );
    }

    const targetUrl = urls[0]!;
    const platform = detectPlatformFromUrl(targetUrl) ?? 'other';
    const targetPartition = PLATFORM_META[platform].partitionName;
    const grouping = resolveSiteGroupingFromUrl(targetUrl);

    const view = await this.ensureView(targetPartition);
    await this.syncSessionProxy(targetPartition);

    this.state = {
      ...this.state,
      isOpen: true,
      url: targetUrl,
      siteKey: grouping?.siteKey ?? null,
      siteName: grouping?.siteName ?? null,
      isLoading: true,
      errorText: null
    };
    this.emitState();

    const cleanUa = this.getCleanChromeUa(view);
    void view.webContents.loadURL(targetUrl, { userAgent: cleanUa }).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('ERR_ABORTED')) {
        this.state = {
          ...this.state,
          isLoading: false,
          errorText: `页面加载失败：${msg}`
        };
        this.emitState();
      }
    });

    return this.getState();
  }

  goBack(): InlineBrowserState {
    if (this.view && !this.view.webContents.isDestroyed()) {
      if (this.view.webContents.navigationHistory.canGoBack()) {
        this.view.webContents.navigationHistory.goBack();
      }
    }
    return this.getState();
  }

  goForward(): InlineBrowserState {
    if (this.view && !this.view.webContents.isDestroyed()) {
      if (this.view.webContents.navigationHistory.canGoForward()) {
        this.view.webContents.navigationHistory.goForward();
      }
    }
    return this.getState();
  }

  reload(): InlineBrowserState {
    if (this.view && !this.view.webContents.isDestroyed()) {
      if (this.state.isLoading) {
        this.view.webContents.stop();
        this.state = { ...this.state, isLoading: false };
        this.emitState();
      } else {
        this.view.webContents.reload();
      }
    }
    return this.getState();
  }

  setBounds(bounds: InlineBrowserBounds): InlineBrowserState {
    const safeBounds: InlineBrowserBounds = {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
      visible: Boolean(bounds.visible)
    };
    this.lastBounds = safeBounds;

    const shouldShow = safeBounds.visible && safeBounds.width > 16 && safeBounds.height > 16;
    if (this.view && !this.view.webContents.isDestroyed()) {
      if (shouldShow) {
        this.view.setBounds({
          x: safeBounds.x,
          y: safeBounds.y,
          width: safeBounds.width,
          height: safeBounds.height
        });
      }
      this.view.setVisible(shouldShow);
      this.view.webContents.setAudioMuted(!shouldShow);
    }

    if (this.state.visible !== shouldShow) {
      this.state = { ...this.state, visible: shouldShow };
      this.emitState();
    }
    return this.getState();
  }

  async bookmarkCurrentPage(): Promise<AddSiteBookmarkResult> {
    const currentUrl =
      this.view && !this.view.webContents.isDestroyed()
        ? this.view.webContents.getURL() || this.state.url
        : this.state.url;
    if (!currentUrl) {
      throw createErrorInfo('BROWSER_NO_ACTIVE_PAGE', '当前没有正在浏览的网页');
    }

    const currentTitle =
      this.view && !this.view.webContents.isDestroyed()
        ? this.view.webContents.getTitle() || this.state.title
        : this.state.title;

    const result = await this.deps.bookmarkManager.addBookmark({
      rawInput: currentUrl,
      title: currentTitle || undefined
    });

    if (result.page) {
      const jpeg = await this.capturePreviewJpeg();
      if (jpeg) {
        await this.deps.bookmarkManager.saveCapturedThumbnail(
          result.folder.siteKey,
          result.page.id,
          jpeg
        );
        const refreshed = await this.deps.bookmarkManager.getSnapshot();
        const refreshedFolder =
          refreshed.folders.find((f) => f.siteKey === result.folder.siteKey) ?? result.folder;
        const refreshedPage =
          refreshedFolder.pages.find((p) => p.id === result.page!.id) ?? result.page;
        return {
          ...result,
          snapshot: refreshed,
          folder: refreshedFolder,
          page: refreshedPage
        };
      }
    }

    return result;
  }

  async popoutWindow(overrideUrl?: string): Promise<InlineBrowserState> {
    const targetUrl = overrideUrl?.trim() || this.state.url;
    if (!targetUrl) {
      throw createErrorInfo('BROWSER_NO_ACTIVE_PAGE', '当前没有可拆出的网页地址');
    }

    const urls = normalizeLooseUrlInput(targetUrl);
    const resolvedUrl = urls[0];
    if (!resolvedUrl) {
      throw createErrorInfo('BROWSER_INVALID_URL', '无效的网页地址');
    }

    const platform = detectPlatformFromUrl(resolvedUrl) ?? 'other';
    const partitionName = PLATFORM_META[platform].partitionName;
    await this.syncSessionProxy(partitionName);

    const { BrowserWindow: ElectronBrowserWindow, session: electronSession } = await import(
      'electron'
    );
    const partitionSession = electronSession.fromPartition(partitionName);
    const cleanUa = this.sanitizeUserAgent(partitionSession.getUserAgent());
    partitionSession.setUserAgent(cleanUa);

    const popout = new ElectronBrowserWindow({
      width: 1180,
      height: 780,
      minWidth: 720,
      minHeight: 520,
      title: this.state.title || this.state.siteName || 'ffpgXui 内置浏览器',
      autoHideMenuBar: true,
      backgroundColor: '#FFFFFF',
      webPreferences: {
        partition: partitionName,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true
      }
    });

    this.popoutWindows.add(popout);
    popout.on('closed', () => {
      this.popoutWindows.delete(popout);
    });

    popout.webContents.setWindowOpenHandler(({ url }) => {
      const decision = decideWindowOpenAction(popout.webContents.getURL() || resolvedUrl, url);
      if (decision === 'navigate-in-place') {
        void popout.loadURL(url, { userAgent: cleanUa });
      }
      return { action: 'deny' };
    });

    void popout.loadURL(resolvedUrl, { userAgent: cleanUa }).catch(() => undefined);

    // Hide & mute the inline view so audio does not double-play
    this.setBounds({ ...this.lastBounds, visible: false });
    return this.getState();
  }

  async syncActiveProxy(): Promise<void> {
    if (this.currentPartition) {
      await this.syncSessionProxy(this.currentPartition);
    }
  }

  close(): InlineBrowserState {
    this.destroyViewOnly();
    this.state = createInitialInlineBrowserState();
    this.emitState();
    return this.getState();
  }

  dispose(): void {
    this.destroyViewOnly();
    for (const win of this.popoutWindows) {
      if (!win.isDestroyed()) {
        win.close();
      }
    }
    this.popoutWindows.clear();
    this.state = createInitialInlineBrowserState();
  }

  private async ensureView(partitionName: string): Promise<WebContentsView> {
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw createErrorInfo('BROWSER_NO_WINDOW', '主窗口不可用，无法打开内置浏览器');
    }

    if (
      this.view &&
      !this.view.webContents.isDestroyed() &&
      this.currentPartition === partitionName &&
      this.attachedWindow === mainWindow
    ) {
      return this.view;
    }

    this.destroyViewOnly();

    const { WebContentsView: ElectronWebContentsView, session: electronSession } = await import(
      'electron'
    );
    const partitionSession = electronSession.fromPartition(partitionName);
    const cleanUa = this.sanitizeUserAgent(partitionSession.getUserAgent());
    partitionSession.setUserAgent(cleanUa);

    const view = new ElectronWebContentsView({
      webPreferences: {
        partition: partitionName,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false
      }
    });

    view.setBorderRadius(14);
    mainWindow.contentView.addChildView(view);

    const shouldShow =
      this.lastBounds.visible && this.lastBounds.width > 16 && this.lastBounds.height > 16;
    if (shouldShow) {
      view.setBounds({
        x: this.lastBounds.x,
        y: this.lastBounds.y,
        width: this.lastBounds.width,
        height: this.lastBounds.height
      });
    }
    view.setVisible(shouldShow);
    view.webContents.setAudioMuted(!shouldShow);

    this.bindViewEvents(view, cleanUa);
    this.view = view;
    this.attachedWindow = mainWindow;
    this.currentPartition = partitionName;
    return view;
  }

  private bindViewEvents(view: WebContentsView, cleanUa: string): void {
    const wc = view.webContents;

    const refreshMeta = (overrideUrl?: string, overrideTitle?: string) => {
      if (this.view !== view || wc.isDestroyed()) return;
      const url = overrideUrl || wc.getURL() || this.state.url;
      const title = overrideTitle ?? wc.getTitle() ?? this.state.title;
      const grouping = url ? resolveSiteGroupingFromUrl(url) : null;
      this.state = {
        ...this.state,
        isOpen: true,
        url,
        title,
        siteKey: grouping?.siteKey ?? this.state.siteKey,
        siteName: grouping?.siteName ?? this.state.siteName,
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward()
      };
      this.emitState();
    };

    wc.setWindowOpenHandler(({ url }) => {
      const current = wc.getURL() || this.state.url;
      const decision = decideWindowOpenAction(current, url);
      if (decision === 'navigate-in-place') {
        void wc.loadURL(url, { userAgent: cleanUa }).catch(() => undefined);
      } else if (decision === 'block-ad') {
        this.state = {
          ...this.state,
          blockedPopupCount: this.state.blockedPopupCount + 1
        };
        this.emitState();
      }
      return { action: 'deny' };
    });

    wc.on('did-start-loading', () => {
      if (this.view !== view) return;
      this.state = { ...this.state, isLoading: true, errorText: null };
      this.emitState();
    });

    wc.on('did-stop-loading', () => {
      if (this.view !== view || wc.isDestroyed()) return;
      this.state = { ...this.state, isLoading: false };
      refreshMeta();
    });

    wc.on('did-navigate', (_event, url) => {
      refreshMeta(url);
    });

    wc.on('did-navigate-in-page', (_event, url) => {
      refreshMeta(url);
    });

    wc.on('page-title-updated', (_event, title) => {
      refreshMeta(undefined, title);
    });

    wc.on('did-finish-load', () => {
      if (this.view !== view || wc.isDestroyed()) return;
      const liveUrl = wc.getURL();
      const liveTitle = wc.getTitle();
      if (liveUrl) {
        void this.deps.bookmarkManager.enrichMatchingPageFromBrowser(liveUrl, liveTitle, () =>
          this.capturePreviewJpeg()
        );
      }
    });

    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || this.view !== view) return;
      this.state = {
        ...this.state,
        isLoading: false,
        errorText: `无法加载 ${validatedURL || this.state.url}（${errorDescription || errorCode}）`
      };
      this.emitState();
    });
  }

  private async syncSessionProxy(partitionName: string): Promise<void> {
    try {
      const [settings, electron] = await Promise.all([
        this.deps.getSettings(),
        import('electron')
      ]);
      const partitionSession = electron.session.fromPartition(partitionName);
      await partitionSession.setProxy(
        buildElectronProxyConfig(settings.downloadProxyMode, settings.downloadProxyUrl)
      );
    } catch {
      // Safe no-op in non-Electron test environments
    }
  }

  private async capturePreviewJpeg(): Promise<Buffer | null> {
    if (!this.view || this.view.webContents.isDestroyed()) return null;
    try {
      const image = await this.view.webContents.capturePage();
      if (image.isEmpty()) return null;
      const resized = image.resize({ width: 480, quality: 'good' });
      return resized.toJPEG(82);
    } catch {
      return null;
    }
  }

  private getCleanChromeUa(view: WebContentsView): string {
    return this.sanitizeUserAgent(view.webContents.getUserAgent());
  }

  private sanitizeUserAgent(rawUa: string): string {
    return rawUa.replace(/\sElectron\/[^\s]+/g, '').replace(/\sffpgxui\/[^\s]+/gi, '');
  }

  private destroyViewOnly(): void {
    if (this.view) {
      const oldView = this.view;
      this.view = null;
      try {
        if (this.attachedWindow && !this.attachedWindow.isDestroyed()) {
          this.attachedWindow.contentView.removeChildView(oldView);
        }
      } catch {
        // Window may already be closing
      }
      try {
        if (!oldView.webContents.isDestroyed()) {
          oldView.webContents.setAudioMuted(true);
          oldView.webContents.close();
        }
      } catch {
        // Ignore already-closed webContents
      }
    }
    this.attachedWindow = null;
    this.currentPartition = null;
  }

  private emitState(): void {
    this.deps.onStateChanged?.(this.getState());
  }
}
