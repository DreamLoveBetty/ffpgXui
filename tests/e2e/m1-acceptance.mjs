import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const PROJECT_ROOT = '/Users/huangjiahui/Projects/ffpgXui';
const ARTIFACT_DIR =
  '/Users/huangjiahui/.gemini/antigravity/brain/12043b04-733d-425c-a574-6f77b92f5f80';
const FIXTURES = [
  '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
  '/tmp/ffpgxui-fixtures/sample_4k.mp4',
  '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
  '/tmp/ffpgxui-fixtures/bgm.mp3'
];

const USER_DATA_DIR = `/tmp/ffpgxui-e2e-userdata-${Date.now()}`;
const EXPORT_DIR = `/tmp/ffpgxui-e2e-export-${Date.now()}`;

async function measureVideoLoadAndSeek(page, label) {
  const ready = await page.evaluate(async () => {
    const video = document.querySelector('video');
    if (!video) throw new Error('No <video> element found');
    const t0 = performance.now();
    if (video.readyState < 2) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Video load timeout')), 8000);
        const onReady = () => {
          clearTimeout(timer);
          cleanup();
          resolve();
        };
        const onErr = () => {
          clearTimeout(timer);
          cleanup();
          reject(new Error(`Video error code=${video.error?.code ?? 'unknown'}`));
        };
        const cleanup = () => {
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('canplay', onReady);
          video.removeEventListener('error', onErr);
        };
        video.addEventListener('loadeddata', onReady);
        video.addEventListener('canplay', onReady);
        video.addEventListener('error', onErr);
      });
    }
    const loadMs = performance.now() - t0;

    // Seek to 50% and measure seeked latency
    const target = Math.max(0.4, Math.min((video.duration || 2) * 0.5, (video.duration || 2) - 0.2));
    const tSeek = performance.now();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Video seek timeout')), 5000);
      const onSeeked = () => {
        clearTimeout(timer);
        video.removeEventListener('seeked', onSeeked);
        resolve();
      };
      video.addEventListener('seeked', onSeeked);
      video.currentTime = target;
    });
    const seekMs = performance.now() - tSeek;

    // Briefly play and pause
    await video.play();
    const pausedAfterPlay = video.paused;
    video.pause();

    return {
      src: video.currentSrc,
      readyState: video.readyState,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
      duration: video.duration,
      loadMs: Number(loadMs.toFixed(2)),
      seekMs: Number(seekMs.toFixed(2)),
      pausedAfterPlay
    };
  });

  console.log(`[E2E Video: ${label}]`, JSON.stringify(ready));
  assert.ok(ready.readyState >= 2, `${label} readyState should be >= 2`);
  assert.ok(ready.videoWidth > 0 && ready.videoHeight > 0, `${label} dimensions should be > 0`);
  assert.equal(ready.pausedAfterPlay, false, `${label} should play when video.play() is called`);
  assert.ok(ready.seekMs < 300, `${label} seek latency ${ready.seekMs}ms must be < 300ms`);
  return ready;
}

async function assertNoLayoutOverflow(page, contextLabel) {
  const layout = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight
  }));
  assert.ok(
    layout.scrollWidth <= layout.innerWidth,
    `${contextLabel}: horizontal overflow (${layout.scrollWidth} > ${layout.innerWidth})`
  );
  assert.ok(
    layout.scrollHeight <= layout.innerHeight,
    `${contextLabel}: vertical overflow (${layout.scrollHeight} > ${layout.innerHeight})`
  );
}

function rectsOverlap(a, b) {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
}

async function run() {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await mkdir(USER_DATA_DIR, { recursive: true });
  await mkdir(EXPORT_DIR, { recursive: true });

  const consoleErrors = [];
  const pageErrors = [];

  const electronApp = await electron.launch({
    args: [join(PROJECT_ROOT, 'out/main/index.js'), `--user-data-dir=${USER_DATA_DIR}`],
    cwd: PROJECT_ROOT,
    env: { ...process.env }
  });

  try {
    const window = await electronApp.firstWindow();
    await window.setViewportSize({ width: 1440, height: 900 });

    window.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    window.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await window.waitForLoadState('domcontentloaded');
    await window.waitForSelector('header');
    await window.waitForTimeout(1200);

    // 1. Security & Version verification
    const mainSecurity = await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const prefs = win.webContents.getLastWebPreferences();
      return {
        bounds: win.getBounds(),
        backgroundColor: win.getBackgroundColor(),
        title: win.getTitle(),
        contextIsolation: prefs.contextIsolation,
        nodeIntegration: prefs.nodeIntegration,
        sandbox: prefs.sandbox,
        webSecurity: prefs.webSecurity
      };
    });
    console.log('[Security & Window]', JSON.stringify(mainSecurity));
    assert.equal(mainSecurity.contextIsolation, true, 'contextIsolation must be true');
    assert.equal(mainSecurity.nodeIntegration, false, 'nodeIntegration must be false');
    assert.equal(mainSecurity.sandbox, true, 'sandbox must be true');
    assert.equal(mainSecurity.webSecurity, true, 'webSecurity must be true');

    const rendererGlobals = await window.evaluate(async () => ({
      hasRequire: typeof window.require !== 'undefined',
      hasProcess: typeof window.process !== 'undefined',
      hasBuffer: typeof window.Buffer !== 'undefined',
      hasFfpgx: typeof window.ffpgx === 'object' && window.ffpgx !== null,
      hasGetPathForFile: typeof window.ffpgx?.app?.getPathForFile === 'function',
      appVersion: await window.ffpgx.app.getVersion()
    }));
    console.log('[Renderer Globals]', JSON.stringify(rendererGlobals));
    assert.equal(rendererGlobals.hasRequire, false);
    assert.equal(rendererGlobals.hasProcess, false);
    assert.equal(rendererGlobals.hasBuffer, false);
    assert.equal(rendererGlobals.hasFfpgx, true);
    assert.equal(rendererGlobals.hasGetPathForFile, true);
    assert.equal(rendererGlobals.appVersion, '0.1.0', 'APP_GET_VERSION must return 0.1.0');

    await assertNoLayoutOverflow(window, 'initial-empty-state');

    // 2. Check HW accel badge and TopBar
    const headerText = await window.locator('header').innerText();
    console.log('[TopBar Text]', JSON.stringify(headerText));
    assert.ok(headerText.includes('ffpgXui'));
    assert.ok(headerText.includes('导出'));
    assert.ok(headerText.includes('VideoToolbox'), 'TopBar should show VideoToolbox ready badge');

    // 3. Verify 6 modules in LeftIconRail (Figure 2 coverage)
    const navText = await window.locator('nav[aria-label="主功能导航"]').innerText();
    console.log('[LeftIconRail Text]', JSON.stringify(navText));
    for (const label of ['视频编辑', '格式转换', '音频处理', '高级功能', '视频信息', '批量处理']) {
      assert.ok(navText.includes(label), `LeftIconRail missing module: ${label}`);
    }

    // 4. Verify R-006 V2 non-goals are NOT present
    const bodyTextInitial = await window.locator('body').innerText();
    assert.ok(!bodyTextInitial.includes('Blend mode'), 'Must not contain Blend mode');
    assert.ok(!bodyTextInitial.includes('混合模式'), 'Must not contain 混合模式');

    // 5. Import all 4 fixtures via mocked dialog.showOpenDialog + clicking "+ 导入素材"
    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: files
      });
    }, FIXTURES);

    await window.getByRole('button', { name: /导入素材/ }).click();

    const assetDrawer = window.locator('aside[aria-label="素材库"]');
    await assetDrawer.getByText('sample_1080p.mp4').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('sample_4k.mp4').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('sample_hevc.mkv').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('bgm.mp3').waitFor({ timeout: 10000 });

    await window.waitForFunction(
      () => {
        const text = document.body.innerText;
        return text.includes('流畅预览') && !text.includes('代理生成');
      },
      null,
      { timeout: 15000 }
    );
    console.log('[Proxy] sample_hevc.mkv proxy reached ready state during multi-file import!');

    await window.waitForTimeout(800);

    // Check AssetDrawer thumbnails & Timeline visuals
    const mediaVisualCheck = await window.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      const loadedImgs = imgs.filter((img) => img.complete && img.naturalWidth > 0);
      const svgs = Array.from(document.querySelectorAll('section[aria-label="多轨时间轴"] svg'));
      const rects = Array.from(document.querySelectorAll('section[aria-label="多轨时间轴"] svg rect'));
      return {
        imgCount: imgs.length,
        loadedImgCount: loadedImgs.length,
        svgCount: svgs.length,
        waveformRectCount: rects.length
      };
    });
    console.log('[Media Visuals]', JSON.stringify(mediaVisualCheck));
    assert.ok(mediaVisualCheck.loadedImgCount >= 2, 'Asset/Timeline thumbnails must load cleanly');
    assert.ok(mediaVisualCheck.waveformRectCount >= 56, 'A1/A2 SVG waveform bars must render');

    // 6. Test video playback & Range seek < 300ms for 1080p, 4K, and HEVC MKV proxy
    await assetDrawer.getByText('sample_1080p.mp4').click();
    await window.waitForTimeout(400);
    const v1080 = await measureVideoLoadAndSeek(window, 'sample_1080p.mp4');

    // Verify RangeMediaServer auth & 206 latency directly
    const parsedStreamUrl = new URL(v1080.src);
    const unauthRes = await fetch(`${parsedStreamUrl.origin}${parsedStreamUrl.pathname}`);
    assert.equal(unauthRes.status, 401, 'RangeServer must reject requests without token (401)');
    const badTokenRes = await fetch(`${parsedStreamUrl.origin}${parsedStreamUrl.pathname}?token=bad`);
    assert.equal(badTokenRes.status, 401, 'RangeServer must reject wrong token (401)');
    const unregRes = await fetch(
      `${parsedStreamUrl.origin}/stream/000000000000000000000000${parsedStreamUrl.search}`
    );
    assert.equal(unregRes.status, 403, 'RangeServer must reject unregistered fileId (403)');

    const tRange = performance.now();
    const range206Res = await fetch(v1080.src, { headers: { Range: 'bytes=0-131071' } });
    await range206Res.arrayBuffer();
    const rangeMs = Number((performance.now() - tRange).toFixed(2));
    console.log(`[Live RangeServer 206] status=${range206Res.status} latency=${rangeMs}ms`);
    assert.equal(range206Res.status, 206);
    assert.ok(rangeMs < 300);

    // Switch to 4K MP4
    await assetDrawer.getByText('sample_4k.mp4').click();
    await window.waitForTimeout(400);
    await measureVideoLoadAndSeek(window, 'sample_4k.mp4');

    // Switch to HEVC MKV proxy
    await assetDrawer.getByText('sample_hevc.mkv').click();
    await window.waitForTimeout(400);
    const playerHeaderText = await window.locator('section[aria-label="播放器"]').innerText();
    assert.ok(
      playerHeaderText.includes('流畅预览模式'),
      'Player must display 流畅预览模式 badge for MKV/HEVC proxy'
    );
    const vHevc = await measureVideoLoadAndSeek(window, 'sample_hevc.mkv (proxy)');
    assert.ok(vHevc.videoHeight <= 720, 'Proxy stream height should be <= 720p');

    // Select sample_1080p.mp4 again, dismiss any toast for clean Figure 1 workbench screenshot
    await assetDrawer.getByText('sample_1080p.mp4').click();
    await window.waitForTimeout(400);
    const closeToast1 = window.getByRole('button', { name: '关闭提示' });
    if (await closeToast1.count()) await closeToast1.click();
    await assertNoLayoutOverflow(window, 'video-edit-workbench');

    const workbenchShotPath = join(ARTIFACT_DIR, 'm1_workbench_1440x900.png');
    await window.screenshot({ path: workbenchShotPath });
    console.log('[Screenshot Saved]', workbenchShotPath);

    // Interactive inspector & timeline smoke
    await window.getByRole('slider', { name: '缩放', exact: true }).fill('125');
    await window.waitForTimeout(120);
    const videoStyle = await window.locator('video').getAttribute('style');
    assert.ok(videoStyle?.includes('scale(1.25, 1.25)'), 'Inspector scale must preview live on <video>');
    await window.getByRole('button', { name: '重置' }).click();

    const ruler = window.locator('div[role="slider"][aria-label="时间标尺"]');
    const rulerBox = await ruler.boundingBox();
    assert.ok(rulerBox);
    await window.mouse.click(rulerBox.x + 120, rulerBox.y + rulerBox.height / 2);
    await window.waitForTimeout(120);
    const clipsBefore = await window.locator('section[aria-label="多轨时间轴"] [role="button"]').count();
    await window.getByRole('button', { name: '在播放头位置分割片段' }).click();
    await window.waitForTimeout(120);
    const clipsAfterSplit = await window.locator('section[aria-label="多轨时间轴"] [role="button"]').count();
    assert.equal(clipsAfterSplit, clipsBefore + 1, 'Split should create one additional clip');

    // 7. Test "视频信息" module + tree + JSON export + Toast non-overlap
    await window.locator('nav[aria-label="主功能导航"]').getByRole('button', { name: '视频信息' }).click();
    await window.waitForTimeout(300);
    await assertNoLayoutOverflow(window, 'video-info');

    const infoView = window.locator('section[aria-label="视频信息"]');
    const infoText = await infoView.innerText();
    for (const cardLabel of ['容器封装', '视频编码', '画面分辨率', '视频帧率', '音频编码', '总码率', '媒体时长', '文件体积']) {
      assert.ok(infoText.includes(cardLabel), `VideoInfo missing summary card: ${cardLabel}`);
    }
    assert.ok(infoText.includes('完整 ffprobe 流与元数据树形视图'), 'VideoInfo missing ffprobe tree');

    await infoView.getByLabel('筛选元数据字段').fill('h264');
    await window.waitForTimeout(150);
    assert.ok((await infoView.innerText()).includes('h264'), 'Tree search filter should retain matching codec');
    await infoView.getByLabel('筛选元数据字段').fill('');
    await window.waitForTimeout(150);

    const videoInfoShotPath = join(ARTIFACT_DIR, 'm1_video_info_1440x900.png');
    await window.screenshot({ path: videoInfoShotPath });
    console.log('[Screenshot Saved]', videoInfoShotPath);

    // Real JSON export
    const exportedJsonPath = join(EXPORT_DIR, 'sample_1080p_info.json');
    await electronApp.evaluate(({ dialog }, targetPath) => {
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: targetPath
      });
    }, exportedJsonPath);

    await infoView.getByRole('button', { name: '导出 JSON' }).click();
    await window.waitForTimeout(500);
    const jsonStat = await stat(exportedJsonPath);
    assert.ok(jsonStat.size > 500, 'Exported JSON file should be non-empty');
    const parsedJson = JSON.parse(await readFile(exportedJsonPath, 'utf8'));
    assert.equal(parsedJson.fileName, 'sample_1080p.mp4');
    assert.ok(parsedJson.summary && parsedJson.format && Array.isArray(parsedJson.streams) && parsedJson.rawFfprobe);
    console.log(`[JSON Export Verified] ${exportedJsonPath} (${jsonStat.size} bytes, ${parsedJson.streams.length} streams)`);

    // 8. Check Format Convert, Audio Process, Advanced, Batch modules & verify Toast does not overlap bottom-right CTA
    await window.locator('nav[aria-label="主功能导航"]').getByRole('button', { name: '格式转换' }).click();
    await window.waitForTimeout(200);
    await assertNoLayoutOverflow(window, 'format-convert');
    assert.equal(await window.locator('code').count(), 0, 'FormatConvert FFmpeg command should be collapsed by default');

    await window.locator('nav[aria-label="主功能导航"]').getByRole('button', { name: '音频处理' }).click();
    await window.waitForTimeout(200);
    await assertNoLayoutOverflow(window, 'audio-process');
    assert.equal(await window.locator('code').count(), 0, 'AudioProcess FFmpeg command should be collapsed by default');

    await window.locator('nav[aria-label="主功能导航"]').getByRole('button', { name: '高级功能' }).click();
    await window.waitForTimeout(200);
    await assertNoLayoutOverflow(window, 'advanced');
    assert.equal(await window.locator('input[aria-label="自定义 FFmpeg 附加参数"]').count(), 0, 'Advanced pro mode should be collapsed by default');

    await window.locator('nav[aria-label="主功能导航"]').getByRole('button', { name: '批量处理' }).click();
    await window.waitForTimeout(250);
    await assertNoLayoutOverflow(window, 'batch-convert');
    assert.ok((await window.locator('section[aria-label="批量处理工作区"]').innerText()).includes('批量格式转换队列'));

    await window.getByRole('tab', { name: '批量视频编辑' }).click();
    await window.waitForTimeout(200);
    await assertNoLayoutOverflow(window, 'batch-edit');
    assert.ok((await window.locator('section[aria-label="批量处理工作区"]').innerText()).includes('批量视频编辑队列'));

    // Verify active Toast (if visible) does NOT overlap bottom-right batch button
    const toastBox = await window.locator('[role="status"]').boundingBox().catch(() => null);
    const batchCtaBox = await window.getByRole('button', { name: /启动批量队列/ }).boundingBox();
    assert.ok(batchCtaBox, 'Batch CTA button should have bounding box');
    if (toastBox) {
      assert.equal(rectsOverlap(toastBox, batchCtaBox), false, 'Toast must NOT overlap bottom-right CTA button');
    }

    const batchShotPath = join(ARTIFACT_DIR, 'm1_batch_1440x900.png');
    await window.screenshot({ path: batchShotPath });
    console.log('[Screenshot Saved]', batchShotPath);

    // 9. Open Settings Modal, verify v0.1.0 & invalid custom path error + recovery
    await window.getByRole('button', { name: '打开设置' }).click();
    await window.waitForTimeout(250);
    await assertNoLayoutOverflow(window, 'settings-modal');
    const settingsDialog = window.getByRole('dialog', { name: '引擎与偏好设置' });
    const settingsText = await settingsDialog.innerText();
    assert.ok(settingsText.includes('ffpgXui v0.1.0'), `SettingsModal must show v0.1.0, got: ${settingsText.slice(0, 120)}`);
    assert.ok(settingsText.includes('FFmpeg / ffprobe 内核状态'));
    assert.ok(settingsText.includes('VideoToolbox'));
    assert.ok(settingsText.includes('GPLv3'));

    const settingsShotPath = join(ARTIFACT_DIR, 'm1_settings_1440x900.png');
    await window.screenshot({ path: settingsShotPath });
    console.log('[Screenshot Saved]', settingsShotPath);

    await window.getByLabel('自定义 ffmpeg 路径').fill('/tmp/does-not-exist-ffmpeg');
    await window.getByRole('button', { name: '校验并保存路径' }).click();
    await window.waitForTimeout(300);
    const errToastText = await window.locator('[role="status"]').innerText();
    assert.ok(errToastText.includes('找不到') || errToastText.includes('未找到'), 'Should report Chinese error on invalid ffmpeg path');
    await window.getByRole('button', { name: '恢复默认解析' }).click();
    await window.waitForTimeout(400);

    console.log('[Console Errors]', consoleErrors);
    console.log('[Page Errors]', pageErrors);
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log('ALL E2E CHECKS PASSED!');
  } finally {
    await electronApp.close().catch(() => undefined);
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => undefined);
    await rm(EXPORT_DIR, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error('E2E ACCEPTANCE FAILED:', err);
  process.exit(1);
});
