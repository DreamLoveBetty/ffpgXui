import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const PROJECT_ROOT = '/Users/huangjiahui/Projects/ffpgXui';
const ARTIFACT_DIR =
  process.env.FFPGX_ARTIFACT_DIR ||
  '/Users/huangjiahui/.gemini/antigravity/brain/85668e7b-f430-4451-8ff2-9b214906031b';
const FIXTURES = [
  '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
  '/tmp/ffpgxui-fixtures/bgm.mp3'
];
const USER_DATA_DIR = `/tmp/ffpgxui-m4-glass-${Date.now()}`;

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

async function dismissToastIfVisible(page) {
  const closeBtn = page.getByRole('button', { name: '关闭提示' });
  if (await closeBtn.count()) {
    await closeBtn.first().click().catch(() => undefined);
    await page.waitForTimeout(120);
  }
}

async function run() {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await mkdir(USER_DATA_DIR, { recursive: true });

  const consoleErrors = [];
  const pageErrors = [];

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

    // Wait for initApp platform sync
    await page.waitForFunction(() => document.documentElement.dataset.platform === 'darwin', {
      timeout: 10000
    });
    await page.waitForTimeout(400);

    // 1. Assert darwin dataset, backdrop transparency, glass blur, G2 BrandMark & main window vibrancy backgroundColor
    const mainWinColors = await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('Missing main BrowserWindow');
      return {
        // Note: Electron's win.getBackgroundColor() strips alpha and returns #RRGGBB (#000000 for #00000000)
        backgroundColor: win.getBackgroundColor(),
        bounds: win.getBounds(),
        contentBounds: win.getContentBounds()
      };
    });
    console.log('[Main Window Opaque Background State]', JSON.stringify(mainWinColors));
    assert.equal(
      mainWinColors.backgroundColor.toLowerCase(),
      '#eef0f3',
      `Expected opaque light #eef0f3 window background, got ${mainWinColors.backgroundColor}`
    );

    const glassProps = await page.evaluate(() => {
      const header = document.querySelector('header');
      const nav = document.querySelector('nav[aria-label="主功能导航"]');
      const backdrop = document.querySelector('.app-backdrop');
      const brandSvg = header?.querySelector('svg[data-brand-mark="g2"]');
      const orangeBar = brandSvg?.querySelector('line[stroke="#EA580C"]');
      if (!header || !nav || !backdrop) {
        throw new Error('Missing core glass layout elements');
      }
      const hs = getComputedStyle(header);
      const ns = getComputedStyle(nav);
      const bs = getComputedStyle(document.body);
      const ab = getComputedStyle(backdrop);
      return {
        platformDataset: document.documentElement.dataset.platform,
        headerBackdropFilter: hs.backdropFilter || hs.webkitBackdropFilter || '',
        navBackdropFilter: ns.backdropFilter || ns.webkitBackdropFilter || '',
        bodyBg: bs.backgroundColor,
        appBackdropBg: ab.backgroundColor,
        hasHeaderBrandMark: Boolean(brandSvg),
        hasOrangeBarInLogo: Boolean(orangeBar)
      };
    });
    console.log('[Liquid Glass Computed Props]', JSON.stringify(glassProps));
    assert.equal(glassProps.platformDataset, 'darwin');
    assert.ok(
      glassProps.headerBackdropFilter.includes('blur('),
      `Expected header backdrop blur, got: ${glassProps.headerBackdropFilter}`
    );
    assert.ok(
      glassProps.navBackdropFilter.includes('blur('),
      `Expected nav backdrop blur, got: ${glassProps.navBackdropFilter}`
    );
    assert.equal(glassProps.bodyBg, 'rgb(238, 240, 243)', 'body must use opaque studio base #eef0f3');
    assert.equal(
      glassProps.appBackdropBg,
      'rgb(238, 240, 243)',
      'app-backdrop must use opaque studio base #eef0f3'
    );
    assert.equal(glassProps.hasHeaderBrandMark, true, 'Header must render G2 BrandMark SVG');
    assert.equal(glassProps.hasOrangeBarInLogo, true, 'G2 BrandMark must include #EA580C bar');

    // 2. Import sample_1080p.mp4 + bgm.mp3 and capture glass_video_edit.png
    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, FIXTURES);
    await page.getByRole('button', { name: /导入素材/ }).click();

    const assetDrawer = page.locator('aside[aria-label="素材库"]');
    await assetDrawer.getByText('sample_1080p.mp4').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('bgm.mp3').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('sample_1080p.mp4').click();
    await page.waitForTimeout(800);
    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'glass-video-edit');

    const editShot = join(ARTIFACT_DIR, 'glass_video_edit.png');
    await page.screenshot({ path: editShot });
    console.log('[Screenshot Saved]', editShot);

    // 3. Switch to 格式转换 and capture glass_format_convert.png
    const nav = page.locator('nav[aria-label="主功能导航"]');
    await nav.getByRole('button', { name: '格式转换' }).click();
    await page.locator('aside[aria-label="格式转换面板"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(250);
    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'glass-format-convert');

    const convertShot = join(ARTIFACT_DIR, 'glass_format_convert.png');
    await page.screenshot({ path: convertShot });
    console.log('[Screenshot Saved]', convertShot);

    // 4. Switch to 批量处理 and capture glass_batch.png
    await nav.getByRole('button', { name: '批量处理' }).click();
    await page.locator('section[aria-label="批量处理工作区"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(250);
    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'glass-batch');

    const batchShot = join(ARTIFACT_DIR, 'glass_batch.png');
    await page.screenshot({ path: batchShot });
    console.log('[Screenshot Saved]', batchShot);

    // 5. Open Settings Modal, verify glass overlay & About G2 BrandMark, capture glass_settings.png
    await page.getByRole('button', { name: '打开设置' }).click();
    const settingsDialog = page.getByRole('dialog', { name: '引擎与偏好设置' });
    await settingsDialog.waitFor({ state: 'visible', timeout: 5000 });

    const modalGlass = await settingsDialog.evaluate((dialogRoot) => {
      const overlayStyle = getComputedStyle(dialogRoot);
      const brandMark = dialogRoot.querySelector('svg[data-brand-mark="g2"]');
      const orangeBar = brandMark?.querySelector('line[stroke="#EA580C"]');
      if (brandMark) {
        brandMark.scrollIntoView({ block: 'center' });
      }
      return {
        overlayBlur: overlayStyle.backdropFilter || overlayStyle.webkitBackdropFilter || '',
        hasSettingsBrandMark: Boolean(brandMark),
        hasOrangeBar: Boolean(orangeBar)
      };
    });
    console.log('[Settings Modal Glass & BrandMark]', JSON.stringify(modalGlass));
    assert.ok(modalGlass.overlayBlur.includes('blur('), 'Settings overlay must use glass blur');
    assert.equal(modalGlass.hasSettingsBrandMark, true, 'Settings About section must show G2 BrandMark');
    assert.equal(modalGlass.hasOrangeBar, true);
    await page.waitForTimeout(200);
    await assertNoLayoutOverflow(page, 'glass-settings');

    const settingsShot = join(ARTIFACT_DIR, 'glass_settings.png');
    await page.screenshot({ path: settingsShot });
    console.log('[Screenshot Saved]', settingsShot);

    await settingsDialog.getByRole('button', { name: '关闭设置' }).click();
    await settingsDialog.waitFor({ state: 'hidden', timeout: 5000 });

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log('ALL M4 LIQUID GLASS ACCEPTANCE CHECKS PASSED!');
  } finally {
    await electronApp.close().catch(() => undefined);
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error('M4 LIQUID GLASS ACCEPTANCE FAILED:', err);
  process.exit(1);
});
