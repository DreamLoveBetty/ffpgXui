import type { ErrorInfo } from '../../shared/types';

/**
 * Type guard checking for structured plain `ErrorInfo` objects (explicitly excluding raw `Error` instances
 * such as Node `ErrnoException` which also carry `.code` and `.message`).
 */
export function isErrorInfo(value: unknown): value is ErrorInfo {
  return (
    !(value instanceof Error) &&
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    'message' in value &&
    typeof (value as { code: unknown }).code === 'string' &&
    typeof (value as { message: unknown }).message === 'string'
  );
}

/**
 * Normalizes any thrown value into a structured Chinese `ErrorInfo`.
 */
export function toErrorInfo(
  err: unknown,
  fallbackCode: string,
  fallbackMessage: string,
  fallbackSuggestion = '请检查文件是否存在且权限正常，或查看设置中的 FFmpeg 配置。'
): ErrorInfo {
  if (isErrorInfo(err)) {
    return err;
  }
  const rawStderr = err instanceof Error ? err.message : String(err);
  return translateFfmpegError(rawStderr, fallbackMessage, fallbackCode, fallbackSuggestion);
}

/**
 * Helper to construct a consistent, consumer-friendly ErrorInfo payload.
 */
export function createErrorInfo(
  code: string,
  message: string,
  suggestion?: string,
  rawStderr?: string,
  recoverable = true
): ErrorInfo {
  return {
    code,
    message,
    ...(suggestion ? { suggestion } : {}),
    ...(rawStderr ? { rawStderr } : {}),
    recoverable
  };
}

interface ErrorPatternRule {
  pattern: RegExp;
  code: string;
  message: string;
  suggestion: string;
  recoverable?: boolean;
}

const FFMPEG_ERROR_RULES: ErrorPatternRule[] = [
  {
    pattern: /moov atom not found/i,
    code: 'MEDIA_CORRUPTED_MOOV',
    message: '视频文件索引信息（moov atom）缺失或已损坏，无法正常读取',
    suggestion: '请确认文件已完整下载或录制完成，可尝试重新导出或修复源视频后重试。'
  },
  {
    pattern: /Unable to open .*\.(?:srt|ass|ssa|vtt)|Invalid UTF-8|\blibass\b|\bsubtitles\b|\bass\b/i,
    code: 'SUBTITLE_ERROR',
    message: '字幕文件读取失败、编码不是 UTF-8 或字幕滤镜不可用',
    suggestion: '请确认字幕文件存在且以 UTF-8 编码保存（.srt / .ass / .vtt），或尝试改用软字幕封装导出。'
  },
  {
    pattern: /\bNo such file(?: or directory)?\b|\bENOENT\b/i,
    code: 'FILE_NOT_FOUND',
    message: '找不到指定的媒体文件或输出目录',
    suggestion: '请检查文件是否已被移动、重命名或位于已断开的移动存储设备中。'
  },
  {
    pattern: /Permission denied|Operation not permitted|\bEACCES\b/i,
    code: 'PERMISSION_DENIED',
    message: '没有读取源文件或写入目标目录的系统权限',
    suggestion: '请将输出目录切换至「下载」「桌面」或「文档」等有读写权限的文件夹后重试。'
  },
  {
    pattern: /Resource temporarily unavailable|Device or resource busy|Read-only file system|\bEBUSY\b|\bEROFS\b/i,
    code: 'FILE_BUSY_OR_READONLY',
    message: '目标文件正被其他程序占用，或所在目录为只读文件系统',
    suggestion: '请关闭正在播放/编辑该文件的其他程序，或将导出目录更换至可写的本地磁盘后重试。'
  },
  {
    pattern: /No space left(?: on device)?|Disk full|\bENOSPC\b/i,
    code: 'DISK_FULL',
    message: '目标磁盘可用空间不足，无法继续写入文件',
    suggestion: '请清理磁盘空间或将导出路径 / 缓存目录更换到剩余空间充足的磁盘。'
  },
  {
    pattern: /Cannot allocate memory|Out of memory|\bENOMEM\b|\bKilled\b/i,
    code: 'OUT_OF_MEMORY',
    message: '系统可用内存不足或处理进程被系统意外终止',
    suggestion: '请关闭其他高内存占用应用，或适当降低导出分辨率与批量并发任务数后重试。'
  },
  {
    pattern: /Invalid data found when processing input/i,
    code: 'INVALID_MEDIA_DATA',
    message: '媒体文件格式不受支持或文件内容已损坏',
    suggestion: '请尝试用播放器确认该文件能否正常打开，或更换其他媒体文件。'
  },
  {
    pattern: /Could not find tag for codec|not currently supported in container|codec .* not supported/i,
    code: 'CODEC_CONTAINER_MISMATCH',
    message: '所选音视频编码格式与当前输出容器不兼容',
    suggestion: '请将目标封装格式切换为 MKV 或 MOV，或改用通用的 H.264 + AAC 编码组合后重试。'
  },
  {
    pattern: /Specified sample rate .* is not supported|Incompatible sample format|channel layout/i,
    code: 'AUDIO_FORMAT_UNSUPPORTED',
    message: '目标音频编码器不支持当前音频的采样率、采样格式或声道布局',
    suggestion: '请尝试将音频采样率设为 44100 Hz / 48000 Hz（立体声），或改用 AAC / FLAC 音频编码。'
  },
  {
    pattern: /bitrate too low|vbv underflow|Requested bitrate is too small/i,
    code: 'BITRATE_TOO_LOW',
    message: '目标视频比特率过低或编码缓冲区不足，无法满足当前分辨率压缩要求',
    suggestion: '请适当提高目标文件大小或比特率设置，也可降低输出分辨率或帧率后重试。'
  },
  {
    pattern: /Stream map .* matches no streams|Output file .* does not contain any stream/i,
    code: 'STREAM_MISSING',
    message: '源文件中缺少所指定的视频或音频轨道，无法完成流映射',
    suggestion: '请先在「视频信息」中确认源文件包含对应音视频轨，或取消多余的音轨/字幕映射后重试。'
  },
  {
    pattern: /width not divisible by 2|height not divisible by 2/i,
    code: 'ODD_DIMENSIONS',
    message: '输出视频宽高不是偶数，当前编码器无法处理奇数尺寸',
    suggestion: '请调整输出分辨率为偶数宽高（如 1920×1080 或 1280×720）。'
  },
  {
    pattern: /Unknown encoder|Encoder .* not found/i,
    code: 'ENCODER_UNAVAILABLE',
    message: '当前 FFmpeg 缺少指定的视频或音频编码器',
    suggestion: '请在设置中检查 FFmpeg 版本，或切换为通用兼容的 H.264 / AAC 软件编码。'
  },
  {
    pattern: /videotoolbox|nvenc|qsv|amf|Cannot open .* encoder|Error initializing output stream/i,
    code: 'HW_ENCODER_FAILED',
    message: '硬件加速编码器初始化失败',
    suggestion: '系统将自动或允许您切换为稳定的软件编码模式（libx264）继续完成处理。'
  },
  {
    pattern: /No such filter|Error initializing filter|Invalid argument/i,
    code: 'FILTER_INVALID',
    message: '视频滤镜或处理参数组合存在冲突',
    suggestion: '请检查裁剪尺寸、缩放比例、字幕文件或附加参数设置是否有效。'
  }
];

/**
 * Translates raw FFmpeg/ffprobe stderr output into a structured Chinese ErrorInfo.
 */
export function translateFfmpegError(
  rawStderr: string,
  fallbackMessage = '媒体处理执行失败，请检查输入文件与参数设置',
  fallbackCode = 'FFMPEG_EXECUTION_FAILED',
  fallbackSuggestion = '请确认输入文件完好且输出路径可写；如需排查，可展开查看技术详情。'
): ErrorInfo {
  const trimmed = rawStderr.trim();
  for (const rule of FFMPEG_ERROR_RULES) {
    if (rule.pattern.test(trimmed)) {
      return createErrorInfo(
        rule.code,
        rule.message,
        rule.suggestion,
        trimmed || undefined,
        rule.recoverable ?? true
      );
    }
  }

  return createErrorInfo(
    fallbackCode,
    fallbackMessage,
    fallbackSuggestion,
    trimmed || undefined,
    true
  );
}
