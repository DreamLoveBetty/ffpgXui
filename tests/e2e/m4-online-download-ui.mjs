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
const USER_DATA_DIR = `/tmp/ffpgxui-m4-online-dl-${Date.now()}`;

const MOCK_TASKS = [
  {
    id: 'dl-e2e-probing',
    platform: 'bilibili',
    sourceUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
    normalizedUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
    title: '4K HDR 调色工作流实录：实时解析视频流信息',
    author: '影视技术研究所',
    durationSec: 418,
    resolution: '1080p',
    qualityPreset: '1080p',
    audioOnly: false,
    downloadSubtitles: false,
    outputDir: '/tmp/Downloads/ffpgXui/Bilibili',
    status: 'probing',
    progress: 0,
    notice: '正在解析多轨视频流...',
    usedAuth: false,
    createdAt: '2026-12-10T12:00:00.000Z',
    updatedAt: '2026-12-10T12:00:02.000Z'
  },
  {
    id: 'dl-e2e-downloading-12',
    platform: 'x',
    sourceUrl: 'https://x.com/example/status/1900000000000000000',
    normalizedUrl: 'https://x.com/example/status/1900000000000000000',
    title: 'Spatial UI Interaction Clip · Low Progress 12% Check',
    author: '@creative_dev',
    durationSec: 184,
    resolution: '1080p',
    qualityPreset: '1080p',
    audioOnly: false,
    downloadSubtitles: false,
    outputDir: '/tmp/Downloads/ffpgXui/X',
    status: 'downloading',
    progress: 12,
    speedText: '3.4 MB/s',
    etaText: '01:18',
    downloadedBytes: 18000000,
    totalBytes: 150000000,
    usedAuth: false,
    createdAt: '2026-12-10T12:00:10.000Z',
    updatedAt: '2026-12-10T12:00:25.000Z'
  },
  {
    id: 'dl-e2e-downloading-64',
    platform: 'youtube',
    sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    normalizedUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Liquid Glass & Spatial Motion Engineering Deep Dive',
    author: 'Design Lab',
    durationSec: 642,
    resolution: '2160p',
    qualityPreset: '2160p',
    audioOnly: false,
    downloadSubtitles: true,
    outputDir: '/tmp/Downloads/ffpgXui/YouTube',
    status: 'downloading',
    progress: 64,
    speedText: '14.2 MB/s',
    etaText: '00:24',
    downloadedBytes: 185000000,
    totalBytes: 289000000,
    usedAuth: false,
    createdAt: '2026-12-10T12:00:20.000Z',
    updatedAt: '2026-12-10T12:02:00.000Z'
  },
  {
    id: 'dl-e2e-completed',
    platform: 'xiaohongshu',
    sourceUrl: 'https://www.xiaohongshu.com/explore/66000000000000001',
    normalizedUrl: 'https://www.xiaohongshu.com/explore/66000000000000001',
    title: '极简桌面工作室光影改造：玻璃质感与色温平衡',
    author: 'Studio M',
    durationSec: 95,
    resolution: '1080p',
    qualityPreset: '1080p',
    audioOnly: false,
    downloadSubtitles: false,
    outputDir: '/tmp/Downloads/ffpgXui/Xiaohongshu',
    outputPath: '/tmp/Downloads/ffpgXui/Xiaohongshu/demo.mp4',
    fileSizeBytes: 24600000,
    status: 'completed',
    progress: 100,
    usedAuth: false,
    createdAt: '2026-12-10T11:58:00.000Z',
    updatedAt: '2026-12-10T12:01:00.000Z',
    completedAt: '2026-12-10T12:01:00.000Z'
  }
];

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
  return layout;
}

async function assertVisibleSelectsStyled(page, label, expectedStrokeFragment) {
  const selects = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('select'))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
      })
      .map((el) => {
        const cs = getComputedStyle(el);
        return {
          ariaLabel: el.getAttribute('aria-label') || el.name || '(unlabeled)',
          appearance: cs.appearance,
          webkitAppearance: cs.webkitAppearance,
          paddingRight: cs.paddingRight,
          paddingRightPx: Number.parseFloat(cs.paddingRight),
          backgroundImage: cs.backgroundImage
        };
      });
  });

  assert.ok(selects.length > 0, `${label}: expected at least 1 visible <select>`);
  for (const s of selects) {
    assert.equal(s.appearance, 'none', `${label} [${s.ariaLabel}]: appearance=${s.appearance}`);
    assert.ok(
      s.paddingRightPx >= 28,
      `${label} [${s.ariaLabel}]: expected paddingRight >= 28, got ${s.paddingRight}`
    );
    assert.ok(
      s.backgroundImage.includes('data:image/svg+xml'),
      `${label} [${s.ariaLabel}]: missing SVG chevron backgroundImage: ${s.backgroundImage}`
    );
    if (expectedStrokeFragment) {
      assert.ok(
        s.backgroundImage.toLowerCase().includes(expectedStrokeFragment.toLowerCase()),
        `${label} [${s.ariaLabel}]: expected stroke ${expectedStrokeFragment} in ${s.backgroundImage}`
      );
    }
  }
  return selects;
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
    await page.waitForFunction(() => document.documentElement.dataset.platform === 'darwin', {
      timeout: 10000
    });

    // Ensure clean Light default
    await page.evaluate(() => window.localStorage.setItem('ffpgxui.theme', 'light'));
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForSelector('header');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', {
      timeout: 10000
    });
    await page.waitForTimeout(350);

    const nav = page.locator('nav[aria-label="主功能导航"]');

    // Check global <select> fix in Format Convert view too
    await nav.getByRole('button', { name: '格式转换' }).click();
    await page.locator('aside[aria-label="格式转换面板"]').waitFor({ state: 'visible' });
    const fcSelects = await assertVisibleSelectsStyled(page, 'format-convert-light', '%234B5563');
    console.log('[Select Styles FormatConvert Light]', JSON.stringify(fcSelects));

    // 1. Switch to 在线下载 & assert AssetDrawer is hidden, then back to 视频编辑 & restore
    await nav.getByRole('button', { name: '在线下载' }).click();
    await page.locator('section[aria-label="在线视频下载工作区"]').waitFor({ state: 'visible' });
    assert.equal(
      await page.locator('aside[aria-label="素材库"]').count(),
      0,
      'AssetDrawer must be hidden in online-download mode'
    );

    await nav.getByRole('button', { name: '视频编辑' }).click();
    await page.locator('aside[aria-label="素材库"]').waitFor({ state: 'visible' });
    assert.equal(
      await page.locator('aside[aria-label="素材库"]').count(),
      1,
      'AssetDrawer must reappear in video-edit mode'
    );

    await nav.getByRole('button', { name: '在线下载' }).click();
    await page.locator('section[aria-label="在线视频下载工作区"]').waitFor({ state: 'visible' });
    assert.equal(
      await page.locator('aside[aria-label="素材库"]').count(),
      0,
      'AssetDrawer must be hidden again after switching back to online-download'
    );
    await page.waitForTimeout(350);

    // 2. Assert visible <select> custom chevron styles on Online Download (light)
    const dlSelectsLight = await assertVisibleSelectsStyled(page, 'online-download-light', '%234B5563');
    const dlSelectLabels = dlSelectsLight.map((s) => s.ariaLabel);
    assert.ok(dlSelectLabels.includes('选择下载画质'), 'Missing 选择下载画质 select');
    assert.ok(dlSelectLabels.includes('按下载状态筛选'), 'Missing 按下载状态筛选 select');
    console.log('[Select Styles OnlineDownload Light]', JSON.stringify(dlSelectsLight));

    // 3. Integrated URL composer geometry check
    const composer = page.locator('.glass-composer');
    const textarea = composer.locator('textarea[aria-label="视频链接输入框"]');
    const pasteBtn = composer.getByRole('button', { name: '粘贴' });
    await composer.waitFor({ state: 'visible' });
    await textarea.waitFor({ state: 'visible' });
    await pasteBtn.waitFor({ state: 'visible' });

    const composerBox = await composer.boundingBox();
    const textareaBox = await textarea.boundingBox();
    const pasteBox = await pasteBtn.boundingBox();
    assert.ok(composerBox && textareaBox && pasteBox, 'Missing boundingBox for composer elements');

    assert.ok(
      textareaBox.x >= composerBox.x - 1 &&
        textareaBox.y >= composerBox.y - 1 &&
        textareaBox.x + textareaBox.width <= composerBox.x + composerBox.width + 1 &&
        textareaBox.y + textareaBox.height <= composerBox.y + composerBox.height + 1,
      `textareaBox ${JSON.stringify(textareaBox)} outside composerBox ${JSON.stringify(composerBox)}`
    );
    assert.ok(
      pasteBox.x >= composerBox.x - 1 &&
        pasteBox.y >= composerBox.y - 1 &&
        pasteBox.x + pasteBox.width <= composerBox.x + composerBox.width + 1 &&
        pasteBox.y + pasteBox.height <= composerBox.y + composerBox.height + 1,
      `pasteBox ${JSON.stringify(pasteBox)} outside composerBox ${JSON.stringify(composerBox)}`
    );
    assert.ok(
      pasteBox.x >= textareaBox.x + textareaBox.width - 1,
      `Paste button overlaps textarea horizontally: paste.x=${pasteBox.x}, textareaRight=${textareaBox.x + textareaBox.width}`
    );
    const textareaCenterY = textareaBox.y + textareaBox.height / 2;
    const pasteCenterY = pasteBox.y + pasteBox.height / 2;
    const centerDeltaY = Math.abs(textareaCenterY - pasteCenterY);
    assert.ok(
      centerDeltaY <= 4,
      `Vertical center deviation ${centerDeltaY}px exceeds 4px (textarea=${textareaCenterY}, paste=${pasteCenterY})`
    );
    console.log(
      '[Composer Geometry]',
      JSON.stringify({ composerBox, textareaBox, pasteBox, centerDeltaY })
    );

    const emptyLightOverflow = await assertNoLayoutOverflow(page, 'online-download-empty-light');
    console.log('[Layout Overflow Empty Light]', JSON.stringify(emptyLightOverflow));
    const emptyLightPath = join(ARTIFACT_DIR, 'online_download_empty_light.png');
    await page.screenshot({ path: emptyLightPath });
    console.log('[Screenshot Saved]', emptyLightPath);

    // 4. Inject 4 realistic multi-state tasks via main process IPC download:progress
    await electronApp.evaluate(({ BrowserWindow }, tasks) => {
      BrowserWindow.getAllWindows()[0].webContents.send('download:progress', { tasks });
    }, MOCK_TASKS);

    const cards = page.locator('[data-download-card]');
    await page.waitForFunction(() => document.querySelectorAll('[data-download-card]').length === 4, {
      timeout: 5000
    });
    await page.waitForTimeout(250);

    assert.equal(await cards.count(), 4);
    assert.equal(await page.locator('[data-download-status="probing"]').count(), 1);
    assert.equal(await page.locator('[data-download-status="downloading"]').count(), 2);
    assert.equal(await page.locator('[data-download-status="completed"]').count(), 1);

    // Verify 2-column grid layout at 1440x900
    const box0 = await cards.nth(0).boundingBox();
    const box1 = await cards.nth(1).boundingBox();
    const box2 = await cards.nth(2).boundingBox();
    const box3 = await cards.nth(3).boundingBox();
    assert.ok(box0 && box1 && box2 && box3, 'Missing boundingBoxes for 4 download cards');
    assert.ok(
      Math.abs(box1.y - box0.y) <= 0.5 && box1.x > box0.x,
      `Expected row 1 2-column layout (box1.y===box0.y && box1.x>box0.x), got box0=${JSON.stringify(box0)}, box1=${JSON.stringify(box1)}`
    );
    assert.ok(
      box2.y > box0.y && Math.abs(box3.y - box2.y) <= 0.5 && box3.x > box2.x,
      `Expected row 2 2-column layout, got box2=${JSON.stringify(box2)}, box3=${JSON.stringify(box3)}`
    );
    console.log('[2-Col Card Grid]', JSON.stringify({ box0, box1, box2, box3 }));

    // Verify no indeterminate wobble on probing, proportional fill & shimmer/glow without icon glide
    const progressMetricsLight = await page.evaluate(() => {
      const probeCard = document.querySelector('[data-download-card="dl-e2e-probing"]');
      const card12 = document.querySelector('[data-download-card="dl-e2e-downloading-12"]');
      const card64 = document.querySelector('[data-download-card="dl-e2e-downloading-64"]');
      if (!probeCard || !card12 || !card64) {
        throw new Error('Missing probing/downloading cards');
      }

      const probeIndeterminateCount = probeCard.querySelectorAll('.dl-progress-pill--indeterminate').length;
      const probeAnimations = Array.from(probeCard.querySelectorAll('*')).map(
        (el) => getComputedStyle(el).animationName
      );
      const hasIndeterminateBarAnim = probeAnimations.some((n) => n.includes('dl-indeterminate-bar'));
      const probeZeroMatch = Array.from(probeCard.querySelectorAll('span')).find(
        (s) => s.textContent?.trim() === '0%'
      );
      const probeZeroRect = probeZeroMatch?.getBoundingClientRect();

      const inspectDownloading = (card, pctLabel) => {
        const track = card.querySelector('.dl-progress-track');
        const pill = card.querySelector('.dl-progress-pill--downloading');
        if (!track || !pill) throw new Error(`Missing track/pill for ${pctLabel}`);
        const pillRect = pill.getBoundingClientRect();
        const trackRect = track.getBoundingClientRect();
        const trackStyle = getComputedStyle(track);
        const pillStyle = getComputedStyle(pill);
        const afterStyle = getComputedStyle(pill, '::after');
        const pctSpan = Array.from(card.querySelectorAll('span')).find(
          (s) => s.textContent?.trim() === pctLabel
        );
        const pctRect = pctSpan?.getBoundingClientRect();
        const hasIconGlideClass = card.querySelectorAll('.dl-icon-glide').length > 0;
        const hasIconGlideAnim = Array.from(card.querySelectorAll('*')).some((el) =>
          getComputedStyle(el).animationName.includes('dl-icon-glide')
        );
        return {
          inlineWidth: pill.style.width,
          pillWidth: Number(pillRect.width.toFixed(2)),
          trackWidth: Number(trackRect.width.toFixed(2)),
          trackInnerWidth: Number((track.clientWidth - 6).toFixed(2)),
          trackOverflow: `${trackStyle.overflowX}/${trackStyle.overflowY}`,
          pillAnimationName: pillStyle.animationName,
          afterAnimationName: afterStyle.animationName,
          pctLabelVisible: Boolean(pctRect && pctRect.width > 0 && pctRect.height > 0),
          hasIconGlideClass,
          hasIconGlideAnim
        };
      };

      return {
        globalIconGlideCount: document.querySelectorAll('.dl-icon-glide').length,
        probeIndeterminateCount,
        hasIndeterminateBarAnim,
        probeZeroVisible: Boolean(probeZeroRect && probeZeroRect.width > 0 && probeZeroRect.height > 0),
        dl12: inspectDownloading(card12, '12%'),
        dl64: inspectDownloading(card64, '64%')
      };
    });

    console.log('[Progress Metrics Light]', JSON.stringify(progressMetricsLight));

    assert.equal(progressMetricsLight.globalIconGlideCount, 0, 'dl-icon-glide must be completely removed');
    assert.equal(progressMetricsLight.probeIndeterminateCount, 0, 'probing card must not render .dl-progress-pill--indeterminate');
    assert.equal(progressMetricsLight.hasIndeterminateBarAnim, false, 'probing card must not run dl-indeterminate-bar');
    assert.equal(progressMetricsLight.probeZeroVisible, true, 'probing card must clearly display 0%');

    for (const [tag, m] of [
      ['12%', progressMetricsLight.dl12],
      ['64%', progressMetricsLight.dl64]
    ]) {
      assert.equal(m.hasIconGlideClass, false, `${tag}: unexpected .dl-icon-glide`);
      assert.equal(m.hasIconGlideAnim, false, `${tag}: unexpected dl-icon-glide animation`);
      assert.equal(m.pctLabelVisible, true, `${tag}: percentage label must be visible`);
      assert.ok(m.pillWidth > 0, `${tag}: pillWidth must be > 0`);
      assert.ok(
        m.pillWidth < m.trackInnerWidth - 10,
        `${tag}: pillWidth (${m.pillWidth}) must not equal full track width (${m.trackInnerWidth})`
      );
      assert.ok(
        m.pillAnimationName.includes('dl-glow-pulse'),
        `${tag}: expected dl-glow-pulse animation, got ${m.pillAnimationName}`
      );
      assert.ok(
        m.afterAnimationName.includes('dl-pill-shimmer'),
        `${tag}: expected dl-pill-shimmer ::after animation, got ${m.afterAnimationName}`
      );
    }

    assert.equal(progressMetricsLight.dl12.inlineWidth, '12%');
    assert.equal(progressMetricsLight.dl64.inlineWidth, '64%');
    assert.ok(
      progressMetricsLight.dl12.pillWidth < progressMetricsLight.dl64.pillWidth * 0.35,
      `Expected proportional fill: width12=${progressMetricsLight.dl12.pillWidth} < width64*0.35 (${(progressMetricsLight.dl64.pillWidth * 0.35).toFixed(2)})`
    );

    const lightOverflow = await assertNoLayoutOverflow(page, 'online-download-progress-light');
    console.log('[Layout Overflow Cards Light]', JSON.stringify(lightOverflow));
    const cardsLightPath = join(ARTIFACT_DIR, 'online_download_progress_light.png');
    await page.screenshot({ path: cardsLightPath });
    console.log('[Screenshot Saved]', cardsLightPath);

    // 5. Switch to Dark Mode via bottom-left ThemeToggle
    const darkRadio = nav.getByRole('radio', { name: '夜间模式' });
    await darkRadio.click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', {
      timeout: 5000
    });
    await page.waitForTimeout(250);

    const darkTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(darkTheme, 'dark');

    const dlSelectsDark = await assertVisibleSelectsStyled(page, 'online-download-dark', '%23AEB4BE');
    console.log('[Select Styles OnlineDownload Dark]', JSON.stringify(dlSelectsDark));

    const darkCardCheck = await page.evaluate(() => {
      const card12 = document.querySelector('[data-download-card="dl-e2e-downloading-12"]');
      const card64 = document.querySelector('[data-download-card="dl-e2e-downloading-64"]');
      const pill12 = card12?.querySelector('.dl-progress-pill--downloading');
      const pill64 = card64?.querySelector('.dl-progress-pill--downloading');
      const title64 = card64?.querySelector('h3');
      if (!card12 || !card64 || !pill12 || !pill64 || !title64) {
        throw new Error('Missing dark mode card elements');
      }
      const csCard = getComputedStyle(card64);
      const csTitle = getComputedStyle(title64);
      const csPill = getComputedStyle(pill64);
      const csAfter = getComputedStyle(pill64, '::after');
      return {
        cardBg: csCard.backgroundColor,
        titleColor: csTitle.color,
        pillWidth12: Number(pill12.getBoundingClientRect().width.toFixed(2)),
        pillWidth64: Number(pill64.getBoundingClientRect().width.toFixed(2)),
        pillAnimationName: csPill.animationName,
        afterAnimationName: csAfter.animationName,
        dotCount: card64.querySelectorAll('svg circle').length
      };
    });
    assert.ok(
      darkCardCheck.pillAnimationName.includes('dl-glow-pulse') &&
        darkCardCheck.afterAnimationName.includes('dl-pill-shimmer'),
      `Expected active pill glow/shimmer in dark mode, got ${JSON.stringify(darkCardCheck)}`
    );
    assert.ok(
      darkCardCheck.pillWidth12 < darkCardCheck.pillWidth64 * 0.35,
      `Dark mode proportional fill check failed: ${JSON.stringify(darkCardCheck)}`
    );
    assert.ok(darkCardCheck.dotCount > 20, `Expected DotMatrixText SVG circles, got ${darkCardCheck.dotCount}`);
    console.log('[Dark Mode Card Check]', JSON.stringify(darkCardCheck));

    const darkOverflow = await assertNoLayoutOverflow(page, 'online-download-progress-dark');
    console.log('[Layout Overflow Cards Dark]', JSON.stringify(darkOverflow));
    const cardsDarkPath = join(ARTIFACT_DIR, 'online_download_progress_dark.png');
    await page.screenshot({ path: cardsDarkPath });
    console.log('[Screenshot Saved]', cardsDarkPath);

    // 6. Important cleanup: restore Light Mode and verify localStorage & nativeTheme
    const lightRadio = nav.getByRole('radio', { name: '日间模式' });
    await lightRadio.click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', {
      timeout: 5000
    });
    await page.waitForTimeout(150);

    const storedAfterRestore = await page.evaluate(() => window.localStorage.getItem('ffpgxui.theme'));
    assert.equal(storedAfterRestore, 'light', `Expected stored theme light, got ${storedAfterRestore}`);
    const nativeLight = await electronApp.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    assert.equal(nativeLight, 'light', `Expected nativeTheme.themeSource=light, got ${nativeLight}`);
    console.log('[Theme Restored]', JSON.stringify({ storedAfterRestore, nativeLight }));

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    const { stdout: psOut } = await execFileAsync('ps', ['-ax', '-o', 'comm=']);
    const strayFfmpeg = psOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s === 'ffmpeg' || s.endsWith('/ffmpeg'));
    assert.equal(strayFfmpeg.length, 0, `Stray ffmpeg processes: ${strayFfmpeg.join(', ')}`);

    console.log('ALL M4 ONLINE DOWNLOAD UI ACCEPTANCE CHECKS PASSED!');
  } finally {
    await electronApp.close().catch(() => undefined);
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error('M4 ONLINE DOWNLOAD UI ACCEPTANCE FAILED:', err);
  process.exit(1);
});
