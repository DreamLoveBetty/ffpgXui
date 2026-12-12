import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  Cpu,
  FolderOpen,
  Globe,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  AlertCircle
} from 'lucide-react';
import type { DownloadProxyMode } from '@shared/types';
import type { LegalInfoResponse } from '@shared/ipc';
import { useDownloadStore } from '@renderer/stores/useDownloadStore';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { PillSwitch } from '@renderer/components/common/StudioControls';
import { BrandMark } from '@renderer/components/common/BrandMark';
import { formatBytes } from '@renderer/utils/formatters';

const FALLBACK_LEGAL_INFO: LegalInfoResponse = {
  license:
    'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n\n本应用 ffpgXui 遵循 GNU GPLv3 开源协议发布，完整协议文本随应用许可证目录分发。',
  thirdPartyNotices:
    '本应用内置或调用静态 FFmpeg / ffprobe 二进制组件（包含 libx264、libx265、libass、libfreetype 等），以及 Electron、React、Tailwind CSS、Zustand、Zod、Lucide 等开源组件。'
};

const SOURCE_LABELS: Record<string, string> = {
  custom: '用户自定义路径',
  'user-updated': '应用内热更新版',
  bundled: '应用内置静态包',
  path: '系统环境变量 PATH',
  missing: '未检测到'
};

export function SettingsModal() {
  const isOpen = useWorkspaceStore((s) => s.isSettingsOpen);
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen);
  const settings = useWorkspaceStore((s) => s.settings);
  const binaryStatus = useWorkspaceStore((s) => s.binaryStatus);
  const hwAccel = useWorkspaceStore((s) => s.hwAccel);
  const cacheStats = useWorkspaceStore((s) => s.cacheStats);
  const platformInfo = useWorkspaceStore((s) => s.platformInfo);
  const appVersion = useWorkspaceStore((s) => s.appVersion);
  const updateStatus = useWorkspaceStore((s) => s.updateStatus);

  const updateSettings = useWorkspaceStore((s) => s.updateSettings);
  const validateFfmpegPaths = useWorkspaceStore((s) => s.validateFfmpegPaths);
  const refreshHwAccel = useWorkspaceStore((s) => s.refreshHwAccel);
  const clearCache = useWorkspaceStore((s) => s.clearCache);
  const checkAppUpdate = useWorkspaceStore((s) => s.checkAppUpdate);
  const downloadAppUpdate = useWorkspaceStore((s) => s.downloadAppUpdate);
  const restartAppToApplyUpdate = useWorkspaceStore((s) => s.restartAppToApplyUpdate);
  const openUpdateReleasePage = useWorkspaceStore((s) => s.openUpdateReleasePage);

  const downloadEngineStatus = useDownloadStore((s) => s.engineStatus);
  const isUpdatingYtDlp = useDownloadStore((s) => s.isUpdatingYtDlp);
  const ytDlpUpdateProgress = useDownloadStore((s) => s.ytDlpUpdateProgress);
  const validateDownloadPaths = useDownloadStore((s) => s.validateDownloadPaths);
  const updateYtDlp = useDownloadStore((s) => s.updateYtDlp);
  const refreshDownloadEngine = useDownloadStore((s) => s.refreshEngineStatus);

  const [ffmpegDraft, setFfmpegDraft] = useState('');
  const [ffprobeDraft, setFfprobeDraft] = useState('');
  const [ytDlpDraft, setYtDlpDraft] = useState('');
  const [jsRuntimeDraft, setJsRuntimeDraft] = useState('');
  const [proxyUrlDraft, setProxyUrlDraft] = useState('');
  const [updateChannel, setUpdateChannel] = useState<'stable' | 'nightly'>('stable');
  const [isValidating, setIsValidating] = useState(false);
  const [isValidatingDownload, setIsValidatingDownload] = useState(false);
  const [isProbingHw, setIsProbingHw] = useState(false);
  const [showLegalViewer, setShowLegalViewer] = useState(false);
  const [legalTab, setLegalTab] = useState<'license' | 'notices'>('license');
  const [legalInfo, setLegalInfo] = useState<LegalInfoResponse | null>(null);
  const [isLoadingLegal, setIsLoadingLegal] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFfmpegDraft(settings.customFfmpegPath ?? '');
    setFfprobeDraft(settings.customFfprobePath ?? '');
    setYtDlpDraft(settings.customYtDlpPath ?? '');
    setJsRuntimeDraft(settings.customJsRuntimePath ?? '');
    setProxyUrlDraft(settings.downloadProxyUrl ?? '');
    const needsRetryProbe = !useDownloadStore.getState().engineStatus?.resolved;
    void refreshDownloadEngine(needsRetryProbe);
    let cancelled = false;
    void window.ffpgx?.settings?.getCacheStats?.().then((res) => {
      if (!cancelled && res?.ok && res.data) {
        useWorkspaceStore.setState({ cacheStats: res.data });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    settings.customFfmpegPath,
    settings.customFfprobePath,
    settings.customYtDlpPath,
    settings.customJsRuntimePath,
    settings.downloadProxyUrl,
    refreshDownloadEngine
  ]);

  if (!isOpen) return null;

  const browseExecutable = async (field: 'ffmpeg' | 'ffprobe' | 'ytdlp' | 'jsruntime') => {
    const titleMap = {
      ffmpeg: '选择自定义 ffmpeg 可执行文件',
      ffprobe: '选择自定义 ffprobe 可执行文件',
      ytdlp: '选择自定义 yt-dlp 可执行文件',
      jsruntime: '选择自定义 Deno / QuickJS / Node 可执行文件'
    };
    const res = await window.ffpgx?.dialog.openFiles({
      title: titleMap[field],
      multiple: false,
      filters: [{ name: '可执行文件', extensions: ['*'] }]
    });
    if (res?.ok && !res.data.canceled && res.data.filePaths[0]) {
      if (field === 'ffmpeg') {
        setFfmpegDraft(res.data.filePaths[0]);
      } else if (field === 'ffprobe') {
        setFfprobeDraft(res.data.filePaths[0]);
      } else if (field === 'ytdlp') {
        setYtDlpDraft(res.data.filePaths[0]);
      } else {
        setJsRuntimeDraft(res.data.filePaths[0]);
      }
    }
  };

  const browseDownloadRootDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择在线视频默认下载根目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      await updateSettings({ defaultDownloadDir: res.data.dirPath });
    }
  };

  const handleValidateDownloadPaths = async () => {
    setIsValidatingDownload(true);
    try {
      await validateDownloadPaths(ytDlpDraft || null, jsRuntimeDraft || null);
    } finally {
      setIsValidatingDownload(false);
    }
  };

  const handleResetDownloadPaths = async () => {
    setYtDlpDraft('');
    setJsRuntimeDraft('');
    setIsValidatingDownload(true);
    try {
      await validateDownloadPaths(null, null);
    } finally {
      setIsValidatingDownload(false);
    }
  };

  const browseOutputDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择默认导出目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      await updateSettings({ defaultOutputDir: res.data.dirPath });
    }
  };

  const handleValidatePaths = async () => {
    setIsValidating(true);
    try {
      await validateFfmpegPaths(ffmpegDraft || null, ffprobeDraft || null);
    } finally {
      setIsValidating(false);
    }
  };

  const handleResetPaths = async () => {
    setFfmpegDraft('');
    setFfprobeDraft('');
    setIsValidating(true);
    try {
      await validateFfmpegPaths(null, null);
    } finally {
      setIsValidating(false);
    }
  };

  const handleRefreshHw = async () => {
    setIsProbingHw(true);
    try {
      await refreshHwAccel();
    } finally {
      setIsProbingHw(false);
    }
  };

  const handleToggleLegalViewer = async () => {
    const nextOpen = !showLegalViewer;
    setShowLegalViewer(nextOpen);
    if (!nextOpen || legalInfo || isLoadingLegal) return;

    setIsLoadingLegal(true);
    try {
      const res = await window.ffpgx?.app?.getLegalInfo?.();
      if (res?.ok && res.data) {
        setLegalInfo(res.data);
      } else {
        setLegalInfo(FALLBACK_LEGAL_INFO);
      }
    } catch {
      setLegalInfo(FALLBACK_LEGAL_INFO);
    } finally {
      setIsLoadingLegal(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="引擎与偏好设置"
      className="glass-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={() => setSettingsOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-panel-strong flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-[24px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line/[0.07] px-5 py-4">
          <div>
            <h2 className="text-[16px] font-bold text-ink">设置与引擎状态</h2>
            <p className="text-[12px] text-ink-muted">
              ffpgXui v{appVersion} · {platformInfo ? `${platformInfo.platform} (${platformInfo.arch})` : '桌面环境'}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={() => setSettingsOpen(false)}
            className="glass-chip pressable flex h-8 w-8 items-center justify-center rounded-full text-ink-3 hover:bg-surface/90 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Binary Resolution Status */}
          <section className="rounded-2xl border border-line/[0.07] bg-surface/55 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {binaryStatus?.resolved ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-rose-500" />
                )}
                <h3 className="text-[13px] font-bold text-ink">FFmpeg / ffprobe 内核状态</h3>
              </div>
              <span className="glass-chip rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ink-3">
                {binaryStatus ? SOURCE_LABELS[binaryStatus.ffmpegSource] : '状态未加载'}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
              <div className="rounded-xl border border-line/[0.07] bg-surface/75 p-2.5">
                <div className="font-semibold text-ink">
                  FFmpeg {binaryStatus?.ffmpegVersion ? `(${binaryStatus.ffmpegVersion})` : ''}
                </div>
                <div className="selectable-text mt-1 truncate font-mono text-[10px] text-ink-muted">
                  {binaryStatus?.ffmpegPath ?? '未检测到可执行路径'}
                </div>
              </div>
              <div className="rounded-xl border border-line/[0.07] bg-surface/75 p-2.5">
                <div className="font-semibold text-ink">
                  ffprobe {binaryStatus?.ffprobeVersion ? `(${binaryStatus.ffprobeVersion})` : ''}
                </div>
                <div className="selectable-text mt-1 truncate font-mono text-[10px] text-ink-muted">
                  {binaryStatus?.ffprobePath ?? '未检测到可执行路径'}
                </div>
              </div>
            </div>

            {/* Custom Path Overrides */}
            <div className="mt-3 space-y-2.5 border-t border-line/[0.07] pt-3">
              <div className="text-[12px] font-semibold text-ink">
                自定义 FFmpeg / ffprobe 路径（留空则自动使用内置或系统默认）
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="自定义 ffmpeg 路径"
                  value={ffmpegDraft}
                  onChange={(e) => setFfmpegDraft(e.target.value)}
                  placeholder="自定义 ffmpeg 路径，例如 /opt/homebrew/bin/ffmpeg"
                  className="glass-input min-w-0 flex-1 rounded-xl px-3 py-1.5 font-mono text-[11px] text-ink"
                />
                <button
                  type="button"
                  onClick={() => void browseExecutable('ffmpeg')}
                  className="glass-chip pressable flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-surface/90"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>浏览</span>
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="自定义 ffprobe 路径"
                  value={ffprobeDraft}
                  onChange={(e) => setFfprobeDraft(e.target.value)}
                  placeholder="自定义 ffprobe 路径，例如 /opt/homebrew/bin/ffprobe"
                  className="glass-input min-w-0 flex-1 rounded-xl px-3 py-1.5 font-mono text-[11px] text-ink"
                />
                <button
                  type="button"
                  onClick={() => void browseExecutable('ffprobe')}
                  className="glass-chip pressable flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-surface/90"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>浏览</span>
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isValidating}
                  onClick={() => void handleResetPaths()}
                  className="glass-chip pressable rounded-full px-3.5 py-1.5 text-[11px] font-medium text-ink-3 hover:bg-surface/90 hover:text-ink"
                >
                  恢复默认解析
                </button>
                <button
                  type="button"
                  disabled={isValidating}
                  onClick={() => void handleValidatePaths()}
                  className="pressable rounded-full bg-primary px-4 py-1.5 text-[11px] font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-50"
                >
                  {isValidating ? '校验中...' : '校验并保存路径'}
                </button>
              </div>
            </div>
          </section>

          {/* Online Video Download Engine (yt-dlp & Deno + Proxy) */}
          <section className="rounded-2xl border border-line/[0.07] bg-surface/55 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {downloadEngineStatus?.resolved ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <CloudDownload className="h-4 w-4 text-amber-500" />
                )}
                <h3 className="text-[13px] font-bold text-ink">在线视频下载引擎（yt-dlp & JS 运行时）</h3>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  aria-label="选择 yt-dlp 更新通道"
                  value={updateChannel}
                  onChange={(e) => setUpdateChannel(e.target.value as 'stable' | 'nightly')}
                  className="glass-input rounded-full px-2 py-1 text-[10px] text-ink"
                >
                  <option value="stable">Stable 稳定版</option>
                  <option value="nightly">Nightly 每日版</option>
                </select>
                <button
                  type="button"
                  disabled={isUpdatingYtDlp}
                  onClick={() => void updateYtDlp(updateChannel)}
                  className="glass-chip pressable flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-ink hover:bg-surface/90 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${isUpdatingYtDlp ? 'animate-spin' : ''}`} />
                  <span>{isUpdatingYtDlp ? '更新中...' : '检查并更新 yt-dlp'}</span>
                </button>
              </div>
            </div>

            {isUpdatingYtDlp && ytDlpUpdateProgress && (
              <div className="space-y-1.5 rounded-xl border border-line/[0.08] bg-surface/75 px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between gap-2 text-ink-3">
                  <span className="truncate">{ytDlpUpdateProgress.message}</span>
                  <span className="shrink-0 tabular-nums font-semibold text-ink">
                    {ytDlpUpdateProgress.downloadedBytes !== undefined &&
                    ytDlpUpdateProgress.totalBytes
                      ? `${formatBytes(ytDlpUpdateProgress.downloadedBytes)} / ${formatBytes(ytDlpUpdateProgress.totalBytes)}`
                      : ytDlpUpdateProgress.percent !== undefined
                        ? `${ytDlpUpdateProgress.percent}%`
                        : ''}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/10">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-150"
                    style={{ width: `${Math.max(6, ytDlpUpdateProgress.percent ?? 12)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
              <div className="rounded-xl border border-line/[0.07] bg-surface/75 p-2.5">
                <div className="flex items-center justify-between gap-1 font-semibold text-ink">
                  <span>
                    yt-dlp{' '}
                    {downloadEngineStatus?.ytDlpVersion
                      ? `(${downloadEngineStatus.ytDlpVersion})`
                      : ''}
                  </span>
                  <span className="text-[10px] font-normal text-ink-muted">
                    {downloadEngineStatus
                      ? SOURCE_LABELS[downloadEngineStatus.ytDlpSource]
                      : '未检测'}
                  </span>
                </div>
                <div className="selectable-text mt-1 truncate font-mono text-[10px] text-ink-muted">
                  {downloadEngineStatus?.ytDlpPath ?? '未检测到 yt-dlp，可点击上方按钮一键下载'}
                </div>
              </div>

              <div className="rounded-xl border border-line/[0.07] bg-surface/75 p-2.5">
                <div className="flex items-center justify-between gap-1 font-semibold text-ink">
                  <span>
                    JS 运行时{' '}
                    {downloadEngineStatus?.jsRuntimeKind &&
                    downloadEngineStatus.jsRuntimeKind !== 'none'
                      ? `(${downloadEngineStatus.jsRuntimeKind} ${downloadEngineStatus.jsRuntimeVersion ?? ''})`
                      : ''}
                  </span>
                  <span className="text-[10px] font-normal text-ink-muted">
                    {downloadEngineStatus
                      ? SOURCE_LABELS[downloadEngineStatus.jsRuntimeSource]
                      : '未检测'}
                  </span>
                </div>
                <div className="selectable-text mt-1 truncate font-mono text-[10px] text-ink-muted">
                  {downloadEngineStatus?.jsRuntimePath ??
                    '未检测到 Deno/Node（YouTube 挑战解密需要）'}
                </div>
              </div>
            </div>

            {/* Proxy & Download Root */}
            <div className="space-y-2.5 border-t border-line/[0.07] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                  <Globe className="h-3.5 w-3.5" />
                  <span>网络代理配置（访问 YouTube / X 时建议开启）</span>
                </div>
                <select
                  aria-label="下载代理模式"
                  value={settings.downloadProxyMode}
                  onChange={(e) =>
                    void updateSettings({
                      downloadProxyMode: e.target.value as DownloadProxyMode
                    })
                  }
                  className="glass-input rounded-xl px-2.5 py-1 text-[11px] text-ink"
                >
                  <option value="system">跟随系统代理</option>
                  <option value="custom">自定义代理地址</option>
                  <option value="direct">直连（不使用代理）</option>
                </select>
              </div>

              {settings.downloadProxyMode === 'custom' && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label="自定义代理地址"
                    value={proxyUrlDraft}
                    onChange={(e) => setProxyUrlDraft(e.target.value)}
                    placeholder="例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
                    className="glass-input min-w-0 flex-1 rounded-xl px-3 py-1.5 font-mono text-[11px] text-ink"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void updateSettings({ downloadProxyUrl: proxyUrlDraft.trim() || null })
                    }
                    className="pressable rounded-xl bg-primary px-3.5 py-1.5 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
                  >
                    保存代理
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium text-ink-3">在线下载保存根目录</div>
                  <div className="truncate font-mono text-[10px] text-ink-muted">
                    {settings.defaultDownloadDir ?? '默认系统下载目录 / ffpgXui（按平台自动建子目录）'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="flex items-center gap-1 text-[11px] text-ink-muted">
                    <span>并发</span>
                    <select
                      aria-label="下载并发数"
                      value={settings.downloadConcurrency}
                      onChange={(e) =>
                        void updateSettings({ downloadConcurrency: Number(e.target.value) })
                      }
                      className="glass-input rounded-lg px-2 py-1 text-[11px] text-ink"
                    >
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                      <option value={3}>3</option>
                      <option value={4}>4</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => void browseDownloadRootDir()}
                    className="glass-chip pressable shrink-0 rounded-full px-3 py-1 text-[11px] font-medium text-ink hover:bg-surface/90"
                  >
                    更改目录
                  </button>
                </div>
              </div>
            </div>

            {/* Custom yt-dlp / JS Runtime Overrides */}
            <div className="space-y-2 border-t border-line/[0.07] pt-3">
              <div className="text-[11px] font-semibold text-ink-3">
                自定义 yt-dlp / JS 运行时路径（可选，留空自动使用内置或热更新版）
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="自定义 yt-dlp 路径"
                  value={ytDlpDraft}
                  onChange={(e) => setYtDlpDraft(e.target.value)}
                  placeholder="自定义 yt-dlp 路径，例如 /opt/homebrew/bin/yt-dlp"
                  className="glass-input min-w-0 flex-1 rounded-xl px-3 py-1.5 font-mono text-[11px] text-ink"
                />
                <button
                  type="button"
                  onClick={() => void browseExecutable('ytdlp')}
                  className="glass-chip pressable flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-surface/90"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>浏览</span>
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="自定义 JS 运行时路径"
                  value={jsRuntimeDraft}
                  onChange={(e) => setJsRuntimeDraft(e.target.value)}
                  placeholder="自定义 Deno / Node 路径，例如 /opt/homebrew/bin/deno"
                  className="glass-input min-w-0 flex-1 rounded-xl px-3 py-1.5 font-mono text-[11px] text-ink"
                />
                <button
                  type="button"
                  onClick={() => void browseExecutable('jsruntime')}
                  className="glass-chip pressable flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-surface/90"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>浏览</span>
                </button>
              </div>
              <div className="flex items-center justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={isValidatingDownload}
                  onClick={() => void handleResetDownloadPaths()}
                  className="glass-chip pressable rounded-full px-3 py-1 text-[11px] font-medium text-ink-3 hover:text-ink"
                >
                  恢复默认
                </button>
                <button
                  type="button"
                  disabled={isValidatingDownload}
                  onClick={() => void handleValidateDownloadPaths()}
                  className="pressable rounded-full bg-primary px-3.5 py-1 text-[11px] font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-50"
                >
                  {isValidatingDownload ? '校验中...' : '校验下载内核'}
                </button>
              </div>
            </div>
          </section>

          {/* Hardware Acceleration */}
          <section className="rounded-2xl border border-line/[0.07] bg-surface/55 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-ink" />
                <h3 className="text-[13px] font-bold text-ink">硬件编码加速</h3>
              </div>
              <button
                type="button"
                disabled={isProbingHw}
                onClick={() => void handleRefreshHw()}
                className="glass-chip pressable flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium text-ink-2 hover:bg-surface/90"
              >
                <RefreshCw className={`h-3 w-3 ${isProbingHw ? 'animate-spin' : ''}`} />
                <span>重新探测</span>
              </button>
            </div>

            <div className="rounded-xl border border-line/[0.06] bg-surface/65 p-3 text-[11px] text-ink-3 space-y-1">
              <div>
                <span className="font-semibold text-ink">探测结果：</span>
                {hwAccel?.summaryLabel ?? '尚未完成探测'}
                {hwAccel?.probeDurationMs !== undefined ? `（耗时 ${hwAccel.probeDurationMs} ms）` : ''}
              </div>
              {hwAccel && hwAccel.availableEncoders.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {hwAccel.availableEncoders.map((enc) => (
                    <span
                      key={enc}
                      className="glass-chip rounded-md px-2 py-0.5 font-mono text-[10px] text-ink"
                    >
                      {enc}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <PillSwitch
              label="优先启用硬件加速编码"
              description="当硬件编码初始化失败时，将自动静默切换为 libx264 兼容软件编码"
              checked={settings.enableHwAccel}
              onChange={(checked) => void updateSettings({ enableHwAccel: checked })}
            />
          </section>

          {/* Preview Proxy & Cache */}
          <section className="rounded-2xl border border-line/[0.07] bg-surface/55 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-ink" />
                <h3 className="text-[13px] font-bold text-ink">预览代理与缓存管理</h3>
              </div>
              <button
                type="button"
                onClick={() => void clearCache('all')}
                className="glass-chip pressable flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50/90"
              >
                <Trash2 className="h-3 w-3" />
                <span>清理全部缓存</span>
              </button>
            </div>

            <PillSwitch
              label="非原生格式自动生成后台流畅预览"
              description="导入 MKV / HEVC / ProRes 等格式时，后台轻量转码供实时播放（不影响原始文件导出）"
              checked={settings.autoProxyForNonNative}
              onChange={(checked) => void updateSettings({ autoProxyForNonNative: checked })}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/[0.06] bg-surface/65 px-3 py-2.5 text-[11px] text-ink-3">
              <span>
                当前已用缓存：
                <strong className="ml-1 text-ink">
                  {cacheStats ? formatBytes(cacheStats.totalBytes) : '0 B'}
                </strong>
                {cacheStats ? `（${cacheStats.fileCount} 个缓存文件）` : ''}
              </span>
              <span>上限配额：{settings.proxyCacheQuotaMb} MB</span>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-ink-3">默认导出目录</div>
                <div className="truncate text-[11px] text-ink-muted">
                  {settings.defaultOutputDir ?? '未固定（每次导出时随源文件所在目录生成）'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void browseOutputDir()}
                className="glass-chip pressable shrink-0 rounded-full px-3 py-1 text-[11px] font-medium text-ink hover:bg-surface/90"
              >
                更改目录
              </button>
            </div>
          </section>

          {/* About & Open-Source License Viewer (M4) */}
          <section className="rounded-2xl border border-line/[0.07] bg-surface/55 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <BrandMark size={36} className="mt-0.5 shrink-0" />
                <div className="space-y-0.5 text-[11px] leading-relaxed text-ink-3">
                  <div className="flex items-center gap-1.5 text-[12px] font-bold text-ink">
                    <ShieldCheck className="h-3.5 w-3.5 text-ink" />
                    <span>关于与开源许可</span>
                  </div>
                  <div>
                    ffpgXui v{appVersion}
                    {updateStatus?.isHotLoaded ? ' · 热更新运行中' : ' · 内置版本'}
                    {updateStatus && updateStatus.shellVersion !== appVersion
                      ? ` (基础壳 v${updateStatus.shellVersion})`
                      : ''}{' '}
                    · {platformInfo ? `${platformInfo.platform} (${platformInfo.arch})` : '桌面环境'} ·
                    内核来源：{binaryStatus ? SOURCE_LABELS[binaryStatus.ffmpegSource] : '未检测'}
                    {binaryStatus?.ffmpegVersion ? ` (${binaryStatus.ffmpegVersion})` : ''}
                  </div>
                  <div className="text-ink-muted">
                    本软件遵循 GNU GPLv3 开源协议发布，内置或调用的静态 FFmpeg / ffprobe 组件遵循对应开源许可证条款。
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={
                    updateStatus?.phase === 'checking' || updateStatus?.phase === 'downloading'
                  }
                  onClick={() => void checkAppUpdate()}
                  className="glass-chip pressable flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium text-ink hover:bg-surface/90 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${updateStatus?.phase === 'checking' ? 'animate-spin' : ''}`}
                  />
                  <span>{updateStatus?.phase === 'checking' ? '检查中...' : '检查更新'}</span>
                </button>

                <button
                  type="button"
                  aria-expanded={showLegalViewer}
                  onClick={() => void handleToggleLegalViewer()}
                  className="glass-chip pressable flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium text-ink hover:bg-surface/90"
                >
                  <span>查看 GPLv3 协议与第三方声明</span>
                  {showLegalViewer ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Incremental Hot-Update Status Row */}
            {updateStatus &&
              (updateStatus.phase !== 'idle' || Boolean(updateStatus.lastRollbackNotice)) && (
                <div className="rounded-xl border border-line/[0.08] bg-surface/75 px-3 py-2.5 text-[11px]">
                  {updateStatus.lastRollbackNotice && updateStatus.phase !== 'available' && (
                    <div className="mb-1.5 flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{updateStatus.lastRollbackNotice}</span>
                    </div>
                  )}

                  {updateStatus.phase === 'available' && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-semibold text-ink">
                          发现增量热更新 v{updateStatus.availableVersion}
                          {updateStatus.bundleSizeBytes
                            ? ` · 仅 ${formatBytes(updateStatus.bundleSizeBytes)}`
                            : ''}
                        </div>
                        {updateStatus.releaseNotes && (
                          <div className="truncate text-ink-muted" title={updateStatus.releaseNotes}>
                            {updateStatus.releaseNotes}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void downloadAppUpdate()}
                        className="pressable rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
                      >
                        立即热更新
                      </button>
                    </div>
                  )}

                  {updateStatus.phase === 'downloading' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-ink-3">
                        <span>正在下载并校验热更新包 v{updateStatus.availableVersion}...</span>
                        <span className="tabular-nums font-semibold text-ink">
                          {updateStatus.downloadProgress ?? 0}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/10">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-150"
                          style={{ width: `${Math.max(4, updateStatus.downloadProgress ?? 0)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {updateStatus.phase === 'ready-to-restart' && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          热更新包 v{updateStatus.availableVersion} 已校验就绪，重启后立即生效
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void restartAppToApplyUpdate()}
                        className="pressable rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                      >
                        立即重启生效
                      </button>
                    </div>
                  )}

                  {updateStatus.phase === 'shell-upgrade-required' && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-amber-700 dark:text-amber-300">
                        v{updateStatus.availableVersion} 需要基础壳 ≥ v{updateStatus.minShellVersion}
                        ，请下载最新完整安装包。
                      </div>
                      <button
                        type="button"
                        onClick={() => void openUpdateReleasePage(updateStatus.releaseUrl)}
                        className="glass-chip pressable rounded-full px-3 py-1 text-[11px] font-semibold text-ink hover:bg-surface/90"
                      >
                        前往下载页
                      </button>
                    </div>
                  )}

                  {updateStatus.phase === 'up-to-date' && (
                    <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>当前已是最新版本（v{updateStatus.currentVersion}）</span>
                    </div>
                  )}

                  {updateStatus.phase === 'error' && updateStatus.error && (
                    <div className="space-y-0.5 text-rose-700 dark:text-rose-300">
                      <div className="font-semibold">{updateStatus.error.message}</div>
                      {updateStatus.error.suggestion && (
                        <div className="text-[10px] opacity-85">{updateStatus.error.suggestion}</div>
                      )}
                    </div>
                  )}
                </div>
              )}

            {showLegalViewer && (
              <div className="space-y-2.5 border-t border-line/[0.07] pt-3">
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="开源协议文档">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={legalTab === 'license'}
                    onClick={() => setLegalTab('license')}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                      legalTab === 'license'
                        ? 'border-primary bg-primary text-on-primary'
                        : 'glass-chip text-ink-3 hover:text-ink'
                    }`}
                  >
                    GPLv3 开源协议 (LICENSE)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={legalTab === 'notices'}
                    onClick={() => setLegalTab('notices')}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                      legalTab === 'notices'
                        ? 'border-primary bg-primary text-on-primary'
                        : 'glass-chip text-ink-3 hover:text-ink'
                    }`}
                  >
                    第三方开源声明 (THIRD_PARTY_NOTICES)
                  </button>
                </div>

                {isLoadingLegal ? (
                  <div className="rounded-xl border border-line/[0.07] bg-surface/80 p-3 text-[11px] text-ink-muted">
                    正在加载开源协议与第三方声明文本...
                  </div>
                ) : (
                  <pre className="selectable-text max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-line/[0.07] bg-surface/85 p-3 font-mono text-[10px] leading-relaxed text-ink-2">
                    {legalTab === 'license'
                      ? (legalInfo?.license ?? FALLBACK_LEGAL_INFO.license)
                      : (legalInfo?.thirdPartyNotices ?? FALLBACK_LEGAL_INFO.thirdPartyNotices)}
                  </pre>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
