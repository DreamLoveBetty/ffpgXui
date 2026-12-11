import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileJson,
  FolderOpen,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Upload,
  X
} from 'lucide-react';
import type { JobPreviewResponse } from '@shared/ipc';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { PillSwitch, StudioSlider } from '@renderer/components/common/StudioControls';
import { JobProgressCard } from '@renderer/components/common/JobProgressCard';
import {
  buildVideoEditJobSpec,
  collectProtectedSources,
  resolvePresetDimensions,
  suggestOutputFileName,
  suggestOutputPath
} from '@renderer/utils/jobSpecBuilder';
import { formatTimecode } from '@renderer/utils/formatters';

const MODULE_TITLE_MAP: Record<string, string> = {
  'video-edit': '导出视频编辑作品',
  'format-convert': '格式转换导出',
  'audio-process': '音频处理导出',
  advanced: '高级功能处理导出',
  'video-info': '视频信息导出',
  'batch-edit': '批量视频编辑导出',
  'batch-convert': '批量格式转换导出'
};

export function ExportModal() {
  const isOpen = useWorkspaceStore((s) => s.isExportOpen);
  const setExportOpen = useWorkspaceStore((s) => s.setExportOpen);
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const assets = useWorkspaceStore((s) => s.assets);
  const selectedAssetId = useWorkspaceStore((s) => s.selectedAssetId);
  const timeline = useWorkspaceStore((s) => s.timeline);
  const hwAccel = useWorkspaceStore((s) => s.hwAccel);
  const settings = useWorkspaceStore((s) => s.settings);
  const presets = useWorkspaceStore((s) => s.presets);
  const activeJob = useWorkspaceStore((s) => s.activeJob);
  const isSubmittingJob = useWorkspaceStore((s) => s.isSubmittingJob);

  const startJobExecution = useWorkspaceStore((s) => s.startJobExecution);
  const cancelActiveJob = useWorkspaceStore((s) => s.cancelActiveJob);
  const clearActiveJob = useWorkspaceStore((s) => s.clearActiveJob);
  const exportMediaInfoJson = useWorkspaceStore((s) => s.exportMediaInfoJson);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);

  const [selectedPresetId, setSelectedPresetId] = useState<string>('timeline-native');
  const [container, setContainer] = useState<'mp4' | 'mov' | 'mkv' | 'webm'>('mp4');
  const [videoCodec, setVideoCodec] = useState<'auto' | 'h264' | 'h265' | 'vp9' | 'av1'>('auto');
  const [audioCodec, setAudioCodec] = useState<'aac' | 'mp3' | 'opus'>('aac');
  const [resolutionPreset, setResolutionPreset] = useState<
    'source' | '2160p' | '1080p' | '720p' | '1080x1920'
  >('source');
  const [crf, setCrf] = useState<number>(20);
  const [preferHwAccel, setPreferHwAccel] = useState<boolean>(settings.enableHwAccel);
  const [customOutputDir, setCustomOutputDir] = useState<string | null>(null);
  const [fileNameDraft, setFileNameDraft] = useState<string>('');
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [previewInfo, setPreviewInfo] = useState<JobPreviewResponse | null>(null);
  const [safePathState, setSafePathState] = useState<{
    safeOutputPath: string;
    renamedFromCollision: boolean;
  } | null>(null);

  const activeAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null,
    [assets, selectedAssetId]
  );

  // Sync suggested filename and clear finished stale job banner when modal opens
  useEffect(() => {
    if (!isOpen) return;
    const baseName = activeAsset?.fileName ?? timeline.projectName;
    setFileNameDraft(suggestOutputFileName(baseName, container, '已处理'));
    setPreferHwAccel(settings.enableHwAccel);
    const currentJob = useWorkspaceStore.getState().activeJob;
    if (currentJob && currentJob.status !== 'running' && currentJob.status !== 'pending') {
      clearActiveJob();
    }
  }, [isOpen, activeAsset?.fileName, timeline.projectName, container, settings.enableHwAccel, clearActiveJob]);

  const v1Count = useMemo(
    () => timeline.tracks.find((t) => t.id === 'v1')?.clips.length ?? 0,
    [timeline.tracks]
  );
  const audioCount = useMemo(
    () =>
      timeline.tracks
        .filter((t) => t.type === 'audio')
        .reduce((sum, t) => sum + t.clips.length, 0),
    [timeline.tracks]
  );

  const hasRenderableSource = v1Count > 0 || Boolean(activeAsset);
  const isM3PendingModule =
    activeModule === 'audio-process' ||
    activeModule === 'advanced' ||
    activeModule === 'batch-edit' ||
    activeModule === 'batch-convert';

  const desiredOutputPath = useMemo(
    () =>
      suggestOutputPath({
        primaryFilePath: activeAsset?.filePath,
        projectName: timeline.projectName,
        defaultOutputDir: customOutputDir ?? settings.defaultOutputDir,
        container,
        suffix: '已处理',
        fileNameOverride: fileNameDraft
      }),
    [
      activeAsset?.filePath,
      timeline.projectName,
      customOutputDir,
      settings.defaultOutputDir,
      container,
      fileNameDraft
    ]
  );

  const protectedSources = useMemo(
    () => collectProtectedSources(timeline, assets, activeAsset),
    [timeline, assets, activeAsset]
  );

  const builtVideoEditSpec = useMemo(() => {
    if (!hasRenderableSource) return null;
    const dims = resolvePresetDimensions(resolutionPreset);
    return buildVideoEditJobSpec({
      timeline,
      assets,
      outputPath: safePathState?.safeOutputPath ?? desiredOutputPath,
      container,
      videoCodec,
      audioCodec,
      qualityMode: 'crf',
      crf,
      width: dims.width,
      height: dims.height,
      preferHardwareAccel: preferHwAccel,
      presetId: selectedPresetId === 'timeline-native' ? undefined : selectedPresetId
    });
  }, [
    hasRenderableSource,
    timeline,
    assets,
    safePathState?.safeOutputPath,
    desiredOutputPath,
    container,
    videoCodec,
    audioCodec,
    crf,
    resolutionPreset,
    preferHwAccel,
    selectedPresetId
  ]);

  // Live resolveSafeOutputPath check
  useEffect(() => {
    let cancelled = false;
    if (!isOpen || !hasRenderableSource || !window.ffpgx?.job?.resolveSafeOutputPath) {
      setSafePathState(null);
      return;
    }

    void window.ffpgx.job
      .resolveSafeOutputPath({
        inputPaths: protectedSources.inputPaths,
        extraSourcePaths: protectedSources.extraSourcePaths,
        desiredOutputPath
      })
      .then((res) => {
        if (!cancelled && res.ok) {
          setSafePathState(res.data);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isOpen, hasRenderableSource, protectedSources, desiredOutputPath]);

  // Refresh command preview when expanded
  useEffect(() => {
    let cancelled = false;
    if (!isOpen || !cmdOpen || !builtVideoEditSpec || !window.ffpgx?.job?.previewCommand) {
      return;
    }

    void window.ffpgx.job
      .previewCommand(builtVideoEditSpec)
      .then((res) => {
        if (!cancelled && res.ok) {
          setPreviewInfo(res.data);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isOpen, cmdOpen, builtVideoEditSpec]);

  if (!isOpen) return null;

  const applyExportPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    if (presetId === 'timeline-native') {
      setResolutionPreset('source');
      setContainer('mp4');
      setVideoCodec('auto');
      setAudioCodec('aac');
      setCrf(20);
      return;
    }

    const found = presets.find((p) => p.id === presetId);
    if (!found) return;
    const tpl = found.jobTemplate;
    if (tpl.container === 'mp4' || tpl.container === 'mov' || tpl.container === 'mkv' || tpl.container === 'webm') {
      setContainer(tpl.container);
    }
    if (
      tpl.videoCodec === 'auto' ||
      tpl.videoCodec === 'h264' ||
      tpl.videoCodec === 'h265' ||
      tpl.videoCodec === 'vp9' ||
      tpl.videoCodec === 'av1'
    ) {
      setVideoCodec(tpl.videoCodec);
    }
    if (tpl.audioCodec === 'aac' || tpl.audioCodec === 'mp3' || tpl.audioCodec === 'opus') {
      setAudioCodec(tpl.audioCodec);
    }
    if (tpl.crf !== undefined) {
      setCrf(tpl.crf);
    }
    if (tpl.width === 1080 && tpl.height === 1920) setResolutionPreset('1080x1920');
    else if (tpl.width === 1920 && tpl.height === 1080) setResolutionPreset('1080p');
    else if (tpl.width === 1280 && tpl.height === 720) setResolutionPreset('720p');
    else if (tpl.width === 3840 && tpl.height === 2160) setResolutionPreset('2160p');
    else setResolutionPreset('source');
  };

  const browseOutputDirectory = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择导出保存目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      setCustomOutputDir(res.data.dirPath);
    }
  };

  const handleStartExport = async () => {
    if (!builtVideoEditSpec) return;
    await startJobExecution(builtVideoEditSpec);
  };

  const isRunning =
    isSubmittingJob || activeJob?.status === 'pending' || activeJob?.status === 'running';

  const displaySafePath = safePathState?.safeOutputPath ?? desiredOutputPath;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="导出视频"
      className="glass-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={() => !isRunning && setExportOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-panel-strong flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-[24px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line/[0.07] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-on-primary">
              <Upload className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-[15px] font-bold text-ink">
                {MODULE_TITLE_MAP[activeModule] ?? '导出项目'}
              </h2>
              <p className="text-[11px] text-ink-muted">
                {v1Count > 0
                  ? `时间轴：${v1Count} 段视频 · ${audioCount} 段音轨 · 总时长 ${formatTimecode(
                      timeline.durationSec
                    )}`
                  : activeAsset
                    ? `当前素材：${activeAsset.fileName}`
                    : '请先导入素材'}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="关闭导出弹窗"
            disabled={isRunning}
            onClick={() => setExportOpen(false)}
            className="glass-chip pressable flex h-8 w-8 items-center justify-center rounded-full text-ink-3 hover:bg-surface/90 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {isM3PendingModule && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-900">
              提示：当前将导出时间轴剪辑作品；如需执行音频处理、高级功能或批量队列，请使用对应功能面板下方的开始按钮。
            </div>
          )}

          {!hasRenderableSource ? (
            <div className="flex items-center gap-2 rounded-xl border border-line/[0.07] bg-surface/55 px-3.5 py-3 text-[12px] text-ink-muted">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>当前暂未导入视频素材，请先从左侧导入文件后再导出。</span>
            </div>
          ) : (
            <>
              {/* Scene Preset Selector */}
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink">
                  导出场景预设
                </label>
                <select
                  aria-label="选择导出预设"
                  value={selectedPresetId}
                  onChange={(e) => applyExportPreset(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-[12px] font-medium text-ink"
                >
                  <option value="timeline-native">保持时间轴与源画幅（默认推荐）</option>
                  {presets
                    .filter((p) => p.jobTemplate.container !== 'gif')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>

              {/* Format & Codec Row */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-3">容器格式</label>
                  <select
                    aria-label="导出容器格式"
                    value={container}
                    onChange={(e) => setContainer(e.target.value as typeof container)}
                    className="glass-input w-full rounded-xl px-2.5 py-1.5 text-[12px] font-semibold uppercase text-ink"
                  >
                    <option value="mp4">MP4</option>
                    <option value="mov">MOV</option>
                    <option value="mkv">MKV</option>
                    <option value="webm">WebM</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-3">视频编码</label>
                  <select
                    aria-label="导出视频编码"
                    value={videoCodec}
                    onChange={(e) => setVideoCodec(e.target.value as typeof videoCodec)}
                    className="glass-input w-full rounded-xl px-2.5 py-1.5 text-[12px] font-medium text-ink"
                  >
                    <option value="auto">智能匹配</option>
                    <option value="h264">H.264 通用</option>
                    <option value="h265">H.265 省空间</option>
                    <option value="vp9">VP9</option>
                    <option value="av1">AV1</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-3">目标画幅</label>
                  <select
                    aria-label="导出画幅"
                    value={resolutionPreset}
                    onChange={(e) => setResolutionPreset(e.target.value as typeof resolutionPreset)}
                    className="glass-input w-full rounded-xl px-2.5 py-1.5 text-[12px] font-medium text-ink"
                  >
                    <option value="source">保持原比例</option>
                    <option value="2160p">4K (2160p)</option>
                    <option value="1080p">1080p</option>
                    <option value="720p">720p</option>
                    <option value="1080x1920">竖屏 1080×1920</option>
                  </select>
                </div>
              </div>

              <StudioSlider
                label="导出画质 (CRF 越小画质越高)"
                value={crf}
                min={14}
                max={32}
                step={1}
                displayValue={`CRF ${crf}`}
                onChange={setCrf}
              />

              <PillSwitch
                label="优先使用硬件加速编码"
                description={
                  hwAccel?.hardwareAvailable
                    ? `当前可用：${hwAccel.preferredH264Encoder}（失败将自动回落软件编码）`
                    : '将使用兼容 libx264 软编保证稳定输出'
                }
                checked={preferHwAccel}
                onChange={setPreferHwAccel}
              />

              {/* Output File & Anti-Overwrite Guard */}
              <div className="rounded-2xl border border-line/[0.07] bg-surface/55 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1 font-semibold text-ink">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                    <span>输出路径（强制防覆盖保护）</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void browseOutputDirectory()}
                    className="glass-chip flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface/90"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>更换目录</span>
                  </button>
                </div>

                <input
                  type="text"
                  aria-label="导出文件名"
                  value={fileNameDraft}
                  onChange={(e) => setFileNameDraft(e.target.value)}
                  placeholder="输入导出文件名"
                  className="glass-input w-full rounded-xl px-3 py-1.5 text-[12px] font-semibold text-ink"
                />

                <div className="selectable-text truncate rounded-lg border border-line/[0.07] bg-surface/75 px-2.5 py-1.5 font-mono text-[10px] text-ink-3">
                  {displaySafePath}
                </div>

                {safePathState?.renamedFromCollision && (
                  <div className="text-[11px] font-medium text-emerald-700">
                    检测到同名或源文件路径冲突，已自动追加安全后缀避免覆盖原文件
                  </div>
                )}
              </div>

              {/* Default-Collapsed FFmpeg Command Preview */}
              <div className="rounded-xl border border-line/[0.07] bg-surface/55">
                <button
                  type="button"
                  onClick={() => setCmdOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium text-ink-3"
                >
                  <span className="flex items-center gap-1.5">
                    <Terminal className="h-3.5 w-3.5" />
                    <span>专业模式：查看 FFmpeg 命令</span>
                  </span>
                  {cmdOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
                {cmdOpen && (
                  <div className="space-y-1.5 border-t border-line/[0.07] px-3 py-2">
                    {previewInfo ? (
                      <>
                        <div className="text-[10px] text-ink-muted">
                          选定编码器：{previewInfo.selectedVideoEncoder}（
                          {previewInfo.isHardwareEncoder ? '硬件加速' : '软件编码'}）
                        </div>
                        <code className="selectable-text block break-all rounded-lg border border-line/[0.07] bg-surface/85 p-2 font-mono text-[10px] text-ink-2">
                          {previewInfo.commandLine}
                        </code>
                      </>
                    ) : (
                      <div className="text-[10px] text-ink-muted">正在生成 FFmpeg 命令预览...</div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Pinned Live Job Execution Status Dock (always visible without scrolling) */}
        {(activeJob || isSubmittingJob) && (
          <div className="shrink-0 border-t border-line/[0.07] bg-surface/45 px-5 py-3">
            <JobProgressCard
              event={activeJob}
              isSubmitting={isSubmittingJob}
              onCancel={() => void cancelActiveJob()}
              onDismiss={clearActiveJob}
            />
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-line/[0.07] bg-surface/50 px-5 py-3.5">
          <div>
            {activeAsset && (
              <button
                type="button"
                disabled={isRunning}
                onClick={() => {
                  setActiveModule('video-info');
                  setExportOpen(false);
                  void exportMediaInfoJson(activeAsset);
                }}
                className="glass-chip pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-ink-2 hover:bg-surface/90 disabled:opacity-40"
              >
                <FileJson className="h-3.5 w-3.5" />
                <span>导出信息 JSON</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setExportOpen(false)}
              className="glass-chip pressable rounded-full px-4 py-1.5 text-[12px] font-medium text-ink-3 hover:bg-surface/90 disabled:opacity-40"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={!builtVideoEditSpec || isRunning}
              onClick={() => void handleStartExport()}
              className="pressable rounded-full bg-primary px-5 py-1.5 text-[12px] font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isRunning
                ? '正在导出...'
                : activeJob?.status === 'completed'
                  ? '重新导出'
                  : '开始导出'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
