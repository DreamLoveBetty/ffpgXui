import type {
  DownloadPlatform,
  DownloadPlatformFilter,
  DownloadQualityPreset
} from '@shared/types';

export interface PlatformUiInfo {
  id: DownloadPlatform;
  label: string;
  shortLabel: string;
  folderName: string;
  supportsLoginWindow: boolean;
  badgeClass: string;
  dotColor: string;
  loginHint: string;
  sampleHint: string;
}

export const PLATFORM_ORDER: readonly DownloadPlatform[] = [
  'youtube',
  'x',
  'bilibili',
  'xiaohongshu',
  'douyin',
  'tiktok',
  'other'
] as const;

export const PLATFORM_UI_MAP: Record<DownloadPlatform, PlatformUiInfo> = {
  youtube: {
    id: 'youtube',
    label: 'YouTube',
    shortLabel: 'YouTube',
    folderName: 'YouTube',
    supportsLoginWindow: true,
    badgeClass: 'bg-red-500/12 text-red-600 border-red-500/20',
    dotColor: '#EF4444',
    loginHint: '公开视频免登直下；年龄限制、会员视频或代理触发人机验证时登录',
    sampleHint: 'youtube.com / youtu.be'
  },
  x: {
    id: 'x',
    label: 'X (Twitter)',
    shortLabel: 'X',
    folderName: 'X',
    supportsLoginWindow: true,
    badgeClass: 'bg-zinc-500/15 text-ink border-line/20',
    dotColor: '#52525B',
    loginHint: '公开推文视频免登直下；敏感内容、锁推或触发游客限流时登录',
    sampleHint: 'x.com / twitter.com'
  },
  bilibili: {
    id: 'bilibili',
    label: 'B站',
    shortLabel: 'B站',
    folderName: 'Bilibili',
    supportsLoginWindow: true,
    badgeClass: 'bg-pink-500/12 text-pink-600 border-pink-500/20',
    dotColor: '#FB7299',
    loginHint: '公开视频免登可下 480P，扫码登录可解锁 1080P / 4K 高清流',
    sampleHint: 'bilibili.com / b23.tv'
  },
  xiaohongshu: {
    id: 'xiaohongshu',
    label: '小红书',
    shortLabel: '小红书',
    folderName: 'Xiaohongshu',
    supportsLoginWindow: true,
    badgeClass: 'bg-rose-500/12 text-rose-600 border-rose-500/20',
    dotColor: '#FF2442',
    loginHint: '支持直接粘贴带文案的分享链接；遇到风控或登录墙时扫码登录重试',
    sampleHint: 'xiaohongshu.com / xhslink.com'
  },
  douyin: {
    id: 'douyin',
    label: '抖音',
    shortLabel: '抖音',
    folderName: 'Douyin',
    supportsLoginWindow: true,
    badgeClass: 'bg-slate-800/12 text-ink border-slate-500/25 dark:bg-slate-200/15',
    dotColor: '#111827',
    loginHint: '支持直接粘贴抖音分享文案与 v.douyin.com 短链；需要新鲜 Cookie 时可在隔离窗口完成验证/扫码登录',
    sampleHint: 'douyin.com / v.douyin.com / iesdouyin.com'
  },
  tiktok: {
    id: 'tiktok',
    label: 'TikTok',
    shortLabel: 'TikTok',
    folderName: 'TikTok',
    supportsLoginWindow: true,
    badgeClass: 'bg-teal-500/12 text-teal-700 border-teal-500/25 dark:text-teal-300',
    dotColor: '#00B8A9',
    loginHint: '支持 tiktok.com / vm.tiktok.com 短链；访问需开启代理，遇风控或年龄限制可隔离窗口登录',
    sampleHint: 'tiktok.com / vm.tiktok.com'
  },
  other: {
    id: 'other',
    label: '通用站点',
    shortLabel: '其他站点',
    folderName: 'Other',
    supportsLoginWindow: false,
    badgeClass: 'bg-indigo-500/12 text-indigo-700 border-indigo-500/25 dark:text-indigo-300',
    dotColor: '#6366F1',
    loginHint: '支持 PornHub、XVideos、XHamster、Instagram、Twitch 等 1,700+ 站点，按站点名自动归档；需登录站点可导入 cookies.txt',
    sampleHint: 'pornhub.com / xvideos.com / xhamster.com / twitch.tv 等'
  }
};

export const PLATFORM_FILTER_TABS: Array<{ id: DownloadPlatformFilter; label: string }> = [
  { id: 'all', label: '全部平台' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'x', label: 'X' },
  { id: 'bilibili', label: 'B站' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'douyin', label: '抖音' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'other', label: '其他站点' }
];

export const QUALITY_PRESET_OPTIONS: Array<{
  value: DownloadQualityPreset;
  label: string;
  shortLabel: string;
}> = [
  { value: 'best', label: '最佳画质（自动合并 MP4）', shortLabel: '最佳画质' },
  { value: '2160p', label: '4K 超清（最高 2160p）', shortLabel: '4K 2160p' },
  { value: '1080p', label: '全高清（最高 1080p）', shortLabel: '1080p' },
  { value: '720p', label: '高清（最高 720p）', shortLabel: '720p' },
  { value: '480p', label: '标清（最高 480p）', shortLabel: '480p' },
  { value: 'audio-mp3', label: '仅提取音频（MP3）', shortLabel: '音频 MP3' },
  { value: 'audio-m4a', label: '仅提取音频（M4A）', shortLabel: '音频 M4A' }
];

const TRAILING_PUNCTUATION_RE = /[，。！？；：、）】》”’"'.,!?;:)\]>]+$/u;
const URL_RE =
  /https?:\/\/[^\s<>"'`\u3000\u3001\u3002\uff0c\uff01\uff1f\uff1b\uff1a\u3010\u3011\u4e00-\u9fff]+/giu;

const CLIENT_STRIP_PREFIXES = new Set([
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

const CLIENT_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'co.jp',
  'com.au',
  'com.tw',
  'com.hk'
]);

const CLIENT_SITE_MAP: Record<string, string> = {
  'xhaccess.com': 'XHamster',
  'redtube.com': 'RedTube',
  'youporn.com': 'YouPorn',
  'eporner.com': 'EPorner',
  'tube8.com': 'Tube8',
  'chaturbate.com': 'Chaturbate',
  'jable.tv': 'Jable',
  'hanime1.me': 'Hanime',
  'instagram.com': 'Instagram',
  'facebook.com': 'Facebook',
  'fb.watch': 'Facebook',
  'reddit.com': 'Reddit',
  'v.redd.it': 'Reddit',
  'twitch.tv': 'Twitch',
  'vimeo.com': 'Vimeo',
  'dailymotion.com': 'Dailymotion',
  'weibo.com': 'Weibo',
  'weibo.cn': 'Weibo',
  'nicovideo.jp': 'Niconico',
  'pinterest.com': 'Pinterest',
  'soundcloud.com': 'SoundCloud',
  'kick.com': 'Kick',
  'rumble.com': 'Rumble',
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
  'rutube.ru': 'Rutube',
  'ted.com': 'TED'
};

const CLIENT_FAMILY_MATCHERS: Array<[RegExp, string]> = [
  [/^(?:[^.]+\.)*pornhub\.[a-z0-9-]+$/i, 'PornHub'],
  [/^(?:[^.]+\.)*xvideos\d*\.[a-z0-9-]+$/i, 'XVideos'],
  [/^(?:[^.]+\.)*xhamster\d*\.[a-z0-9-]+$/i, 'XHamster'],
  [/^(?:[^.]+\.)*xnxx\d*\.[a-z0-9-]+$/i, 'XNXX'],
  [/^(?:[^.]+\.)*spankbang\.[a-z0-9-]+$/i, 'SpankBang'],
  [/^(?:[^.]+\.)*missav\.[a-z0-9-]+$/i, 'MissAV'],
  [/^(?:[^.]+\.)*hanime\d*\.tv$/i, 'Hanime']
];

export interface DetectedInputUrl {
  url: string;
  platform: DownloadPlatform | null;
  siteName?: string;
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

export function detectClientPlatform(rawUrl: string): DownloadPlatform | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const rawHost = parsed.hostname.toLowerCase();
    if (isDisallowedLocalHost(rawHost)) {
      return null;
    }
    const host = rawHost.replace(/^www\./, '');
    if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com'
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
      host === 'vxtwitter.com'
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

export function resolveClientSiteName(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    let host = parsed.hostname.toLowerCase();
    const parts = host.split('.').filter(Boolean);
    while (parts.length > 2 && CLIENT_STRIP_PREFIXES.has(parts[0]!)) {
      parts.shift();
    }
    host = parts.join('.');

    if (CLIENT_SITE_MAP[host]) {
      return CLIENT_SITE_MAP[host]!;
    }
    for (const [domain, brand] of Object.entries(CLIENT_SITE_MAP)) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return brand;
      }
    }
    for (const [regex, brand] of CLIENT_FAMILY_MATCHERS) {
      if (regex.test(host)) {
        return brand;
      }
    }

    const hostParts = host.split('.').filter(Boolean);
    let labelIndex = Math.max(0, hostParts.length - 2);
    if (hostParts.length >= 3) {
      const lastTwo = `${hostParts[hostParts.length - 2]}.${hostParts[hostParts.length - 1]}`;
      if (CLIENT_PUBLIC_SUFFIXES.has(lastTwo)) {
        labelIndex = hostParts.length - 3;
      }
    }
    const rawLabel = hostParts[labelIndex] ?? hostParts[0] ?? 'Other';
    const clean = rawLabel
      .split(/[-_]+/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join('')
      .replace(/[^A-Za-z0-9._-]/g, '');
    return clean || 'Other';
  } catch {
    return 'Other';
  }
}

export function extractClientUrlsWithPlatform(rawInput: string): DetectedInputUrl[] {
  if (!rawInput.trim()) return [];
  const matches = rawInput.match(URL_RE) ?? [];
  const seen = new Set<string>();
  const results: DetectedInputUrl[] = [];

  for (const raw of matches) {
    const cleaned = raw.trim().replace(TRAILING_PUNCTUATION_RE, '');
    if (!cleaned) continue;
    try {
      const normalized = new URL(cleaned).toString();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      const platform = detectClientPlatform(normalized);
      results.push({
        url: normalized,
        platform,
        ...(platform === 'other' ? { siteName: resolveClientSiteName(normalized) } : {})
      });
    } catch {
      // Ignore invalid candidates
    }
  }

  return results;
}

const CLIENT_CORE_SITE_KEYS: Record<
  Exclude<DownloadPlatform, 'other'>,
  { siteKey: string; siteName: string }
> = {
  youtube: { siteKey: 'youtube.com', siteName: 'YouTube' },
  x: { siteKey: 'x.com', siteName: 'X (Twitter)' },
  bilibili: { siteKey: 'bilibili.com', siteName: '哔哩哔哩' },
  xiaohongshu: { siteKey: 'xiaohongshu.com', siteName: '小红书' },
  douyin: { siteKey: 'douyin.com', siteName: '抖音' },
  tiktok: { siteKey: 'tiktok.com', siteName: 'TikTok' }
};

const CLIENT_FAMILY_SITE_KEYS: Array<[RegExp, { siteKey: string; siteName: string }]> = [
  [/^(?:[^.]+\.)*pornhub\.[a-z0-9-]+$/i, { siteKey: 'pornhub.com', siteName: 'PornHub' }],
  [/^(?:[^.]+\.)*xvideos\d*\.[a-z0-9-]+$/i, { siteKey: 'xvideos.com', siteName: 'XVideos' }],
  [
    /^(?:[^.]+\.)*(?:xhamster\d*\.[a-z0-9-]+|xhaccess\.com)$/i,
    { siteKey: 'xhamster.com', siteName: 'XHamster' }
  ],
  [/^(?:[^.]+\.)*xnxx\d*\.[a-z0-9-]+$/i, { siteKey: 'xnxx.com', siteName: 'XNXX' }],
  [/^(?:[^.]+\.)*spankbang\.[a-z0-9-]+$/i, { siteKey: 'spankbang.com', siteName: 'SpankBang' }],
  [/^(?:[^.]+\.)*missav\.[a-z0-9-]+$/i, { siteKey: 'missav.com', siteName: 'MissAV' }],
  [/^(?:[^.]+\.)*vimeo\.com$/i, { siteKey: 'vimeo.com', siteName: 'Vimeo' }],
  [/^(?:[^.]+\.)*twitch\.tv$/i, { siteKey: 'twitch.tv', siteName: 'Twitch' }],
  [/^(?:[^.]+\.)*instagram\.com$/i, { siteKey: 'instagram.com', siteName: 'Instagram' }],
  [
    /^(?:[^.]+\.)*(?:dailymotion\.com|dai\.ly)$/i,
    { siteKey: 'dailymotion.com', siteName: 'Dailymotion' }
  ]
];

export function resolveClientSiteKey(
  rawUrl: string,
  siteNameHint?: string
): { siteKey: string; siteName: string } | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const rawHost = parsed.hostname.toLowerCase();
    if (isDisallowedLocalHost(rawHost)) return null;

    const platform = detectClientPlatform(parsed.toString());
    if (!platform) return null;
    if (platform !== 'other') {
      return CLIENT_CORE_SITE_KEYS[platform];
    }

    for (const [regex, info] of CLIENT_FAMILY_SITE_KEYS) {
      if (regex.test(rawHost)) {
        return info;
      }
    }

    const parts = rawHost.split('.').filter(Boolean);
    let siteKey = rawHost;
    if (parts.length > 2) {
      const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
      siteKey =
        CLIENT_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3
          ? `${parts[parts.length - 3]}.${lastTwo}`
          : lastTwo;
    }
    return {
      siteKey,
      siteName: siteNameHint?.trim() || resolveClientSiteName(parsed.toString()) || siteKey
    };
  } catch {
    return null;
  }
}

export function normalizeClientBookmarkUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = '';
    if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    }
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}
