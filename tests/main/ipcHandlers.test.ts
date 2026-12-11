import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { IpcContext, IpcRouter } from '@main/ipc';
import { createMediaIpcRegistrar } from '@main/ipc/mediaIpc';
import { createSettingsIpcRegistrar } from '@main/ipc/settingsIpc';
import { MediaRuntime } from '@main/media/mediaRuntime';
import { IpcChannels, type IpcChannelName } from '@shared/ipc';
import type { ProxyState } from '@shared/types';

const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('mediaIpc & settingsIpc integration', () => {
  const tempDirs: string[] = [];
  const runtimes: MediaRuntime[] = [];

  async function createHarness() {
    const userDataDir = await mkdtemp(join(tmpdir(), 'ffpgx-ipc-'));
    tempDirs.push(userDataDir);

    const emitted: Array<{ channel: IpcChannelName; payload: unknown }> = [];
    const cleanups: Array<() => void | Promise<void>> = [];

    const runtime = new MediaRuntime({
      userDataDir,
      isPackaged: false,
      resourcesPath: process.cwd(),
      appRootPath: process.cwd(),
      onProxyProgress: (state) => {
        emitted.push({ channel: IpcChannels.MEDIA_PROXY_PROGRESS, payload: state });
      }
    });
    runtimes.push(runtime);

    const handlers = new Map<IpcChannelName, (event: unknown, ...args: unknown[]) => unknown>();
    const router: IpcRouter = {
      handle(channel, handler) {
        handlers.set(channel, handler as (event: unknown, ...args: unknown[]) => unknown);
      }
    };

    const context: IpcContext = {
      getMainWindow: () => null,
      registerCleanup: (hook) => {
        cleanups.push(hook);
        return () => undefined;
      },
      emitToRenderer: (channel, payload) => {
        emitted.push({ channel, payload });
      }
    };

    const registerMedia = createMediaIpcRegistrar({
      getRuntime: async () => runtime
    });
    const registerSettings = createSettingsIpcRegistrar({
      getRuntime: async () => runtime
    });

    await registerSettings(router, context);
    await registerMedia(router, context);

    async function invoke<T = unknown>(channel: IpcChannelName, ...args: unknown[]): Promise<T> {
      const fn = handlers.get(channel);
      if (!fn) {
        throw new Error(`Missing handler for ${channel}`);
      }
      return (await fn({}, ...args)) as T;
    }

    return { userDataDir, runtime, invoke, emitted };
  }

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((r) => r.shutdown()));
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('imports mixed fixtures, triggers proxy for MKV/HEVC, exports valid JSON, and clears cache', async () => {
    const { userDataDir, runtime, invoke, emitted } = await createHarness();

    // 1. Settings IPC check
    const binStatusRes = await invoke<{ ok: true; data: { resolved: boolean; ffmpegPath: string } }>(
      IpcChannels.SETTINGS_GET_BINARY_STATUS
    );
    expect(binStatusRes.ok).toBe(true);
    expect(binStatusRes.data.resolved).toBe(true);

    const hwRes = await invoke<{ ok: true; data: { probeDurationMs: number; summaryLabel: string } }>(
      IpcChannels.SETTINGS_DETECT_HW_ACCEL,
      false
    );
    expect(hwRes.ok).toBe(true);
    expect(hwRes.data.probeDurationMs).toBeGreaterThan(0);
    expect(hwRes.data.summaryLabel).toBeTruthy();

    // 2. Import mixed files (valid MP4 + non-native MKV/HEVC + nonexistent)
    const importRes = await invoke<{
      ok: true;
      data: {
        imported: Array<{
          id: string;
          fileName: string;
          streamUrl: string;
          thumbnailUrl?: string;
          proxy?: ProxyState;
        }>;
        failed: Array<{ filePath: string; error: { code: string } }>;
      };
    }>(IpcChannels.MEDIA_IMPORT_FILES, [
      `${FIXTURES_DIR}/sample_1080p.mp4`,
      `${FIXTURES_DIR}/sample_hevc.mkv`,
      `${FIXTURES_DIR}/does_not_exist.mp4`
    ]);

    expect(importRes.ok).toBe(true);
    expect(importRes.data.imported).toHaveLength(2);
    expect(importRes.data.failed).toHaveLength(1);
    expect(importRes.data.failed[0]?.error.code).toBe('FILE_NOT_FOUND');

    const mp4Item = importRes.data.imported.find((x) => x.fileName === 'sample_1080p.mp4')!;
    const mkvItem = importRes.data.imported.find((x) => x.fileName === 'sample_hevc.mkv')!;

    expect(mp4Item.streamUrl).toContain('http://127.0.0.1:');
    expect(mp4Item.thumbnailUrl).toContain('http://127.0.0.1:');
    expect(mp4Item.proxy).toBeUndefined();
    expect(mkvItem.proxy).toBeDefined();

    // Wait for background proxy completion
    const deadline = Date.now() + 10000;
    let proxyReady: ProxyState | null = null;
    while (Date.now() < deadline) {
      const stateRes = await invoke<{ ok: true; data: ProxyState | null }>(
        IpcChannels.MEDIA_GET_PROXY_STATE,
        mkvItem.id
      );
      if (stateRes.data?.status === 'ready') {
        proxyReady = stateRes.data;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(proxyReady?.status).toBe('ready');
    expect(proxyReady?.streamUrl).toContain('http://127.0.0.1:');
    expect(emitted.some((e) => e.channel === IpcChannels.MEDIA_PROXY_PROGRESS)).toBe(true);

    // 3. Probe + Export Video Info JSON
    const probeRes = await invoke<{ ok: true; data: Record<string, unknown> }>(
      IpcChannels.MEDIA_PROBE,
      `${FIXTURES_DIR}/sample_1080p.mp4`
    );
    expect(probeRes.ok).toBe(true);

    const jsonOutPath = join(userDataDir, 'exported-info.json');
    const exportRes = await invoke<{ ok: true; data: { canceled: boolean; savedPath: string } }>(
      IpcChannels.MEDIA_EXPORT_INFO_JSON,
      { mediaInfo: probeRes.data, targetPath: jsonOutPath }
    );
    expect(exportRes.ok).toBe(true);
    expect(exportRes.data.canceled).toBe(false);
    expect(exportRes.data.savedPath).toBe(jsonOutPath);

    const parsedJson = JSON.parse(await readFile(jsonOutPath, 'utf8')) as Record<string, unknown>;
    expect(parsedJson.fileName).toBe('sample_1080p.mp4');
    expect(parsedJson.summary).toBeDefined();
    expect(parsedJson.streams).toBeDefined();
    expect(parsedJson.rawFfprobe).toBeDefined();

    // 4. Cache stats & clear cache
    const statsBefore = await invoke<{ ok: true; data: { totalBytes: number; fileCount: number } }>(
      IpcChannels.SETTINGS_GET_CACHE_STATS
    );
    expect(statsBefore.data.totalBytes).toBeGreaterThan(0);
    expect(statsBefore.data.fileCount).toBeGreaterThan(0);

    const statsAfter = await invoke<{ ok: true; data: { totalBytes: number; fileCount: number } }>(
      IpcChannels.SETTINGS_CLEAR_CACHE,
      'all'
    );
    expect(statsAfter.data.totalBytes).toBe(0);
    expect(statsAfter.data.fileCount).toBe(0);
    expect(runtime).toBeDefined();
  });
});
