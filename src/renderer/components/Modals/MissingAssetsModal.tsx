import { AlertTriangle, CheckCircle2, FolderSearch, X } from 'lucide-react';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';

export function MissingAssetsModal() {
  const pending = useWorkspaceStore((s) => s.pendingProjectLoad);
  const relinkMissingAsset = useWorkspaceStore((s) => s.relinkMissingAsset);
  const confirmRestorePendingProject = useWorkspaceStore((s) => s.confirmRestorePendingProject);
  const cancelPendingProjectLoad = useWorkspaceStore((s) => s.cancelPendingProjectLoad);

  if (!pending) return null;

  const missingCount = pending.missingAssets.length;
  const missingMap = new Map(pending.missingAssets.map((m) => [m.assetId, m]));

  const handleBrowseRelink = async (assetId: string, fileName: string) => {
    const res = await window.ffpgx?.dialog.openFiles({
      title: `重新定位素材：${fileName}`,
      multiple: false
    });
    if (res?.ok && !res.data.canceled && res.data.filePaths[0]) {
      relinkMissingAsset(assetId, res.data.filePaths[0]);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="定位缺失素材"
      className="glass-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={cancelPendingProjectLoad}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-panel-strong flex max-h-[84vh] w-full max-w-lg flex-col overflow-hidden rounded-[24px]"
      >
        <div className="flex items-center justify-between border-b border-line/[0.07] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 text-amber-700">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-[15px] font-bold text-ink">
                工程中有 {missingCount} 个素材路径已移动或缺失
              </h2>
              <p className="text-[11px] text-ink-muted">
                工程：{pending.project.name} · 请重新定位以下文件以恢复完整时间轴
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="取消打开工程"
            onClick={cancelPendingProjectLoad}
            className="glass-chip pressable flex h-8 w-8 items-center justify-center rounded-full text-ink-3 hover:bg-surface/90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-5">
          {pending.project.assets.map((asset) => {
            const isMissing = missingMap.has(asset.id);
            return (
              <div
                key={asset.id}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
                  isMissing
                    ? 'border-amber-200 bg-amber-50/70'
                    : 'border-emerald-200 bg-emerald-50/50'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {!isMissing && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                    <span className="truncate text-[12px] font-semibold text-ink">
                      {asset.fileName}
                    </span>
                    <span className="glass-chip rounded-full px-2 py-0.5 text-[10px] font-medium text-ink-3">
                      {isMissing ? '缺失' : '已就绪'}
                    </span>
                  </div>
                  <div className="selectable-text mt-0.5 truncate font-mono text-[10px] text-ink-muted">
                    {asset.filePath}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleBrowseRelink(asset.id, asset.fileName)}
                  className="glass-chip pressable flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-surface/90"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  <span>{isMissing ? '重新定位' : '更改路径'}</span>
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line/[0.07] bg-surface/50 px-5 py-3.5">
          <button
            type="button"
            onClick={cancelPendingProjectLoad}
            className="glass-chip pressable rounded-full px-4 py-1.5 text-[12px] font-medium text-ink-3 hover:bg-surface/90"
          >
            取消
          </button>
          {missingCount > 0 ? (
            <button
              type="button"
              onClick={() => void confirmRestorePendingProject(true)}
              className="pressable rounded-full bg-primary px-4 py-1.5 text-[12px] font-semibold text-on-primary hover:bg-primary-hover"
            >
              跳过缺失项并打开
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void confirmRestorePendingProject(false)}
              className="pressable rounded-full bg-primary px-5 py-1.5 text-[12px] font-semibold text-on-primary hover:bg-primary-hover"
            >
              确认恢复工程
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
