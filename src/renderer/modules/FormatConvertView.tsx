import { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, FolderOpen, Scissors, Sparkles, Trash2 } from 'lucide-react';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { PillSwitch, StudioSlider } from '@renderer/components/common/StudioControls';
import { JobProgressCard } from '@renderer/components/common/JobProgressCard';
import { ProfessionalCommandDrawer } from '@renderer/components/common/ProfessionalCommandDrawer';
import { EmptyAssetGuideCard } from '@renderer/components/common/EmptyAssetGuideCard';
import {
  buildFormatConvertJobSpec,
  FALLBACK_FORMAT_PRESETS,
  resolvePresetDimensions,
  suggestOutputPath
} from '@renderer/utils/jobSpecBuilder';

export function FormatConvertInspector() {
  const presets = useWorkspaceStore((s) => s.presets);
  const formatConvert = useWorkspaceStore((s) => s.formatConvert);
  const updateFormatConvert = useWorkspaceStore((s) => s.updateFormatConvert);
  const applyPresetToFormatConvert = useWorkspaceStore((s) => s.applyPresetToFormatConvert);
  const saveCustomPreset = useWorkspaceStore((s) => s.saveCustomPreset);
  const deleteCustomPreset = useWorkspaceStore((s) => s.deleteCustomPreset);
  const assets = useWorkspaceStore((s) => s.assets);
  const selectedAssetId = useWorkspaceStore((s) => s.selectedAssetId);
  const settings = useWorkspaceStore((s) => s.settings);
  const activeJob = useWorkspaceStore((s) => s.activeJob);
  const isSubmittingJob = useWorkspaceStore((s) => s.isSubmittingJob);
  const startJobExecution = useWorkspaceStore((s) => s.startJobExecution);
  const cancelActiveJob = useWorkspaceStore((s) => s.cancelActiveJob);
  const clearActiveJob = useWorkspaceStore((s) => s.clearActiveJob);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [showSavePreset, setShowSavePreset] = useState(false);
  const [customPresetName, setCustomPresetName] = useState('');
  const [safeOutputPreview, setSafeOutputPreview] = useState<{
    safeOutputPath: string;
    renamedFromCollision: boolean;
  } | null>(null);

  const activeAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null,
    [assets, selectedAssetId]
  );

  const convertPresets = useMemo(() => {
    const filtered = presets.filter((p) => p.module === 'format-convert');
    return filtered.length > 0 ? filtered : FALLBACK_FORMAT_PRESETS;
  }, [presets]);

  const desiredOutputPath = useMemo(
    () =>
      suggestOutputPath({
        primaryFilePath: activeAsset?.filePath,
        defaultOutputDir: formatConvert.outputDir ?? settings.defaultOutputDir,
        container: formatConvert.container,
        suffix: '转换',
        fileNameOverride: formatConvert.outputFileName
      }),
    [
      activeAsset?.filePath,
      formatConvert.outputDir,
      settings.defaultOutputDir,
      formatConvert.container,
      formatConvert.outputFileName
    ]
  );

  const builtSpec = useMemo(() => {
    if (!activeAsset) return null;
    const dims = resolvePresetDimensions(formatConvert.resolutionPreset);
    const fps = formatConvert.fps === 'source' ? undefined : Number(formatConvert.fps);
    return buildFormatConvertJobSpec({
      sourceAsset: activeAsset,
      assets,
      outputPath: desiredOutputPath,
      presetId: formatConvert.presetId,
      container: formatConvert.container,
      videoCodec: formatConvert.videoCodec,
      audioCodec: formatConvert.audioCodec,
      qualityMode: formatConvert.qualityMode,
      crf: formatConvert.crf,
      videoBitrateKbps: formatConvert.videoBitrateKbps,
      audioBitrateKbps: formatConvert.audioBitrateKbps,
      width: dims.width,
      height: dims.height,
      fps,
      preferHardwareAccel: formatConvert.preferHardwareAccel,
      trimEnabled: formatConvert.trimEnabled,
      trimStartSec: formatConvert.trimStartSec,
      trimEndSec: formatConvert.trimEndSec
    });
  }, [activeAsset, assets, desiredOutputPath, formatConvert]);

  // Resolve collision-safe output path
  useEffect(() => {
    let cancelled = false;
    if (!activeAsset || !window.ffpgx?.job?.resolveSafeOutputPath) {
      setSafeOutputPreview(null);
      return;
    }

    void window.ffpgx.job
      .resolveSafeOutputPath({
        inputPaths: [activeAsset.filePath],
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
  }, [activeAsset?.filePath, desiredOutputPath]);

  const browseOutputDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择格式转换输出目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      updateFormatConvert({ outputDir: res.data.dirPath });
    }
  };

  const handleSavePreset = async () => {
    const dims = resolvePresetDimensions(formatConvert.resolutionPreset);
    const fps = formatConvert.fps === 'source' ? undefined : Number(formatConvert.fps);
    const saved = await saveCustomPreset({
      name: customPresetName,
      description: `${formatConvert.container.toUpperCase()} · ${formatConvert.videoCodec} · CRF ${formatConvert.crf}`,
      module: 'format-convert',
      jobTemplate: {
        kind: 'format-convert',
        container: formatConvert.container,
        videoCodec: formatConvert.videoCodec,
        audioCodec: formatConvert.audioCodec,
        qualityMode: formatConvert.qualityMode,
        crf: formatConvert.crf,
        videoBitrateKbps: formatConvert.videoBitrateKbps,
        audioBitrateKbps: formatConvert.audioBitrateKbps,
        preferHardwareAccel: formatConvert.preferHardwareAccel,
        ...dims,
        ...(fps ? { fps } : {})
      }
    });
    if (saved) {
      setCustomPresetName('');
      setShowSavePreset(false);
    }
  };

  const handleStartConvert = async () => {
    if (!builtSpec || !activeAsset) {
      showToast({ type: 'info', title: '请先从左侧导入或选择要转换的视频素材' });
      return;
    }
    await startJobExecution({
      ...builtSpec,
      outputPath: safeOutputPreview?.safeOutputPath ?? builtSpec.outputPath
    });
  };

  const isGif = formatConvert.container === 'gif';
  const isJobRunning =
    isSubmittingJob || activeJob?.status === 'pending' || activeJob?.status === 'running';

  return (
    <aside
      aria-label="格式转换面板"
      className="glass-panel flex w-[356px] shrink-0 flex-col overflow-hidden p-3.5"
    >
      <div className="flex items-center justify-between border-b border-line/[0.07] pb-2.5">
        <div>
          <h2 className="text-[14px] font-bold text-ink">格式转换</h2>
          <p className="text-[11px] text-ink-muted">一键场景预设或自定义封装与编码参数</p>
        </div>
        <span className="glass-chip max-w-[130px] truncate px-2.5 py-0.5 text-[10px] font-medium text-ink">
          {activeAsset ? activeAsset.fileName : '未选素材'}
        </span>
      </div>

      <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5">
        {!activeAsset && (
          <EmptyAssetGuideCard description="先导入一个本地视频文件，即可套用抖音/微信等场景预设或自定义参数一键转换。" />
        )}

        {/* Consumer Scene Presets loaded from project.listPresets() */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
              <Sparkles className="h-3.5 w-3.5" />
              <span>一键场景预设</span>
            </div>
            <button
              type="button"
              onClick={() => setShowSavePreset((v) => !v)}
              className="glass-chip pressable flex items-center gap-1 px-2.5 py-0.5 text-[10px] font-medium text-ink-2 hover:text-ink"
            >
              <BookmarkPlus className="h-3 w-3" />
              <span>保存为预设</span>
            </button>
          </div>

          {showSavePreset && (
            <div className="mb-2 flex items-center gap-1.5 rounded-xl border border-line/[0.08] bg-surface/55 p-2">
              <input
                type="text"
                aria-label="自定义预设名称"
                value={customPresetName}
                onChange={(e) => setCustomPresetName(e.target.value)}
                placeholder="输入预设名称，如 4K高码率"
                className="glass-input min-w-0 flex-1 !rounded-lg px-2.5 py-1 text-[11px] text-ink"
              />
              <button
                type="button"
                disabled={!customPresetName.trim()}
                onClick={() => void handleSavePreset()}
                className="pressable rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-on-primary disabled:opacity-40"
              >
                保存
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-1.5">
            {convertPresets.map((preset) => {
              const selected = formatConvert.presetId === preset.id;
              return (
                <div
                  key={preset.id}
                  className={`flex items-stretch gap-1 rounded-xl border transition-colors ${
                    selected
                      ? 'border-primary bg-surface/80 ring-1 ring-primary/15'
                      : 'border-line/[0.08] bg-surface/55 hover:bg-surface/75'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => applyPresetToFormatConvert(preset)}
                    className="min-w-0 flex-1 p-2.5 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[12px] font-semibold text-ink">
                        {preset.name}
                      </span>
                      {preset.badge && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            selected ? 'bg-primary text-on-primary' : 'glass-chip text-ink-3'
                          }`}
                        >
                          {preset.badge}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                      {preset.description}
                    </div>
                  </button>

                  {!preset.isBuiltIn && (
                    <button
                      type="button"
                      aria-label={`删除预设 ${preset.name}`}
                      title="删除自定义预设"
                      onClick={() => void deleteCustomPreset(preset.id)}
                      className="flex shrink-0 items-center justify-center px-2 text-ink-subtle hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Container & Codecs */}
        <div className="space-y-3 border-t border-line/[0.07] pt-3">
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-ink-3">目标封装格式</div>
            <div className="grid grid-cols-5 gap-1">
              {(['mp4', 'mov', 'mkv', 'webm', 'gif'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() =>
                    updateFormatConvert({
                      container: fmt,
                      ...(fmt === 'gif'
                        ? { videoCodec: 'none', audioCodec: 'none' }
                        : formatConvert.videoCodec === 'none'
                          ? {
                              videoCodec: fmt === 'webm' ? 'vp9' : 'h264',
                              audioCodec: fmt === 'webm' ? 'opus' : 'aac'
                            }
                          : {})
                    })
                  }
                  className={`rounded-lg border py-1 text-[11px] font-semibold uppercase ${
                    formatConvert.container === fmt
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {!isGif && (
            <>
              <div>
                <div className="mb-1.5 text-[12px] font-medium text-ink-3">视频编码器</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'auto', label: '智能推荐' },
                      { id: 'h264', label: 'H.264 兼容' },
                      { id: 'h265', label: 'H.265 省体积' },
                      { id: 'vp9', label: 'VP9 Web' },
                      { id: 'av1', label: 'AV1 新一代' },
                      { id: 'copy', label: '直接封装流' }
                    ] as const
                  ).map((codec) => (
                    <button
                      key={codec.id}
                      type="button"
                      onClick={() => updateFormatConvert({ videoCodec: codec.id })}
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        formatConvert.videoCodec === codec.id
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                      }`}
                    >
                      {codec.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-[12px] font-medium text-ink-3">音频编码</div>
                <div className="grid grid-cols-5 gap-1">
                  {(
                    [
                      { id: 'aac', label: 'AAC' },
                      { id: 'mp3', label: 'MP3' },
                      { id: 'opus', label: 'Opus' },
                      { id: 'copy', label: '直出' },
                      { id: 'none', label: '静音' }
                    ] as const
                  ).map((ac) => (
                    <button
                      key={ac.id}
                      type="button"
                      onClick={() => updateFormatConvert({ audioCodec: ac.id })}
                      className={`rounded-lg border py-1 text-[11px] font-medium transition-colors ${
                        formatConvert.audioCodec === ac.id
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                      }`}
                    >
                      {ac.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Resolution & FPS */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="mb-1 text-[11px] font-medium text-ink-3">输出分辨率</div>
              <select
                aria-label="输出分辨率"
                value={formatConvert.resolutionPreset}
                onChange={(e) =>
                  updateFormatConvert({
                    resolutionPreset: e.target.value as typeof formatConvert.resolutionPreset
                  })
                }
                className="glass-input w-full px-2.5 py-1.5 text-[11px] font-medium text-ink"
              >
                <option value="source">保持原分辨率</option>
                <option value="2160p">4K 超清 (3840×2160)</option>
                <option value="1080p">1080p 全高清</option>
                <option value="720p">720p 轻量</option>
                <option value="1080x1920">1080×1920 竖屏</option>
              </select>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-medium text-ink-3">帧率 (FPS)</div>
              <select
                aria-label="输出帧率"
                value={formatConvert.fps}
                onChange={(e) =>
                  updateFormatConvert({ fps: e.target.value as typeof formatConvert.fps })
                }
                className="glass-input w-full px-2.5 py-1.5 text-[11px] font-medium text-ink"
              >
                <option value="source">保持原帧率</option>
                <option value="24">24 fps 电影感</option>
                <option value="30">30 fps 流畅</option>
                <option value="60">60 fps 高帧率</option>
              </select>
            </div>
          </div>

          {!isGif && formatConvert.videoCodec !== 'copy' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-ink-3">画质控制方式</span>
                <div className="glass-segment-track inline-flex rounded-lg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => updateFormatConvert({ qualityMode: 'crf' })}
                    className={`rounded-md px-2.5 py-0.5 font-medium ${
                      formatConvert.qualityMode === 'crf'
                        ? 'glass-segment-thumb text-ink'
                        : 'text-ink-muted'
                    }`}
                  >
                    画质 CRF
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFormatConvert({ qualityMode: 'bitrate' })}
                    className={`rounded-md px-2.5 py-0.5 font-medium ${
                      formatConvert.qualityMode === 'bitrate'
                        ? 'glass-segment-thumb text-ink'
                        : 'text-ink-muted'
                    }`}
                  >
                    固定码率
                  </button>
                </div>
              </div>

              {formatConvert.qualityMode === 'crf' ? (
                <StudioSlider
                  label="画质优先度 (CRF 越小越清晰)"
                  value={formatConvert.crf}
                  min={14}
                  max={34}
                  step={1}
                  displayValue={`CRF ${formatConvert.crf}`}
                  onChange={(val) => updateFormatConvert({ crf: val })}
                />
              ) : (
                <StudioSlider
                  label="目标视频码率"
                  value={formatConvert.videoBitrateKbps}
                  min={500}
                  max={25000}
                  step={500}
                  displayValue={`${(formatConvert.videoBitrateKbps / 1000).toFixed(1)} Mbps`}
                  onChange={(val) => updateFormatConvert({ videoBitrateKbps: val })}
                />
              )}

              <PillSwitch
                label="优先硬件加速编码"
                description="不可用或出错时自动静默回落 libx264 软编"
                checked={formatConvert.preferHardwareAccel}
                onChange={(checked) => updateFormatConvert({ preferHardwareAccel: checked })}
              />
            </>
          )}

          {/* Optional Trim Range */}
          <div className="space-y-2 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                <Scissors className="h-3.5 w-3.5" />
                <span>截取区间转换</span>
              </span>
              <PillSwitch
                ariaLabel="启用区间裁剪"
                checked={formatConvert.trimEnabled}
                onChange={(checked) =>
                  updateFormatConvert({
                    trimEnabled: checked,
                    trimEndSec:
                      checked && formatConvert.trimEndSec === null
                        ? Math.max(1, Number((activeAsset?.summary.durationSec ?? 4).toFixed(1)))
                        : formatConvert.trimEndSec
                  })
                }
              />
            </div>

            {formatConvert.trimEnabled && (
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <label className="space-y-1">
                  <span className="text-ink-muted">起始时间 (秒)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={formatConvert.trimStartSec}
                    onChange={(e) =>
                      updateFormatConvert({ trimStartSec: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="glass-input w-full !rounded-lg px-2 py-1 text-ink tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-ink-muted">结束时间 (秒)</span>
                  <input
                    type="number"
                    min={0.2}
                    step={0.1}
                    value={formatConvert.trimEndSec ?? activeAsset?.summary.durationSec ?? 4}
                    onChange={(e) =>
                      updateFormatConvert({ trimEndSec: Math.max(0.2, Number(e.target.value) || 1) })
                    }
                    className="glass-input w-full !rounded-lg px-2 py-1 text-ink tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Safe Output Path Preview */}
          <div className="space-y-1.5 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink-3">输出目录与安全命名</span>
              <button
                type="button"
                onClick={() => void browseOutputDir()}
                className="glass-chip pressable flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-ink"
              >
                <FolderOpen className="h-3 w-3" />
                <span>选择目录</span>
              </button>
            </div>
            <div className="selectable-text truncate rounded-lg border border-line/[0.07] bg-surface/75 px-2.5 py-1.5 font-mono text-[10px] text-ink-2">
              {safeOutputPreview?.safeOutputPath ?? desiredOutputPath}
            </div>
            {safeOutputPreview?.renamedFromCollision && (
              <div className="text-[10px] font-medium text-emerald-700">
                已自动附加防覆盖后缀，绝不会覆盖原始文件
              </div>
            )}
          </div>
        </div>

        {/* Collapsible Professional Mode calling job:previewCommand */}
        <ProfessionalCommandDrawer spec={builtSpec} />
      </div>

      {/* Pinned Bottom Dock: Real-time Job Progress Card + Primary Action Button */}
      <div className="mt-2.5 shrink-0 space-y-2.5">
        <JobProgressCard
          event={activeJob}
          isSubmitting={isSubmittingJob}
          onCancel={() => void cancelActiveJob()}
          onDismiss={clearActiveJob}
        />

        <button
          type="button"
          disabled={!activeAsset || isJobRunning}
          onClick={() => void handleStartConvert()}
          className="pressable w-full rounded-full bg-primary py-2 text-[12px] font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isJobRunning ? '正在格式转换...' : '开始格式转换'}
        </button>
      </div>
    </aside>
  );
}
