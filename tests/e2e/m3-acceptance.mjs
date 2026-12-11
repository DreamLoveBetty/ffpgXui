import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = '/Users/huangjiahui/Projects/ffpgXui';
const ARTIFACT_DIR =
  '/Users/huangjiahui/.gemini/antigravity/brain/12043b04-783b-425c-a574-6f77b92f5f80';
const FFPROBE_BIN = '/opt/homebrew/bin/ffprobe';

const FIXTURES = [
  '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
  '/tmp/ffpgxui-fixtures/sample_4k.mp4',
  '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
  '/tmp/ffpgxui-fixtures/bgm.mp3',
  '/tmp/ffpgxui-fixtures/sample_sub.srt',
  '/tmp/ffpgxui-fixtures/sample_corrupt.mp4'
];

const RUN_TS = Date.now();
const USER_DATA_DIR = `/tmp/ffpgxui-m3-e2e-userdata-${RUN_TS}`;
const AUDIO_OUT_DIR = `/tmp/ffpgxui-m3-e2e-audio-${RUN_TS}`;
const ADV_OUT_DIR = `/tmp/ffpgxui-m3-e2e-adv-${RUN_TS}`;
const FRAME_OUT_DIR = `/tmp/ffpgxui-m3-e2e-frames-${RUN_TS}`;
const BATCH_OUT_DIR = `/tmp/ffpgxui-m3-e2e-batch-${RUN_TS}`;
const BATCH_EDIT_OUT_DIR = `/tmp/ffpgxui-m3-e2e-batchedit-${RUN_TS}`;
const E003_OUT_DIR = `/tmp/ffpgxui-m3-e2e-e003-${RUN_TS}`;
const PROJECT_TMP_DIR = `/tmp/ffpgxui-m3-e2e-proj-${RUN_TS}`;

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
    formatName: parsed.format?.format_name ?? null,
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

async function assertCardInsidePanel(panel, card, label) {
  const panelBox = await panel.boundingBox();
  const cardBox = await card.boundingBox();
  assert.ok(panelBox && cardBox, `${label}: missing boundingBox`);
  assert.ok(
    cardBox.y >= panelBox.y && cardBox.y + cardBox.height <= panelBox.y + panelBox.height + 1,
    `${label}: JobProgressCard overflows panel bounds`
  );
}

async function dismissToastIfVisible(page) {
  const closeBtn = page.getByRole('button', { name: '关闭提示' });
  if (await closeBtn.count()) {
    await closeBtn.first().click().catch(() => undefined);
    await page.waitForTimeout(120);
  }
}

async function listTempArtifactsRecursive(dirPath) {
  const found = [];
  const entries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.name.startsWith('.ffpgx.') || entry.name.endsWith('.log') || entry.name.endsWith('.log.mbtree')) {
      found.push(full);
    }
    if (entry.isDirectory()) {
      found.push(...(await listTempArtifactsRecursive(full)));
    }
  }
  return found;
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

async function waitForZeroFfmpegProcesses(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const active = await listActiveFfmpegProcesses();
    if (active.length === 0) return [];
    await new Promise((r) => setTimeout(r, 150));
  }
  return await listActiveFfmpegProcesses();
}

async function run() {
  for (const dir of [
    ARTIFACT_DIR,
    USER_DATA_DIR,
    AUDIO_OUT_DIR,
    ADV_OUT_DIR,
    FRAME_OUT_DIR,
    BATCH_OUT_DIR,
    BATCH_EDIT_OUT_DIR,
    E003_OUT_DIR,
    PROJECT_TMP_DIR
  ]) {
    await mkdir(dir, { recursive: true });
  }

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
    await page.waitForTimeout(800);

    // 1. Import sample_1080p.mp4 + bgm.mp3 for Audio & Advanced tests
    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, ['/tmp/ffpgxui-fixtures/sample_1080p.mp4', '/tmp/ffpgxui-fixtures/bgm.mp3']);
    await page.getByRole('button', { name: /导入素材/ }).click();

    const assetDrawer = page.locator('aside[aria-label="素材库"]');
    await assetDrawer.getByText('sample_1080p.mp4').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('bgm.mp3').waitFor({ timeout: 10000 });
    await assetDrawer.getByText('sample_1080p.mp4').click();
    await page.waitForTimeout(300);

    // 2. AUDIO PROCESSING: Extract MP3 + Loudnorm
    const nav = page.locator('nav[aria-label="主功能导航"]');
    await nav.getByRole('button', { name: '音频处理' }).click();
    const audioPanel = page.locator('aside[aria-label="音频处理面板"]');
    await audioPanel.waitFor({ state: 'visible' });

    // Confirm professional command drawer collapsed by default (R-007)
    const audioDrawerBtn = audioPanel.getByRole('button', { name: /专业模式：查看 FFmpeg 命令/ });
    assert.equal(await audioDrawerBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(await audioPanel.locator('code').count(), 0);

    // Select AUDIO_OUT_DIR
    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, AUDIO_OUT_DIR);
    await audioPanel.getByRole('button', { name: '选择目录' }).click();
    await page.waitForTimeout(200);

    // 2a. Extract MP3
    await audioPanel.getByRole('button', { name: /提取音频/ }).click();
    await audioPanel.getByRole('button', { name: /^mp3$/i }).click();
    await page.waitForTimeout(200);
    await audioPanel.getByRole('button', { name: '开始音频处理' }).click();
    await audioPanel.getByText('导出已完成').waitFor({ timeout: 30000 });
    const mp3OutPath = join(AUDIO_OUT_DIR, 'sample_1080p_提取音频.mp3');
    const mp3Probe = await ffprobeFile(mp3OutPath);
    console.log('[ffprobe Audio Extract MP3]', JSON.stringify(mp3Probe));
    assert.equal(mp3Probe.videoCodec, null, 'Extracted MP3 must not contain video stream');
    assert.equal(mp3Probe.audioCodec, 'mp3');
    assert.ok(mp3Probe.durationSec > 3.5);

    // Dismiss card before next audio job to avoid stale match
    await audioPanel.getByRole('button', { name: '收起' }).click();

    // 2b. Loudnorm (normalize)
    await audioPanel.getByRole('button', { name: /响度均衡/ }).click();
    const loudnormSwitch = audioPanel.getByRole('switch', { name: /启用响度归一化/ });
    assert.equal(await loudnormSwitch.getAttribute('aria-checked'), 'true');
    await audioPanel.getByRole('button', { name: '开始音频处理' }).click();
    await audioPanel.getByText('导出已完成').waitFor({ timeout: 30000 });
    await assertCardInsidePanel(
      audioPanel,
      audioPanel.getByRole('region', { name: '导出任务状态' }),
      'AudioProcess'
    );
    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'm3-audio');

    const audioShot = join(ARTIFACT_DIR, 'm3_audio_1440x900.png');
    await page.screenshot({ path: audioShot });
    console.log('[Screenshot Saved]', audioShot);

    const loudnormOutPath = join(AUDIO_OUT_DIR, 'sample_1080p_响度均衡.mp4');
    const loudnormProbe = await ffprobeFile(loudnormOutPath);
    console.log('[ffprobe Audio Loudnorm]', JSON.stringify(loudnormProbe));
    assert.equal(loudnormProbe.videoCodec, 'h264');
    assert.equal(loudnormProbe.audioCodec, 'aac');
    assert.ok(loudnormProbe.durationSec > 3.5);

    // 3. ADVANCED MODULE: Default collapsed pro mode, SRT burn-in, Target Size 2-pass, GIF, Frame Extract
    await nav.getByRole('button', { name: '高级功能' }).click();
    const advPanel = page.locator('aside[aria-label="高级功能面板"]');
    await advPanel.waitFor({ state: 'visible' });

    const advProfBtn = advPanel.getByRole('button', { name: /专业模式（FFmpeg 命令与自定义参数）/ });
    assert.equal(
      await advProfBtn.getAttribute('aria-expanded'),
      'false',
      'Advanced professional mode must be collapsed by default'
    );
    assert.equal(await advPanel.locator('code').count(), 0);

    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, ADV_OUT_DIR);
    await advPanel.getByRole('button', { name: '选择目录' }).click();
    await page.waitForTimeout(200);

    // 3a. Chinese SRT Live Subtitle Preview & Hard Burn-in
    await advPanel.getByRole('tab', { name: '字幕' }).click();
    await advPanel.getByRole('button', { name: /画面硬烧录/ }).click();
    await advPanel.getByLabel('字幕文件路径').fill('/tmp/ffpgxui-fixtures/sample_sub.srt');
    await advPanel.getByText('已解析 3 条字幕').waitFor({ timeout: 5000 });

    const playerSection = page.locator('section[aria-label="播放器"]');
    const playerVideo = playerSection.locator('video');
    await page.waitForFunction(() => {
      const v = document.querySelector('section[aria-label="播放器"] video');
      return Boolean(v && v.videoWidth > 0 && v.getBoundingClientRect().height > 100);
    });

    const previewOverlay = playerSection.locator('[data-testid="subtitle-preview-overlay"]');
    const previewText = playerSection.locator('[data-testid="subtitle-preview-text"]');
    await previewOverlay.waitFor({ state: 'visible', timeout: 5000 });
    await previewText.waitFor({ state: 'visible', timeout: 5000 });
    await playerSection.getByText('字幕预览中 · 3 句').waitFor({ timeout: 5000 });

    // Auto-seeked to first cue on load
    const cue1Text = await previewText.innerText();
    assert.ok(
      cue1Text.includes('欢迎使用 ffpgXui 视频处理工作台'),
      `Expected initial cue 1 preview, got: ${cue1Text}`
    );

    // Strictly assert subtitle preview sits inside rendered <video> area (not in black bars)
    const videoBox = await playerVideo.boundingBox();
    const bottomTextBox = await previewText.boundingBox();
    assert.ok(videoBox && bottomTextBox, 'videoBox and bottomTextBox must exist');
    assert.ok(
      bottomTextBox.y >= videoBox.y &&
        bottomTextBox.y + bottomTextBox.height <= videoBox.y + videoBox.height &&
        bottomTextBox.x >= videoBox.x &&
        bottomTextBox.x + bottomTextBox.width <= videoBox.x + videoBox.width,
      `Subtitle box ${JSON.stringify(bottomTextBox)} escaped video rect ${JSON.stringify(videoBox)}`
    );

    // Click Cue 2 in timeline cue list -> updates player preview immediately
    const cueList = advPanel.locator('[aria-label="字幕时间轴预览列表"]');
    await cueList.waitFor({ state: 'visible', timeout: 5000 });
    await cueList.locator('button').nth(1).click();
    await previewText.filter({ hasText: '正在测试中文字幕烧录与封装' }).waitFor({ timeout: 5000 });

    // Switch color to #FACC15 and position to top -> verify color & upper Y coordinate
    await advPanel.getByRole('button', { name: '字幕颜色 #FACC15' }).click();
    await advPanel.getByRole('button', { name: '画面顶部居中' }).click();
    await page.waitForTimeout(120);
    const computedStyleYellowTop = await previewText.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { color: cs.color, fontSizePx: parseFloat(cs.fontSize) };
    });
    assert.equal(computedStyleYellowTop.color, 'rgb(250, 204, 21)');
    const topOverlayBox = await previewOverlay.boundingBox();
    const topTextBox = await previewText.boundingBox();
    assert.ok(topOverlayBox && topTextBox);
    assert.ok(
      topTextBox.y < bottomTextBox.y &&
        topTextBox.y >= videoBox.y &&
        topTextBox.y - videoBox.y < videoBox.height * 0.25,
      `Expected top subtitle near video top (${videoBox.y}), got ${topTextBox.y} vs bottom ${bottomTextBox.y}`
    );

    // Restore bottom position + #FFFFFF and increase font size to 34px -> verify size increase, list overflow & capture screenshot
    await advPanel.getByRole('button', { name: '画面底部居中' }).click();
    await advPanel.getByRole('button', { name: '字幕颜色 #FFFFFF' }).click();
    await advPanel.getByRole('slider', { name: '硬烧录字号' }).fill('34');
    await page.waitForTimeout(150);

    const styledAfter34 = await previewText.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { color: cs.color, fontSizePx: parseFloat(cs.fontSize) };
    });
    assert.equal(styledAfter34.color, 'rgb(255, 255, 255)');
    assert.ok(
      styledAfter34.fontSizePx > computedStyleYellowTop.fontSizePx,
      `Expected scaled fontSize > ${computedStyleYellowTop.fontSizePx}, got ${styledAfter34.fontSizePx}`
    );
    const scaledBottomBox = await previewText.boundingBox();
    assert.ok(
      scaledBottomBox &&
        scaledBottomBox.y >= videoBox.y &&
        scaledBottomBox.y + scaledBottomBox.height <= videoBox.y + videoBox.height,
      'Scaled 34px bottom subtitle must stay inside video rect'
    );
    const cueListOverflow = await cueList.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth
    }));
    assert.ok(
      cueListOverflow.scrollWidth <= cueListOverflow.clientWidth + 1,
      `Subtitle cue list overflowed horizontally: ${JSON.stringify(cueListOverflow)}`
    );

    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'm3-subtitle-preview');
    const subtitlePreviewShot = join(ARTIFACT_DIR, 'm3_subtitle_preview_1440x900.png');
    await page.screenshot({ path: subtitlePreviewShot });
    console.log('[Screenshot Saved]', subtitlePreviewShot);

    // Seek to idle out-of-range position (3.95s while paused) -> verify idle style sample preview
    await playerSection.getByRole('slider', { name: '播放进度' }).fill('3.95');
    await playerSection.getByText(/样式预览/).waitFor({ timeout: 5000 });
    const idleFallbackText = await previewText.innerText();
    assert.ok(
      idleFallbackText.includes('欢迎使用 ffpgXui 视频处理工作台'),
      `Expected Cue 1 idle style sample fallback, got: ${idleFallbackText}`
    );
    const idleSwitch = advPanel.getByRole('switch', { name: '无字幕时段显示样式预览' });
    assert.equal(await idleSwitch.getAttribute('aria-checked'), 'true');
    // Jump back to Cue 1 cleanly before burning in
    await advPanel.getByRole('button', { name: '跳至首条' }).click();
    await page.waitForTimeout(150);

    await advPanel.getByRole('button', { name: '开始处理' }).click();
    await advPanel.getByText('导出已完成').waitFor({ timeout: 45000 });
    await assertCardInsidePanel(
      advPanel,
      advPanel.getByRole('region', { name: '导出任务状态' }),
      'AdvancedSubtitle'
    );
    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'm3-advanced-subtitle');

    const advShot = join(ARTIFACT_DIR, 'm3_advanced_1440x900.png');
    await page.screenshot({ path: advShot });
    console.log('[Screenshot Saved]', advShot);

    const subOutPath = join(ADV_OUT_DIR, 'sample_1080p_字幕.mp4');
    const subProbe = await ffprobeFile(subOutPath);
    console.log('[ffprobe Advanced Burn-in Subtitle]', JSON.stringify(subProbe));
    assert.equal(subProbe.videoCodec, 'h264');
    assert.equal(subProbe.audioCodec, 'aac');
    assert.equal(subProbe.width, 1920);
    assert.equal(subProbe.height, 1080);
    assert.ok(subProbe.durationSec > 3.5);

    // 3b. Target-Size Two-Pass Compression + Expand Professional Mode Custom Extra Args
    await advPanel.getByRole('button', { name: '收起' }).click();
    await advPanel.getByRole('tab', { name: '压缩' }).click();
    await advPanel.getByLabel('目标体积MB').fill('1');
    await page.waitForTimeout(200);

    // Expand professional mode, test valid extra arg '-movflags +faststart'
    await advProfBtn.click();
    assert.equal(await advProfBtn.getAttribute('aria-expanded'), 'true');
    const extraArgsInput = advPanel.getByLabel('自定义 FFmpeg 附加参数');
    await extraArgsInput.fill('-movflags +faststart');
    await advPanel.locator('code').filter({ hasText: '-movflags +faststart' }).waitFor({ timeout: 5000 });
    // Verify dangerous source-overwrite argument is blocked by 安全保护 in command preview
    await extraArgsInput.fill('-y /tmp/ffpgxui-fixtures/sample_1080p.mp4');
    await advPanel.getByText(/安全保护/).waitFor({ timeout: 5000 });
    // Restore safe valid extra args
    await extraArgsInput.fill('-movflags +faststart');
    await advPanel.locator('code').filter({ hasText: '-movflags +faststart' }).waitFor({ timeout: 5000 });
    await advProfBtn.click(); // re-collapse cleanly

    await advPanel.getByRole('button', { name: '开始处理' }).click();
    await advPanel.getByText('导出已完成').waitFor({ timeout: 45000 });
    const sizeOutPath = join(ADV_OUT_DIR, 'sample_1080p_压缩_1MB.mp4');
    const sizeProbe = await ffprobeFile(sizeOutPath);
    console.log('[ffprobe Target-Size 1MB 2-Pass]', JSON.stringify(sizeProbe));
    assert.equal(sizeProbe.videoCodec, 'h264');
    assert.equal(sizeProbe.audioCodec, 'aac');
    assert.ok(sizeProbe.sizeBytes > 50_000 && sizeProbe.sizeBytes <= 1_400_000, `Expected ~1MB output, got ${sizeProbe.sizeBytes}`);

    // 3c. High-quality Palette GIF
    await advPanel.getByRole('button', { name: '收起' }).click();
    await advPanel.getByRole('tab', { name: 'GIF' }).click();
    // Clear extra args so GIF doesn't get MP4-only -movflags +faststart
    await advProfBtn.click();
    await advPanel.getByLabel('自定义 FFmpeg 附加参数').fill('');
    await advProfBtn.click();
    await advPanel.getByLabel('持续时长 (秒)').fill('1.5');
    await advPanel.getByRole('slider', { name: 'GIF 画面宽度' }).fill('480');
    await advPanel.getByRole('slider', { name: 'GIF 帧率' }).fill('12');
    await advPanel.getByRole('button', { name: '高清调色板 (推荐)' }).click();
    await page.waitForTimeout(200);
    await advPanel.getByRole('button', { name: '开始处理' }).click();
    await advPanel.getByText('导出已完成').waitFor({ timeout: 45000 });
    const gifOutPath = join(ADV_OUT_DIR, 'sample_1080p_动图.gif');
    const gifProbe = await ffprobeFile(gifOutPath);
    console.log('[ffprobe Palette GIF]', JSON.stringify(gifProbe));
    assert.equal(gifProbe.videoCodec, 'gif');
    assert.equal(gifProbe.width, 480);
    assert.ok(gifProbe.sizeBytes > 1000);

    // 3d. Frame Extraction (Interval sequence -> multi-file outputPaths)
    await advPanel.getByRole('button', { name: '收起' }).click();
    await advPanel.getByRole('tab', { name: '截帧' }).click();
    await advPanel.getByRole('button', { name: '按间隔序列' }).click();
    await advPanel.getByRole('slider', { name: '截帧时间间隔' }).fill('1');
    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, FRAME_OUT_DIR);
    await advPanel.getByRole('button', { name: '更改目录' }).click();
    await page.waitForTimeout(200);
    await advPanel.getByRole('button', { name: '开始处理' }).click();
    await advPanel.getByText('导出已完成').waitFor({ timeout: 30000 });
    await advPanel.getByText(/已输出 \d+ 个文件/).waitFor({ timeout: 5000 });

    const frameFiles = (await readdir(FRAME_OUT_DIR)).filter((f) => f.endsWith('.png'));
    console.log('[Frame Extract Output Files]', frameFiles.length, frameFiles);
    assert.ok(frameFiles.length >= 3, `Expected >=3 extracted PNG frames, got ${frameFiles.length}`);
    for (const f of frameFiles) {
      const fStat = await stat(join(FRAME_OUT_DIR, f));
      assert.ok(fStat.size > 1000, `Extracted frame empty: ${f}`);
    }

    // 4. BATCH PROCESSING: Custom Preset CRUD, Edit Template Switch, 3 Valid + 1 Corrupt Queue, E-003
    await nav.getByRole('button', { name: '批量处理' }).click();
    const batchSection = page.locator('section[aria-label="批量处理工作区"]');
    await batchSection.waitFor({ state: 'visible' });

    // 4a. Custom Preset Save, Select & Delete
    await batchSection.getByRole('button', { name: '存为预设' }).click();
    await batchSection.getByLabel('批量自定义预设名称').fill('M3批量验收预设');
    await batchSection.getByRole('button', { name: '保存', exact: true }).click();
    const presetSelect = batchSection.getByLabel('批量场景预设');
    const customPresetValue = await page.waitForFunction(() => {
      const sel = document.querySelector('select[aria-label="批量场景预设"]');
      const opt = sel && Array.from(sel.options).find((o) => o.textContent?.includes('M3批量验收预设'));
      return opt ? opt.value : null;
    });
    const customId = await customPresetValue.jsonValue();
    await presetSelect.selectOption(customId);
    await batchSection.getByRole('button', { name: '删除此预设' }).click();
    await page.waitForFunction(() => {
      const sel = document.querySelector('select[aria-label="批量场景预设"]');
      return sel && !Array.from(sel.options).some((o) => o.textContent?.includes('M3批量验收预设'));
    });

    // 4b. Test Batch Video Edit template mode switching & quick execution
    await batchSection.getByRole('tab', { name: '批量视频编辑' }).click();
    await batchSection.getByText('批量视频编辑队列').waitFor({ state: 'visible' });
    await batchSection.getByRole('slider', { name: '统一画面缩放' }).fill('80');
    await batchSection.getByRole('switch', { name: '批量添加文字水印' }).click();
    await batchSection.getByLabel('批量水印文字').fill('批量M3模板');

    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, BATCH_EDIT_OUT_DIR);
    await batchSection.getByRole('button', { name: '选择目录' }).click();
    await page.waitForTimeout(150);

    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, ['/tmp/ffpgxui-fixtures/sample_1080p.mp4']);
    await batchSection.getByRole('button', { name: '批量添加文件' }).click();
    await batchSection.getByText('待处理队列（1 个文件）').waitFor({ timeout: 10000 });
    await batchSection.getByRole('button', { name: '启动批量队列 (1 项)' }).click();
    await batchSection.getByText('状态：全部已完成').waitFor({ timeout: 30000 });
    const batchEditProbe = await ffprobeFile(join(BATCH_EDIT_OUT_DIR, 'sample_1080p_批量编辑.mp4'));
    console.log('[ffprobe Batch Edit]', JSON.stringify(batchEditProbe));
    assert.equal(batchEditProbe.width, 1536); // 1920 * 0.8
    assert.equal(batchEditProbe.height, 864); // 1080 * 0.8

    await batchSection.getByRole('button', { name: '清空' }).click();
    await batchSection.getByRole('tab', { name: '批量格式转换' }).click();
    await batchSection.getByText('批量格式转换队列').waitFor({ state: 'visible' });

    // 4c. Batch Format Convert: add 3 valid + 1 corrupt sample via "批量添加文件"
    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, BATCH_OUT_DIR);
    await batchSection.getByRole('button', { name: '选择目录' }).click();
    await page.waitForTimeout(200);

    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, [
      '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
      '/tmp/ffpgxui-fixtures/sample_4k.mp4',
      '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
      '/tmp/ffpgxui-fixtures/sample_corrupt.mp4'
    ]);
    await batchSection.getByRole('button', { name: '批量添加文件' }).click();
    await batchSection.getByText('待处理队列（4 个文件）').waitFor({ timeout: 15000 });

    // Use 720p lightweight template & 3-way concurrency for crisp concurrent execution
    await batchSection.getByLabel('批量输出分辨率').selectOption('720p');
    await batchSection.getByRole('slider', { name: '最大并发任务数' }).fill('3');
    await page.waitForTimeout(150);

    await batchSection.getByRole('button', { name: '启动批量队列 (4 项)' }).click();
    await batchSection.getByText('状态：部分失败（其余已完成）').waitFor({ timeout: 60000 });
    await batchSection.getByText('已完成 3/4 · 失败 1').waitFor({ timeout: 5000 });
    await batchSection.getByRole('button', { name: '重试失败项' }).waitFor({ timeout: 5000 });
    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'm3-batch-partial-failed');

    const batchShot = join(ARTIFACT_DIR, 'm3_batch_1440x900.png');
    await page.screenshot({ path: batchShot });
    console.log('[Screenshot Saved]', batchShot);

    // Probe all 3 valid batch outputs
    for (const outName of [
      'sample_1080p_批量转换.mp4',
      'sample_4k_批量转换.mp4',
      'sample_hevc_批量转换.mp4'
    ]) {
      const p = await ffprobeFile(join(BATCH_OUT_DIR, outName));
      console.log(`[ffprobe Batch Out ${outName}]`, JSON.stringify(p));
      assert.equal(p.videoCodec, 'h264');
      assert.equal(p.width, 1280);
      assert.equal(p.height, 720);
      assert.ok(p.durationSec > 1.5);
    }

    // 4d. Live E-003 Test inside Electron (5 concurrent jobs: 4 healthy + 1 corrupt, cancel 1 active item, retryFailed, zero zombies/temp)
    const e003Result = await page.evaluate(async (outDir) => {
      const updates = [];
      let latestState = null;
      const unsub = window.ffpgx.batch.onProgress((state) => {
        latestState = state;
        updates.push({
          status: state.status,
          completed: state.completedCount,
          failed: state.failedCount,
          cancelled: state.cancelledCount,
          running: state.runningCount
        });
      });

      try {
        const specs = [
          {
            id: 'e003_1',
            kind: 'format-convert',
            inputPaths: ['/tmp/ffpgxui-fixtures/sample_4k.mp4'],
            outputPath: `${outDir}/e003_task1.mp4`,
            container: 'mp4',
            videoCodec: 'h264',
            audioCodec: 'aac',
            width: 1280,
            height: 720,
            crf: 24,
            preferHardwareAccel: false
          },
          {
            id: 'e003_2',
            kind: 'format-convert',
            inputPaths: ['/tmp/ffpgxui-fixtures/sample_4k.mp4'],
            outputPath: `${outDir}/e003_task2.mp4`,
            container: 'mp4',
            videoCodec: 'h264',
            audioCodec: 'aac',
            width: 1280,
            height: 720,
            crf: 24,
            preferHardwareAccel: false
          },
          {
            id: 'e003_3',
            kind: 'format-convert',
            inputPaths: ['/tmp/ffpgxui-fixtures/sample_corrupt.mp4'],
            outputPath: `${outDir}/e003_corrupt.mp4`,
            container: 'mp4',
            videoCodec: 'h264',
            audioCodec: 'aac'
          },
          {
            id: 'e003_4',
            kind: 'format-convert',
            inputPaths: ['/tmp/ffpgxui-fixtures/sample_1080p.mp4'],
            outputPath: `${outDir}/e003_task4.mp4`,
            container: 'mp4',
            videoCodec: 'h264',
            audioCodec: 'aac',
            width: 1280,
            height: 720,
            crf: 24,
            preferHardwareAccel: false
          },
          {
            id: 'e003_5',
            kind: 'format-convert',
            inputPaths: ['/tmp/ffpgxui-fixtures/sample_4k.mp4'],
            outputPath: `${outDir}/e003_task5.mp4`,
            container: 'mp4',
            videoCodec: 'h264',
            audioCodec: 'aac',
            width: 1280,
            height: 720,
            crf: 24,
            preferHardwareAccel: false
          }
        ];

        const startRes = await window.ffpgx.batch.start({
          mode: 'batch-convert',
          specs,
          concurrency: 3
        });
        if (!startRes.ok) throw new Error(startRes.error.message);
        const batchId = startRes.data.batchId;

        // Wait briefly for task5 (or any running healthy item) and cancel task5 live
        await new Promise((r) => setTimeout(r, 150));
        await window.ffpgx.batch.cancelItem({ batchId, itemId: 'e003_5' });

        const waitTerminal = async () => {
          const deadline = Date.now() + 60000;
          while (Date.now() < deadline) {
            const stateRes = await window.ffpgx.batch.getState(batchId);
            if (stateRes.ok && stateRes.data && stateRes.data.status !== 'running' && stateRes.data.status !== 'idle') {
              return stateRes.data;
            }
            await new Promise((r) => setTimeout(r, 100));
          }
          throw new Error('Timed out waiting for E-003 batch');
        };

        const firstPass = await waitTerminal();

        // Retry cancelled/failed items
        const retryRes = await window.ffpgx.batch.retryFailed(batchId);
        if (!retryRes.ok) throw new Error(retryRes.error.message);
        const secondPass = await waitTerminal();

        return { firstPass, secondPass, updateCount: updates.length, maxSeen: latestState?.completedCount };
      } finally {
        unsub();
      }
    }, E003_OUT_DIR);

    console.log('[E-003 First Pass]', JSON.stringify({
      status: e003Result.firstPass.status,
      completed: e003Result.firstPass.completedCount,
      failed: e003Result.firstPass.failedCount,
      cancelled: e003Result.firstPass.cancelledCount
    }));
    assert.equal(e003Result.firstPass.status, 'partial_failed');
    assert.equal(e003Result.firstPass.completedCount, 3);
    assert.equal(e003Result.firstPass.failedCount, 1);
    assert.equal(e003Result.firstPass.cancelledCount, 1);
    assert.ok(e003Result.firstPass.items.find((i) => i.id === 'e003_3')?.error?.message?.length > 0);

    console.log('[E-003 Retry Pass]', JSON.stringify({
      status: e003Result.secondPass.status,
      completed: e003Result.secondPass.completedCount,
      failed: e003Result.secondPass.failedCount,
      cancelled: e003Result.secondPass.cancelledCount
    }));
    assert.equal(e003Result.secondPass.completedCount, 4, 'Retried task must complete');
    assert.equal(e003Result.secondPass.failedCount, 1, 'Corrupt task stays isolated');

    for (const okOut of ['e003_task1.mp4', 'e003_task2.mp4', 'e003_task4.mp4', 'e003_task5.mp4']) {
      const p = await ffprobeFile(join(E003_OUT_DIR, okOut));
      assert.equal(p.videoCodec, 'h264');
      assert.equal(p.width, 1280);
    }

    // Immediate E-003 zombie check right after E-003 completion + retry (before project reopen visuals)
    const e003StrayFfmpeg = await listActiveFfmpegProcesses();
    assert.equal(
      e003StrayFfmpeg.length,
      0,
      `Found leftover E-003 ffmpeg processes immediately after batch: ${e003StrayFfmpeg.join('; ')}`
    );

    // 5. PROJECT PERSISTENCE (.ffpgx) & MISSING ASSET RELINK
    await nav.getByRole('button', { name: '视频编辑' }).click();
    await page.waitForTimeout(200);

    const tempRelocateSrc = join(PROJECT_TMP_DIR, 'sample_relocate.mp4');
    await copyFile('/tmp/ffpgxui-fixtures/sample_1080p.mp4', tempRelocateSrc);

    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, [tempRelocateSrc]);
    await page.getByRole('button', { name: /导入素材/ }).click();
    await assetDrawer.getByText('sample_relocate.mp4').waitFor({ timeout: 10000 });

    // Rename project
    await page.locator('header button[title="点击重命名项目"]').click();
    await page.getByRole('textbox', { name: '项目名称', exact: true }).fill('M3实机工程验收');
    await page.getByRole('button', { name: '确认项目名称', exact: true }).click();
    await page.waitForTimeout(150);

    // Save .ffpgx
    const ffpgxPath = join(PROJECT_TMP_DIR, 'm3_acceptance.ffpgx');
    await electronApp.evaluate(({ dialog }, savePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
    }, ffpgxPath);
    await page.locator('header').getByRole('button', { name: '保存工程' }).click();
    await page.waitForTimeout(400);
    const savedProjectJson = JSON.parse(await readFile(ffpgxPath, 'utf-8'));
    assert.equal(savedProjectJson.schemaVersion, 1);
    assert.equal(savedProjectJson.name, 'M3实机工程验收');

    // Simulate moved/missing asset by deleting tempRelocateSrc
    await rm(tempRelocateSrc, { force: true });

    // Reopen .ffpgx -> trigger MissingAssetsModal
    await electronApp.evaluate(({ dialog }, openPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [openPath] });
    }, ffpgxPath);
    await page.locator('header').getByRole('button', { name: '打开工程' }).click();

    const relinkDialog = page.getByRole('dialog', { name: '定位缺失素材' });
    await relinkDialog.waitFor({ state: 'visible', timeout: 5000 });
    await relinkDialog.getByText('工程中有 1 个素材路径已移动或缺失').waitFor();
    await relinkDialog.getByText('sample_relocate.mp4', { exact: true }).waitFor();
    await assertNoLayoutOverflow(page, 'm3-missing-assets-modal');

    const relinkShot = join(ARTIFACT_DIR, 'm3_relink_1440x900.png');
    await page.screenshot({ path: relinkShot });
    console.log('[Screenshot Saved]', relinkShot);

    // Relink missing asset back to sample_1080p.mp4
    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, ['/tmp/ffpgxui-fixtures/sample_1080p.mp4']);
    await relinkDialog.getByRole('button', { name: '重新定位', exact: true }).click();
    await relinkDialog.getByRole('button', { name: '确认恢复工程', exact: true }).waitFor({ timeout: 5000 });
    await relinkDialog.getByRole('button', { name: '确认恢复工程', exact: true }).click();

    await relinkDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator('header').getByText('M3实机工程验收', { exact: true }).waitFor({ timeout: 5000 });
    await assetDrawer.getByText('sample_1080p.mp4', { exact: true }).first().waitFor({ timeout: 5000 });

    // 6. Final hygiene checks: zero temp files, zero orphan ffmpeg, zero source fixture edits, zero console/page errors
    for (const dir of [AUDIO_OUT_DIR, ADV_OUT_DIR, FRAME_OUT_DIR, BATCH_OUT_DIR, BATCH_EDIT_OUT_DIR, E003_OUT_DIR]) {
      const leftovers = await listTempArtifactsRecursive(dir);
      assert.equal(leftovers.length, 0, `Leftover temp/log files in ${dir}: ${leftovers.join(', ')}`);
    }

    // Allow background fetchMediaVisuals from project restore to settle, then verify zero ffmpeg & zero temp artifacts
    const strayFfmpeg = await waitForZeroFfmpegProcesses(8000);
    assert.equal(strayFfmpeg.length, 0, `Found leftover ffmpeg processes: ${strayFfmpeg.join('; ')}`);

    for (const snap of fixtureSnapshots) {
      const after = await stat(snap.path);
      assert.equal(after.size, snap.size, `Source fixture size modified: ${snap.path}`);
      assert.equal(after.mtimeMs, snap.mtimeMs, `Source fixture mtime modified: ${snap.path}`);
    }

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log('ALL M3 E2E ACCEPTANCE CHECKS PASSED!');
  } finally {
    await electronApp.close().catch(() => undefined);
    for (const dir of [
      USER_DATA_DIR,
      AUDIO_OUT_DIR,
      ADV_OUT_DIR,
      FRAME_OUT_DIR,
      BATCH_OUT_DIR,
      BATCH_EDIT_OUT_DIR,
      E003_OUT_DIR,
      PROJECT_TMP_DIR
    ]) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

run().catch((err) => {
  console.error('M3 E2E ACCEPTANCE FAILED:', err);
  process.exit(1);
});
