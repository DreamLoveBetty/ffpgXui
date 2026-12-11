import { app, Menu, nativeImage, Tray, type NativeImage } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface AppTrayOptions {
  isWindowVisible: () => boolean;
  showMainWindow: () => void;
  hideMainWindow: () => void;
  openSettings: () => void;
  quitApp: () => void;
}

const FALLBACK_TRAY_TEMPLATE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAYAAABWzo5XAAAAfUlEQVR42mNgGPGggIGB4SwDA8MVBgaGleQacomBgeE/GmYk1ZA0qMavDAwMrgwMDMYMDAzS5LhmH9SgIErD5gjUIBdyDZjKwMBwAMmgA0g4i1hDGLEELjJ+TYqLtBkYGDyQXOSBhEUGJIwGr0GHoAY5UWoQLwMDQ+TQLB4AEosn1PYIwy4AAAAASUVORK5CYII=';

let appTray: Tray | null = null;
let trayOptions: AppTrayOptions | null = null;

function createFallbackTrayImage(): NativeImage {
  return nativeImage.createFromBuffer(Buffer.from(FALLBACK_TRAY_TEMPLATE_PNG_BASE64, 'base64'));
}

function resolveTrayAssetPath(fileName: string): string | null {
  const dirs = app.isPackaged
    ? [join(process.resourcesPath, 'icons')]
    : [
        join(app.getAppPath(), 'build'),
        join(__dirname, '../../build'),
        join(process.cwd(), 'build')
      ];

  for (const dir of dirs) {
    const candidate = join(dir, fileName);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function loadTrayIcon(): NativeImage {
  if (process.platform === 'darwin') {
    const templatePath = resolveTrayAssetPath('trayTemplate.png');
    const img = templatePath ? nativeImage.createFromPath(templatePath) : createFallbackTrayImage();
    const finalImg = img.isEmpty() ? createFallbackTrayImage() : img;
    finalImg.setTemplateImage(true);
    return finalImg;
  }

  const iconPath = resolveTrayAssetPath('icon.png');
  if (iconPath) {
    const img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) {
      return img.resize({ width: 20, height: 20 });
    }
  }
  return createFallbackTrayImage().resize({ width: 20, height: 20 });
}

function buildTrayContextMenu(options: AppTrayOptions): Electron.Menu {
  const visible = options.isWindowVisible();
  return Menu.buildFromTemplate([
    {
      label: visible ? '隐藏到状态栏' : '显示主窗口',
      click: () => {
        if (options.isWindowVisible()) {
          options.hideMainWindow();
        } else {
          options.showMainWindow();
        }
      }
    },
    {
      label: '设置与引擎状态',
      click: () => {
        options.openSettings();
      }
    },
    { type: 'separator' },
    {
      label: '退出 ffpgXui',
      accelerator: 'CommandOrControl+Q',
      click: () => {
        options.quitApp();
      }
    }
  ]);
}

export function updateAppTrayMenu(): void {
  if (!appTray || appTray.isDestroyed() || !trayOptions) {
    return;
  }
  appTray.setContextMenu(buildTrayContextMenu(trayOptions));
}

export function createAppTray(options: AppTrayOptions): Tray {
  trayOptions = options;
  if (appTray && !appTray.isDestroyed()) {
    updateAppTrayMenu();
    return appTray;
  }

  const icon = loadTrayIcon();
  const tray = new Tray(icon);
  tray.setToolTip('ffpgXui · 视频后期处理工作台');
  tray.setContextMenu(buildTrayContextMenu(options));

  if (process.platform !== 'darwin') {
    tray.on('click', () => {
      if (options.isWindowVisible()) {
        options.hideMainWindow();
      } else {
        options.showMainWindow();
      }
    });
  }

  appTray = tray;
  return tray;
}

export function destroyAppTray(): void {
  if (appTray && !appTray.isDestroyed()) {
    appTray.destroy();
  }
  appTray = null;
  trayOptions = null;
}

export function getAppTray(): Tray | null {
  if (appTray && appTray.isDestroyed()) {
    appTray = null;
  }
  return appTray;
}
