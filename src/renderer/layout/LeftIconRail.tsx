import {
  AudioLines,
  Clapperboard,
  CloudDownload,
  Info,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  type LucideIcon
} from 'lucide-react';
import type { WorkspaceModuleId } from '@shared/types';
import { ThemeToggle } from '@renderer/components/common/ThemeToggle';
import { useDownloadStore } from '@renderer/stores/useDownloadStore';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';

interface NavItemConfig {
  id: WorkspaceModuleId;
  label: string;
  icon: LucideIcon;
  matches: (active: WorkspaceModuleId) => boolean;
}

const PRIMARY_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'video-edit',
    label: '视频编辑',
    icon: Clapperboard,
    matches: (active) => active === 'video-edit'
  },
  {
    id: 'format-convert',
    label: '格式转换',
    icon: RefreshCw,
    matches: (active) => active === 'format-convert'
  },
  {
    id: 'audio-process',
    label: '音频处理',
    icon: AudioLines,
    matches: (active) => active === 'audio-process'
  },
  {
    id: 'advanced',
    label: '高级功能',
    icon: SlidersHorizontal,
    matches: (active) => active === 'advanced'
  },
  {
    id: 'video-info',
    label: '视频信息',
    icon: Info,
    matches: (active) => active === 'video-info'
  }
];

export function LeftIconRail() {
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const lastBatchMode = useWorkspaceStore((s) => s.lastBatchMode);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const normalizedVersion = appVersion.trim().replace(/^v/i, '') || '0.0.0';
  const versionLabel = `v${normalizedVersion}`;
  const activeDownloadCount = useDownloadStore(
    (s) =>
      s.tasks.filter(
        (t) =>
          t.status === 'probing' ||
          t.status === 'queued' ||
          t.status === 'downloading' ||
          t.status === 'merging'
      ).length
  );
  const subView = useDownloadStore((s) => s.subView);
  const selectedFolderSiteKey = useDownloadStore((s) => s.selectedFolderSiteKey);
  const isBrowserOpen = useDownloadStore((s) => s.browserState.isOpen);
  const setSubView = useDownloadStore((s) => s.setSubView);
  const selectBookmarkFolder = useDownloadStore((s) => s.selectBookmarkFolder);
  const openBrowserView = useDownloadStore((s) => s.openBrowserView);

  const isBatchActive = activeModule === 'batch-edit' || activeModule === 'batch-convert';
  const isOnlineDownloadActive = activeModule === 'online-download';

  return (
    <nav
      aria-label="主功能导航"
      className="glass-panel flex w-[82px] shrink-0 flex-col items-center justify-between px-1.5 py-3"
    >
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto">
        {PRIMARY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.matches(activeModule);
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setActiveModule(item.id)}
              className={`pressable relative flex w-full flex-col items-center justify-center gap-1 rounded-[14px] px-1 py-2 transition-all ${
                active
                  ? 'glass-segment-thumb text-ink'
                  : 'text-ink-muted hover:bg-surface/50 hover:text-ink'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-1.5 top-1/2 h-1 w-1 -translate-y-1/2 rounded-full bg-[#EA580C]"
                />
              )}
              <span className="flex h-6 w-6 items-center justify-center">
                <Icon className="h-4 w-4" />
              </span>
              <span className={`text-[11px] leading-tight ${active ? 'font-semibold' : 'font-medium'}`}>
                {item.label}
              </span>
            </button>
          );
        })}

        <div className="my-1.5 w-9 border-t border-line/[0.08]" role="separator" />

        {/* 6th Functional Domain: 批量处理 (批量视频编辑 / 批量格式转换) */}
        <button
          type="button"
          aria-current={isBatchActive ? 'page' : undefined}
          onClick={() => setActiveModule(lastBatchMode)}
          className={`pressable relative flex w-full flex-col items-center justify-center gap-1 rounded-[14px] px-1 py-2 transition-all ${
            isBatchActive
              ? 'glass-segment-thumb text-ink'
              : 'text-ink-muted hover:bg-surface/50 hover:text-ink'
          }`}
        >
          {isBatchActive && (
            <span
              aria-hidden="true"
              className="absolute left-1.5 top-1/2 h-1 w-1 -translate-y-1/2 rounded-full bg-[#EA580C]"
            />
          )}
          <span className="flex h-6 w-6 items-center justify-center">
            <Layers className="h-4 w-4" />
          </span>
          <span
            className={`text-[11px] leading-tight ${isBatchActive ? 'font-semibold' : 'font-medium'}`}
          >
            批量处理
          </span>
        </button>

        {isBatchActive && (
          <div className="glass-segment-track mt-1 flex w-full flex-col gap-0.5 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setActiveModule('batch-edit')}
              className={`whitespace-nowrap rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                activeModule === 'batch-edit'
                  ? 'glass-segment-thumb font-semibold'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              批量编辑
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('batch-convert')}
              className={`whitespace-nowrap rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                activeModule === 'batch-convert'
                  ? 'glass-segment-thumb font-semibold'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              批量转换
            </button>
          </div>
        )}

        <div className="my-1.5 w-9 border-t border-line/[0.08]" role="separator" />

        {/* 7th Functional Domain: 在线下载 (YouTube / X / B站 / 小红书) */}
        <button
          type="button"
          aria-current={isOnlineDownloadActive ? 'page' : undefined}
          onClick={() => setActiveModule('online-download')}
          className={`pressable relative flex w-full flex-col items-center justify-center gap-1 rounded-[14px] px-1 py-2 transition-all ${
            isOnlineDownloadActive
              ? 'glass-segment-thumb text-ink'
              : 'text-ink-muted hover:bg-surface/50 hover:text-ink'
          }`}
        >
          {isOnlineDownloadActive && (
            <span
              aria-hidden="true"
              className="absolute left-1.5 top-1/2 h-1 w-1 -translate-y-1/2 rounded-full bg-[#EA580C]"
            />
          )}
          {activeDownloadCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-emerald-500"
            />
          )}
          <span className="flex h-6 w-6 items-center justify-center">
            <CloudDownload className="h-4 w-4" />
          </span>
          <span
            className={`text-[11px] leading-tight ${
              isOnlineDownloadActive ? 'font-semibold' : 'font-medium'
            }`}
          >
            在线下载
          </span>
        </button>

        {isOnlineDownloadActive && (
          <div
            role="group"
            aria-label="在线下载子视图"
            className="glass-segment-track mt-1 flex w-full flex-col gap-0.5 rounded-xl p-1"
          >
            <button
              type="button"
              aria-current={subView === 'queue' ? 'page' : undefined}
              onClick={() => setSubView('queue')}
              className={`whitespace-nowrap rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                subView === 'queue'
                  ? 'glass-segment-thumb font-semibold'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              下载队列
            </button>
            <button
              type="button"
              aria-current={subView === 'bookmarks' ? 'page' : undefined}
              onClick={() => {
                if (subView !== 'bookmarks') {
                  setSubView('bookmarks');
                } else if (selectedFolderSiteKey) {
                  selectBookmarkFolder(null);
                }
              }}
              className={`whitespace-nowrap rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                subView === 'bookmarks'
                  ? 'glass-segment-thumb font-semibold'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              站点收藏
            </button>
            <button
              type="button"
              aria-current={subView === 'browser' ? 'page' : undefined}
              onClick={() => openBrowserView()}
              className={`relative flex flex-col items-center justify-center whitespace-nowrap rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                subView === 'browser'
                  ? 'glass-segment-thumb font-semibold'
                  : 'text-ink-3 hover:text-ink'
              }`}
            >
              <span>内置浏览</span>
              {isBrowserOpen && (
                <span
                  aria-hidden="true"
                  data-testid="browser-active-bar"
                  className="mt-0.5 h-[2px] w-6 rounded-full bg-emerald-500"
                />
              )}
            </button>
          </div>
        )}
      </div>

      <div className="flex w-full shrink-0 flex-col items-center gap-2 pt-2">
        <ThemeToggle />
        <div
          data-testid="sidebar-app-version"
          title={`ffpgXui ${versionLabel}`}
          className="max-w-full truncate px-1 text-center text-[10px] tabular-nums text-ink-muted"
        >
          {versionLabel}
        </div>
      </div>
    </nav>
  );
}
