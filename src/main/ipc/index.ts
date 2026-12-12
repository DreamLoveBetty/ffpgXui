import {
  app,
  dialog,
  ipcMain,
  nativeTheme,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent
} from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  errResult,
  IpcChannels,
  okResult,
  type AppTheme,
  type IpcChannelName,
  type IpcResult,
  type LegalInfoResponse,
  type OpenDirectoryOptions,
  type OpenFilesOptions,
  type SaveFileOptions
} from '../../shared/ipc';
import {
  SUPPORTED_AUDIO_EXTENSIONS,
  SUPPORTED_IMAGE_EXTENSIONS,
  SUPPORTED_VIDEO_EXTENSIONS
} from '../../shared/types';

export interface IpcContext {
  getMainWindow: () => BrowserWindow | null;
  registerCleanup: (hook: () => void | Promise<void>) => () => void;
  emitToRenderer: <T>(channel: IpcChannelName, payload: T) => void;
}

export interface IpcRouter {
  handle: <TArgs extends unknown[], TResult>(
    channel: IpcChannelName,
    handler: (event: IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult
  ) => void;
}

export type IpcRegistrar = (router: IpcRouter, context: IpcContext) => void | Promise<void>;

function createNotImplementedResult(channel: string): IpcResult<never> {
  return errResult({
    code: 'NOT_IMPLEMENTED',
    message: `当前模块接口（${channel}）尚未接入后端实现`,
    suggestion: '请等待核心服务模块初始化完成后重试',
    recoverable: true
  });
}

function createSafeIpcRouter(): IpcRouter {
  return {
    handle(channel, handler) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, handler);
    }
  };
}

function resolveAppVersion(): string {
  const activeHotVersion = (
    globalThis as { __ffpgxBootContext?: { activeVersion?: string } }
  ).__ffpgxBootContext?.activeVersion;
  if (typeof activeHotVersion === 'string' && activeHotVersion.trim().length > 0) {
    return activeHotVersion.trim();
  }
  if (!app.isPackaged) {
    const candidates = [
      join(app.getAppPath(), 'package.json'),
      join(__dirname, '../../package.json'),
      join(process.cwd(), 'package.json')
    ];
    for (const candidate of candidates) {
      if (!existsSync(candidate)) {
        continue;
      }
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as {
          name?: unknown;
          version?: unknown;
        };
        if (
          parsed.name === 'ffpgxui' &&
          typeof parsed.version === 'string' &&
          parsed.version.trim().length > 0
        ) {
          return parsed.version.trim();
        }
      } catch {
        // Ignore unreadable candidate and try next fallback.
      }
    }
  }
  return app.getVersion();
}

function readFirstExistingFile(candidatePaths: string[]): string | null {
  for (const candidate of candidatePaths) {
    if (!existsSync(candidate)) {
      continue;
    }
    try {
      const content = readFileSync(candidate, 'utf8');
      if (content.trim().length > 0) {
        return content;
      }
    } catch {
      // Ignore unreadable candidate and try next fallback.
    }
  }
  return null;
}

function loadLegalInfo(): LegalInfoResponse {
  const searchDirs = app.isPackaged
    ? [join(process.resourcesPath, 'licenses')]
    : [app.getAppPath(), process.cwd(), join(__dirname, '../..')];

  const license =
    readFirstExistingFile(searchDirs.map((dir) => join(dir, 'LICENSE'))) ??
    [
      'GNU GENERAL PUBLIC LICENSE',
      'Version 3, 29 June 2007',
      '',
      'ffpgXui is licensed under the GNU General Public License v3.0 (GPL-3.0-only).',
      'The complete license text is distributed in LICENSE alongside this application.'
    ].join('\n');

  const thirdPartyNotices =
    readFirstExistingFile(searchDirs.map((dir) => join(dir, 'THIRD_PARTY_NOTICES.md'))) ??
    [
      '# Third-Party Notices',
      '',
      '- FFmpeg / ffprobe (GPLv3 static build with libx264, libx265, libass, libfreetype, libsvtav1, libvpx, libopus, libmp3lame)',
      '- Electron, React, Tailwind CSS, Zustand, Zod, Lucide Icons'
    ].join('\n');

  return { license, thirdPartyNotices };
}

function registerAppAndDialogHandlers(router: IpcRouter, context: IpcContext): void {
  router.handle(IpcChannels.APP_GET_VERSION, () => resolveAppVersion());

  router.handle(IpcChannels.APP_GET_PLATFORM, () => ({
    platform: process.platform,
    arch: process.arch
  }));

  router.handle(IpcChannels.APP_GET_LEGAL_INFO, () => okResult(loadLegalInfo()));

  router.handle(
    IpcChannels.APP_SET_NATIVE_THEME,
    (_event, theme: unknown): IpcResult<{ theme: AppTheme }> => {
      if (theme !== 'light' && theme !== 'dark') {
        return errResult({
          code: 'INVALID_ARGUMENT',
          message: '不支持的主题模式，仅支持日间（light）或夜间（dark）',
          recoverable: true
        });
      }

      nativeTheme.themeSource = theme;
      const win = context.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.setBackgroundColor(theme === 'dark' ? '#15171C' : '#EEF0F3');
      }
      return okResult({ theme });
    }
  );

  router.handle(IpcChannels.APP_REVEAL_IN_FINDER, (_event, filePath: string) => {
    if (!filePath || typeof filePath !== 'string' || !existsSync(filePath)) {
      return errResult({
        code: 'FILE_NOT_FOUND',
        message: '目标文件或目录不存在，无法在系统文件管理器中定位',
        suggestion: '请确认文件未被移动或删除后重试',
        recoverable: true
      });
    }
    shell.showItemInFolder(filePath);
    return okResult(undefined);
  });

  router.handle(
    IpcChannels.DIALOG_OPEN_FILES,
    async (_event, options: OpenFilesOptions = {}) => {
      const parent = context.getMainWindow() ?? undefined;
      const defaultFilters = [
        {
          name: '音视频与媒体文件',
          extensions: [
            ...SUPPORTED_VIDEO_EXTENSIONS,
            ...SUPPORTED_AUDIO_EXTENSIONS,
            ...SUPPORTED_IMAGE_EXTENSIONS
          ]
        },
        { name: '视频文件', extensions: [...SUPPORTED_VIDEO_EXTENSIONS] },
        { name: '音频文件', extensions: [...SUPPORTED_AUDIO_EXTENSIONS] },
        { name: '图片文件', extensions: [...SUPPORTED_IMAGE_EXTENSIONS] },
        { name: '所有文件', extensions: ['*'] }
      ];

      const properties: Electron.OpenDialogOptions['properties'] = ['openFile'];
      if (options.multiple !== false) {
        properties.push('multiSelections');
      }

      const result = parent
        ? await dialog.showOpenDialog(parent, {
            title: options.title ?? '选择媒体文件',
            filters: options.filters ?? defaultFilters,
            properties
          })
        : await dialog.showOpenDialog({
            title: options.title ?? '选择媒体文件',
            filters: options.filters ?? defaultFilters,
            properties
          });

      return okResult({
        canceled: result.canceled,
        filePaths: result.filePaths
      });
    }
  );

  router.handle(
    IpcChannels.DIALOG_OPEN_DIRECTORY,
    async (_event, options: OpenDirectoryOptions = {}) => {
      const parent = context.getMainWindow() ?? undefined;
      const properties: Electron.OpenDialogOptions['properties'] = [
        'openDirectory',
        'createDirectory'
      ];

      const result = parent
        ? await dialog.showOpenDialog(parent, {
            title: options.title ?? '选择输出目录',
            properties
          })
        : await dialog.showOpenDialog({
            title: options.title ?? '选择输出目录',
            properties
          });

      return okResult({
        canceled: result.canceled,
        dirPath: result.filePaths[0] ?? null
      });
    }
  );

  router.handle(IpcChannels.DIALOG_SAVE_FILE, async (_event, options: SaveFileOptions = {}) => {
    const parent = context.getMainWindow() ?? undefined;
    const dialogOptions: Electron.SaveDialogOptions = {
      title: options.title ?? '保存文件',
      defaultPath: options.defaultPath,
      filters: options.filters
    };

    const result = parent
      ? await dialog.showSaveDialog(parent, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    return okResult({
      canceled: result.canceled,
      filePath: result.filePath ?? null
    });
  });
}

const STUBBED_INVOKE_CHANNELS: IpcChannelName[] = [
  IpcChannels.MEDIA_PROBE,
  IpcChannels.MEDIA_IMPORT_FILES,
  IpcChannels.MEDIA_EXPORT_INFO_JSON,
  IpcChannels.MEDIA_GET_STREAM_URL,
  IpcChannels.MEDIA_GET_THUMBNAILS,
  IpcChannels.MEDIA_GET_WAVEFORM,
  IpcChannels.MEDIA_GET_PROXY_STATE,
  IpcChannels.MEDIA_REQUEST_PROXY,
  IpcChannels.MEDIA_CANCEL_PROXY,
  IpcChannels.MEDIA_PARSE_SUBTITLE,
  IpcChannels.SETTINGS_GET,
  IpcChannels.SETTINGS_UPDATE,
  IpcChannels.SETTINGS_GET_BINARY_STATUS,
  IpcChannels.SETTINGS_VALIDATE_FFMPEG_PATH,
  IpcChannels.SETTINGS_DETECT_HW_ACCEL,
  IpcChannels.SETTINGS_GET_CACHE_STATS,
  IpcChannels.SETTINGS_CLEAR_CACHE,
  IpcChannels.JOB_PREVIEW_COMMAND,
  IpcChannels.JOB_START,
  IpcChannels.JOB_CANCEL,
  IpcChannels.JOB_RESOLVE_SAFE_OUTPUT_PATH,
  IpcChannels.BATCH_START,
  IpcChannels.BATCH_CANCEL,
  IpcChannels.BATCH_CANCEL_ITEM,
  IpcChannels.BATCH_RETRY_FAILED,
  IpcChannels.BATCH_GET_STATE,
  IpcChannels.PROJECT_SAVE,
  IpcChannels.PROJECT_OPEN,
  IpcChannels.PRESET_LIST,
  IpcChannels.PRESET_SAVE_CUSTOM,
  IpcChannels.PRESET_DELETE_CUSTOM,
  IpcChannels.DOWNLOAD_GET_ENGINE_STATUS,
  IpcChannels.DOWNLOAD_VALIDATE_PATHS,
  IpcChannels.DOWNLOAD_UPDATE_YTDLP,
  IpcChannels.DOWNLOAD_PROBE_URL,
  IpcChannels.DOWNLOAD_START,
  IpcChannels.DOWNLOAD_LIST,
  IpcChannels.DOWNLOAD_CANCEL,
  IpcChannels.DOWNLOAD_RETRY,
  IpcChannels.DOWNLOAD_REMOVE,
  IpcChannels.DOWNLOAD_CLEAR_COMPLETED,
  IpcChannels.DOWNLOAD_OPEN_PLATFORM_DIR,
  IpcChannels.DOWNLOAD_GET_AUTH_STATES,
  IpcChannels.DOWNLOAD_OPEN_LOGIN_WINDOW,
  IpcChannels.DOWNLOAD_IMPORT_COOKIES_FILE,
  IpcChannels.DOWNLOAD_LOGOUT_PLATFORM
];

/**
 * Registers core app/dialog IPC handlers, installs safe stubs for unmounted
 * domain channels, and executes any plugged-in domain IPC registrars.
 */
export async function registerIpcHandlers(
  context: IpcContext,
  registrars: IpcRegistrar[] = []
): Promise<IpcRouter> {
  const router = createSafeIpcRouter();

  for (const channel of STUBBED_INVOKE_CHANNELS) {
    router.handle(channel, () => createNotImplementedResult(channel));
  }

  registerAppAndDialogHandlers(router, context);

  for (const registerDomain of registrars) {
    await registerDomain(router, context);
  }

  return router;
}
