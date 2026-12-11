import { useState, type DragEvent } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  XCircle
} from 'lucide-react';
import type { BatchTaskItem, JobStatus } from '@shared/types';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { PillSwitch, SegmentedTabs, StudioSlider } from '@renderer/components/common/StudioControls';
import {
  extractDroppedFilePaths,
  formatBytes,
  formatTimecode,
  getRevealInFolderLabel
} from '@renderer/utils/formatters';
import { FALLBACK_FORMAT_PRESETS, resolvePresetDimensions } from '@renderer/utils/jobSpecBuilder';

const BATCH_MODE_TABS = [
  { id: 'batch-convert' as const, label: '批量格式转换' },
  { id: 'batch-edit' as const, label: '批量视频编辑' }
];

const STATUS_BADGE_MAP: Record<JobStatus, { label: string; className: string }> = {
  pending: { label: '排队等待', className: 'bg-surface/65 border border-line/[0.08] text-ink-muted' },
  running: { label: '处理中', className: 'bg-primary text-on-primary' },
  completed: { label: '已完成', className: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
  failed: { label: '失败', className: 'bg-rose-50 text-rose-700 border border-rose-200' },
  cancelled: { label: '已取消', className: 'bg-surface/65 border border-line/[0.08] text-ink-muted' }
};

export function BatchWorkspaceView() {
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const platform = useWorkspaceStore((s) => s.platformInfo?.platform);
  const revealLabel = getRevealInFolderLabel(platform, 'show');
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);
  const assets = useWorkspaceStore((s) => s.assets);
  const presets = useWorkspaceStore((s) => s.presets);
  const batchConfig = useWorkspaceStore((s) => s.batchConfig);
  const updateBatchConfig = useWorkspaceStore((s) => s.updateBatchConfig);
  const batchQueueAssets = useWorkspaceStore((s) => s.batchQueueAssets);
  const batchState = useWorkspaceStore((s) => s.batchState);
  const isStartingBatch = useWorkspaceStore((s) => s.isStartingBatch);

  const openBatchImportDialog = useWorkspaceStore((s) => s.openBatchImportDialog);
  const addFilesToBatchQueue = useWorkspaceStore((s) => s.addFilesToBatchQueue);
  const importAssetsToBatchQueue = useWorkspaceStore((s) => s.importAssetsToBatchQueue);
  const removeBatchQueueAsset = useWorkspaceStore((s) => s.removeBatchQueueAsset);
  const clearBatchQueue = useWorkspaceStore((s) => s.clearBatchQueue);
  const applyPresetToBatchConvert = useWorkspaceStore((s) => s.applyPresetToBatchConvert);
  const saveCustomPreset = useWorkspaceStore((s) => s.saveCustomPreset);
  const deleteCustomPreset = useWorkspaceStore((s) => s.deleteCustomPreset);
  const startBatchQueue = useWorkspaceStore((s) => s.startBatchQueue);
  const cancelBatchQueue = useWorkspaceStore((s) => s.cancelBatchQueue);
  const cancelBatchItem = useWorkspaceStore((s) => s.cancelBatchItem);
  const retryBatchFailed = useWorkspaceStore((s) => s.retryBatchFailed);

  const [isDragOver, setIsDragOver] = useState(false);
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [customPresetName, setCustomPresetName] = useState('');

  const batchMode: 'batch-edit' | 'batch-convert' =
    activeModule === 'batch-edit' ? 'batch-edit' : 'batch-convert';

  const convertPresets =
    presets.filter((p) => p.module === 'format-convert').length > 0
      ? presets.filter((p) => p.module === 'format-convert')
      : FALLBACK_FORMAT_PRESETS;

  const isRunning = isStartingBatch || batchState?.status === 'running';
  const hasRetryable =
    Boolean(batchState && (batchState.failedCount > 0 || batchState.cancelledCount > 0)) &&
    !isRunning;

  const displayedQueueAssets = batchQueueAssets.length > 0 ? batchQueueAssets : assets;

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
    const paths = extractDroppedFilePaths(event.dataTransfer);
    if (paths.length > 0) {
      void addFilesToBatchQueue(paths);
    }
  };

  const browseBatchOutputDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择批量处理输出目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      updateBatchConfig({ outputDir: res.data.dirPath });
    }
  };

  const handleSavePreset = async () => {
    const tpl = batchConfig.convertTemplate;
    const saved = await saveCustomPreset({
      name: customPresetName,
      description: `批量 ${tpl.container.toUpperCase()} · ${tpl.videoCodec} · CRF ${tpl.crf}`,
      module: 'format-convert',
      jobTemplate: {
        kind: 'format-convert',
        container: tpl.container,
        videoCodec: tpl.videoCodec,
        audioCodec: tpl.audioCodec,
        qualityMode: 'crf',
        crf: tpl.crf,
        width: tpl.width,
        height: tpl.height,
        fps: tpl.fps,
        preferHardwareAccel: tpl.preferHardwareAccel
      }
    });
    if (saved) {
      setCustomPresetName('');
      setShowSavePreset(false);
    }
  };

  const renderLiveBatchItem = (item: BatchTaskItem, index: number) => {
    const badge = STATUS_BADGE_MAP[item.status];
    const canCancelItem = item.status === 'pending' || item.status === 'running';

    return (
      <div
        key={item.id}
        className="rounded-xl border border-line/[0.08] bg-surface/55 p-3 space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="glass-chip flex h-6 w-6 shrink-0 items-center justify-center text-[11px] font-semibold text-ink-3">
              {index + 1}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[12px] font-semibold text-ink">
                {item.fileName}
              </div>
              <div className="selectable-text truncate font-mono text-[10px] text-ink-muted">
                → {item.outputPath}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
              {badge.label}
              {item.status === 'running' ? ` ${Math.round(item.progress)}%` : ''}
            </span>

            {canCancelItem && (
              <button
                type="button"
                aria-label={`取消任务 ${item.fileName}`}
                onClick={() => void cancelBatchItem(item.id)}
                className="rounded-full border border-rose-200/80 bg-surface/75 px-2 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50"
              >
                取消
              </button>
            )}

            {item.status === 'completed' && (
              <button
                type="button"
                onClick={() => void window.ffpgx?.app.revealInFinder(item.outputPath)}
                className="flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-medium text-on-primary hover:bg-primary-hover"
              >
                <FolderOpen className="h-3 w-3" />
                <span>{revealLabel}</span>
              </button>
            )}
          </div>
        </div>

        {(item.status === 'running' || item.status === 'completed') && (
          <div className="space-y-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-fill-2">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  item.status === 'completed' ? 'bg-emerald-500' : 'bg-primary'
                }`}
                style={{ width: `${item.status === 'completed' ? 100 : Math.round(item.progress)}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] tabular-nums text-ink-muted">
              <span>{item.speed ? `速度 ${item.speed}` : item.notice ?? ''}</span>
              {item.elapsedMs !== undefined && (
                <span>耗时 {(item.elapsedMs / 1000).toFixed(1)}s</span>
              )}
            </div>
          </div>
        )}

        {item.status === 'failed' && item.error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-2 text-[11px] text-rose-900">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
              <span>{item.error.message}</span>
            </div>
            {item.error.suggestion && (
              <div className="mt-0.5 text-[10px] text-rose-800">建议：{item.error.suggestion}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  const selectedPreset = convertPresets.find((p) => p.id === batchConfig.selectedPresetId);

  return (
    <section
      aria-label="批量处理工作区"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5"
    >
      {/* Top Batch Header Card */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <div className="glass-chip flex h-9 w-9 items-center justify-center !rounded-xl text-ink">
            <Layers className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[15px] font-bold text-ink">
                {batchMode === 'batch-edit' ? '批量视频编辑队列' : '批量格式转换队列'}
              </h1>
              {batchState && (
                <span className="glass-chip px-2.5 py-0.5 text-[10px] font-semibold text-ink">
                  已完成 {batchState.completedCount}/{batchState.totalCount}
                  {batchState.failedCount > 0 ? ` · 失败 ${batchState.failedCount}` : ''}
                </span>
              )}
            </div>
            <p className="text-[11px] text-ink-muted">
              {batchMode === 'batch-edit'
                ? '将统一水印、调色、缩放或变速模板并发套用到多个视频，单点失败自动隔离不中断队列'
                : '一次拖入多个视频并套用场景预设并发转码，自动生成防覆盖后缀，支持取消与重试失败项'}
            </p>
          </div>
        </div>

        <div className="w-[260px]">
          <SegmentedTabs
            items={BATCH_MODE_TABS}
            value={batchMode}
            onChange={(mode) => setActiveModule(mode)}
          />
        </div>
      </div>

      {/* Main Split: Left Queue Table + Right Unified Template Card */}
      <div className="flex min-h-0 flex-1 gap-2.5">
        {/* Queue Card */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
          className={`glass-panel flex min-w-0 flex-1 flex-col overflow-hidden transition-colors ${
            isDragOver ? '!border-primary bg-surface/80' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/[0.07] px-4 py-3">
            <div className="text-[12px] font-semibold text-ink">
              {batchState
                ? `执行队列（共 ${batchState.totalCount} 项）`
                : `待处理队列（${displayedQueueAssets.length} 个文件）`}
            </div>
            <div className="flex items-center gap-1.5">
              {assets.length > 0 && !isRunning && (
                <button
                  type="button"
                  onClick={importAssetsToBatchQueue}
                  className="glass-chip pressable px-3 py-1 text-[11px] font-medium text-ink-2 hover:text-ink"
                >
                  同步左侧素材
                </button>
              )}
              <button
                type="button"
                disabled={isRunning}
                onClick={() => void openBatchImportDialog()}
                className="glass-chip pressable flex items-center gap-1 px-3 py-1 text-[11px] font-semibold text-ink disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>批量添加文件</span>
              </button>
              {!isRunning && (batchQueueAssets.length > 0 || batchState) && (
                <button
                  type="button"
                  onClick={clearBatchQueue}
                  className="glass-chip pressable px-2.5 py-1 text-[11px] text-ink-muted hover:text-rose-600"
                >
                  清空
                </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
            {batchState ? (
              batchState.items.map((item, idx) => renderLiveBatchItem(item, idx))
            ) : displayedQueueAssets.length === 0 ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-line/[0.15] bg-surface/40 p-6 text-center">
                <Layers className="mb-2 h-8 w-8 text-ink-subtle" />
                <div className="text-[13px] font-semibold text-ink">
                  拖拽多个视频到此区域，或点击「批量添加文件」
                </div>
                <div className="mt-1 text-[11px] text-ink-muted">
                  支持同时添加多个 MP4 / MOV / MKV / WebM 文件并发处理
                </div>
              </div>
            ) : (
              displayedQueueAssets.map((asset, index) => (
                <div
                  key={asset.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-line/[0.08] bg-surface/55 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="glass-chip flex h-6 w-6 shrink-0 items-center justify-center text-[11px] font-semibold text-ink-3">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-semibold text-ink">
                        {asset.fileName}
                      </div>
                      <div className="text-[11px] text-ink-muted">
                        {asset.id.startsWith('batch_placeholder_') ? (
                          <span>待队列执行校验 · 若文件异常将自动单条隔离</span>
                        ) : (
                          <>
                            {asset.summary.width > 0
                              ? `${asset.summary.width}×${asset.summary.height} · `
                              : ''}
                            {formatTimecode(asset.summary.durationSec)} ·{' '}
                            {formatBytes(asset.summary.sizeBytes)}
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="glass-chip px-2.5 py-0.5 text-[11px] font-medium text-ink-3">
                      {batchMode === 'batch-convert'
                        ? `→ .${batchConfig.convertTemplate.container}`
                        : `→ .${batchConfig.editTemplate.container}`}
                    </span>
                    {batchQueueAssets.length > 0 && (
                      <button
                        type="button"
                        aria-label={`移除 ${asset.fileName}`}
                        onClick={() => removeBatchQueueAsset(asset.id)}
                        className="rounded-md p-1 text-ink-muted hover:bg-surface/80 hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Queue Summary Footer */}
          {batchState && (
            <div className="flex items-center justify-between border-t border-line/[0.07] bg-surface/45 px-4 py-2.5 text-[11px]">
              <div className="flex items-center gap-3 text-ink-3">
                <span className="flex items-center gap-1">
                  {batchState.status === 'running' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-ink" />
                  ) : batchState.status === 'completed' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-amber-600" />
                  )}
                  <span>
                    状态：
                    {batchState.status === 'running'
                      ? '批量队列执行中'
                      : batchState.status === 'completed'
                        ? '全部已完成'
                        : batchState.status === 'partial_failed'
                          ? '部分失败（其余已完成）'
                          : '已取消'}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-2">
                {hasRetryable && (
                  <button
                    type="button"
                    onClick={() => void retryBatchFailed()}
                    className="glass-chip pressable flex items-center gap-1 px-3 py-1 text-[11px] font-semibold text-ink"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>重试失败项</span>
                  </button>
                )}
                {isRunning && (
                  <button
                    type="button"
                    onClick={() => void cancelBatchQueue()}
                    className="pressable rounded-full border border-rose-200/80 bg-surface/75 px-3 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50"
                  >
                    全部取消
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Batch Template Config Card */}
        <aside className="glass-panel flex w-[332px] shrink-0 flex-col overflow-hidden p-4">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
                <Sparkles className="h-4 w-4" />
                <span>
                  {batchMode === 'batch-convert' ? '批量转换参数模板' : '批量编辑参数模板'}
                </span>
              </div>

              {batchMode === 'batch-convert' && (
                <button
                  type="button"
                  onClick={() => setShowSavePreset((v) => !v)}
                  className="glass-chip pressable flex items-center gap-1 px-2.5 py-0.5 text-[10px] font-medium text-ink-2 hover:text-ink"
                >
                  <BookmarkPlus className="h-3 w-3" />
                  <span>存为预设</span>
                </button>
              )}
            </div>

            {showSavePreset && batchMode === 'batch-convert' && (
              <div className="flex items-center gap-1.5 rounded-xl border border-line/[0.08] bg-surface/55 p-2">
                <input
                  type="text"
                  aria-label="批量自定义预设名称"
                  value={customPresetName}
                  onChange={(e) => setCustomPresetName(e.target.value)}
                  placeholder="输入预设名称"
                  className="glass-input min-w-0 flex-1 !rounded-lg px-2.5 py-1 text-[11px] text-ink"
                />
                <button
                  type="button"
                  disabled={!customPresetName.trim()}
                  onClick={() => void handleSavePreset()}
                  className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-on-primary disabled:opacity-40"
                >
                  保存
                </button>
              </div>
            )}

            {batchMode === 'batch-convert' ? (
              <div className="space-y-3">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[12px] font-medium text-ink-3">
                    <span>套用场景预设</span>
                    {selectedPreset && !selectedPreset.isBuiltIn && (
                      <button
                        type="button"
                        onClick={() => void deleteCustomPreset(selectedPreset.id)}
                        className="flex items-center gap-0.5 text-[10px] text-rose-600 hover:underline"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>删除此预设</span>
                      </button>
                    )}
                  </div>
                  <select
                    aria-label="批量场景预设"
                    value={batchConfig.selectedPresetId}
                    onChange={(e) => {
                      const found = convertPresets.find((p) => p.id === e.target.value);
                      if (found) applyPresetToBatchConvert(found);
                    }}
                    className="glass-input w-full px-3 py-2 text-[12px] font-medium text-ink"
                  >
                    {convertPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.isBuiltIn ? p.name : `[自定义] ${p.name}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="mb-1.5 text-[12px] font-medium text-ink-3">目标封装</div>
                  <div className="grid grid-cols-5 gap-1">
                    {(['mp4', 'mov', 'mkv', 'webm', 'gif'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() =>
                          updateBatchConfig({
                            convertTemplate: { ...batchConfig.convertTemplate, container: fmt }
                          })
                        }
                        className={`rounded-lg border py-1 text-[11px] font-semibold uppercase transition-colors ${
                          batchConfig.convertTemplate.container === fmt
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>

                <StudioSlider
                  label="画质 CRF (越小越清晰)"
                  value={batchConfig.convertTemplate.crf}
                  min={14}
                  max={34}
                  step={1}
                  displayValue={`CRF ${batchConfig.convertTemplate.crf}`}
                  onChange={(val) =>
                    updateBatchConfig({
                      convertTemplate: { ...batchConfig.convertTemplate, crf: val }
                    })
                  }
                />

                <div>
                  <div className="mb-1 text-[11px] font-medium text-ink-3">目标分辨率</div>
                  <select
                    aria-label="批量输出分辨率"
                    value={
                      batchConfig.convertTemplate.width === 1080 &&
                      batchConfig.convertTemplate.height === 1920
                        ? '1080x1920'
                        : batchConfig.convertTemplate.width === 1920
                          ? '1080p'
                          : batchConfig.convertTemplate.width === 1280
                            ? '720p'
                            : 'source'
                    }
                    onChange={(e) => {
                      const dims = resolvePresetDimensions(
                        e.target.value as 'source' | '1080p' | '720p' | '1080x1920'
                      );
                      updateBatchConfig({
                        convertTemplate: {
                          ...batchConfig.convertTemplate,
                          width: dims.width,
                          height: dims.height
                        }
                      });
                    }}
                    className="glass-input w-full px-2.5 py-1.5 text-[11px] text-ink"
                  >
                    <option value="source">保持原分辨率</option>
                    <option value="1080p">1080p 全高清</option>
                    <option value="720p">720p 轻量</option>
                    <option value="1080x1920">1080×1920 竖屏</option>
                  </select>
                </div>

                <PillSwitch
                  label="优先硬件加速编码"
                  checked={batchConfig.convertTemplate.preferHardwareAccel}
                  onChange={(checked) =>
                    updateBatchConfig({
                      convertTemplate: {
                        ...batchConfig.convertTemplate,
                        preferHardwareAccel: checked
                      }
                    })
                  }
                />
              </div>
            ) : (
              <div className="space-y-3">
                <StudioSlider
                  label="统一画面缩放"
                  value={Math.round(batchConfig.editTemplate.scale * 100)}
                  min={50}
                  max={150}
                  step={5}
                  displayValue={`${Math.round(batchConfig.editTemplate.scale * 100)}%`}
                  onChange={(pct) =>
                    updateBatchConfig({
                      editTemplate: { ...batchConfig.editTemplate, scale: pct / 100 }
                    })
                  }
                />

                <div>
                  <div className="mb-1.5 text-[12px] font-medium text-ink-3">统一旋转</div>
                  <div className="grid grid-cols-4 gap-1">
                    {([0, 90, 180, 270] as const).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() =>
                          updateBatchConfig({
                            editTemplate: { ...batchConfig.editTemplate, rotationDeg: deg }
                          })
                        }
                        className={`rounded-lg border py-1 text-[11px] font-medium transition-colors ${
                          batchConfig.editTemplate.rotationDeg === deg
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                  </div>
                </div>

                <StudioSlider
                  label="统一倍速"
                  value={batchConfig.editTemplate.speed}
                  min={0.5}
                  max={2}
                  step={0.1}
                  displayValue={`${batchConfig.editTemplate.speed.toFixed(1)}x`}
                  onChange={(val) =>
                    updateBatchConfig({
                      editTemplate: { ...batchConfig.editTemplate, speed: val }
                    })
                  }
                />

                <StudioSlider
                  label="统一亮度调节"
                  value={Math.round(batchConfig.editTemplate.brightness * 100)}
                  min={-40}
                  max={40}
                  step={2}
                  displayValue={`${batchConfig.editTemplate.brightness >= 0 ? '+' : ''}${Math.round(
                    batchConfig.editTemplate.brightness * 100
                  )}%`}
                  onChange={(val) =>
                    updateBatchConfig({
                      editTemplate: { ...batchConfig.editTemplate, brightness: val / 100 }
                    })
                  }
                />

                <PillSwitch
                  label="统一静音原声"
                  checked={batchConfig.editTemplate.muteAudio}
                  onChange={(checked) =>
                    updateBatchConfig({
                      editTemplate: { ...batchConfig.editTemplate, muteAudio: checked }
                    })
                  }
                />

                <PillSwitch
                  label="批量添加文字水印"
                  checked={batchConfig.editTemplate.watermarkEnabled}
                  onChange={(checked) =>
                    updateBatchConfig({
                      editTemplate: { ...batchConfig.editTemplate, watermarkEnabled: checked }
                    })
                  }
                />

                {batchConfig.editTemplate.watermarkEnabled && (
                  <input
                    type="text"
                    aria-label="批量水印文字"
                    value={batchConfig.editTemplate.watermarkText}
                    onChange={(e) =>
                      updateBatchConfig({
                        editTemplate: {
                          ...batchConfig.editTemplate,
                          watermarkText: e.target.value
                        }
                      })
                    }
                    placeholder="输入统一水印文字"
                    className="glass-input w-full px-3 py-1.5 text-[12px] text-ink"
                  />
                )}
              </div>
            )}

            <div className="space-y-3 border-t border-line/[0.07] pt-3">
              <StudioSlider
                label="最大并发任务数"
                value={batchConfig.concurrency}
                min={1}
                max={4}
                step={1}
                displayValue={`${batchConfig.concurrency} 路并发`}
                onChange={(val) => updateBatchConfig({ concurrency: val })}
              />

              <div className="space-y-1.5 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-ink-3">批量输出目录</span>
                  <button
                    type="button"
                    onClick={() => void browseBatchOutputDir()}
                    className="glass-chip pressable flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-ink"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>选择目录</span>
                  </button>
                </div>
                <div className="selectable-text truncate rounded-lg border border-line/[0.07] bg-surface/75 px-2 py-1 font-mono text-[10px] text-ink-2">
                  {batchConfig.outputDir ?? '默认保存到各源文件所在目录'}
                </div>
              </div>
            </div>
          </div>

          {/* Pinned Bottom Batch Action */}
          <div className="mt-3 shrink-0 border-t border-line/[0.07] pt-2">
            {isRunning ? (
              <button
                type="button"
                onClick={() => void cancelBatchQueue()}
                className="pressable w-full rounded-full bg-rose-600 py-2 text-[12px] font-semibold text-white hover:bg-rose-700"
              >
                全部取消 ({batchState?.runningCount ?? 0} 路运行中)
              </button>
            ) : (
              <button
                type="button"
                disabled={displayedQueueAssets.length === 0}
                onClick={() => void startBatchQueue()}
                className="pressable flex w-full items-center justify-center gap-1.5 rounded-full bg-primary py-2 text-[12px] font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>启动批量队列 ({displayedQueueAssets.length} 项)</span>
              </button>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
