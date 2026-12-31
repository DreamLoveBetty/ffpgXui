export interface ChromiumClientHints {
  secChUa: string;
  secChUaMobile: string;
  secChUaPlatform: string;
}

export interface SessionHeaderHooksLike {
  getUserAgent(): string;
  setUserAgent(userAgent: string, acceptLanguages?: string): void;
  webRequest?: {
    onBeforeSendHeaders(
      filter: { urls: string[] },
      listener: (
        details: { requestHeaders: Record<string, string> },
        callback: (response: { requestHeaders?: Record<string, string> }) => void
      ) => void
    ): void;
  };
}

export interface AppUserAgentLike {
  userAgentFallback?: string;
}

const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'] as const;
const GREASE_VERSIONS = ['8', '99', '24'] as const;
const GREASE_ORDERS: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0]
];

const installedSessions = new WeakSet<object>();

/**
 * Strips `Electron/<ver>` and `ffpgxui/<ver>` tokens from Chromium's User-Agent string.
 */
export function sanitizeBrowserUserAgent(rawUa: string): string {
  return rawUa
    .replace(/\sElectron\/[^\s]+/gi, '')
    .replace(/\sffpgxui\/[^\s]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function extractChromeVersionFromUa(ua: string): string | undefined {
  const match = ua.match(/Chrome\/(\d+(?:\.\d+)*)/i);
  return match?.[1];
}

/**
 * Matches Chromium's deterministic `GenerateBrandVersionList` grease algorithm
 * (`components/embedder_support/user_agent_utils.cc`) so top-level HTTPS navigation
 * requests emit the exact same `Sec-CH-UA` brand string as Blink subresource `fetch()`
 * and `navigator.userAgentData`.
 */
export function buildChromiumSecChUa(chromeVersion?: string): string {
  const rawMajor = String(chromeVersion ?? process.versions.chrome ?? '130').split('.')[0] ?? '130';
  const parsedMajor = Number.parseInt(rawMajor, 10);
  const seed = Number.isFinite(parsedMajor) && parsedMajor > 0 ? parsedMajor : 130;

  const escapeChar = (ch: string): string => (ch === '\\' || ch === '"' ? `\\${ch}` : ch);
  const greasyBrand = `Not${escapeChar(GREASE_CHARS[seed % GREASE_CHARS.length]!)}A${escapeChar(
    GREASE_CHARS[(seed + 1) % GREASE_CHARS.length]!
  )}Brand`;
  const greasyVersion = GREASE_VERSIONS[seed % GREASE_VERSIONS.length]!;
  const order = GREASE_ORDERS[seed % GREASE_ORDERS.length]!;

  const pairs: string[] = [];
  for (const slot of order) {
    if (slot === 0) {
      pairs.push(`"${greasyBrand}";v="${greasyVersion}"`);
    } else if (slot === 1) {
      pairs.push(`"Chromium";v="${seed}"`);
    }
  }
  return pairs.join(', ');
}

export function buildChromiumClientHints(options?: {
  chromeVersion?: string;
  platform?: NodeJS.Platform;
}): ChromiumClientHints {
  const platform = options?.platform ?? process.platform;
  const platformLabel =
    platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux';
  return {
    secChUa: buildChromiumSecChUa(options?.chromeVersion),
    secChUaMobile: '?0',
    secChUaPlatform: `"${platformLabel}"`
  };
}

/**
 * Sets Electron's process-wide default User-Agent fallback so all windows, sessions,
 * iframes, and Workers inherit a clean Chromium UA without per-navigation overrides.
 */
export function applyGlobalUserAgentFallback(electronApp: AppUserAgentLike): string | null {
  if (typeof electronApp.userAgentFallback !== 'string' || !electronApp.userAgentFallback.trim()) {
    return null;
  }
  const cleanUa = sanitizeBrowserUserAgent(electronApp.userAgentFallback);
  if (cleanUa && cleanUa !== electronApp.userAgentFallback) {
    electronApp.userAgentFallback = cleanUa;
  }
  return cleanUa;
}

function findHeaderKey(headers: Record<string, string>, lowerTarget: string): string | undefined {
  return Object.keys(headers).find((key) => key.toLowerCase() === lowerTarget);
}

/**
 * Configures a session partition with a clean Chromium User-Agent and restores consistent
 * `Sec-CH-UA*` Client Hint headers on top-level HTTPS navigations and reloads.
 *
 * In Electron, modifying `session.setUserAgent` or `app.userAgentFallback` causes Chromium's
 * browser-process `NavigationRequest` to omit `Sec-CH-UA*` on top-level document GET/reload
 * requests while Blink's renderer still sends them on `fetch()`/XHR subresources, breaking
 * header-bound clearance cookies (such as Cloudflare `cf_clearance`) across page refreshes.
 */
export function installConsistentClientHintsOnSession(
  partitionSession: SessionHeaderHooksLike,
  options?: { chromeVersion?: string; platform?: NodeJS.Platform }
): string {
  const cleanUa = sanitizeBrowserUserAgent(partitionSession.getUserAgent());
  partitionSession.setUserAgent(cleanUa);

  if (
    !installedSessions.has(partitionSession) &&
    partitionSession.webRequest &&
    typeof partitionSession.webRequest.onBeforeSendHeaders === 'function'
  ) {
    installedSessions.add(partitionSession);
    const chromeVersion =
      options?.chromeVersion ?? process.versions.chrome ?? extractChromeVersionFromUa(cleanUa);
    const cached = buildChromiumClientHints({
      chromeVersion,
      platform: options?.platform
    });

    partitionSession.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (details, callback) => {
      const headers = { ...details.requestHeaders };
      const existingChUaKey = findHeaderKey(headers, 'sec-ch-ua');
      const existingMobileKey = findHeaderKey(headers, 'sec-ch-ua-mobile');
      const existingPlatformKey = findHeaderKey(headers, 'sec-ch-ua-platform');

      if (existingChUaKey && headers[existingChUaKey]) {
        cached.secChUa = headers[existingChUaKey];
        if (existingMobileKey && headers[existingMobileKey]) {
          cached.secChUaMobile = headers[existingMobileKey];
        }
        if (existingPlatformKey && headers[existingPlatformKey]) {
          cached.secChUaPlatform = headers[existingPlatformKey];
        }
      } else {
        headers['Sec-CH-UA'] = cached.secChUa;
        if (!existingMobileKey) {
          headers['Sec-CH-UA-Mobile'] = cached.secChUaMobile;
        }
        if (!existingPlatformKey) {
          headers['Sec-CH-UA-Platform'] = cached.secChUaPlatform;
        }
      }

      callback({ requestHeaders: headers });
    });
  }

  return cleanUa;
}
