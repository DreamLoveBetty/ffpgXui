import { dialog, shell } from 'electron';
import { mkdir } from 'node:fs/promises';
import {
  errResult,
  IpcChannels,
  okResult,
  type IpcResult,
  type OpenLoginWindowResponse,
  type UpdateYtDlpPayload,
  type ValidateDownloadPathPayload
} from '../../shared/ipc';
import type {
  AddSiteBookmarkResult,
  DownloadEngineStatus,
  DownloadPlatform,
  DownloadProbeResult,
  DownloadStartRequest,
  DownloadTaskRecord,
  InlineBrowserState,
  PlatformAuthState,
  SiteBookmarksSnapshot
} from '../../shared/types';
import {
  AddSiteBookmarkInputSchema,
  DownloadPlatformSchema,
  InlineBrowserBoundsSchema,
  RenameBookmarkFolderSchema
} from '../../shared/schemas';
import { InlineBrowserManager } from '../download/inlineBrowserManager';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import { getSharedMediaRuntime, type MediaRuntime } from '../media/mediaRuntime';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

export interface DownloadIpcDeps {
  getRuntime: (context: IpcContext) => Promise<MediaRuntime>;
}

function parsePlatformOrThrow(value: unknown): DownloadPlatform {
  const parsed = DownloadPlatformSchema.safeParse(value);
  if (!parsed.success) {
    throw createErrorInfo(
      'INVALID_DOWNLOAD_PLATFORM',
      '不支持的视频平台类型',
      '请选择 YouTube、X、B 站、小红书、抖音、TikTok 或通用站点。'
    );
  }
  return parsed.data;
}

/**
 * Registers IPC handlers for online video downloading, engine management,
 * per-platform directory navigation, and isolated platform authentication.
 */
export function createDownloadIpcRegistrar(deps: DownloadIpcDeps): IpcRegistrar {
  return async (router: IpcRouter, context: IpcContext) => {
    let browserManager: InlineBrowserManager | null = null;
    const ensureBrowserManager = async (): Promise<InlineBrowserManager> => {
      if (!browserManager) {
        const runtime = await deps.getRuntime(context);
        browserManager = new InlineBrowserManager({
          getMainWindow: () => context.getMainWindow(),
          getSettings: () => runtime.settingsStore.get(),
          bookmarkManager: runtime.siteBookmarkManager,
          onStateChanged: (state) => {
            context.emitToRenderer(IpcChannels.DOWNLOAD_BROWSER_STATE, state);
          }
        });
        context.registerCleanup(() => {
          browserManager?.dispose();
          browserManager = null;
        });
      }
      return browserManager;
    };
    router.handle(
      IpcChannels.DOWNLOAD_GET_ENGINE_STATUS,
      async (_event, forceRefresh = false): Promise<IpcResult<DownloadEngineStatus>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.downloadManager.getEngineStatus(Boolean(forceRefresh)));
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'DOWNLOAD_ENGINE_STATUS_FAILED', '获取在线下载引擎状态失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_VALIDATE_PATHS,
      async (
        _event,
        payload: ValidateDownloadPathPayload = {}
      ): Promise<IpcResult<DownloadEngineStatus>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const ffmpegStatus = await runtime.resolveBinaries();
          const status = await runtime.downloadBinaryResolver.validateCustomPaths({
            ytDlpPath: payload?.ytDlpPath,
            jsRuntimePath: payload?.jsRuntimePath,
            ffmpegPath: ffmpegStatus.ffmpegPath
          });
          return okResult(status);
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'DOWNLOAD_VALIDATE_PATHS_FAILED', '校验自定义下载内核路径失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_UPDATE_YTDLP,
      async (
        _event,
        payload: UpdateYtDlpPayload = {}
      ): Promise<IpcResult<DownloadEngineStatus>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const [settings, ffmpegStatus] = await Promise.all([
            runtime.settingsStore.get(),
            runtime.resolveBinaries()
          ]);
          const proxyUrl =
            settings.downloadProxyMode === 'custom' ? settings.downloadProxyUrl : null;
          const updatedStatus = await runtime.downloadBinaryResolver.updateYtDlp({
            channel: payload?.channel === 'nightly' ? 'nightly' : 'stable',
            proxyMode: settings.downloadProxyMode,
            proxyUrl,
            ffmpegPath: ffmpegStatus.ffmpegPath,
            customJsRuntimePath: settings.customJsRuntimePath,
            onProgress: (progress) => {
              const win = context.getMainWindow();
              if (win && !win.isDestroyed()) {
                win.webContents.send(IpcChannels.DOWNLOAD_YTDLP_UPDATE_PROGRESS, progress);
              }
            }
          });
          // Clear custom override only when a new user-updated binary was installed
          if (!updatedStatus.alreadyUpToDate && settings.customYtDlpPath) {
            await runtime.updateSettings({ customYtDlpPath: null });
          }
          return okResult(updatedStatus);
        } catch (err) {
          return errResult(
            toErrorInfo(
              err,
              'YTDLP_UPDATE_FAILED',
              '在线更新 yt-dlp 内核失败',
              '请检查 GitHub 网络连通性或代理设置后重试。'
            )
          );
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_PROBE_URL,
      async (_event, rawInput: string): Promise<IpcResult<DownloadProbeResult>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const result = await runtime.downloadManager.probeUrl(rawInput);
          return okResult(result);
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_PROBE_FAILED', '解析在线视频链接失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_START,
      async (_event, request: DownloadStartRequest): Promise<IpcResult<DownloadTaskRecord[]>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const tasks = await runtime.downloadManager.enqueueDownloads(request);
          return okResult(tasks);
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_START_FAILED', '启动在线下载任务失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_LIST,
      async (): Promise<
        IpcResult<{ tasks: DownloadTaskRecord[]; defaultDownloadDir: string }>
      > => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.downloadManager.listTasks());
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_LIST_FAILED', '加载下载任务列表失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_CANCEL,
      async (_event, taskId: string): Promise<IpcResult<DownloadTaskRecord | null>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.downloadManager.cancelTask(taskId));
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_CANCEL_FAILED', '取消下载任务失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_RETRY,
      async (_event, taskId: string): Promise<IpcResult<DownloadTaskRecord | null>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.downloadManager.retryTask(taskId));
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_RETRY_FAILED', '重试下载任务失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_REMOVE,
      async (
        _event,
        payload: { taskId: string; deleteFile?: boolean }
      ): Promise<IpcResult<DownloadTaskRecord[]>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(
            await runtime.downloadManager.removeTask(payload.taskId, Boolean(payload.deleteFile))
          );
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_REMOVE_FAILED', '移除下载记录失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_CLEAR_COMPLETED,
      async (
        _event,
        platform: DownloadPlatform | 'all' = 'all'
      ): Promise<IpcResult<DownloadTaskRecord[]>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const normalized = platform === 'all' ? 'all' : parsePlatformOrThrow(platform);
          return okResult(await runtime.downloadManager.clearCompleted(normalized));
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_CLEAR_FAILED', '清理已完成记录失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_OPEN_PLATFORM_DIR,
      async (_event, platform: DownloadPlatform | 'all' = 'all'): Promise<IpcResult<string>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const targetDir =
            platform === 'all'
              ? await runtime.downloadManager.getDefaultDownloadRoot()
              : await runtime.downloadManager.resolvePlatformDir(parsePlatformOrThrow(platform));
          await mkdir(targetDir, { recursive: true });
          const errText = await shell.openPath(targetDir);
          if (errText) {
            throw createErrorInfo('OPEN_DIR_FAILED', `无法打开目录：${targetDir}`, errText);
          }
          return okResult(targetDir);
        } catch (err) {
          return errResult(toErrorInfo(err, 'OPEN_DIR_FAILED', '打开平台下载目录失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_GET_AUTH_STATES,
      async (): Promise<IpcResult<PlatformAuthState[]>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.cookieSessionManager.getAuthStates());
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_AUTH_STATUS_FAILED', '获取平台登录状态失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_OPEN_LOGIN_WINDOW,
      async (_event, platformRaw: unknown): Promise<IpcResult<OpenLoginWindowResponse>> => {
        try {
          const platform = parsePlatformOrThrow(platformRaw);
          const runtime = await deps.getRuntime(context);
          const result = await runtime.cookieSessionManager.openLoginWindow(
            platform,
            context.getMainWindow()
          );
          return okResult(result);
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_LOGIN_FAILED', '打开平台隔离登录窗口失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_IMPORT_COOKIES_FILE,
      async (
        _event,
        payload: { platform: DownloadPlatform; filePath?: string }
      ): Promise<IpcResult<{ canceled: boolean; authState: PlatformAuthState }>> => {
        try {
          const platform = parsePlatformOrThrow(payload?.platform);
          const runtime = await deps.getRuntime(context);
          let filePath = payload?.filePath;

          if (!filePath) {
            const parent = context.getMainWindow() ?? undefined;
            const dialogOpts: Electron.OpenDialogOptions = {
              title: '选择 Netscape 格式 cookies.txt 文件',
              filters: [
                { name: 'Cookie 文本文件', extensions: ['txt'] },
                { name: '所有文件', extensions: ['*'] }
              ],
              properties: ['openFile']
            };
            const picked = parent
              ? await dialog.showOpenDialog(parent, dialogOpts)
              : await dialog.showOpenDialog(dialogOpts);
            if (picked.canceled || !picked.filePaths[0]) {
              return okResult({
                canceled: true,
                authState: await runtime.cookieSessionManager.getPlatformAuthState(platform)
              });
            }
            filePath = picked.filePaths[0];
          }

          const authState = await runtime.cookieSessionManager.importCookiesFile(
            platform,
            filePath
          );
          return okResult({ canceled: false, authState });
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_IMPORT_COOKIES_FAILED', '导入 cookies.txt 失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_LOGOUT_PLATFORM,
      async (_event, platformRaw: unknown): Promise<IpcResult<PlatformAuthState>> => {
        try {
          const platform = parsePlatformOrThrow(platformRaw);
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.cookieSessionManager.logoutPlatform(platform));
        } catch (err) {
          return errResult(toErrorInfo(err, 'DOWNLOAD_LOGOUT_FAILED', '退出平台登录态失败'));
        }
      }
    );

    // Site Bookmarks ("one folder per site")
    router.handle(
      IpcChannels.DOWNLOAD_BOOKMARKS_GET,
      async (): Promise<IpcResult<SiteBookmarksSnapshot>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.siteBookmarkManager.getSnapshot());
        } catch (err) {
          return errResult(toErrorInfo(err, 'BOOKMARKS_LOAD_FAILED', '加载站点收藏失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BOOKMARKS_ADD,
      async (_event, rawPayload: unknown): Promise<IpcResult<AddSiteBookmarkResult>> => {
        try {
          const parsed = AddSiteBookmarkInputSchema.safeParse(rawPayload);
          if (!parsed.success) {
            throw createErrorInfo(
              'BOOKMARK_INVALID_INPUT',
              '收藏链接格式无效',
              '请输入有效的站点或视频页面网址。'
            );
          }
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.siteBookmarkManager.addBookmark(parsed.data));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BOOKMARK_ADD_FAILED', '添加站点收藏失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BOOKMARKS_RENAME_FOLDER,
      async (_event, rawPayload: unknown): Promise<IpcResult<SiteBookmarksSnapshot>> => {
        try {
          const parsed = RenameBookmarkFolderSchema.safeParse(rawPayload);
          if (!parsed.success) {
            throw createErrorInfo('BOOKMARK_INVALID_NAME', '文件夹名称或颜色格式无效');
          }
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.siteBookmarkManager.renameFolder(parsed.data));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BOOKMARK_RENAME_FAILED', '重命名站点文件夹失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BOOKMARKS_REMOVE_FOLDER,
      async (_event, siteKey: string): Promise<IpcResult<SiteBookmarksSnapshot>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.siteBookmarkManager.removeFolder(String(siteKey ?? '')));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BOOKMARK_REMOVE_FOLDER_FAILED', '删除站点文件夹失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BOOKMARKS_REMOVE_PAGE,
      async (
        _event,
        payload: { siteKey: string; pageId: string }
      ): Promise<IpcResult<SiteBookmarksSnapshot>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(
            await runtime.siteBookmarkManager.removePage(
              String(payload?.siteKey ?? ''),
              String(payload?.pageId ?? '')
            )
          );
        } catch (err) {
          return errResult(toErrorInfo(err, 'BOOKMARK_REMOVE_PAGE_FAILED', '移除收藏页面失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BOOKMARKS_MUTE_PROMPT,
      async (_event, siteKey: string): Promise<IpcResult<SiteBookmarksSnapshot>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.siteBookmarkManager.mutePrompt(String(siteKey ?? '')));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BOOKMARK_MUTE_FAILED', '更新站点提示偏好失败'));
        }
      }
    );

    // Inline WebContentsView Browser
    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_GET_STATE,
      async (): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(mgr.getState());
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_STATE_FAILED', '获取内置浏览器状态失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_OPEN,
      async (_event, url: string): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(await mgr.open(String(url ?? '')));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_OPEN_FAILED', '打开内置浏览器失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_NAVIGATE,
      async (_event, url: string): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(await mgr.navigate(String(url ?? '')));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_NAVIGATE_FAILED', '内置浏览器跳转失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_BACK,
      async (): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(mgr.goBack());
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_NAV_FAILED', '浏览器后退失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_FORWARD,
      async (): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(mgr.goForward());
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_NAV_FAILED', '浏览器前进失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_RELOAD,
      async (): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(mgr.reload());
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_RELOAD_FAILED', '浏览器刷新失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_SET_BOUNDS,
      async (_event, rawBounds: unknown): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const parsed = InlineBrowserBoundsSchema.safeParse(rawBounds);
          if (!parsed.success) {
            throw createErrorInfo('BROWSER_INVALID_BOUNDS', '浏览器视图区域参数无效');
          }
          const mgr = await ensureBrowserManager();
          return okResult(mgr.setBounds(parsed.data));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_BOUNDS_FAILED', '调整内置浏览器视图区域失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_POPOUT,
      async (_event, url?: string): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(await mgr.popoutWindow(typeof url === 'string' ? url : undefined));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_POPOUT_FAILED', '打开独立浏览窗口失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_BOOKMARK_CURRENT,
      async (): Promise<IpcResult<AddSiteBookmarkResult>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(await mgr.bookmarkCurrentPage());
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_BOOKMARK_FAILED', '收藏当前网页失败'));
        }
      }
    );

    router.handle(
      IpcChannels.DOWNLOAD_BROWSER_CLOSE,
      async (): Promise<IpcResult<InlineBrowserState>> => {
        try {
          const mgr = await ensureBrowserManager();
          return okResult(mgr.close());
        } catch (err) {
          return errResult(toErrorInfo(err, 'BROWSER_CLOSE_FAILED', '关闭内置浏览器失败'));
        }
      }
    );
  };
}

export const registerDownloadIpc: IpcRegistrar = createDownloadIpcRegistrar({
  getRuntime: getSharedMediaRuntime
});
