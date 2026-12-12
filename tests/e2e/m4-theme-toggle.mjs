import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = '/Users/huangjiahui/Projects/ffpgXui';
const ARTIFACT_DIR =
  process.env.FFPGX_ARTIFACT_DIR ||
  '/Users/huangjiahui/.gemini/antigravity/brain/85668e7b-f430-4451-8ff2-9b214906031b';
const FIXTURES = [
  '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
  '/tmp/ffpgxui-fixtures/bgm.mp3'
];
const USER_DATA_DIR = `/tmp/ffpgxui-m4-theme-${Date.now()}`;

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

function parseRgbChannels(cssColor) {
  const match = cssColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!match) throw new Error(`Cannot parse RGB channels from: ${cssColor}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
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

    // 1. Reset theme key and reload -> must default to 'light'
    await page.evaluate(() => window.localStorage.removeItem('ffpgxui.theme'));
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('header');
    await page.waitForFunction(() => document.documentElement.dataset.platform === 'darwin', {
      timeout: 10000
    });
    await page.waitForTimeout(250);

    const initialTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(initialTheme, 'light', `Expected default theme light, got ${initialTheme}`);

    // 2. Assert radiogroup "外观模式" inside LeftIconRail between "批量处理" and full version badge
    const nav = page.locator('nav[aria-label="主功能导航"]');
    const radiogroup = nav.getByRole('radiogroup', { name: '外观模式' });
    await radiogroup.waitFor({ state: 'visible', timeout: 5000 });
    const lightRadio = radiogroup.getByRole('radio', { name: '日间模式' });
    const darkRadio = radiogroup.getByRole('radio', { name: '夜间模式' });
    assert.equal(await lightRadio.getAttribute('aria-checked'), 'true');
    assert.equal(await darkRadio.getAttribute('aria-checked'), 'false');

    const batchBtnBox = await nav.getByRole('button', { name: '批量处理' }).boundingBox();
    const toggleBox = await radiogroup.boundingBox();
    const versionBadge = nav.getByTestId('sidebar-app-version');
    await versionBadge.waitFor({ state: 'visible', timeout: 5000 });
    const versionText = (await versionBadge.textContent())?.trim() ?? '';
    assert.match(versionText, /^v\d+\.\d+\.\d+/, `Expected full semver badge, got ${versionText}`);
    const versionBox = await versionBadge.boundingBox();
    assert.ok(batchBtnBox && toggleBox && versionBox, 'Missing boundingBox inside LeftIconRail');
    assert.ok(
      toggleBox.y > batchBtnBox.y && toggleBox.y + toggleBox.height <= versionBox.y + 1,
      `ThemeToggle (${JSON.stringify(toggleBox)}) must sit below 批量处理 (${JSON.stringify(batchBtnBox)}) and above version badge (${JSON.stringify(versionBox)})`
    );

    // 3. Import sample_1080p.mp4 + bgm.mp3 in Light Mode & verify 0.5s timeline ruler ticks
    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, FIXTURES);
    await page.getByRole('button', { name: /导入素材/ }).click();

    const assetDrawer = page.locator('aside[aria-label="素材库"]');
    await assetDrawer.getByText('sample_1080p.mp4').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('bgm.mp3').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('sample_1080p.mp4').click();
    await page.waitForTimeout(700);
    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'light-video-edit-before-ripple');

    const expectedTicks = ['00:00:00', '00:00:50', '00:01:00', '00:01:50', '00:02:00', '00:02:50'];
    const ruler = page.locator('div[role="slider"][aria-label="时间标尺"]');
    await ruler.waitFor({ state: 'visible', timeout: 5000 });

    const tickBoxes = [];
    for (const label of expectedTicks) {
      const tickEl = ruler.getByText(label, { exact: true });
      assert.equal(await tickEl.count(), 1, `Expected exact tick "${label}" inside 时间标尺`);
      const box = await tickEl.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0, `Missing boundingBox for tick "${label}"`);
      tickBoxes.push({
        label,
        x: Number(box.x.toFixed(2)),
        width: Number(box.width.toFixed(2)),
        right: Number((box.x + box.width).toFixed(2)),
        centerX: Number((box.x + box.width / 2).toFixed(2))
      });
    }

    const tickDistances = [];
    for (let i = 1; i < tickBoxes.length; i += 1) {
      const prev = tickBoxes[i - 1];
      const next = tickBoxes[i];
      assert.ok(
        prev.x + prev.width < next.x,
        `Ruler ticks overlap: ${prev.label} right=${prev.right} >= ${next.label} x=${next.x}`
      );
      const centerDist = Number((next.centerX - prev.centerX).toFixed(2));
      assert.ok(
        centerDist >= 60 && centerDist <= 76,
        `Expected ~68px spacing (60..76px) between ${prev.label} and ${next.label}, got ${centerDist}px`
      );
      tickDistances.push({ pair: `${prev.label}->${next.label}`, centerDist, gapPx: Number((next.x - prev.right).toFixed(2)) });
    }
    console.log('[Ruler 0.5s Ticks]', JSON.stringify({ tickBoxes, tickDistances }));

    // 3b. Verify timeline trim inputs above ruler and zero overflow at 1440x900 & 1180x760
    const trimStartInput = page.getByLabel('剪切开始时间');
    const trimEndInput = page.getByLabel('剪切结束时间');
    const trimApplyBtn = page.getByRole('button', { name: '按输入时间剪切' });
    await trimStartInput.waitFor({ state: 'visible', timeout: 5000 });
    await trimEndInput.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await trimStartInput.inputValue(), '00:00:00');
    assert.ok((await trimEndInput.inputValue()).startsWith('00:04:'), 'Expected initial trim end 00:04:00');

    await trimStartInput.fill('00:00:50');
    await trimEndInput.fill('00:02:50');
    await trimApplyBtn.click();
    assert.equal(await trimStartInput.inputValue(), '00:00:50');
    assert.equal(await trimEndInput.inputValue(), '00:02:50');

    await page.setViewportSize({ width: 1180, height: 760 });
    await page.waitForTimeout(150);
    await assertNoLayoutOverflow(page, 'light-video-edit-1180x760');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(150);
    await assertNoLayoutOverflow(page, 'light-video-edit-1440x900');

    // 4. Switch to Dark Mode -> verify CanvasHub snapshot ripple start, capture theme_ripple_mid.png at ~650ms, then wait cleanup
    const clickT0 = Date.now();
    await darkRadio.click();
    await page.waitForFunction(
      () => document.querySelectorAll('canvas.theme-ripple-edge').length === 1,
      { timeout: 2000 }
    );
    const rippleMidStart = await page.evaluate(() => ({
      themeTransitioning: document.documentElement.dataset.themeTransitioning ?? null,
      themeRipple: document.documentElement.dataset.themeRipple ?? null,
      edgeCount: document.querySelectorAll('canvas.theme-ripple-edge').length,
      theme: document.documentElement.dataset.theme
    }));
    console.log('[Ripple Mid-Start]', JSON.stringify({ ...rippleMidStart, elapsedMs: Date.now() - clickT0 }));
    assert.equal(rippleMidStart.themeTransitioning, 'true');
    assert.equal(rippleMidStart.themeRipple, 'snapshot');
    assert.equal(rippleMidStart.edgeCount, 1);

    await page.waitForTimeout(650);
    const rippleMidBeforeShot = await page.evaluate(() => ({
      themeTransitioning: document.documentElement.dataset.themeTransitioning ?? null,
      themeRipple: document.documentElement.dataset.themeRipple ?? null,
      edgeCount: document.querySelectorAll('canvas.theme-ripple-edge').length
    }));
    assert.equal(
      rippleMidBeforeShot.themeTransitioning,
      'true',
      `Expected ripple still running at ~650ms, got ${JSON.stringify(rippleMidBeforeShot)}`
    );
    assert.equal(rippleMidBeforeShot.edgeCount, 1);

    const rippleMidPath = join(ARTIFACT_DIR, 'theme_ripple_mid.png');
    await page.screenshot({ path: rippleMidPath });
    const rippleMidAfter = await page.evaluate(() => ({
      themeTransitioning: document.documentElement.dataset.themeTransitioning ?? null,
      themeRipple: document.documentElement.dataset.themeRipple ?? null,
      edgeCount: document.querySelectorAll('canvas.theme-ripple-edge').length
    }));
    console.log(
      '[Screenshot Saved]',
      rippleMidPath,
      JSON.stringify({ elapsedAtEndMs: Date.now() - clickT0, ...rippleMidAfter })
    );

    await page.waitForFunction(
      () =>
        !document.documentElement.dataset.themeTransitioning &&
        !document.documentElement.dataset.themeRipple &&
        document.documentElement.dataset.theme === 'dark',
      { timeout: 5000 }
    );
    assert.equal(
      await page.locator('canvas.theme-ripple-edge').count(),
      0,
      'Expected canvas.theme-ripple-edge DOM cleanup after transition finish'
    );
    await page.waitForTimeout(200);

    assert.equal(await darkRadio.getAttribute('aria-checked'), 'true');
    assert.equal(await lightRadio.getAttribute('aria-checked'), 'false');

    const nativeSourceDark = await electronApp.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    assert.equal(nativeSourceDark, 'dark', `Expected nativeTheme.themeSource=dark, got ${nativeSourceDark}`);

    const darkComputed = await page.evaluate(() => {
      const header = document.querySelector('header');
      const navEl = document.querySelector('nav[aria-label="主功能导航"]');
      const backdrop = document.querySelector('.app-backdrop');
      const projectBtn = header?.querySelector('button[title="点击重命名项目"]');
      if (!header || !navEl || !backdrop || !projectBtn) {
        throw new Error('Missing header/nav/backdrop/projectBtn in dark mode check');
      }
      const hs = getComputedStyle(header);
      const ns = getComputedStyle(navEl);
      const ab = getComputedStyle(backdrop);
      const ps = getComputedStyle(projectBtn);
      return {
        themeDataset: document.documentElement.dataset.theme,
        stored: window.localStorage.getItem('ffpgxui.theme'),
        navBg: ns.backgroundColor,
        headerBlur: hs.backdropFilter || hs.webkitBackdropFilter || '',
        navBlur: ns.backdropFilter || ns.webkitBackdropFilter || '',
        projectColor: ps.color,
        backdropBg: ab.backgroundColor
      };
    });

    console.log('[Dark Mode Computed]', JSON.stringify(darkComputed));
    assert.equal(darkComputed.themeDataset, 'dark');
    assert.equal(darkComputed.stored, 'dark');
    const navChannels = parseRgbChannels(darkComputed.navBg);
    assert.ok(
      navChannels.every((c) => c < 80),
      `Expected dark nav RGB channels < 80, got ${darkComputed.navBg}`
    );
    assert.equal(darkComputed.projectColor, 'rgb(243, 244, 246)');
    assert.equal(darkComputed.backdropBg, 'rgb(21, 23, 28)');
    assert.ok(darkComputed.headerBlur.includes('blur('), `Missing header blur: ${darkComputed.headerBlur}`);
    assert.ok(darkComputed.navBlur.includes('blur('), `Missing nav blur: ${darkComputed.navBlur}`);
    const winBgDark = await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.getBackgroundColor()?.toLowerCase()
    );
    assert.equal(winBgDark, '#15171c', `Expected dark window background #15171c, got ${winBgDark}`);

    // Capture 5 dark mode screenshots across modules
    await assertNoLayoutOverflow(page, 'dark-video-edit');
    await page.screenshot({ path: join(ARTIFACT_DIR, 'dark_video_edit.png') });
    console.log('[Screenshot Saved]', join(ARTIFACT_DIR, 'dark_video_edit.png'));

    await nav.getByRole('button', { name: '格式转换' }).click();
    await page.locator('aside[aria-label="格式转换面板"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    await assertNoLayoutOverflow(page, 'dark-format-convert');
    await page.screenshot({ path: join(ARTIFACT_DIR, 'dark_format_convert.png') });
    console.log('[Screenshot Saved]', join(ARTIFACT_DIR, 'dark_format_convert.png'));

    await nav.getByRole('button', { name: '高级功能' }).click();
    await page.locator('aside[aria-label="高级功能面板"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    await assertNoLayoutOverflow(page, 'dark-advanced');
    await page.screenshot({ path: join(ARTIFACT_DIR, 'dark_advanced.png') });
    console.log('[Screenshot Saved]', join(ARTIFACT_DIR, 'dark_advanced.png'));

    await nav.getByRole('button', { name: '批量处理' }).click();
    await page.locator('section[aria-label="批量处理工作区"]').waitFor({ state: 'visible' });
    await nav.getByRole('button', { name: '批量转换' }).waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    // Verify LeftIconRail does not overflow internally when batch sub-items expand above ThemeToggle
    const railOverflow = await nav.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight
    }));
    assert.ok(
      railOverflow.scrollHeight <= railOverflow.clientHeight + 1,
      `LeftIconRail overflowed when batch expanded: ${JSON.stringify(railOverflow)}`
    );
    await assertNoLayoutOverflow(page, 'dark-batch');
    await page.screenshot({ path: join(ARTIFACT_DIR, 'dark_batch.png') });
    console.log('[Screenshot Saved]', join(ARTIFACT_DIR, 'dark_batch.png'));

    await page.getByRole('button', { name: '打开设置' }).click();
    const settingsDialog = page.getByRole('dialog', { name: '引擎与偏好设置' });
    await settingsDialog.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(200);
    await assertNoLayoutOverflow(page, 'dark-settings');
    await page.screenshot({ path: join(ARTIFACT_DIR, 'dark_settings.png') });
    console.log('[Screenshot Saved]', join(ARTIFACT_DIR, 'dark_settings.png'));

    await settingsDialog.getByRole('button', { name: '关闭设置' }).click();
    await settingsDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // 5. Reload persistence check: must remain 'dark' after page.reload()
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('header');
    await page.waitForFunction(() => document.documentElement.dataset.platform === 'darwin', {
      timeout: 10000
    });
    await page.waitForTimeout(250);

    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.evaluate(() => window.localStorage.getItem('ffpgxui.theme')), 'dark');
    const nativeSourceAfterReload = await electronApp.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    assert.equal(nativeSourceAfterReload, 'dark');
    console.log('[Reload Persistence Verified] theme=dark, nativeTheme.themeSource=dark');

    // 6. Toggle back to Light Mode -> verify ripple start & cleanup -> capture light_after_toggle.png & ensure clean light persistence
    await page.locator('nav[aria-label="主功能导航"]').getByRole('radio', { name: '日间模式' }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('canvas.theme-ripple-edge').length === 1,
      { timeout: 2000 }
    );
    const lightStart = await page.evaluate(() => ({
      themeTransitioning: document.documentElement.dataset.themeTransitioning ?? null,
      themeRipple: document.documentElement.dataset.themeRipple ?? null,
      edgeCount: document.querySelectorAll('canvas.theme-ripple-edge').length
    }));
    assert.equal(lightStart.themeTransitioning, 'true');
    assert.equal(lightStart.themeRipple, 'snapshot');
    assert.equal(lightStart.edgeCount, 1);

    await page.waitForFunction(
      () =>
        !document.documentElement.dataset.themeTransitioning &&
        !document.documentElement.dataset.themeRipple &&
        document.documentElement.dataset.theme === 'light',
      { timeout: 5000 }
    );
    assert.equal(
      await page.locator('canvas.theme-ripple-edge').count(),
      0,
      'Expected canvas.theme-ripple-edge cleanup after light toggle'
    );
    await page.waitForTimeout(200);

    const nativeSourceLight = await electronApp.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    assert.equal(nativeSourceLight, 'light');
    const winBgLight = await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.getBackgroundColor()?.toLowerCase()
    );
    assert.equal(winBgLight, '#eef0f3', `Expected light window background #eef0f3, got ${winBgLight}`);
    assert.equal(await page.evaluate(() => window.localStorage.getItem('ffpgxui.theme')), 'light');
    await assertNoLayoutOverflow(page, 'light-after-toggle');
    await page.screenshot({ path: join(ARTIFACT_DIR, 'light_after_toggle.png') });
    console.log('[Screenshot Saved]', join(ARTIFACT_DIR, 'light_after_toggle.png'));

    // Final cleanliness
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    const { stdout: psOut } = await execFileAsync('ps', ['-ax', '-o', 'comm=']);
    const strayFfmpeg = psOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s === 'ffmpeg' || s.endsWith('/ffmpeg'));
    assert.equal(strayFfmpeg.length, 0, `Stray ffmpeg processes: ${strayFfmpeg.join(', ')}`);

    console.log('ALL M4 THEME TOGGLE & DARK GLASS ACCEPTANCE CHECKS PASSED!');
  } finally {
    await electronApp.close().catch(() => undefined);
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error('M4 THEME TOGGLE ACCEPTANCE FAILED:', err);
  process.exit(1);
});
