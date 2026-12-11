import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = '/Users/huangjiahui/Projects/ffpgXui';
const ARTIFACT_DIR =
  '/Users/huangjiahui/.gemini/antigravity/brain/12043b04-783b-425c-a574-6f77b92f5f80';
const USER_DATA_DIR = `/tmp/ffpgxui-m4-frameless-${Date.now()}`;

async function assertNoLayoutOverflow(page, label) {
  const layout = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight
  }));
  assert.ok(
    layout.scrollWidth <= layout.innerWidth,
    `${label}: horizontal overflow ${layout.scrollWidth} > ${layout.innerWidth}`
  );
  assert.ok(
    layout.scrollHeight <= layout.innerHeight,
    `${label}: vertical overflow ${layout.scrollHeight} > ${layout.innerHeight}`
  );
}

async function listActiveFfmpegProcesses() {
  try {
    const { stdout } = await execFileAsync('ps', ['-ax', '-o', 'pid=,ppid=,stat=,command=']);
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => {
        if (!line) return false;
        const parts = line.split(/\s+/);
        const cmd = parts[3] ?? '';
        return cmd === 'ffmpeg' || cmd.endsWith('/ffmpeg');
      });
  } catch {
    return [];
  }
}

async function run() {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await mkdir(USER_DATA_DIR, { recursive: true });

  const consoleErrors = [];
  const pageErrors = [];
  let closedNormally = false;

  const electronApp = await electron.launch({
    args: [join(PROJECT_ROOT, 'out/main/index.js'), `--user-data-dir=${USER_DATA_DIR}`],
    cwd: PROJECT_ROOT,
    env: { ...process.env }
  });

  try {
    const page = await electronApp.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('header');
    await page.waitForTimeout(800);

    // 1. Verify frameless window (zero system titlebar height) & persistent tray
    const mainInitState = await electronApp.evaluate(({ app, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('No main BrowserWindow');
      const bounds = win.getBounds();
      const contentBounds = win.getContentBounds();
      const debug = app.__ffpgxTrayDebug;
      const tray = debug?.getTray?.();
      return {
        platform: process.platform,
        bounds,
        contentBounds,
        hasDebug: Boolean(debug),
        hasTray: Boolean(tray),
        trayDestroyed: tray ? tray.isDestroyed() : true,
        isVisible: win.isVisible(),
        isQuitting: debug?.isQuitting?.() ?? null
      };
    });

    console.log('[Frameless & Tray Initial State]', JSON.stringify(mainInitState));
    assert.equal(
      mainInitState.bounds.height,
      mainInitState.contentBounds.height,
      `Expected no OS titlebar height (${mainInitState.bounds.height} !== ${mainInitState.contentBounds.height})`
    );
    assert.equal(
      mainInitState.bounds.width,
      mainInitState.contentBounds.width,
      'Window width should equal content width'
    );
    assert.equal(mainInitState.hasDebug, true, '__ffpgxTrayDebug must be mounted');
    assert.equal(mainInitState.hasTray, true, 'App tray must exist');
    assert.equal(mainInitState.trayDestroyed, false, 'App tray must not be destroyed');
    assert.equal(mainInitState.isVisible, true);
    assert.equal(mainInitState.isQuitting, false);

    // 2. Verify TopBar drag region & no-drag interactive buttons
    const dragInfo = await page.evaluate(() => {
      const header = document.querySelector('header');
      if (!header) throw new Error('Missing header');
      const headerRegion = getComputedStyle(header).getPropertyValue('-webkit-app-region').trim();
      const buttons = Array.from(header.querySelectorAll('button'));
      const buttonStates = buttons.map((btn) => ({
        text: (btn.textContent || btn.getAttribute('aria-label') || '').trim(),
        hasNoDragClass: btn.classList.contains('app-no-drag'),
        region: getComputedStyle(btn).getPropertyValue('-webkit-app-region').trim()
      }));
      return {
        headerHasDragClass: header.classList.contains('app-drag-region'),
        headerRegion,
        buttonStates
      };
    });

    console.log('[TopBar Drag Regions]', JSON.stringify(dragInfo));
    assert.equal(dragInfo.headerHasDragClass, true, 'Header must have app-drag-region class');
    assert.equal(dragInfo.headerRegion, 'drag', 'Header computed -webkit-app-region must be drag');
    assert.ok(dragInfo.buttonStates.length >= 5, 'Expected TopBar buttons');
    for (const btn of dragInfo.buttonStates) {
      assert.equal(btn.hasNoDragClass, true, `Button "${btn.text}" missing app-no-drag`);
      assert.equal(btn.region, 'no-drag', `Button "${btn.text}" computed region must be no-drag`);
    }

    // 3. Click "打开设置" button (proves no-drag works) and close
    await page.getByRole('button', { name: '打开设置' }).click();
    const settingsDialog = page.getByRole('dialog', { name: '引擎与偏好设置' });
    await settingsDialog.waitFor({ state: 'visible', timeout: 5000 });
    await settingsDialog.getByRole('button', { name: '关闭设置' }).click();
    await settingsDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Also verify tray IPC 'app:openSettings' opens SettingsModal cleanly
    await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.webContents.send('app:openSettings');
    });
    await settingsDialog.waitFor({ state: 'visible', timeout: 5000 });
    await settingsDialog.getByRole('button', { name: '关闭设置' }).click();
    await settingsDialog.waitFor({ state: 'hidden', timeout: 5000 });

    await assertNoLayoutOverflow(page, 'm4-frameless-window');
    const shotPath = join(ARTIFACT_DIR, 'm4_frameless_window_1440x900.png');
    await page.screenshot({ path: shotPath });
    console.log('[Screenshot Saved]', shotPath);

    // 4. Verify close hides window to tray instead of quitting, and showMainWindow restores it
    await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.close();
    });
    await page.waitForTimeout(350);

    const hiddenState = await electronApp.evaluate(({ app, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const debug = app.__ffpgxTrayDebug;
      const tray = debug?.getTray?.();
      return {
        hasWin: Boolean(win),
        winDestroyed: win ? win.isDestroyed() : true,
        isVisible: win ? win.isVisible() : null,
        isQuitting: debug?.isQuitting?.() ?? null,
        trayAlive: Boolean(tray && !tray.isDestroyed())
      };
    });
    console.log('[After win.close()]', JSON.stringify(hiddenState));
    assert.equal(hiddenState.hasWin, true);
    assert.equal(hiddenState.winDestroyed, false, 'Window must NOT be destroyed on close');
    assert.equal(hiddenState.isVisible, false, 'Window must hide to tray on close');
    assert.equal(hiddenState.isQuitting, false);
    assert.equal(hiddenState.trayAlive, true);

    const restoredState = await electronApp.evaluate(({ app, BrowserWindow }) => {
      app.__ffpgxTrayDebug.showMainWindow();
      const win = BrowserWindow.getAllWindows()[0];
      return {
        winDestroyed: win ? win.isDestroyed() : true,
        isVisible: win ? win.isVisible() : null
      };
    });
    await page.waitForTimeout(200);
    console.log('[After showMainWindow()]', JSON.stringify(restoredState));
    assert.equal(restoredState.winDestroyed, false);
    assert.equal(restoredState.isVisible, true, 'showMainWindow must restore window visibility');

    // 5. Verify quitApp() (same path as tray "退出 ffpgXui") exits cleanly without hanging
    const closePromise = electronApp.waitForEvent('close', { timeout: 10000 });
    await electronApp.evaluate(({ app }) => {
      setTimeout(() => {
        app.__ffpgxTrayDebug.quitApp();
      }, 40);
    });
    await closePromise;
    closedNormally = true;
    console.log('[quitApp() Exit OK]');

    const strayFfmpeg = await listActiveFfmpegProcesses();
    assert.equal(strayFfmpeg.length, 0, `Leftover ffmpeg: ${strayFfmpeg.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log('ALL M4 FRAMELESS & TRAY ACCEPTANCE CHECKS PASSED!');
  } finally {
    if (!closedNormally) {
      await electronApp.close().catch(() => undefined);
    }
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error('M4 FRAMELESS & TRAY ACCEPTANCE FAILED:', err);
  process.exit(1);
});
