import { shell } from 'electron';
import { errResult, IpcChannels, okResult, type IpcResult } from '../../shared/ipc';
import type { HotUpdateStatus } from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import type { HotUpdateManager } from '../updater/hotUpdateManager';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

const ALLOWED_RELEASE_URL_PREFIX = 'https://github.com/DreamLoveBetty/ffpgXui/';
const DEFAULT_RELEASE_URL = 'https://github.com/DreamLoveBetty/ffpgXui/releases/latest';

export interface UpdaterIpcDeps {
  getUpdater: () => HotUpdateManager;
}

/**
 * Registers IPC handlers for checking, downloading, and restarting to apply incremental hot updates.
 */
export function createUpdaterIpcRegistrar(deps: UpdaterIpcDeps): IpcRegistrar {
  return (router: IpcRouter, _context: IpcContext) => {
    router.handle(
      IpcChannels.APP_UPDATE_GET_STATUS,
      async (): Promise<IpcResult<HotUpdateStatus>> => {
        try {
          return okResult(deps.getUpdater().getStatus());
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'HOTUPDATE_STATUS_FAILED', '获取应用更新状态失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.APP_UPDATE_CHECK,
      async (): Promise<IpcResult<HotUpdateStatus>> => {
        try {
          return okResult(await deps.getUpdater().checkForUpdates({ silent: false }));
        } catch (err) {
          return errResult(toErrorInfo(err, 'HOTUPDATE_CHECK_FAILED', '检查更新失败'));
        }
      }
    );

    router.handle(
      IpcChannels.APP_UPDATE_DOWNLOAD,
      async (): Promise<IpcResult<HotUpdateStatus>> => {
        try {
          return okResult(await deps.getUpdater().downloadAndStageUpdate());
        } catch (err) {
          return errResult(toErrorInfo(err, 'HOTUPDATE_DOWNLOAD_FAILED', '下载热更新失败'));
        }
      }
    );

    router.handle(IpcChannels.APP_UPDATE_RESTART, async (): Promise<IpcResult<void>> => {
      try {
        deps.getUpdater().restartAndApplyUpdate();
        return okResult(undefined);
      } catch (err) {
        return errResult(toErrorInfo(err, 'HOTUPDATE_RESTART_FAILED', '重启应用更新失败'));
      }
    });

    router.handle(
      IpcChannels.APP_UPDATE_OPEN_RELEASE,
      async (_event, rawUrl?: unknown): Promise<IpcResult<void>> => {
        const candidate = typeof rawUrl === 'string' && rawUrl.trim() ? rawUrl.trim() : DEFAULT_RELEASE_URL;
        if (!candidate.startsWith(ALLOWED_RELEASE_URL_PREFIX)) {
          return errResult(
            createErrorInfo('INVALID_RELEASE_URL', '不受信任的发布页面链接', '请前往官方 GitHub Releases 页面下载安装包。')
          );
        }
        await shell.openExternal(candidate);
        return okResult(undefined);
      }
    );
  };
}
