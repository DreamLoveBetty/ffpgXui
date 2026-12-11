import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Eye,
  EyeOff,
  FolderOpen,
  Loader2,
  SkipForward
} from 'lucide-react';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { PillSwitch, SegmentedTabs, StudioSlider } from '@renderer/components/common/StudioControls';
import { JobProgressCard } from '@renderer/components/common/JobProgressCard';
import { ProfessionalCommandDrawer } from '@renderer/components/common/ProfessionalCommandDrawer';
import { EmptyAssetGuideCard } from '@renderer/components/common/EmptyAssetGuideCard';
import { formatTimecode } from '@renderer/utils/formatters';
import {
  buildFrameExtractJobSpec,
  buildGifJobSpec,
  buildSubtitleJobSpec,
  buildTargetSizeJobSpec,
  estimateTargetSizeBitrates,
  parseExtraArgs,
  splitDirAndName,
  suggestOutputPath
} from '@renderer/utils/jobSpecBuilder';

const ADVANCED_TABS = [
  { id: 'subtitle' as const, label: '字幕' },
  { id: 'target-size' as const, label: '压缩' },
  { id: 'frame-extract' as const, label: '截帧' },
  { id: 'gif' as const, label: 'GIF' }
];

const SUBTITLE_COLORS = ['#FFFFFF', '#FACC15', '#111827', '#3B82F6'];

export function AdvancedModuleInspector() {
  const advanced = useWorkspaceStore((s) => s.advanced);
  const updateAdvancedConfig = useWorkspaceStore((s) => s.updateAdvancedConfig);
  const assets = useWorkspaceStore((s) => s.assets);
  const selectedAssetId = useWorkspaceStore((s) => s.selectedAssetId);
  const playback = useWorkspaceStore((s) => s.playback);
  const settings = useWorkspaceStore((s) => s.settings);
  const activeJob = useWorkspaceStore((s) => s.activeJob);
  const isSubmittingJob = useWorkspaceStore((s) => s.isSubmittingJob);
  const startJobExecution = useWorkspaceStore((s) => s.startJobExecution);
  const cancelActiveJob = useWorkspaceStore((s) => s.cancelActiveJob);
  const clearActiveJob = useWorkspaceStore((s) => s.clearActiveJob);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const subtitlePreview = useWorkspaceStore((s) => s.subtitlePreview);
  const loadSubtitlePreview = useWorkspaceStore((s) => s.loadSubtitlePreview);
  const seekToTime = useWorkspaceStore((s) => s.seekToTime);
  const updateSubtitlePreviewPrefs = useWorkspaceStore((s) => s.updateSubtitlePreviewPrefs);

  const lastTriggeredSubtitlePathRef = useRef<string>('');
  const [safeOutputPreview, setSafeOutputPreview] = useState<{
    safeOutputPath: string;
    renamedFromCollision: boolean;
  } | null>(null);

  const activeAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null,
    [assets, selectedAssetId]
  );

  const extraArgs = useMemo(
    () => parseExtraArgs(advanced.customExtraArgs),
    [advanced.customExtraArgs]
  );

  const defaultDirForAsset = useMemo(() => {
    if (advanced.frameOutputDir) return advanced.frameOutputDir;
    if (settings.defaultOutputDir) return settings.defaultOutputDir;
    if (activeAsset?.filePath) return splitDirAndName(activeAsset.filePath).dir;
    return '';
  }, [advanced.frameOutputDir, settings.defaultOutputDir, activeAsset?.filePath]);

  const desiredOutputPath = useMemo(() => {
    if (!activeAsset) return '';
    if (advanced.subTab === 'subtitle') {
      return suggestOutputPath({
        primaryFilePath: activeAsset.filePath,
        defaultOutputDir: advanced.outputDir ?? settings.defaultOutputDir,
        container: advanced.subtitleContainer,
        suffix: '字幕'
      });
    }
    if (advanced.subTab === 'target-size') {
      return suggestOutputPath({
        primaryFilePath: activeAsset.filePath,
        defaultOutputDir: advanced.outputDir ?? settings.defaultOutputDir,
        container: 'mp4',
        suffix: `压缩_${advanced.targetSizeMb}MB`
      });
    }
    if (advanced.subTab === 'gif') {
      return suggestOutputPath({
        primaryFilePath: activeAsset.filePath,
        defaultOutputDir: advanced.outputDir ?? settings.defaultOutputDir,
        container: 'gif',
        suffix: '动图'
      });
    }
    return '';
  }, [activeAsset, advanced, settings.defaultOutputDir]);

  const builtSpec = useMemo(() => {
    if (!activeAsset) return null;
    if (advanced.subTab === 'subtitle') {
      if (!advanced.subtitlePath.trim()) return null;
      return buildSubtitleJobSpec({
        sourceAsset: activeAsset,
        assets,
        outputPath: safeOutputPreview?.safeOutputPath ?? desiredOutputPath,
        mode: advanced.subtitleMode,
        subtitlePath: advanced.subtitlePath.trim(),
        fontSize: advanced.subtitleFontSize,
        fontColor: advanced.subtitleColor,
        position: advanced.subtitlePosition,
        container: advanced.subtitleContainer,
        preferHardwareAccel: settings.enableHwAccel,
        extraArgs
      });
    }
    if (advanced.subTab === 'target-size') {
      return buildTargetSizeJobSpec({
        sourceAsset: activeAsset,
        assets,
        outputPath: safeOutputPreview?.safeOutputPath ?? desiredOutputPath,
        targetSizeMb: advanced.targetSizeMb,
        preferHardwareAccel: settings.enableHwAccel,
        extraArgs
      });
    }
    if (advanced.subTab === 'frame-extract') {
      const outDir = defaultDirForAsset || '/tmp';
      return buildFrameExtractJobSpec({
        sourceAsset: activeAsset,
        assets,
        mode: advanced.frameMode,
        intervalSec: advanced.frameIntervalSec,
        timestampSec: advanced.frameTimestampSec,
        imageFormat: advanced.frameFormat,
        outputDir: outDir,
        extraArgs
      });
    }
    return buildGifJobSpec({
      sourceAsset: activeAsset,
      assets,
      outputPath: safeOutputPreview?.safeOutputPath ?? desiredOutputPath,
      startSec: advanced.gifStartSec,
      durationSec: advanced.gifDurationSec,
      fps: advanced.gifFps,
      width: advanced.gifWidth,
      paletteMode: advanced.gifPaletteMode,
      extraArgs
    });
  }, [
    activeAsset,
    assets,
    advanced,
    desiredOutputPath,
    safeOutputPreview?.safeOutputPath,
    defaultDirForAsset,
    settings.enableHwAccel,
    extraArgs
  ]);

  useEffect(() => {
    let cancelled = false;
    if (
      !activeAsset ||
      advanced.subTab === 'frame-extract' ||
      !desiredOutputPath ||
      !window.ffpgx?.job?.resolveSafeOutputPath
    ) {
      setSafeOutputPreview(null);
      return;
    }

    void window.ffpgx.job
      .resolveSafeOutputPath({
        inputPaths: [activeAsset.filePath],
        extraSourcePaths: advanced.subtitlePath ? [advanced.subtitlePath] : [],
        desiredOutputPath
      })
      .then((res) => {
        if (!cancelled && res.ok) {
          setSafeOutputPreview(res.data);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [activeAsset?.filePath, advanced.subTab, advanced.subtitlePath, desiredOutputPath]);

  useEffect(() => {
    if (advanced.subTab !== 'subtitle') return;
    const trimmed = advanced.subtitlePath.trim();
    if (!trimmed) {
      if (
        lastTriggeredSubtitlePathRef.current ||
        subtitlePreview.filePath ||
        subtitlePreview.cues.length > 0 ||
        subtitlePreview.error
      ) {
        lastTriggeredSubtitlePathRef.current = '';
        void loadSubtitlePreview('', { autoSeekToFirstCue: false });
      }
      return;
    }

    if (
      trimmed === lastTriggeredSubtitlePathRef.current ||
      (trimmed === subtitlePreview.filePath &&
        (subtitlePreview.cues.length > 0 || subtitlePreview.loading))
    ) {
      lastTriggeredSubtitlePathRef.current = trimmed;
      return;
    }

    const timer = window.setTimeout(() => {
      lastTriggeredSubtitlePathRef.current = trimmed;
      void loadSubtitlePreview(trimmed, { autoSeekToFirstCue: true });
    }, 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    advanced.subTab,
    advanced.subtitlePath,
    subtitlePreview.filePath,
    subtitlePreview.cues.length,
    subtitlePreview.loading,
    loadSubtitlePreview
  ]);

  const browseSubtitle = async () => {
    const res = await window.ffpgx?.dialog.openFiles({
      title: '选择 SRT / ASS 字幕文件',
      multiple: false,
      filters: [{ name: '字幕文件', extensions: ['srt', 'ass', 'ssa', 'vtt'] }]
    });
    if (res?.ok && !res.data.canceled && res.data.filePaths[0]) {
      const nextPath = res.data.filePaths[0];
      lastTriggeredSubtitlePathRef.current = nextPath.trim();
      updateAdvancedConfig({ subtitlePath: nextPath });
      void loadSubtitlePreview(nextPath, { autoSeekToFirstCue: true });
    }
  };

  const isOutsideCueRange = Boolean(
    subtitlePreview.cues.length > 0 &&
      subtitlePreview.firstCueStartSec !== null &&
      subtitlePreview.lastCueEndSec !== null &&
      (playback.currentTimeSec < subtitlePreview.firstCueStartSec - 0.02 ||
        playback.currentTimeSec > subtitlePreview.lastCueEndSec + 0.02)
  );

  const browseFrameDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择截帧输出目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      updateAdvancedConfig({ frameOutputDir: res.data.dirPath });
    }
  };

  const browseOutputDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择输出目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      updateAdvancedConfig({ outputDir: res.data.dirPath });
    }
  };

  const targetSizeEstimate = useMemo(
    () =>
      estimateTargetSizeBitrates(
        activeAsset?.summary.durationSec ?? 10,
        advanced.targetSizeMb,
        128
      ),
    [activeAsset?.summary.durationSec, advanced.targetSizeMb]
  );

  const handleStart = async () => {
    if (!activeAsset) {
      showToast({ type: 'info', title: '请先从左侧导入或选择媒体文件' });
      return;
    }
    if (advanced.subTab === 'subtitle' && !advanced.subtitlePath.trim()) {
      showToast({ type: 'info', title: '请先选择 SRT 或 ASS 字幕文件' });
      return;
    }
    if (!builtSpec) return;
    await startJobExecution(builtSpec);
  };

  const isJobRunning =
    isSubmittingJob || activeJob?.status === 'pending' || activeJob?.status === 'running';

  return (
    <aside
      aria-label="高级功能面板"
      className="glass-panel flex w-[356px] shrink-0 flex-col overflow-hidden p-3.5"
    >
      <div className="flex items-center justify-between pb-2.5">
        <div>
          <h2 className="text-[14px] font-bold text-ink">高级功能</h2>
          <p className="text-[11px] text-ink-muted">字幕烧录、目标体积压缩、截帧与 GIF</p>
        </div>
        <span className="glass-chip max-w-[130px] truncate px-2.5 py-0.5 text-[10px] font-medium text-ink">
          {activeAsset ? activeAsset.fileName : '未选素材'}
        </span>
      </div>

      <SegmentedTabs
        items={ADVANCED_TABS}
        value={advanced.subTab}
        onChange={(subTab) => updateAdvancedConfig({ subTab })}
      />

      <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5">
        {!activeAsset && (
          <EmptyAssetGuideCard description="先导入视频素材，即可使用字幕实时预览与烧录、目标体积压缩、逐帧截图及 GIF 导出。" />
        )}

        {advanced.subTab === 'subtitle' && (
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-3">字幕处理模式</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => updateAdvancedConfig({ subtitleMode: 'burn-in' })}
                  className={`rounded-xl border px-3 py-2 text-left text-[11px] ${
                    advanced.subtitleMode === 'burn-in'
                      ? 'border-primary bg-surface/80 font-semibold text-ink'
                      : 'border-line/[0.08] bg-surface/45 text-ink-3 hover:bg-surface/75'
                  }`}
                >
                  <div>画面硬烧录</div>
                  <div className="mt-0.5 text-[10px] text-ink-muted">所有播放器都能显示</div>
                </button>
                <button
                  type="button"
                  onClick={() => updateAdvancedConfig({ subtitleMode: 'soft-mux' })}
                  className={`rounded-xl border px-3 py-2 text-left text-[11px] ${
                    advanced.subtitleMode === 'soft-mux'
                      ? 'border-primary bg-surface/80 font-semibold text-ink'
                      : 'border-line/[0.08] bg-surface/45 text-ink-3 hover:bg-surface/75'
                  }`}
                >
                  <div>外挂软封装</div>
                  <div className="mt-0.5 text-[10px] text-ink-muted">画质零损失且可开关</div>
                </button>
              </div>
            </div>

            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-3">字幕文件 (SRT / ASS)</div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  aria-label="字幕文件路径"
                  value={advanced.subtitlePath}
                  onChange={(e) => updateAdvancedConfig({ subtitlePath: e.target.value })}
                  placeholder="选择或输入 .srt / .ass 路径"
                  className="glass-input min-w-0 flex-1 px-2.5 py-1.5 text-[11px] text-ink"
                />
                <button
                  type="button"
                  onClick={() => void browseSubtitle()}
                  className="glass-chip pressable flex shrink-0 items-center gap-1 !rounded-xl px-2.5 py-1.5 text-[11px] font-medium text-ink"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>浏览</span>
                </button>
              </div>

              {advanced.subtitlePath.trim() && (
                <div className="mt-2 space-y-2 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
                  {subtitlePreview.loading ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-ink" />
                      <span>正在解析字幕时间轴...</span>
                    </div>
                  ) : subtitlePreview.error ? (
                    <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[11px] text-rose-800">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      <span>{subtitlePreview.error}</span>
                    </div>
                  ) : subtitlePreview.cues.length > 0 ? (
                    <>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-ink tabular-nums">
                          已解析 {subtitlePreview.cues.length} 条字幕 ·{' '}
                          {formatTimecode(subtitlePreview.firstCueStartSec ?? 0, true)}–
                          {formatTimecode(subtitlePreview.lastCueEndSec ?? 0, true)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (subtitlePreview.firstCueStartSec !== null) {
                              seekToTime(subtitlePreview.firstCueStartSec);
                            }
                          }}
                          className="glass-chip pressable flex items-center gap-1 px-2.5 py-1 text-[10px] font-medium text-ink"
                        >
                          <SkipForward className="h-3 w-3" />
                          <span>跳至首条</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSubtitlePreviewPrefs({
                              showPreviewOverlay: !subtitlePreview.showPreviewOverlay
                            })
                          }
                          className="glass-chip pressable flex items-center gap-1 px-2.5 py-1 text-[10px] font-medium text-ink-2"
                        >
                          {subtitlePreview.showPreviewOverlay ? (
                            <>
                              <EyeOff className="h-3 w-3" />
                              <span>隐藏预览</span>
                            </>
                          ) : (
                            <>
                              <Eye className="h-3 w-3" />
                              <span>显示预览</span>
                            </>
                          )}
                        </button>
                      </div>

                      {isOutsideCueRange && (
                        <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2">
                          <div className="text-[10px] font-medium text-amber-900">
                            当前播放头不在字幕时段内，可在下方控制是否预览样式
                          </div>
                          <PillSwitch
                            label="无字幕时段显示样式预览"
                            checked={subtitlePreview.showStyleFallbackWhenIdle}
                            onChange={(checked) =>
                              updateSubtitlePreviewPrefs({ showStyleFallbackWhenIdle: checked })
                            }
                          />
                        </div>
                      )}

                      <div
                        aria-label="字幕时间轴预览列表"
                        className="max-h-[108px] space-y-1 overflow-y-auto pr-0.5"
                      >
                        {subtitlePreview.cues.map((cue) => {
                          const isActive =
                            playback.currentTimeSec >= cue.startSec - 0.02 &&
                            playback.currentTimeSec <= cue.endSec + 0.02;
                          return (
                            <button
                              key={`${cue.index}-${cue.startSec}`}
                              type="button"
                              onClick={() => seekToTime(cue.startSec)}
                              className={`flex w-full items-start gap-2 rounded-lg border px-2 py-1 text-left text-[10px] transition-colors ${
                                isActive
                                  ? 'border-primary bg-surface/85 font-medium text-ink shadow-xs'
                                  : 'border-transparent bg-surface/55 text-ink-3 hover:border-line/[0.1] hover:bg-surface/80'
                              }`}
                            >
                              <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-muted">
                                {formatTimecode(cue.startSec, true)}
                              </span>
                              <span className="min-w-0 flex-1 line-clamp-2 whitespace-pre-line">
                                {cue.text}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  ) : null}
                </div>
              )}
            </div>

            {advanced.subtitleMode === 'burn-in' ? (
              <div className="space-y-3 rounded-xl border border-line/[0.08] bg-surface/55 p-3">
                <StudioSlider
                  label="硬烧录字号"
                  value={advanced.subtitleFontSize}
                  min={14}
                  max={48}
                  step={2}
                  displayValue={`${advanced.subtitleFontSize} px`}
                  onChange={(val) => updateAdvancedConfig({ subtitleFontSize: val })}
                />

                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-ink-3">文字颜色</div>
                  <div className="flex items-center gap-2">
                    {SUBTITLE_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`字幕颜色 ${hex}`}
                        onClick={() => updateAdvancedConfig({ subtitleColor: hex })}
                        style={{ backgroundColor: hex }}
                        className={`h-6 w-6 rounded-full border ${
                          advanced.subtitleColor.toUpperCase() === hex
                            ? 'border-primary ring-2 ring-primary ring-offset-1 ring-offset-surface'
                            : 'border-line/20'
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-ink-3">字幕位置</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'bottom', label: '画面底部居中' },
                        { id: 'top', label: '画面顶部居中' }
                      ] as const
                    ).map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => updateAdvancedConfig({ subtitlePosition: pos.id })}
                        className={`rounded-lg border py-1 text-[11px] font-medium ${
                          advanced.subtitlePosition === pos.id
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-line/[0.08] bg-surface/60 text-ink-3 hover:bg-surface/85'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-1.5 text-[12px] font-medium text-ink-3">软封装容器</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['mp4', 'mkv'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => updateAdvancedConfig({ subtitleContainer: fmt })}
                      className={`rounded-lg border py-1.5 text-[11px] font-semibold uppercase ${
                        advanced.subtitleContainer === fmt
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {advanced.subTab === 'target-size' && (
          <div className="space-y-3">
            <div className="rounded-xl border border-line/[0.08] bg-surface/55 p-3 text-[11px] leading-relaxed text-ink-3">
              根据视频时长自动计算最优音视频码率并执行两遍编码，精准控制输出文件大小。
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-ink-3">目标体积 (MB)</span>
              <input
                type="number"
                aria-label="目标体积MB"
                min={1}
                max={2000}
                step={1}
                value={advanced.targetSizeMb}
                onChange={(e) =>
                  updateAdvancedConfig({
                    targetSizeMb: Math.max(1, Number(e.target.value) || 1)
                  })
                }
                className="glass-input w-24 !rounded-lg px-2.5 py-1 text-right text-[12px] font-semibold tabular-nums text-ink"
              />
            </div>

            <StudioSlider
              label="滑动调整目标大小"
              value={Math.min(500, advanced.targetSizeMb)}
              min={1}
              max={500}
              step={1}
              displayValue={`${advanced.targetSizeMb} MB`}
              onChange={(val) => updateAdvancedConfig({ targetSizeMb: val })}
            />

            <div className="flex flex-wrap gap-1.5">
              {[
                { mb: 10, label: '10 MB 微信' },
                { mb: 25, label: '25 MB' },
                { mb: 50, label: '50 MB' },
                { mb: 100, label: '100 MB' }
              ].map((item) => (
                <button
                  key={item.mb}
                  type="button"
                  onClick={() => updateAdvancedConfig({ targetSizeMb: item.mb })}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium ${
                    advanced.targetSizeMb === item.mb
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-line/[0.08] bg-surface/60 text-ink-3 hover:bg-surface/85'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div
              className={`rounded-xl border p-2.5 text-[11px] ${
                targetSizeEstimate.isTooLow
                  ? 'border-amber-200 bg-amber-50/85 text-amber-900'
                  : 'border-line/[0.08] bg-surface/55 text-ink-3'
              }`}
            >
              <div className="flex items-center justify-between font-medium">
                <span>估算视频码率</span>
                <span className="tabular-nums font-semibold">
                  {targetSizeEstimate.videoKbps} kbps
                </span>
              </div>
              {targetSizeEstimate.isTooLow && (
                <div className="mt-1 flex items-start gap-1 text-[10px] text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>目标体积过小可能导致画质严重受损，导出时将自动使用安全保底码率。</span>
                </div>
              )}
            </div>
          </div>
        )}

        {advanced.subTab === 'frame-extract' && (
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-3">截帧模式</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'single', label: '单帧截图' },
                    { id: 'interval', label: '按间隔序列' },
                    { id: 'keyframes', label: '提取关键帧' }
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => updateAdvancedConfig({ frameMode: mode.id })}
                    className={`rounded-lg border py-1.5 text-[11px] font-medium ${
                      advanced.frameMode === mode.id
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {advanced.frameMode === 'single' && (
              <div className="space-y-2 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-ink-3">截取时间点 (秒)</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateAdvancedConfig({
                        frameTimestampSec: Number(playback.currentTimeSec.toFixed(2))
                      })
                    }
                    className="glass-chip pressable px-2 py-0.5 text-[10px] font-medium text-ink"
                  >
                    使用当前播放点 ({playback.currentTimeSec.toFixed(1)}s)
                  </button>
                </div>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  aria-label="截帧时间点"
                  value={advanced.frameTimestampSec}
                  onChange={(e) =>
                    updateAdvancedConfig({
                      frameTimestampSec: Math.max(0, Number(e.target.value) || 0)
                    })
                  }
                  className="glass-input w-full !rounded-lg px-2.5 py-1 text-[12px] text-ink tabular-nums"
                />
              </div>
            )}

            {advanced.frameMode === 'interval' && (
              <StudioSlider
                label="截帧时间间隔"
                value={advanced.frameIntervalSec}
                min={0.5}
                max={30}
                step={0.5}
                displayValue={`每 ${advanced.frameIntervalSec} 秒`}
                onChange={(val) => updateAdvancedConfig({ frameIntervalSec: val })}
              />
            )}

            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-3">图片格式</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['png', 'jpg', 'webp'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => updateAdvancedConfig({ frameFormat: fmt })}
                    className={`rounded-lg border py-1 text-[11px] font-semibold uppercase ${
                      advanced.frameFormat === fmt
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-ink-3">图片输出目录</span>
                <button
                  type="button"
                  onClick={() => void browseFrameDir()}
                  className="glass-chip pressable flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-ink"
                >
                  <FolderOpen className="h-3 w-3" />
                  <span>更改目录</span>
                </button>
              </div>
              <div className="selectable-text truncate rounded-lg border border-line/[0.07] bg-surface/75 px-2 py-1 font-mono text-[10px] text-ink-2">
                {defaultDirForAsset || '默认保存到源视频同目录'}
              </div>
            </div>
          </div>
        )}

        {advanced.subTab === 'gif' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <label className="space-y-1">
                <span className="text-ink-muted">起始时间 (秒)</span>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={advanced.gifStartSec}
                  onChange={(e) =>
                    updateAdvancedConfig({ gifStartSec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="glass-input w-full !rounded-lg px-2.5 py-1.5 text-ink tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-ink-muted">持续时长 (秒)</span>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={advanced.gifDurationSec}
                  onChange={(e) =>
                    updateAdvancedConfig({
                      gifDurationSec: Math.max(0.5, Number(e.target.value) || 1)
                    })
                  }
                  className="glass-input w-full !rounded-lg px-2.5 py-1.5 text-ink tabular-nums"
                />
              </label>
            </div>

            <StudioSlider
              label="GIF 帧率"
              value={advanced.gifFps}
              min={5}
              max={30}
              step={1}
              displayValue={`${advanced.gifFps} fps`}
              onChange={(val) => updateAdvancedConfig({ gifFps: val })}
            />

            <StudioSlider
              label="GIF 画面宽度"
              value={advanced.gifWidth}
              min={240}
              max={1080}
              step={40}
              displayValue={`${advanced.gifWidth} px`}
              onChange={(val) => updateAdvancedConfig({ gifWidth: val })}
            />

            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-3">调色板品质</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => updateAdvancedConfig({ gifPaletteMode: 'high-quality' })}
                  className={`rounded-xl border py-1.5 text-[11px] font-medium ${
                    advanced.gifPaletteMode === 'high-quality'
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                  }`}
                >
                  高清调色板 (推荐)
                </button>
                <button
                  type="button"
                  onClick={() => updateAdvancedConfig({ gifPaletteMode: 'fast' })}
                  className={`rounded-xl border py-1.5 text-[11px] font-medium ${
                    advanced.gifPaletteMode === 'fast'
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                  }`}
                >
                  极速生成
                </button>
              </div>
            </div>
          </div>
        )}

        {advanced.subTab !== 'frame-extract' && desiredOutputPath && (
          <div className="space-y-1.5 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink-3">输出路径预览</span>
              <button
                type="button"
                onClick={() => void browseOutputDir()}
                className="glass-chip pressable flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-ink"
              >
                <FolderOpen className="h-3 w-3" />
                <span>选择目录</span>
              </button>
            </div>
            <div className="selectable-text truncate rounded-lg border border-line/[0.07] bg-surface/75 px-2.5 py-1 font-mono text-[10px] text-ink-2">
              {safeOutputPreview?.safeOutputPath ?? desiredOutputPath}
            </div>
          </div>
        )}

        {/* Default-collapsed Professional Mode (D-004 / R-007) */}
        <ProfessionalCommandDrawer
          spec={builtSpec}
          title="专业模式（FFmpeg 命令与自定义参数）"
          emptyPlaceholder={
            advanced.subTab === 'subtitle' && !advanced.subtitlePath
              ? '请先选择字幕文件以生成命令预览'
              : '请先导入并选择一个视频文件以生成命令预览'
          }
          allowExtraArgs
          extraArgsText={advanced.customExtraArgs}
          onExtraArgsChange={(val) => updateAdvancedConfig({ customExtraArgs: val })}
        />
      </div>

      {/* Pinned Bottom Dock */}
      <div className="mt-2.5 shrink-0 space-y-2.5">
        <JobProgressCard
          event={activeJob}
          isSubmitting={isSubmittingJob}
          onCancel={() => void cancelActiveJob()}
          onDismiss={clearActiveJob}
        />

        <button
          type="button"
          disabled={!builtSpec || isJobRunning}
          onClick={() => void handleStart()}
          className="pressable w-full rounded-full bg-primary py-2 text-[12px] font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isJobRunning ? '正在处理...' : '开始处理'}
        </button>
      </div>
    </aside>
  );
}
