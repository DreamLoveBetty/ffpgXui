import { basename, extname, join, parse, resolve } from 'node:path';
import { JobSpecSchema } from '../../shared/schemas';
import type { HwAccelCapabilities, JobSpec } from '../../shared/types';
import { createErrorInfo } from './errorTranslator';
import { buildFilterGraph, type FilterGraphOptions } from './filterGraphBuilder';
import {
  assertSafeOutputPath,
  collectProtectedInputPaths,
  isPathCollidingWithInputs,
  resolveSafeOutputPath
} from './outputPathGuard';

export interface CompileJobOptions extends FilterGraphOptions {
  hwAccel?: HwAccelCapabilities | null;
  enableHwAccel?: boolean;
  safeOutputPath?: string;
  actualWritePath?: string;
  passLogPrefix?: string;
  existsFn?: (p: string) => boolean;
}

export interface TargetSizeBitratePlan {
  targetSizeMb: number;
  durationSec: number;
  targetVideoKbps: number;
  targetAudioKbps: number;
  underflowRisk: boolean;
  recommendedMinMb: number;
  warning?: string;
}

export interface CompiledCommand {
  argv: string[];
  pass1Argv?: string[];
  commandLine: string;
  safeOutputPath: string;
  actualWritePath: string;
  selectedVideoEncoder: string;
  selectedAudioEncoder: string;
  isHardwareEncoder: boolean;
  softwareFallbackEncoder: string | null;
  warnings: string[];
  estimatedDurationSec: number;
  targetSizePlan?: TargetSizeBitratePlan;
}

const MIN_SAFE_VIDEO_BITRATE_KBPS = 120;

/**
 * Computes target video/audio bitrates for a target file size (MB) and detects underflow risks.
 */
export function computeTargetSizeBitrate(
  targetSizeMb: number,
  durationSec: number,
  hasAudio: boolean,
  requestedAudioKbps?: number
): TargetSizeBitratePlan {
  const safeDur = Math.max(0.5, durationSec);
  const effectiveMb = Math.max(0.1, targetSizeMb);
  // Reserve 4% container/muxing overhead headroom
  const totalBits = effectiveMb * 8 * 1024 * 1024 * 0.96;
  const totalKbps = totalBits / safeDur / 1000;

  let targetAudioKbps = 0;
  if (hasAudio) {
    targetAudioKbps =
      requestedAudioKbps !== undefined
        ? Math.max(32, Math.round(requestedAudioKbps))
        : totalKbps < 450
          ? 64
          : 96;
  }

  const rawVideoKbps = Math.floor(totalKbps - targetAudioKbps);
  const minTotalBits = (MIN_SAFE_VIDEO_BITRATE_KBPS + targetAudioKbps) * safeDur * 1000;
  const recommendedMinMb = Math.max(
    0.2,
    Math.ceil((minTotalBits / (8 * 1024 * 1024 * 0.96)) * 10) / 10
  );

  if (rawVideoKbps < MIN_SAFE_VIDEO_BITRATE_KBPS) {
    return {
      targetSizeMb: effectiveMb,
      durationSec: safeDur,
      targetVideoKbps: MIN_SAFE_VIDEO_BITRATE_KBPS,
      targetAudioKbps,
      underflowRisk: true,
      recommendedMinMb,
      warning: `目标体积（${effectiveMb} MB）对于 ${safeDur.toFixed(1)} 秒视频码率过低（< ${MIN_SAFE_VIDEO_BITRATE_KBPS} kbps），已触发码率下溢保护并回落安全保底编码（建议设置不低于 ${recommendedMinMb} MB）`
    };
  }

  return {
    targetSizeMb: effectiveMb,
    durationSec: safeDur,
    targetVideoKbps: rawVideoKbps,
    targetAudioKbps,
    underflowRisk: false,
    recommendedMinMb
  };
}

/**
 * Filters and validates `advancedExtraArgs` so users cannot inject a source path as an output sink.
 */
export function sanitizeAdvancedExtraArgs(
  extraArgs: string[] | undefined,
  protectedInputPaths: string[],
  platform: NodeJS.Platform = process.platform
): string[] {
  if (!extraArgs || extraArgs.length === 0) {
    return [];
  }
  const sanitized: string[] = [];
  for (const raw of extraArgs) {
    const token = raw.trim();
    if (!token) continue;
    // Block any argument resolving to a protected input source path
    if (!token.startsWith('-')) {
      if (isPathCollidingWithInputs(token, protectedInputPaths, platform)) {
        throw createErrorInfo(
          'OVERWRITE_FORBIDDEN',
          '安全保护已拦截自定义参数：禁止在附加参数中指定源文件作为输出路径',
          '请移除指向原文件的路径参数后重试。'
        );
      }
    }
    sanitized.push(token);
  }
  return sanitized;
}

/**
 * Pure compiler transforming a typed `JobSpec` into a safe `argv[]` array (never shell-concatenated)
 * plus human-readable preview metadata.
 */
export function compileJobCommand(
  rawSpec: JobSpec,
  options: CompileJobOptions = {}
): CompiledCommand {
  const parsed = JobSpecSchema.safeParse(rawSpec);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw createErrorInfo(
      'INVALID_JOB_SPEC',
      `导出任务参数校验失败（${issue?.path.join('.') || 'jobSpec'}）：${issue?.message ?? '格式无效'}`,
      '请检查导出参数、输入文件与输出路径配置后重试。'
    );
  }
  const spec = parsed.data;
  const platform = options.platform ?? process.platform;
  const protectedInputs = collectProtectedInputPaths(spec);
  const sanitizedExtraArgs = sanitizeAdvancedExtraArgs(
    spec.advancedExtraArgs,
    protectedInputs,
    platform
  );

  const warnings: string[] = [];
  const graph = buildFilterGraph(spec, {
    supportsDrawtext: options.supportsDrawtext,
    supportsSubtitles: options.supportsSubtitles,
    resolvedTextWatermarkImagePath: options.resolvedTextWatermarkImagePath,
    renderedSubtitleCues: options.renderedSubtitleCues,
    platform,
    fontFileOverride: options.fontFileOverride
  });
  warnings.push(...graph.warnings);

  let safeOutputPath: string;
  if (options.safeOutputPath) {
    safeOutputPath = resolve(options.safeOutputPath);
  } else if (spec.kind === 'frame-extract') {
    const frameOpts = spec.frameExtractOptions;
    const targetDir = resolve(frameOpts?.outputDir ?? spec.outputPath);
    const stem = parse(spec.inputPaths[0] ?? 'video').name;
    const ext = frameOpts?.imageFormat ?? 'jpg';
    if (frameOpts?.mode === 'single') {
      const tsLabel = String(Math.round((frameOpts.timestampSec ?? 0) * 10) / 10).replace('.', '_');
      const res = resolveSafeOutputPath({
        inputPaths: protectedInputs,
        desiredOutputPath: join(targetDir, `${stem}_frame_${tsLabel}.${ext}`),
        existsFn: options.existsFn,
        platform
      });
      safeOutputPath = res.safeOutputPath;
    } else {
      safeOutputPath = targetDir;
    }
  } else {
    const outputResolution = resolveSafeOutputPath({
      inputPaths: protectedInputs,
      desiredOutputPath: spec.outputPath,
      existsFn: options.existsFn,
      platform
    });
    safeOutputPath = outputResolution.safeOutputPath;
    if (outputResolution.renamedFromCollision && outputResolution.reason) {
      warnings.push(`${outputResolution.reason}：${basename(safeOutputPath)}`);
    }
  }

  assertSafeOutputPath(safeOutputPath, protectedInputs, platform);

  const actualWritePath = options.actualWritePath
    ? resolve(options.actualWritePath)
    : spec.kind === 'frame-extract' && spec.frameExtractOptions?.mode !== 'single'
      ? join(
          safeOutputPath,
          `${parse(spec.inputPaths[0] ?? 'video').name}_${spec.frameExtractOptions?.mode ?? 'frames'}_%04d.${spec.frameExtractOptions?.imageFormat ?? 'jpg'}`
        )
      : safeOutputPath;

  if (spec.kind === 'frame-extract') {
    return compileFrameExtractCommand(
      spec,
      graph,
      safeOutputPath,
      actualWritePath,
      sanitizedExtraArgs,
      warnings
    );
  }

  const container = inferContainer(spec, safeOutputPath);
  const isGif = container === 'gif' || spec.kind === 'gif';
  const isTargetSize =
    spec.kind === 'target-size' || spec.qualityMode === 'target-size';

  let targetSizePlan: TargetSizeBitratePlan | undefined;
  let effectiveSpec = spec;
  if (isTargetSize) {
    const durationForCalc =
      graph.estimatedDurationSec > 0 ? graph.estimatedDurationSec : 10;
    if (graph.estimatedDurationSec <= 0) {
      warnings.push('未检测到视频时长，预览暂按 10 秒估算目标码率（实际导出将自动读取精确时长）');
    }
    targetSizePlan = computeTargetSizeBitrate(
      spec.targetSizeMb ?? 10,
      durationForCalc,
      graph.hasAudioOutput,
      spec.audioBitrateKbps
    );
    if (targetSizePlan.warning) {
      warnings.push(targetSizePlan.warning);
    }
    effectiveSpec = {
      ...spec,
      preferHardwareAccel: false,
      audioBitrateKbps:
        targetSizePlan.targetAudioKbps > 0
          ? targetSizePlan.targetAudioKbps
          : spec.audioBitrateKbps,
      ...(targetSizePlan.underflowRisk
        ? { qualityMode: 'crf', crf: 32 }
        : {
            qualityMode: 'bitrate',
            videoBitrateKbps: targetSizePlan.targetVideoKbps
          })
    };
  }

  const encoderChoice = selectVideoEncoder(
    effectiveSpec,
    container,
    graph.usesVideoFilter,
    options,
    warnings
  );
  const audioChoice = selectAudioEncoder(
    effectiveSpec,
    container,
    graph.hasAudioOutput,
    graph.usesAudioFilter,
    isGif,
    warnings
  );

  const buildInputPrefixArgs = (): string[] => {
    const out: string[] = ['-y', '-hide_banner'];
    const gifStart = isGif ? spec.gifOptions?.startSec : undefined;
    const gifDur = isGif ? spec.gifOptions?.durationSec : undefined;
    const trimStart = Math.max(0, gifStart ?? spec.trimStartSec ?? 0);
    const trimEnd = spec.trimEndSec;
    const applyInputTrim =
      spec.kind !== 'video-edit' &&
      spec.kind !== 'audio-process' &&
      spec.kind !== 'subtitle' &&
      (trimStart > 0 || (trimEnd !== undefined && trimEnd > trimStart) || (gifDur !== undefined && gifDur > 0));

    for (let i = 0; i < graph.inputs.length; i++) {
      if (applyInputTrim && i === 0) {
        if (trimStart > 0) {
          out.push('-ss', trimStart.toFixed(3));
        }
        if (gifDur !== undefined && gifDur > 0) {
          out.push('-t', gifDur.toFixed(3));
        } else if (trimEnd !== undefined && trimEnd > trimStart) {
          out.push('-t', (trimEnd - trimStart).toFixed(3));
        }
      }
      out.push('-i', graph.inputs[i]!);
    }
    return out;
  };

  const prefixArgs = buildInputPrefixArgs();
  const argv: string[] = [...prefixArgs];

  if (graph.filterComplex) {
    argv.push('-filter_complex', graph.filterComplex);
  }

  if (graph.hasVideoOutput && graph.videoMap && (isGif || encoderChoice.encoder !== 'none')) {
    argv.push('-map', graph.videoMap);
  } else {
    argv.push('-vn');
  }

  if (graph.hasAudioOutput && graph.audioMap && audioChoice.encoder !== 'none' && !isGif) {
    argv.push('-map', graph.audioMap);
  } else {
    argv.push('-an');
  }

  if (graph.subtitleMap && graph.subtitleCodec) {
    argv.push('-map', graph.subtitleMap, '-c:s', graph.subtitleCodec);
  }

  // Video encoder options
  if (isGif) {
    argv.push('-loop', '0');
  } else if (graph.hasVideoOutput && encoderChoice.encoder !== 'none') {
    argv.push('-c:v', encoderChoice.encoder);

    if (encoderChoice.encoder !== 'copy') {
      if (!graph.filterComplex) {
        argv.push('-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2');
      }
      if (effectiveSpec.fps && !graph.filterComplex) {
        argv.push('-r', String(Math.round(effectiveSpec.fps)));
      }
      argv.push(
        ...buildVideoQualityArgs(effectiveSpec, encoderChoice.encoder, container)
      );
    }
  }

  // Audio encoder options
  if (!isGif && graph.hasAudioOutput && audioChoice.encoder !== 'none') {
    argv.push('-c:a', audioChoice.encoder);
    if (audioChoice.encoder !== 'copy') {
      const audioBitrate = effectiveSpec.audioBitrateKbps ?? 128;
      if (audioChoice.encoder !== 'flac' && audioChoice.encoder !== 'pcm_s16le') {
        argv.push('-b:a', `${Math.round(audioBitrate)}k`);
      }
      if (audioChoice.encoder === 'aac') {
        argv.push('-ac', '2');
      }
    }
  }

  if (graph.shortest) {
    argv.push('-shortest');
  }

  const useTwoPass =
    Boolean(targetSizePlan && !targetSizePlan.underflowRisk) &&
    encoderChoice.encoder !== 'copy' &&
    encoderChoice.encoder !== 'none';

  let pass1Argv: string[] | undefined;
  if (useTwoPass) {
    const passPrefix = options.passLogPrefix ?? '.ffpgx_pass';
    pass1Argv = [
      ...prefixArgs,
      ...(graph.filterComplex ? ['-filter_complex', graph.filterComplex] : []),
      ...(graph.videoMap ? ['-map', graph.videoMap] : []),
      '-c:v',
      encoderChoice.encoder,
      ...(!graph.filterComplex ? ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'] : []),
      ...buildVideoQualityArgs(effectiveSpec, encoderChoice.encoder, container),
      '-pass:v',
      '1',
      '-passlogfile:v',
      passPrefix,
      '-an',
      '-f',
      'null',
      '-'
    ];
    argv.push('-pass:v', '2', '-passlogfile:v', passPrefix);
  }

  if (container === 'mp4' || container === 'mov') {
    argv.push('-movflags', '+faststart');
  }

  if (sanitizedExtraArgs.length > 0) {
    argv.push(...sanitizedExtraArgs);
  }

  argv.push(actualWritePath);

  const previewArgv =
    actualWritePath === safeOutputPath
      ? argv
      : [...argv.slice(0, -1), safeOutputPath];

  return {
    argv,
    ...(pass1Argv ? { pass1Argv } : {}),
    commandLine: formatCommandPreview(previewArgv),
    safeOutputPath,
    actualWritePath,
    selectedVideoEncoder: isGif ? 'gif' : encoderChoice.encoder,
    selectedAudioEncoder: isGif ? 'none' : audioChoice.encoder,
    isHardwareEncoder: !isGif && encoderChoice.isHardware,
    softwareFallbackEncoder: !isGif ? encoderChoice.softwareFallback : null,
    warnings,
    estimatedDurationSec: graph.estimatedDurationSec,
    ...(targetSizePlan ? { targetSizePlan } : {})
  };
}

function compileFrameExtractCommand(
  spec: JobSpec,
  graph: ReturnType<typeof buildFilterGraph>,
  safeOutputPath: string,
  actualWritePath: string,
  sanitizedExtraArgs: string[],
  warnings: string[]
): CompiledCommand {
  const frameOpts = spec.frameExtractOptions ?? {
    mode: 'single',
    timestampSec: 0,
    imageFormat: 'jpg',
    outputDir: safeOutputPath
  };

  const argv: string[] = ['-y', '-hide_banner'];
  if (frameOpts.mode === 'single' && (frameOpts.timestampSec ?? 0) > 0) {
    argv.push('-ss', (frameOpts.timestampSec ?? 0).toFixed(3));
  }
  argv.push('-i', graph.inputs[0]!);

  if (graph.filterComplex) {
    argv.push('-filter_complex', graph.filterComplex);
  }
  if (graph.videoMap) {
    argv.push('-map', graph.videoMap);
  }
  argv.push('-an');

  if (frameOpts.mode === 'single') {
    argv.push('-frames:v', '1');
  } else {
    argv.push('-fps_mode', 'vfr');
  }

  if (frameOpts.imageFormat === 'jpg' || frameOpts.imageFormat === 'webp') {
    argv.push('-q:v', '2');
  }

  if (sanitizedExtraArgs.length > 0) {
    argv.push(...sanitizedExtraArgs);
  }

  argv.push(actualWritePath);

  return {
    argv,
    commandLine: formatCommandPreview(argv),
    safeOutputPath,
    actualWritePath,
    selectedVideoEncoder: frameOpts.imageFormat,
    selectedAudioEncoder: 'none',
    isHardwareEncoder: false,
    softwareFallbackEncoder: null,
    warnings,
    estimatedDurationSec: graph.estimatedDurationSec
  };
}

function inferContainer(spec: JobSpec, safeOutputPath: string): NonNullable<JobSpec['container']> {
  if (spec.kind === 'audio-process' && spec.audioOptions?.operation === 'extract' && spec.audioOptions.outputFormat) {
    return spec.audioOptions.outputFormat;
  }
  if (spec.container) {
    return spec.container;
  }
  const ext = extname(safeOutputPath).replace(/^\./, '').toLowerCase();
  if (
    ext === 'mp4' ||
    ext === 'mov' ||
    ext === 'mkv' ||
    ext === 'webm' ||
    ext === 'gif' ||
    ext === 'mp3' ||
    ext === 'aac' ||
    ext === 'wav' ||
    ext === 'flac'
  ) {
    return ext;
  }
  if (ext === 'm4a') {
    return 'aac';
  }
  return 'mp4';
}

function selectVideoEncoder(
  spec: JobSpec,
  container: NonNullable<JobSpec['container']>,
  usesVideoFilter: boolean,
  options: CompileJobOptions,
  warnings: string[]
): {
  encoder: string;
  isHardware: boolean;
  softwareFallback: string | null;
} {
  if (container === 'gif' || spec.kind === 'gif' || spec.videoCodec === 'none') {
    return { encoder: 'none', isHardware: false, softwareFallback: null };
  }

  if (spec.forcedVideoEncoder) {
    const forced = spec.forcedVideoEncoder.trim();
    const isSw =
      forced === 'libx264' ||
      forced === 'libx265' ||
      forced === 'libvpx-vp9' ||
      forced === 'libsvtav1' ||
      forced === 'copy';
    const fallback = /265|hevc/i.test(forced) ? 'libx265' : 'libx264';
    return {
      encoder: forced,
      isHardware: !isSw,
      softwareFallback: isSw ? null : fallback
    };
  }

  // Audio-process operations without video filters and subtitle soft-mux default to lossless video copy
  let requested = spec.videoCodec ?? 'auto';
  if (requested === 'auto') {
    if (
      (spec.kind === 'audio-process' && !usesVideoFilter) ||
      (spec.kind === 'subtitle' && spec.subtitleOptions?.mode === 'soft-mux')
    ) {
      requested = 'copy';
    } else {
      requested = container === 'webm' ? 'vp9' : 'h264';
    }
  }

  if (requested === 'copy' && usesVideoFilter) {
    warnings.push('已应用画质、尺寸或滤镜调整，视频流无法直接复制，已自动切换为 H.264 编码');
    requested = 'h264';
  }

  if (requested === 'copy') {
    return { encoder: 'copy', isHardware: false, softwareFallback: null };
  }

  const allowHw =
    (spec.preferHardwareAccel ?? true) &&
    (options.enableHwAccel ?? true) &&
    Boolean(options.hwAccel?.hardwareAvailable);

  if (requested === 'h264') {
    if (allowHw && options.hwAccel?.preferredH264Encoder && options.hwAccel.preferredH264Encoder !== 'libx264') {
      return {
        encoder: options.hwAccel.preferredH264Encoder,
        isHardware: true,
        softwareFallback: 'libx264'
      };
    }
    return { encoder: 'libx264', isHardware: false, softwareFallback: null };
  }

  if (requested === 'h265') {
    if (allowHw && options.hwAccel?.preferredHevcEncoder && options.hwAccel.preferredHevcEncoder !== 'libx265') {
      return {
        encoder: options.hwAccel.preferredHevcEncoder,
        isHardware: true,
        softwareFallback: 'libx265'
      };
    }
    return { encoder: 'libx265', isHardware: false, softwareFallback: null };
  }

  if (requested === 'vp9') {
    return { encoder: 'libvpx-vp9', isHardware: false, softwareFallback: null };
  }

  if (requested === 'av1') {
    return { encoder: 'libsvtav1', isHardware: false, softwareFallback: null };
  }

  return { encoder: 'libx264', isHardware: false, softwareFallback: null };
}

function selectAudioEncoder(
  spec: JobSpec,
  container: NonNullable<JobSpec['container']>,
  hasAudioOutput: boolean,
  usesAudioFilter: boolean,
  isGif: boolean,
  warnings: string[]
): { encoder: string } {
  if (isGif || !hasAudioOutput || spec.audioCodec === 'none') {
    return { encoder: 'none' };
  }

  let requested = spec.audioCodec;
  if (!requested) {
    if (
      spec.kind === 'audio-process' &&
      spec.audioOptions?.operation === 'extract'
    ) {
      const fmt =
        spec.audioOptions.outputFormat ??
        (container === 'mp3' || container === 'wav' || container === 'flac'
          ? container
          : 'aac');
      requested = fmt === 'wav' ? 'pcm_s16le' : fmt;
    } else if (spec.kind === 'subtitle' && !usesAudioFilter) {
      requested = 'copy';
    } else if (container === 'webm') {
      requested = 'opus';
    } else {
      requested = 'aac';
    }
  }
  if (requested === 'copy' && usesAudioFilter) {
    warnings.push('已应用混音或变速音频处理，音频流已自动切换为 AAC 重编码');
    requested = container === 'webm' ? 'opus' : 'aac';
  }

  if (container === 'webm' && (requested === 'aac' || requested === 'mp3')) {
    warnings.push('WebM 容器不支持 AAC/MP3 音频，已自动切换为 Opus 编码');
    requested = 'opus';
  }

  switch (requested) {
    case 'copy':
      return { encoder: 'copy' };
    case 'mp3':
      return { encoder: 'libmp3lame' };
    case 'opus':
      return { encoder: 'libopus' };
    case 'flac':
      return { encoder: 'flac' };
    case 'pcm_s16le':
      return { encoder: 'pcm_s16le' };
    case 'aac':
    default:
      return { encoder: 'aac' };
  }
}

function buildVideoQualityArgs(
  spec: JobSpec,
  encoder: string,
  container: NonNullable<JobSpec['container']>
): string[] {
  const args: string[] = [];
  const pixFmt = spec.pixelFormat ?? 'yuv420p';
  const crf = Math.max(0, Math.min(51, Math.round(spec.crf ?? 21)));
  const useBitrate =
    spec.qualityMode === 'bitrate' &&
    spec.videoBitrateKbps !== undefined &&
    spec.videoBitrateKbps > 0;

  if (encoder.includes('videotoolbox')) {
    if (useBitrate) {
      args.push('-b:v', `${Math.round(spec.videoBitrateKbps!)}k`);
    } else {
      // VideoToolbox uses -q:v (1..100, higher is better quality) instead of -crf
      const qVal = Math.max(35, Math.min(85, Math.round(92 - (crf - 14) * 2.4)));
      args.push('-q:v', String(qVal));
    }
    args.push('-pix_fmt', pixFmt);
    if (encoder.includes('hevc') && (container === 'mp4' || container === 'mov')) {
      args.push('-tag:v', 'hvc1');
    }
    return args;
  }

  if (encoder.includes('nvenc')) {
    if (useBitrate) {
      args.push('-b:v', `${Math.round(spec.videoBitrateKbps!)}k`);
    } else {
      args.push('-cq', String(crf));
    }
    args.push('-preset', 'p4', '-pix_fmt', pixFmt);
    return args;
  }

  if (encoder.includes('qsv')) {
    if (useBitrate) {
      args.push('-b:v', `${Math.round(spec.videoBitrateKbps!)}k`);
    } else {
      args.push('-global_quality', String(crf));
    }
    args.push('-pix_fmt', pixFmt);
    return args;
  }

  if (encoder.includes('amf')) {
    if (useBitrate) {
      args.push('-b:v', `${Math.round(spec.videoBitrateKbps!)}k`);
    } else {
      args.push('-qp_i', String(crf), '-qp_p', String(crf));
    }
    args.push('-pix_fmt', pixFmt);
    return args;
  }

  if (encoder === 'libvpx-vp9') {
    if (useBitrate) {
      args.push('-b:v', `${Math.round(spec.videoBitrateKbps!)}k`);
    } else {
      args.push('-crf', String(spec.crf ?? 30), '-b:v', '0');
    }
    args.push('-row-mt', '1', '-pix_fmt', pixFmt);
    return args;
  }

  if (encoder === 'libsvtav1') {
    if (useBitrate) {
      args.push('-b:v', `${Math.round(spec.videoBitrateKbps!)}k`);
    } else {
      args.push('-crf', String(spec.crf ?? 30));
    }
    args.push('-preset', '8', '-pix_fmt', pixFmt);
    return args;
  }

  // libx264 / libx265 / fallback
  if (useBitrate) {
    args.push('-b:v', `${Math.round(spec.videoBitrateKbps!)}k`);
  } else {
    args.push('-crf', String(crf));
  }
  args.push('-preset', 'medium', '-pix_fmt', pixFmt);
  if (encoder === 'libx265' && (container === 'mp4' || container === 'mov')) {
    args.push('-tag:v', 'hvc1');
  }
  return args;
}

export function formatCommandPreview(argv: string[]): string {
  const quoted = argv.map((arg) => {
    if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) {
      return arg;
    }
    return `"${arg.replace(/"/g, '\\"')}"`;
  });
  return `ffmpeg ${quoted.join(' ')}`;
}
