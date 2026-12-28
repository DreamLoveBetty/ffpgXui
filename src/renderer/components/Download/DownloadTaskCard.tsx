import { useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FolderOpen,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Video,
  X
} from 'lucide-react';
import type { DownloadPlatform, DownloadTaskRecord } from '@shared/types';
import { DotMatrixText } from '@renderer/components/common/DotMatrixText';
import { PLATFORM_UI_MAP } from '@renderer/utils/downloadHelpers';
import { formatBytes, formatTimecode } from '@renderer/utils/formatters';

export interface DownloadTaskCardProps {
  task: DownloadTaskRecord;
  revealLabel: string;
  isLoggingThisPlatform: boolean;
  expandedStderr: boolean;
  onCancel: (taskId: string) => void;
  onRetry: (taskId: string) => void;
  onRemove: (taskId: string) => void;
  onImportToAssets: (task: DownloadTaskRecord) => void;
  onSendToBatchConvert: (task: DownloadTaskRecord) => void;
  onRevealInFinder: (outputPath: string) => void;
  onOpenLoginWindow: (platform: DownloadPlatform, taskId: string) => void;
  onImportCookies: (platform: DownloadPlatform, taskId: string) => void;
  onToggleStderr: (taskId: string) => void;
  isBookmarked?: boolean;
  onBookmarkTask?: (task: DownloadTaskRecord) => void;
}

const PLATFORM_CODES: Record<DownloadPlatform, string> = {
  youtube: 'YTB',
  x: 'X',
  bilibili: 'BILI',
  xiaohongshu: 'XHS',
  douyin: 'DY',
  tiktok: 'TT',
  other: 'WEB'
};

const SITE_DOT_MATRIX_CODES: Record<string, string> = {
  PornHub: 'PHUB',
  XVideos: 'XVID',
  XHamster: 'XHAM',
  XNXX: 'XNXX',
  SpankBang: 'SPBK',
  RedTube: 'RTUB',
  YouPorn: 'YPRN',
  EPorner: 'EPRN',
  MissAV: 'MSAV',
  Instagram: 'INST',
  Facebook: 'FB',
  Reddit: 'RDDT',
  Twitch: 'TWCH',
  Vimeo: 'VIME',
  Weibo: 'WEIB',
  Niconico: 'NICO',
  Dailymotion: 'DMOT'
};

function resolveTaskPlatformCode(task: DownloadTaskRecord): string {
  if (task.platform !== 'other' || !task.siteName) {
    return PLATFORM_CODES[task.platform];
  }
  if (SITE_DOT_MATRIX_CODES[task.siteName]) {
    return SITE_DOT_MATRIX_CODES[task.siteName]!;
  }
  const clean = task.siteName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4);
  return clean || 'WEB';
}

function resolveTargetCode(task: DownloadTaskRecord): string {
  if (task.audioOnly) {
    return task.qualityPreset === 'audio-m4a' ? 'M4A' : 'MP3';
  }
  const rawRes = (task.resolution ?? '').trim().toUpperCase();
  if (rawRes === '2160P' || rawRes === '4K') return '4K';
  if (rawRes) return rawRes;

  switch (task.qualityPreset) {
    case '2160p':
      return '4K';
    case '1080p':
      return '1080P';
    case '720p':
      return '720P';
    case '480p':
      return '480P';
    default:
      return 'MAX';
  }
}

export function DownloadTaskCard({
  task,
  revealLabel,
  isLoggingThisPlatform,
  expandedStderr,
  onCancel,
  onRetry,
  onRemove,
  onImportToAssets,
  onSendToBatchConvert,
  onRevealInFinder,
  onOpenLoginWindow,
  onImportCookies,
  onToggleStderr,
  isBookmarked = false,
  onBookmarkTask
}: DownloadTaskCardProps) {
  const pInfo = PLATFORM_UI_MAP[task.platform];
  const displayLabel =
    task.platform === 'other' && task.siteName ? task.siteName : pInfo.shortLabel;
  const isActive =
    task.status === 'probing' ||
    task.status === 'queued' ||
    task.status === 'downloading' ||
    task.status === 'merging';

  const platformCode = resolveTaskPlatformCode(task);
  const targetCode = resolveTargetCode(task);
  const pct = Math.max(0, Math.min(100, Math.round(task.progress)));
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const showThumbnail = Boolean(task.thumbnailUrl && failedThumbUrl !== task.thumbnailUrl);

  const podHeading = (() => {
    switch (task.status) {
      case 'downloading':
        return task.etaText ? `${pct}% · 剩 ${task.etaText}` : `${pct}%`;
      case 'merging':
        return '合并中';
      case 'completed':
        return '已完成';
      case 'auth_required':
        return '需要登录';
      case 'failed':
        return '失败';
      case 'probing':
        return '解析中';
      case 'queued':
        return '排队中';
      case 'cancelled':
        return '已取消';
    }
  })();

  const podMiddle = (() => {
    if (task.status === 'downloading' && task.downloadedBytes && task.totalBytes) {
      return `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`;
    }
    if (task.speedText) {
      return `速度 ${task.speedText}`;
    }
    if (task.fileSizeBytes) {
      return `${targetCode} · ${formatBytes(task.fileSizeBytes)}`;
    }
    return `${targetCode} · ${displayLabel}`;
  })();

  const podMicroStatus = (() => {
    switch (task.status) {
      case 'downloading':
        return {
          text: task.speedText ? `SPEED ${task.speedText.toUpperCase()}` : `PROGRESS ${pct}%`,
          className: 'text-[#EA580C] dark:text-amber-400'
        };
      case 'merging':
        return {
          text: 'FFMPEG MERGING',
          className: 'text-indigo-600 dark:text-indigo-300'
        };
      case 'probing':
        return {
          text: 'PROBING STREAM',
          className: 'text-sky-600 dark:text-sky-300'
        };
      case 'queued':
        return {
          text: 'IN QUEUE',
          className: 'text-ink-muted'
        };
      case 'completed':
        return {
          text: `SAVED · ${displayLabel.toUpperCase()}`,
          className: 'text-emerald-600 dark:text-emerald-400'
        };
      case 'auth_required':
        return {
          text: 'LOGIN REQUIRED',
          className: 'text-[#EA580C] dark:text-amber-400'
        };
      case 'failed':
        return {
          text: 'FAILED',
          className: 'text-rose-600 dark:text-rose-400'
        };
      case 'cancelled':
        return {
          text: 'CANCELLED',
          className: 'text-ink-muted'
        };
    }
  })();

  return (
    <article
      data-download-card={task.id}
      data-download-status={task.status}
      className="dl-flight-card dl-dot-matrix-bg p-3.5"
    >
      {/* Top Row: Left Media/Route Info + Right Telemetry Pod */}
      <div className="relative z-10 flex items-stretch justify-between gap-3">
        {/* Left Zone */}
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {/* Compact Cover Thumbnail */}
          <div className="relative h-[58px] w-[92px] shrink-0 overflow-hidden rounded-[12px] border border-line/[0.08] bg-fill/80">
            {showThumbnail ? (
              <img
                src={task.thumbnailUrl}
                alt={task.title}
                referrerPolicy="no-referrer"
                onError={() => setFailedThumbUrl(task.thumbnailUrl ?? null)}
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div
                className={`flex h-full w-full flex-col items-center justify-center gap-0.5 text-ink-muted ${
                  task.durationSec ? 'pb-3' : ''
                }`}
              >
                <Video className="h-4 w-4" style={{ color: pInfo.dotColor }} />
                <span className="text-[9px] font-semibold leading-none">{displayLabel}</span>
              </div>
            )}
            {task.durationSec ? (
              <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 py-0.5 text-[9px] font-medium tabular-nums text-white">
                {formatTimecode(task.durationSec)}
              </span>
            ) : null}
          </div>

          {/* Dot-Matrix Route Header + Title + Metadata */}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1.5 text-ink">
                <DotMatrixText text={platformCode} size="sm" className="text-ink" />
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#EA580C]" aria-hidden="true" />
                <DotMatrixText text={targetCode} size="sm" className="text-ink" />
              </div>

              <span
                className={`rounded-full border px-1.5 py-0.5 text-[9px] font-bold ${pInfo.badgeClass}`}
              >
                {displayLabel}
              </span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[9px] font-medium ${
                  task.usedAuth
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-fill text-ink-muted'
                }`}
              >
                {task.usedAuth ? '已登录会话' : '免登公开'}
              </span>
            </div>

            <h3 className="truncate text-[13px] font-bold leading-snug text-ink" title={task.title}>
              {task.title}
            </h3>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-muted">
              {task.author && <span className="truncate max-w-[120px]">作者：{task.author}</span>}
              {task.fileSizeBytes ? <span>{formatBytes(task.fileSizeBytes)}</span> : null}
              <span
                className="selectable-text min-w-0 max-w-[240px] truncate font-mono text-[10px]"
                title={task.outputPath ?? task.outputDir}
              >
                {task.outputPath ?? `${task.outputDir}/`}
              </span>
            </div>
          </div>
        </div>

        {/* Right Zone: Embedded Telemetry Pod */}
        <div className="dl-telemetry-pod flex w-[192px] shrink-0 flex-col justify-between gap-1 rounded-[14px] p-2.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[12px] font-bold tabular-nums text-ink">{podHeading}</span>
            <div className="flex shrink-0 items-center gap-1">
              {isActive && (
                <button
                  type="button"
                  aria-label={`取消下载 ${task.title}`}
                  title="取消下载"
                  onClick={() => onCancel(task.id)}
                  className="glass-chip pressable flex h-6 w-6 items-center justify-center rounded-full text-ink-3 hover:bg-rose-50 hover:text-rose-600"
                >
                  <X className="h-3 w-3" />
                </button>
              )}

              {(task.status === 'failed' || task.status === 'cancelled') && (
                <button
                  type="button"
                  title={`重试 ${task.title}`}
                  onClick={() => onRetry(task.id)}
                  className="glass-chip pressable flex h-6 items-center gap-1 rounded-full px-2 text-[10px] font-semibold text-ink hover:bg-surface/90"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>重试</span>
                </button>
              )}

              {onBookmarkTask && (
                <button
                  type="button"
                  aria-label={isBookmarked ? `已收藏 ${task.title}` : `收藏站点页面 ${task.title}`}
                  title={isBookmarked ? '已加入站点收藏夹（点击更新）' : '收藏到对应站点文件夹'}
                  onClick={() => onBookmarkTask(task)}
                  className={`glass-chip pressable flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                    isBookmarked
                      ? 'text-amber-500 hover:bg-amber-500/10'
                      : 'text-ink-muted hover:bg-amber-500/10 hover:text-amber-600'
                  }`}
                >
                  <Star className={`h-3 w-3 ${isBookmarked ? 'fill-current' : ''}`} />
                </button>
              )}

              {!isActive && (
                <button
                  type="button"
                  aria-label={`移除记录 ${task.title}`}
                  title="移除该条记录（保留本地文件）"
                  onClick={() => onRemove(task.id)}
                  className="glass-chip pressable flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="truncate text-[10px] tabular-nums text-ink-muted">{podMiddle}</div>

          <div className={`truncate text-[10px] font-bold uppercase tracking-wide ${podMicroStatus.className}`}>
            {podMicroStatus.text}
          </div>
        </div>
      </div>

      {/* Bottom Row: Luminous Liquid Progress Track */}
      <div className="dl-progress-track relative z-10 mt-3">
        {task.status === 'downloading' && (
          <>
            <div
              className={`dl-progress-pill dl-progress-pill--downloading ${
                pct >= 24 ? 'justify-between px-2.5' : 'px-0'
              }`}
              style={{ width: `${pct}%`, minWidth: pct > 0 ? '8px' : '0px' }}
            >
              {pct >= 76 ? (
                <span className="relative z-10 text-[11px] font-bold tabular-nums text-[#142802]">
                  {task.etaText ? `-${task.etaText}` : (task.speedText ?? '')}
                </span>
              ) : pct >= 24 ? (
                <span aria-hidden="true" />
              ) : null}
              {pct >= 24 && (
                <span className="relative z-10 flex items-center gap-1.5 text-[11px] font-bold tabular-nums text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.4)]">
                  <span>{pct}%</span>
                  <ArrowDownToLine className="h-3.5 w-3.5 text-white" aria-hidden="true" />
                </span>
              )}
            </div>
            {pct < 24 && (
              <span className="ml-2 text-[11px] font-bold tabular-nums text-ink">{pct}%</span>
            )}
            {pct < 76 && (
              <span className="ml-auto pr-3 text-[11px] font-semibold tabular-nums text-ink-muted">
                {task.etaText ? `-${task.etaText}` : (task.speedText ?? '')}
              </span>
            )}
          </>
        )}

        {(task.status === 'probing' || task.status === 'queued') && (
          <>
            <div className="dl-progress-pill--probing inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              <span>{task.status === 'probing' ? '解析视频流...' : '排队等待中...'}</span>
            </div>
            {task.notice && (
              <span className="ml-2 truncate text-[10px] text-ink-muted">{task.notice}</span>
            )}
            <span className="ml-auto shrink-0 pr-3 text-[11px] font-bold tabular-nums text-ink-muted">
              0%
            </span>
          </>
        )}

        {task.status === 'merging' &&
          (() => {
            const mergingPct = Math.max(92, pct);
            return (
              <div
                className="dl-progress-pill dl-progress-pill--merging justify-between gap-2 px-3"
                style={{ width: `${mergingPct}%` }}
              >
                <span className="relative z-10 truncate text-[11px] font-semibold text-white">
                  {task.notice ?? '正在使用 FFmpeg 混流封装...'}
                </span>
                <span className="relative z-10 flex shrink-0 items-center gap-1.5 text-[11px] font-bold tabular-nums text-white">
                  <span>{mergingPct}%</span>
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </div>
            );
          })()}

        {task.status === 'completed' && (
          <div
            className="dl-progress-pill dl-progress-pill--completed justify-between px-3"
            style={{ width: '100%' }}
          >
            <span className="text-[11px] font-bold text-white">100% · 已完成</span>
            <CheckCircle2 className="h-4 w-4 shrink-0 text-white" aria-hidden="true" />
          </div>
        )}

        {task.status === 'auth_required' && (
          <div
            className="dl-progress-pill dl-progress-pill--auth justify-between px-3"
            style={{ width: '100%' }}
          >
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>需要登录隔离会话以继续下载</span>
            </span>
            <span className="text-[10px] font-bold tracking-wide text-amber-700 dark:text-amber-300">
              AUTH REQUIRED
            </span>
          </div>
        )}

        {task.status === 'failed' && (
          <div
            className="dl-progress-pill dl-progress-pill--failed justify-between px-3"
            style={{ width: '100%' }}
          >
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-200">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>下载未能完成，请查看下方原因或重试</span>
            </span>
            <span className="text-[10px] font-bold tracking-wide text-rose-600 dark:text-rose-300">
              FAILED
            </span>
          </div>
        )}

        {task.status === 'cancelled' && (
          <div
            className="dl-progress-pill dl-progress-pill--cancelled justify-between px-3"
            style={{ width: '100%' }}
          >
            <span className="text-[11px] font-medium text-ink-muted">下载任务已取消</span>
            <span className="text-[10px] font-semibold tracking-wide text-ink-subtle">
              CANCELLED
            </span>
          </div>
        )}
      </div>

      {/* Conditional Expansion Footer */}
      {task.status === 'auth_required' && (
        <div className="relative z-10 mt-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-950 dark:text-amber-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 font-semibold">
                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>{task.error?.message ?? `该 ${displayLabel} 内容需要登录后下载`}</span>
              </div>
              {task.error?.suggestion && (
                <div className="text-[10px] opacity-85">{task.error.suggestion}</div>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {pInfo.supportsLoginWindow && (
                <button
                  type="button"
                  disabled={isLoggingThisPlatform}
                  onClick={() => onOpenLoginWindow(task.platform, task.id)}
                  className="pressable flex items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  {isLoggingThisPlatform ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <KeyRound className="h-3 w-3" />
                  )}
                  <span>
                    {isLoggingThisPlatform ? '等待登录...' : `登录 ${displayLabel} 并重试`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onImportCookies(task.platform, task.id)}
                className="glass-chip pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium text-ink hover:bg-surface/90"
              >
                <Upload className="h-3 w-3" />
                <span>导入 cookies.txt</span>
              </button>
              {!pInfo.supportsLoginWindow && (
                <button
                  type="button"
                  onClick={() => onRetry(task.id)}
                  className="pressable flex items-center gap-1 rounded-full bg-amber-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-amber-700"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>重试</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {task.status === 'failed' && task.error && (
        <div className="relative z-10 mt-2.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-900 dark:text-rose-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
              <span>{task.error.message}</span>
            </div>
            {task.error.rawStderr && (
              <button
                type="button"
                onClick={() => onToggleStderr(task.id)}
                className="flex items-center gap-0.5 text-[10px] opacity-80 hover:opacity-100"
              >
                <span>技术详情</span>
                {expandedStderr ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
          {task.error.suggestion && (
            <div className="mt-0.5 text-[10px] opacity-85">建议：{task.error.suggestion}</div>
          )}
          {expandedStderr && task.error.rawStderr && (
            <pre className="selectable-text mt-2 max-h-28 overflow-y-auto whitespace-pre-wrap break-all rounded-lg bg-black/15 p-2 font-mono text-[10px]">
              {task.error.rawStderr}
            </pre>
          )}
        </div>
      )}

      {task.status === 'completed' && (task.outputPath || task.needsLoginForHd) && (
        <div className="relative z-10 mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {task.outputPath && (
              <>
                <button
                  type="button"
                  onClick={() => onImportToAssets(task)}
                  className="pressable flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
                >
                  <FilePlus2 className="h-3 w-3" />
                  <span>导入素材库</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSendToBatchConvert(task)}
                  className="glass-chip pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface/90"
                >
                  <Layers className="h-3 w-3" />
                  <span>批量转换</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRevealInFinder(task.outputPath!)}
                  className="glass-chip pressable flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:text-ink"
                >
                  <FolderOpen className="h-3 w-3" />
                  <span>{revealLabel}</span>
                </button>
              </>
            )}
          </div>

          {task.needsLoginForHd && (
            <button
              type="button"
              onClick={() => onOpenLoginWindow(task.platform, task.id)}
              className="pressable flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/12 px-2.5 py-1 text-[10px] font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
            >
              <Sparkles className="h-3 w-3" />
              <span>登录 B 站重下 1080P+</span>
            </button>
          )}
        </div>
      )}
    </article>
  );
}
