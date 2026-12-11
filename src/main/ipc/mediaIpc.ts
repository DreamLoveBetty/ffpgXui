import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import {
  errResult,
  IpcChannels,
  okResult,
  type ExportJsonPayload,
  type ExportJsonResponse,
  type IpcResult,
  type MediaImportResponse,
  type StreamUrlResponse
} from '../../shared/ipc';
import type {
  ErrorInfo,
  MediaInfo,
  ProxyState,
  SubtitleParseResponse,
  ThumbnailStripRequest,
  ThumbnailStripResult,
  WaveformRequest,
  WaveformResult
} from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import {
  decodeSubtitleBuffer,
  parseSubtitleContent
} from '../ffmpeg/subtitleBurnInFallback';
import { getSharedMediaRuntime, type MediaRuntime } from '../media/mediaRuntime';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

export interface MediaIpcDeps {
  getRuntime: (context: IpcContext) => Promise<MediaRuntime>;
  showSaveJsonDialog?: (
    context: IpcContext,
    defaultPath: string
  ) => Promise<{ canceled: boolean; filePath: string | null }>;
}

async function defaultShowSaveJsonDialog(
  context: IpcContext,
  defaultPath: string
): Promise<{ canceled: boolean; filePath: string | null }> {
  const { dialog } = await import('electron');
  const parent = context.getMainWindow() ?? undefined;
  const options = {
    title: '导出视频信息 JSON',
    defaultPath,
    filters: [{ name: 'JSON 文件', extensions: ['json'] }]
  };
  const res = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options);
  return {
    canceled: res.canceled,
    filePath: res.filePath ?? null
  };
}

/**
 * Creates a testable Media IPC registrar bound to custom runtime/dialog dependencies.
 */
export function createMediaIpcRegistrar(deps: MediaIpcDeps): IpcRegistrar {
  return async (router: IpcRouter, context: IpcContext) => {
    const saveJsonDialog = deps.showSaveJsonDialog ?? defaultShowSaveJsonDialog;

    router.handle(
      IpcChannels.MEDIA_PROBE,
      async (_event, filePath: string): Promise<IpcResult<MediaInfo>> => {
        if (!filePath || typeof filePath !== 'string') {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '无效的文件路径参数', '请重新选择有效的媒体文件。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.ensureStarted();
          const binaries = await runtime.resolveBinaries();
          const mediaInfo = await runtime.probeService.probe(binaries.ffprobePath, filePath);
          mediaInfo.streamUrl = runtime.rangeServer.getStreamUrl(mediaInfo.filePath).url;
          mediaInfo.thumbnailUrl = await runtime.thumbnailService
            .getCoverThumbnailUrl(binaries.ffmpegPath, mediaInfo)
            .catch(() => undefined);
          const existingProxy = await runtime.proxyService.findExistingProxy(mediaInfo);
          if (existingProxy) {
            mediaInfo.proxy = existingProxy;
          }
          return okResult(mediaInfo);
        } catch (err) {
          return errResult(toErrorInfo(err, 'MEDIA_PROBE_FAILED', '解析媒体文件信息失败'));
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_IMPORT_FILES,
      async (_event, filePaths: string[]): Promise<IpcResult<MediaImportResponse>> => {
        if (!Array.isArray(filePaths)) {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '导入文件列表格式无效', '请重新选择要导入的媒体文件。')
          );
        }

        try {
          const runtime = await deps.getRuntime(context);
          await runtime.ensureStarted();
          const [binaries, settings] = await Promise.all([
            runtime.resolveBinaries(),
            runtime.settingsStore.get()
          ]);

          const uniquePaths = Array.from(
            new Set(
              filePaths
                .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
                .map((p) => resolve(p.trim()))
            )
          );

          const imported: MediaInfo[] = [];
          const failed: Array<{ filePath: string; error: ErrorInfo }> = [];

          // Probe sequentially in small chunks to preserve order cleanly without starving CPU
          const chunkSize = 4;
          for (let i = 0; i < uniquePaths.length; i += chunkSize) {
            const batch = uniquePaths.slice(i, i + chunkSize);
            const settled = await Promise.all(
              batch.map(async (targetPath) => {
                try {
                  const mediaInfo = await runtime.probeService.probe(
                    binaries.ffprobePath,
                    targetPath
                  );
                  mediaInfo.streamUrl = runtime.rangeServer.getStreamUrl(mediaInfo.filePath).url;
                  mediaInfo.thumbnailUrl = await runtime.thumbnailService
                    .getCoverThumbnailUrl(binaries.ffmpegPath, mediaInfo)
                    .catch(() => undefined);

                  const existingProxy = await runtime.proxyService.findExistingProxy(mediaInfo);
                  if (existingProxy) {
                    mediaInfo.proxy = existingProxy;
                  } else if (
                    mediaInfo.playability.requiresProxy &&
                    settings.autoProxyForNonNative
                  ) {
                    const { state } = await runtime.proxyService.startProxy(
                      binaries.ffmpegPath,
                      binaries.ffprobePath,
                      { mediaId: mediaInfo.id, filePath: mediaInfo.filePath },
                      mediaInfo
                    );
                    mediaInfo.proxy = state;
                  }

                  return { ok: true as const, mediaInfo };
                } catch (err) {
                  return {
                    ok: false as const,
                    filePath: targetPath,
                    error: toErrorInfo(
                      err,
                      'MEDIA_IMPORT_FAILED',
                      `导入媒体文件失败：${basename(targetPath)}`
                    )
                  };
                }
              })
            );

            for (const item of settled) {
              if (item.ok) {
                imported.push(item.mediaInfo);
              } else {
                failed.push({ filePath: item.filePath, error: item.error });
              }
            }
          }

          return okResult({ imported, failed });
        } catch (err) {
          return errResult(toErrorInfo(err, 'MEDIA_IMPORT_FAILED', '批量导入媒体文件失败'));
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_EXPORT_INFO_JSON,
      async (_event, payload: ExportJsonPayload): Promise<IpcResult<ExportJsonResponse>> => {
        if (!payload?.mediaInfo) {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '缺少要导出的媒体信息数据', '请先选择一个已导入的媒体文件。')
          );
        }

        try {
          let targetPath = payload.targetPath?.trim();
          if (!targetPath) {
            const baseName = basename(
              payload.mediaInfo.fileName,
              extname(payload.mediaInfo.fileName)
            );
            const suggestedName = `${baseName || 'media'}_ffprobe.json`;
            const dialogRes = await saveJsonDialog(context, suggestedName);
            if (dialogRes.canceled || !dialogRes.filePath) {
              return okResult({ canceled: true, savedPath: null });
            }
            targetPath = dialogRes.filePath;
          }

          const resolvedTarget = resolve(targetPath);
          const exportDocument = {
            exportedAt: new Date().toISOString(),
            fileName: payload.mediaInfo.fileName,
            filePath: payload.mediaInfo.filePath,
            mediaKind: payload.mediaInfo.mediaKind,
            summary: payload.mediaInfo.summary,
            playability: payload.mediaInfo.playability,
            format: payload.mediaInfo.format,
            streams: payload.mediaInfo.streams,
            chapters: payload.mediaInfo.chapters,
            rawFfprobe: payload.mediaInfo.rawFfprobe
          };

          await mkdir(dirname(resolvedTarget), { recursive: true });
          const tmpPath = `${resolvedTarget}.tmp.${process.pid}.${Date.now()}`;
          await writeFile(tmpPath, `${JSON.stringify(exportDocument, null, 2)}\n`, 'utf8');
          await rename(tmpPath, resolvedTarget);

          return okResult({ canceled: false, savedPath: resolvedTarget });
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'EXPORT_JSON_FAILED', '导出视频信息 JSON 文件失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_GET_STREAM_URL,
      async (_event, filePath: string): Promise<IpcResult<StreamUrlResponse>> => {
        if (!filePath || typeof filePath !== 'string') {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '无效的文件路径', '请提供有效的本地媒体文件路径。')
          );
        }
        try {
          const resolved = resolve(filePath);
          const info = await stat(resolved);
          if (!info.isFile()) {
            return errResult(
              createErrorInfo('INVALID_FILE_TARGET', `目标路径不是文件：${resolved}`)
            );
          }
          const runtime = await deps.getRuntime(context);
          await runtime.ensureStarted();
          const { url, token } = runtime.rangeServer.getStreamUrl(resolved);
          return okResult({ url, token });
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'STREAM_URL_FAILED', '无法为该文件创建本地播放流地址')
          );
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_GET_THUMBNAILS,
      async (_event, req: ThumbnailStripRequest): Promise<IpcResult<ThumbnailStripResult>> => {
        if (!req?.mediaId || !req?.filePath) {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '缺少缩略图请求参数', '请提供 mediaId 与 filePath。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.ensureStarted();
          const binaries = await runtime.resolveBinaries();
          const result = await runtime.thumbnailService.getThumbnails(
            binaries.ffmpegPath,
            binaries.ffprobePath,
            req
          );
          return okResult(result);
        } catch (err) {
          return errResult(toErrorInfo(err, 'THUMBNAILS_FAILED', '提取视频时间轴缩略图失败'));
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_GET_WAVEFORM,
      async (_event, req: WaveformRequest): Promise<IpcResult<WaveformResult>> => {
        if (!req?.mediaId || !req?.filePath) {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '缺少音频波形请求参数', '请提供 mediaId 与 filePath。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.ensureStarted();
          const binaries = await runtime.resolveBinaries();
          const result = await runtime.thumbnailService.getWaveform(
            binaries.ffmpegPath,
            binaries.ffprobePath,
            req
          );
          return okResult(result);
        } catch (err) {
          return errResult(toErrorInfo(err, 'WAVEFORM_FAILED', '提取音频波形数据失败'));
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_GET_PROXY_STATE,
      async (_event, mediaId: string): Promise<IpcResult<ProxyState | null>> => {
        if (!mediaId || typeof mediaId !== 'string') {
          return okResult(null);
        }
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(runtime.proxyService.getProxyState(mediaId));
        } catch (err) {
          return errResult(toErrorInfo(err, 'PROXY_STATE_FAILED', '查询代理转码状态失败'));
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_REQUEST_PROXY,
      async (
        _event,
        payload: { mediaId: string; filePath: string }
      ): Promise<IpcResult<ProxyState>> => {
        if (!payload?.mediaId || !payload?.filePath) {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '缺少代理转码请求参数', '请提供 mediaId 与 filePath。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.ensureStarted();
          const binaries = await runtime.resolveBinaries();
          const { state } = await runtime.proxyService.startProxy(
            binaries.ffmpegPath,
            binaries.ffprobePath,
            payload
          );
          return okResult(state);
        } catch (err) {
          return errResult(toErrorInfo(err, 'PROXY_REQUEST_FAILED', '启动后台预览代理失败'));
        }
      }
    );

    router.handle(
      IpcChannels.MEDIA_CANCEL_PROXY,
      async (_event, mediaId: string): Promise<IpcResult<void>> => {
        if (!mediaId || typeof mediaId !== 'string') {
          return okResult(undefined);
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.proxyService.cancelProxy(mediaId);
          return okResult(undefined);
        } catch (err) {
          return errResult(toErrorInfo(err, 'PROXY_CANCEL_FAILED', '取消代理转码任务失败'));
        }
      }
    );

    const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
    router.handle(
      IpcChannels.MEDIA_PARSE_SUBTITLE,
      async (_event, filePath: string): Promise<IpcResult<SubtitleParseResponse>> => {
        if (!filePath || typeof filePath !== 'string' || filePath.trim().length === 0) {
          return errResult(
            createErrorInfo(
              'INVALID_ARGUMENT',
              '无效的字幕文件路径参数',
              '请重新选择有效的 SRT / ASS / VTT 字幕文件。'
            )
          );
        }

        const resolved = resolve(filePath.trim());
        let fileStat;
        try {
          fileStat = await stat(resolved);
        } catch (err) {
          const errno = (err as NodeJS.ErrnoException)?.code;
          if (errno === 'ENOENT' || errno === 'ENOTDIR') {
            return errResult(
              createErrorInfo(
                'FILE_NOT_FOUND',
                `找不到指定的字幕文件：${resolved}`,
                '请检查字幕文件是否已被移动或删除。'
              )
            );
          }
          return errResult(
            toErrorInfo(err, 'SUBTITLE_READ_FAILED', `无法访问字幕文件：${basename(resolved)}`)
          );
        }

        if (!fileStat.isFile()) {
          return errResult(
            createErrorInfo(
              'INVALID_FILE_TARGET',
              `目标路径不是有效的字幕文件：${resolved}`,
              '请选择具体的 SRT / ASS / VTT 文件，而不是文件夹。'
            )
          );
        }

        if (fileStat.size > MAX_SUBTITLE_BYTES) {
          return errResult(
            createErrorInfo(
              'SUBTITLE_FILE_TOO_LARGE',
              '字幕文件体积超过 5 MB 上限，无法解析预览',
              '请确认选择的是文本字幕文件（SRT / ASS / VTT），或拆分较小的字幕文件后重试。'
            )
          );
        }

        try {
          const rawBuf = await readFile(resolved);
          const decoded = decodeSubtitleBuffer(rawBuf);
          const cues = parseSubtitleContent(decoded, resolved);

          if (cues.length === 0) {
            return errResult(
              createErrorInfo(
                'SUBTITLE_EMPTY_OR_INVALID',
                '未在字幕文件中解析到有效的时间轴对白条目',
                '请确认字幕文件为标准的 SRT / ASS / VTT 格式且包含有效起止时间。'
              )
            );
          }

          const firstCueStartSec = cues[0]!.startSec;
          const lastCueEndSec = Math.max(...cues.map((cue) => cue.endSec));
          const format = extname(resolved).replace(/^\./, '').toLowerCase() || 'srt';

          return okResult({
            filePath: resolved,
            format,
            cues,
            totalCount: cues.length,
            firstCueStartSec,
            lastCueEndSec
          });
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'SUBTITLE_PARSE_FAILED', `解析字幕文件失败：${basename(resolved)}`)
          );
        }
      }
    );
  };
}

export const registerMediaIpc: IpcRegistrar = createMediaIpcRegistrar({
  getRuntime: getSharedMediaRuntime
});
