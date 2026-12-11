import { describe, expect, it } from 'vitest';
import {
  createErrorInfo,
  isErrorInfo,
  toErrorInfo,
  translateFfmpegError
} from '@main/ffmpeg/errorTranslator';

describe('errorTranslator', () => {
  it('maps every known FFmpeg/ffprobe error rule to consumer-friendly Chinese guidance and preserves rawStderr', () => {
    const cases: Array<{ stderr: string; expectedCode: string; label: string }> = [
      {
        stderr: '[mov,mp4,m4a @ 0x1] moov atom not found',
        expectedCode: 'MEDIA_CORRUPTED_MOOV',
        label: 'moov atom'
      },
      {
        stderr: '[Parsed_subtitles_0 @ 0x1] Unable to open /tmp/demo/sub.srt: No such file or directory',
        expectedCode: 'SUBTITLE_ERROR',
        label: 'subtitle missing srt'
      },
      {
        stderr: '[ass @ 0x1] Invalid UTF-8 in subtitle stream',
        expectedCode: 'SUBTITLE_ERROR',
        label: 'subtitle invalid utf8'
      },
      {
        stderr: 'Error initializing filter "subtitles": libass initialization failed',
        expectedCode: 'SUBTITLE_ERROR',
        label: 'libass/subtitles filter'
      },
      {
        stderr: '/tmp/missing_video.mp4: No such file or directory',
        expectedCode: 'FILE_NOT_FOUND',
        label: 'no such file'
      },
      {
        stderr: 'ENOENT: open failed for output',
        expectedCode: 'FILE_NOT_FOUND',
        label: 'ENOENT'
      },
      {
        stderr: '/Volumes/Locked/out.mp4: Permission denied',
        expectedCode: 'PERMISSION_DENIED',
        label: 'permission denied'
      },
      {
        stderr: 'Operation not permitted (EACCES)',
        expectedCode: 'PERMISSION_DENIED',
        label: 'EACCES'
      },
      {
        stderr: 'Could not open output file: Device or resource busy (EBUSY)',
        expectedCode: 'FILE_BUSY_OR_READONLY',
        label: 'file busy'
      },
      {
        stderr: 'Read-only file system (EROFS) while writing temp output',
        expectedCode: 'FILE_BUSY_OR_READONLY',
        label: 'readonly fs'
      },
      {
        stderr: 'av_interleaved_write_frame(): No space left on device',
        expectedCode: 'DISK_FULL',
        label: 'no space left'
      },
      {
        stderr: 'Write failed: ENOSPC',
        expectedCode: 'DISK_FULL',
        label: 'ENOSPC'
      },
      {
        stderr: 'Cannot allocate memory for frame buffer',
        expectedCode: 'OUT_OF_MEMORY',
        label: 'cannot allocate memory'
      },
      {
        stderr: 'Out of memory: Killed process 4211',
        expectedCode: 'OUT_OF_MEMORY',
        label: 'oom killed'
      },
      {
        stderr: 'sample_corrupt.mp4: Invalid data found when processing input',
        expectedCode: 'INVALID_MEDIA_DATA',
        label: 'invalid media data'
      },
      {
        stderr:
          '[mp4 @ 0x1] Could not find tag for codec pcm_s16le in stream #1, codec not currently supported in container\nError initializing output stream 0:1 --',
        expectedCode: 'CODEC_CONTAINER_MISMATCH',
        label: 'codec container mismatch'
      },
      {
        stderr:
          '[mp3 @ 0x1] Specified sample rate 12345 is not supported\nError initializing output stream 0:0 --',
        expectedCode: 'AUDIO_FORMAT_UNSUPPORTED',
        label: 'unsupported sample rate'
      },
      {
        stderr: 'Incompatible sample format or invalid channel layout for encoder',
        expectedCode: 'AUDIO_FORMAT_UNSUPPORTED',
        label: 'audio channel layout'
      },
      {
        stderr: '[libx264 @ 0x1] vbv underflow: Requested bitrate is too small\nError initializing output stream 0:0 --',
        expectedCode: 'BITRATE_TOO_LOW',
        label: 'bitrate too low'
      },
      {
        stderr: "Stream map '0:a:0' matches no streams.",
        expectedCode: 'STREAM_MISSING',
        label: 'stream map missing'
      },
      {
        stderr: 'Output file #0 does not contain any stream',
        expectedCode: 'STREAM_MISSING',
        label: 'output contains no stream'
      },
      {
        stderr: '[libx264 @ 0x1] width not divisible by 2 (1921x1080)\nError initializing output stream 0:0 --',
        expectedCode: 'ODD_DIMENSIONS',
        label: 'odd width'
      },
      {
        stderr: '[libx264 @ 0x1] height not divisible by 2 (1280x721)',
        expectedCode: 'ODD_DIMENSIONS',
        label: 'odd height'
      },
      {
        stderr: "Unknown encoder 'libx269'",
        expectedCode: 'ENCODER_UNAVAILABLE',
        label: 'unknown encoder'
      },
      {
        stderr: '[h264_videotoolbox @ 0x1] Error: cannot create compression session',
        expectedCode: 'HW_ENCODER_FAILED',
        label: 'videotoolbox'
      },
      {
        stderr: '[h264_nvenc @ 0x1] Cannot open nvenc encoder',
        expectedCode: 'HW_ENCODER_FAILED',
        label: 'nvenc'
      },
      {
        stderr: "No such filter: 'bogusfilter'",
        expectedCode: 'FILTER_INVALID',
        label: 'no such filter'
      },
      {
        stderr: 'Error initializing filter "scale" with args "w=-1:h=bad": Invalid argument',
        expectedCode: 'FILTER_INVALID',
        label: 'invalid filter arg'
      }
    ];

    for (const item of cases) {
      const info = translateFfmpegError(`  ${item.stderr}  `);
      expect(info.code, item.label).toBe(item.expectedCode);
      expect(info.message, item.label).toMatch(/[\u4e00-\u9fa5]/);
      expect(info.suggestion, item.label).toMatch(/[\u4e00-\u9fa5]/);
      expect(info.rawStderr, item.label).toBe(item.stderr.trim());
      expect(info.recoverable, item.label).toBe(true);
    }
  });

  it('uses fallback code, message, and suggestion for unrecognized stderr while preserving rawStderr', () => {
    const unknown = translateFfmpegError(
      'Completely unexpected custom stderr failure',
      '默认中文报错',
      'CUSTOM_FALLBACK',
      '请检查配置后重试'
    );

    expect(unknown).toEqual({
      code: 'CUSTOM_FALLBACK',
      message: '默认中文报错',
      suggestion: '请检查配置后重试',
      rawStderr: 'Completely unexpected custom stderr failure',
      recoverable: true
    });

    const empty = translateFfmpegError('   ');
    expect(empty.code).toBe('FFMPEG_EXECUTION_FAILED');
    expect(empty.rawStderr).toBeUndefined();
  });

  it('guards ErrorInfo objects properly in isErrorInfo and normalizes Node errors in toErrorInfo', () => {
    const existing = createErrorInfo('MY_CODE', '已有错误', '建议重试');
    expect(isErrorInfo(existing)).toBe(true);
    expect(toErrorInfo(existing, 'FALLBACK', '兜底')).toBe(existing);

    const nodeErr = Object.assign(new Error('ENOENT: no such file or directory, open "/tmp/x.mp4"'), {
      code: 'ENOENT'
    });
    expect(isErrorInfo(nodeErr)).toBe(false);

    const normalized = toErrorInfo(nodeErr, 'FALLBACK', '兜底');
    expect(normalized.code).toBe('FILE_NOT_FOUND');
    expect(normalized.message).toMatch(/[\u4e00-\u9fa5]/);
    expect(normalized.rawStderr).toContain('ENOENT');
  });
});
