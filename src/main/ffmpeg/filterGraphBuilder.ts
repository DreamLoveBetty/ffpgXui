import { extname } from 'node:path';
import type {
  ColorAdjustmentSettings,
  JobMediaSource,
  JobSpec,
  TimelineTrack,
  TrackClip,
  TransformSettings,
  WatermarkSettings
} from '../../shared/types';
import { createErrorInfo } from './errorTranslator';
import type { RenderedSubtitleCue } from './subtitleBurnInFallback';
import { resolveSystemFontFile } from './textWatermarkRasterizer';

export interface FilterGraphOptions {
  supportsDrawtext?: boolean;
  supportsSubtitles?: boolean;
  resolvedTextWatermarkImagePath?: string;
  renderedSubtitleCues?: RenderedSubtitleCue[];
  platform?: NodeJS.Platform;
  fontFileOverride?: string;
}

export interface FilterGraphPlan {
  inputs: string[];
  filterComplex: string | null;
  videoMap: string | null;
  audioMap: string | null;
  subtitleMap?: string | null;
  subtitleCodec?: string | null;
  shortest?: boolean;
  hasVideoOutput: boolean;
  hasAudioOutput: boolean;
  usesVideoFilter: boolean;
  usesAudioFilter: boolean;
  estimatedDurationSec: number;
  warnings: string[];
}

/**
 * Pure helper generating an FFmpeg `atempo` chain supporting speeds from `0.25` to `8.0`.
 */
export function buildAtempoChain(speed: number): string[] {
  const clamped = Math.max(0.25, Math.min(8, speed));
  if (Math.abs(clamped - 1) <= 0.001) {
    return [];
  }
  const filters: string[] = [];
  let remaining = clamped;
  while (remaining > 2.0 + 0.0001) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5 - 0.0001) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters;
}

/**
 * Escapes text safely for FFmpeg `drawtext=text='...'` inside `-filter_complex`.
 */
export function escapeDrawtextText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * Escapes file paths (such as Windows drive colons `C:/...` or single quotes) inside filter parameters.
 */
export function escapeFilterPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

/**
 * Builds deterministic FFmpeg inputs and `filter_complex` graphs from a structured `JobSpec`.
 */
export function buildFilterGraph(
  spec: JobSpec,
  options: FilterGraphOptions = {}
): FilterGraphPlan {
  switch (spec.kind) {
    case 'video-edit':
      return buildVideoEditGraph(spec, options);
    case 'audio-process':
      return buildAudioProcessGraph(spec);
    case 'subtitle':
      return buildSubtitleGraph(spec, options);
    case 'frame-extract':
      return buildFrameExtractGraph(spec);
    case 'target-size':
    case 'format-convert':
    case 'gif':
    default:
      return buildFormatConvertGraph(spec, options);
  }
}

function buildVideoEditGraph(
  spec: JobSpec,
  options: FilterGraphOptions
): FilterGraphPlan {
  const inputs: string[] = [];
  const inputIndexMap = new Map<string, number>();
  const ensureInput = (filePath: string): number => {
    const existing = inputIndexMap.get(filePath);
    if (existing !== undefined) {
      return existing;
    }
    const idx = inputs.length;
    inputs.push(filePath);
    inputIndexMap.set(filePath, idx);
    return idx;
  };

  const warnings: string[] = [];
  const tracks = spec.timeline?.tracks ?? [];
  const videoTrack = tracks.find((t) => t.type === 'video');
  const audioTracks = tracks.filter((t) => t.type === 'audio');

  let videoClips = (videoTrack?.clips ?? [])
    .filter((clip) => clip.sourceOutSec > clip.sourceInSec + 0.01)
    .slice()
    .sort((a, b) => a.timelineStartSec - b.timelineStartSec);

  if (videoClips.length === 0) {
    if (spec.inputPaths.length === 0) {
      throw createErrorInfo(
        'EMPTY_TIMELINE',
        '时间轴与输入列表均为空，无法生成导出任务',
        '请先添加至少一个视频片段到时间轴。'
      );
    }
    const primaryPath = spec.inputPaths[0]!;
    const primarySource = findSourceForPath(spec, primaryPath);
    const startSec = Math.max(0, spec.trimStartSec ?? 0);
    const rawEndSec =
      spec.trimEndSec && spec.trimEndSec > startSec
        ? spec.trimEndSec
        : Math.max(startSec + 0.1, primarySource?.durationSec ?? 5);
    videoClips = [
      {
        id: 'fallback_vclip',
        mediaId: findMediaIdForPath(spec, primaryPath) ?? 'primary',
        trackId: 'v1',
        trackType: 'video',
        label: '主视频',
        sourceInSec: startSec,
        sourceOutSec: rawEndSec,
        timelineStartSec: 0,
        speed: spec.speed ?? 1,
        volume: 1,
        muted: false,
        fadeInSec: 0,
        fadeOutSec: 0,
        transform: spec.transform,
        color: spec.color,
        watermark: spec.watermark
      }
    ];
  }

  const v1MediaIds = new Set(videoClips.map((c) => c.mediaId));
  const a1Track = audioTracks.find((t) => t.id === 'a1');
  const a1Clips = a1Track?.clips ?? [];

  // Pre-compute target canvas dimensions across multi-clip concat or explicit width/height
  const clipSources = videoClips.map((clip) => resolveClipSource(spec, clip));
  const firstClip = videoClips[0]!;
  const firstSource = clipSources[0]!;
  const canvasDims = resolveTargetCanvasDimensions(
    spec,
    firstClip,
    firstSource,
    videoClips.length > 1
  );

  // Determine active independent audio clips (A2/A3 or A1 non-mirror audio files)
  const independentAudioClips = collectIndependentAudioClips(
    audioTracks,
    v1MediaIds,
    spec
  );

  // Determine whether ANY video clip produces active audio
  const clipAudioConfigs = videoClips.map((clip, idx) => {
    const src = clipSources[idx]!;
    const mirrorA1 = findMirrorA1Clip(a1Clips, clip, idx);
    const trackMuted = Boolean(videoTrack?.muted) || Boolean(a1Track?.muted && mirrorA1);
    const effectiveMuted = trackMuted || clip.muted || Boolean(mirrorA1?.muted);
    const effectiveVolume =
      clip.volume * (mirrorA1 ? mirrorA1.volume : 1);
    const effectiveFadeIn = Math.max(clip.fadeInSec, mirrorA1?.fadeInSec ?? 0);
    const effectiveFadeOut = Math.max(clip.fadeOutSec, mirrorA1?.fadeOutSec ?? 0);
    const hasAudible =
      src.hasAudio && !effectiveMuted && effectiveVolume > 0.0001;
    return {
      source: src,
      hasAudible,
      volume: effectiveVolume,
      fadeInSec: effectiveFadeIn,
      fadeOutSec: effectiveFadeOut
    };
  });

  const anyVideoHasAudio = clipAudioConfigs.some((cfg) => cfg.hasAudible);
  const needVideoAudioStream = anyVideoHasAudio;

  const filterLines: string[] = [];
  let totalVideoDurationSec = 0;
  const videoPadLabels: string[] = [];
  const videoAudioPadLabels: string[] = [];

  for (let i = 0; i < videoClips.length; i++) {
    const clip = videoClips[i]!;
    const source = clipSources[i]!;
    const audioCfg = clipAudioConfigs[i]!;
    const inIdx = ensureInput(source.filePath);

    const speed = clampNumber(clip.speed ?? spec.speed ?? 1, 0.25, 8);
    const clipSourceDur = Math.max(0.04, clip.sourceOutSec - clip.sourceInSec);
    const clipOutDur = Math.max(0.04, clipSourceDur / speed);
    totalVideoDurationSec += clipOutDur;

    const vChain: string[] = [
      `trim=start=${clip.sourceInSec.toFixed(3)}:end=${clip.sourceOutSec.toFixed(3)}`,
      'setpts=PTS-STARTPTS'
    ];

    const transform = clip.transform ?? spec.transform;
    vChain.push(...buildTransformFilters(transform));

    if (canvasDims) {
      vChain.push(
        `scale=${canvasDims.width}:${canvasDims.height}:force_original_aspect_ratio=decrease`,
        `pad=${canvasDims.width}:${canvasDims.height}:(ow-iw)/2:(oh-ih)/2:black`
      );
    } else {
      vChain.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
    }

    vChain.push('setsar=1');

    if (spec.fps) {
      vChain.push(`fps=${Math.round(spec.fps)}`);
    } else if (videoClips.length > 1) {
      vChain.push('fps=30');
    }

    if (Math.abs(speed - 1) > 0.001) {
      vChain.push(`setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`);
    }

    const color = clip.color ?? spec.color;
    const eqFilter = buildColorEqFilter(color);
    if (eqFilter) {
      vChain.push(eqFilter);
    }

    vChain.push('format=yuv420p');

    const vOutLabel = videoClips.length === 1 ? 'v_base' : `v_${i}`;
    filterLines.push(`[${inIdx}:v]${vChain.join(',')}[${vOutLabel}]`);
    videoPadLabels.push(`[${vOutLabel}]`);

    if (needVideoAudioStream) {
      const aOutLabel = videoClips.length === 1 ? 'a_video' : `va_${i}`;
      if (!audioCfg.hasAudible) {
        filterLines.push(
          `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${clipOutDur.toFixed(4)},asetpts=PTS-STARTPTS[${aOutLabel}]`
        );
      } else {
        const aChain: string[] = [
          `atrim=start=${clip.sourceInSec.toFixed(3)}:end=${clip.sourceOutSec.toFixed(3)}`,
          'asetpts=PTS-STARTPTS',
          'aresample=48000',
          'aformat=sample_fmts=fltp:channel_layouts=stereo',
          ...buildAtempoChain(speed)
        ];
        if (Math.abs(audioCfg.volume - 1) > 0.005) {
          aChain.push(`volume=${audioCfg.volume.toFixed(3)}`);
        }
        aChain.push(
          ...buildAudioFadeFilters(audioCfg.fadeInSec, audioCfg.fadeOutSec, clipOutDur)
        );
        aChain.push(`atrim=0:${clipOutDur.toFixed(4)}`, 'asetpts=PTS-STARTPTS');
        filterLines.push(`[${inIdx}:a]${aChain.join(',')}[${aOutLabel}]`);
      }
      videoAudioPadLabels.push(`[${aOutLabel}]`);
    }
  }

  // Concatenate multiple V1 clips if needed
  if (videoClips.length > 1) {
    if (needVideoAudioStream) {
      const pairs = videoPadLabels
        .map((vPad, idx) => `${vPad}${videoAudioPadLabels[idx]}`)
        .join('');
      filterLines.push(
        `${pairs}concat=n=${videoClips.length}:v=1:a=1[v_base][a_video]`
      );
    } else {
      filterLines.push(
        `${videoPadLabels.join('')}concat=n=${videoClips.length}:v=1:a=0[v_base]`
      );
    }
  }

  // Apply watermark onto [v_base] -> [v_out]
  let currentVideoPad = '[v_base]';
  const activeWatermark = resolveActiveWatermark(spec, videoClips);
  if (activeWatermark) {
    const wmResult = buildWatermarkStage(
      activeWatermark,
      currentVideoPad,
      ensureInput,
      options
    );
    if (wmResult.filterLines.length > 0) {
      filterLines.push(...wmResult.filterLines);
      currentVideoPad = wmResult.outputPad;
    }
    warnings.push(...wmResult.warnings);
  }

  // Rename final video pad to [v_out] for clean mapping
  let finalVideoPad = currentVideoPad;
  if (currentVideoPad !== '[v_out]') {
    filterLines.push(`${currentVideoPad}null[v_out]`);
    finalVideoPad = '[v_out]';
  }

  // Build independent audio tracks (e.g. A2 BGM) and mix with [a_video]
  const mixInputs: string[] = [];
  if (needVideoAudioStream) {
    mixInputs.push('[a_video]');
  }

  for (let k = 0; k < independentAudioClips.length; k++) {
    const { clip, trackMuted } = independentAudioClips[k]!;
    if (trackMuted || clip.muted || clip.volume <= 0.0001) {
      continue;
    }
    const source = resolveClipSource(spec, clip);
    if (!source.hasAudio) {
      continue;
    }

    const inIdx = ensureInput(source.filePath);
    const speed = clampNumber(clip.speed ?? 1, 0.25, 8);
    const srcDur = Math.max(0.04, clip.sourceOutSec - clip.sourceInSec);
    const clipOutDur = Math.max(0.04, srcDur / speed);

    const chain: string[] = [
      `atrim=start=${clip.sourceInSec.toFixed(3)}:end=${clip.sourceOutSec.toFixed(3)}`,
      'asetpts=PTS-STARTPTS',
      'aresample=48000',
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      ...buildAtempoChain(speed)
    ];

    if (Math.abs(clip.volume - 1) > 0.005) {
      chain.push(`volume=${clip.volume.toFixed(3)}`);
    }
    chain.push(...buildAudioFadeFilters(clip.fadeInSec, clip.fadeOutSec, clipOutDur));

    if (clip.timelineStartSec > 0.005) {
      const delayMs = Math.round(clip.timelineStartSec * 1000);
      chain.push(`adelay=${delayMs}:all=1`);
    }

    const padName = `[ax_${k}]`;
    filterLines.push(`[${inIdx}:a]${chain.join(',')}${padName}`);
    mixInputs.push(padName);
  }

  let finalAudioMap: string | null = null;
  if (mixInputs.length === 1) {
    const singlePad = mixInputs[0]!;
    if (!needVideoAudioStream && totalVideoDurationSec > 0) {
      filterLines.push(
        `${singlePad}atrim=0:${totalVideoDurationSec.toFixed(4)},asetpts=PTS-STARTPTS[a_out]`
      );
      finalAudioMap = '[a_out]';
    } else {
      finalAudioMap = singlePad;
    }
  } else if (mixInputs.length > 1) {
    if (needVideoAudioStream) {
      filterLines.push(
        `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0[a_out]`
      );
    } else {
      filterLines.push(
        `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${totalVideoDurationSec.toFixed(4)},asetpts=PTS-STARTPTS[a_out]`
      );
    }
    finalAudioMap = '[a_out]';
  }

  if (spec.audioCodec === 'none') {
    finalAudioMap = null;
  }

  return {
    inputs,
    filterComplex: filterLines.join(';'),
    videoMap: finalVideoPad,
    audioMap: finalAudioMap,
    hasVideoOutput: true,
    hasAudioOutput: finalAudioMap !== null,
    usesVideoFilter: true,
    usesAudioFilter: finalAudioMap !== null,
    estimatedDurationSec: Math.max(0.1, totalVideoDurationSec),
    warnings
  };
}

function buildFormatConvertGraph(
  spec: JobSpec,
  options: FilterGraphOptions
): FilterGraphPlan {
  if (spec.inputPaths.length === 0) {
    throw createErrorInfo(
      'EMPTY_INPUT_PATHS',
      '缺少待转换的媒体输入文件路径',
      '请先选择至少一个本地视频文件。'
    );
  }

  const warnings: string[] = [];
  const inputs: string[] = [];
  const inputIndexMap = new Map<string, number>();
  const ensureInput = (filePath: string): number => {
    const existing = inputIndexMap.get(filePath);
    if (existing !== undefined) {
      return existing;
    }
    const idx = inputs.length;
    inputs.push(filePath);
    inputIndexMap.set(filePath, idx);
    return idx;
  };

  const primaryPath = spec.inputPaths[0]!;
  ensureInput(primaryPath);
  const primarySource = findSourceForPath(spec, primaryPath);
  const sourceDur = primarySource?.durationSec ?? 0;
  const trimStart = Math.max(0, spec.trimStartSec ?? 0);
  const trimEnd =
    spec.trimEndSec !== undefined && spec.trimEndSec > trimStart
      ? spec.trimEndSec
      : sourceDur;
  const speed = clampNumber(spec.speed ?? 1, 0.25, 8);
  const rawDuration = trimEnd > trimStart ? trimEnd - trimStart : sourceDur;
  const estimatedDurationSec = Math.max(0, rawDuration / speed);

  const isGif = spec.container === 'gif' || spec.kind === 'gif';
  if (isGif) {
    const gifStart = Math.max(0, spec.gifOptions?.startSec ?? trimStart);
    const gifDur =
      spec.gifOptions?.durationSec ??
      (trimEnd > gifStart ? trimEnd - gifStart : sourceDur);
    const gifDurationSec = Math.max(0, gifDur);
    const gifFps = clampNumber(spec.gifOptions?.fps ?? spec.fps ?? 15, 1, 60);
    const gifWidth = ensureEven(spec.gifOptions?.width ?? spec.width ?? 640);
    const paletteMode = spec.gifOptions?.paletteMode ?? 'high-quality';

    const vPrep: string[] = [`fps=${gifFps}`, `scale=${gifWidth}:-1:flags=lanczos`];
    if (paletteMode === 'high-quality') {
      const filterComplex = `[0:v]${vPrep.join(',')},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse[v_out]`;
      return {
        inputs,
        filterComplex,
        videoMap: '[v_out]',
        audioMap: null,
        hasVideoOutput: true,
        hasAudioOutput: false,
        usesVideoFilter: true,
        usesAudioFilter: false,
        estimatedDurationSec: gifDurationSec,
        warnings
      };
    }

    return {
      inputs,
      filterComplex: `[0:v]${vPrep.join(',')}[v_out]`,
      videoMap: '[v_out]',
      audioMap: null,
      hasVideoOutput: true,
      hasAudioOutput: false,
      usesVideoFilter: true,
      usesAudioFilter: false,
      estimatedDurationSec: gifDurationSec,
      warnings
    };
  }

  const hasVideo = primarySource ? primarySource.hasVideo : spec.videoCodec !== 'none';
  const hasAudio =
    (primarySource ? primarySource.hasAudio : true) && spec.audioCodec !== 'none';

  const vFilters: string[] = [];
  if (spec.transform) {
    vFilters.push(...buildTransformFilters(spec.transform));
  }
  if (spec.width && spec.height) {
    const evenW = ensureEven(spec.width);
    const evenH = ensureEven(spec.height);
    vFilters.push(
      `scale=${evenW}:${evenH}:force_original_aspect_ratio=decrease`,
      `pad=${evenW}:${evenH}:(ow-iw)/2:(oh-ih)/2:black`,
      'setsar=1'
    );
  } else if (spec.width) {
    vFilters.push(`scale=${ensureEven(spec.width)}:-2`, 'setsar=1');
  } else if (spec.height) {
    vFilters.push(`scale=-2:${ensureEven(spec.height)}`, 'setsar=1');
  }

  if (Math.abs(speed - 1) > 0.001) {
    vFilters.push(`setpts=PTS/${speed.toFixed(4)}`);
  }

  if (spec.fps) {
    vFilters.push(`fps=${Math.round(spec.fps)}`);
  }

  const eq = buildColorEqFilter(spec.color);
  if (eq) {
    vFilters.push(eq);
  }

  const hasWatermark = Boolean(spec.watermark?.enabled);
  const needsFilterComplex = hasWatermark || vFilters.length > 0;

  if (!needsFilterComplex && Math.abs(speed - 1) <= 0.001) {
    // Simple remux / transcode without filter_complex (still guarantees even dimensions when re-encoding in commandCompiler)
    return {
      inputs,
      filterComplex: null,
      videoMap: hasVideo ? '0:v:0?' : null,
      audioMap: hasAudio ? '0:a:0?' : null,
      hasVideoOutput: hasVideo,
      hasAudioOutput: hasAudio,
      usesVideoFilter: false,
      usesAudioFilter: false,
      estimatedDurationSec,
      warnings
    };
  }

  const lines: string[] = [];
  let videoPad: string | null = null;
  if (hasVideo) {
    if (vFilters.length > 0) {
      if (!spec.width && !spec.height) {
        vFilters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
      }
      lines.push(`[0:v]${vFilters.join(',')}[v_base]`);
      videoPad = '[v_base]';
    } else {
      lines.push('[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2[v_base]');
      videoPad = '[v_base]';
    }

    if (hasWatermark && spec.watermark) {
      const wm = buildWatermarkStage(spec.watermark, videoPad, ensureInput, options);
      lines.push(...wm.filterLines);
      videoPad = wm.outputPad;
      warnings.push(...wm.warnings);
    }

    if (videoPad !== '[v_out]') {
      lines.push(`${videoPad}null[v_out]`);
      videoPad = '[v_out]';
    }
  }

  let audioMap: string | null = null;
  let usesAudioFilter = false;
  if (hasAudio) {
    if (Math.abs(speed - 1) > 0.001) {
      const atempo = buildAtempoChain(speed);
      lines.push(`[0:a]${atempo.join(',')}[a_out]`);
      audioMap = '[a_out]';
      usesAudioFilter = true;
    } else {
      audioMap = '0:a:0?';
    }
  }

  return {
    inputs,
    filterComplex: lines.length > 0 ? lines.join(';') : null,
    videoMap: videoPad,
    audioMap,
    hasVideoOutput: hasVideo,
    hasAudioOutput: hasAudio,
    usesVideoFilter: hasVideo && lines.length > 0,
    usesAudioFilter,
    estimatedDurationSec,
    warnings
  };
}

function buildTransformFilters(transform?: TransformSettings): string[] {
  if (!transform) {
    return [];
  }
  const chain: string[] = [];

  if (transform.crop && transform.crop.width > 0 && transform.crop.height > 0) {
    const c = transform.crop;
    if (c.width <= 1 && c.height <= 1) {
      const xExpr = `min(iw*${clampNumber(c.x, 0, 0.99).toFixed(4)}\\,max(0\\,iw-2))`;
      const yExpr = `min(ih*${clampNumber(c.y, 0, 0.99).toFixed(4)}\\,max(0\\,ih-2))`;
      const wExpr = `max(2\\,trunc(min(iw*${c.width.toFixed(4)}\\,iw-${xExpr})/2)*2)`;
      const hExpr = `max(2\\,trunc(min(ih*${c.height.toFixed(4)}\\,ih-${yExpr})/2)*2)`;
      chain.push(`crop=w=${wExpr}:h=${hExpr}:x=${xExpr}:y=${yExpr}`);
    } else {
      const xPx = Math.max(0, Math.round(c.x));
      const yPx = Math.max(0, Math.round(c.y));
      const wPx = ensureEven(c.width);
      const hPx = ensureEven(c.height);
      chain.push(
        `crop=w=max(2\\,trunc(min(${wPx}\\,iw-${xPx})/2)*2):h=max(2\\,trunc(min(${hPx}\\,ih-${yPx})/2)*2):x=min(${xPx}\\,max(0\\,iw-2)):y=min(${yPx}\\,max(0\\,ih-2))`
      );
    }
  }

  if (transform.rotationDeg === 90) {
    chain.push('transpose=1');
  } else if (transform.rotationDeg === 180) {
    chain.push('hflip', 'vflip');
  } else if (transform.rotationDeg === 270) {
    chain.push('transpose=2');
  }

  if (transform.flipH) {
    chain.push('hflip');
  }
  if (transform.flipV) {
    chain.push('vflip');
  }

  const sx = transform.uniformScale ? transform.scale : transform.scaleX;
  const sy = transform.uniformScale ? transform.scale : transform.scaleY;
  if (Math.abs(sx - 1) > 0.005 || Math.abs(sy - 1) > 0.005) {
    const safeSx = clampNumber(sx, 0.1, 4);
    const safeSy = clampNumber(sy, 0.1, 4);
    chain.push(
      `scale=max(2\\,trunc(iw*${safeSx.toFixed(4)}/2)*2):max(2\\,trunc(ih*${safeSy.toFixed(4)}/2)*2)`
    );
  }

  return chain;
}

function buildColorEqFilter(color?: ColorAdjustmentSettings): string | null {
  if (!color) {
    return null;
  }
  const b = clampNumber(color.brightness ?? 0, -1, 1);
  const c = clampNumber(color.contrast ?? 1, 0, 3);
  const s = clampNumber(color.saturation ?? 1, 0, 3);

  if (
    Math.abs(b) < 0.005 &&
    Math.abs(c - 1) < 0.005 &&
    Math.abs(s - 1) < 0.005
  ) {
    return null;
  }

  return `eq=brightness=${b.toFixed(3)}:contrast=${c.toFixed(3)}:saturation=${s.toFixed(3)}`;
}

function buildAudioFadeFilters(
  fadeInSec: number,
  fadeOutSec: number,
  clipOutDur: number
): string[] {
  const filters: string[] = [];
  if (fadeInSec > 0.01) {
    const d = Math.min(fadeInSec, clipOutDur);
    filters.push(`afade=t=in:st=0:d=${d.toFixed(3)}`);
  }
  if (fadeOutSec > 0.01 && clipOutDur > 0.05) {
    const d = Math.min(fadeOutSec, clipOutDur);
    const st = Math.max(0, clipOutDur - d);
    filters.push(`afade=t=out:st=${st.toFixed(3)}:d=${d.toFixed(3)}`);
  }
  return filters;
}

function buildWatermarkStage(
  watermark: WatermarkSettings,
  inputPad: string,
  ensureInput: (path: string) => number,
  options: FilterGraphOptions
): { filterLines: string[]; outputPad: string; warnings: string[] } {
  const warnings: string[] = [];
  const opacity = clampNumber(watermark.opacity ?? 0.85, 0.05, 1);
  const margin = Math.max(0, Math.round(watermark.marginPx ?? 24));

  const useImageOverlay =
    (watermark.type === 'image' && Boolean(watermark.imagePath?.trim())) ||
    (watermark.type === 'text' && Boolean(options.resolvedTextWatermarkImagePath));

  if (useImageOverlay) {
    const imgPath =
      watermark.type === 'text'
        ? options.resolvedTextWatermarkImagePath!
        : watermark.imagePath!.trim();
    const wmIdx = ensureInput(imgPath);
    const { xExpr, yExpr } = resolveOverlayPosition(watermark.position, margin);
    const lines = [
      `[${wmIdx}:v]format=rgba,colorchannelmixer=aa=${opacity.toFixed(3)}[wm_img]`,
      `${inputPad}[wm_img]overlay=${xExpr}:${yExpr}:eof_action=repeat[v_wm]`
    ];
    if (watermark.type === 'text' && options.supportsDrawtext === false) {
      warnings.push('当前 FFmpeg 未内置 drawtext 滤镜，已自动通过透明图层渲染文字水印');
    }
    return { filterLines: lines, outputPad: '[v_wm]', warnings };
  }

  if (watermark.type === 'text') {
    const text = (watermark.text ?? '').trim();
    if (!text) {
      return { filterLines: [], outputPad: inputPad, warnings };
    }

    if (options.supportsDrawtext === false) {
      warnings.push('当前 FFmpeg 未内置 drawtext 滤镜，导出执行时将自动渲染透明文字图层叠加');
    }

    const fontSize = Math.max(12, Math.min(200, Math.round(watermark.fontSize ?? 28)));
    const fontColor = normalizeColorForDrawtext(watermark.fontColor ?? '#FFFFFF');
    const fontFile =
      options.fontFileOverride ??
      resolveSystemFontFile(options.platform ?? process.platform);
    const { xExpr, yExpr } = resolveDrawtextPosition(watermark.position, margin);
    const fontPart = fontFile ? `fontfile='${escapeFilterPath(fontFile)}':` : '';
    const line = `${inputPad}drawtext=${fontPart}text='${escapeDrawtextText(text)}':fontsize=${fontSize}:fontcolor=${fontColor}@${opacity.toFixed(2)}:x=${xExpr}:y=${yExpr}:shadowcolor=black@0.45:shadowx=1:shadowy=1[v_wm]`;
    return { filterLines: [line], outputPad: '[v_wm]', warnings };
  }

  return { filterLines: [], outputPad: inputPad, warnings };
}

function resolveOverlayPosition(
  pos: WatermarkSettings['position'],
  margin: number
): { xExpr: string; yExpr: string } {
  switch (pos) {
    case 'top-left':
      return { xExpr: `${margin}`, yExpr: `${margin}` };
    case 'top-right':
      return { xExpr: `W-w-${margin}`, yExpr: `${margin}` };
    case 'bottom-left':
      return { xExpr: `${margin}`, yExpr: `H-h-${margin}` };
    case 'center':
      return { xExpr: '(W-w)/2', yExpr: '(H-h)/2' };
    case 'bottom-right':
    default:
      return { xExpr: `W-w-${margin}`, yExpr: `H-h-${margin}` };
  }
}

function resolveDrawtextPosition(
  pos: WatermarkSettings['position'],
  margin: number
): { xExpr: string; yExpr: string } {
  switch (pos) {
    case 'top-left':
      return { xExpr: `${margin}`, yExpr: `${margin}` };
    case 'top-right':
      return { xExpr: `w-tw-${margin}`, yExpr: `${margin}` };
    case 'bottom-left':
      return { xExpr: `${margin}`, yExpr: `h-th-${margin}` };
    case 'center':
      return { xExpr: '(w-tw)/2', yExpr: '(h-th)/2' };
    case 'bottom-right':
    default:
      return { xExpr: `w-tw-${margin}`, yExpr: `h-th-${margin}` };
  }
}

function normalizeColorForDrawtext(raw: string): string {
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `0x${trimmed.slice(1)}`;
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `0x${r}${r}${g}${g}${b}${b}`;
  }
  return trimmed || 'white';
}

function resolveActiveWatermark(
  spec: JobSpec,
  videoClips: TrackClip[]
): WatermarkSettings | null {
  if (spec.watermark?.enabled) {
    return spec.watermark;
  }
  const clipWm = videoClips.find((c) => c.watermark?.enabled)?.watermark;
  return clipWm ?? null;
}

function collectIndependentAudioClips(
  audioTracks: TimelineTrack[],
  v1MediaIds: Set<string>,
  spec: JobSpec
): Array<{ clip: TrackClip; trackMuted: boolean }> {
  const result: Array<{ clip: TrackClip; trackMuted: boolean }> = [];
  for (const track of audioTracks) {
    for (const clip of track.clips) {
      if (clip.sourceOutSec <= clip.sourceInSec + 0.01) {
        continue;
      }
      // If A1 carries mirror audio for a V1 video asset, V1 already emits that synced audio
      const src = spec.mediaSources?.[clip.mediaId];
      const isA1VideoMirror =
        track.id === 'a1' &&
        v1MediaIds.has(clip.mediaId) &&
        (src ? src.hasVideo : true);
      if (isA1VideoMirror) {
        continue;
      }
      result.push({ clip, trackMuted: track.muted });
    }
  }
  return result;
}

function findMirrorA1Clip(
  a1Clips: TrackClip[],
  videoClip: TrackClip,
  clipIndex: number
): TrackClip | undefined {
  const sameMedia = a1Clips.filter((c) => c.mediaId === videoClip.mediaId);
  if (sameMedia.length === 0) {
    return undefined;
  }
  return (
    sameMedia.find(
      (c) =>
        Math.abs(c.timelineStartSec - videoClip.timelineStartSec) < 0.05 &&
        Math.abs(c.sourceInSec - videoClip.sourceInSec) < 0.05
    ) ??
    sameMedia[clipIndex] ??
    sameMedia[0]
  );
}

function resolveClipSource(spec: JobSpec, clip: TrackClip): JobMediaSource {
  const mapped = spec.mediaSources?.[clip.mediaId];
  if (mapped) {
    return mapped;
  }
  if (spec.inputPaths.length === 1) {
    return {
      filePath: spec.inputPaths[0]!,
      durationSec: Math.max(clip.sourceOutSec, 1),
      hasAudio: clip.trackType === 'audio' ? true : spec.audioCodec !== 'none',
      hasVideo: clip.trackType === 'video'
    };
  }
  throw createErrorInfo(
    'MISSING_MEDIA_SOURCE',
    `找不到时间轴片段「${clip.label}」对应的本地源文件信息`,
    '请重新导入缺失素材或保存后重新打开工程。'
  );
}

function findSourceForPath(
  spec: JobSpec,
  filePath: string
): JobMediaSource | undefined {
  return Object.values(spec.mediaSources ?? {}).find(
    (src) => src.filePath === filePath
  );
}

function findMediaIdForPath(
  spec: JobSpec,
  filePath: string
): string | undefined {
  for (const [id, src] of Object.entries(spec.mediaSources ?? {})) {
    if (src.filePath === filePath) {
      return id;
    }
  }
  return undefined;
}

function resolveTargetCanvasDimensions(
  spec: JobSpec,
  firstClip: TrackClip,
  firstSource: JobMediaSource,
  multiClip: boolean
): { width: number; height: number } | null {
  if (spec.width && spec.height) {
    return {
      width: ensureEven(spec.width),
      height: ensureEven(spec.height)
    };
  }

  if (!multiClip) {
    return null;
  }

  // Compute post-transform canvas dimensions from first clip when concatenating multiple clips
  let baseW = firstSource.width ?? 1920;
  let baseH = firstSource.height ?? 1080;
  const t = firstClip.transform ?? spec.transform;
  if (t?.crop && t.crop.width > 0 && t.crop.height > 0) {
    baseW = t.crop.width <= 1 ? baseW * t.crop.width : Math.min(baseW, t.crop.width);
    baseH = t.crop.height <= 1 ? baseH * t.crop.height : Math.min(baseH, t.crop.height);
  }
  if (t && (t.rotationDeg === 90 || t.rotationDeg === 270)) {
    const tmp = baseW;
    baseW = baseH;
    baseH = tmp;
  }
  if (t) {
    const sx = t.uniformScale ? t.scale : t.scaleX;
    const sy = t.uniformScale ? t.scale : t.scaleY;
    baseW *= sx;
    baseH *= sy;
  }
  return {
    width: ensureEven(baseW),
    height: ensureEven(baseH)
  };
}

function ensureEven(val: number): number {
  const rounded = Math.max(2, Math.round(val));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

const AUDIO_ONLY_EXTENSIONS = new Set([
  '.mp3',
  '.aac',
  '.m4a',
  '.wav',
  '.flac',
  '.ogg',
  '.opus',
  '.wma',
  '.aiff'
]);

function buildAudioProcessGraph(spec: JobSpec): FilterGraphPlan {
  if (spec.inputPaths.length === 0) {
    throw createErrorInfo(
      'EMPTY_INPUT_PATHS',
      '缺少待处理的音视频输入文件路径',
      '请先选择至少一个媒体文件。'
    );
  }

  const opts = spec.audioOptions ?? { operation: 'extract' };
  const primaryPath = spec.inputPaths[0]!;
  const primarySource = findSourceForPath(spec, primaryPath);
  const durationSec = Math.max(0, opts.durationSec ?? primarySource?.durationSec ?? 0);
  const warnings: string[] = [];

  if (opts.operation === 'mute') {
    return {
      inputs: [primaryPath],
      filterComplex: null,
      videoMap: '0:v:0?',
      audioMap: null,
      hasVideoOutput: true,
      hasAudioOutput: false,
      usesVideoFilter: false,
      usesAudioFilter: false,
      estimatedDurationSec: durationSec,
      warnings
    };
  }

  if (opts.operation === 'extract') {
    const postFilters = buildAudioPostProcessFilters(opts, durationSec);
    return {
      inputs: [primaryPath],
      filterComplex: postFilters.length > 0 ? `[0:a]${postFilters.join(',')}[a_out]` : null,
      videoMap: null,
      audioMap: postFilters.length > 0 ? '[a_out]' : '0:a:0',
      hasVideoOutput: false,
      hasAudioOutput: true,
      usesVideoFilter: false,
      usesAudioFilter: postFilters.length > 0,
      estimatedDurationSec: durationSec,
      warnings
    };
  }

  if (opts.operation === 'replace') {
    const replacementPath = (opts.bgmPath ?? spec.inputPaths[1] ?? '').trim();
    if (!replacementPath) {
      throw createErrorInfo(
        'MISSING_AUDIO_SOURCE',
        '请先选择用于替换原声的音频文件',
        '可以从已导入素材挑选或打开本地 MP3/AAC/WAV 音频文件。'
      );
    }

    const bgmVol = clampNumber(opts.bgmVolume ?? 1, 0, 4);
    const filters: string[] = [];
    if (Math.abs(bgmVol - 1) > 0.005) {
      filters.push(`volume=${bgmVol.toFixed(3)}`);
    }
    filters.push(...buildAudioPostProcessFilters(opts, durationSec));

    return {
      inputs: [primaryPath, replacementPath],
      filterComplex: filters.length > 0 ? `[1:a]${filters.join(',')}[a_out]` : null,
      videoMap: '0:v:0?',
      audioMap: filters.length > 0 ? '[a_out]' : '1:a:0',
      shortest: true,
      hasVideoOutput: true,
      hasAudioOutput: true,
      usesVideoFilter: false,
      usesAudioFilter: filters.length > 0,
      estimatedDurationSec: durationSec,
      warnings
    };
  }

  if (opts.operation === 'mix-bgm') {
    const bgmPath = (opts.bgmPath ?? spec.inputPaths[1] ?? '').trim();
    if (!bgmPath) {
      throw createErrorInfo(
        'MISSING_AUDIO_SOURCE',
        '请先选择要混入的背景音乐（BGM）文件',
        '可以从已导入素材挑选或打开本地音频文件。'
      );
    }

    const origVol = clampNumber(opts.originalVolume ?? 1, 0, 4);
    const bgmVol = clampNumber(opts.bgmVolume ?? 0.35, 0, 4);
    const postFilters = buildAudioPostProcessFilters(opts, durationSec);
    const postChain = postFilters.length > 0 ? `,${postFilters.join(',')}` : '';

    if (primarySource && !primarySource.hasAudio) {
      warnings.push('原视频不含音轨，将仅混入所选背景音乐并对齐视频时长');
      const bgmChain = [
        'aresample=48000',
        'aformat=sample_fmts=fltp:channel_layouts=stereo',
        `volume=${bgmVol.toFixed(3)}`,
        ...postFilters
      ];
      return {
        inputs: [primaryPath, bgmPath],
        filterComplex: `[1:a]${bgmChain.join(',')}[a_out]`,
        videoMap: '0:v:0?',
        audioMap: '[a_out]',
        shortest: true,
        hasVideoOutput: true,
        hasAudioOutput: true,
        usesVideoFilter: false,
        usesAudioFilter: true,
        estimatedDurationSec: durationSec,
        warnings
      };
    }

    const filterComplex = [
      `[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${origVol.toFixed(3)}[a_orig]`,
      `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${bgmVol.toFixed(3)}[a_bgm]`,
      `[a_orig][a_bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0${postChain}[a_out]`
    ].join(';');

    return {
      inputs: [primaryPath, bgmPath],
      filterComplex,
      videoMap: '0:v:0?',
      audioMap: '[a_out]',
      hasVideoOutput: true,
      hasAudioOutput: true,
      usesVideoFilter: false,
      usesAudioFilter: true,
      estimatedDurationSec: durationSec,
      warnings
    };
  }

  // 'normalize' | 'fade'
  const effectiveOpts =
    opts.operation === 'normalize' && opts.loudnorm === undefined
      ? { ...opts, loudnorm: true }
      : opts;
  const audioFilters = buildAudioPostProcessFilters(effectiveOpts, durationSec);
  if (audioFilters.length === 0) {
    audioFilters.push('anull');
  }

  const outExt = extname(spec.outputPath).toLowerCase();
  const inExt = extname(primaryPath).toLowerCase();
  const isAudioOutput =
    AUDIO_ONLY_EXTENSIONS.has(outExt) ||
    (primarySource ? !primarySource.hasVideo : AUDIO_ONLY_EXTENSIONS.has(inExt));

  return {
    inputs: [primaryPath],
    filterComplex: `[0:a]${audioFilters.join(',')}[a_out]`,
    videoMap: isAudioOutput ? null : '0:v:0?',
    audioMap: '[a_out]',
    hasVideoOutput: !isAudioOutput,
    hasAudioOutput: true,
    usesVideoFilter: false,
    usesAudioFilter: true,
    estimatedDurationSec: durationSec,
    warnings
  };
}

function buildAudioPostProcessFilters(
  opts: NonNullable<JobSpec['audioOptions']>,
  durationSec: number
): string[] {
  const filters: string[] = [];
  if (opts.gainDb !== undefined && Math.abs(opts.gainDb) > 0.05) {
    filters.push(`volume=${opts.gainDb.toFixed(1)}dB`);
  }
  if (opts.loudnorm) {
    filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  }
  if (opts.fadeInSec !== undefined && opts.fadeInSec > 0.01) {
    filters.push(`afade=t=in:st=0:d=${opts.fadeInSec.toFixed(3)}`);
  }
  if (opts.fadeOutSec !== undefined && opts.fadeOutSec > 0.01) {
    const fadeOutDur = opts.fadeOutSec;
    const startSec = durationSec > fadeOutDur ? durationSec - fadeOutDur : 0;
    filters.push(`afade=t=out:st=${startSec.toFixed(3)}:d=${fadeOutDur.toFixed(3)}`);
  }
  return filters;
}

function buildSubtitleGraph(
  spec: JobSpec,
  options: FilterGraphOptions
): FilterGraphPlan {
  if (spec.inputPaths.length === 0) {
    throw createErrorInfo('EMPTY_INPUT_PATHS', '缺少输入视频文件路径', '请先导入并选择一个视频。');
  }
  const subOpts = spec.subtitleOptions;
  if (!subOpts?.subtitlePath?.trim()) {
    throw createErrorInfo(
      'MISSING_SUBTITLE_FILE',
      '请先选择 SRT / ASS / VTT 字幕文件',
      '点击选择本地字幕文件后重试。'
    );
  }

  const primaryPath = spec.inputPaths[0]!;
  const subtitlePath = subOpts.subtitlePath.trim();
  const primarySource = findSourceForPath(spec, primaryPath);
  const durationSec = Math.max(0, primarySource?.durationSec ?? 0);
  const hasAudio = primarySource ? primarySource.hasAudio : spec.audioCodec !== 'none';
  const warnings: string[] = [];

  if (subOpts.mode === 'soft-mux') {
    const outExt = extname(spec.outputPath).replace(/^\./, '').toLowerCase();
    const container = spec.container ?? (outExt || 'mp4');
    if (container === 'webm') {
      throw createErrorInfo(
        'SUBTITLE_CONTAINER_UNSUPPORTED',
        'WebM 容器不支持软封装 SRT/ASS 字幕流',
        '请将输出容器切换为 MP4 / MKV，或改用「硬烧录到画面」模式。'
      );
    }
    const subExt = extname(subtitlePath).toLowerCase();
    const subtitleCodec =
      container === 'mkv'
        ? subExt === '.ass' || subExt === '.ssa'
          ? 'ass'
          : 'srt'
        : 'mov_text';

    return {
      inputs: [primaryPath, subtitlePath],
      filterComplex: null,
      videoMap: '0:v:0?',
      audioMap: hasAudio ? '0:a:0?' : null,
      subtitleMap: '1:0',
      subtitleCodec,
      hasVideoOutput: true,
      hasAudioOutput: hasAudio,
      usesVideoFilter: false,
      usesAudioFilter: false,
      estimatedDurationSec: durationSec,
      warnings
    };
  }

  // burn-in mode
  const position = subOpts.position ?? 'bottom';
  if (options.renderedSubtitleCues && options.renderedSubtitleCues.length > 0) {
    const inputs: string[] = [primaryPath];
    const lines: string[] = ['[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2[v_sub_0]'];
    const yExpr = position === 'top' ? '36' : 'H-h-42';

    for (let i = 0; i < options.renderedSubtitleCues.length; i++) {
      const cue = options.renderedSubtitleCues[i]!;
      const inIdx = inputs.length;
      inputs.push(cue.pngPath);
      const prevPad = `[v_sub_${i}]`;
      const nextPad =
        i === options.renderedSubtitleCues.length - 1 ? '[v_out]' : `[v_sub_${i + 1}]`;
      lines.push(
        `${prevPad}[${inIdx}:v]overlay=x=(W-w)/2:y=${yExpr}:eof_action=repeat:enable='between(t,${cue.startSec.toFixed(3)},${cue.endSec.toFixed(3)})'${nextPad}`
      );
    }

    warnings.push('当前 FFmpeg 未内置 libass/subtitles 滤镜，已自动通过透明图层渲染中文硬烧录字幕');
    return {
      inputs,
      filterComplex: lines.join(';'),
      videoMap: '[v_out]',
      audioMap: hasAudio ? '0:a:0?' : null,
      hasVideoOutput: true,
      hasAudioOutput: hasAudio,
      usesVideoFilter: true,
      usesAudioFilter: false,
      estimatedDurationSec: durationSec,
      warnings
    };
  }

  if (options.supportsSubtitles === false) {
    warnings.push('当前 FFmpeg 未内置 libass/subtitles 滤镜，实际导出时将自动渲染透明字幕图层逐句叠加');
  }

  const fontSize = Math.max(12, Math.min(96, Math.round(subOpts.fontSize ?? 24)));
  const alignment = position === 'top' ? 6 : 2;
  const primaryColour = toAssBgrColor(subOpts.fontColor ?? '#FFFFFF');
  const filterComplex = `[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2,subtitles='${escapeFilterPath(subtitlePath)}':force_style='FontSize=${fontSize},PrimaryColour=${primaryColour},Alignment=${alignment}'[v_out]`;

  return {
    inputs: [primaryPath],
    filterComplex,
    videoMap: '[v_out]',
    audioMap: hasAudio ? '0:a:0?' : null,
    hasVideoOutput: true,
    hasAudioOutput: hasAudio,
    usesVideoFilter: true,
    usesAudioFilter: false,
    estimatedDurationSec: durationSec,
    warnings
  };
}

function buildFrameExtractGraph(spec: JobSpec): FilterGraphPlan {
  if (spec.inputPaths.length === 0) {
    throw createErrorInfo('EMPTY_INPUT_PATHS', '缺少待截帧的视频文件', '请先选择本地视频文件。');
  }
  const primaryPath = spec.inputPaths[0]!;
  const primarySource = findSourceForPath(spec, primaryPath);
  const durationSec = Math.max(0, primarySource?.durationSec ?? 0);
  const frameOpts = spec.frameExtractOptions ?? {
    mode: 'single',
    timestampSec: 0,
    imageFormat: 'jpg',
    outputDir: '.'
  };

  if (frameOpts.mode === 'keyframes') {
    return {
      inputs: [primaryPath],
      filterComplex: "[0:v]select='eq(pict_type,I)'[v_out]",
      videoMap: '[v_out]',
      audioMap: null,
      hasVideoOutput: true,
      hasAudioOutput: false,
      usesVideoFilter: true,
      usesAudioFilter: false,
      estimatedDurationSec: durationSec,
      warnings: []
    };
  }

  if (frameOpts.mode === 'interval') {
    const intervalSec = Math.max(0.1, frameOpts.intervalSec ?? 1);
    return {
      inputs: [primaryPath],
      filterComplex: `[0:v]fps=1/${intervalSec.toFixed(3)}[v_out]`,
      videoMap: '[v_out]',
      audioMap: null,
      hasVideoOutput: true,
      hasAudioOutput: false,
      usesVideoFilter: true,
      usesAudioFilter: false,
      estimatedDurationSec: durationSec,
      warnings: []
    };
  }

  return {
    inputs: [primaryPath],
    filterComplex: null,
    videoMap: '0:v:0?',
    audioMap: null,
    hasVideoOutput: true,
    hasAudioOutput: false,
    usesVideoFilter: false,
    usesAudioFilter: false,
    estimatedDurationSec: 1,
    warnings: []
  };
}

function toAssBgrColor(hexColor: string): string {
  const clean = hexColor.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = clean.slice(0, 2).toUpperCase();
    const g = clean.slice(2, 4).toUpperCase();
    const b = clean.slice(4, 6).toUpperCase();
    return `&H00${b}${g}${r}`;
  }
  return '&H00FFFFFF';
}
