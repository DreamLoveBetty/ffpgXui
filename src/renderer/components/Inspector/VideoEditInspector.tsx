import { useMemo, useState } from 'react';
import { Crop, FolderOpen, RotateCcw, Sliders } from 'lucide-react';
import {
  DEFAULT_COLOR_ADJUSTMENT,
  DEFAULT_TRANSFORM,
  DEFAULT_WATERMARK,
  useWorkspaceStore
} from '@renderer/stores/useWorkspaceStore';
import {
  AccordionSection,
  PillSwitch,
  SegmentedTabs,
  StudioSlider
} from '@renderer/components/common/StudioControls';

const INSPECTOR_TABS = [
  { id: 'video' as const, label: '画面' },
  { id: 'adjustment' as const, label: '调色' },
  { id: 'audio' as const, label: '音频与水印' }
];

const WATERMARK_POSITIONS = [
  { id: 'top-left' as const, label: '左上' },
  { id: 'top-right' as const, label: '右上' },
  { id: 'bottom-left' as const, label: '左下' },
  { id: 'bottom-right' as const, label: '右下' },
  { id: 'center' as const, label: '居中' }
];

const WATERMARK_COLORS = ['#FFFFFF', '#111827', '#FACC15', '#EF4444', '#3B82F6'];

export function VideoEditInspector() {
  const inspectorTab = useWorkspaceStore((s) => s.inspectorTab);
  const setInspectorTab = useWorkspaceStore((s) => s.setInspectorTab);
  const timeline = useWorkspaceStore((s) => s.timeline);
  const assets = useWorkspaceStore((s) => s.assets);
  const updateClipTransform = useWorkspaceStore((s) => s.updateClipTransform);
  const updateClipColor = useWorkspaceStore((s) => s.updateClipColor);
  const updateClipWatermark = useWorkspaceStore((s) => s.updateClipWatermark);
  const updateClip = useWorkspaceStore((s) => s.updateClip);
  const moveClipTimelineStart = useWorkspaceStore((s) => s.moveClipTimelineStart);
  const resetClipProperties = useWorkspaceStore((s) => s.resetClipProperties);

  const [openTransform, setOpenTransform] = useState(true);
  const [openCrop, setOpenCrop] = useState(false);
  const [openRotate, setOpenRotate] = useState(false);
  const [openSpeed, setOpenSpeed] = useState(true);
  const [openColor, setOpenColor] = useState(true);
  const [openAudioMix, setOpenAudioMix] = useState(true);
  const [openWatermark, setOpenWatermark] = useState(true);

  const selectedClip = useMemo(() => {
    const all = timeline.tracks.flatMap((t) => t.clips);
    if (timeline.selectedClipId) {
      const found = all.find((c) => c.id === timeline.selectedClipId);
      if (found) return found;
    }
    return timeline.tracks[0]?.clips[0] ?? null;
  }, [timeline.tracks, timeline.selectedClipId]);

  const clipAsset = useMemo(
    () => (selectedClip ? assets.find((a) => a.id === selectedClip.mediaId) ?? null : null),
    [assets, selectedClip]
  );

  const sourceW = clipAsset?.summary.width && clipAsset.summary.width > 0 ? clipAsset.summary.width : 1920;
  const sourceH = clipAsset?.summary.height && clipAsset.summary.height > 0 ? clipAsset.summary.height : 1080;

  const transform = selectedClip?.transform ?? DEFAULT_TRANSFORM;
  const color = selectedClip?.color ?? DEFAULT_COLOR_ADJUSTMENT;
  const watermark = selectedClip?.watermark ?? DEFAULT_WATERMARK;
  const speed = selectedClip?.speed ?? 1;
  const volume = selectedClip?.volume ?? 1;
  const muted = selectedClip?.muted ?? false;
  const fadeInSec = selectedClip?.fadeInSec ?? 0;
  const fadeOutSec = selectedClip?.fadeOutSec ?? 0;

  const isDisabled = !selectedClip;
  const isAudioClip = selectedClip?.trackType === 'audio';

  const applyAspectCrop = (ratio: 'source' | '16:9' | '9:16' | '1:1') => {
    if (!selectedClip) return;
    if (ratio === 'source') {
      updateClipTransform(selectedClip.id, { crop: undefined });
      return;
    }

    const targetRatio = ratio === '16:9' ? 16 / 9 : ratio === '9:16' ? 9 / 16 : 1;
    const srcRatio = sourceW / sourceH;
    let cropW = sourceW;
    let cropH = sourceH;

    if (srcRatio > targetRatio) {
      cropH = sourceH;
      cropW = Math.max(2, Math.min(sourceW, Math.round((sourceH * targetRatio) / 2) * 2));
    } else {
      cropW = sourceW;
      cropH = Math.max(2, Math.min(sourceH, Math.round((sourceW / targetRatio) / 2) * 2));
    }

    const x = Math.max(0, Math.floor((sourceW - cropW) / 2));
    const y = Math.max(0, Math.floor((sourceH - cropH) / 2));

    updateClipTransform(selectedClip.id, {
      crop: { x, y, width: cropW, height: cropH }
    });
  };

  const browseWatermarkImage = async () => {
    if (!selectedClip) return;
    const res = await window.ffpgx?.dialog.openFiles({
      title: '选择图片水印 (PNG / JPG / WebP)',
      multiple: false,
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }]
    });
    if (res?.ok && !res.data.canceled && res.data.filePaths[0]) {
      updateClipWatermark(selectedClip.id, {
        enabled: true,
        type: 'image',
        imagePath: res.data.filePaths[0]
      });
    }
  };

  const cropBox = transform.crop;

  return (
    <aside
      aria-label="参数检视器"
      className="glass-panel flex w-[308px] shrink-0 flex-col overflow-hidden p-3.5"
    >
      <SegmentedTabs
        items={INSPECTOR_TABS}
        value={inspectorTab}
        onChange={setInspectorTab}
      />

      {/* Selected Clip Context Bar */}
      <div className="mt-2.5 flex items-center justify-between rounded-xl border border-line/[0.07] bg-surface/55 px-2.5 py-1.5 text-[11px]">
        <span className="truncate font-medium text-ink-3">
          {selectedClip ? `当前片段：${selectedClip.label}` : '导入或选中时间轴片段后调节'}
        </span>
        {selectedClip && (
          <button
            type="button"
            title="重置片段参数"
            onClick={() => resetClipProperties(selectedClip.id)}
            className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-ink-muted hover:bg-fill-2 hover:text-ink"
          >
            <RotateCcw className="h-3 w-3" />
            <span>重置</span>
          </button>
        )}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="mt-2 flex-1 overflow-y-auto pr-0.5">
        {inspectorTab === 'video' && (
          <div>
            <AccordionSection
              title="变换"
              open={openTransform}
              onToggle={() => setOpenTransform((v) => !v)}
              action={<Sliders className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />}
            >
              <StudioSlider
                label="缩放"
                value={Math.round(transform.scale * 100)}
                min={25}
                max={200}
                step={1}
                displayValue={`${Math.round(transform.scale * 100)}%`}
                disabled={isDisabled || isAudioClip}
                onChange={(pct) =>
                  selectedClip &&
                  updateClipTransform(selectedClip.id, { scale: Number((pct / 100).toFixed(2)) })
                }
              />

              <PillSwitch
                label="等比缩放"
                checked={transform.uniformScale}
                disabled={isDisabled || isAudioClip}
                onChange={(checked) =>
                  selectedClip &&
                  updateClipTransform(selectedClip.id, { uniformScale: checked })
                }
              />

              {!transform.uniformScale && (
                <div className="space-y-2.5 rounded-xl border border-line/[0.08] bg-surface/55 p-2.5">
                  <StudioSlider
                    label="水平缩放"
                    value={Math.round(transform.scaleX * 100)}
                    min={25}
                    max={200}
                    step={1}
                    displayValue={`${Math.round(transform.scaleX * 100)}%`}
                    disabled={isDisabled || isAudioClip}
                    onChange={(pct) =>
                      selectedClip &&
                      updateClipTransform(selectedClip.id, { scaleX: Number((pct / 100).toFixed(2)) })
                    }
                  />
                  <StudioSlider
                    label="垂直缩放"
                    value={Math.round(transform.scaleY * 100)}
                    min={25}
                    max={200}
                    step={1}
                    displayValue={`${Math.round(transform.scaleY * 100)}%`}
                    disabled={isDisabled || isAudioClip}
                    onChange={(pct) =>
                      selectedClip &&
                      updateClipTransform(selectedClip.id, { scaleY: Number((pct / 100).toFixed(2)) })
                    }
                  />
                </div>
              )}
            </AccordionSection>

            <AccordionSection
              title="画面裁切"
              open={openCrop}
              onToggle={() => setOpenCrop((v) => !v)}
              action={<Crop className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />}
            >
              <div className="grid grid-cols-4 gap-1">
                {(['source', '16:9', '9:16', '1:1'] as const).map((ratio) => {
                  const isOrig = ratio === 'source' && !cropBox;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      disabled={isDisabled || isAudioClip}
                      onClick={() => applyAspectCrop(ratio)}
                      className={`rounded-lg border py-1 text-[11px] font-medium disabled:opacity-50 ${
                        isOrig
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                      }`}
                    >
                      {ratio === 'source' ? '原比例' : ratio}
                    </button>
                  );
                })}
              </div>

              {cropBox && (
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-line/[0.07] bg-surface/55 p-2.5 text-[11px]">
                  <label className="space-y-1">
                    <span className="text-ink-muted">X 起点 (px)</span>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, sourceW - 2)}
                      value={Math.round(cropBox.x)}
                      onChange={(e) =>
                        selectedClip &&
                        updateClipTransform(selectedClip.id, {
                          crop: { ...cropBox, x: Math.max(0, Number(e.target.value) || 0) }
                        })
                      }
                      className="glass-input w-full rounded-lg px-2 py-1 text-[11px] tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-ink-muted">Y 起点 (px)</span>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, sourceH - 2)}
                      value={Math.round(cropBox.y)}
                      onChange={(e) =>
                        selectedClip &&
                        updateClipTransform(selectedClip.id, {
                          crop: { ...cropBox, y: Math.max(0, Number(e.target.value) || 0) }
                        })
                      }
                      className="glass-input w-full rounded-lg px-2 py-1 text-[11px] tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-ink-muted">宽度 (px)</span>
                    <input
                      type="number"
                      min={16}
                      max={sourceW}
                      value={Math.round(cropBox.width)}
                      onChange={(e) =>
                        selectedClip &&
                        updateClipTransform(selectedClip.id, {
                          crop: {
                            ...cropBox,
                            width: Math.max(16, Math.min(sourceW, Number(e.target.value) || 16))
                          }
                        })
                      }
                      className="glass-input w-full rounded-lg px-2 py-1 text-[11px] tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-ink-muted">高度 (px)</span>
                    <input
                      type="number"
                      min={16}
                      max={sourceH}
                      value={Math.round(cropBox.height)}
                      onChange={(e) =>
                        selectedClip &&
                        updateClipTransform(selectedClip.id, {
                          crop: {
                            ...cropBox,
                            height: Math.max(16, Math.min(sourceH, Number(e.target.value) || 16))
                          }
                        })
                      }
                      className="glass-input w-full rounded-lg px-2 py-1 text-[11px] tabular-nums"
                    />
                  </label>
                </div>
              )}
            </AccordionSection>

            <AccordionSection
              title="旋转与翻转"
              open={openRotate}
              onToggle={() => setOpenRotate((v) => !v)}
            >
              <div>
                <div className="mb-1.5 text-[12px] font-medium text-ink-3">画面旋转</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([0, 90, 180, 270] as const).map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      disabled={isDisabled || isAudioClip}
                      onClick={() =>
                        selectedClip &&
                        updateClipTransform(selectedClip.id, { rotationDeg: deg })
                      }
                      className={`rounded-lg border py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        transform.rotationDeg === deg
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>
              <PillSwitch
                label="水平镜像翻转"
                checked={transform.flipH}
                disabled={isDisabled || isAudioClip}
                onChange={(checked) =>
                  selectedClip && updateClipTransform(selectedClip.id, { flipH: checked })
                }
              />
              <PillSwitch
                label="垂直镜像翻转"
                checked={transform.flipV}
                disabled={isDisabled || isAudioClip}
                onChange={(checked) =>
                  selectedClip && updateClipTransform(selectedClip.id, { flipV: checked })
                }
              />
            </AccordionSection>

            <AccordionSection
              title="倍速"
              open={openSpeed}
              onToggle={() => setOpenSpeed((v) => !v)}
            >
              <StudioSlider
                label="播放速度"
                value={Number(speed.toFixed(2))}
                min={0.5}
                max={2}
                step={0.05}
                displayValue={`${speed.toFixed(2)}x`}
                disabled={isDisabled}
                onChange={(val) =>
                  selectedClip &&
                  updateClip(selectedClip.id, (c) => ({ ...c, speed: val }))
                }
              />
              <div className="flex flex-wrap gap-1.5">
                {[0.5, 1, 1.5, 2].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={isDisabled}
                    onClick={() =>
                      selectedClip &&
                      updateClip(selectedClip.id, (c) => ({ ...c, speed: preset }))
                    }
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums disabled:opacity-50 ${
                      Math.abs(speed - preset) < 0.02
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-line/[0.08] bg-surface/55 text-ink-3 hover:bg-surface/80'
                    }`}
                  >
                    {preset}x
                  </button>
                ))}
              </div>
            </AccordionSection>
          </div>
        )}

        {inspectorTab === 'adjustment' && (
          <div>
            <AccordionSection
              title="基础调色"
              open={openColor}
              onToggle={() => setOpenColor((v) => !v)}
              action={
                selectedClip && (
                  <button
                    type="button"
                    onClick={() =>
                      updateClipColor(selectedClip.id, { ...DEFAULT_COLOR_ADJUSTMENT })
                    }
                    className="text-[11px] font-medium text-ink-muted hover:text-ink"
                  >
                    还原
                  </button>
                )
              }
            >
              <StudioSlider
                label="亮度"
                value={Math.round(color.brightness * 100)}
                min={-50}
                max={50}
                step={1}
                displayValue={`${color.brightness >= 0 ? '+' : ''}${Math.round(color.brightness * 100)}%`}
                disabled={isDisabled || isAudioClip}
                onChange={(val) =>
                  selectedClip &&
                  updateClipColor(selectedClip.id, { brightness: Number((val / 100).toFixed(2)) })
                }
              />
              <StudioSlider
                label="对比度"
                value={Math.round(color.contrast * 100)}
                min={50}
                max={200}
                step={1}
                displayValue={`${Math.round(color.contrast * 100)}%`}
                disabled={isDisabled || isAudioClip}
                onChange={(val) =>
                  selectedClip &&
                  updateClipColor(selectedClip.id, { contrast: Number((val / 100).toFixed(2)) })
                }
              />
              <StudioSlider
                label="饱和度"
                value={Math.round(color.saturation * 100)}
                min={0}
                max={200}
                step={1}
                displayValue={`${Math.round(color.saturation * 100)}%`}
                disabled={isDisabled || isAudioClip}
                onChange={(val) =>
                  selectedClip &&
                  updateClipColor(selectedClip.id, { saturation: Number((val / 100).toFixed(2)) })
                }
              />
            </AccordionSection>
          </div>
        )}

        {inspectorTab === 'audio' && (
          <div>
            <AccordionSection
              title="音量与淡入淡出"
              open={openAudioMix}
              onToggle={() => setOpenAudioMix((v) => !v)}
            >
              <StudioSlider
                label="片段音量"
                value={Math.round(volume * 100)}
                min={0}
                max={200}
                step={5}
                displayValue={`${Math.round(volume * 100)}%`}
                disabled={isDisabled || muted}
                onChange={(pct) =>
                  selectedClip &&
                  updateClip(selectedClip.id, (c) => ({ ...c, volume: pct / 100 }))
                }
              />
              <PillSwitch
                label="静音当前片段"
                checked={muted}
                disabled={isDisabled}
                onChange={(checked) =>
                  selectedClip &&
                  updateClip(selectedClip.id, (c) => ({ ...c, muted: checked }))
                }
              />
              <StudioSlider
                label="音频淡入"
                value={fadeInSec}
                min={0}
                max={5}
                step={0.1}
                displayValue={`${fadeInSec.toFixed(1)}s`}
                disabled={isDisabled}
                onChange={(val) =>
                  selectedClip &&
                  updateClip(selectedClip.id, (c) => ({ ...c, fadeInSec: val }))
                }
              />
              <StudioSlider
                label="音频淡出"
                value={fadeOutSec}
                min={0}
                max={5}
                step={0.1}
                displayValue={`${fadeOutSec.toFixed(1)}s`}
                disabled={isDisabled}
                onChange={(val) =>
                  selectedClip &&
                  updateClip(selectedClip.id, (c) => ({ ...c, fadeOutSec: val }))
                }
              />

              {isAudioClip && selectedClip && (
                <StudioSlider
                  label="音轨起始偏移"
                  value={selectedClip.timelineStartSec}
                  min={0}
                  max={Math.max(30, timeline.durationSec + 10)}
                  step={0.1}
                  displayValue={`${selectedClip.timelineStartSec.toFixed(1)}s`}
                  onChange={(val) => moveClipTimelineStart(selectedClip.id, val)}
                />
              )}
            </AccordionSection>

            <AccordionSection
              title="画面水印"
              open={openWatermark}
              onToggle={() => setOpenWatermark((v) => !v)}
            >
              <PillSwitch
                label="启用画面水印"
                checked={watermark.enabled}
                disabled={isDisabled || isAudioClip}
                onChange={(checked) =>
                  selectedClip && updateClipWatermark(selectedClip.id, { enabled: checked })
                }
              />

              {watermark.enabled && !isAudioClip && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        selectedClip && updateClipWatermark(selectedClip.id, { type: 'text' })
                      }
                      className={`rounded-lg border py-1 text-[11px] font-medium ${
                        watermark.type === 'text'
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line/[0.08] bg-surface/55 text-ink-3'
                      }`}
                    >
                      文字水印
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        selectedClip && updateClipWatermark(selectedClip.id, { type: 'image' })
                      }
                      className={`rounded-lg border py-1 text-[11px] font-medium ${
                        watermark.type === 'image'
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line/[0.08] bg-surface/55 text-ink-3'
                      }`}
                    >
                      图片水印
                    </button>
                  </div>

                  {watermark.type === 'text' ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        aria-label="水印文字"
                        value={watermark.text ?? ''}
                        onChange={(e) =>
                          selectedClip &&
                          updateClipWatermark(selectedClip.id, { text: e.target.value })
                        }
                        placeholder="输入水印文字"
                        className="glass-input w-full rounded-lg px-2.5 py-1.5 text-[12px] text-ink"
                      />

                      <StudioSlider
                        label="文字字号"
                        value={watermark.fontSize ?? 24}
                        min={12}
                        max={64}
                        step={2}
                        displayValue={`${watermark.fontSize ?? 24}px`}
                        onChange={(val) =>
                          selectedClip &&
                          updateClipWatermark(selectedClip.id, { fontSize: val })
                        }
                      />

                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-ink-3">
                          <span>文字颜色</span>
                          <span className="font-mono text-[10px] text-ink-muted">
                            {watermark.fontColor ?? '#FFFFFF'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {WATERMARK_COLORS.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              aria-label={`水印颜色 ${hex}`}
                              onClick={() =>
                                selectedClip &&
                                updateClipWatermark(selectedClip.id, { fontColor: hex })
                              }
                              style={{ backgroundColor: hex }}
                              className={`h-6 w-6 rounded-full border ${
                                (watermark.fontColor ?? '#FFFFFF').toUpperCase() === hex
                                  ? 'ring-2 ring-primary ring-offset-1 ring-offset-surface border-primary'
                                  : 'border-line-strong'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          readOnly
                          value={watermark.imagePath ?? ''}
                          placeholder="未选择水印图片"
                          className="glass-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-[11px] text-ink-2"
                        />
                        <button
                          type="button"
                          onClick={() => void browseWatermarkImage()}
                          className="glass-chip pressable flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-surface/90"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span>选择图片</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <StudioSlider
                    label="水印透明度"
                    value={Math.round(watermark.opacity * 100)}
                    min={10}
                    max={100}
                    step={5}
                    displayValue={`${Math.round(watermark.opacity * 100)}%`}
                    onChange={(pct) =>
                      selectedClip &&
                      updateClipWatermark(selectedClip.id, { opacity: pct / 100 })
                    }
                  />

                  <div>
                    <div className="mb-1.5 text-[12px] font-medium text-ink-3">水印位置</div>
                    <div className="grid grid-cols-5 gap-1">
                      {WATERMARK_POSITIONS.map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          onClick={() =>
                            selectedClip &&
                            updateClipWatermark(selectedClip.id, { position: pos.id })
                          }
                          className={`rounded-md border py-1 text-[10px] font-medium ${
                            watermark.position === pos.id
                              ? 'border-primary bg-primary text-on-primary'
                              : 'border-line/[0.08] bg-surface/55 text-ink-3'
                          }`}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </AccordionSection>
          </div>
        )}
      </div>
    </aside>
  );
}
