import type { DownloadPlatform, ErrorInfo } from '../../shared/types';
import { createErrorInfo } from '../ffmpeg/errorTranslator';
import { getPlatformLabel } from './platformDetector';

export interface TranslatedDownloadError {
  error: ErrorInfo;
  requiresAuth: boolean;
  authReason?: string;
}

/**
 * Translates raw yt-dlp stderr into friendly Chinese guidance and determines
 * whether the failure requires user authentication (triggering the on-demand
 * isolated platform login window).
 */
export function translateDownloadError(
  rawStderr: string,
  platform: DownloadPlatform | null,
  usedAuth = false,
  siteName?: string
): TranslatedDownloadError {
  const stderr = (rawStderr || '').trim();
  const lower = stderr.toLowerCase();
  const platformName = platform ? getPlatformLabel(platform, siteName) : '目标平台';

  // 1. YouTube anti-bot / age gate / private / members-only
  if (
    lower.includes("sign in to confirm you're not a bot") ||
    lower.includes('sign in to confirm you’re not a bot') ||
    lower.includes('confirm you are not a bot')
  ) {
    return {
      requiresAuth: true,
      authReason: 'YouTube 人机验证',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        'YouTube 触发了人机验证（常见于代理/共享 IP）',
        usedAuth
          ? '当前登录态可能已过期，请重新登录 YouTube 账号或更换代理节点后重试。'
          : '请点击「登录 YouTube 并重试」，使用隔离登录窗验证账号后即可继续下载。',
        stderr,
        true
      )
    };
  }

  if (
    lower.includes('sign in to confirm your age') ||
    lower.includes('age-restricted') ||
    lower.includes('inappropriate for some users') ||
    lower.includes('nsfw') ||
    lower.includes('adult content')
  ) {
    return {
      requiresAuth: true,
      authReason: '年龄或敏感内容限制',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        `${platformName} 该视频存在年龄或敏感内容限制，需要登录账号才能访问`,
        `请点击「登录 ${platformName} 并重试」，登录符合权限的账号后将自动重新下载。`,
        stderr,
        true
      )
    };
  }

  if (
    lower.includes('private video') ||
    lower.includes('members-only') ||
    lower.includes('join this channel to get access') ||
    lower.includes('protected tweets') ||
    lower.includes('this tweet is from a protected account') ||
    lower.includes('only available to followers') ||
    lower.includes('login required') ||
    lower.includes('you need to log in') ||
    lower.includes('need login') ||
    lower.includes('code -101') ||
    lower.includes('requires authentication') ||
    lower.includes('please log in') ||
    lower.includes('must be logged in')
  ) {
    return {
      requiresAuth: true,
      authReason: '私有或需权限内容',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        `${platformName} 该内容需要登录权限或关注/会员身份才能下载`,
        usedAuth
          ? `当前已登录的 ${platformName} 账号可能缺少访问权限或会话已失效，请重新登录后重试。`
          : `请点击「登录 ${platformName} 并重试」，完成登录后将自动使用隔离会话续传下载。`,
        stderr,
        true
      )
    };
  }

  // 2. X / Twitter guest rate-limit or auth wall
  if (
    platform === 'x' &&
    (lower.includes('http error 429') ||
      lower.includes('rate limit') ||
      lower.includes('guest token') ||
      lower.includes('no video could be found in this tweet') ||
      lower.includes('status 401') ||
      lower.includes('http error 403'))
  ) {
    return {
      requiresAuth: true,
      authReason: 'X 游客接口受限或需登录',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        'X (Twitter) 游客接口受限或该推文需要登录后查看',
        usedAuth
          ? '请确认该推文确实包含视频且未删除，或重新登录 X 账号后重试。'
          : '请点击「登录 X 并重试」，登录 X 账号可有效绕过游客限流和敏感内容拦截。',
        stderr,
        true
      )
    };
  }

  // 3. Xiaohongshu anti-bot / xsec_token / login wall
  if (
    platform === 'xiaohongshu' &&
    (lower.includes('unable to extract initial state') ||
      lower.includes('no video formats found') ||
      lower.includes('captcha') ||
      lower.includes('http error 403') ||
      lower.includes('http error 461') ||
      lower.includes('verify') ||
      lower.includes('security'))
  ) {
    return {
      requiresAuth: true,
      authReason: '小红书风控或链接缺少分享令牌',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        '小红书解析被拦截或未读取到视频流（常见于风控/登录墙或链接缺少 xsec_token）',
        '建议：1) 点击「登录小红书并重试」扫码登录；2) 请从 App 或网页「分享」按钮复制包含 xsec_token 的完整链接（图文笔记暂不支持视频下载）。',
        stderr,
        true
      )
    };
  }

  // 4. Bilibili VIP / region / login
  if (
    platform === 'bilibili' &&
    (lower.includes('vip') ||
      lower.includes('大会员') ||
      lower.includes('http error 412') ||
      lower.includes('http error 403') ||
      lower.includes('-404') ||
      lower.includes('-10403'))
  ) {
    const isRegion = lower.includes('-10403') || lower.includes('area') || lower.includes('地区');
    if (isRegion) {
      return {
        requiresAuth: false,
        error: createErrorInfo(
          'DOWNLOAD_REGION_BLOCKED',
          'B 站该番剧或视频存在地区版权限制',
          '请检查当前网络/代理所在地区是否支持观看该视频。',
          stderr,
          true
        )
      };
    }
    return {
      requiresAuth: true,
      authReason: 'B 站登录/大会员或风控校验',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        'B 站返回访问受限（可能需要登录账号、大会员权限或触发风控）',
        '请点击「登录 B站 并重试」扫码登录；若为大会员专享内容需使用对应大会员账号。',
        stderr,
        true
      )
    };
  }

  // 4.5 Douyin fresh cookies / anti-bot verification
  if (
    platform === 'douyin' &&
    (lower.includes('fresh cookies') ||
      lower.includes('not necessarily logged in') ||
      lower.includes('ttwid') ||
      lower.includes('ac_nonce') ||
      lower.includes('captcha') ||
      lower.includes('verify') ||
      lower.includes('unable to extract') ||
      lower.includes('http error 403'))
  ) {
    return {
      requiresAuth: true,
      authReason: '抖音需要新鲜浏览器 Cookie 或滑块验证',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        '抖音解析需要有效的浏览器新鲜 Cookie（或触发了验证）',
        usedAuth
          ? '当前保存的抖音 Cookie 可能已过期，请点击「登录 抖音 并重试」重新打开隔离窗口刷新验证后关闭，或导入最新 cookies.txt。'
          : '请点击「登录 抖音 并重试」在隔离窗口扫码登录（或加载页面/通过滑块验证后关闭窗口），应用将自动导出新鲜 Cookie 重试下载。',
        stderr,
        true
      )
    };
  }

  // 4.6 TikTok fresh cookies / IP block / captcha
  if (
    platform === 'tiktok' &&
    (lower.includes('fresh cookies') ||
      lower.includes('your ip address is blocked') ||
      lower.includes('captcha') ||
      lower.includes('status code 10204') ||
      lower.includes('unable to extract webpage video data') ||
      lower.includes('http error 403'))
  ) {
    return {
      requiresAuth: true,
      authReason: 'TikTok 风控限流或需要登录会话',
      error: createErrorInfo(
        'DOWNLOAD_AUTH_REQUIRED',
        'TikTok 触发风控拦截、IP 限制或需要验证 Cookie',
        '请点击「登录 TikTok 并重试」完成登录验证后重试，或切换干净的代理节点。',
        stderr,
        true
      )
    };
  }

  // 5. Missing JS runtime (YouTube EJS)
  if (
    lower.includes('javascript runtime') ||
    lower.includes('js runtime') ||
    lower.includes('deno') && lower.includes('not found') ||
    lower.includes('n challenge') ||
    lower.includes('nsig extraction failed')
  ) {
    return {
      requiresAuth: false,
      error: createErrorInfo(
        'DOWNLOAD_JS_RUNTIME_MISSING',
        'YouTube 视频解密需要 JavaScript 运行时（Deno）支持',
        '请打开右上角「设置」检查 Deno 运行时状态，或点击「更新 yt-dlp」后重试。',
        stderr,
        true
      )
    };
  }

  // 6. Network / Proxy / Timeout
  if (
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('proxyerror') ||
    lower.includes('unable to connect to proxy') ||
    lower.includes('connection refused') ||
    lower.includes('connection reset') ||
    lower.includes('name or service not known') ||
    lower.includes('getaddrinfo failed') ||
    lower.includes('unable to download webpage') ||
    lower.includes('ssl:') ||
    lower.includes('certificate verify failed')
  ) {
    const needsProxyHint = platform === 'youtube' || platform === 'x' || platform === 'tiktok';
    const isOther = platform === 'other';
    return {
      requiresAuth: false,
      error: createErrorInfo(
        'DOWNLOAD_NETWORK_ERROR',
        `无法连接到 ${platformName} 服务器（网络超时或代理异常）`,
        needsProxyHint
          ? '请检查本地代理工具是否开启，并在「设置 / 代理配置」中切换系统代理或填写正确的 HTTP/SOCKS5 代理地址。'
          : isOther
            ? '请检查网络连接；访问海外站点请开启系统/自定义代理，访问国内站点可尝试切换为「直连」。'
            : '请检查网络连接是否正常，如开启了全局代理可尝试切换为「直连」后重试。',
        stderr,
        true
      )
    };
  }

  // 7. Missing FFmpeg for stream merging
  if (lower.includes('ffmpeg is not installed') || lower.includes('ffmpeg not found')) {
    return {
      requiresAuth: false,
      error: createErrorInfo(
        'FFMPEG_NOT_FOUND',
        '合并高清音视频流时未找到可用的 FFmpeg',
        '请打开右上角「设置」确认 FFmpeg 内核状态正常后重试。',
        stderr,
        true
      )
    };
  }

  // 8. Deleted / Unavailable / Unsupported URL
  if (
    lower.includes('video unavailable') ||
    lower.includes('has been removed') ||
    lower.includes('does not exist') ||
    lower.includes('http error 404')
  ) {
    return {
      requiresAuth: false,
      error: createErrorInfo(
        'DOWNLOAD_VIDEO_UNAVAILABLE',
        `${platformName} 该视频已被删除或不可访问`,
        '请确认原链接在浏览器中可以正常播放。',
        stderr,
        false
      )
    };
  }

  if (lower.includes('unsupported url')) {
    return {
      requiresAuth: false,
      error: createErrorInfo(
        'DOWNLOAD_UNSUPPORTED_URL',
        '暂不支持解析该链接地址',
        '请粘贴来自 YouTube、X、B 站、小红书、抖音、TikTok 或 yt-dlp 支持站点的具体视频详情页链接。',
        stderr,
        false
      )
    };
  }

  // 9. Generic fallback
  return {
    requiresAuth: false,
    error: createErrorInfo(
      'DOWNLOAD_FAILED',
      `下载 ${platformName} 视频失败`,
      '可先在「设置」中一键更新 yt-dlp 内核到最新版本，或展开技术日志排查具体原因。',
      stderr || 'yt-dlp returned a non-zero exit code without stderr details.',
      true
    )
  };
}
