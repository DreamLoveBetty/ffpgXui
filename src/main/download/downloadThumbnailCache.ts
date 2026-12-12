import { execFile } from 'node:child_process';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { AppSettings, DownloadPlatform } from '../../shared/types';

const execFileAsync = promisify(execFile);

const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 8000;
const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export type CachedImageExtension = '.jpg' | '.png' | '.webp' | '.gif';

export interface CacheRemoteThumbnailOptions {
  url: string;
  cacheDir: string;
  fileStem: string;
  platform: DownloadPlatform;
  proxyMode: AppSettings['downloadProxyMode'];
  proxyUrl?: string | null;
  timeoutMs?: number;
  refererUrl?: string;
}

/**
 * Validates raw image bytes by magic signature and maps them to a safe file extension.
 * Returns null for HTML error pages, JSON payloads, or truncated buffers.
 */
export function detectImageExtension(buf: Buffer): CachedImageExtension | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return '.jpg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return '.png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  if (buf.length >= 6) {
    const header = buf.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') {
      return '.gif';
    }
  }
  return null;
}

/**
 * Builds platform-aware HTTP headers so hotlink-protected CDNs (e.g. XHS, Bilibili, Douyin)
 * accept cover image requests cleanly from the main process.
 */
export function getThumbnailRequestHeaders(
  platform: DownloadPlatform,
  refererUrl?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DESKTOP_USER_AGENT,
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
  };

  if (platform === 'xiaohongshu') {
    headers['Referer'] = 'https://www.xiaohongshu.com/';
  } else if (platform === 'bilibili') {
    headers['Referer'] = 'https://www.bilibili.com/';
  } else if (platform === 'douyin') {
    headers['Referer'] = 'https://www.douyin.com/';
  } else if (platform === 'tiktok') {
    headers['Referer'] = 'https://www.tiktok.com/';
  } else if (platform === 'other' && refererUrl) {
    try {
      const parsed = new URL(refererUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        headers['Referer'] = `${parsed.origin}/`;
      }
    } catch {
      // Ignore malformed refererUrl
    }
  }

  return headers;
}

async function fetchBufferViaCurl(
  url: string,
  headers: Record<string, string>,
  proxyUrl: string,
  timeoutMs: number
): Promise<Buffer> {
  const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const maxTimeSec = String(Math.max(2, Math.ceil(timeoutMs / 1000)));
  const args = [
    '-fsSL',
    '--max-filesize',
    String(MAX_THUMBNAIL_BYTES),
    '--connect-timeout',
    '6',
    '--max-time',
    maxTimeSec,
    '--proxy',
    proxyUrl,
    '-A',
    headers['User-Agent'] ?? DESKTOP_USER_AGENT
  ];
  if (headers['Referer']) {
    args.push('-e', headers['Referer']);
  }
  args.push('--', url);

  const { stdout } = await execFileAsync(curlCmd, args, {
    encoding: 'buffer',
    timeout: timeoutMs + 2000,
    windowsHide: true,
    maxBuffer: MAX_THUMBNAIL_BYTES + 64 * 1024
  });
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

async function fetchBufferWithSystemOrDirect(
  url: string,
  headers: Record<string, string>,
  proxyMode: AppSettings['downloadProxyMode'],
  timeoutMs: number
): Promise<Buffer> {
  type FetchLike = (targetUrl: string, init?: RequestInit) => Promise<Response>;
  let fetchFn: FetchLike = (targetUrl, init) => globalThis.fetch(targetUrl, init);

  // Prefer Electron's Chromium network stack for `system` mode so OS proxy/PAC settings apply
  if (proxyMode === 'system' && Boolean(process.versions.electron)) {
    try {
      const electron = await import('electron');
      if (electron.net && typeof electron.net.fetch === 'function') {
        const netFetch = electron.net.fetch.bind(electron.net);
        fetchFn = (targetUrl, init) => netFetch(targetUrl, init);
      }
    } catch {
      // Fallback to Node global fetch in unit tests or headless contexts
    }
  }

  const res = await fetchFn(url, {
    redirect: 'follow',
    headers,
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const contentLengthRaw = res.headers.get('content-length');
  if (contentLengthRaw) {
    const declaredBytes = Number.parseInt(contentLengthRaw, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_THUMBNAIL_BYTES) {
      throw new Error('Thumbnail exceeds max size');
    }
  }

  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

/**
 * Fetches a remote cover thumbnail and persists it atomically to `cacheDir/<fileStem><ext>`.
 * Returns the cached file path on success, or null on any network/validation/IO error.
 */
export async function cacheRemoteThumbnail(
  options: CacheRemoteThumbnailOptions
): Promise<string | null> {
  let tmpPath: string | null = null;
  try {
    const parsedUrl = new URL(options.url);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return null;
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const headers = getThumbnailRequestHeaders(options.platform, options.refererUrl);

    const buf =
      options.proxyMode === 'custom' && options.proxyUrl?.trim()
        ? await fetchBufferViaCurl(options.url, headers, options.proxyUrl.trim(), timeoutMs)
        : await fetchBufferWithSystemOrDirect(options.url, headers, options.proxyMode, timeoutMs);

    if (buf.length === 0 || buf.length > MAX_THUMBNAIL_BYTES) {
      return null;
    }

    const ext = detectImageExtension(buf);
    if (!ext) {
      return null;
    }

    await mkdir(options.cacheDir, { recursive: true });
    const destPath = join(options.cacheDir, `${options.fileStem}${ext}`);
    tmpPath = `${destPath}.tmp.${process.pid}.${Date.now()}`;
    await writeFile(tmpPath, buf);
    await rename(tmpPath, destPath);
    tmpPath = null;
    return destPath;
  } catch {
    if (tmpPath) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
    }
    return null;
  }
}
