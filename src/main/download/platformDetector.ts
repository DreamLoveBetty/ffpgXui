import type { DownloadPlatform } from '../../shared/types';

export const SUPPORTED_DOWNLOAD_PLATFORMS: readonly DownloadPlatform[] = [
  'youtube',
  'x',
  'bilibili',
  'xiaohongshu'
] as const;

export interface PlatformMetadata {
  id: DownloadPlatform;
  label: string;
  shortLabel: string;
  folderName: string;
  partitionName: string;
  loginUrl: string;
  cookieDomains: string[];
  /** Cookies indicating an active authenticated session (any match = logged in). */
  authCookieNames: string[];
  accentColor: string;
  loginHint: string;
}

export const PLATFORM_META: Record<DownloadPlatform, PlatformMetadata> = {
  youtube: {
    id: 'youtube',
    label: 'YouTube',
    shortLabel: 'YouTube',
    folderName: 'YouTube',
    partitionName: 'persist:dl-youtube',
    loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
    cookieDomains: ['youtube.com', 'google.com', 'youtu.be'],
    authCookieNames: ['SAPISID', '__Secure-3PSID', 'LOGIN_INFO', 'SID'],
    accentColor: '#EF4444',
    loginHint: '用于年龄限制、会员/私密视频或代理 IP 触发人机验证时解锁下载'
  },
  x: {
    id: 'x',
    label: 'X (Twitter)',
    shortLabel: 'X',
    folderName: 'X',
    partitionName: 'persist:dl-x',
    loginUrl: 'https://x.com/i/flow/login',
    cookieDomains: ['x.com', 'twitter.com'],
    authCookieNames: ['auth_token'],
    accentColor: '#18181B',
    loginHint: '用于敏感内容（NSFW）、锁推或游客接口限流时解锁下载'
  },
  bilibili: {
    id: 'bilibili',
    label: 'B站 (哔哩哔哩)',
    shortLabel: 'B站',
    folderName: 'Bilibili',
    partitionName: 'persist:dl-bilibili',
    loginUrl: 'https://passport.bilibili.com/login',
    cookieDomains: ['bilibili.com', 'bilivideo.com', 'b23.tv'],
    authCookieNames: ['SESSDATA'],
    accentColor: '#FB7299',
    loginHint: '公开视频默认免登可下 480P，登录 B 站可解锁 1080P/4K 高清与受限投稿'
  },
  xiaohongshu: {
    id: 'xiaohongshu',
    label: '小红书',
    shortLabel: '小红书',
    folderName: 'Xiaohongshu',
    partitionName: 'persist:dl-xiaohongshu',
    loginUrl: 'https://www.xiaohongshu.com/explore',
    cookieDomains: ['xiaohongshu.com', 'xhslink.com', 'rednote.com'],
    authCookieNames: ['web_session'],
    accentColor: '#FF2442',
    loginHint: '公开视频笔记优先免登下载；触发验证码、登录墙或风控时扫码登录即可重试'
  }
};

const TRAILING_PUNCTUATION_RE = /[，。！？；：、）】》”’"'.,!?;:)\]>]+$/u;
const URL_REGEX = /https?:\/\/[^\s<>"'`\u3000\u3001\u3002\uff0c\uff01\uff1f\uff1b\uff1a\u3010\u3011]+/giu;

/**
 * Extracts one or more deduplicated HTTP(S) URLs from raw user text,
 * including mixed Chinese share text from Xiaohongshu or Bilibili mobile apps.
 */
export function extractUrlsFromText(rawText: string): string[] {
  if (!rawText || typeof rawText !== 'string') {
    return [];
  }

  const matches = rawText.match(URL_REGEX) ?? [];
  const seen = new Set<string>();
  const results: string[] = [];

  for (const raw of matches) {
    const cleaned = cleanExtractedUrl(raw);
    if (!cleaned) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      const normalized = parsed.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        results.push(normalized);
      }
    } catch {
      // Skip malformed URL candidates
    }
  }

  return results;
}

function cleanExtractedUrl(candidate: string): string {
  let value = candidate.trim();
  // Strip trailing punctuation while preserving balanced parentheses inside URLs
  while (value.length > 0 && TRAILING_PUNCTUATION_RE.test(value)) {
    if (value.endsWith(')')) {
      const opens = (value.match(/\(/g) ?? []).length;
      const closes = (value.match(/\)/g) ?? []).length;
      if (closes <= opens) {
        break;
      }
    }
    value = value.replace(TRAILING_PUNCTUATION_RE, '');
  }
  return value.trim();
}

/**
 * Detects one of the four supported platforms from a URL hostname.
 */
export function detectPlatformFromUrl(rawUrl: string): DownloadPlatform | null {
  try {
    const url = new URL(rawUrl.trim());
    const host = url.hostname.toLowerCase().replace(/^www\./, '');

    if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      return 'youtube';
    }

    if (
      host === 'x.com' ||
      host.endsWith('.x.com') ||
      host === 'twitter.com' ||
      host.endsWith('.twitter.com') ||
      host === 't.co' ||
      host === 'fxtwitter.com' ||
      host === 'vxtwitter.com' ||
      host === 'fixupx.com'
    ) {
      return 'x';
    }

    if (
      host === 'bilibili.com' ||
      host.endsWith('.bilibili.com') ||
      host === 'b23.tv' ||
      host === 'bili2233.cn' ||
      host === 'acg.tv'
    ) {
      return 'bilibili';
    }

    if (
      host === 'xiaohongshu.com' ||
      host.endsWith('.xiaohongshu.com') ||
      host === 'xhslink.com' ||
      host.endsWith('.xhslink.com') ||
      host === 'rednote.com' ||
      host.endsWith('.rednote.com') ||
      host === 'xhs.cn' ||
      host.endsWith('.xhs.cn')
    ) {
      return 'xiaohongshu';
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Calibrates final platform ownership from yt-dlp's `extractor_key` / `extractor`
 * (especially useful after resolving short links like t.co, b23.tv, xhslink.com).
 */
export function detectPlatformFromExtractor(extractorKey: string | null | undefined): DownloadPlatform | null {
  if (!extractorKey || typeof extractorKey !== 'string') {
    return null;
  }
  const key = extractorKey.trim().toLowerCase();
  if (key.startsWith('youtube')) return 'youtube';
  if (key.startsWith('twitter') || key === 'x') return 'x';
  if (key.startsWith('bilibili')) return 'bilibili';
  if (key.startsWith('xiaohongshu') || key.includes('rednote')) return 'xiaohongshu';
  return null;
}

export function getPlatformFolderName(platform: DownloadPlatform): string {
  return PLATFORM_META[platform].folderName;
}

export function getPlatformLabel(platform: DownloadPlatform): string {
  return PLATFORM_META[platform].label;
}
