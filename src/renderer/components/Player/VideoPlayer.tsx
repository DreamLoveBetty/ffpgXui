import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  MonitorPlay,
  Music,
  Pause,
  Play,
  Sparkles,
  Volume2,
  VolumeX
} from 'lucide-react';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import { formatTimecode } from '@renderer/utils/formatters';

export function VideoPlayer() {
  const activeModule = useWorkspaceStore((s) => s.activeModule);
  const assets = useWorkspaceStore((s) => s.assets);
  const selectedAssetId = useWorkspaceStore((s) => s.selectedAssetId);
  const proxyStates = useWorkspaceStore((s) => s.proxyStates);
  const timeline = useWorkspaceStore((s) => s.timeline);
  const playback = useWorkspaceStore((s) => s.playback);
  const advanced = useWorkspaceStore((s) => s.advanced);
  const subtitlePreview = useWorkspaceStore((s) => s.subtitlePreview);
  const seekRequest = useWorkspaceStore((s) => s.seekRequest);
  const setPlaybackState = useWorkspaceStore((s) => s.setPlaybackState);
  const setPlayhead = useWorkspaceStore((s) => s.setPlayhead);
  const openImportDialog = useWorkspaceStore((s) => s.openImportDialog);

  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLVideoElement>(null);
  const lastAssetIdRef = useRef<string | null>(null);
  const lastAppliedSrcRef = useRef<string>('');
  const pendingSeekRef = useRef<number | null>(null);
  const pendingResumeRef = useRef<boolean>(false);

  const [resolvedFallbackUrl, setResolvedFallbackUrl] = useState<string>('');
  const [watermarkImageUrl, setWatermarkImageUrl] = useState<string>('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showVolumePopover, setShowVolumePopover] = useState(false);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0
  });
  const [videoDims, setVideoDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0
  });

  const activeAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null,
    [assets, selectedAssetId]
  );

  // Active video clip for live transform/color/watermark preview (scoped to 视频编辑 mode)
  const isVideoEditMode = activeModule === 'video-edit';
  const activeVideoClip = useMemo(() => {
    if (!isVideoEditMode) return null;
    const v1 = timeline.tracks.find((t) => t.id === 'v1');
    if (!v1) return null;
    return (
      v1.clips.find((c) => c.id === timeline.selectedClipId) ??
      v1.clips.find((c) => c.mediaId === activeAsset?.id) ??
      v1.clips[0] ??
      null
    );
  }, [isVideoEditMode, timeline.tracks, timeline.selectedClipId, activeAsset?.id]);

  const proxyState = activeAsset ? (proxyStates[activeAsset.id] ?? activeAsset.proxy) : undefined;
  const isUsingProxy = Boolean(
    activeAsset?.playability.requiresProxy && proxyState?.status === 'ready' && proxyState.streamUrl
  );
  const isProxyBuilding = Boolean(
    activeAsset?.playability.requiresProxy &&
      (proxyState?.status === 'pending' || proxyState?.status === 'transcoding')
  );

  useEffect(() => {
    let cancelled = false;
    setResolvedFallbackUrl('');
    if (!activeAsset || activeAsset.streamUrl || isUsingProxy) return;

    void window.ffpgx?.media
      .getStreamUrl(activeAsset.filePath)
      .then((res) => {
        if (!cancelled && res.ok) {
          setResolvedFallbackUrl(res.data.url);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [activeAsset?.id, activeAsset?.filePath, activeAsset?.streamUrl, isUsingProxy]);

  const watermark = activeVideoClip?.watermark;

  // Resolve image watermark path via local RangeServer so sandboxed Chromium displays it safely
  useEffect(() => {
    let cancelled = false;
    if (!watermark?.enabled || watermark.type !== 'image' || !watermark.imagePath) {
      setWatermarkImageUrl('');
      return;
    }

    void window.ffpgx?.media
      .getStreamUrl(watermark.imagePath)
      .then((res) => {
        if (!cancelled && res.ok) {
          setWatermarkImageUrl(res.data.url);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [watermark?.enabled, watermark?.type, watermark?.imagePath]);

  const effectiveStreamUrl = useMemo(() => {
    if (!activeAsset) return '';
    if (isUsingProxy && proxyState?.streamUrl) {
      return proxyState.streamUrl;
    }
    return activeAsset.streamUrl || resolvedFallbackUrl;
  }, [activeAsset, isUsingProxy, proxyState?.streamUrl, resolvedFallbackUrl]);

  // Preserve time & playback across proxy hot-swap for the same asset
  useEffect(() => {
    const el = mediaRef.current;
    const assetId = activeAsset?.id ?? null;
    if (!el || !effectiveStreamUrl || !assetId) {
      lastAssetIdRef.current = assetId;
      lastAppliedSrcRef.current = effectiveStreamUrl;
      return;
    }

    if (
      lastAssetIdRef.current === assetId &&
      lastAppliedSrcRef.current &&
      lastAppliedSrcRef.current !== effectiveStreamUrl
    ) {
      pendingSeekRef.current = el.currentTime || useWorkspaceStore.getState().playback.currentTimeSec;
      pendingResumeRef.current = !el.paused;
    } else if (lastAssetIdRef.current !== assetId) {
      pendingSeekRef.current = null;
      pendingResumeRef.current = false;
    }

    lastAssetIdRef.current = assetId;
    lastAppliedSrcRef.current = effectiveStreamUrl;
  }, [activeAsset?.id, effectiveStreamUrl]);

  // Track asset metadata dimensions & observe stage size for object-contain subtitle positioning
  useEffect(() => {
    setVideoDims({
      width: activeAsset?.summary.width ?? 0,
      height: activeAsset?.summary.height ?? 0
    });
  }, [activeAsset?.id, activeAsset?.summary.width, activeAsset?.summary.height]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    measure();

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setStageSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height
        });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeAsset?.id, activeAsset?.mediaKind]);

  // Apply explicit seek requests unconditionally (bypassing 0.22s scrub threshold for fine cues like 0.2s)
  useEffect(() => {
    if (!seekRequest) return;
    pendingSeekRef.current = seekRequest.timeSec;
    const el = mediaRef.current;
    if (el && effectiveStreamUrl) {
      try {
        if (el.readyState >= 1) {
          el.currentTime = seekRequest.timeSec;
          pendingSeekRef.current = null;
        }
      } catch {
        // Metadata not ready yet; pendingSeekRef will apply on loadedmetadata
      }
    }
  }, [seekRequest?.seq, seekRequest?.timeSec, effectiveStreamUrl]);

  // Sync playhead scrubbing from timeline into video element
  useEffect(() => {
    const el = mediaRef.current;
    if (!el || !effectiveStreamUrl) return;
    const clip = activeVideoClip;
    const targetSourceTime = clip
      ? Math.max(
          clip.sourceInSec,
          Math.min(
            clip.sourceOutSec,
            clip.sourceInSec + (timeline.playheadSec - clip.timelineStartSec) * clip.speed
          )
        )
      : timeline.playheadSec;

    if (Math.abs(el.currentTime - targetSourceTime) > 0.22) {
      el.currentTime = targetSourceTime;
    }
  }, [timeline.playheadSec, activeVideoClip, effectiveStreamUrl]);

  // Sync speed, volume, muted onto media element
  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    const v1Track = timeline.tracks.find((t) => t.id === 'v1');
    const clipMuted = Boolean(v1Track?.muted || activeVideoClip?.muted);
    const clipVol = activeVideoClip?.volume ?? 1;
    el.volume = playback.muted || clipMuted ? 0 : Math.max(0, Math.min(1, playback.volume * clipVol));
    el.muted = playback.muted || clipMuted;
    el.playbackRate = Math.max(0.25, Math.min(4, activeVideoClip?.speed ?? 1));
  }, [playback.volume, playback.muted, activeVideoClip?.speed, activeVideoClip?.muted, activeVideoClip?.volume, timeline.tracks]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const togglePlay = async () => {
    const el = mediaRef.current;
    if (!el || !effectiveStreamUrl) return;
    if (el.paused) {
      try {
        await el.play();
        setPlaybackState({ isPlaying: true });
      } catch {
        setPlaybackState({ isPlaying: false });
      }
    } else {
      el.pause();
      setPlaybackState({ isPlaying: false });
    }
  };

  const handleSeekBar = (nextTime: number) => {
    const el = mediaRef.current;
    if (el) {
      el.currentTime = nextTime;
    }
    setPlaybackState({ currentTimeSec: nextTime });
    if (activeVideoClip) {
      const tlTime =
        activeVideoClip.timelineStartSec +
        (nextTime - activeVideoClip.sourceInSec) / Math.max(0.25, activeVideoClip.speed);
      setPlayhead(tlTime);
    } else {
      setPlayhead(nextTime);
    }
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    } else {
      await containerRef.current.requestFullscreen?.().catch(() => undefined);
    }
  };

  const durationSec = playback.durationSec || activeAsset?.summary.durationSec || 0;
  const currentTimeSec = playback.currentTimeSec;
  const progressPct = durationSec > 0 ? Math.min(100, (currentTimeSec / durationSec) * 100) : 0;

  // Compute real object-contain rendered video box inside stage
  const renderedVideoRect = useMemo(() => {
    const stageW = stageSize.width;
    const stageH = stageSize.height;
    if (stageW <= 0 || stageH <= 0) {
      return null;
    }
    const vidW = videoDims.width || activeAsset?.summary.width || 16;
    const vidH = videoDims.height || activeAsset?.summary.height || 9;
    if (vidW <= 0 || vidH <= 0) {
      return { left: 0, top: 0, width: stageW, height: stageH };
    }
    const stageAspect = stageW / stageH;
    const videoAspect = vidW / vidH;
    if (videoAspect > stageAspect) {
      const width = stageW;
      const height = stageW / videoAspect;
      return {
        left: 0,
        top: (stageH - height) / 2,
        width,
        height
      };
    }
    const height = stageH;
    const width = stageH * videoAspect;
    return {
      left: (stageW - width) / 2,
      top: 0,
      width,
      height
    };
  }, [
    stageSize.width,
    stageSize.height,
    videoDims.width,
    videoDims.height,
    activeAsset?.summary.width,
    activeAsset?.summary.height
  ]);

  const isSubtitlePreviewActive = Boolean(
    activeModule === 'advanced' &&
      advanced.subTab === 'subtitle' &&
      subtitlePreview.showPreviewOverlay &&
      subtitlePreview.cues.length > 0 &&
      activeAsset?.mediaKind === 'video'
  );

  const activeSubtitleCue = useMemo(() => {
    if (!isSubtitlePreviewActive) return null;
    return (
      subtitlePreview.cues.find(
        (cue) => currentTimeSec >= cue.startSec - 0.02 && currentTimeSec <= cue.endSec + 0.02
      ) ?? null
    );
  }, [isSubtitlePreviewActive, subtitlePreview.cues, currentTimeSec]);

  const isStyleSamplePreview = Boolean(
    isSubtitlePreviewActive &&
      !activeSubtitleCue &&
      !playback.isPlaying &&
      subtitlePreview.showStyleFallbackWhenIdle
  );

  const previewCue =
    activeSubtitleCue ?? (isStyleSamplePreview ? (subtitlePreview.cues[0] ?? null) : null);

  const effectiveSubtitlePosition =
    advanced.subtitleMode === 'burn-in' ? advanced.subtitlePosition : 'bottom';
  const subtitleBoxHeight = renderedVideoRect?.height ?? 380;
  const subtitleFontSizePx =
    advanced.subtitleMode === 'burn-in'
      ? Math.max(
          12,
          Math.min(
            44,
            Math.round(
              advanced.subtitleFontSize *
                Math.max(0.55, Math.min(1.15, (subtitleBoxHeight || 380) / 540))
            )
          )
        )
      : 16;
  const subtitleColorHex =
    advanced.subtitleMode === 'burn-in' ? advanced.subtitleColor : '#FFFFFF';
  const subtitleTopOffsetPx = Math.max(10, Math.round(subtitleBoxHeight * 0.05));
  const subtitleBottomOffsetPx = Math.max(12, Math.round(subtitleBoxHeight * 0.06));

  // Live preview CSS transform, crop clipPath, and color adjustment
  const videoTransformStyle = useMemo(() => {
    const t = activeVideoClip?.transform;
    const c = activeVideoClip?.color;
    const sx = (t ? (t.uniformScale ? t.scale : t.scaleX) : 1) * (t?.flipH ? -1 : 1);
    const sy = (t ? (t.uniformScale ? t.scale : t.scaleY) : 1) * (t?.flipV ? -1 : 1);
    const rot = t?.rotationDeg ?? 0;
    const brightness = 1 + (c?.brightness ?? 0);
    const contrast = c?.contrast ?? 1;
    const saturation = c?.saturation ?? 1;

    let clipPath: string | undefined;
    if (t?.crop && t.crop.width > 0 && t.crop.height > 0) {
      const srcW = activeAsset?.summary.width || 1920;
      const srcH = activeAsset?.summary.height || 1080;
      const isNormalized = t.crop.width <= 1 && t.crop.height <= 1;
      const leftPct = isNormalized ? t.crop.x * 100 : (t.crop.x / srcW) * 100;
      const topPct = isNormalized ? t.crop.y * 100 : (t.crop.y / srcH) * 100;
      const widthPct = isNormalized ? t.crop.width * 100 : (t.crop.width / srcW) * 100;
      const heightPct = isNormalized ? t.crop.height * 100 : (t.crop.height / srcH) * 100;
      const rightPct = Math.max(0, 100 - leftPct - widthPct);
      const bottomPct = Math.max(0, 100 - topPct - heightPct);
      clipPath = `inset(${topPct.toFixed(1)}% ${rightPct.toFixed(1)}% ${bottomPct.toFixed(1)}% ${leftPct.toFixed(1)}%)`;
    }

    return {
      transform: `scale(${sx}, ${sy}) rotate(${rot}deg)`,
      filter: `brightness(${brightness}) contrast(${contrast}) saturate(${saturation})`,
      clipPath,
      transition: 'transform 120ms ease-out, filter 120ms ease-out'
    };
  }, [activeVideoClip?.transform, activeVideoClip?.color, activeAsset?.summary.width, activeAsset?.summary.height]);

  const watermarkPositionClass = useMemo(() => {
    switch (watermark?.position) {
      case 'top-left':
        return 'left-4 top-4';
      case 'top-right':
        return 'right-4 top-4';
      case 'bottom-left':
        return 'bottom-4 left-4';
      case 'center':
        return 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2';
      case 'bottom-right':
      default:
        return 'bottom-4 right-4';
    }
  }, [watermark?.position]);

  return (
    <section
      ref={containerRef}
      aria-label="播放器"
      className="glass-panel flex min-w-0 flex-1 flex-col p-3"
    >
      {/* Top Card Header matching Figure 1 "Players" */}
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-2">
          <MonitorPlay className="h-4 w-4 shrink-0 text-ink-muted" />
          <span className="text-[12px] font-semibold text-ink-2">播放器</span>
          {activeAsset && (
            <span className="glass-chip truncate rounded-md px-2 py-0.5 text-[11px] font-medium text-ink-3">
              {activeAsset.fileName}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isSubtitlePreviewActive && (
            <span className="rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-800 backdrop-blur-sm">
              字幕预览中 · {subtitlePreview.cues.length} 句
            </span>
          )}
          {isUsingProxy && (
            <span
              title="当前使用 720p 流畅预览代理播放，导出时仍将处理原始高质量文件"
              className="flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 backdrop-blur-sm"
            >
              <Sparkles className="h-3 w-3" />
              <span>流畅预览模式</span>
            </span>
          )}
          {isProxyBuilding && (
            <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 backdrop-blur-sm">
              正在准备流畅预览 {Math.round(proxyState?.progress ?? 0)}%
            </span>
          )}
          {activeAsset && activeAsset.summary.hasVideo && (
            <span className="glass-chip rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted">
              {activeAsset.summary.width}×{activeAsset.summary.height} ·{' '}
              {activeAsset.summary.fps > 0 ? `${activeAsset.summary.fps.toFixed(0)}fps` : '视频'}
            </span>
          )}
        </div>
      </div>

      {/* Central 16:9 Stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[18px] bg-[#0B0D12]">
        {!activeAsset ? (
          <div className="flex flex-col items-center justify-center gap-2.5 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-white/80">
              <MonitorPlay className="h-6 w-6" />
            </div>
            <div className="text-[13px] font-medium text-white/90">
              从左侧导入或点击素材，即可在此实时预览
            </div>
            <button
              type="button"
              onClick={() => void openImportDialog()}
              className="pressable rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-neutral-900 hover:bg-white/90"
            >
              + 导入本地视频
            </button>
          </div>
        ) : activeAsset.mediaKind === 'audio' ? (
          <div className="flex w-full max-w-sm flex-col items-center gap-3 px-6 text-center text-white">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#2563EB] shadow-lg">
              <Music className="h-8 w-8 text-white" />
            </div>
            <div className="text-[14px] font-semibold">{activeAsset.fileName}</div>
            <div className="text-[12px] text-white/60">
              音频轨预览 · {activeAsset.summary.audioCodec.toUpperCase()} ·{' '}
              {activeAsset.summary.sampleRate} Hz
            </div>
            <audio
              ref={mediaRef as React.RefObject<HTMLAudioElement>}
              src={effectiveStreamUrl || undefined}
              onLoadedMetadata={(e) => {
                setPlaybackState({ durationSec: e.currentTarget.duration || activeAsset.summary.durationSec });
              }}
              onTimeUpdate={(e) => {
                setPlaybackState({ currentTimeSec: e.currentTarget.currentTime });
              }}
              onPlay={() => setPlaybackState({ isPlaying: true })}
              onPause={() => setPlaybackState({ isPlaying: false })}
              onEnded={() => setPlaybackState({ isPlaying: false })}
            />
          </div>
        ) : (
          <div ref={stageRef} className="relative flex h-full w-full items-center justify-center overflow-hidden">
            <video
              ref={mediaRef}
              src={effectiveStreamUrl || undefined}
              playsInline
              preload="metadata"
              onClick={() => void togglePlay()}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (el.videoWidth > 0 && el.videoHeight > 0) {
                  setVideoDims({ width: el.videoWidth, height: el.videoHeight });
                }
                setPlaybackState({
                  durationSec: Number.isFinite(el.duration)
                    ? el.duration
                    : activeAsset.summary.durationSec
                });
                if (pendingSeekRef.current !== null) {
                  el.currentTime = pendingSeekRef.current;
                  pendingSeekRef.current = null;
                }
                if (pendingResumeRef.current) {
                  pendingResumeRef.current = false;
                  void el.play().catch(() => undefined);
                }
              }}
              onTimeUpdate={(e) => {
                const time = e.currentTarget.currentTime;
                setPlaybackState({ currentTimeSec: time });
                if (activeVideoClip) {
                  const mappedTimelineSec =
                    activeVideoClip.timelineStartSec +
                    (time - activeVideoClip.sourceInSec) / Math.max(0.25, activeVideoClip.speed);
                  useWorkspaceStore.setState((s) => ({
                    timeline: { ...s.timeline, playheadSec: Math.max(0, mappedTimelineSec) }
                  }));
                } else {
                  useWorkspaceStore.setState((s) => ({
                    timeline: { ...s.timeline, playheadSec: time }
                  }));
                }
              }}
              onPlay={() => setPlaybackState({ isPlaying: true })}
              onPause={() => setPlaybackState({ isPlaying: false })}
              onEnded={() => setPlaybackState({ isPlaying: false })}
              style={videoTransformStyle}
              className="max-h-full max-w-full cursor-pointer object-contain"
            />

            {watermark?.enabled && watermark.type === 'text' && watermark.text && (
              <div
                style={{
                  opacity: watermark.opacity,
                  color: watermark.fontColor ?? '#FFFFFF',
                  fontSize: `${Math.max(12, Math.min(48, (watermark.fontSize ?? 24) * 0.75))}px`
                }}
                className={`pointer-events-none absolute font-semibold drop-shadow ${watermarkPositionClass}`}
              >
                {watermark.text}
              </div>
            )}

            {watermark?.enabled && watermark.type === 'image' && watermarkImageUrl && (
              <img
                src={watermarkImageUrl}
                alt="图片水印预览"
                style={{ opacity: watermark.opacity }}
                className={`pointer-events-none absolute max-h-20 max-w-[140px] object-contain drop-shadow ${watermarkPositionClass}`}
              />
            )}

            {isSubtitlePreviewActive && previewCue && (
              <div
                style={
                  renderedVideoRect
                    ? {
                        left: `${renderedVideoRect.left}px`,
                        top: `${renderedVideoRect.top}px`,
                        width: `${renderedVideoRect.width}px`,
                        height: `${renderedVideoRect.height}px`
                      }
                    : undefined
                }
                className={`pointer-events-none absolute overflow-hidden ${
                  renderedVideoRect ? '' : 'inset-0'
                }`}
              >
                <div
                  data-testid="subtitle-preview-overlay"
                  aria-label="字幕实时预览"
                  style={
                    effectiveSubtitlePosition === 'top'
                      ? { top: `${subtitleTopOffsetPx}px` }
                      : { bottom: `${subtitleBottomOffsetPx}px` }
                  }
                  className="pointer-events-none absolute inset-x-3 z-10 flex flex-col items-center gap-1"
                >
                  {isStyleSamplePreview && effectiveSubtitlePosition === 'bottom' && (
                    <span className="rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white/90">
                      样式预览 · 当前时间无字幕（展示第 1 句）
                    </span>
                  )}
                  <div
                    data-testid="subtitle-preview-text"
                    style={{
                      fontSize: `${subtitleFontSizePx}px`,
                      color: subtitleColorHex,
                      textShadow: '0 1px 3px rgba(0, 0, 0, 0.9)'
                    }}
                    className="max-w-[92%] rounded-lg bg-black/55 px-3 py-1 text-center font-medium leading-snug whitespace-pre-line shadow-sm"
                  >
                    {previewCue.text}
                  </div>
                  {isStyleSamplePreview && effectiveSubtitlePosition === 'top' && (
                    <span className="rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white/90">
                      样式预览 · 当前时间无字幕（展示第 1 句）
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Transport Controls matching Figure 1 */}
      <div className="mt-2.5 flex items-center justify-between gap-3 px-1">
        <span className="min-w-[92px] text-[12px] font-medium tabular-nums text-ink-3">
          {formatTimecode(currentTimeSec)} / {formatTimecode(durationSec)}
        </span>

        {/* Scrubbable Progress Bar */}
        <div className="flex flex-1 items-center">
          <input
            type="range"
            aria-label="播放进度"
            min={0}
            max={Math.max(durationSec, 0.1)}
            step={0.05}
            value={Math.min(currentTimeSec, Math.max(durationSec, 0.1))}
            disabled={!activeAsset}
            onChange={(e) => handleSeekBar(Number(e.target.value))}
            className="studio-slider w-full disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              background: `linear-gradient(to right, rgb(var(--c-primary)) 0%, rgb(var(--c-primary)) ${progressPct}%, rgb(var(--c-line) / 0.12) ${progressPct}%, rgb(var(--c-line) / 0.12) 100%)`
            }}
          />
        </div>

        {/* Right Controls: Play/Pause, Volume, Fullscreen */}
        <div className="relative flex items-center gap-1.5">
          <button
            type="button"
            aria-label={playback.isPlaying ? '暂停' : '播放'}
            disabled={!activeAsset}
            onClick={() => void togglePlay()}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink hover:bg-fill disabled:opacity-40"
          >
            {playback.isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 fill-current" />
            )}
          </button>

          <button
            type="button"
            aria-label={playback.muted ? '取消静音' : '静音或音量调节'}
            onClick={() => setShowVolumePopover((prev) => !prev)}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 hover:bg-fill hover:text-ink"
          >
            {playback.muted || playback.volume === 0 ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>

          {showVolumePopover && (
            <div className="glass-panel-strong absolute bottom-9 right-8 z-20 flex items-center gap-2 rounded-xl px-3 py-2">
              <button
                type="button"
                aria-label="切换静音"
                onClick={() => setPlaybackState({ muted: !playback.muted })}
                className="text-[11px] font-medium text-ink-3 hover:text-ink"
              >
                {playback.muted ? '已静音' : `${Math.round(playback.volume * 100)}%`}
              </button>
              <input
                type="range"
                aria-label="音量"
                min={0}
                max={1}
                step={0.05}
                value={playback.muted ? 0 : playback.volume}
                onChange={(e) =>
                  setPlaybackState({ volume: Number(e.target.value), muted: false })
                }
                className="studio-slider w-20"
                style={{
                  background: `linear-gradient(to right, rgb(var(--c-primary)) 0%, rgb(var(--c-primary)) ${
                    (playback.muted ? 0 : playback.volume) * 100
                  }%, rgb(var(--c-line) / 0.12) ${(playback.muted ? 0 : playback.volume) * 100}%, rgb(var(--c-line) / 0.12) 100%)`
                }}
              />
            </div>
          )}

          <button
            type="button"
            aria-label={isFullscreen ? '退出全屏' : '全屏播放'}
            onClick={() => void toggleFullscreen()}
            className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-3 hover:bg-fill hover:text-ink"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
