import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import type {
  AddSiteBookmarkInput,
  AddSiteBookmarkResult,
  AppSettings,
  SiteBookmarkFolder,
  SiteBookmarkPage,
  SiteBookmarksSnapshot
} from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';
import { cacheRemoteThumbnail } from './downloadThumbnailCache';
import {
  fetchWithRetry,
  isElectronRuntime,
  resolveProxiedFetch
} from './electronProxyFetch';
import {
  normalizeLooseUrlInput,
  normalizePlatformUrl,
  resolveSiteGroupingFromUrl
} from './platformDetector';

const MAX_BOOKMARK_FOLDERS = 200;
const MAX_PAGES_PER_FOLDER = 300;
const HTML_META_TIMEOUT_MS = 6000;

export interface SiteBookmarkManagerOptions {
  configDir: string;
  coverCacheDir: string;
  getSettings?: () => Promise<AppSettings>;
  resolveLocalFileUrl?: (localFilePath: string) => string;
  fetchRemoteThumbnail?: typeof cacheRemoteThumbnail;
  fetchPageMetadata?: (
    url: string,
    settings?: AppSettings
  ) => Promise<{ title?: string; ogImageUrl?: string } | null>;
  onUpdated?: (snapshot: SiteBookmarksSnapshot) => void;
}

interface PersistedBookmarksFile {
  schemaVersion: 1;
  folders: SiteBookmarkFolder[];
  mutedPromptSiteKeys: string[];
}

function createEmptySnapshot(): SiteBookmarksSnapshot {
  return {
    folders: [],
    mutedPromptSiteKeys: []
  };
}

function canonicalizeBookmarkUrl(rawUrl: string, platformNormalized: string): string {
  try {
    const parsed = new URL(platformNormalized || rawUrl);
    parsed.hash = '';
    if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    }
    return parsed.toString();
  } catch {
    return (platformNormalized || rawUrl).trim();
  }
}

function isUrlHomePage(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search;
  } catch {
    return false;
  }
}

function buildFallbackPageTitle(siteName: string, url: string, isHomePage: boolean): string {
  if (isHomePage) {
    return `${siteName} 首页`;
  }
  try {
    const parsed = new URL(url);
    const decodedPath = decodeURIComponent(parsed.pathname).replace(/^\/+|\/+$/g, '');
    if (!decodedPath) {
      return `${siteName} 视频页`;
    }
    const shortPath = decodedPath.length > 42 ? `${decodedPath.slice(0, 42)}...` : decodedPath;
    return `${siteName} · ${shortPath}`;
  } catch {
    return `${siteName} 视频页`;
  }
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractHtmlPageMetadata(
  html: string,
  baseUrl: string
): { title?: string; ogImageUrl?: string } {
  const ogTitleMatch =
    html.match(
      /<meta[^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]+content=["']([^"']+)["']/i
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:title|twitter:title)["']/i
    );
  const titleTagMatch = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i);
  const rawTitle = ogTitleMatch?.[1] ?? titleTagMatch?.[1];
  const title = rawTitle ? decodeHtmlEntities(rawTitle).slice(0, 200) : undefined;

  const ogImgMatch =
    html.match(
      /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i
    );
  let ogImageUrl: string | undefined;
  if (ogImgMatch?.[1]) {
    try {
      const resolved = new URL(decodeHtmlEntities(ogImgMatch[1]), baseUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        ogImageUrl = resolved.toString();
      }
    } catch {
      // Ignore malformed og:image URL
    }
  }

  return {
    ...(title ? { title } : {}),
    ...(ogImageUrl ? { ogImageUrl } : {})
  };
}

async function defaultFetchPageMetadata(
  url: string,
  settings?: AppSettings
): Promise<{ title?: string; ogImageUrl?: string } | null> {
  if (!isElectronRuntime() && settings?.downloadProxyMode === 'custom' && settings.downloadProxyUrl?.trim()) {
    return null;
  }

  const fetchFn = await resolveProxiedFetch(
    settings?.downloadProxyMode ?? 'system',
    settings?.downloadProxyUrl
  );

  try {
    const response = await fetchWithRetry(
      fetchFn,
      url,
      () => ({
        redirect: 'follow',
        signal: AbortSignal.timeout(HTML_META_TIMEOUT_MS),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml'
        }
      }),
      { retries: 1, baseDelayMs: 300 }
    );
    if (!response.ok) return null;
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('text/html')) return null;
    const html = (await response.text()).slice(0, 120_000);
    const base = /^https?:\/\//i.test(response.url ?? '') ? response.url : url;
    return extractHtmlPageMetadata(html, base);
  } catch {
    return null;
  }
}

/**
 * Manages persisted "one folder per site" bookmarks (`site-bookmarks.json`) and
 * dedicated local bookmark cover images (`cache/bookmark-covers/`).
 */
export class SiteBookmarkManager {
  private readonly filePath: string;
  private readonly coverCacheDir: string;
  private readonly opts: SiteBookmarkManagerOptions;
  private snapshot: SiteBookmarksSnapshot = createEmptySnapshot();
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(options: SiteBookmarkManagerOptions) {
    this.opts = options;
    this.filePath = join(options.configDir, 'site-bookmarks.json');
    this.coverCacheDir = options.coverCacheDir;
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedBookmarksFile>;
      const folders = Array.isArray(parsed?.folders)
        ? parsed.folders.filter(
            (f): f is SiteBookmarkFolder =>
              Boolean(f && typeof f === 'object' && typeof f.siteKey === 'string' && Array.isArray(f.pages))
          )
        : [];
      const mutedPromptSiteKeys = Array.isArray(parsed?.mutedPromptSiteKeys)
        ? parsed.mutedPromptSiteKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)
        : [];
      this.snapshot = {
        folders,
        mutedPromptSiteKeys
      };
    } catch {
      this.snapshot = createEmptySnapshot();
    }
    this.loaded = true;
  }

  async getSnapshot(): Promise<SiteBookmarksSnapshot> {
    await this.ensureLoaded();
    return this.toPublicSnapshot();
  }

  async addBookmark(input: AddSiteBookmarkInput): Promise<AddSiteBookmarkResult> {
    await this.ensureLoaded();
    const urls = normalizeLooseUrlInput(input.rawInput);
    if (urls.length === 0) {
      throw createErrorInfo(
        'BOOKMARK_INVALID_URL',
        '未识别到有效的网址',
        '请输入或粘贴完整的站点地址或视频页面链接（例如 https://www.bilibili.com/... 或 pornhub.com）。'
      );
    }

    let lastFolder: SiteBookmarkFolder | null = null;
    let lastPage: SiteBookmarkPage | undefined;
    let createdAnyFolder = false;

    for (const rawUrl of urls) {
      const grouping = resolveSiteGroupingFromUrl(rawUrl);
      if (!grouping) {
        continue;
      }

      const platformNormalized = normalizePlatformUrl(rawUrl, grouping.platform);
      const normalizedUrl = canonicalizeBookmarkUrl(rawUrl, platformNormalized);
      const isHomePage = isUrlHomePage(normalizedUrl);
      const now = new Date().toISOString();

      let folder = this.snapshot.folders.find((f) => f.siteKey === grouping.siteKey);
      if (!folder) {
        createdAnyFolder = true;
        folder = {
          siteKey: grouping.siteKey,
          siteName: grouping.siteName,
          domain: grouping.domain,
          homeUrl: grouping.homeUrl,
          platform: grouping.platform,
          color: grouping.color,
          badgeText: grouping.badgeText,
          pages: [],
          createdAt: now,
          updatedAt: now
        };
        this.snapshot.folders = [folder, ...this.snapshot.folders].slice(0, MAX_BOOKMARK_FOLDERS);
        // If user explicitly bookmarked a previously muted site, unmute it.
        this.snapshot.mutedPromptSiteKeys = this.snapshot.mutedPromptSiteKeys.filter(
          (k) => k !== grouping.siteKey
        );
      } else {
        folder.updatedAt = now;
      }

      const suppliedTitle = input.title?.trim();
      const existingIdx = folder.pages.findIndex((p) => p.normalizedUrl === normalizedUrl);
      let page: SiteBookmarkPage;
      let needsTitleEnrichment = false;

      if (existingIdx >= 0) {
        const existing = folder.pages[existingIdx]!;
        page = {
          ...existing,
          url: rawUrl,
          title: suppliedTitle || existing.title,
          author: input.author?.trim() || existing.author,
          durationSec:
            typeof input.durationSec === 'number' && Number.isFinite(input.durationSec)
              ? input.durationSec
              : existing.durationSec,
          resolution: input.resolution?.trim() || existing.resolution,
          downloadedPath: input.downloadedPath?.trim() || existing.downloadedPath,
          remoteThumbnailUrl: input.remoteThumbnailUrl?.trim() || existing.remoteThumbnailUrl,
          isHomePage,
          updatedAt: now
        };
        folder.pages.splice(existingIdx, 1);
        folder.pages.unshift(page);
      } else {
        const pageId = `bm_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
        const fallbackTitle = buildFallbackPageTitle(folder.siteName, normalizedUrl, isHomePage);
        needsTitleEnrichment = !suppliedTitle;
        page = {
          id: pageId,
          url: rawUrl,
          normalizedUrl,
          title: suppliedTitle || fallbackTitle,
          ...(input.author?.trim() ? { author: input.author.trim() } : {}),
          ...(typeof input.durationSec === 'number' && Number.isFinite(input.durationSec)
            ? { durationSec: input.durationSec }
            : {}),
          ...(input.resolution?.trim() ? { resolution: input.resolution.trim() } : {}),
          ...(input.downloadedPath?.trim() ? { downloadedPath: input.downloadedPath.trim() } : {}),
          ...(input.remoteThumbnailUrl?.trim()
            ? { remoteThumbnailUrl: input.remoteThumbnailUrl.trim() }
            : {}),
          isHomePage,
          createdAt: now,
          updatedAt: now
        };
        folder.pages = [page, ...folder.pages].slice(0, MAX_PAGES_PER_FOLDER);
      }

      if (input.sourceThumbnailPath && existsSync(input.sourceThumbnailPath)) {
        const copied = await this.copyCoverToCache(page.id, input.sourceThumbnailPath);
        if (copied) {
          page.thumbnailPath = copied;
        }
      } else if (
        page.remoteThumbnailUrl &&
        /^https?:\/\//i.test(page.remoteThumbnailUrl) &&
        (!page.thumbnailPath || !existsSync(page.thumbnailPath))
      ) {
        void this.cacheRemoteCoverInBackground(folder.siteKey, page.id, page.remoteThumbnailUrl, folder.platform, page.url);
      }

      if (needsTitleEnrichment) {
        void this.enrichPageMetadataInBackground(folder.siteKey, page.id, page.url, folder.platform);
      }

      lastFolder = folder;
      lastPage = page;
    }

    if (!lastFolder) {
      throw createErrorInfo(
        'BOOKMARK_INVALID_URL',
        '该链接不支持添加到站点收藏',
        '仅支持公开可访问的 HTTP / HTTPS 网站地址。'
      );
    }

    await this.persist();
    const publicSnapshot = this.toPublicSnapshot();
    this.opts.onUpdated?.(publicSnapshot);

    const publicFolder =
      publicSnapshot.folders.find((f) => f.siteKey === lastFolder!.siteKey) ?? lastFolder;
    const publicPage = lastPage
      ? publicFolder.pages.find((p) => p.id === lastPage!.id) ?? lastPage
      : undefined;

    return {
      snapshot: publicSnapshot,
      folder: publicFolder,
      page: publicPage,
      createdFolder: createdAnyFolder
    };
  }

  async renameFolder(payload: {
    siteKey: string;
    siteName: string;
    color?: string;
  }): Promise<SiteBookmarksSnapshot> {
    await this.ensureLoaded();
    const folder = this.snapshot.folders.find((f) => f.siteKey === payload.siteKey);
    if (!folder) {
      throw createErrorInfo('BOOKMARK_FOLDER_NOT_FOUND', '未找到对应的站点收藏文件夹');
    }
    const trimmedName = payload.siteName.trim();
    if (!trimmedName) {
      throw createErrorInfo('BOOKMARK_INVALID_NAME', '文件夹名称不能为空');
    }
    folder.siteName = trimmedName.slice(0, 80);
    if (payload.color && /^#[0-9a-fA-F]{6}$/.test(payload.color)) {
      folder.color = payload.color;
    }
    folder.updatedAt = new Date().toISOString();
    await this.persist();
    const publicSnapshot = this.toPublicSnapshot();
    this.opts.onUpdated?.(publicSnapshot);
    return publicSnapshot;
  }

  async removeFolder(siteKey: string): Promise<SiteBookmarksSnapshot> {
    await this.ensureLoaded();
    const folder = this.snapshot.folders.find((f) => f.siteKey === siteKey);
    if (folder) {
      await Promise.all(folder.pages.map((p) => this.deleteCachedCover(p.thumbnailPath)));
    }
    this.snapshot.folders = this.snapshot.folders.filter((f) => f.siteKey !== siteKey);
    await this.persist();
    const publicSnapshot = this.toPublicSnapshot();
    this.opts.onUpdated?.(publicSnapshot);
    return publicSnapshot;
  }

  async removePage(siteKey: string, pageId: string): Promise<SiteBookmarksSnapshot> {
    await this.ensureLoaded();
    const folder = this.snapshot.folders.find((f) => f.siteKey === siteKey);
    if (!folder) {
      return this.toPublicSnapshot();
    }
    const target = folder.pages.find((p) => p.id === pageId);
    if (target) {
      await this.deleteCachedCover(target.thumbnailPath);
    }
    folder.pages = folder.pages.filter((p) => p.id !== pageId);
    folder.updatedAt = new Date().toISOString();
    await this.persist();
    const publicSnapshot = this.toPublicSnapshot();
    this.opts.onUpdated?.(publicSnapshot);
    return publicSnapshot;
  }

  async mutePrompt(siteKey: string): Promise<SiteBookmarksSnapshot> {
    await this.ensureLoaded();
    const normalizedKey = siteKey.trim().toLowerCase();
    if (normalizedKey && !this.snapshot.mutedPromptSiteKeys.includes(normalizedKey)) {
      this.snapshot.mutedPromptSiteKeys = [...this.snapshot.mutedPromptSiteKeys, normalizedKey];
      await this.persist();
      const publicSnapshot = this.toPublicSnapshot();
      this.opts.onUpdated?.(publicSnapshot);
      return publicSnapshot;
    }
    return this.toPublicSnapshot();
  }

  async saveCapturedThumbnail(
    siteKey: string,
    pageId: string,
    jpegBuffer: Buffer
  ): Promise<void> {
    if (!jpegBuffer || jpegBuffer.length === 0) return;
    await this.ensureLoaded();
    const folder = this.snapshot.folders.find((f) => f.siteKey === siteKey);
    const page = folder?.pages.find((p) => p.id === pageId);
    if (!folder || !page) return;

    await mkdir(this.coverCacheDir, { recursive: true });
    const dest = join(this.coverCacheDir, `bm_${pageId}.jpg`);
    await writeFile(dest, jpegBuffer);
    page.thumbnailPath = dest;
    page.updatedAt = new Date().toISOString();
    await this.persist();
    this.opts.onUpdated?.(this.toPublicSnapshot());
  }

  async enrichMatchingPageFromBrowser(
    url: string,
    liveTitle: string | undefined,
    captureJpeg?: () => Promise<Buffer | null>
  ): Promise<void> {
    await this.ensureLoaded();
    const grouping = resolveSiteGroupingFromUrl(url);
    if (!grouping) return;
    const folder = this.snapshot.folders.find((f) => f.siteKey === grouping.siteKey);
    if (!folder) return;

    const normalizedUrl = canonicalizeBookmarkUrl(
      url,
      normalizePlatformUrl(url, grouping.platform)
    );
    const page = folder.pages.find((p) => p.normalizedUrl === normalizedUrl);
    if (!page) return;

    let changed = false;
    const cleanTitle = liveTitle?.trim();
    if (
      cleanTitle &&
      cleanTitle.length > 0 &&
      (page.title === buildFallbackPageTitle(folder.siteName, page.normalizedUrl, Boolean(page.isHomePage)) ||
        page.title.startsWith(`${folder.siteName} ·`))
    ) {
      page.title = cleanTitle.slice(0, 200);
      changed = true;
    }

    if ((!page.thumbnailPath || !existsSync(page.thumbnailPath)) && captureJpeg) {
      const buf = await captureJpeg().catch(() => null);
      if (buf && buf.length > 0) {
        await mkdir(this.coverCacheDir, { recursive: true });
        const dest = join(this.coverCacheDir, `bm_${page.id}.jpg`);
        await writeFile(dest, buf);
        page.thumbnailPath = dest;
        changed = true;
      }
    }

    if (changed) {
      page.updatedAt = new Date().toISOString();
      await this.persist();
      this.opts.onUpdated?.(this.toPublicSnapshot());
    }
  }

  private async copyCoverToCache(pageId: string, sourcePath: string): Promise<string | null> {
    try {
      await mkdir(this.coverCacheDir, { recursive: true });
      const ext = extname(sourcePath).toLowerCase();
      const safeExt = ext === '.png' || ext === '.webp' || ext === '.jpeg' ? ext : '.jpg';
      const destPath = join(this.coverCacheDir, `bm_${pageId}${safeExt}`);
      if (resolve(sourcePath) !== resolve(destPath)) {
        await copyFile(sourcePath, destPath);
      }
      return destPath;
    } catch {
      return null;
    }
  }

  private async cacheRemoteCoverInBackground(
    siteKey: string,
    pageId: string,
    remoteUrl: string,
    platform: SiteBookmarkFolder['platform'],
    refererUrl: string
  ): Promise<void> {
    try {
      const settings = await this.opts.getSettings?.();
      const fetcher = this.opts.fetchRemoteThumbnail ?? cacheRemoteThumbnail;
      const cachedPath = await fetcher({
        url: remoteUrl,
        cacheDir: this.coverCacheDir,
        fileStem: `bm_${pageId}`,
        platform,
        proxyMode: settings?.downloadProxyMode ?? 'system',
        proxyUrl: settings?.downloadProxyUrl ?? null,
        timeoutMs: 6000,
        refererUrl
      });
      if (!cachedPath || !existsSync(cachedPath)) return;

      const folder = this.snapshot.folders.find((f) => f.siteKey === siteKey);
      const page = folder?.pages.find((p) => p.id === pageId);
      if (!folder || !page) {
        await rm(cachedPath, { force: true }).catch(() => undefined);
        return;
      }
      page.thumbnailPath = cachedPath;
      await this.persist();
      this.opts.onUpdated?.(this.toPublicSnapshot());
    } catch {
      // Non-fatal background cover caching failure
    }
  }

  private async enrichPageMetadataInBackground(
    siteKey: string,
    pageId: string,
    url: string,
    platform: SiteBookmarkFolder['platform']
  ): Promise<void> {
    try {
      const settings = await this.opts.getSettings?.();
      const fetcher = this.opts.fetchPageMetadata ?? defaultFetchPageMetadata;
      const meta = await fetcher(url, settings);
      if (!meta) return;

      const folder = this.snapshot.folders.find((f) => f.siteKey === siteKey);
      const page = folder?.pages.find((p) => p.id === pageId);
      if (!folder || !page) return;

      let changed = false;
      if (meta.title && meta.title.trim()) {
        page.title = meta.title.trim();
        changed = true;
      }
      if (meta.ogImageUrl && !page.remoteThumbnailUrl) {
        page.remoteThumbnailUrl = meta.ogImageUrl;
        changed = true;
      }
      if (changed) {
        await this.persist();
        this.opts.onUpdated?.(this.toPublicSnapshot());
      }
      if (meta.ogImageUrl && (!page.thumbnailPath || !existsSync(page.thumbnailPath))) {
        await this.cacheRemoteCoverInBackground(siteKey, pageId, meta.ogImageUrl, platform, url);
      }
    } catch {
      // Non-fatal background metadata enrichment failure
    }
  }

  private async deleteCachedCover(filePath?: string): Promise<void> {
    if (!filePath) return;
    const cacheRoot = resolve(this.coverCacheDir);
    const target = resolve(filePath);
    const rel = relative(cacheRoot, target);
    if (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)) {
      await rm(target, { force: true }).catch(() => undefined);
    }
  }

  private toPublicPage(page: SiteBookmarkPage): SiteBookmarkPage {
    const copy: SiteBookmarkPage = { ...page };
    if (page.thumbnailPath && existsSync(page.thumbnailPath) && this.opts.resolveLocalFileUrl) {
      try {
        copy.thumbnailUrl = this.opts.resolveLocalFileUrl(page.thumbnailPath);
      } catch {
        copy.thumbnailUrl = page.remoteThumbnailUrl;
      }
    } else if (page.remoteThumbnailUrl) {
      copy.thumbnailUrl = page.remoteThumbnailUrl;
    }
    return copy;
  }

  private toPublicSnapshot(): SiteBookmarksSnapshot {
    return {
      folders: this.snapshot.folders.map((folder) => ({
        ...folder,
        pages: folder.pages.map((p) => this.toPublicPage(p))
      })),
      mutedPromptSiteKeys: [...this.snapshot.mutedPromptSiteKeys]
    };
  }

  private async persist(): Promise<void> {
    const payload: PersistedBookmarksFile = {
      schemaVersion: 1,
      folders: this.snapshot.folders,
      mutedPromptSiteKeys: this.snapshot.mutedPromptSiteKeys
    };
    const serialized = `${JSON.stringify(payload, null, 2)}\n`;
    const run = this.writeChain.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
      await writeFile(tmp, serialized, 'utf8');
      await rename(tmp, this.filePath);
    });
    this.writeChain = run.catch(() => undefined);
    await run;
  }
}
