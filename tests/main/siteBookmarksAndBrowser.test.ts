import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  normalizeLooseUrlInput,
  resolveSiteGroupingFromUrl
} from '../../src/main/download/platformDetector';
import {
  extractHtmlPageMetadata,
  SiteBookmarkManager
} from '../../src/main/download/siteBookmarkManager';
import {
  buildElectronProxyConfig,
  decideWindowOpenAction
} from '../../src/main/download/inlineBrowserManager';
import {
  applyGlobalUserAgentFallback,
  buildChromiumClientHints,
  buildChromiumSecChUa,
  installConsistentClientHintsOnSession,
  sanitizeBrowserUserAgent
} from '../../src/main/download/browserHeaders';

describe('Site Bookmarks & Inline Browser', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('normalizes bare domains and groups multi-subdomain / short-link URLs into unified site folders', () => {
    expect(normalizeLooseUrlInput('pornhub.com')).toEqual(['https://pornhub.com/']);
    expect(normalizeLooseUrlInput('bilibili.com/video/BV1xx411c7m9')).toEqual([
      'https://bilibili.com/video/BV1xx411c7m9'
    ]);
    expect(normalizeLooseUrlInput('localhost:3000')).toEqual([]);

    const ytA = resolveSiteGroupingFromUrl('https://youtu.be/dQw4w9WgXcQ');
    const ytB = resolveSiteGroupingFromUrl('https://www.youtube.com/watch?v=abc123');
    expect(ytA?.siteKey).toBe('youtube.com');
    expect(ytB?.siteKey).toBe('youtube.com');

    const biliA = resolveSiteGroupingFromUrl('https://b23.tv/BV1xx411c7m9');
    const biliB = resolveSiteGroupingFromUrl('https://m.bilibili.com/video/BV1xx411c7m9');
    expect(biliA?.siteKey).toBe('bilibili.com');
    expect(biliB?.siteKey).toBe('bilibili.com');

    const xA = resolveSiteGroupingFromUrl('https://twitter.com/user/status/123');
    const xB = resolveSiteGroupingFromUrl('https://x.com/user/status/456');
    expect(xA?.siteKey).toBe('x.com');
    expect(xB?.siteKey).toBe('x.com');

    const dyA = resolveSiteGroupingFromUrl('https://v.douyin.com/iRNB56K/');
    const dyB = resolveSiteGroupingFromUrl('https://www.iesdouyin.com/share/video/7412345678901234567/');
    expect(dyA?.siteKey).toBe('douyin.com');
    expect(dyB?.siteKey).toBe('douyin.com');

    const xhs = resolveSiteGroupingFromUrl('https://xhslink.com/a/test123');
    const tt = resolveSiteGroupingFromUrl('https://vm.tiktok.com/ZM6abc123/');
    expect(xhs?.siteKey).toBe('xiaohongshu.com');
    expect(tt?.siteKey).toBe('tiktok.com');

    // Adult / generic multi-subdomain sites unify into one folder per site
    const phA = resolveSiteGroupingFromUrl('https://www.pornhub.com/view_video.php?viewkey=ph1');
    const phB = resolveSiteGroupingFromUrl('https://cn.pornhub.com/view_video.php?viewkey=ph2');
    expect(phA?.siteKey).toBe('pornhub.com');
    expect(phB?.siteKey).toBe('pornhub.com');
    expect(phA?.badgeText).toBe('PHUB');

    const xvA = resolveSiteGroupingFromUrl('https://www.xvideos.com/video123/a');
    const xvB = resolveSiteGroupingFromUrl('https://xvideos3.com/video456/b');
    expect(xvA?.siteKey).toBe('xvideos.com');
    expect(xvB?.siteKey).toBe('xvideos.com');

    const xhA = resolveSiteGroupingFromUrl('https://zh.xhamster.com/videos/a-1');
    const xhB = resolveSiteGroupingFromUrl('https://xhaccess.com/videos/b-2');
    expect(xhA?.siteKey).toBe('xhamster.com');
    expect(xhB?.siteKey).toBe('xhamster.com');

    const vimeoA = resolveSiteGroupingFromUrl('https://vimeo.com/12345');
    const vimeoB = resolveSiteGroupingFromUrl('https://player.vimeo.com/video/67890');
    expect(vimeoA?.siteKey).toBe('vimeo.com');
    expect(vimeoB?.siteKey).toBe('vimeo.com');

    const coUk = resolveSiteGroupingFromUrl('https://clips.bbc.co.uk/watch/99');
    expect(coUk?.siteKey).toBe('bbc.co.uk');
  });

  it('groups multiple video pages of the same site into one folder, preserves independent cover cache, and persists reloads', async () => {
    const rootDir = await makeTempDir('ffpgx-bookmarks-');
    const configDir = join(rootDir, 'config');
    const coverCacheDir = join(rootDir, 'cache', 'bookmark-covers');
    const sourceCover = join(rootDir, 'task_cover.jpg');
    await writeFile(sourceCover, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const manager = new SiteBookmarkManager({
      configDir,
      coverCacheDir,
      resolveLocalFileUrl: (p) => `http://127.0.0.1:45555/stream?path=${encodeURIComponent(p)}`,
      fetchPageMetadata: async () => null
    });

    const first = await manager.addBookmark({
      rawInput: 'https://www.pornhub.com/view_video.php?viewkey=ph1',
      title: 'Clip One',
      author: 'CreatorA',
      durationSec: 185,
      resolution: '1080P',
      sourceThumbnailPath: sourceCover
    });
    expect(first.createdFolder).toBe(true);
    expect(first.snapshot.folders).toHaveLength(1);
    expect(first.folder.siteKey).toBe('pornhub.com');
    expect(first.folder.pages).toHaveLength(1);
    expect(first.page?.thumbnailPath).toBeDefined();
    expect(first.page?.thumbnailPath).not.toBe(sourceCover);
    expect(first.page?.thumbnailUrl).toContain('http://127.0.0.1:45555/stream?path=');

    // Deleting original download task thumbnail does NOT break bookmark cover copy
    await rm(sourceCover, { force: true });
    expect(existsSync(first.page!.thumbnailPath!)).toBe(true);

    // Second video page on a different subdomain (`cn.pornhub.com`) lands in the exact same folder
    const second = await manager.addBookmark({
      rawInput: 'https://cn.pornhub.com/view_video.php?viewkey=ph2',
      title: 'Clip Two'
    });
    expect(second.createdFolder).toBe(false);
    expect(second.snapshot.folders).toHaveLength(1);
    expect(second.folder.pages).toHaveLength(2);
    expect(second.folder.pages[0]?.title).toBe('Clip Two');

    // Re-adding the same normalized URL deduplicates instead of creating a 3rd entry
    const dedup = await manager.addBookmark({
      rawInput: 'https://www.pornhub.com/view_video.php?viewkey=ph1#t=30',
      title: 'Clip One Updated'
    });
    expect(dedup.folder.pages).toHaveLength(2);
    expect(dedup.folder.pages[0]?.title).toBe('Clip One Updated');

    // Rename folder, mute another site prompt, and verify persistence on a brand new instance
    await manager.renameFolder({ siteKey: 'pornhub.com', siteName: 'PH 收藏夹' });
    await manager.mutePrompt('vimeo.com');

    const reloaded = new SiteBookmarkManager({
      configDir,
      coverCacheDir,
      resolveLocalFileUrl: (p) => `http://127.0.0.1:49999/stream?path=${encodeURIComponent(p)}`,
      fetchPageMetadata: async () => null
    });
    const snapshot = await reloaded.getSnapshot();
    expect(snapshot.folders).toHaveLength(1);
    expect(snapshot.folders[0]?.siteName).toBe('PH 收藏夹');
    expect(snapshot.folders[0]?.pages).toHaveLength(2);
    expect(snapshot.mutedPromptSiteKeys).toContain('vimeo.com');

    // Removing page & folder cleans up cached bookmark covers
    const savedCoverPath = first.page!.thumbnailPath!;
    await reloaded.removeFolder('pornhub.com');
    expect(existsSync(savedCoverPath)).toBe(false);
    expect((await reloaded.getSnapshot()).folders).toHaveLength(0);
  });

  it('extracts HTML og:title / og:image metadata and enforces inline browser proxy & popup rules', () => {
    const meta = extractHtmlPageMetadata(
      '<html><head><title>Fallback</title><meta property="og:title" content="Demo &amp; Video"><meta property="og:image" content="/covers/hero.jpg"></head></html>',
      'https://vimeo.com/12345'
    );
    expect(meta).toEqual({
      title: 'Demo & Video',
      ogImageUrl: 'https://vimeo.com/covers/hero.jpg'
    });

    expect(buildElectronProxyConfig('direct')).toEqual({ mode: 'direct' });
    expect(buildElectronProxyConfig('system')).toEqual({ mode: 'system' });
    expect(buildElectronProxyConfig('custom', 'http://127.0.0.1:7897')).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'http://127.0.0.1:7897'
    });

    // Same-site target="_blank" links (e.g. Bilibili or PornHub video cards) navigate in-place
    expect(
      decideWindowOpenAction(
        'https://www.bilibili.com/',
        'https://www.bilibili.com/video/BV1xx411c7m9'
      )
    ).toBe('navigate-in-place');
    expect(
      decideWindowOpenAction(
        'https://www.pornhub.com/',
        'https://cn.pornhub.com/view_video.php?viewkey=ph999'
      )
    ).toBe('navigate-in-place');
    // OAuth popups navigate in-place
    expect(
      decideWindowOpenAction(
        'https://www.youtube.com/',
        'https://accounts.google.com/ServiceLogin'
      )
    ).toBe('navigate-in-place');
    // Third-party ad domains are blocked
    expect(
      decideWindowOpenAction(
        'https://www.pornhub.com/view_video.php?viewkey=ph1',
        'https://promo-ads-tracker.example/click'
      )
    ).toBe('block-ad');
    expect(decideWindowOpenAction('https://vimeo.com/', 'about:blank')).toBe('block');
  });

  it('sanitizes Electron UA globally and keeps HTTPS Sec-CH-UA Client Hints consistent across document navigations, fetches, and reloads', () => {
    const rawElectronUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ffpgxui/0.1.7 Chrome/156.0.8078.129 Electron/45.6.2 Safari/537.36';
    const expectedCleanUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36';

    expect(sanitizeBrowserUserAgent(rawElectronUa)).toBe(expectedCleanUa);

    const mockApp = { userAgentFallback: rawElectronUa };
    expect(applyGlobalUserAgentFallback(mockApp)).toBe(expectedCleanUa);
    expect(mockApp.userAgentFallback).toBe(expectedCleanUa);

    // Matches Blink's deterministic Chromium 156 grease brand list & OS platform
    expect(buildChromiumSecChUa('156.0.8078.129')).toBe('"Not:A-Brand";v="8", "Chromium";v="156"');
    expect(buildChromiumClientHints({ chromeVersion: '156.0.8078.129', platform: 'darwin' })).toEqual({
      secChUa: '"Not:A-Brand";v="8", "Chromium";v="156"',
      secChUaMobile: '?0',
      secChUaPlatform: '"macOS"'
    });
    expect(buildChromiumClientHints({ chromeVersion: '156.0.8078.129', platform: 'win32' })).toEqual({
      secChUa: '"Not:A-Brand";v="8", "Chromium";v="156"',
      secChUaMobile: '?0',
      secChUaPlatform: '"Windows"'
    });

    let currentUa = rawElectronUa;
    let listenerRegistrations = 0;
    let activeListener:
      | ((
          details: { requestHeaders: Record<string, string> },
          cb: (res: { requestHeaders?: Record<string, string> }) => void
        ) => void)
      | null = null;

    const mockSession = {
      getUserAgent: () => currentUa,
      setUserAgent: (ua: string) => {
        currentUa = ua;
      },
      webRequest: {
        onBeforeSendHeaders: (
          _filter: { urls: string[] },
          listener: (
            details: { requestHeaders: Record<string, string> },
            cb: (res: { requestHeaders?: Record<string, string> }) => void
          ) => void
        ) => {
          listenerRegistrations += 1;
          activeListener = listener;
        }
      }
    };

    // Idempotent installation on the same session
    expect(
      installConsistentClientHintsOnSession(mockSession, {
        chromeVersion: '156.0.8078.129',
        platform: 'darwin'
      })
    ).toBe(expectedCleanUa);
    expect(installConsistentClientHintsOnSession(mockSession)).toBe(expectedCleanUa);
    expect(listenerRegistrations).toBe(1);
    expect(currentUa).toBe(expectedCleanUa);
    expect(activeListener).not.toBeNull();

    // 1. Top-level HTTPS navigation/reload missing Sec-CH-UA* receives exact Blink Client Hints
    let docHeaders: Record<string, string> | undefined;
    activeListener!(
      { requestHeaders: { 'User-Agent': expectedCleanUa } },
      (res) => {
        docHeaders = res.requestHeaders;
      }
    );
    expect(docHeaders?.['Sec-CH-UA']).toBe('"Not:A-Brand";v="8", "Chromium";v="156"');
    expect(docHeaders?.['Sec-CH-UA-Mobile']).toBe('?0');
    expect(docHeaders?.['Sec-CH-UA-Platform']).toBe('"macOS"');

    // 2. Blink subresource fetch carrying native Sec-CH-UA self-calibrates cached hints
    activeListener!(
      {
        requestHeaders: {
          'sec-ch-ua': '"Not)A;Brand";v="99", "Chromium";v="157"',
          'sec-ch-ua-mobile': '?0',
          'sec-ch-ua-platform': '"macOS"'
        }
      },
      () => undefined
    );

    let reloadHeaders: Record<string, string> | undefined;
    activeListener!(
      { requestHeaders: { 'User-Agent': expectedCleanUa } },
      (res) => {
        reloadHeaders = res.requestHeaders;
      }
    );
    expect(reloadHeaders?.['Sec-CH-UA']).toBe('"Not)A;Brand";v="99", "Chromium";v="157"');
  });
});
