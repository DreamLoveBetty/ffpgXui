import {
  errResult,
  IpcChannels,
  okResult,
  type IpcResult,
  type ValidateFfmpegPathPayload
} from '../../shared/ipc';
import type {
  AppSettings,
  BinaryStatus,
  CacheStats,
  HwAccelCapabilities
} from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import { getSharedMediaRuntime, type MediaRuntime } from '../media/mediaRuntime';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

export interface SettingsIpcDeps {
  getRuntime: (context: IpcContext) => Promise<MediaRuntime>;
}

/**
 * Creates a testable Settings IPC registrar bound to a MediaRuntime provider.
 */
export function createSettingsIpcRegistrar(deps: SettingsIpcDeps): IpcRegistrar {
  return async (router: IpcRouter, context: IpcContext) => {
    router.handle(
      IpcChannels.SETTINGS_GET,
      async (): Promise<IpcResult<AppSettings>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.settingsStore.get());
        } catch (err) {
          return errResult(toErrorInfo(err, 'SETTINGS_GET_FAILED', '读取应用设置失败'));
        }
      }
    );

    router.handle(
      IpcChannels.SETTINGS_UPDATE,
      async (_event, patch: Partial<AppSettings>): Promise<IpcResult<AppSettings>> => {
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          return errResult(
            createErrorInfo('INVALID_SETTINGS_PATCH', '设置更新参数无效', '请检查输入项格式。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          const updated = await runtime.updateSettings(patch);
          return okResult(updated);
        } catch (err) {
          return errResult(toErrorInfo(err, 'SETTINGS_UPDATE_FAILED', '保存应用设置失败'));
        }
      }
    );

    router.handle(
      IpcChannels.SETTINGS_GET_BINARY_STATUS,
      async (): Promise<IpcResult<BinaryStatus>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.resolveBinaries());
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'BINARY_STATUS_FAILED', '检测 FFmpeg 可执行文件状态失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.SETTINGS_VALIDATE_FFMPEG_PATH,
      async (_event, payload: ValidateFfmpegPathPayload = {}): Promise<IpcResult<BinaryStatus>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const status = await runtime.binaryResolver.validateCustomPaths({
            ffmpegPath: payload?.ffmpegPath,
            ffprobePath: payload?.ffprobePath
          });
          return okResult(status);
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'VALIDATE_FFMPEG_FAILED', '校验自定义 FFmpeg 路径失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.SETTINGS_DETECT_HW_ACCEL,
      async (_event, forceRefresh = false): Promise<IpcResult<HwAccelCapabilities>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const caps = await runtime.detectHwAccel(Boolean(forceRefresh));
          return okResult(caps);
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'HW_ACCEL_DETECT_FAILED', '探测硬件加速编码能力失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.SETTINGS_GET_CACHE_STATS,
      async (): Promise<IpcResult<CacheStats>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.getCacheStats());
        } catch (err) {
          return errResult(toErrorInfo(err, 'CACHE_STATS_FAILED', '统计缓存空间占用失败'));
        }
      }
    );

    router.handle(
      IpcChannels.SETTINGS_CLEAR_CACHE,
      async (_event, scope: 'all' | 'proxy' | 'thumbnails' = 'all'): Promise<IpcResult<CacheStats>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const normalizedScope =
            scope === 'proxy' || scope === 'thumbnails' ? scope : 'all';
          return okResult(await runtime.clearCache(normalizedScope));
        } catch (err) {
          return errResult(toErrorInfo(err, 'CLEAR_CACHE_FAILED', '清理本地缓存目录失败'));
        }
      }
    );
  };
}

export const registerSettingsIpc: IpcRegistrar = createSettingsIpcRegistrar({
  getRuntime: getSharedMediaRuntime
});
