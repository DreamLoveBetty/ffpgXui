import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, constants, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = '/Users/huangjiahui/Projects/ffpgXui';
const RELEASE_DIR = join(PROJECT_ROOT, 'release');
const ARTIFACT_DIR =
  '/Users/huangjiahui/.gemini/antigravity/brain/12043b04-783b-425c-a574-6f77b92f5f80';

const FIXTURES = [
  '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
  '/tmp/ffpgxui-fixtures/sample_hevc.mkv'
];

const RUN_TS = Date.now();
const TMP_INSTALL_DIR = `/tmp/ffpgxui-m4-install-${RUN_TS}`;
const USER_DATA_DIR = `/tmp/ffpgxui-m4-userdata-${RUN_TS}`;
const FC_OUT_DIR = `/tmp/ffpgxui-m4-fc-${RUN_TS}`;
const BATCH_OUT_DIR = `/tmp/ffpgxui-m4-batch-${RUN_TS}`;
const INFO_JSON_PATH = `/tmp/ffpgxui-m4-info-${RUN_TS}/video_info.json`;

async function ffprobeWithBundled(ffprobeBin, filePath) {
  const { stdout } = await execFileAsync(ffprobeBin, [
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
  return {
    formatName: parsed.format?.format_name ?? null,
    durationSec: Number(parsed.format?.duration ?? 0),
    sizeBytes: Number(parsed.format?.size ?? 0),
    videoCodec: video?.codec_name ?? null,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    audioCodec: audio?.codec_name ?? null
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

async function dismissToastIfVisible(page) {
  const closeBtn = page.getByRole('button', { name: '关闭提示' });
  if (await closeBtn.count()) {
    await closeBtn.first().click().catch(() => undefined);
    await page.waitForTimeout(150);
  }
}

async function listTempArtifactsRecursive(dirPath) {
  const found = [];
  const entries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.name.startsWith('.ffpgx.') || entry.name.endsWith('.log')) {
      found.push(full);
    }
    if (entry.isDirectory()) {
      found.push(...(await listTempArtifactsRecursive(full)));
    }
  }
  return found;
}

async function waitForZeroFfmpegProcesses(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { stdout } = await execFileAsync('ps', ['-ax', '-o', 'pid=,ppid=,stat=,command=']);
    const active = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => {
        if (!line) return false;
        const parts = line.split(/\s+/);
        const cmd = parts[3] ?? '';
        return cmd === 'ffmpeg' || cmd.endsWith('/ffmpeg');
      });
    if (active.length === 0) return [];
    await new Promise((r) => setTimeout(r, 150));
  }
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
}

async function attachDmg(dmgPath) {
  const { stdout } = await execFileAsync('hdiutil', ['attach', '-nobrowse', '-readonly', dmgPath]);
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const cols = lines[i].split('\t').map((c) => c.trim());
    const mount = cols.find((c) => c.startsWith('/Volumes/'));
    if (mount) {
      return mount;
    }
  }
  throw new Error(`Failed to parse mount point from hdiutil attach output:\n${stdout}`);
}

async function detachDmg(mountPoint) {
  if (!mountPoint) return;
  try {
    await execFileAsync('hdiutil', ['detach', mountPoint]);
  } catch {
    await execFileAsync('hdiutil', ['detach', '-force', mountPoint]).catch(() => undefined);
  }
}

async function run() {
  for (const dir of [
    ARTIFACT_DIR,
    TMP_INSTALL_DIR,
    USER_DATA_DIR,
    FC_OUT_DIR,
    BATCH_OUT_DIR,
    join(INFO_JSON_PATH, '..')
  ]) {
    await mkdir(dir, { recursive: true });
  }

  const releaseFiles = await readdir(RELEASE_DIR);
  const dmgName = releaseFiles.find((f) => f.endsWith('.dmg') && f.includes('arm64'));
  assert.ok(dmgName, `Expected arm64 .dmg in ${RELEASE_DIR}, found: ${releaseFiles.join(', ')}`);
  const dmgPath = join(RELEASE_DIR, dmgName);
  const dmgStat = await stat(dmgPath);
  console.log(`[DMG Found] ${dmgPath} (${(dmgStat.size / (1024 * 1024)).toFixed(2)} MB)`);

  const fixtureSnapshots = await Promise.all(
    FIXTURES.map(async (f) => {
      const s = await stat(f);
      return { path: f, size: s.size, mtimeMs: s.mtimeMs };
    })
  );

  let mountPoint = null;
  let electronApp = null;
  const consoleErrors = [];
  const pageErrors = [];

  try {
    // 1. Mount DMG and copy ffpgXui.app via ditto into isolated /tmp install dir
    mountPoint = await attachDmg(dmgPath);
    console.log('[DMG Mounted]', mountPoint);

    const mountedApp = join(mountPoint, 'ffpgXui.app');
    await access(mountedApp, constants.F_OK);

    const copiedApp = join(TMP_INSTALL_DIR, 'ffpgXui.app');
    await execFileAsync('ditto', [mountedApp, copiedApp]);
    console.log('[App Copied]', copiedApp);

    // 2. Verify bundled static binaries and GPLv3 legal resources inside .app
    const bundledFfmpeg = join(copiedApp, 'Contents/Resources/bin/darwin-arm64/ffmpeg');
    const bundledFfprobe = join(copiedApp, 'Contents/Resources/bin/darwin-arm64/ffprobe');
    const bundledLicense = join(copiedApp, 'Contents/Resources/licenses/LICENSE');
    const bundledNotices = join(copiedApp, 'Contents/Resources/licenses/THIRD_PARTY_NOTICES.md');

    await access(bundledFfmpeg, constants.X_OK);
    await access(bundledFfprobe, constants.X_OK);
    const licStat = await stat(bundledLicense);
    const notStat = await stat(bundledNotices);
    assert.ok(licStat.size > 10_000, `Unexpected LICENSE size: ${licStat.size}`);
    assert.ok(notStat.size > 1_000, `Unexpected THIRD_PARTY_NOTICES size: ${notStat.size}`);
    console.log('[Bundled Resources OK]', {
      ffmpegBytes: (await stat(bundledFfmpeg)).size,
      ffprobeBytes: (await stat(bundledFfprobe)).size,
      licenseBytes: licStat.size,
      noticesBytes: notStat.size
    });

    // 3. Launch packaged app under minimal isolated PATH (no Homebrew / /usr/local)
    const isolatedEnv = { ...process.env, PATH: '/usr/bin:/bin' };
    delete isolatedEnv.FFMPEG_PATH;
    delete isolatedEnv.FFPROBE_PATH;

    const appExecutable = join(copiedApp, 'Contents/MacOS/ffpgXui');
    electronApp = await electron.launch({
      executablePath: appExecutable,
      args: [`--user-data-dir=${USER_DATA_DIR}`],
      env: isolatedEnv
    });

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

    // 4. Settings Modal: verify bundled source, .app paths, hardware accel, GPLv3 legal viewer
    await page.getByRole('button', { name: '打开设置' }).click();
    const settingsDialog = page.getByRole('dialog', { name: '引擎与偏好设置' });
    await settingsDialog.waitFor({ state: 'visible', timeout: 5000 });

    await settingsDialog.getByText('应用内置静态包').first().waitFor({ timeout: 5000 });
    const settingsText = await settingsDialog.innerText();
    assert.ok(
      settingsText.includes('.app/Contents/Resources/bin/darwin-arm64/ffmpeg'),
      `Expected bundled ffmpeg path in SettingsModal, got:\n${settingsText}`
    );
    assert.ok(
      settingsText.includes('.app/Contents/Resources/bin/darwin-arm64/ffprobe'),
      `Expected bundled ffprobe path in SettingsModal, got:\n${settingsText}`
    );
    assert.ok(
      settingsText.includes('VideoToolbox') || settingsText.includes('硬件加速'),
      `Expected hardware accel summary in SettingsModal, got:\n${settingsText}`
    );

    const legalToggleBtn = settingsDialog.getByRole('button', {
      name: /查看 GPLv3 协议与第三方声明/
    });
    await legalToggleBtn.click();
    assert.equal(await legalToggleBtn.getAttribute('aria-expanded'), 'true');
    await settingsDialog.getByText(/GNU GENERAL PUBLIC LICENSE/).waitFor({ timeout: 5000 });

    await settingsDialog.getByRole('tab', { name: /第三方开源声明/ }).click();
    await settingsDialog.getByText(/FFmpeg/).first().waitFor({ timeout: 5000 });

    // Switch back to GPLv3 LICENSE or keep legal viewer neatly scrolled so license + about show cleanly
    await settingsDialog.getByRole('tab', { name: /GPLv3 开源协议/ }).click();
    await settingsDialog.getByText(/GNU GENERAL PUBLIC LICENSE/).waitFor({ timeout: 5000 });
    await settingsDialog.locator('pre').scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await assertNoLayoutOverflow(page, 'm4-packaged-settings');

    const settingsShot = join(ARTIFACT_DIR, 'm4_packaged_settings_1440x900.png');
    await page.screenshot({ path: settingsShot });
    console.log('[Screenshot Saved]', settingsShot);

    await settingsDialog.getByRole('button', { name: '关闭设置' }).click();
    await settingsDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // 5. Offline media import + Video Info + JSON export
    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, FIXTURES);
    await page.getByRole('button', { name: /导入素材/ }).click();

    const assetDrawer = page.locator('aside[aria-label="素材库"]');
    await assetDrawer.getByText('sample_1080p.mp4').waitFor({ timeout: 15000 });
    await assetDrawer.getByText('sample_hevc.mkv').waitFor({ timeout: 15000 });

    const nav = page.locator('nav[aria-label="主功能导航"]');
    await nav.getByRole('button', { name: '视频信息' }).click();
    await page.getByText('1920×1080').first().waitFor({ timeout: 5000 });

    await electronApp.evaluate(({ dialog }, savePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath });
    }, INFO_JSON_PATH);
    await page.getByRole('button', { name: /导出 JSON/ }).click();
    await page.waitForTimeout(400);
    const infoJson = JSON.parse(await readFile(INFO_JSON_PATH, 'utf-8'));
    assert.ok(infoJson.format && Array.isArray(infoJson.streams) && infoJson.streams.length >= 2);
    console.log('[VideoInfo JSON Export OK]', INFO_JSON_PATH);

    // 6. Single Format Convert MP4 verified with bundled ffprobe
    await assetDrawer.getByText('sample_1080p.mp4').click();
    await nav.getByRole('button', { name: '格式转换' }).click();
    const fcPanel = page.locator('aside[aria-label="格式转换面板"]');
    await fcPanel.waitFor({ state: 'visible' });

    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, FC_OUT_DIR);
    await fcPanel.getByRole('button', { name: '选择目录' }).click();
    await page.waitForTimeout(200);

    await fcPanel.getByRole('button', { name: '开始格式转换' }).click();
    await fcPanel.getByText('导出已完成').waitFor({ timeout: 45000 });
    const fcOutPath = join(FC_OUT_DIR, 'sample_1080p_转换.mp4');
    const fcProbe = await ffprobeWithBundled(bundledFfprobe, fcOutPath);
    console.log('[Packaged Format Convert Probe]', JSON.stringify(fcProbe));
    assert.equal(fcProbe.videoCodec, 'h264');
    assert.equal(fcProbe.audioCodec, 'aac');
    assert.equal(fcProbe.width, 1920);
    assert.equal(fcProbe.height, 1080);
    assert.ok(fcProbe.durationSec > 3.5);

    // 7. Two-way concurrent Batch Format Convert verified with bundled ffprobe
    await nav.getByRole('button', { name: '批量处理' }).click();
    const batchSection = page.locator('section[aria-label="批量处理工作区"]');
    await batchSection.waitFor({ state: 'visible' });

    await electronApp.evaluate(({ dialog }, dirPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] });
    }, BATCH_OUT_DIR);
    await batchSection.getByRole('button', { name: '选择目录' }).click();
    await page.waitForTimeout(150);

    await electronApp.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    }, FIXTURES);
    await batchSection.getByRole('button', { name: '批量添加文件' }).click();
    await batchSection.getByText('待处理队列（2 个文件）').waitFor({ timeout: 10000 });

    await batchSection.getByLabel('批量输出分辨率').selectOption('720p');
    await batchSection.getByRole('slider', { name: '最大并发任务数' }).fill('2');
    await page.waitForTimeout(150);

    await batchSection.getByRole('button', { name: '启动批量队列 (2 项)' }).click();
    await batchSection.getByText('状态：全部已完成').waitFor({ timeout: 60000 });
    await batchSection.getByText('已完成 2/2').waitFor({ timeout: 5000 });

    for (const outName of ['sample_1080p_批量转换.mp4', 'sample_hevc_批量转换.mp4']) {
      const p = await ffprobeWithBundled(bundledFfprobe, join(BATCH_OUT_DIR, outName));
      console.log(`[Packaged Batch Out ${outName}]`, JSON.stringify(p));
      assert.equal(p.videoCodec, 'h264');
      assert.equal(p.audioCodec, 'aac');
      assert.equal(p.width, 1280);
      assert.equal(p.height, 720);
      assert.ok(p.durationSec > 3.5);
    }

    await dismissToastIfVisible(page);
    await assertNoLayoutOverflow(page, 'm4-packaged-offline-work');
    const workShot = join(ARTIFACT_DIR, 'm4_packaged_offline_work_1440x900.png');
    await page.screenshot({ path: workShot });
    console.log('[Screenshot Saved]', workShot);

    // 8. Final cleanliness assertions
    for (const dir of [FC_OUT_DIR, BATCH_OUT_DIR]) {
      const leftovers = await listTempArtifactsRecursive(dir);
      assert.equal(leftovers.length, 0, `Leftover temp files in ${dir}: ${leftovers.join(', ')}`);
    }

    for (const snap of fixtureSnapshots) {
      const after = await stat(snap.path);
      assert.equal(after.size, snap.size, `Source fixture size modified: ${snap.path}`);
      assert.equal(after.mtimeMs, snap.mtimeMs, `Source fixture mtime modified: ${snap.path}`);
    }

    const strayFfmpeg = await waitForZeroFfmpegProcesses(8000);
    assert.equal(strayFfmpeg.length, 0, `Found leftover ffmpeg processes: ${strayFfmpeg.join('; ')}`);

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);

    console.log('ALL M4 PACKAGED DMG ACCEPTANCE CHECKS PASSED!');
  } finally {
    if (electronApp) {
      await electronApp.close().catch(() => undefined);
    }
    await detachDmg(mountPoint);
    for (const dir of [
      TMP_INSTALL_DIR,
      USER_DATA_DIR,
      FC_OUT_DIR,
      BATCH_OUT_DIR,
      join(INFO_JSON_PATH, '..')
    ]) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

run().catch((err) => {
  console.error('M4 DMG ACCEPTANCE FAILED:', err);
  process.exit(1);
});
