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
  badgeClass: string;
  dotColor: string;
  loginHint: string;
  sampleHint: string;
}

export const PLATFORM_ORDER: readonly DownloadPlatform[] = [
  'youtube',
  'x',
  'bilibili',
  'xiaohongshu'
] as const;

export const PLATFORM_UI_MAP: Record<DownloadPlatform, PlatformUiInfo> = {
  youtube: {
    id: 'youtube',
    label: 'YouTube',
    shortLabel: 'YouTube',
    folderName: 'YouTube',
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
    badgeClass: 'bg-rose-500/12 text-rose-600 border-rose-500/20',
    dotColor: '#FF2442',
    loginHint: '支持直接粘贴带文案的分享链接；遇到风控或登录墙时扫码登录重试',
    sampleHint: 'xiaohongshu.com / xhslink.com'
  }
};

export const PLATFORM_FILTER_TABS: Array<{ id: DownloadPlatformFilter; label: string }> = [
  { id: 'all', label: '全部平台' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'x', label: 'X' },
  { id: 'bilibili', label: 'B站' },
  { id: 'xiaohongshu', label: '小红书' }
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

const TRAILING_PUNCT_RE = /[，。！？；：、）】》”’"'.,!?;:)\]>]+$/u;
const URL_RE = /https?:\/\/[^\s<>"'`\u3000\u3001\u3002\uff0c\uff01\uff1f\uff1b\uff1a\u3010\u3011]+/giu;

export interface DetectedInputUrl {
  url: string;
  platform: DownloadPlatform | null;
}

export function detectClientPlatform(rawUrl: string): DownloadPlatform | null {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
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
    return null;
  } catch {
    return null;
  }
}

export function extractClientUrlsWithPlatform(rawInput: string): DetectedInputUrl[] {
  if (!rawInput.trim()) return [];
  const matches = rawInput.match(URL_RE) ?? [];
  const seen = new Set<string>();
  const results: DetectedInputUrl[] = [];

  for (const raw of matches) {
    const cleaned = raw.trim().replace(TRAILING_PUNCT_RE, '');
    if (!cleaned) continue;
    try {
      const normalized = new URL(cleaned).toString();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      results.push({
        url: normalized,
        platform: detectClientPlatform(normalized)
      });
    } catch {
      // Ignore invalid candidates
    }
  }

  return results;
}
