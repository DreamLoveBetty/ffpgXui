import type { DownloadPlatform } from '../../shared/types';

export const SUPPORTED_DOWNLOAD_PLATFORMS: readonly DownloadPlatform[] = [
  'youtube',
  'x',
  'bilibili',
  'xiaohongshu',
  'douyin',
  'tiktok',
  'other'
] as const;

export interface PlatformMetadata {
  id: DownloadPlatform;
  label: string;
  shortLabel: string;
  folderName: string;
  partitionName: string;
  loginUrl: string | null;
  supportsLoginWindow: boolean;
  cookieDomains: string[];
  /** Cookies indicating an active authenticated session (any match = logged in). */
  authCookieNames: string[];
  /** Guest / anti-bot cookies retained when user closes the isolated window without logging in. */
  guestCookieNames?: string[];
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
    loginUrl:
      'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
    supportsLoginWindow: true,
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
    supportsLoginWindow: true,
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
    supportsLoginWindow: true,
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
    supportsLoginWindow: true,
    cookieDomains: ['xiaohongshu.com', 'xhslink.com', 'rednote.com'],
    authCookieNames: ['web_session'],
    accentColor: '#FF2442',
    loginHint: '公开视频笔记优先免登下载；触发验证码、登录墙或风控时扫码登录即可重试'
  },
  douyin: {
    id: 'douyin',
    label: '抖音',
    shortLabel: '抖音',
    folderName: 'Douyin',
    partitionName: 'persist:dl-douyin',
    loginUrl: 'https://www.douyin.com/',
    supportsLoginWindow: true,
    cookieDomains: ['douyin.com', 'iesdouyin.com', 'bytedance.com'],
    authCookieNames: ['sessionid', 'sessionid_ss', 'sid_tt', 'uid_tt'],
    guestCookieNames: ['ttwid', '__ac_signature', 's_v_web_id'],
    accentColor: '#111827',
    loginHint:
      '支持 App 分享文案、v.douyin.com 短链与网页 modal_id 链接；抖音解析通常需要浏览器新鲜 Cookie，打开隔离窗口扫码登录或完成验证后关闭即可自动导出'
  },
  tiktok: {
    id: 'tiktok',
    label: 'TikTok',
    shortLabel: 'TikTok',
    folderName: 'TikTok',
    partitionName: 'persist:dl-tiktok',
    loginUrl: 'https://www.tiktok.com/login',
    supportsLoginWindow: true,
    cookieDomains: ['tiktok.com', 'tiktokv.com'],
    authCookieNames: ['sessionid', 'sessionid_ss', 'sid_tt', 'uid_tt'],
    guestCookieNames: ['ttwid', 'msToken', 'tt_chain_token'],
    accentColor: '#00B8A9',
    loginHint: '支持 tiktok.com / vm.tiktok.com / vt.tiktok.com 链接；访问需配置代理，遇年龄限制或风控时按需打开隔离窗口登录'
  },
  other: {
    id: 'other',
    label: '通用站点',
    shortLabel: '通用站点',
    folderName: 'Other',
    partitionName: 'persist:dl-other',
    loginUrl: null,
    supportsLoginWindow: false,
    cookieDomains: [],
    authCookieNames: [],
    accentColor: '#6366F1',
    loginHint:
      '支持 PornHub、XVideos、XHamster、Instagram、Twitch、Vimeo 等 1,700+ yt-dlp 站点及直链，按站点名自动建子目录归档；遇年龄限制或需登录站点可导入 cookies.txt'
  }
};

const TRAILING_PUNCTUATION_RE = /[，。！？；：、）】》”’"'.,!?;:)\]>]+$/u;
const URL_REGEX =
  /https?:\/\/[^\s<>"'`\u3000\u3001\u3002\uff0c\uff01\uff1f\uff1b\uff1a\u3010\u3011\u4e00-\u9fff]+/giu;

const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9'
]);

const STRIP_HOST_PREFIXES = new Set([
  'www',
  'm',
  'mobile',
  'cn',
  'zh',
  'en',
  'jp',
  'de',
  'fr',
  'es',
  'pt',
  'it',
  'ru',
  'nl',
  'pl',
  'v',
  'vm',
  'vt',
  'watch',
  'video',
  'videos'
]);

const SECOND_LEVEL_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'co.jp',
  'or.jp',
  'ne.jp',
  'com.au',
  'net.au',
  'org.au',
  'com.tw',
  'com.hk',
  'com.br',
  'co.kr'
]);

const EXACT_DOMAIN_SITE_NAMES: Record<string, string> = {
  'xhaccess.com': 'XHamster',
  'redtube.com': 'RedTube',
  'youporn.com': 'YouPorn',
  'eporner.com': 'EPorner',
  'tube8.com': 'Tube8',
  'chaturbate.com': 'Chaturbate',
  'jable.tv': 'Jable',
  'hanime1.me': 'Hanime',
  'rule34video.com': 'Rule34Video',
  'hqporner.com': 'HQPorner',
  'beeg.com': 'Beeg',
  'tnaflix.com': 'TNAFlix',
  'motherless.com': 'Motherless',
  'thisvid.com': 'ThisVid',
  'txxx.com': 'Txxx',
  'njav.tv': 'Njav',
  'supjav.com': 'SupJav',
  'instagram.com': 'Instagram',
  'facebook.com': 'Facebook',
  'fb.watch': 'Facebook',
  'reddit.com': 'Reddit',
  'redd.it': 'Reddit',
  'v.redd.it': 'Reddit',
  'twitch.tv': 'Twitch',
  'vimeo.com': 'Vimeo',
  'dailymotion.com': 'Dailymotion',
  'dai.ly': 'Dailymotion',
  'weibo.com': 'Weibo',
  'weibo.cn': 'Weibo',
  'nicovideo.jp': 'Niconico',
  'nico.ms': 'Niconico',
  'pinterest.com': 'Pinterest',
  'pin.it': 'Pinterest',
  'soundcloud.com': 'SoundCloud',
  'kick.com': 'Kick',
  'rumble.com': 'Rumble',
  'bsky.app': 'Bluesky',
  'acfun.cn': 'AcFun',
  'ixigua.com': 'Ixigua',
  'iqiyi.com': 'iQIYI',
  'youku.com': 'Youku',
  'v.qq.com': 'TencentVideo',
  'mgtv.com': 'MangoTV',
  'douyu.com': 'Douyu',
  'huya.com': 'Huya',
  'zhihu.com': 'Zhihu',
  'cctv.com': 'CCTV',
  'sohu.com': 'Sohu',
  'vk.com': 'VK',
  'vkvideo.ru': 'VK',
  'rutube.ru': 'Rutube',
  'ted.com': 'TED',
  'bandcamp.com': 'Bandcamp',
  'patreon.com': 'Patreon'
};

const FAMILY_SITE_MATCHERS: Array<[RegExp, string]> = [
  [/^(?:[^.]+\.)*pornhub\.[a-z0-9-]+$/i, 'PornHub'],
  [/^(?:[^.]+\.)*xvideos\d*\.[a-z0-9-]+$/i, 'XVideos'],
  [/^(?:[^.]+\.)*xhamster\d*\.[a-z0-9-]+$/i, 'XHamster'],
  [/^(?:[^.]+\.)*xnxx\d*\.[a-z0-9-]+$/i, 'XNXX'],
  [/^(?:[^.]+\.)*spankbang\.[a-z0-9-]+$/i, 'SpankBang'],
  [/^(?:[^.]+\.)*missav\.[a-z0-9-]+$/i, 'MissAV'],
  [/^(?:[^.]+\.)*hanime\d*\.tv$/i, 'Hanime']
];

const EXTRACTOR_BRAND_MAP: Record<string, string> = {
  pornhub: 'PornHub',
  pornhubuser: 'PornHub',
  pornhubplaylist: 'PornHub',
  pornhubuservideos: 'PornHub',
  xvideos: 'XVideos',
  xvideosquickies: 'XVideos',
  xhamster: 'XHamster',
  xhamsterembed: 'XHamster',
  xhamsteruser: 'XHamster',
  xnxx: 'XNXX',
  spankbang: 'SpankBang',
  spankbangplaylist: 'SpankBang',
  redtube: 'RedTube',
  youporn: 'YouPorn',
  eporner: 'EPorner',
  tube8: 'Tube8',
  chaturbate: 'Chaturbate',
  missav: 'MissAV',
  jable: 'Jable',
  hanime: 'Hanime',
  vqq: 'TencentVideo',
  weibo: 'Weibo',
  weibouser: 'Weibo',
  weibovideo: 'Weibo',
  twitch: 'Twitch',
  instagram: 'Instagram',
  facebook: 'Facebook',
  vimeo: 'Vimeo',
  niconico: 'Niconico',
  reddit: 'Reddit',
  acfun: 'AcFun',
  acfunvideo: 'AcFun',
  acfunbangumi: 'AcFun',
  iqiyi: 'iQIYI',
  youku: 'Youku',
  mangotv: 'MangoTV',
  ixigua: 'Ixigua',
  douyutv: 'Douyu',
  douyushow: 'Douyu',
  huya: 'Huya',
  zhihu: 'Zhihu',
  cctv: 'CCTV',
  sohu: 'Sohu',
  vk: 'VK',
  rutube: 'Rutube',
  ted: 'TED',
  tedtalk: 'TED',
  tedembed: 'TED',
  tedplaylist: 'TED',
  tedseries: 'TED',
  soundcloud: 'SoundCloud',
  dailymotion: 'Dailymotion',
  pinterest: 'Pinterest',
  kick: 'Kick',
  rumble: 'Rumble',
  bluesky: 'Bluesky',
  bandcamp: 'Bandcamp',
  patreon: 'Patreon'
};

/**
 * Extracts one or more deduplicated HTTP(S) URLs from raw user text,
 * including mixed Chinese share text from Douyin, Xiaohongshu, or Bilibili mobile apps.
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

function isDisallowedLocalHost(host: string): boolean {
  const clean = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '0.0.0.0' ||
    clean.endsWith('.localhost')
  ) {
    return true;
  }
  return !clean.includes('.');
}

/**
 * Detects core platforms (`youtube`, `x`, `bilibili`, `xiaohongshu`, `douyin`, `tiktok`)
 * and routes all other valid public HTTP(S) URLs to the generic `'other'` channel.
 */
export function detectPlatformFromUrl(rawUrl: string): DownloadPlatform | null {
  try {
    const url = new URL(rawUrl.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    const rawHost = url.hostname.toLowerCase();
    if (isDisallowedLocalHost(rawHost)) {
      return null;
    }
    const host = rawHost.replace(/^www\./, '');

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

    if (
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com')
    ) {
      return 'douyin';
    }

    if (
      host === 'tiktok.com' ||
      host.endsWith('.tiktok.com') ||
      host === 'tiktokv.com' ||
      host.endsWith('.tiktokv.com')
    ) {
      return 'tiktok';
    }

    return 'other';
  } catch {
    return null;
  }
}

/**
 * Calibrates core platform ownership from yt-dlp's `extractor_key` / `extractor`
 * (returns null for generic/other extractors so caller preserves `'other'` or existing core platform).
 */
export function detectPlatformFromExtractor(
  extractorKey: string | null | undefined
): DownloadPlatform | null {
  if (!extractorKey || typeof extractorKey !== 'string') {
    return null;
  }
  const key = extractorKey.trim().toLowerCase();
  if (key.startsWith('youtube')) return 'youtube';
  if (key.startsWith('twitter') || key === 'x') return 'x';
  if (key.startsWith('bilibili')) return 'bilibili';
  if (key.startsWith('xiaohongshu') || key.includes('rednote')) return 'xiaohongshu';
  if (key === 'douyin' || key.startsWith('douyin')) return 'douyin';
  if (key === 'tiktok' || key.startsWith('tiktok') || key === 'vm.tiktok') return 'tiktok';
  return null;
}

/**
 * Normalizes platform URL variants (notably Douyin `modal_id` & mobile share pages)
 * before passing them to yt-dlp.
 */
export function normalizePlatformUrl(rawUrl: string, platform: DownloadPlatform): string {
  const trimmed = rawUrl.trim();
  if (platform !== 'douyin') {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const modalId = parsed.searchParams.get('modal_id')?.trim();
    if (modalId && /^\d{8,}$/.test(modalId)) {
      return `https://www.douyin.com/video/${modalId}`;
    }

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'iesdouyin.com' ||
      host.endsWith('.iesdouyin.com') ||
      host === 'm.douyin.com'
    ) {
      const match = parsed.pathname.match(/\/(?:share\/)?video\/(\d{8,})/);
      if (match?.[1]) {
        return `https://www.douyin.com/video/${match[1]}`;
      }
    }
  } catch {
    // Keep original URL on parse failure
  }
  return trimmed;
}

/**
 * Sanitizes a site/extractor label into a safe cross-platform subfolder name.
 */
export function sanitizeSiteFolderName(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') {
    return 'Other';
  }
  const collapsed = raw.trim().replace(/\s+/g, '');
  if (!collapsed || collapsed.includes('/') || collapsed.includes('\\') || collapsed.includes('..')) {
    return 'Other';
  }
  const stripped = collapsed.replace(/[^A-Za-z0-9._-]/g, '').replace(/^[._-]+|[._-]+$/g, '');
  if (!stripped || stripped === '.' || stripped === '..') {
    return 'Other';
  }
  if (WINDOWS_RESERVED_NAMES.has(stripped.toUpperCase())) {
    return 'Other';
  }
  const capped = stripped.slice(0, 48).replace(/[._-]+$/g, '');
  return capped || 'Other';
}

function toPascalCaseLabel(segment: string): string {
  const parts = segment
    .split(/[-_]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return 'Other';
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
}

/**
 * Resolves a human-readable, safe folder/site name from any HTTP(S) URL.
 */
export function resolveSiteNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    let host = parsed.hostname.toLowerCase();
    const parts = host.split('.').filter(Boolean);
    while (parts.length > 2 && STRIP_HOST_PREFIXES.has(parts[0]!)) {
      parts.shift();
    }
    host = parts.join('.');

    if (EXACT_DOMAIN_SITE_NAMES[host]) {
      return EXACT_DOMAIN_SITE_NAMES[host]!;
    }

    for (const [domain, brand] of Object.entries(EXACT_DOMAIN_SITE_NAMES)) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return brand;
      }
    }

    for (const [regex, brand] of FAMILY_SITE_MATCHERS) {
      if (regex.test(host)) {
        return brand;
      }
    }

    const hostParts = host.split('.').filter(Boolean);
    if (hostParts.length === 0) {
      return 'Other';
    }
    let labelIndex = Math.max(0, hostParts.length - 2);
    if (hostParts.length >= 3) {
      const lastTwo = `${hostParts[hostParts.length - 2]}.${hostParts[hostParts.length - 1]}`;
      if (SECOND_LEVEL_PUBLIC_SUFFIXES.has(lastTwo)) {
        labelIndex = hostParts.length - 3;
      }
    }
    const rawLabel = hostParts[labelIndex] ?? hostParts[0] ?? 'Other';
    return sanitizeSiteFolderName(toPascalCaseLabel(rawLabel));
  } catch {
    return 'Other';
  }
}

/**
 * Extracts a normalized site folder name from yt-dlp's `extractor_key` / `extractor`.
 * Returns `null` for `generic` so URL-derived site folders remain intact.
 */
export function resolveSiteNameFromExtractor(
  extractorKey: string | null | undefined
): string | null {
  if (!extractorKey || typeof extractorKey !== 'string') {
    return null;
  }
  const trimmed = extractorKey.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === 'generic' || lower.startsWith('generic:')) {
    return null;
  }

  const baseRaw = trimmed.split(':')[0]?.trim() ?? '';
  if (!baseRaw) return null;
  const baseLower = baseRaw.toLowerCase();

  if (EXTRACTOR_BRAND_MAP[baseLower]) {
    return EXTRACTOR_BRAND_MAP[baseLower]!;
  }
  for (const [prefix, brand] of Object.entries(EXTRACTOR_BRAND_MAP)) {
    if (baseLower.startsWith(prefix)) {
      return brand;
    }
  }

  const sanitized = sanitizeSiteFolderName(baseRaw);
  return sanitized === 'Other' ? null : sanitized;
}

export function getPlatformFolderName(platform: DownloadPlatform, siteName?: string): string {
  if (platform === 'other') {
    return siteName ? sanitizeSiteFolderName(siteName) : 'Other';
  }
  return PLATFORM_META[platform].folderName;
}

export function getPlatformLabel(platform: DownloadPlatform, siteName?: string): string {
  if (platform === 'other' && siteName?.trim()) {
    return siteName.trim();
  }
  return PLATFORM_META[platform].label;
}

export interface SiteGroupingInfo {
  siteKey: string;
  siteName: string;
  domain: string;
  homeUrl: string;
  platform: DownloadPlatform;
  color: string;
  badgeText: string;
}

const FOLDER_FALLBACK_PALETTE = [
  '#3B82F6',
  '#8B5CF6',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#06B6D4',
  '#6366F1',
  '#F43F5E',
  '#14B8A6',
  '#EA580C'
] as const;

interface SiteBrandPreset {
  siteKey: string;
  siteName: string;
  domain: string;
  homeUrl: string;
  color: string;
  badgeText: string;
}

const CORE_PLATFORM_BRANDS: Record<Exclude<DownloadPlatform, 'other'>, SiteBrandPreset> = {
  youtube: {
    siteKey: 'youtube.com',
    siteName: 'YouTube',
    domain: 'youtube.com',
    homeUrl: 'https://www.youtube.com/',
    color: '#EF4444',
    badgeText: 'YTB'
  },
  bilibili: {
    siteKey: 'bilibili.com',
    siteName: '哔哩哔哩',
    domain: 'bilibili.com',
    homeUrl: 'https://www.bilibili.com/',
    color: '#FB7299',
    badgeText: 'BILI'
  },
  x: {
    siteKey: 'x.com',
    siteName: 'X (Twitter)',
    domain: 'x.com',
    homeUrl: 'https://x.com/',
    color: '#334155',
    badgeText: 'X'
  },
  douyin: {
    siteKey: 'douyin.com',
    siteName: '抖音',
    domain: 'douyin.com',
    homeUrl: 'https://www.douyin.com/',
    color: '#14B8A6',
    badgeText: 'DY'
  },
  xiaohongshu: {
    siteKey: 'xiaohongshu.com',
    siteName: '小红书',
    domain: 'xiaohongshu.com',
    homeUrl: 'https://www.xiaohongshu.com/',
    color: '#F43F5E',
    badgeText: '小红书'
  },
  tiktok: {
    siteKey: 'tiktok.com',
    siteName: 'TikTok',
    domain: 'tiktok.com',
    homeUrl: 'https://www.tiktok.com/',
    color: '#F59E0B',
    badgeText: 'TT'
  }
};

const KNOWN_SITE_FAMILY_BRANDS: Array<{
  pattern: RegExp;
  preset: SiteBrandPreset;
}> = [
  {
    pattern: /^(?:[^.]+\.)*pornhub\.[a-z0-9-]+$/i,
    preset: {
      siteKey: 'pornhub.com',
      siteName: 'PornHub',
      domain: 'pornhub.com',
      homeUrl: 'https://www.pornhub.com/',
      color: '#EA580C',
      badgeText: 'PHUB'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*xvideos\d*\.[a-z0-9-]+$/i,
    preset: {
      siteKey: 'xvideos.com',
      siteName: 'XVideos',
      domain: 'xvideos.com',
      homeUrl: 'https://www.xvideos.com/',
      color: '#DC2626',
      badgeText: 'XVID'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*(?:xhamster\d*\.[a-z0-9-]+|xhaccess\.com)$/i,
    preset: {
      siteKey: 'xhamster.com',
      siteName: 'XHamster',
      domain: 'xhamster.com',
      homeUrl: 'https://xhamster.com/',
      color: '#D97706',
      badgeText: 'XHAM'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*xnxx\d*\.[a-z0-9-]+$/i,
    preset: {
      siteKey: 'xnxx.com',
      siteName: 'XNXX',
      domain: 'xnxx.com',
      homeUrl: 'https://www.xnxx.com/',
      color: '#2563EB',
      badgeText: 'XNXX'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*spankbang\.[a-z0-9-]+$/i,
    preset: {
      siteKey: 'spankbang.com',
      siteName: 'SpankBang',
      domain: 'spankbang.com',
      homeUrl: 'https://spankbang.com/',
      color: '#7C3AED',
      badgeText: 'SPBK'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*missav\.[a-z0-9-]+$/i,
    preset: {
      siteKey: 'missav.com',
      siteName: 'MissAV',
      domain: 'missav.com',
      homeUrl: 'https://missav.ws/',
      color: '#DB2777',
      badgeText: 'MSAV'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*vimeo\.com$/i,
    preset: {
      siteKey: 'vimeo.com',
      siteName: 'Vimeo',
      domain: 'vimeo.com',
      homeUrl: 'https://vimeo.com/',
      color: '#0EA5E9',
      badgeText: 'VIM'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*twitch\.tv$/i,
    preset: {
      siteKey: 'twitch.tv',
      siteName: 'Twitch',
      domain: 'twitch.tv',
      homeUrl: 'https://www.twitch.tv/',
      color: '#A855F7',
      badgeText: 'TWC'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*instagram\.com$/i,
    preset: {
      siteKey: 'instagram.com',
      siteName: 'Instagram',
      domain: 'instagram.com',
      homeUrl: 'https://www.instagram.com/',
      color: '#EC4899',
      badgeText: 'INS'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*(?:dailymotion\.com|dai\.ly)$/i,
    preset: {
      siteKey: 'dailymotion.com',
      siteName: 'Dailymotion',
      domain: 'dailymotion.com',
      homeUrl: 'https://www.dailymotion.com/',
      color: '#3B82F6',
      badgeText: 'DM'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*(?:reddit\.com|redd\.it)$/i,
    preset: {
      siteKey: 'reddit.com',
      siteName: 'Reddit',
      domain: 'reddit.com',
      homeUrl: 'https://www.reddit.com/',
      color: '#EA580C',
      badgeText: 'RDDT'
    }
  },
  {
    pattern: /^(?:[^.]+\.)*(?:weibo\.com|weibo\.cn)$/i,
    preset: {
      siteKey: 'weibo.com',
      siteName: 'Weibo',
      domain: 'weibo.com',
      homeUrl: 'https://weibo.com/',
      color: '#E11D48',
      badgeText: 'WEIB'
    }
  }
];

function extractRegistrableDomain(hostname: string): string {
  const cleanHost = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const parts = cleanHost.split('.').filter(Boolean);
  if (parts.length <= 2) {
    return cleanHost;
  }
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (SECOND_LEVEL_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

function pickPaletteColorForKey(siteKey: string): string {
  let hash = 0;
  for (let i = 0; i < siteKey.length; i += 1) {
    hash = (hash * 31 + siteKey.charCodeAt(i)) >>> 0;
  }
  return FOLDER_FALLBACK_PALETTE[hash % FOLDER_FALLBACK_PALETTE.length]!;
}

function makeDefaultBadgeText(siteName: string): string {
  const ascii = siteName.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (ascii.length >= 2) {
    return ascii.slice(0, 4);
  }
  const compact = siteName.trim();
  return compact.slice(0, 3).toUpperCase() || 'WEB';
}

/**
 * Extracts HTTP(S) URLs from raw text, also tolerating bare domain inputs like `pornhub.com`
 * or `bilibili.com/video/BV1xx` when entered directly in bookmark/address inputs.
 */
export function normalizeLooseUrlInput(rawInput: string): string[] {
  const extracted = extractUrlsFromText(rawInput);
  if (extracted.length > 0) {
    return extracted;
  }

  const trimmed = (rawInput ?? '').trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return [];
  }

  const candidate = cleanExtractedUrl(trimmed);
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+(?:[/?#].*)?$/i.test(candidate)) {
    return [];
  }

  try {
    const parsed = new URL(`https://${candidate}`);
    if (isDisallowedLocalHost(parsed.hostname)) {
      return [];
    }
    return [parsed.toString()];
  } catch {
    return [];
  }
}

/**
 * Canonicalizes any valid public HTTP(S) URL into a stable site folder grouping key,
 * display name, homepage URL, color, and circular badge text.
 */
export function resolveSiteGroupingFromUrl(
  rawUrl: string,
  siteNameHint?: string
): SiteGroupingInfo | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const rawHost = parsed.hostname.toLowerCase();
    if (isDisallowedLocalHost(rawHost)) {
      return null;
    }

    const platform = detectPlatformFromUrl(parsed.toString());
    if (!platform) {
      return null;
    }

    if (platform !== 'other') {
      const preset = CORE_PLATFORM_BRANDS[platform];
      return {
        ...preset,
        platform
      };
    }

    for (const family of KNOWN_SITE_FAMILY_BRANDS) {
      if (family.pattern.test(rawHost)) {
        const homeUrl =
          family.preset.siteKey === 'missav.com'
            ? `${parsed.protocol}//${rawHost}/`
            : family.preset.homeUrl;
        return {
          ...family.preset,
          homeUrl,
          platform: 'other'
        };
      }
    }

    const registrableDomain = extractRegistrableDomain(rawHost);
    const derivedName =
      siteNameHint?.trim() || resolveSiteNameFromUrl(parsed.toString()) || registrableDomain;
    return {
      siteKey: registrableDomain,
      siteName: derivedName,
      domain: registrableDomain,
      homeUrl: `${parsed.protocol}//${rawHost}/`,
      platform: 'other',
      color: pickPaletteColorForKey(registrableDomain),
      badgeText: makeDefaultBadgeText(derivedName)
    };
  } catch {
    return null;
  }
}
