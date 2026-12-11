import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Loader2,
  Sparkles,
  XCircle
} from 'lucide-react';
import type { JobProgressEvent } from '@shared/types';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { formatDurationChinese, getRevealInFolderLabel } from '@renderer/utils/formatters';

interface JobProgressCardProps {
  event: JobProgressEvent | null;
  isSubmitting?: boolean;
  onCancel: () => void;
  onRevealOutput?: (outputPath: string) => void;
  onDismiss?: () => void;
}

export function JobProgressCard({
  event,
  isSubmitting = false,
  onCancel,
  onRevealOutput,
  onDismiss
}: JobProgressCardProps) {
  const [showRawStderr, setShowRawStderr] = useState(false);
  const platform = useWorkspaceStore((s) => s.platformInfo?.platform);
  const revealLabel = getRevealInFolderLabel(platform, 'show');

  if (!event && !isSubmitting) {
    return null;
  }

  const status = event?.status ?? 'pending';
  const progress = Math.max(0, Math.min(100, Math.round(event?.progress ?? 0)));
  const isRunning = isSubmitting || status === 'pending' || status === 'running';
  const isCompleted = status === 'completed';
  const isFailed = status === 'failed';
  const isCancelled = status === 'cancelled';

  return (
    <div
      role="region"
      aria-label="导出任务状态"
      className="rounded-2xl border border-line/[0.08] bg-surface/60 p-3.5 space-y-2.5 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isRunning && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink" />}
          {isCompleted && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
          {isFailed && <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />}
          {isCancelled && <XCircle className="h-4 w-4 shrink-0 text-ink-muted" />}
          <span className="truncate text-[12px] font-bold text-ink">
            {isRunning
              ? `正在处理导出 (${progress}%)`
              : isCompleted
                ? '导出已完成'
                : isCancelled
                  ? '已取消导出任务'
                  : '导出任务未能完成'}
          </span>
        </div>

        {isRunning ? (
          <button
            type="button"
            onClick={onCancel}
            className="pressable shrink-0 rounded-full border border-rose-200 bg-surface px-3 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
          >
            取消任务
          </button>
        ) : (
          onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-[11px] font-medium text-ink-muted hover:text-ink"
            >
              收起
            </button>
          )
        )}
      </div>

      {/* Progress Bar & Metrics */}
      {(isRunning || isCompleted) && (
        <div className="space-y-1.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-fill-2">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                isCompleted ? 'bg-emerald-500' : 'bg-primary'
              }`}
              style={{ width: `${isCompleted ? 100 : progress}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-ink-muted">
            <span>
              {event?.speed ? `速度 ${event.speed}` : isRunning ? '准备编码管线...' : '处理完成'}
              {event?.fps ? ` · ${Math.round(event.fps)} fps` : ''}
            </span>
            {isRunning && event?.etaSec !== undefined && event.etaSec > 0 && (
              <span>预计剩余 {formatDurationChinese(event.etaSec)}</span>
            )}
          </div>
        </div>
      )}

      {/* Friendly Software Fallback Notice (E-002) */}
      {(event?.usedFallbackSoftware || event?.notice) && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11px] text-amber-900">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span>{event.notice ?? '已自动切换兼容模式完成导出'}</span>
        </div>
      )}

      {/* Success Output Path & Reveal in Finder */}
      {isCompleted && (event?.outputPath || (event?.outputPaths && event.outputPaths.length > 0)) && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-surface/85 px-3 py-2">
          <div className="selectable-text min-w-0 flex-1 truncate font-mono text-[11px] text-ink-2">
            {event.outputPaths && event.outputPaths.length > 1
              ? `已输出 ${event.outputPaths.length} 个文件 · ${event.outputPath ?? event.outputPaths[0]}`
              : event.outputPath ?? event.outputPaths?.[0]}
          </div>
          <button
            type="button"
            onClick={() => {
              const target = event.outputPaths?.[0] ?? event.outputPath!;
              if (onRevealOutput) {
                onRevealOutput(target);
              } else {
                void window.ffpgx?.app.revealInFinder(target);
              }
            }}
            className="pressable flex shrink-0 items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-on-primary hover:bg-primary-hover"
          >
            <FolderOpen className="h-3 w-3" />
            <span>{revealLabel}</span>
          </button>
        </div>
      )}

      {/* Consumer-Friendly Chinese Error + Collapsible Technical Details */}
      {isFailed && event?.error && (
        <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-[11px] text-rose-900">
          <div className="font-semibold">{event.error.message}</div>
          {event.error.suggestion && (
            <div className="text-rose-800">建议：{event.error.suggestion}</div>
          )}
          {event.error.rawStderr && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowRawStderr((v) => !v)}
                className="flex items-center gap-1 font-medium text-rose-700 hover:underline"
              >
                {showRawStderr ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <span>查看技术详情</span>
              </button>
              {showRawStderr && (
                <pre className="selectable-text mt-1.5 max-h-28 overflow-auto rounded-lg border border-rose-200 bg-surface p-2 font-mono text-[10px] text-ink-2 whitespace-pre-wrap">
                  {event.error.rawStderr}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
