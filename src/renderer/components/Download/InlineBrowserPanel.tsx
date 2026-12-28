import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  PanelLeft,
  RotateCw,
  ShieldAlert,
  X
} from 'lucide-react';
import type { InlineBrowserState } from '@shared/types';
import { useDownloadStore } from '@renderer/stores/useDownloadStore';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { normalizeClientBookmarkUrl } from '@renderer/utils/downloadHelpers';

export interface InlineBrowserPanelProps {
  browserState: InlineBrowserState;
  sidebarVisible: boolean;
  onToggleSidebar: () => void;
  onBackToBookmarks: () => void;
}

/**
 * Hosts the native Electron `WebContentsView` inside the Online Download right workspace,
 * syncing DOM viewport bounds via ResizeObserver and hiding/muting automatically whenever
 * any React modal overlays the window or the panel unmounts.
 */
export function InlineBrowserPanel({
  browserState,
  sidebarVisible,
  onToggleSidebar,
  onBackToBookmarks
}: InlineBrowserPanelProps) {
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const isSettingsOpen = useWorkspaceStore((s) => s.isSettingsOpen);
  const isExportOpen = useWorkspaceStore((s) => s.isExportOpen);
  const pendingProjectLoad = useWorkspaceStore((s) => s.pendingProjectLoad);

  const isAccountModalOpen = useDownloadStore((s) => s.isAccountModalOpen);
  const bookmarks = useDownloadStore((s) => s.bookmarks);
  const isBookmarkingBrowserPage = useDownloadStore((s) => s.isBookmarkingBrowserPage);
  const isStarting = useDownloadStore((s) => s.isStarting);

  const navigateInlineBrowser = useDownloadStore((s) => s.navigateInlineBrowser);
  const browserBack = useDownloadStore((s) => s.browserBack);
  const browserForward = useDownloadStore((s) => s.browserForward);
  const browserReload = useDownloadStore((s) => s.browserReload);
  const bookmarkCurrentBrowserPage = useDownloadStore((s) => s.bookmarkCurrentBrowserPage);
  const downloadCurrentBrowserPage = useDownloadStore((s) => s.downloadCurrentBrowserPage);
  const popoutInlineBrowser = useDownloadStore((s) => s.popoutInlineBrowser);
  const closeInlineBrowser = useDownloadStore((s) => s.closeInlineBrowser);

  const [addressInput, setAddressInput] = useState(browserState.url);
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAddressInput(browserState.url);
  }, [browserState.url]);

  const isObscuredByModal =
    isSettingsOpen || isExportOpen || Boolean(pendingProjectLoad) || isAccountModalOpen;
  const shouldDisplayNativeView =
    activeModule === 'online-download' && browserState.isOpen && !isObscuredByModal;

  useEffect(() => {
    const api = window.ffpgx?.download;
    if (!api?.setBrowserBounds) return;

    const pushBounds = () => {
      const el = viewportRef.current;
      if (!el || !shouldDisplayNativeView) {
        void api.setBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
        return;
      }
      const rect = el.getBoundingClientRect();
      void api.setBrowserBounds({
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        visible: rect.width > 16 && rect.height > 16
      });
    };

    pushBounds();
    const rafId = window.requestAnimationFrame(pushBounds);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && viewportRef.current) {
      observer = new ResizeObserver(pushBounds);
      observer.observe(viewportRef.current);
    }
    window.addEventListener('resize', pushBounds);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', pushBounds);
      void api.setBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
    };
  }, [shouldDisplayNativeView, sidebarVisible, browserState.url]);

  const normalizedCurrent = browserState.url ? normalizeClientBookmarkUrl(browserState.url) : '';
  const isCurrentBookmarked = Boolean(
    normalizedCurrent &&
      bookmarks.folders.some((f) =>
        f.pages.some((p) => p.normalizedUrl === normalizedCurrent)
      )
  );

  const handleSubmitAddress = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = addressInput.trim();
    if (!trimmed) return;
    void navigateInlineBrowser(trimmed);
  };

  return (
    <div
      aria-label="内置浏览器工作区"
      className="glass-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {/* Top Frosted Browser Navigation Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line/[0.08] px-3 py-2">
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onBackToBookmarks}
            className="glass-chip pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-ink-2 hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回收藏</span>
          </button>

          <button
            type="button"
            aria-label={sidebarVisible ? '收起站点文件夹栏' : '展开站点文件夹栏'}
            title={sidebarVisible ? '收起站点文件夹栏' : '展开站点文件夹栏'}
            onClick={onToggleSidebar}
            className={`glass-chip pressable flex h-7 w-7 items-center justify-center rounded-lg ${
              sidebarVisible ? 'text-ink' : 'text-ink-muted'
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-line/[0.1]" aria-hidden="true" />

          <button
            type="button"
            aria-label="浏览器后退"
            disabled={!browserState.canGoBack}
            onClick={() => void browserBack()}
            className="glass-chip pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 hover:text-ink disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="浏览器前进"
            disabled={!browserState.canGoForward}
            onClick={() => void browserForward()}
            className="glass-chip pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 hover:text-ink disabled:opacity-40"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={browserState.isLoading ? '停止加载' : '刷新网页'}
            onClick={() => void browserReload()}
            className="glass-chip pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 hover:text-ink"
          >
            {browserState.isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCw className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Address Bar */}
        <form
          onSubmit={handleSubmitAddress}
          className="glass-input flex min-w-[200px] flex-1 items-center gap-1.5 rounded-full px-3 py-1"
        >
          <Lock className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />
          <input
            type="text"
            aria-label="内置浏览器地址栏"
            value={addressInput}
            onChange={(e) => setAddressInput(e.target.value)}
            placeholder="输入网站或视频页面网址并回车访问..."
            className="min-w-0 flex-1 bg-transparent text-[11px] text-ink placeholder:text-ink-subtle focus:outline-none"
          />
          {browserState.blockedPopupCount > 0 && (
            <span
              title="已自动拦截跨域广告弹窗"
              className="flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
            >
              <ShieldAlert className="h-3 w-3" />
              <span>已拦截 {browserState.blockedPopupCount}</span>
            </span>
          )}
        </form>

        {/* Right Actions: Bookmark Current Page + One-Click Download + Popout + Close */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={!browserState.url || isBookmarkingBrowserPage}
            onClick={() => void bookmarkCurrentBrowserPage()}
            className={`pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-45 ${
              isCurrentBookmarked
                ? 'border border-amber-500/30 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                : 'glass-chip text-ink hover:bg-surface'
            }`}
          >
            {isCurrentBookmarked ? (
              <BookmarkCheck className="h-3.5 w-3.5 text-amber-600" />
            ) : (
              <Bookmark className="h-3.5 w-3.5" />
            )}
            <span>{isCurrentBookmarked ? '已收藏' : '收藏当前页'}</span>
          </button>

          <button
            type="button"
            disabled={!browserState.url || isStarting}
            onClick={() => void downloadCurrentBrowserPage()}
            title="使用当前内置浏览器会话 Cookie 将本页视频送入下载队列"
            className="pressable flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-45"
          >
            {isStarting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>下载当前页视频</span>
          </button>

          <button
            type="button"
            aria-label="在独立小窗中打开"
            title="拆出为独立小窗继续浏览"
            disabled={!browserState.url}
            onClick={() => void popoutInlineBrowser()}
            className="glass-chip pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 hover:text-ink disabled:opacity-40"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            aria-label="关闭内置浏览器"
            title="关闭页面并释放内存"
            onClick={() => void closeInlineBrowser()}
            className="glass-chip pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-rose-500/10 hover:text-rose-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Native WebContentsView Viewport Anchor */}
      <div
        ref={viewportRef}
        data-testid="inline-browser-viewport"
        className="relative m-2 flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden rounded-[14px] border border-line/[0.08] bg-surface/65"
      >
        {!browserState.isOpen ? (
          <div className="flex max-w-md flex-col items-center gap-2 p-6 text-center">
            <Globe className="h-9 w-9 text-ink-subtle" />
            <div className="text-[13px] font-semibold text-ink">
              在地址栏输入网址，或从站点收藏点击任意页面打开
            </div>
            <div className="text-[11px] leading-relaxed text-ink-muted">
              内置浏览器会自动继承代理设置、拦截跨域广告弹窗；浏览时点击上方「下载当前页视频」将自动透传当前页面会话 Cookie。
            </div>
          </div>
        ) : browserState.errorText ? (
          <div className="flex max-w-md flex-col items-center gap-2 p-6 text-center">
            <div className="text-[13px] font-semibold text-rose-600">{browserState.errorText}</div>
            <div className="text-[11px] text-ink-muted">
              若为海外站点，请检查右上角设置中的「网络代理配置」是否已开启并生效。
            </div>
            <button
              type="button"
              onClick={() => void browserReload()}
              className="pressable mt-1 rounded-full bg-primary px-4 py-1.5 text-[11px] font-semibold text-on-primary"
            >
              重新加载
            </button>
          </div>
        ) : isObscuredByModal ? (
          <div className="text-[12px] text-ink-muted">关闭弹窗后恢复显示内置网页视图</div>
        ) : (
          <div className="flex items-center gap-2 text-[12px] text-ink-muted">
            {browserState.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {browserState.title || browserState.url || '正在连接内置浏览器视图...'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
