import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  Music,
  Plus,
  Scissors,
  Trash2,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { TrackClip } from '@shared/types';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import {
  formatCentisecondTimecode,
  formatTimecode,
  parseTimecodeInput
} from '@renderer/utils/formatters';

function buildDeterministicWaveform(seedText: string, bars = 64): number[] {
  let seed = 0;
  for (let i = 0; i < seedText.length; i += 1) {
    seed = (seed * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  const result: number[] = [];
  for (let i = 0; i < bars; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const val = 0.2 + ((seed % 80) / 100);
    result.push(Number(val.toFixed(2)));
  }
  return result;
}

interface WaveformBarsProps {
  peaks?: number[];
  seedText: string;
}

function WaveformSvg({ peaks, seedText }: WaveformBarsProps) {
  const bars = useMemo(() => {
    const source = peaks && peaks.length > 0 ? peaks : buildDeterministicWaveform(seedText, 64);
    const maxPeak = Math.max(0.05, ...source.map((p) => Math.abs(p)));
    const targetCount = 56;
    const normalized: number[] = [];
    for (let i = 0; i < targetCount; i += 1) {
      const idx = Math.floor((i / targetCount) * source.length);
      const raw = Math.abs(source[idx] ?? 0.25) / maxPeak;
      normalized.push(Math.max(0.14, Math.min(1, raw)));
    }
    return normalized;
  }, [peaks, seedText]);

  return (
    <svg
      viewBox="0 0 280 20"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="h-4 w-full"
    >
      {bars.map((amp, i) => {
        const h = Math.max(2.5, amp * 18);
        const y = 20 - h;
        return (
          <rect
            key={i}
            x={i * 5 + 0.5}
            y={y}
            width={2.6}
            height={h}
            rx={1.2}
            fill="rgba(255, 255, 255, 0.72)"
          />
        );
      })}
    </svg>
  );
}

export function TimelinePanel() {
  const timeline = useWorkspaceStore((s) => s.timeline);
  const assets = useWorkspaceStore((s) => s.assets);
  const assetThumbnails = useWorkspaceStore((s) => s.assetThumbnails);
  const assetWaveforms = useWorkspaceStore((s) => s.assetWaveforms);

  const selectClip = useWorkspaceStore((s) => s.selectClip);
  const setPlayhead = useWorkspaceStore((s) => s.setPlayhead);
  const setTimelineZoom = useWorkspaceStore((s) => s.setTimelineZoom);
  const splitSelectedClipAtPlayhead = useWorkspaceStore((s) => s.splitSelectedClipAtPlayhead);
  const duplicateSelectedClip = useWorkspaceStore((s) => s.duplicateSelectedClip);
  const deleteSelectedClip = useWorkspaceStore((s) => s.deleteSelectedClip);
  const moveSelectedClip = useWorkspaceStore((s) => s.moveSelectedClip);
  const moveClipTimelineStart = useWorkspaceStore((s) => s.moveClipTimelineStart);
  const toggleTrackMute = useWorkspaceStore((s) => s.toggleTrackMute);
  const trimClipEdge = useWorkspaceStore((s) => s.trimClipEdge);
  const setClipTrimRange = useWorkspaceStore((s) => s.setClipTrimRange);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const addMediaToTimeline = useWorkspaceStore((s) => s.addMediaToTimeline);
  const openImportDialog = useWorkspaceStore((s) => s.openImportDialog);

  const [showAudioPicker, setShowAudioPicker] = useState(false);
  const [trimStartInput, setTrimStartInput] = useState('');
  const [trimEndInput, setTrimEndInput] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollViewport, setScrollViewport] = useState({ scrollLeft: 0, width: 1400 });

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const syncViewport = () => {
      setScrollViewport({
        scrollLeft: el.scrollLeft,
        width: el.clientWidth || 1400
      });
    };
    syncViewport();
    el.addEventListener('scroll', syncViewport, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncViewport);
      ro.observe(el);
    } else {
      window.addEventListener('resize', syncViewport);
    }
    return () => {
      el.removeEventListener('scroll', syncViewport);
      if (ro) {
        ro.disconnect();
      } else {
        window.removeEventListener('resize', syncViewport);
      }
    };
  }, []);

  const displayDurationSec = Math.max(timeline.durationSec + 2, 15);
  const basePxPerSec = 136;
  const pxPerSec = basePxPerSec * timeline.zoomLevel;
  const totalCanvasWidth = Math.max(760, Math.ceil(displayDurationSec * pxPerSec) + 120);
  const totalHalfTicks = Math.ceil(displayDurationSec * 2);

  const visibleHalfTicks = useMemo(() => {
    let minHalf = 0;
    let maxHalf = totalHalfTicks;
    if (totalHalfTicks > 300) {
      const bufferPx = 300;
      const startPx = Math.max(0, scrollViewport.scrollLeft - bufferPx);
      const endPx = scrollViewport.scrollLeft + scrollViewport.width + bufferPx;
      minHalf = Math.max(0, Math.floor((startPx / pxPerSec) * 2));
      maxHalf = Math.min(totalHalfTicks, Math.ceil((endPx / pxPerSec) * 2));
    }
    const list: number[] = [];
    for (let half = minHalf; half <= maxHalf; half += 1) {
      list.push(half);
    }
    return list;
  }, [totalHalfTicks, scrollViewport.scrollLeft, scrollViewport.width, pxPerSec]);

  const scrubFromClientX = (clientX: number, targetEl: HTMLElement) => {
    const rect = targetEl.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    const nextSec = x / pxPerSec;
    setPlayhead(nextSec);
  };

  const handleRulerMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const targetEl = event.currentTarget;
    scrubFromClientX(event.clientX, targetEl);

    const onMove = (moveEvent: globalThis.MouseEvent) => {
      scrubFromClientX(moveEvent.clientX, targetEl);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startHandleTrim = (
    event: MouseEvent<HTMLButtonElement>,
    clip: TrackClip,
    edge: 'start' | 'end'
  ) => {
    event.stopPropagation();
    const startX = event.clientX;
    let lastDeltaSec = 0;

    const onMove = (moveEvent: globalThis.MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      const deltaSec = dx / pxPerSec;
      const stepDelta = deltaSec - lastDeltaSec;
      if (Math.abs(stepDelta) >= 0.05) {
        trimClipEdge(clip.id, edge, stepDelta);
        lastDeltaSec = deltaSec;
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startAudioOffsetDrag = (event: MouseEvent<HTMLDivElement>, clip: TrackClip) => {
    if (event.button !== 0) return;
    selectClip(clip.id);
    const startX = event.clientX;
    const initialStartSec = clip.timelineStartSec;

    const onMove = (moveEvent: globalThis.MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      if (Math.abs(dx) < 3) return;
      const nextStart = Math.max(0, initialStartSec + dx / pxPerSec);
      moveClipTimelineStart(clip.id, nextStart);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const v1Track = timeline.tracks.find((t) => t.id === 'v1');
  const a1Track = timeline.tracks.find((t) => t.id === 'a1');
  const a2Track = timeline.tracks.find((t) => t.id === 'a2');

  const selectedClipInfo = useMemo(() => {
    if (!timeline.selectedClipId) return null;
    for (const track of timeline.tracks) {
      const idx = track.clips.findIndex((c) => c.id === timeline.selectedClipId);
      if (idx >= 0) {
        return {
          track,
          clip: track.clips[idx]!,
          canMoveLeft: idx > 0,
          canMoveRight: idx < track.clips.length - 1
        };
      }
    }
    return null;
  }, [timeline.tracks, timeline.selectedClipId]);

  useEffect(() => {
    if (!selectedClipInfo) {
      setTrimStartInput('');
      setTrimEndInput('');
      return;
    }
    setTrimStartInput(formatCentisecondTimecode(selectedClipInfo.clip.sourceInSec));
    setTrimEndInput(formatCentisecondTimecode(selectedClipInfo.clip.sourceOutSec));
  }, [
    selectedClipInfo?.clip.id,
    selectedClipInfo?.clip.sourceInSec,
    selectedClipInfo?.clip.sourceOutSec
  ]);

  const resetTrimDrafts = () => {
    if (!selectedClipInfo) {
      setTrimStartInput('');
      setTrimEndInput('');
      return;
    }
    setTrimStartInput(formatCentisecondTimecode(selectedClipInfo.clip.sourceInSec));
    setTrimEndInput(formatCentisecondTimecode(selectedClipInfo.clip.sourceOutSec));
  };

  const applyTimeRangeTrim = () => {
    if (!selectedClipInfo) return;
    const startSec = parseTimecodeInput(trimStartInput);
    const endSec = parseTimecodeInput(trimEndInput);
    if (startSec === null || endSec === null) {
      showToast({
        type: 'error',
        title: '时间格式无效',
        detail: '请输入如 00:00:50、00:01:00 或秒数（如 1.5）'
      });
      return;
    }
    const ok = setClipTrimRange(selectedClipInfo.clip.id, startSec, endSec);
    if (ok) {
      const updated = useWorkspaceStore
        .getState()
        .timeline.tracks.flatMap((t) => t.clips)
        .find((c) => c.id === selectedClipInfo.clip.id);
      if (updated) {
        setTrimStartInput(formatCentisecondTimecode(updated.sourceInSec));
        setTrimEndInput(formatCentisecondTimecode(updated.sourceOutSec));
      }
    }
  };

  const audioAssets = useMemo(
    () => assets.filter((a) => a.mediaKind === 'audio' || a.summary.hasAudio),
    [assets]
  );

  const getClipWidth = (clip: TrackClip) => {
    const dur = Math.max(0.2, (clip.sourceOutSec - clip.sourceInSec) / Math.max(0.25, clip.speed));
    return Math.max(54, dur * pxPerSec);
  };

  const getClipLeft = (clip: TrackClip) => clip.timelineStartSec * pxPerSec;
  const playheadLeftPx = timeline.playheadSec * pxPerSec;

  const renderAudioTrackClips = (
    trackClips: TrackClip[],
    trackMuted: boolean,
    colorClass: string,
    hoverClass: string
  ) =>
    trackClips.map((clip) => {
      const isSelected = timeline.selectedClipId === clip.id;
      const widthPx = getClipWidth(clip);
      const leftPx = getClipLeft(clip);
      const waveform = assetWaveforms[clip.mediaId];
      const isDimmed = trackMuted || clip.muted;

      return (
        <div
          key={clip.id}
          role="button"
          tabIndex={0}
          onMouseDown={(e) => startAudioOffsetDrag(e, clip)}
          onClick={() => selectClip(clip.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') selectClip(clip.id);
          }}
          style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
          title={`${clip.label}（可左右拖动调整起止偏移，当前偏移 ${clip.timelineStartSec.toFixed(1)}s）`}
          className={`absolute top-0 flex h-[38px] cursor-grab items-stretch overflow-hidden rounded-xl text-white shadow-sm active:cursor-grabbing ${colorClass} ${
            isSelected ? 'z-10 ring-2 ring-primary ring-offset-1 ring-offset-surface' : hoverClass
          } ${isDimmed ? 'opacity-50' : ''}`}
        >
          {isSelected && (
            <button
              type="button"
              aria-label={`裁切音频起点 ${clip.label}`}
              onMouseDown={(e) => startHandleTrim(e, clip, 'start')}
              className="flex w-3.5 shrink-0 cursor-ew-resize items-center justify-center bg-black/35 text-white hover:bg-black/55"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>
          )}

          <div className="flex min-w-0 flex-1 flex-col justify-between px-2 py-1">
            <div className="flex items-center justify-between gap-1 text-[11px] font-medium leading-none">
              <div className="flex min-w-0 items-center gap-1">
                <Music className="h-3 w-3 shrink-0 opacity-90" />
                <span className="truncate">{clip.label}</span>
              </div>
              {clip.timelineStartSec > 0.05 && (
                <span className="shrink-0 rounded bg-black/25 px-1 py-0.5 text-[9px] tabular-nums">
                  +{clip.timelineStartSec.toFixed(1)}s
                </span>
              )}
            </div>
            <WaveformSvg peaks={waveform?.peaks} seedText={clip.id + clip.label} />
          </div>

          {isSelected && (
            <button
              type="button"
              aria-label={`裁切音频终点 ${clip.label}`}
              onMouseDown={(e) => startHandleTrim(e, clip, 'end')}
              className="flex w-3.5 shrink-0 cursor-ew-resize items-center justify-center bg-black/35 text-white hover:bg-black/55"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          )}
        </div>
      );
    });

  return (
    <section aria-label="多轨时间轴" className="flex h-[252px] shrink-0 flex-col gap-2">
      {/* Top Timeline Toolbar matching Figure 1 */}
      <div className="glass-panel relative flex h-10 shrink-0 items-center justify-between !rounded-[16px] px-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="删除选中片段"
            title="删除选中片段"
            disabled={!timeline.selectedClipId}
            onClick={deleteSelectedClip}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 hover:bg-fill hover:text-ink disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="在播放头位置分割片段"
            title="分割片段（剪刀）"
            disabled={!timeline.selectedClipId}
            onClick={splitSelectedClipAtPlayhead}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 hover:bg-fill hover:text-ink disabled:opacity-40"
          >
            <Scissors className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="复制选中片段"
            title="复制片段"
            disabled={!timeline.selectedClipId}
            onClick={duplicateSelectedClip}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 hover:bg-fill hover:text-ink disabled:opacity-40"
          >
            <Copy className="h-4 w-4" />
          </button>

          <div className="mx-1 h-4 w-px bg-fill-2" />

          <button
            type="button"
            aria-label="片段左移排序"
            title="向前调整片段顺序"
            disabled={!selectedClipInfo?.canMoveLeft}
            onClick={() => moveSelectedClip('left')}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 hover:bg-fill hover:text-ink disabled:opacity-35"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="片段右移排序"
            title="向后调整片段顺序"
            disabled={!selectedClipInfo?.canMoveRight}
            onClick={() => moveSelectedClip('right')}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 hover:bg-fill hover:text-ink disabled:opacity-35"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>

          <span className="glass-chip ml-2 shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted">
            总时长 {formatTimecode(timeline.durationSec)}
          </span>

          <div className="mx-1 h-4 w-px shrink-0 bg-fill-2" />

          <div className="flex shrink-0 items-center gap-1">
            <span className="text-[11px] font-medium text-ink-muted">开始</span>
            <input
              type="text"
              aria-label="剪切开始时间"
              placeholder="00:00:00"
              title="输入剪切开始时间（如 00:00:50 或 1.5）"
              disabled={!selectedClipInfo}
              value={trimStartInput}
              onChange={(e) => setTrimStartInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyTimeRangeTrim();
                if (e.key === 'Escape') resetTrimDrafts();
              }}
              className="glass-input h-7 w-[76px] rounded-lg px-1.5 text-center font-mono text-[11px] tabular-nums text-ink disabled:opacity-45"
            />
            <span className="text-[11px] text-ink-subtle">–</span>
            <span className="text-[11px] font-medium text-ink-muted">结束</span>
            <input
              type="text"
              aria-label="剪切结束时间"
              placeholder="00:00:00"
              title="输入剪切结束时间（如 00:02:50 或 2.5）"
              disabled={!selectedClipInfo}
              value={trimEndInput}
              onChange={(e) => setTrimEndInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyTimeRangeTrim();
                if (e.key === 'Escape') resetTrimDrafts();
              }}
              className="glass-input h-7 w-[76px] rounded-lg px-1.5 text-center font-mono text-[11px] tabular-nums text-ink disabled:opacity-45"
            />
            <button
              type="button"
              aria-label="按输入时间剪切"
              title="按输入的起止时间剪切选中片段"
              disabled={!selectedClipInfo}
              onClick={applyTimeRangeTrim}
              className="pressable h-7 shrink-0 rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-on-primary hover:bg-primary-hover disabled:opacity-40"
            >
              剪切
            </button>
          </div>
        </div>

        {/* Right Audio Add + Zoom Controls */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowAudioPicker((v) => !v)}
              className="glass-chip pressable flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:bg-surface/90 hover:text-ink"
            >
              <Plus className="h-3 w-3" />
              <span>添加音轨</span>
            </button>

            {showAudioPicker && (
              <div className="glass-panel-strong absolute bottom-9 right-0 z-30 w-52 rounded-xl p-1.5">
                <div className="px-2 py-1 text-[10px] font-semibold text-ink-muted">
                  选择音频加入 A2 配乐轨
                </div>
                {audioAssets.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowAudioPicker(false);
                      void openImportDialog();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-ink hover:bg-fill"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>导入音频文件...</span>
                  </button>
                ) : (
                  audioAssets.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        addMediaToTimeline(a, 'a2', { focus: false });
                        setShowAudioPicker(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-ink-2 hover:bg-fill"
                    >
                      <Music className="h-3.5 w-3.5 shrink-0 text-[#EA580C]" />
                      <span className="truncate">{a.fileName}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-label="缩小时间轴"
            onClick={() => setTimelineZoom(timeline.zoomLevel - 0.25)}
            className="pressable flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-fill hover:text-ink"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <input
            type="range"
            aria-label="时间轴缩放"
            min={0.4}
            max={4}
            step={0.1}
            value={timeline.zoomLevel}
            onChange={(e) => setTimelineZoom(Number(e.target.value))}
            className="studio-slider w-24"
            style={{
              background: `linear-gradient(to right, rgb(var(--c-primary)) 0%, rgb(var(--c-primary)) ${
                ((timeline.zoomLevel - 0.4) / 3.6) * 100
              }%, rgb(var(--c-line) / 0.12) ${((timeline.zoomLevel - 0.4) / 3.6) * 100}%, rgb(var(--c-line) / 0.12) 100%)`
            }}
          />
          <button
            type="button"
            aria-label="放大时间轴"
            onClick={() => setTimelineZoom(timeline.zoomLevel + 0.25)}
            className="pressable flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-fill hover:text-ink"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Multi-Track Canvas Card */}
      <div className="glass-panel relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Track Labels & Mute Controls */}
        <div className="flex w-14 shrink-0 flex-col border-r border-line/[0.07] bg-surface/45 pt-7">
          {[
            { track: v1Track, label: 'V1', color: 'text-ink', heightClass: 'h-[54px]' },
            { track: a1Track, label: 'A1', color: 'text-[#2563EB]', heightClass: 'h-[42px]' },
            { track: a2Track, label: 'A2', color: 'text-[#EA580C]', heightClass: 'h-[42px]' }
          ].map(({ track, label, color, heightClass }) => (
            <div
              key={label}
              className={`flex ${heightClass} items-center justify-center gap-1 px-1`}
            >
              <span className={`text-[10px] font-bold ${color}`}>{label}</span>
              {track && (
                <button
                  type="button"
                  aria-label={`${track.muted ? '取消静音' : '静音'} ${label}`}
                  title={track.muted ? `取消静音 ${label}` : `静音 ${label}`}
                  onClick={() => toggleTrackMute(track.id)}
                  className={`rounded p-0.5 transition-colors ${
                    track.muted
                      ? 'bg-rose-100 text-rose-600'
                      : 'text-ink-subtle hover:bg-fill-2 hover:text-ink'
                  }`}
                >
                  {track.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Scrollable Ruler + Tracks */}
        <div ref={scrollContainerRef} className="relative flex-1 overflow-x-auto overflow-y-hidden">
          <div style={{ width: `${totalCanvasWidth}px` }} className="relative flex h-full flex-col px-8">
            {/* Time Ruler */}
            <div
              role="slider"
              aria-label="时间标尺"
              aria-valuemin={0}
              aria-valuemax={displayDurationSec}
              aria-valuenow={timeline.playheadSec}
              tabIndex={0}
              onMouseDown={handleRulerMouseDown}
              className="relative h-7 shrink-0 cursor-pointer border-b border-line/[0.07]"
            >
              {visibleHalfTicks.map((half) => {
                const sec = half * 0.5;
                const isWholeSecond = half % 2 === 0;
                const showLabel =
                  pxPerSec >= 116 ? true : pxPerSec >= 60 ? isWholeSecond : half % 4 === 0;
                const left = sec * pxPerSec;
                return (
                  <div
                    key={half}
                    style={{ left: `${left}px` }}
                    className="pointer-events-none absolute bottom-0 top-0 flex flex-col justify-end"
                  >
                    {showLabel &&
                      (isWholeSecond ? (
                        <span className="glass-chip mb-1 -translate-x-1/2 rounded px-1 py-0.5 text-[10px] font-medium tabular-nums text-ink-2">
                          {formatCentisecondTimecode(sec)}
                        </span>
                      ) : (
                        <span className="mb-1 -translate-x-1/2 text-[9.5px] font-medium tabular-nums text-ink-muted">
                          {formatCentisecondTimecode(sec)}
                        </span>
                      ))}
                    <div
                      className={
                        isWholeSecond ? 'h-2 w-px bg-line-strong' : 'h-1.5 w-px bg-line/20'
                      }
                    />
                  </div>
                );
              })}
            </div>

            {/* Playhead Pin + Vertical Line */}
            <div
              style={{ left: `${playheadLeftPx + 32}px` }}
              className="pointer-events-none absolute bottom-1 top-0.5 z-20 -translate-x-1/2"
            >
              <div className="mx-auto h-2.5 w-2.5 rounded-t-sm bg-primary [clip-path:polygon(0%_0%,100%_0%,100%_55%,50%_100%,0%_55%)]" />
              <div className="mx-auto h-[calc(100%-10px)] w-[1.5px] bg-primary" />
            </div>

            {/* V1 Video Filmstrip Track */}
            <div className="relative mt-2 h-[48px] shrink-0">
              {(!v1Track || v1Track.clips.length === 0) && (
                <div className="flex h-full items-center rounded-xl border border-dashed border-line/10 bg-surface/40 px-3 text-[11px] text-ink-muted">
                  V1 视频胶片轨 · 点击左侧视频素材即可加入并预览
                </div>
              )}
              {v1Track?.clips.map((clip) => {
                const isSelected = timeline.selectedClipId === clip.id;
                const widthPx = getClipWidth(clip);
                const leftPx = getClipLeft(clip);
                const strip = assetThumbnails[clip.mediaId];
                const asset = assets.find((a) => a.id === clip.mediaId);
                const tileCount = Math.max(2, Math.min(10, Math.ceil(widthPx / 64)));
                const frames = strip?.frames ?? [];

                return (
                  <div
                    key={clip.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => selectClip(clip.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') selectClip(clip.id);
                    }}
                    style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                    className={`group absolute top-0 flex h-[48px] cursor-pointer items-stretch overflow-hidden rounded-xl bg-[#18181B] transition-shadow ${
                      isSelected
                        ? 'z-10 border-2 border-primary ring-2 ring-primary/15'
                        : 'border border-line-strong hover:border-line-stronger'
                    } ${v1Track.muted ? 'opacity-65' : ''}`}
                  >
                    {isSelected && (
                      <button
                        type="button"
                        aria-label="裁切片段起点"
                        onMouseDown={(e) => startHandleTrim(e, clip, 'start')}
                        className="flex w-5 shrink-0 cursor-ew-resize items-center justify-center bg-primary text-on-primary"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <div className="relative flex flex-1 overflow-hidden">
                      {frames.length > 0 ? (
                        Array.from({ length: tileCount }).map((_, idx) => {
                          const frame = frames[idx % frames.length];
                          return (
                            <img
                              key={idx}
                              src={frame.url}
                              alt=""
                              draggable={false}
                              className="h-full flex-1 border-r border-black/20 object-cover last:border-r-0"
                            />
                          );
                        })
                      ) : asset?.thumbnailUrl ? (
                        Array.from({ length: tileCount }).map((_, idx) => (
                          <img
                            key={idx}
                            src={asset.thumbnailUrl}
                            alt=""
                            draggable={false}
                            className="h-full flex-1 border-r border-black/20 object-cover last:border-r-0"
                          />
                        ))
                      ) : (
                        <div className="flex flex-1 items-center px-3 text-[11px] font-medium text-white/80">
                          {clip.label}
                        </div>
                      )}
                      <span className="pointer-events-none absolute left-2 top-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white">
                        {clip.label}
                      </span>
                    </div>

                    {isSelected && (
                      <button
                        type="button"
                        aria-label="裁切片段终点"
                        onMouseDown={(e) => startHandleTrim(e, clip, 'end')}
                        className="flex w-5 shrink-0 cursor-ew-resize items-center justify-center bg-primary text-on-primary"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* A1 Blue Audio Waveform Track */}
            <div className="relative mt-2 h-[38px] shrink-0">
              {(!a1Track || a1Track.clips.length === 0) && (
                <div className="flex h-full items-center rounded-xl border border-dashed border-line/[0.08] px-3 text-[11px] text-ink-subtle">
                  A1 原声音轨（蓝色波形）
                </div>
              )}
              {a1Track &&
                renderAudioTrackClips(
                  a1Track.clips,
                  a1Track.muted,
                  'bg-[#2563EB]',
                  'hover:bg-[#1D4ED8]'
                )}
            </div>

            {/* A2 Orange Audio Waveform Track */}
            <div className="relative mt-1.5 h-[38px] shrink-0">
              {(!a2Track || a2Track.clips.length === 0) && (
                <div className="flex h-full items-center rounded-xl border border-dashed border-line/[0.08] px-3 text-[11px] text-ink-subtle">
                  A2 配乐 / BGM 音轨（橙色波形 · 可从右上「添加音轨」加入音乐）
                </div>
              )}
              {a2Track &&
                renderAudioTrackClips(
                  a2Track.clips,
                  a2Track.muted,
                  'bg-[#EA580C]',
                  'hover:bg-[#C2410C]'
                )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
