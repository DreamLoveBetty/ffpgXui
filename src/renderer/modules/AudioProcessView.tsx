import { useEffect, useMemo, useState } from 'react';
import { AudioLines, FolderOpen } from 'lucide-react';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { PillSwitch, StudioSlider } from '@renderer/components/common/StudioControls';
import { JobProgressCard } from '@renderer/components/common/JobProgressCard';
import { ProfessionalCommandDrawer } from '@renderer/components/common/ProfessionalCommandDrawer';
import { EmptyAssetGuideCard } from '@renderer/components/common/EmptyAssetGuideCard';
import { buildAudioProcessJobSpec, suggestOutputPath } from '@renderer/utils/jobSpecBuilder';

const AUDIO_OPERATIONS = [
  { id: 'extract' as const, label: '提取音频', desc: '保留纯净音轨并导出为常见音频格式' },
  { id: 'mute' as const, label: '视频静音', desc: '一键剥离视频原声，生成纯画面文件' },
  { id: 'replace' as const, label: '替换原声', desc: '使用新音频完整替代原视频声轨' },
  { id: 'mix-bgm' as const, label: '混入 BGM', desc: '保留人声/原声并叠加背景音乐' },
  { id: 'normalize' as const, label: '响度均衡', desc: '通过 EBU R128 自动统一音量起伏' },
  { id: 'fade' as const, label: '淡入淡出', desc: '为音频片头片尾添加丝滑渐强渐弱' }
];

export function AudioProcessInspector() {
  const audioProcess = useWorkspaceStore((s) => s.audioProcess);
  const updateAudioProcess = useWorkspaceStore((s) => s.updateAudioProcess);
  const assets = useWorkspaceStore((s) => s.assets);
  const selectedAssetId = useWorkspaceStore((s) => s.selectedAssetId);
  const settings = useWorkspaceStore((s) => s.settings);
  const activeJob = useWorkspaceStore((s) => s.activeJob);
  const isSubmittingJob = useWorkspaceStore((s) => s.isSubmittingJob);
  const startJobExecution = useWorkspaceStore((s) => s.startJobExecution);
  const cancelActiveJob = useWorkspaceStore((s) => s.cancelActiveJob);
  const clearActiveJob = useWorkspaceStore((s) => s.clearActiveJob);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [safeOutputPreview, setSafeOutputPreview] = useState<{
    safeOutputPath: string;
    renamedFromCollision: boolean;
  } | null>(null);

  const activeAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null,
    [assets, selectedAssetId]
  );

  const audioAssets = useMemo(
    () => assets.filter((a) => a.mediaKind === 'audio' || a.summary.hasAudio),
    [assets]
  );

  const resolvedBgmPath = useMemo(() => {
    if (audioProcess.bgmPath.trim()) {
      return audioProcess.bgmPath.trim();
    }
    if (audioProcess.bgmAssetId) {
      return assets.find((a) => a.id === audioProcess.bgmAssetId)?.filePath ?? '';
    }
    return '';
  }, [audioProcess.bgmPath, audioProcess.bgmAssetId, assets]);

  const targetContainer = useMemo(() => {
    if (audioProcess.operation === 'extract') {
      return audioProcess.outputFormat;
    }
    return activeAsset?.extension === 'mov' || activeAsset?.extension === 'mkv'
      ? activeAsset.extension
      : 'mp4';
  }, [audioProcess.operation, audioProcess.outputFormat, activeAsset?.extension]);

  const desiredOutputPath = useMemo(() => {
    const suffixMap: Record<typeof audioProcess.operation, string> = {
      extract: '提取音频',
      mute: '已静音',
      replace: '替换音轨',
      'mix-bgm': '混音配乐',
      normalize: '响度均衡',
      fade: '音频淡入淡出'
    };
    return suggestOutputPath({
      primaryFilePath: activeAsset?.filePath,
      defaultOutputDir: audioProcess.outputDir ?? settings.defaultOutputDir,
      container: targetContainer,
      suffix: suffixMap[audioProcess.operation]
    });
  }, [
    activeAsset?.filePath,
    audioProcess.outputDir,
    settings.defaultOutputDir,
    targetContainer,
    audioProcess.operation
  ]);

  const builtSpec = useMemo(() => {
    if (!activeAsset) return null;
    return buildAudioProcessJobSpec({
      sourceAsset: activeAsset,
      assets,
      outputPath: safeOutputPreview?.safeOutputPath ?? desiredOutputPath,
      operation: audioProcess.operation,
      outputFormat: audioProcess.outputFormat,
      bgmPath: resolvedBgmPath || undefined,
      originalVolume: audioProcess.muteOriginal ? 0 : audioProcess.originalVolume,
      bgmVolume: audioProcess.bgmVolume,
      gainDb: audioProcess.gainDb,
      loudnorm: audioProcess.loudnorm,
      fadeInSec: audioProcess.fadeInSec,
      fadeOutSec: audioProcess.fadeOutSec
    });
  }, [
    activeAsset,
    assets,
    safeOutputPreview?.safeOutputPath,
    desiredOutputPath,
    audioProcess,
    resolvedBgmPath
  ]);

  useEffect(() => {
    let cancelled = false;
    if (!activeAsset || !window.ffpgx?.job?.resolveSafeOutputPath) {
      setSafeOutputPreview(null);
      return;
    }

    void window.ffpgx.job
      .resolveSafeOutputPath({
        inputPaths: [activeAsset.filePath],
        extraSourcePaths: resolvedBgmPath ? [resolvedBgmPath] : [],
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
  }, [activeAsset?.filePath, resolvedBgmPath, desiredOutputPath]);

  const browseBgmFile = async () => {
    const res = await window.ffpgx?.dialog.openFiles({
      title: '选择背景音乐或替换音频文件',
      multiple: false,
      filters: [{ name: '音频文件', extensions: ['mp3', 'aac', 'm4a', 'wav', 'flac', 'ogg', 'opus'] }]
    });
    if (res?.ok && !res.data.canceled && res.data.filePaths[0]) {
      updateAudioProcess({ bgmPath: res.data.filePaths[0], bgmAssetId: null });
    }
  };

  const browseOutputDir = async () => {
    const res = await window.ffpgx?.dialog.openDirectory({
      title: '选择音频输出目录'
    });
    if (res?.ok && !res.data.canceled && res.data.dirPath) {
      updateAudioProcess({ outputDir: res.data.dirPath });
    }
  };

  const needsBgm =
    audioProcess.operation === 'mix-bgm' || audioProcess.operation === 'replace';

  const handleStart = async () => {
    if (!activeAsset || !builtSpec) {
      showToast({ type: 'info', title: '请先从左侧导入或选择媒体文件' });
      return;
    }
    if (needsBgm && !resolvedBgmPath) {
      showToast({ type: 'info', title: '请先选择背景音乐或替换音频文件' });
      return;
    }
    await startJobExecution(builtSpec);
  };

  const isJobRunning =
    isSubmittingJob || activeJob?.status === 'pending' || activeJob?.status === 'running';

  return (
    <aside
      aria-label="音频处理面板"
      className="glass-panel flex w-[356px] shrink-0 flex-col overflow-hidden p-3.5"
    >
      <div className="flex items-center justify-between border-b border-line/[0.07] pb-2.5">
        <div>
          <h2 className="text-[14px] font-bold text-ink">音频处理</h2>
          <p className="text-[11px] text-ink-muted">提取音轨、配乐混音与响度平衡</p>
        </div>
        <span className="glass-chip max-w-[130px] truncate px-2.5 py-0.5 text-[10px] font-medium text-ink">
          {activeAsset ? activeAsset.fileName : '未选素材'}
        </span>
      </div>

      <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5">
        {!activeAsset && (
          <EmptyAssetGuideCard description="导入一段视频或音频素材，即可提取 MP3/WAV、混入背景音乐或一键均衡响度。" />
        )}

        {/* Operation Cards */}
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-ink">
            <AudioLines className="h-3.5 w-3.5" />
            <span>选择处理方式</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {AUDIO_OPERATIONS.map((op) => {
              const active = audioProcess.operation === op.id;
              return (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => updateAudioProcess({ operation: op.id })}
                  className={`rounded-xl border p-2 text-left transition-colors ${
                    active
                      ? 'border-primary bg-surface/80 ring-1 ring-primary/15'
                      : 'border-line/[0.08] bg-surface/55 hover:bg-surface/75'
                  }`}
                >
                  <div className="text-[12px] font-semibold text-ink">{op.label}</div>
                  <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-ink-muted">
                    {op.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dynamic Controls */}
        <div className="space-y-3 border-t border-line/[0.07] pt-3">
          {audioProcess.operation === 'extract' && (
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-3">导出音频格式</div>
              <div className="grid grid-cols-4 gap-1.5">
                {(['mp3', 'aac', 'wav', 'flac'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => updateAudioProcess({ outputFormat: fmt })}
                    className={`rounded-lg border py-1 text-[11px] font-semibold uppercase ${
                      audioProcess.outputFormat === fmt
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

          {needsBgm && (
            <div className="space-y-2.5 rounded-xl border border-line/[0.08] bg-surface/55 p-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-[12px] font-medium text-ink-3">
                  <span>{audioProcess.operation === 'replace' ? '替换音频文件' : '背景音乐素材'}</span>
                  <button
                    type="button"
                    onClick={() => void browseBgmFile()}
                    className="glass-chip pressable flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-ink"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>浏览本地音频</span>
                  </button>
                </div>

                <select
                  aria-label="选择背景音乐"
                  value={audioProcess.bgmAssetId ?? ''}
                  onChange={(e) =>
                    updateAudioProcess({
                      bgmAssetId: e.target.value || null,
                      bgmPath: ''
                    })
                  }
                  className="glass-input w-full px-2.5 py-1.5 text-[12px] text-ink"
                >
                  <option value="">从已导入素材选择音频...</option>
                  {audioAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fileName}
                    </option>
                  ))}
                </select>

                {audioProcess.bgmPath && (
                  <div className="selectable-text mt-1.5 truncate rounded-lg border border-line/[0.08] bg-surface/70 px-2 py-1 font-mono text-[10px] text-ink-3">
                    已选文件：{audioProcess.bgmPath}
                  </div>
                )}
              </div>

              {audioProcess.operation === 'mix-bgm' && (
                <>
                  <PillSwitch
                    label="静音视频原声（仅保留配乐）"
                    checked={audioProcess.muteOriginal}
                    onChange={(checked) => updateAudioProcess({ muteOriginal: checked })}
                  />
                  <StudioSlider
                    label="原声音量"
                    value={Math.round(audioProcess.originalVolume * 100)}
                    min={0}
                    max={200}
                    step={5}
                    displayValue={`${Math.round(audioProcess.originalVolume * 100)}%`}
                    disabled={audioProcess.muteOriginal}
                    onChange={(pct) => updateAudioProcess({ originalVolume: pct / 100 })}
                  />
                  <StudioSlider
                    label="配乐音量"
                    value={Math.round(audioProcess.bgmVolume * 100)}
                    min={0}
                    max={200}
                    step={5}
                    displayValue={`${Math.round(audioProcess.bgmVolume * 100)}%`}
                    onChange={(pct) => updateAudioProcess({ bgmVolume: pct / 100 })}
                  />
                </>
              )}
            </div>
          )}

          {audioProcess.operation !== 'mute' && (
            <>
              <StudioSlider
                label="音量增益 (dB)"
                value={audioProcess.gainDb}
                min={-20}
                max={20}
                step={1}
                displayValue={`${audioProcess.gainDb >= 0 ? '+' : ''}${audioProcess.gainDb} dB`}
                onChange={(val) => updateAudioProcess({ gainDb: val })}
              />

              <PillSwitch
                label="启用响度归一化 (loudnorm)"
                description="遵循 EBU R128 标准平衡整体人声与音乐响度"
                checked={audioProcess.loudnorm}
                onChange={(checked) => updateAudioProcess({ loudnorm: checked })}
              />

              <StudioSlider
                label="片头淡入时长"
                value={audioProcess.fadeInSec}
                min={0}
                max={10}
                step={0.1}
                displayValue={`${audioProcess.fadeInSec.toFixed(1)}s`}
                onChange={(val) => updateAudioProcess({ fadeInSec: val })}
              />

              <StudioSlider
                label="片尾淡出时长"
                value={audioProcess.fadeOutSec}
                min={0}
                max={10}
                step={0.1}
                displayValue={`${audioProcess.fadeOutSec.toFixed(1)}s`}
                onChange={(val) => updateAudioProcess({ fadeOutSec: val })}
              />
            </>
          )}

          {/* Safe Output Preview */}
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
          </div>
        </div>

        <ProfessionalCommandDrawer spec={builtSpec} />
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
          disabled={!activeAsset || isJobRunning || (needsBgm && !resolvedBgmPath)}
          onClick={() => void handleStart()}
          className="pressable w-full rounded-full bg-primary py-2 text-[12px] font-semibold text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isJobRunning ? '正在处理音频...' : '开始音频处理'}
        </button>
      </div>
    </aside>
  );
}
