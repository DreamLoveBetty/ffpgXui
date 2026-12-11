import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Terminal } from 'lucide-react';
import type { JobSpec } from '@shared/types';
import type { JobPreviewResponse } from '@shared/ipc';

interface ProfessionalCommandDrawerProps {
  spec: JobSpec | null;
  title?: string;
  emptyPlaceholder?: string;
  allowExtraArgs?: boolean;
  extraArgsText?: string;
  onExtraArgsChange?: (value: string) => void;
}

export function ProfessionalCommandDrawer({
  spec,
  title = '专业模式：查看 FFmpeg 命令',
  emptyPlaceholder = '请先导入并选择一个视频文件以生成预览命令',
  allowExtraArgs = false,
  extraArgsText = '',
  onExtraArgsChange
}: ProfessionalCommandDrawerProps) {
  const [open, setOpen] = useState(false);
  const [previewInfo, setPreviewInfo] = useState<JobPreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const specKey = spec ? JSON.stringify(spec) : '';

  useEffect(() => {
    let cancelled = false;
    if (!open || !spec || !window.ffpgx?.job?.previewCommand) {
      return;
    }

    setIsLoading(true);
    setPreviewError(null);
    void window.ffpgx.job
      .previewCommand(spec)
      .then((res) => {
        if (cancelled) return;
        setIsLoading(false);
        if (res.ok) {
          setPreviewInfo(res.data);
        } else {
          setPreviewError(res.error.message);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, specKey]);

  return (
    <div className="rounded-xl border border-line/[0.08] bg-surface/55">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium text-ink-3 hover:text-ink"
      >
        <span className="flex items-center gap-1.5">
          <Terminal className="h-3.5 w-3.5" />
          <span>{title}</span>
        </span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>

      {open && (
        <div className="space-y-2 border-t border-line/[0.07] px-3 py-2.5">
          {allowExtraArgs && onExtraArgsChange && (
            <div className="space-y-1">
              <div className="text-[10px] text-ink-muted">
                自定义附加参数（安全校验自动拦截覆盖原文件参数）：
              </div>
              <input
                type="text"
                aria-label="自定义 FFmpeg 附加参数"
                value={extraArgsText}
                onChange={(e) => onExtraArgsChange(e.target.value)}
                placeholder="例如: -tune film -profile:v high"
                className="glass-input w-full rounded-lg px-2.5 py-1.5 font-mono text-[11px] text-ink"
              />
            </div>
          )}

          {previewInfo && (
            <div className="flex items-center justify-between text-[10px] text-ink-muted">
              <span>编码器：{previewInfo.selectedVideoEncoder}</span>
              <span>{previewInfo.isHardwareEncoder ? '硬件加速' : '软件编码'}</span>
            </div>
          )}

          <code className="selectable-text block break-all rounded-lg border border-line/[0.08] bg-surface/80 p-2 font-mono text-[10px] text-ink-2">
            {previewError
              ? previewError
              : previewInfo?.commandLine ??
                (spec && isLoading ? '正在生成 FFmpeg 命令预览...' : emptyPlaceholder)}
          </code>

          {previewInfo?.warnings.map((w, idx) => (
            <div key={idx} className="text-[10px] text-amber-700">
              提示：{w}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
