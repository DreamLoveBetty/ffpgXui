import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = '/Users/huangjiahui/Projects/ffpgXui';
const ARTIFACT_DIR =
  '/Users/huangjiahui/.gemini/antigravity/brain/12043b04-733d-425c-a574-6f77b92f5f80';
const FFPROBE_BIN = '/opt/homebrew/bin/ffprobe';
const FIXTURES = [
  '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
  '/tmp/ffpgxui-fixtures/sample_4k.mp4',
  '/tmp/ffpgxui-fixtures/bgm.mp3'
];

const USER_DATA_DIR = `/tmp/ffpgxui-m2-e2e-userdata-${Date.now()}`;
const OUTPUT_DIR = `/tmp/ffpgxui-m2-e2e-out-${Date.now()}`;

async function ffprobeFile(filePath) {
  const { stdout } = await execFileAsync(FFPROBE_BIN, [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath
  ]);
  const parsed = JSON.parse(stdout);
  const video = parsed.streams?.find((s) => s.codec_type === 'video');
  const audio = parsed.streams?.find((s) => s.codec_type === 'audio');
  const parseFps = (rate) => {
    if (!rate || !rate.includes('/')) return Number(rate) || 0;
    const [n, d] = rate.split('/').map(Number);
    return d ? Math.round((n / d) * 100) / 100 : 0;
  };
  return {
    durationSec: Number(parsed.format?.duration ?? 0),
    sizeBytes: Number(parsed.format?.size ?? 0),
    videoCodec: video?.codec_name ?? null,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    fps: parseFps(video?.avg_frame_rate ?? video?.r_frame_rate),
    audioCodec: audio?.codec_name ?? null,
    sampleRate: Number(audio?.sample_rate ?? 0)
  };
}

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

async function run() {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await mkdir(USER_DATA_DIR, { recursive: true });
  await mkdir(OUTPUT_DIR, { recursive: true });

  // Snapshot source fixture stats to prove anti-overwrite
  const fixtureSnapshots = await Promise.all(
    FIXTURES.map(async (f) => {
      const s = await stat(f);
      return { path: f, size: s.size, mtimeMs: s.mtimeMs };
    })
  );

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
    await page.waitForTimeout(1000);

    // 1. Import fixtures via "+ 导入素材"
    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, FIXTURES);
    await page.getByRole('button', { name: /导入素材/ }).click();

    const assetDrawer = page.locator('aside[aria-label="素材库"]');
    await assetDrawer.getByText('sample_1080p.mp4').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('sample_4k.mp4').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('bgm.mp3').waitFor({ timeout: 10000 });
    await page.waitForTimeout(800);

    // Select sample_1080p.mp4
    await assetDrawer.getByText('sample_1080p.mp4').click();
    await page.waitForTimeout(300);

    // 2. Timeline split + trim + color + scale + text watermark + A2 BGM adjustment
    const ruler = page.locator('div[role="slider"][aria-label="时间标尺"]');
    const rulerBox = await ruler.boundingBox();
    assert.ok(rulerBox);
    // Click near 1.8s inside 4s clip
    await page.mouse.click(rulerBox.x + 115, rulerBox.y + rulerBox.height / 2);
    await page.waitForTimeout(150);

    const timeline = page.locator('section[aria-label="多轨时间轴"]');
    const clipsBeforeSplit = await timeline.locator('[role="button"]').count();
    await page.getByRole('button', { name: '在播放头位置分割片段' }).click();
    await page.waitForTimeout(150);
    const clipsAfterSplit = await timeline.locator('[role="button"]').count();
    assert.equal(clipsAfterSplit, clipsBeforeSplit + 1, 'Timeline split must produce a second V1 clip');
    console.log(`[Timeline Split] clips ${clipsBeforeSplit} -> ${clipsAfterSplit}`);

    // Trim end handle of selected second V1 clip slightly left
    const endHandle = timeline.getByRole('button', { name: '裁切片段终点', exact: true });
    const endHandleBox = await endHandle.boundingBox();
    assert.ok(endHandleBox);
    await page.mouse.move(endHandleBox.x + endHandleBox.width / 2, endHandleBox.y + endHandleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(endHandleBox.x - 45, endHandleBox.y + endHandleBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);

    // Select first V1 clip for transform + color + watermark
    await timeline.locator('[role="button"]').first().click();
    await page.waitForTimeout(150);

    // Inspector: 画面 -> 缩放 85%
    await page.getByRole('slider', { name: '缩放', exact: true }).fill('85');
    await page.waitForTimeout(120);

    // Inspector: 调色 -> 亮度 +8%, 对比度 115%, 饱和度 120%
    await page.getByRole('tab', { name: '调色' }).click();
    await page.getByRole('slider', { name: '亮度' }).fill('8');
    await page.getByRole('slider', { name: '对比度' }).fill('115');
    await page.getByRole('slider', { name: '饱和度' }).fill('120');
    await page.waitForTimeout(120);

    // Inspector: 音频与水印 -> 启用文字水印
    await page.getByRole('tab', { name: '音频与水印' }).click();
    await page.getByRole('switch', { name: '启用画面水印' }).click();
    await page.getByLabel('水印文字').fill('ffpgXui M2实测');
    await page.getByRole('button', { name: '右下' }).click();
    await page.waitForTimeout(150);

    // Verify live CSS preview on Player stage
    const playerSection = page.locator('section[aria-label="播放器"]');
    const playerVideoStyle = await playerSection.locator('video').getAttribute('style');
    console.log('[Live Preview Style]', playerVideoStyle);
    assert.ok(playerVideoStyle?.includes('scale(0.85, 0.85)'), 'Player must preview 85% scale');
    assert.ok(playerVideoStyle?.includes('brightness(1.08)'), 'Player must preview brightness filter');
    assert.ok((await playerSection.innerText()).includes('ffpgXui M2实测'), 'Player must preview watermark text');

    // Verify A2 BGM clip exists and adjust its offset/volume
    const a2Clip = timeline.getByRole('button', { name: /bgm\.mp3/ }).first();
    await a2Clip.click();
    await page.waitForTimeout(120);
    await page.getByRole('slider', { name: '音轨起始偏移' }).fill('0.3');
    await page.getByRole('slider', { name: '片段音量' }).fill('45');
    await page.waitForTimeout(150);

    // Re-focus first V1 clip so watermark + filmstrip handles look crisp in screenshot
    await timeline.locator('[role="button"]').first().click();
    await page.waitForTimeout(150);
    const toastClose = page.getByRole('button', { name: '关闭提示' });
    if (await toastClose.count()) await toastClose.click();
    await assertNoLayoutOverflow(page, 'm2-editor-watermark');

    const editorShot = join(ARTIFACT_DIR, 'm2_editor_watermark_1440x900.png');
    await page.screenshot({ path: editorShot });
    console.log('[Screenshot Saved]', editorShot);

    // 3. Open top-right "导出" modal, test anti-overwrite & execute real timeline export
    await page.getByRole('button', { name: '导出', exact: true }).click();
    const exportDialog = page.getByRole('dialog', { name: '导出视频' });
    await exportDialog.waitFor({ state: 'visible' });

    // Verify anti-overwrite collision detection in UI when filename equals source filename
    const fileNameInput = exportDialog.getByLabel('导出文件名');
    await fileNameInput.fill('sample_1080p.mp4');
    await page.waitForTimeout(250);
    const collisionBanner = await exportDialog.innerText();
    assert.ok(
      collisionBanner.includes('自动追加安全后缀') && collisionBanner.includes('sample_1080p_已处理.mp4'),
      'ExportModal must warn and auto-rename colliding output path'
    );

    // Choose OUTPUT_DIR via directory dialog mock
    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, OUTPUT_DIR);
    await exportDialog.getByRole('button', { name: '更换目录' }).click();
    await page.waitForTimeout(200);
    await fileNameInput.fill('timeline_edited_out.mp4');
    await page.waitForTimeout(250);

    // Verify default-collapsed command preview works on expand
    assert.equal(await exportDialog.locator('code').count(), 0, 'ExportModal command must be collapsed by default');
    await exportDialog.getByRole('button', { name: /专业模式：查看 FFmpeg 命令/ }).click();
    await exportDialog.locator('code').waitFor({ state: 'visible', timeout: 5000 });
    const editCmdPreview = await exportDialog.locator('code').innerText();
    console.log('[Export Command Preview]', editCmdPreview.slice(0, 140) + '...');
    assert.ok(editCmdPreview.includes('ffmpeg') && editCmdPreview.includes('filter_complex'));

    // Execute real FFmpeg export
    await exportDialog.getByRole('button', { name: '开始导出' }).click();
    await exportDialog.getByText('导出已完成').waitFor({ timeout: 30000 });
    await exportDialog.getByRole('button', { name: '在访达中显示' }).waitFor({ timeout: 5000 });
    const exportStatusBox = await exportDialog.getByRole('region', { name: '导出任务状态' }).boundingBox();
    const exportDialogBox = await exportDialog.boundingBox();
    assert.ok(exportStatusBox && exportDialogBox, 'Export status card must be rendered');
    assert.ok(
      exportStatusBox.y >= exportDialogBox.y &&
        exportStatusBox.y + exportStatusBox.height <= exportDialogBox.y + exportDialogBox.height,
      'Export JobProgressCard must remain visible inside modal without scrolling'
    );
    await assertNoLayoutOverflow(page, 'm2-export-modal');

    const exportShot = join(ARTIFACT_DIR, 'm2_export_modal_1440x900.png');
    await page.screenshot({ path: exportShot });
    console.log('[Screenshot Saved]', exportShot);

    const editedOutPath = join(OUTPUT_DIR, 'timeline_edited_out.mp4');
    const editedProbe = await ffprobeFile(editedOutPath);
    console.log('[ffprobe timeline_edited_out.mp4]', JSON.stringify(editedProbe));
    assert.equal(editedProbe.videoCodec, 'h264');
    assert.equal(editedProbe.audioCodec, 'aac');
    assert.equal(editedProbe.width, 1632); // 1920 * 0.85 = 1632
    assert.equal(editedProbe.height, 918); // 1080 * 0.85 = 918
    assert.ok(editedProbe.durationSec > 2.0, `Expected edited duration > 2.0s, got ${editedProbe.durationSec}`);

    await exportDialog.getByRole('button', { name: '关闭', exact: true }).click();
    await page.waitForTimeout(150);

    // 4. Switch to "格式转换", run Douyin vertical (1080x1920@60) & WeChat compact (1280x720)
    await page.locator('nav[aria-label="主功能导航"]').getByRole('button', { name: '格式转换' }).click();
    const fcPanel = page.locator('aside[aria-label="格式转换面板"]');
    await fcPanel.waitFor({ state: 'visible' });

    // Confirm presets loaded & pro command collapsed by default
    const fcInitialText = await fcPanel.innerText();
    for (const presetName of ['通用 MP4 高兼容 H.264', '抖音 / 快手竖屏', 'B站高画质 1080p60', '微信 / 小红书小体积压缩']) {
      assert.ok(fcInitialText.includes(presetName), `FormatConvert missing preset: ${presetName}`);
    }
    assert.equal(await fcPanel.locator('code').count(), 0, 'FormatConvert command must be collapsed by default');

    // Select OUTPUT_DIR
    await fcPanel.getByRole('button', { name: '选择目录' }).click();
    await page.waitForTimeout(200);

    // Apply Douyin vertical preset & run real export
    await fcPanel.getByRole('button', { name: /抖音 \/ 快手竖屏/ }).click();
    await page.waitForTimeout(150);
    await fcPanel.getByRole('button', { name: /专业模式：查看 FFmpeg 命令/ }).click();
    await fcPanel.locator('code').filter({ hasText: '1080:1920' }).waitFor({ state: 'visible', timeout: 5000 });
    const douyinCmd = await fcPanel.locator('code').innerText();
    console.log('[Douyin Command Preview]', douyinCmd.slice(0, 140) + '...');
    assert.ok(douyinCmd.includes('1080:1920'));

    await fcPanel.getByRole('button', { name: '开始格式转换' }).click();
    await fcPanel.getByText('导出已完成').waitFor({ timeout: 30000 });
    await page.waitForTimeout(200);
    const fcStatusBox = await fcPanel.getByRole('region', { name: '导出任务状态' }).boundingBox();
    const fcPanelBox = await fcPanel.boundingBox();
    assert.ok(fcStatusBox && fcPanelBox, 'FormatConvert status card must be rendered');
    assert.ok(
      fcStatusBox.y >= fcPanelBox.y &&
        fcStatusBox.y + fcStatusBox.height <= fcPanelBox.y + fcPanelBox.height,
      'FormatConvert JobProgressCard must remain visible without scrolling'
    );
    await assertNoLayoutOverflow(page, 'm2-format-convert');

    const formatShot = join(ARTIFACT_DIR, 'm2_format_convert_1440x900.png');
    await page.screenshot({ path: formatShot });
    console.log('[Screenshot Saved]', formatShot);

    const douyinOutPath = join(OUTPUT_DIR, 'sample_1080p_转换.mp4');
    const douyinProbe = await ffprobeFile(douyinOutPath);
    console.log('[ffprobe Douyin preset]', JSON.stringify(douyinProbe));
    assert.equal(douyinProbe.width, 1080);
    assert.equal(douyinProbe.height, 1920);
    assert.equal(douyinProbe.fps, 60);
    assert.equal(douyinProbe.videoCodec, 'h264');
    assert.equal(douyinProbe.audioCodec, 'aac');
    assert.ok(douyinProbe.durationSec >= 3.8);

    // Now run WeChat compact preset into SAME directory (tests both preset output AND anti-overwrite collision rename!)
    await fcPanel.getByRole('button', { name: /微信 \/ 小红书小体积压缩/ }).click();
    await page.waitForTimeout(250);
    await fcPanel.getByRole('button', { name: '开始格式转换' }).click();
    await fcPanel.getByText('导出已完成').waitFor({ timeout: 30000 });
    await page.waitForTimeout(200);

    const wechatOutPath = join(OUTPUT_DIR, 'sample_1080p_转换_已处理.mp4');
    const wechatProbe = await ffprobeFile(wechatOutPath);
    console.log('[ffprobe WeChat preset]', JSON.stringify(wechatProbe));
    assert.equal(wechatProbe.width, 1280);
    assert.equal(wechatProbe.height, 720);
    assert.equal(wechatProbe.videoCodec, 'h264');
    assert.equal(wechatProbe.audioCodec, 'aac');

    // 5. E-002 live verification inside Electron: hwAccel < 500ms & injected broken HW encoder silent fallback
    const e002Result = await page.evaluate(async (outDir) => {
      const hwRes = await window.ffpgx.settings.detectHwAccel(true);
      if (!hwRes.ok) throw new Error('detectHwAccel failed');

      const events = [];
      const unsub = window.ffpgx.job.onProgress((ev) => {
        events.push(ev);
      });

      try {
        const targetOut = `${outDir}/e002_electron_fallback.mp4`;
        const startRes = await window.ffpgx.job.start({
          id: 'e002_live_electron',
          kind: 'format-convert',
          inputPaths: ['/tmp/ffpgxui-fixtures/sample_1080p.mp4'],
          outputPath: targetOut,
          container: 'mp4',
          forcedVideoEncoder: 'nonexistent_hw_videotoolbox_nvenc',
          audioCodec: 'aac',
          trimStartSec: 0,
          trimEndSec: 1.5
        });
        if (!startRes.ok) throw new Error(startRes.error.message);

        const deadline = Date.now() + 20000;
        while (Date.now() < deadline) {
          const done = events.find(
            (ev) =>
              ev.jobId === 'e002_live_electron' &&
              (ev.status === 'completed' || ev.status === 'failed' || ev.status === 'cancelled')
          );
          if (done) {
            return { hwAccel: hwRes.data, finalEvent: done, eventCount: events.length };
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error('Timed out waiting for E-002 job completion');
      } finally {
        unsub();
      }
    }, OUTPUT_DIR);

    console.log('[E-002 Live Electron]', JSON.stringify(e002Result));
    assert.ok(e002Result.hwAccel.probeDurationMs < 500, `Expected probeDurationMs < 500, got ${e002Result.hwAccel.probeDurationMs}`);
    assert.equal(e002Result.finalEvent.status, 'completed');
    assert.equal(e002Result.finalEvent.usedFallbackSoftware, true);
    assert.ok(e002Result.finalEvent.notice?.includes('兼容模式'));

    const e002Probe = await ffprobeFile(e002Result.finalEvent.outputPath);
    console.log('[ffprobe E-002 fallback output]', JSON.stringify(e002Probe));
    assert.equal(e002Probe.videoCodec, 'h264');
    assert.equal(e002Probe.audioCodec, 'aac');
    assert.equal(e002Probe.width, 1920);
    assert.equal(e002Probe.height, 1080);

    // 6. Verify zero leftover .ffpgx.* temp files & zero source file modifications
    const outFiles = await readdir(OUTPUT_DIR);
    assert.equal(outFiles.filter((f) => f.startsWith('.ffpgx.')).length, 0, 'No leftover temp files allowed');

    for (const snap of fixtureSnapshots) {
      const after = await stat(snap.path);
      assert.equal(after.size, snap.size, `Source file size modified: ${snap.path}`);
      assert.equal(after.mtimeMs, snap.mtimeMs, `Source file mtime modified: ${snap.path}`);
    }

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log('ALL M2 E2E ACCEPTANCE CHECKS PASSED!');
  } finally {
    await electronApp.close().catch(() => undefined);
    await rm(USER_DATA_DIR, { recursive: true, force: true }).catch(() => undefined);
    await rm(OUTPUT_DIR, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((err) => {
  console.error('M2 E2E ACCEPTANCE FAILED:', err);
  process.exit(1);
});
