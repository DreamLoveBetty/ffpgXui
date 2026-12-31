import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CookieSessionManager,
  formatNetscapeCookies,
  hasPlatformAuthCookies,
  hasPlatformGuestCookies
} from '@main/download/cookieSessionManager';
import {
  DownloadBinaryResolver,
  parseJsRuntimeVersion,
  parseYtDlpVersion
} from '@main/download/downloadBinaryResolver';
import { translateDownloadError } from '@main/download/downloadErrorTranslator';
import {
  buildYtDlpDownloadArgs,
  DownloadManager,
  parseYtDlpProgressLine
} from '@main/download/downloadManager';
import { DownloadStore } from '@main/download/downloadStore';
import { detectImageExtension } from '@main/download/downloadThumbnailCache';
import {
  detectPlatformFromExtractor,
  detectPlatformFromUrl,
  extractUrlsFromText,
  normalizePlatformUrl,
  resolveSiteNameFromExtractor,
  resolveSiteNameFromUrl,
  sanitizeSiteFolderName
} from '@main/download/platformDetector';
import { DEFAULT_APP_SETTINGS, type AppSettings, type YtDlpUpdateProgress } from '@shared/types';

describe('Online Download Engine (platformDetector, errorTranslator, cookies, resolver, manager)', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-download-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('extracts URLs from mixed Chinese share text and detects core platforms plus generic sites', () => {
    const mixedInput = [
      '78 某博主发布了一篇小红书笔记，快来看吧！ 😆 http://xhslink.com/a/abcDEF123，复制本条信息打开【小红书】App',
      '【绝美风景4K】 https://b23.tv/BV1xx411c7m9！',
      'Check this clip: https://x.com/example_user/status/1900000000000000001.',
      'https://youtu.be/dQw4w9WgXcQ?si=test',
      '3.89 复制打开抖音，看看【测试作品】 https://v.douyin.com/iRNB56K/复制此链接',
      'https://vm.tiktok.com/ZM6abc123/',
      'https://www.pornhub.com/view_video.php?viewkey=ph64000001',
      'https://www.xvideos.com/video12345/demo_clip',
      'https://xhamster.com/videos/demo-clip-xh1234',
      'https://example-video.tv/watch/999',
      'http://localhost:3000/local-test',
      'ftp://files.example.com/video.mp4'
    ].join('\n');

    const urls = extractUrlsFromText(mixedInput);
    expect(urls).toEqual([
      'http://xhslink.com/a/abcDEF123',
      'https://b23.tv/BV1xx411c7m9',
      'https://x.com/example_user/status/1900000000000000001',
      'https://youtu.be/dQw4w9WgXcQ?si=test',
      'https://v.douyin.com/iRNB56K/',
      'https://vm.tiktok.com/ZM6abc123/',
      'https://www.pornhub.com/view_video.php?viewkey=ph64000001',
      'https://www.xvideos.com/video12345/demo_clip',
      'https://xhamster.com/videos/demo-clip-xh1234',
      'https://example-video.tv/watch/999',
      'http://localhost:3000/local-test'
    ]);

    expect(detectPlatformFromUrl(urls[0])).toBe('xiaohongshu');
    expect(detectPlatformFromUrl(urls[1])).toBe('bilibili');
    expect(detectPlatformFromUrl(urls[2])).toBe('x');
    expect(detectPlatformFromUrl(urls[3])).toBe('youtube');
    expect(detectPlatformFromUrl(urls[4])).toBe('douyin');
    expect(detectPlatformFromUrl(urls[5])).toBe('tiktok');
    expect(detectPlatformFromUrl(urls[6])).toBe('other');
    expect(detectPlatformFromUrl(urls[7])).toBe('other');
    expect(detectPlatformFromUrl(urls[8])).toBe('other');
    expect(detectPlatformFromUrl(urls[9])).toBe('other');
    expect(detectPlatformFromUrl(urls[10])).toBeNull();
    expect(detectPlatformFromUrl('ftp://files.example.com/video.mp4')).toBeNull();

    // Douyin URL normalizations (modal_id & iesdouyin share page)
    expect(
      normalizePlatformUrl(
        'https://www.douyin.com/jingxuan?modal_id=7412345678901234567&extra=1',
        'douyin'
      )
    ).toBe('https://www.douyin.com/video/7412345678901234567');
    expect(
      normalizePlatformUrl(
        'https://www.iesdouyin.com/share/video/7412345678901234567/?region=CN',
        'douyin'
      )
    ).toBe('https://www.douyin.com/video/7412345678901234567');

    // Site name resolution & folder sanitization for generic channel
    expect(resolveSiteNameFromUrl('https://www.pornhub.com/view_video.php?viewkey=1')).toBe(
      'PornHub'
    );
    expect(resolveSiteNameFromUrl('https://www.xvideos.com/video123/demo')).toBe('XVideos');
    expect(resolveSiteNameFromUrl('https://ge.xhamster.com/videos/demo')).toBe('XHamster');
    expect(resolveSiteNameFromUrl('https://www.xnxx.com/video-123/demo')).toBe('XNXX');
    expect(resolveSiteNameFromUrl('https://example-video.tv/watch/999')).toBe('ExampleVideo');
    expect(sanitizeSiteFolderName('../CON')).toBe('Other');
    expect(resolveSiteNameFromExtractor('PornHub')).toBe('PornHub');
    expect(resolveSiteNameFromExtractor('XVideos:quickies')).toBe('XVideos');
    expect(resolveSiteNameFromExtractor('XHamsterEmbed')).toBe('XHamster');
    expect(resolveSiteNameFromExtractor('generic')).toBeNull();

    expect(detectPlatformFromExtractor('YoutubeTab')).toBe('youtube');
    expect(detectPlatformFromExtractor('Twitter')).toBe('x');
    expect(detectPlatformFromExtractor('BiliBiliBangumi')).toBe('bilibili');
    expect(detectPlatformFromExtractor('XiaoHongShu')).toBe('xiaohongshu');
    expect(detectPlatformFromExtractor('Douyin')).toBe('douyin');
    expect(detectPlatformFromExtractor('TikTok')).toBe('tiktok');
    expect(detectPlatformFromExtractor('vm.tiktok')).toBe('tiktok');
    expect(detectPlatformFromExtractor('PornHub')).toBeNull();
  });

  it('classifies auth-required errors vs network/JS-runtime errors accurately including Douyin, TikTok, and siteName', () => {
    const ytBot = translateDownloadError(
      "ERROR: [youtube] xyz: Sign in to confirm you're not a bot.",
      'youtube',
      false
    );
    expect(ytBot.requiresAuth).toBe(true);
    expect(ytBot.error.code).toBe('DOWNLOAD_AUTH_REQUIRED');

    const xNsfw = translateDownloadError(
      'ERROR: [twitter] 123: NSFW tweet requires login',
      'x',
      false
    );
    expect(xNsfw.requiresAuth).toBe(true);
    expect(xNsfw.error.code).toBe('DOWNLOAD_AUTH_REQUIRED');

    const xhsBlocked = translateDownloadError(
      'ERROR: [XiaoHongShu] 6411cf99: Unable to extract initial state',
      'xiaohongshu',
      false
    );
    expect(xhsBlocked.requiresAuth).toBe(true);
    expect(xhsBlocked.error.suggestion).toContain('xsec_token');

    const douyinFreshCookies = translateDownloadError(
      'ERROR: [Douyin] 74123: Fresh cookies (not necessarily logged in) are needed',
      'douyin',
      false
    );
    expect(douyinFreshCookies.requiresAuth).toBe(true);
    expect(douyinFreshCookies.error.code).toBe('DOWNLOAD_AUTH_REQUIRED');
    expect(douyinFreshCookies.error.suggestion).toContain('登录 抖音 并重试');

    const tiktokBlocked = translateDownloadError(
      'ERROR: [TikTok] 74123: Your IP address is blocked from accessing this post',
      'tiktok',
      false
    );
    expect(tiktokBlocked.requiresAuth).toBe(true);
    expect(tiktokBlocked.error.code).toBe('DOWNLOAD_AUTH_REQUIRED');

    const siteNetworkErr = translateDownloadError(
      'ERROR: Unable to download webpage: <urlopen error timed out>',
      'other',
      false,
      'PornHub'
    );
    expect(siteNetworkErr.requiresAuth).toBe(false);
    expect(siteNetworkErr.error.code).toBe('DOWNLOAD_NETWORK_ERROR');
    expect(siteNetworkErr.error.message).toContain('PornHub');

    const proxyErr = translateDownloadError(
      'ERROR: Unable to download webpage: <urlopen error timed out>',
      'youtube',
      false
    );
    expect(proxyErr.requiresAuth).toBe(false);
    expect(proxyErr.error.code).toBe('DOWNLOAD_NETWORK_ERROR');
  });

  it('formats Netscape cookies.txt and enforces guest-first when platform is unauthenticated', async () => {
    const root = await makeTempDir();
    const formatted = formatNetscapeCookies([
      {
        domain: '.bilibili.com',
        path: '/',
        secure: true,
        httpOnly: true,
        expirationDate: 1900000000,
        name: 'SESSDATA',
        value: 'secret_sess_123'
      }
    ]);
    expect(formatted).toContain('# Netscape HTTP Cookie File');
    expect(formatted).toContain('#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t1900000000\tSESSDATA\tsecret_sess_123');
    expect(
      hasPlatformAuthCookies('bilibili', [
        { name: 'SESSDATA', domain: '.bilibili.com', value: 'abc' }
      ])
    ).toBe(true);
    expect(
      hasPlatformAuthCookies('x', [{ name: 'SESSDATA', domain: '.bilibili.com', value: 'abc' }])
    ).toBe(false);
    expect(
      hasPlatformGuestCookies('douyin', [
        { name: 'ttwid', domain: '.douyin.com', value: 'fresh_ttwid_value' }
      ])
    ).toBe(true);
    expect(
      hasPlatformGuestCookies('douyin', [{ name: 'other', domain: '.douyin.com', value: 'abc' }])
    ).toBe(false);

    const cookieManager = new CookieSessionManager({
      configDir: join(root, 'config'),
      cacheDir: join(root, 'cache')
    });
    await cookieManager.load();

    // Guest-first: unauthenticated platform returns null so yt-dlp runs without --cookies
    expect(await cookieManager.exportCookiesForTask('bilibili')).toBeNull();

    // Import cookies.txt manually -> now returns path
    const manualFile = join(root, 'bili-cookies.txt');
    await writeFile(manualFile, formatted, 'utf8');
    const state = await cookieManager.importCookiesFile('bilibili', manualFile);
    expect(state.loggedIn).toBe(true);
    expect(state.authSource).toBe('cookies-file');
    expect(await cookieManager.exportCookiesForTask('bilibili')).toBe(manualFile);
    expect(await cookieManager.exportCookiesForTask('youtube')).toBeNull();

    // Logout clears state back to guest mode
    const loggedOut = await cookieManager.logoutPlatform('bilibili');
    expect(loggedOut.loggedIn).toBe(false);
    expect(await cookieManager.exportCookiesForTask('bilibili')).toBeNull();
  });

  it('resolves yt-dlp & JS runtime in strict priority (custom > user-updated > bundled > path)', async () => {
    const root = await makeTempDir();
    const userDataDir = join(root, 'userData');
    const appRootDir = join(root, 'appRoot');
    const targetSub = `${process.platform}-${process.arch}`;
    const ytName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
    const denoName = process.platform === 'win32' ? 'deno.exe' : 'deno';

    const bundledDir = join(appRootDir, 'resources', 'bin', targetSub);
    const updatedDir = join(userDataDir, 'bin', targetSub);
    const customDir = join(root, 'custom');
    await Promise.all([
      mkdir(bundledDir, { recursive: true }),
      mkdir(updatedDir, { recursive: true }),
      mkdir(customDir, { recursive: true })
    ]);

    await writeFile(join(bundledDir, ytName), '#!/bin/sh\necho "2026.01.01"\n', 'utf8');
    await writeFile(join(bundledDir, denoName), '#!/bin/sh\necho "deno 2.2.0"\n', 'utf8');
    await writeFile(join(updatedDir, ytName), '#!/bin/sh\necho "2026.02.15"\n', 'utf8');
    await writeFile(join(customDir, ytName), '#!/bin/sh\necho "2026.03.20"\n', 'utf8');

    if (process.platform !== 'win32') {
      await chmod(join(bundledDir, ytName), 0o755);
      await chmod(join(bundledDir, denoName), 0o755);
      await chmod(join(updatedDir, ytName), 0o755);
      await chmod(join(customDir, ytName), 0o755);
    }

    const resolver = new DownloadBinaryResolver({
      userDataDir,
      isPackaged: false,
      appRootPath: appRootDir,
      pathEnv: '',
      extraPathDirs: []
    });

    // 1. Custom wins over user-updated & bundled
    const customStatus = await resolver.resolve({
      customYtDlpPath: join(customDir, ytName),
      ffmpegPath: '/fake/ffmpeg'
    });
    expect(customStatus.resolved).toBe(true);
    expect(customStatus.ytDlpSource).toBe('custom');
    expect(customStatus.ytDlpVersion).toBe('2026.03.20');
    expect(customStatus.jsRuntimeKind).toBe('deno');
    expect(customStatus.jsRuntimeSource).toBe('bundled');

    // 2. Without custom, user-updated wins over bundled
    const updatedStatus = await resolver.resolve({ forceRefresh: true });
    expect(updatedStatus.ytDlpSource).toBe('user-updated');
    expect(updatedStatus.ytDlpVersion).toBe('2026.02.15');

    expect(parseYtDlpVersion('2026.01.31\n')).toBe('2026.01.31');
    expect(parseJsRuntimeVersion('deno 2.3.1 (release)')).toEqual({
      kind: 'deno',
      version: '2.3.1'
    });
  });

  it('builds yt-dlp CLI arguments and parses progress lines properly', () => {
    const args = buildYtDlpDownloadArgs({
      url: 'https://www.youtube.com/watch?v=abc123',
      outputDir: '/tmp/downloads/YouTube',
      qualityPreset: '1080p',
      downloadSubtitles: true,
      ffmpegPath: '/app/bin/ffmpeg',
      jsRuntimeKind: 'deno',
      jsRuntimePath: '/app/bin/deno',
      proxyMode: 'custom',
      proxyUrl: 'http://127.0.0.1:7890',
      cookiesFilePath: null
    });

    expect(args).toContain('--ffmpeg-location');
    expect(args).toContain('/app/bin');
    expect(args).toContain('--js-runtimes');
    expect(args).toContain('deno:/app/bin/deno');
    expect(args).toContain('--proxy');
    expect(args).toContain('http://127.0.0.1:7890');
    expect(args).toContain('--no-simulate');
    expect(args).toContain('--newline');
    expect(args).toContain('--progress');
    expect(args).toContain('postprocess:FFPGX_POSTPROCESS:%(progress.status)s|%(progress.postprocessor)s');
    expect(args).not.toContain('--cookies');
    expect(args).toContain('--embed-subs');

    const parsed = parseYtDlpProgressLine(
      'FFPGX_PROGRESS: 64.5%|64500000|100000000|NA|8.20MiB/s|00:04'
    );
    expect(parsed).toEqual({
      percent: 64.5,
      downloadedBytes: 64500000,
      totalBytes: 100000000,
      speedText: '8.20MiB/s',
      etaText: '00:04'
    });

    // Filters dirty initial metrics ("Unknown B/s", "Unknown", "N/A", "~N/A") and computes byte % fallback
    expect(
      parseYtDlpProgressLine('FFPGX_PROGRESS:  0.4%|1024|245760|NA| Unknown B/s|Unknown')
    ).toEqual({
      percent: 0.4,
      downloadedBytes: 1024,
      totalBytes: 245760
    });
    expect(
      parseYtDlpProgressLine('FFPGX_PROGRESS:NA|250000|NA|1000000|N/A|~N/A')
    ).toEqual({
      percent: 25,
      downloadedBytes: 250000,
      totalBytes: 1000000
    });
  });

  it('tracks multi-stream monotonic progress, filters Unknown metrics, and transitions to merging on stderr FFPGX_POSTPROCESS', async () => {
    if (process.platform === 'win32') return;

    const root = await makeTempDir();
    const userDataDir = join(root, 'userData');
    const downloadsRoot = join(root, 'Downloads');
    const mockBinDir = join(root, 'mock-bin');
    await mkdir(mockBinDir, { recursive: true });

    const mockYtDlpPath = join(mockBinDir, 'yt-dlp');
    const mockScript = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2026.01.31');
  process.exit(0);
}
const outIdx = args.indexOf('-o');
const outTemplate = outIdx >= 0 ? args[outIdx + 1] : '';
const outDir = path.dirname(outTemplate);
fs.mkdirSync(outDir, { recursive: true });
const finalFile = path.join(outDir, 'dual_stream.mp4');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  console.log('FFPGX_META_EXTRACTOR:Youtube');
  console.log('FFPGX_META_TITLE:双流进度测试视频');
  console.log('FFPGX_META_HEIGHT:1080');

  // Stream 1 (video): 0% -> 45% -> byte-computed 90% -> 100%, starting with Unknown metrics
  console.log('FFPGX_PROGRESS:  0.5%|500|100000|NA| Unknown B/s|Unknown');
  await sleep(120);
  console.log('FFPGX_PROGRESS: 45.0%|45000|100000|NA|2.50MiB/s|00:02');
  await sleep(120);
  console.log('FFPGX_PROGRESS:NA|90000|NA|NA|2.80MiB/s|00:01');
  await sleep(120);
  console.log('FFPGX_PROGRESS:100.0%|100000|100000|NA|3.00MiB/s|00:00');
  await sleep(120);

  // Stream 2 (audio): resets to 0% -> 100%, must NOT reset task.progress to 0
  console.log('FFPGX_PROGRESS:  2.0%|200|10000|NA|1.10MiB/s|00:01');
  await sleep(120);
  console.log('FFPGX_PROGRESS:100.0%|10000|10000|NA|1.40MiB/s|00:00');
  await sleep(120);

  // Postprocess arrives on stderr
  console.error('FFPGX_POSTPROCESS:started|Merger');
  await sleep(80);
  console.error('FFPGX_POSTPROCESS:finished|Merger');
  fs.writeFileSync(finalFile, 'merged-mp4');
  console.log('FFPGX_FINAL_PATH:' + finalFile);
  process.exit(0);
})();
`;
    await writeFile(mockYtDlpPath, mockScript, 'utf8');
    await chmod(mockYtDlpPath, 0o755);

    const settings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      customYtDlpPath: mockYtDlpPath,
      defaultDownloadDir: downloadsRoot,
      downloadConcurrency: 1,
      downloadSubfolderByPlatform: true
    };

    const resolver = new DownloadBinaryResolver({
      userDataDir,
      isPackaged: false,
      appRootPath: root,
      pathEnv: '',
      extraPathDirs: []
    });
    const cookieManager = new CookieSessionManager({
      configDir: join(userDataDir, 'config'),
      cacheDir: join(userDataDir, 'cache')
    });
    const downloadStore = new DownloadStore({ configDir: join(userDataDir, 'config') });

    const observed: Array<{
      status: string;
      progress: number;
      speedText?: string;
      etaText?: string;
      notice?: string;
    }> = [];

    const manager = new DownloadManager({
      binaryResolver: resolver,
      cookieManager,
      downloadStore,
      getSettings: async () => settings,
      getFfmpegPath: async () => '/fake/bin/ffmpeg',
      onProgress: (payload) => {
        if (payload.updatedTask) {
          observed.push({
            status: payload.updatedTask.status,
            progress: payload.updatedTask.progress,
            speedText: payload.updatedTask.speedText,
            etaText: payload.updatedTask.etaText,
            notice: payload.updatedTask.notice
          });
        }
      }
    });

    const [task] = await manager.enqueueDownloads({
      rawInput: 'https://www.youtube.com/watch?v=dualstream',
      qualityPreset: '1080p'
    });

    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      return tasks.find((t) => t.id === task.id)?.status === 'completed';
    });

    const firstDownloading = observed.find((e) => e.status === 'downloading');
    expect(firstDownloading).toBeDefined();
    expect(firstDownloading?.progress).toBe(0.5);
    expect(firstDownloading?.speedText).toBeUndefined();
    expect(firstDownloading?.etaText).toBeUndefined();

    expect(observed.some((e) => e.speedText && /unknown/i.test(e.speedText))).toBe(false);
    expect(observed.some((e) => e.etaText && /unknown/i.test(e.etaText))).toBe(false);
    expect(observed.some((e) => e.progress === 45)).toBe(true);
    expect(observed.some((e) => e.progress === 90)).toBe(true);
    expect(observed.some((e) => e.notice === '正在下载伴音轨...')).toBe(true);

    const mergingEvt = observed.find((e) => e.status === 'merging');
    expect(mergingEvt).toBeDefined();
    expect(mergingEvt!.progress).toBeGreaterThanOrEqual(95);

    // Monotonic progress check across the whole lifecycle
    for (let i = 1; i < observed.length; i += 1) {
      expect(observed[i].progress).toBeGreaterThanOrEqual(observed[i - 1].progress);
    }

    const finalTask = (await manager.listTasks()).tasks.find((t) => t.id === task.id)!;
    expect(finalTask.status).toBe('completed');
    expect(finalTask.progress).toBe(100);
    expect(finalTask.outputPath).toBe(join(downloadsRoot, 'YouTube', 'dual_stream.mp4'));
  });

  it('executes guest-first public download, triggers auth_required on private post, and retries with cookies', async () => {
    if (process.platform === 'win32') return;

    const root = await makeTempDir();
    const userDataDir = join(root, 'userData');
    const downloadsRoot = join(root, 'Downloads');
    const mockBinDir = join(root, 'mock-bin');
    await mkdir(mockBinDir, { recursive: true });

    const mockYtDlpPath = join(mockBinDir, 'yt-dlp');
    const argsLogPath = join(root, 'invocations.log');

    // Mock yt-dlp binary supporting:
    // - `--version`
    // - `--dump-single-json` (Bilibili guest -> 480p maxHeight)
    // - public YouTube video -> succeeds without cookies, prints progress & final path
    // - private X video -> fails with NSFW/login required unless `--cookies` is passed
    const mockScript = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2026.01.31');
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(argsLogPath)}, JSON.stringify(args) + '\\n');
const hasCookies = args.includes('--cookies');
const url = args[args.length - 1] || '';

if (args.includes('--dump-single-json')) {
  console.log(JSON.stringify({
    extractor_key: 'BiliBili',
    title: 'B站公开测试视频',
    uploader: '测试UP主',
    duration: 120,
    thumbnail: 'https://i0.hdslb.com/test.jpg',
    formats: hasCookies
      ? [{ format_id: '80', height: 1080, fps: 60, ext: 'mp4', vcodec: 'avc1' }]
      : [{ format_id: '32', height: 480, fps: 30, ext: 'mp4', vcodec: 'avc1' }]
  }));
  process.exit(0);
}

if (url.includes('x.com') && !hasCookies) {
  console.error('ERROR: [twitter] 999: NSFW tweet requires login');
  process.exit(1);
}

const outIdx = args.indexOf('-o');
const outTemplate = outIdx >= 0 ? args[outIdx + 1] : '';
const outDir = path.dirname(outTemplate);
fs.mkdirSync(outDir, { recursive: true });
const finalFile = path.join(outDir, url.includes('x.com') ? 'private_x.mp4' : 'public_yt.mp4');
fs.writeFileSync(finalFile, 'fake-mp4-data');

console.log('FFPGX_META_EXTRACTOR:' + (url.includes('x.com') ? 'Twitter' : 'Youtube'));
console.log('FFPGX_META_TITLE:' + (url.includes('x.com') ? '受限 X 视频' : '公开 YouTube 视频'));
console.log('FFPGX_META_AUTHOR:Tester');
console.log('FFPGX_META_DURATION:42');
console.log('FFPGX_META_HEIGHT:1080');
console.log('FFPGX_PROGRESS: 50.0%|500|1000|NA|1.2MiB/s|00:01');
console.log('[Merger] Merging formats into "' + finalFile + '"');
console.log('FFPGX_FINAL_PATH:' + finalFile);
process.exit(0);
`;
    await writeFile(mockYtDlpPath, mockScript, 'utf8');
    await chmod(mockYtDlpPath, 0o755);

    const settings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      customYtDlpPath: mockYtDlpPath,
      defaultDownloadDir: downloadsRoot,
      downloadConcurrency: 2,
      downloadSubfolderByPlatform: true
    };

    const resolver = new DownloadBinaryResolver({
      userDataDir,
      isPackaged: false,
      appRootPath: root,
      pathEnv: '',
      extraPathDirs: []
    });
    const cookieManager = new CookieSessionManager({
      configDir: join(userDataDir, 'config'),
      cacheDir: join(userDataDir, 'cache')
    });
    const downloadStore = new DownloadStore({ configDir: join(userDataDir, 'config') });

    const manager = new DownloadManager({
      binaryResolver: resolver,
      cookieManager,
      downloadStore,
      getSettings: async () => settings,
      getFfmpegPath: async () => '/fake/bin/ffmpeg'
    });

    // 1. Bilibili guest probe -> detects 480p cap and sets needsLoginForHd = true
    const biliProbe = await manager.probeUrl('https://www.bilibili.com/video/BV1xx411c7m9');
    expect(biliProbe.platform).toBe('bilibili');
    expect(biliProbe.usedAuth).toBe(false);
    expect(biliProbe.needsLoginForHd).toBe(true);
    expect(biliProbe.formats[0]?.requiresLogin).toBe(true);

    // 2. Public YouTube download -> succeeds in guest-first mode inside YouTube/ subfolder
    const [ytTask] = await manager.enqueueDownloads({
      rawInput: 'https://www.youtube.com/watch?v=pub123',
      qualityPreset: '1080p'
    });
    expect(ytTask.platform).toBe('youtube');
    expect(ytTask.outputDir).toBe(join(downloadsRoot, 'YouTube'));

    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      return tasks.find((t) => t.id === ytTask.id)?.status === 'completed';
    });

    const ytFinal = (await manager.listTasks()).tasks.find((t) => t.id === ytTask.id)!;
    expect(ytFinal.usedAuth).toBe(false);
    expect(ytFinal.title).toBe('公开 YouTube 视频');
    expect(ytFinal.outputPath).toBe(join(downloadsRoot, 'YouTube', 'public_yt.mp4'));

    // 3. Private X post -> fails guest attempt with auth_required
    const [xTask] = await manager.enqueueDownloads({
      rawInput: 'https://x.com/private/status/999',
      qualityPreset: 'best'
    });
    expect(xTask.outputDir).toBe(join(downloadsRoot, 'X'));

    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      return tasks.find((t) => t.id === xTask.id)?.status === 'auth_required';
    });

    // Import X cookies & retry -> passes --cookies and succeeds!
    const xCookiesPath = join(root, 'x-cookies.txt');
    await writeFile(
      xCookiesPath,
      formatNetscapeCookies([
        { domain: '.x.com', path: '/', secure: true, name: 'auth_token', value: 'tok_999' }
      ]),
      'utf8'
    );
    await cookieManager.importCookiesFile('x', xCookiesPath);
    await manager.retryTask(xTask.id);

    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      return tasks.find((t) => t.id === xTask.id)?.status === 'completed';
    });

    const xFinal = (await manager.listTasks()).tasks.find((t) => t.id === xTask.id)!;
    expect(xFinal.usedAuth).toBe(true);
    expect(xFinal.outputPath).toBe(join(downloadsRoot, 'X', 'private_x.mp4'));

    // Verify invocation log confirms guest-first YouTube had NO --cookies, while retried X DID
    const logLines = (await readFile(argsLogPath, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as string[]);
    const ytInvocation = logLines.find((argv) => argv.includes('https://www.youtube.com/watch?v=pub123'));
    expect(ytInvocation).toBeDefined();
    expect(ytInvocation).not.toContain('--cookies');

    const xAuthedInvocation = logLines.find(
      (argv) => argv.includes('https://x.com/private/status/999') && argv.includes('--cookies')
    );
    expect(xAuthedInvocation).toBeDefined();
  });

  it('validates image magic bytes and rejects non-image cover responses', () => {
    expect(detectImageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('.jpg');
    expect(detectImageExtension(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      '.png'
    );
    expect(
      detectImageExtension(Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]))
    ).toBe('.webp');
    expect(detectImageExtension(Buffer.from('GIF89a'))).toBe('.gif');
    expect(detectImageExtension(Buffer.from('<html>403 Forbidden</html>'))).toBeNull();
    expect(detectImageExtension(Buffer.alloc(0))).toBeNull();
  });

  it('caches download covers locally, falls back to local video frames, self-heals legacy tasks, and cleans up on removeTask', async () => {
    if (process.platform === 'win32') return;

    const root = await makeTempDir();
    const userDataDir = join(root, 'userData');
    const downloadsRoot = join(root, 'Downloads');
    const thumbCacheDir = join(root, 'cache', 'thumbnails', 'downloads');
    const mockBinDir = join(root, 'mock-bin');
    await mkdir(mockBinDir, { recursive: true });

    const mockYtDlpPath = join(mockBinDir, 'yt-dlp');
    const mockScript = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2026.01.31');
  process.exit(0);
}
const outIdx = args.indexOf('-o');
const outTemplate = outIdx >= 0 ? args[outIdx + 1] : '';
const outDir = path.dirname(outTemplate);
fs.mkdirSync(outDir, { recursive: true });
const url = args[args.length - 1] || '';
const isXhs = url.includes('xiaohongshu');
const finalFile = path.join(outDir, isXhs ? 'xhs_clip.mp4' : 'x_clip.mp4');
fs.writeFileSync(finalFile, 'fake-mp4-video');
console.log('FFPGX_META_EXTRACTOR:' + (isXhs ? 'XiaoHongShu' : 'Twitter'));
console.log('FFPGX_META_TITLE:' + (isXhs ? '小红书视频' : 'X 视频'));
console.log('FFPGX_META_THUMB:' + (isXhs ? 'http://sns-webpic-qc.xhscdn.com/expired/cover.jpg' : 'https://pbs.twimg.com/valid.jpg'));
console.log('FFPGX_FINAL_PATH:' + finalFile);
process.exit(0);
`;
    await writeFile(mockYtDlpPath, mockScript, 'utf8');
    await chmod(mockYtDlpPath, 0o755);

    const settings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      customYtDlpPath: mockYtDlpPath,
      defaultDownloadDir: downloadsRoot,
      downloadConcurrency: 1,
      downloadSubfolderByPlatform: true
    };

    const legacyVideoPath = join(downloadsRoot, 'Xiaohongshu', 'legacy_xhs.mp4');
    await mkdir(join(downloadsRoot, 'Xiaohongshu'), { recursive: true });
    await writeFile(legacyVideoPath, 'legacy-mp4-video');

    const downloadStore = new DownloadStore({ configDir: join(userDataDir, 'config') });
    await downloadStore.saveAll([
      {
        id: 'dl_legacy_xhs',
        platform: 'xiaohongshu',
        sourceUrl: 'https://www.xiaohongshu.com/discovery/item/legacy1',
        normalizedUrl: 'https://www.xiaohongshu.com/discovery/item/legacy1',
        title: '历史小红书记录',
        qualityPreset: 'best',
        audioOnly: false,
        downloadSubtitles: false,
        thumbnailUrl: 'http://sns-webpic-qc.xhscdn.com/202612102202/expired/old.jpg',
        outputDir: join(downloadsRoot, 'Xiaohongshu'),
        outputPath: legacyVideoPath,
        status: 'completed',
        progress: 100,
        usedAuth: false,
        createdAt: '2026-12-10T10:00:00Z',
        updatedAt: '2026-12-10T10:00:10Z',
        completedAt: '2026-12-10T10:00:10Z'
      }
    ]);

    const resolver = new DownloadBinaryResolver({
      userDataDir,
      isPackaged: false,
      appRootPath: root,
      pathEnv: '',
      extraPathDirs: []
    });
    const cookieManager = new CookieSessionManager({
      configDir: join(userDataDir, 'config'),
      cacheDir: join(userDataDir, 'cache')
    });

    const manager = new DownloadManager({
      binaryResolver: resolver,
      cookieManager,
      downloadStore,
      getSettings: async () => settings,
      getFfmpegPath: async () => '/fake/bin/ffmpeg',
      thumbnailCacheDir: thumbCacheDir,
      fetchRemoteThumbnail: async ({ url, cacheDir, fileStem }) => {
        if (url.includes('expired')) {
          return null;
        }
        await mkdir(cacheDir, { recursive: true });
        const dest = join(cacheDir, `${fileStem}.jpg`);
        await writeFile(dest, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
        return dest;
      },
      extractLocalVideoCover: async (_videoPath, outputPath) => {
        await mkdir(thumbCacheDir, { recursive: true });
        await writeFile(outputPath, Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]));
        return outputPath;
      },
      resolveLocalFileUrl: (filePath) =>
        `http://127.0.0.1:45678/stream/fake?path=${encodeURIComponent(filePath)}&token=demo`
    });

    // 1. Auto-backfill legacy record with expired remote URL using local FFmpeg fallback
    await manager.listTasks();
    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      const legacy = tasks.find((t) => t.id === 'dl_legacy_xhs');
      return Boolean(legacy?.thumbnailPath && legacy.thumbnailUrl?.startsWith('http://127.0.0.1:45678/stream/'));
    });

    // 2. Live download with valid remote cover -> caches remote cover locally
    const [xTask] = await manager.enqueueDownloads({
      rawInput: 'https://x.com/test/status/1',
      qualityPreset: 'best'
    });
    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      return tasks.find((t) => t.id === xTask.id)?.status === 'completed';
    });
    const xDone = (await manager.listTasks()).tasks.find((t) => t.id === xTask.id)!;
    expect(xDone.thumbnailPath).toBe(join(thumbCacheDir, `task_${xTask.id}.jpg`));
    expect(xDone.thumbnailUrl).toContain('http://127.0.0.1:45678/stream/');

    // 3. Live download with expired remote cover -> falls back to local video frame
    const [xhsTask] = await manager.enqueueDownloads({
      rawInput: 'https://www.xiaohongshu.com/discovery/item/live2',
      qualityPreset: 'best'
    });
    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      return tasks.find((t) => t.id === xhsTask.id)?.status === 'completed';
    });
    const xhsDone = (await manager.listTasks()).tasks.find((t) => t.id === xhsTask.id)!;
    expect(xhsDone.thumbnailPath).toBe(join(thumbCacheDir, `task_${xhsTask.id}_frame.jpg`));
    expect(xhsDone.thumbnailUrl).toContain('http://127.0.0.1:45678/stream/');

    // 4. Persisted JSON must NEVER contain ephemeral 127.0.0.1 session stream URLs
    const persistedRaw = await readFile(downloadStore.getFilePath(), 'utf8');
    expect(persistedRaw).not.toContain('http://127.0.0.1:45678');

    // 5. Removing a task deletes its cached cover thumbnail cleanly
    await access(xDone.thumbnailPath!);
    await manager.removeTask(xTask.id);
    await expect(access(xDone.thumbnailPath!)).rejects.toThrow();
  });

  it('routes Douyin, TikTok, and generic sites (PornHub/XVideos/XHamster) into site-named subfolders and reconciles extractor folder', async () => {
    if (process.platform === 'win32') return;

    const root = await makeTempDir();
    const userDataDir = join(root, 'userData');
    const downloadsRoot = join(root, 'Downloads');
    const mockBinDir = join(root, 'mock-bin');
    await mkdir(mockBinDir, { recursive: true });

    const mockYtDlpPath = join(mockBinDir, 'yt-dlp');
    const mockScript = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2026.12.06');
  process.exit(0);
}
const outIdx = args.indexOf('-o');
const outTemplate = outIdx >= 0 ? args[outIdx + 1] : '';
const outDir = path.dirname(outTemplate);
fs.mkdirSync(outDir, { recursive: true });
const url = args[args.length - 1] || '';

let extractor = 'generic';
let fileName = 'generic.mp4';
let title = 'Generic Video';
if (url.includes('douyin.com')) {
  extractor = 'Douyin';
  fileName = 'douyin_clip.mp4';
  title = '抖音测试视频';
} else if (url.includes('tiktok.com')) {
  extractor = 'TikTok';
  fileName = 'tiktok_clip.mp4';
  title = 'TikTok Test';
} else if (url.includes('pornhub.com') || url.includes('mirror-link.example')) {
  extractor = 'PornHub';
  fileName = url.includes('mirror-link.example') ? 'mirror_ph.mp4' : 'ph_clip.mp4';
  title = 'PornHub Demo';
} else if (url.includes('xvideos.com')) {
  extractor = 'XVideos';
  fileName = 'xv_clip.mp4';
  title = 'XVideos Demo';
} else if (url.includes('xhamster.com')) {
  extractor = 'XHamster';
  fileName = 'xh_clip.mp4';
  title = 'XHamster Demo';
}

const finalFile = path.join(outDir, fileName);
fs.writeFileSync(finalFile, 'fake-mp4-data');
console.log('FFPGX_META_EXTRACTOR:' + extractor);
console.log('FFPGX_META_TITLE:' + title);
console.log('FFPGX_META_HEIGHT:1080');
console.log('FFPGX_PROGRESS:100.0%|1000|1000|NA|5.00MiB/s|00:00');
console.log('FFPGX_FINAL_PATH:' + finalFile);
process.exit(0);
`;
    await writeFile(mockYtDlpPath, mockScript, 'utf8');
    await chmod(mockYtDlpPath, 0o755);

    const settings: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      customYtDlpPath: mockYtDlpPath,
      defaultDownloadDir: downloadsRoot,
      downloadConcurrency: 2,
      downloadSubfolderByPlatform: true
    };

    const resolver = new DownloadBinaryResolver({
      userDataDir,
      isPackaged: false,
      appRootPath: root,
      pathEnv: '',
      extraPathDirs: []
    });
    const cookieManager = new CookieSessionManager({
      configDir: join(userDataDir, 'config'),
      cacheDir: join(userDataDir, 'cache')
    });
    const downloadStore = new DownloadStore({ configDir: join(userDataDir, 'config') });

    const manager = new DownloadManager({
      binaryResolver: resolver,
      cookieManager,
      downloadStore,
      getSettings: async () => settings,
      getFfmpegPath: async () => '/fake/bin/ffmpeg'
    });

    const created = await manager.enqueueDownloads({
      rawInput: [
        'https://www.douyin.com/jingxuan?modal_id=7412345678901234567',
        'https://vm.tiktok.com/ZM6abc123/',
        'https://www.pornhub.com/view_video.php?viewkey=ph64000001',
        'https://www.xvideos.com/video12345/demo',
        'https://xhamster.com/videos/demo-xh1',
        'https://mirror-link.example/watch/abc'
      ].join('\n'),
      qualityPreset: 'best'
    });

    expect(created).toHaveLength(6);
    expect(created[0]?.normalizedUrl).toBe('https://www.douyin.com/video/7412345678901234567');

    await waitUntil(async () => {
      const { tasks } = await manager.listTasks();
      return created.every((c) => tasks.find((t) => t.id === c.id)?.status === 'completed');
    });

    const allTasks = (await manager.listTasks()).tasks;
    const byId = new Map(allTasks.map((t) => [t.id, t]));

    expect(byId.get(created[0]!.id)?.outputPath).toBe(join(downloadsRoot, 'Douyin', 'douyin_clip.mp4'));
    expect(byId.get(created[1]!.id)?.outputPath).toBe(join(downloadsRoot, 'TikTok', 'tiktok_clip.mp4'));
    expect(byId.get(created[2]!.id)?.outputPath).toBe(join(downloadsRoot, 'PornHub', 'ph_clip.mp4'));
    expect(byId.get(created[3]!.id)?.outputPath).toBe(join(downloadsRoot, 'XVideos', 'xv_clip.mp4'));
    expect(byId.get(created[4]!.id)?.outputPath).toBe(join(downloadsRoot, 'XHamster', 'xh_clip.mp4'));

    // Mirror/short link whose URL originally resolved to MirrorLink gets moved to PornHub/ via extractor reconciliation
    const reconciled = byId.get(created[5]!.id)!;
    expect(reconciled.siteName).toBe('PornHub');
    expect(reconciled.outputDir).toBe(join(downloadsRoot, 'PornHub'));
    expect(reconciled.outputPath).toBe(join(downloadsRoot, 'PornHub', 'mirror_ph.mp4'));
    await access(reconciled.outputPath!);
  });

  it('does not cache missing yt-dlp failure state and supports multi-range update + local SHA256 skip', async () => {
    if (process.platform === 'win32') return;

    const root = await makeTempDir();
    const userDataDir = join(root, 'userData');
    const appRootDir = join(root, 'appRoot');
    const targetSub = `${process.platform}-${process.arch}`;
    const bundledDir = join(appRootDir, 'resources', 'bin', targetSub);
    const bundledYtPath = join(bundledDir, 'yt-dlp');

    const resolver = new DownloadBinaryResolver({
      userDataDir,
      isPackaged: true,
      resourcesPath: join(appRootDir, 'resources'),
      appRootPath: appRootDir,
      pathEnv: '',
      extraPathDirs: []
    });

    // 1. Initial missing binary must NOT poison subsequent resolve({ forceRefresh: false })
    const initialMissing = await resolver.resolve();
    expect(initialMissing.resolved).toBe(false);

    await mkdir(bundledDir, { recursive: true });
    await writeFile(bundledYtPath, '#!/bin/sh\necho "2026.01.01"\n', 'utf8');
    await chmod(bundledYtPath, 0o755);

    const recovered = await resolver.resolve({ forceRefresh: false });
    expect(recovered.resolved).toBe(true);
    expect(recovered.ytDlpVersion).toBe('2026.01.01');

    // 2. Build a >2.2 MB mock yt-dlp executable for multi-range 206 HTTP update test
    const header = '#!/bin/sh\necho "2026.12.99"\n';
    const padding = '#'.repeat(2_300_000);
    const binaryPayload = Buffer.from(`${header}${padding}`, 'utf8');
    const payloadSha = createHash('sha256').update(binaryPayload).digest('hex').toLowerCase();
    const assetName = process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp';
    const checksumText = `${payloadSha}  ${assetName}\n`;

    let binaryRequests = 0;
    const rangeHeaders: string[] = [];

    const server = createServer((req, res) => {
      if (req.url === '/SHA2-256SUMS') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(checksumText);
        return;
      }
      if (req.url === `/${assetName}`) {
        binaryRequests += 1;
        const rangeHeader = req.headers.range;
        if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
          rangeHeaders.push(rangeHeader);
          const [startRaw, endRaw] = rangeHeader.replace('bytes=', '').split('-');
          const start = Number.parseInt(startRaw || '0', 10);
          const end = endRaw ? Number.parseInt(endRaw, 10) : binaryPayload.length - 1;
          const clampedEnd = Math.min(binaryPayload.length - 1, end);
          const slice = binaryPayload.subarray(start, clampedEnd + 1);
          res.writeHead(206, {
            'Content-Type': 'application/octet-stream',
            'Content-Range': `bytes ${start}-${clampedEnd}/${binaryPayload.length}`,
            'Content-Length': String(slice.length)
          });
          res.end(slice);
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(binaryPayload.length)
        });
        res.end(binaryPayload);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => resolveListen());
    });

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const baseUrlOverride = `http://127.0.0.1:${port}`;
      const phases: YtDlpUpdateProgress['phase'][] = [];

      const updated = await resolver.updateYtDlp({
        channel: 'stable',
        proxyMode: 'direct',
        baseUrlOverride,
        onProgress: (evt) => phases.push(evt.phase)
      });

      expect(updated.resolved).toBe(true);
      expect(updated.ytDlpSource).toBe('user-updated');
      expect(updated.ytDlpVersion).toBe('2026.12.99');
      expect(updated.alreadyUpToDate).toBe(false);
      // 1 probe request (bytes=0-0) + 6 parallel range chunks = 7 range requests
      expect(rangeHeaders).toContain('bytes=0-0');
      expect(rangeHeaders.length).toBeGreaterThanOrEqual(7);
      expect(phases).toContain('checking');
      expect(phases).toContain('downloading');
      expect(phases).toContain('verifying');
      expect(phases[phases.length - 1]).toBe('completed');

      // 3. Running updateYtDlp again when local binary matches SHA-256 skips binary download completely
      const countBeforeSecondRun = binaryRequests;
      const secondPhases: YtDlpUpdateProgress['phase'][] = [];
      const upToDate = await resolver.updateYtDlp({
        channel: 'stable',
        proxyMode: 'direct',
        baseUrlOverride,
        onProgress: (evt) => secondPhases.push(evt.phase)
      });

      expect(upToDate.alreadyUpToDate).toBe(true);
      expect(upToDate.ytDlpVersion).toBe('2026.12.99');
      expect(binaryRequests).toBe(countBeforeSecondRun);
      expect(secondPhases).toEqual(['checking', 'up-to-date']);
    } finally {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    }
  });

  it('passes --user-agent to yt-dlp only when an explicit session userAgent is supplied', () => {
    const withoutUa = buildYtDlpDownloadArgs({
      url: 'https://example.com/video/1',
      outputDir: '/tmp/out',
      qualityPreset: 'best',
      proxyMode: 'direct',
      cookiesFilePath: '/tmp/cookies.txt'
    });
    expect(withoutUa).not.toContain('--user-agent');

    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/156.0.8078.129 Safari/537.36';
    const withUa = buildYtDlpDownloadArgs({
      url: 'https://example.com/video/1',
      outputDir: '/tmp/out',
      qualityPreset: 'best',
      proxyMode: 'direct',
      cookiesFilePath: '/tmp/cookies.txt',
      userAgent: ua
    });
    const uaFlagIdx = withUa.indexOf('--user-agent');
    expect(uaFlagIdx).toBeGreaterThan(-1);
    expect(withUa[uaFlagIdx + 1]).toBe(ua);
  });
});

async function waitUntil(predicate: () => Promise<boolean>, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}
