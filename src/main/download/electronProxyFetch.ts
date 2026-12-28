import type { DownloadProxyMode } from '../../shared/types';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const CUSTOM_PROXY_PARTITION = 'ffpgx-net-custom';
const DIRECT_PROXY_PARTITION = 'ffpgx-net-direct';

let lastCustomProxyRules: string | null = null;
let directSessionConfigured = false;
let proxySetupChain: Promise<void> = Promise.resolve();

export function isElectronRuntime(): boolean {
  return Boolean(process.versions.electron);
}

/**
 * Resolves a proxy-aware `fetch` implementation backed by Electron's Chromium network stack
 * (BoringSSL + HTTP/2 + HTTP/SOCKS5 custom proxy support) when running inside Electron,
 * avoiding macOS `/usr/bin/curl` LibreSSL `SSL_ERROR_SYSCALL` handshake failures.
 */
export async function resolveProxiedFetch(
  proxyMode: DownloadProxyMode,
  proxyUrl?: string | null
): Promise<FetchLike> {
  if (isElectronRuntime()) {
    try {
      const electron = await import('electron');
      const trimmedCustom = proxyUrl?.trim() ?? '';

      if (proxyMode === 'custom' && trimmedCustom && electron.session?.fromPartition) {
        const ses = electron.session.fromPartition(CUSTOM_PROXY_PARTITION);
        if (lastCustomProxyRules !== trimmedCustom) {
          const setup = proxySetupChain.then(async () => {
            if (lastCustomProxyRules === trimmedCustom) return;
            await ses.setProxy({
              mode: 'fixed_servers',
              proxyRules: trimmedCustom
            });
            await ses.closeAllConnections().catch(() => undefined);
            lastCustomProxyRules = trimmedCustom;
          });
          proxySetupChain = setup.catch(() => undefined);
          await setup;
        }
        return (targetUrl, init) => ses.fetch(targetUrl, init);
      }

      if (proxyMode === 'direct' && electron.session?.fromPartition) {
        const ses = electron.session.fromPartition(DIRECT_PROXY_PARTITION);
        if (!directSessionConfigured) {
          const setup = proxySetupChain.then(async () => {
            if (directSessionConfigured) return;
            await ses.setProxy({ mode: 'direct' });
            directSessionConfigured = true;
          });
          proxySetupChain = setup.catch(() => undefined);
          await setup;
        }
        return (targetUrl, init) => ses.fetch(targetUrl, init);
      }

      if (electron.net && typeof electron.net.fetch === 'function') {
        const netFetch = electron.net.fetch.bind(electron.net);
        return (targetUrl, init) => netFetch(targetUrl, init);
      }
    } catch {
      // Fallback to Node global fetch outside Electron runtime
    }
  }

  return (targetUrl, init) => globalThis.fetch(targetUrl, init);
}

export interface FetchRetryOptions {
  retries?: number;
  baseDelayMs?: number;
}

/**
 * Executes a fetch factory with automatic retry on transient network/TLS errors and 5xx statuses.
 * Uses a factory (`buildInit`) so per-attempt `AbortSignal.timeout()` starts fresh on each retry.
 */
export async function fetchWithRetry(
  fetchFn: FetchLike,
  url: string,
  buildInit: () => RequestInit,
  options: FetchRetryOptions = {}
): Promise<Response> {
  const retries = Math.max(0, Math.floor(options.retries ?? 2));
  const baseDelayMs = Math.max(0, Math.floor(options.baseDelayMs ?? 400));
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchFn(url, buildInit());
      if (res.status >= 500 && attempt < retries) {
        await res.body?.cancel().catch(() => undefined);
        if (baseDelayMs > 0) {
          await new Promise((r) => setTimeout(r, baseDelayMs * (attempt + 1)));
        }
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries && baseDelayMs > 0) {
        await new Promise((r) => setTimeout(r, baseDelayMs * (attempt + 1)));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
