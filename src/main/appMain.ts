import { app, BrowserWindow, Menu, nativeImage, type MenuItemConstructorOptions } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { IpcChannels } from '../shared/ipc';
import { applyGlobalUserAgentFallback } from './download/browserHeaders';
import { registerIpcHandlers, type IpcContext, type IpcRegistrar } from './ipc';
import { registerBatchIpc } from './ipc/batchIpc';
import { registerDownloadIpc } from './ipc/downloadIpc';
import { registerJobIpc } from './ipc/jobIpc';
import { registerMediaIpc } from './ipc/mediaIpc';
import { registerPresetIpc } from './ipc/presetIpc';
import { registerProjectIpc } from './ipc/projectIpc';
import { registerSettingsIpc } from './ipc/settingsIpc';
import { createUpdaterIpcRegistrar } from './ipc/updaterIpc';
import { getSharedMediaRuntime } from './media/mediaRuntime';
import { createAppTray, destroyAppTray, getAppTray, updateAppTrayMenu } from './tray';
import { HotUpdateManager } from './updater/hotUpdateManager';
import type { HotUpdateBootContext } from './updater/hotUpdateState';

export type CleanupHook = () => void | Promise<void>;

const cleanupHooks = new Set<CleanupHook>();
let mainWindow: BrowserWindow | null = null;
let isCleaningUp = false;
let cleanupCompleted = false;
let isQuitting = false;
let lifecycleBound = false;
let activeBootContext: HotUpdateBootContext | null = null;
let activeUpdater: HotUpdateManager | null = null;

export function getActiveBootContext(): HotUpdateBootContext | null {
  return activeBootContext;
}

/**
 * Registers a pluggable cleanup callback invoked when the application exits.
 * Returns an unsubscribe function.
 */
export function registerCleanupHook(hook: CleanupHook): () => void {
  cleanupHooks.add(hook);
  return () => {
    cleanupHooks.delete(hook);
  };
}

async function runCleanupHooks(): Promise<void> {
  if (cleanupCompleted) {
    return;
  }
  const hooks = Array.from(cleanupHooks);
  await Promise.allSettled(hooks.map((hook) => Promise.resolve(hook())));
  cleanupCompleted = true;
}

function getPreloadPath(): string {
  return join(__dirname, '../preload/index.js');
}

function isAllowedNavigationUrl(targetUrl: string): boolean {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    try {
      return new URL(targetUrl).origin === new URL(devUrl).origin;
    } catch {
      return false;
    }
  }
  return targetUrl.startsWith('file://');
}

function resolveAppIconPath(): string | null {
  const dirs = app.isPackaged
    ? [join(process.resourcesPath, 'icons')]
    : [
        join(app.getAppPath(), 'build'),
        join(__dirname, '../../build'),
        join(process.cwd(), 'build')
      ];

  for (const dir of dirs) {
    const candidate = join(dir, 'icon.png');
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function hideTrafficLightsIfDarwin(window: BrowserWindow): void {
  if (process.platform === 'darwin' && typeof window.setWindowButtonVisibility === 'function') {
    window.setWindowButtonVisibility(false);
  }
}

function isMainWindowVisible(): boolean {
  return Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()
  );
}

export function showMainWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return createMainWindow();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  hideTrafficLightsIfDarwin(mainWindow);
  updateAppTrayMenu();
  return mainWindow;
}

export function hideMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
    updateAppTrayMenu();
  }
}

export function openSettingsFromTray(): void {
  const win = showMainWindow();
  if (!win.isDestroyed()) {
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) {
          win.webContents.send(IpcChannels.APP_OPEN_SETTINGS);
        }
      });
    } else {
      win.webContents.send(IpcChannels.APP_OPEN_SETTINGS);
    }
  }
}

export function quitApp(): void {
  isQuitting = true;
  app.quit();
}

export function createMainWindow(): BrowserWindow {
  const windowOptions: Electron.BrowserWindowConstructorOptions = {
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    title: 'ffpgXui',
    show: true,
    resizable: true,
    movable: true,
    hasShadow: true,
    webPreferences: {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  };

  if (process.platform === 'darwin') {
    windowOptions.titleBarStyle = 'hidden';
    windowOptions.backgroundColor = '#EEF0F3';
  } else {
    windowOptions.frame = false;
    windowOptions.backgroundColor = '#EEF0F3';
    const iconPath = resolveAppIconPath();
    if (iconPath) {
      windowOptions.icon = iconPath;
    }
  }

  const window = new BrowserWindow(windowOptions);
  hideTrafficLightsIfDarwin(window);

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigationUrl(url)) {
      event.preventDefault();
    }
  });

  window.webContents.once('did-finish-load', () => {
    activeBootContext?.markBootHealthy();
  });

  window.on('show', () => {
    hideTrafficLightsIfDarwin(window);
    updateAppTrayMenu();
  });

  window.on('leave-full-screen', () => {
    hideTrafficLightsIfDarwin(window);
  });

  window.on('hide', () => {
    updateAppTrayMenu();
  });

  window.on('minimize', () => {
    updateAppTrayMenu();
  });

  window.on('restore', () => {
    hideTrafficLightsIfDarwin(window);
    updateAppTrayMenu();
  });

  window.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      window.hide();
      updateAppTrayMenu();
    }
  });

  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
    updateAppTrayMenu();
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    void window.loadURL(devUrl);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }

  mainWindow = window;
  updateAppTrayMenu();
  return window;
}

function setupApplicationMenu(): void {
  const template: MenuItemConstructorOptions[] = [];

  if (process.platform === 'darwin') {
    template.push({
      label: app.name,
      submenu: [
        { label: '关于 ffpgXui', role: 'about' },
        { type: 'separator' },
        {
          label: '设置与引擎状态',
          accelerator: 'CommandOrControl+,',
          click: () => openSettingsFromTray()
        },
        { type: 'separator' },
        { label: '隐藏 ffpgXui', role: 'hide' },
        { label: '隐藏其他应用', role: 'hideOthers' },
        { label: '全部显示', role: 'unhide' },
        { type: 'separator' },
        {
          label: '退出 ffpgXui',
          accelerator: 'CommandOrControl+Q',
          click: () => quitApp()
        }
      ]
    });
  }

  template.push({
    label: '窗口',
    submenu: [
      {
        label: '显示主窗口',
        click: () => showMainWindow()
      },
      {
        label: '隐藏到状态栏',
        accelerator: 'CommandOrControl+W',
        click: () => hideMainWindow()
      },
      {
        label: '最小化',
        accelerator: 'CommandOrControl+M',
        role: 'minimize'
      },
      ...(process.platform !== 'darwin'
        ? [
            { type: 'separator' as const },
            {
              label: '设置与引擎状态',
              accelerator: 'CommandOrControl+,',
              click: () => openSettingsFromTray()
            },
            {
              label: '退出 ffpgXui',
              accelerator: 'CommandOrControl+Q',
              click: () => quitApp()
            }
          ]
        : [])
    ]
  });

  template.push({
    label: '编辑',
    submenu: [
      { label: '撤销', role: 'undo' },
      { label: '重做', role: 'redo' },
      { type: 'separator' },
      { label: '剪切', role: 'cut' },
      { label: '复制', role: 'copy' },
      { label: '粘贴', role: 'paste' },
      { label: '全选', role: 'selectAll' }
    ]
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createIpcContext(): IpcContext {
  return {
    getMainWindow: () => mainWindow,
    registerCleanup: registerCleanupHook,
    emitToRenderer: (channel, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(channel, payload);
      }
    }
  };
}

function bindAppLifecycleOnce(): void {
  if (lifecycleBound) return;
  lifecycleBound = true;

  app.on('activate', () => {
    showMainWindow();
  });

  app.on('window-all-closed', () => {
    // Resident in system tray / menu bar until explicitly exited.
  });

  app.on('before-quit', (event) => {
    isQuitting = true;
    destroyAppTray();

    if (cleanupCompleted) {
      return;
    }
    if (!isCleaningUp) {
      isCleaningUp = true;
      event.preventDefault();
      void runCleanupHooks().finally(() => {
        app.quit();
      });
    } else {
      event.preventDefault();
    }
  });
}

/**
 * Main hot-loadable application entrypoint invoked by the thin immutable `src/main/index.ts` shell.
 */
export async function startApp(bootContext: HotUpdateBootContext): Promise<void> {
  await app.whenReady();

  applyGlobalUserAgentFallback(app);

  activeBootContext = bootContext;
  (globalThis as { __ffpgxBootContext?: HotUpdateBootContext }).__ffpgxBootContext = bootContext;

  if (process.platform === 'darwin' && !app.isPackaged) {
    const dockIconPath = resolveAppIconPath();
    if (dockIconPath) {
      const dockIcon = nativeImage.createFromPath(dockIconPath);
      if (!dockIcon.isEmpty()) {
        app.dock?.setIcon(dockIcon);
      }
    }
  }

  (
    app as typeof app & {
      __ffpgxTrayDebug?: {
        getTray: typeof getAppTray;
        isQuitting: () => boolean;
        showMainWindow: typeof showMainWindow;
        hideMainWindow: typeof hideMainWindow;
        quitApp: typeof quitApp;
      };
    }
  ).__ffpgxTrayDebug = {
    getTray: getAppTray,
    isQuitting: () => isQuitting,
    showMainWindow,
    hideMainWindow,
    quitApp
  };

  const ipcContext = createIpcContext();
  activeUpdater = new HotUpdateManager({
    bootContext,
    getSettings: async () => {
      const runtime = await getSharedMediaRuntime(ipcContext);
      return runtime.settingsStore.get();
    },
    relaunchApp: () => {
      app.relaunch();
      quitApp();
    },
    onStatusChange: (status) => {
      ipcContext.emitToRenderer(IpcChannels.APP_UPDATE_STATUS, status);
    }
  });

  const domainRegistrars: IpcRegistrar[] = [
    registerSettingsIpc,
    registerMediaIpc,
    registerJobIpc,
    registerPresetIpc,
    registerBatchIpc,
    registerProjectIpc,
    registerDownloadIpc,
    createUpdaterIpcRegistrar({
      getUpdater: () => {
        if (!activeUpdater) {
          throw new Error('HotUpdateManager has not been initialized');
        }
        return activeUpdater;
      }
    })
  ];

  await registerIpcHandlers(ipcContext, domainRegistrars);
  setupApplicationMenu();
  createAppTray({
    isWindowVisible: isMainWindowVisible,
    showMainWindow,
    hideMainWindow,
    openSettings: openSettingsFromTray,
    quitApp
  });
  bindAppLifecycleOnce();
  createMainWindow();

  if (app.isPackaged || process.env['FFPGX_AUTO_CHECK_UPDATES'] === '1') {
    setTimeout(() => {
      void activeUpdater?.checkForUpdates({ silent: true });
    }, 5000).unref();
  }
}
