import { useEffect } from 'react';
import { X } from 'lucide-react';
import '@renderer/styles/tokens.css';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { useDownloadStore } from '@renderer/stores/useDownloadStore';
import { useThemeStore } from '@renderer/stores/useThemeStore';
import { TopBar } from '@renderer/layout/TopBar';
import { LeftIconRail } from '@renderer/layout/LeftIconRail';
import { AssetDrawer } from '@renderer/layout/AssetDrawer';
import { VideoPlayer } from '@renderer/components/Player/VideoPlayer';
import { VideoEditInspector } from '@renderer/components/Inspector/VideoEditInspector';
import { TimelinePanel } from '@renderer/components/Timeline/TimelinePanel';
import { VideoInfoView } from '@renderer/modules/VideoInfoView';
import { FormatConvertInspector } from '@renderer/modules/FormatConvertView';
import { AudioProcessInspector } from '@renderer/modules/AudioProcessView';
import { AdvancedModuleInspector } from '@renderer/modules/AdvancedModuleView';
import { BatchWorkspaceView } from '@renderer/modules/BatchWorkspaceView';
import { OnlineDownloadView } from '@renderer/modules/OnlineDownloadView';
import { SettingsModal } from '@renderer/components/Modals/SettingsModal';
import { ExportModal } from '@renderer/components/Modals/ExportModal';
import { MissingAssetsModal } from '@renderer/components/Modals/MissingAssetsModal';

export function App() {
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const toast = useWorkspaceStore((s) => s.toast);
  const isSettingsOpen = useWorkspaceStore((s) => s.isSettingsOpen);
  const isExportOpen = useWorkspaceStore((s) => s.isExportOpen);
  const pendingProjectLoad = useWorkspaceStore((s) => s.pendingProjectLoad);
  const platformInfo = useWorkspaceStore((s) => s.platformInfo);
  const initApp = useWorkspaceStore((s) => s.initApp);
  const initDownload = useDownloadStore((s) => s.initDownload);
  const isAccountModalOpen = useDownloadStore((s) => s.isAccountModalOpen);
  const isSupportedSitesModalOpen = useDownloadStore((s) => s.isSupportedSitesModalOpen);
  const dismissToast = useWorkspaceStore((s) => s.dismissToast);
  const theme = useThemeStore((s) => s.theme);

  useEffect(() => {
    void initApp();
    void initDownload();
  }, [initApp, initDownload]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    if (platformInfo?.platform) {
      document.documentElement.dataset.platform = platformInfo.platform;
    } else {
      delete document.documentElement.dataset.platform;
    }
  }, [platformInfo?.platform]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      dismissToast();
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toast, dismissToast]);

  const isBatchMode = activeModule === 'batch-edit' || activeModule === 'batch-convert';
  const isOnlineDownloadMode = activeModule === 'online-download';
  const isVideoInfoMode = activeModule === 'video-info';
  const isVideoEditMode = activeModule === 'video-edit';

  return (
    <div className="app-backdrop flex h-screen w-screen flex-col overflow-hidden text-ink">
      {/* Top Application Header */}
      <TopBar />

      {/* Main Three-Column + Bottom Timeline Workbench */}
      <div className="flex min-h-0 flex-1 gap-2.5 p-2.5">
        {/* Column 1: Left Navigation Rail (6 Modules + Divider) */}
        <LeftIconRail />

        {/* Column 2: Media Asset Drawer */}
        {!isOnlineDownloadMode && <AssetDrawer />}

        {/* Column 3+4: Dynamic Workspace Host */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5">
          {isVideoInfoMode ? (
            <VideoInfoView />
          ) : isBatchMode ? (
            <BatchWorkspaceView />
          ) : isOnlineDownloadMode ? (
            <OnlineDownloadView />
          ) : (
            <>
              <div className="flex min-h-0 flex-1 gap-2.5">
                <VideoPlayer />
                {isVideoEditMode && <VideoEditInspector />}
                {activeModule === 'format-convert' && <FormatConvertInspector />}
                {activeModule === 'audio-process' && <AudioProcessInspector />}
                {activeModule === 'advanced' && <AdvancedModuleInspector />}
              </div>

              {isVideoEditMode && <TimelinePanel />}
            </>
          )}
        </main>
      </div>

      {/* Modals */}
      <SettingsModal />
      <ExportModal />
      <MissingAssetsModal />

      {/* Non-blocking Floating Toast (moves to bottom-right above modal backdrop when any modal is open) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`glass-panel-strong fixed flex max-w-md items-start gap-2.5 rounded-2xl px-4 py-2.5 ${
            isSettingsOpen ||
            isExportOpen ||
            Boolean(pendingProjectLoad) ||
            isAccountModalOpen ||
            isSupportedSitesModalOpen
              ? 'bottom-5 right-5 z-[60]'
              : 'left-1/2 top-[62px] z-50 -translate-x-1/2'
          }`}
        >
          <span
            className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
              toast.type === 'error'
                ? 'bg-rose-500'
                : toast.type === 'success'
                  ? 'bg-emerald-500'
                  : 'bg-primary'
            }`}
          />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-ink">{toast.title}</div>
            {toast.detail && (
              <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">{toast.detail}</div>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={dismissToast}
            className="rounded-md p-0.5 text-ink-subtle hover:bg-fill hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
