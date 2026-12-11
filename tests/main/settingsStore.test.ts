import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsStore } from '@main/storage/settingsStore';
import { DEFAULT_APP_SETTINGS } from '@shared/types';

describe('SettingsStore', () => {
  const tempDirs: string[] = [];

  async function createTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-settings-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('returns default settings when config file does not exist', async () => {
    const dir = await createTempDir();
    const store = new SettingsStore({ configDir: dir });

    const loaded = await store.load();
    expect(loaded).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('persists updates atomically and survives reload', async () => {
    const dir = await createTempDir();
    const store = new SettingsStore({ configDir: dir });

    const updated = await store.update({
      customFfmpegPath: '  /opt/homebrew/bin/ffmpeg  ',
      customFfprobePath: '   ',
      batchConcurrency: 4,
      proxyCacheQuotaMb: 2048,
      enableHwAccel: false
    });

    expect(updated.customFfmpegPath).toBe('/opt/homebrew/bin/ffmpeg');
    expect(updated.customFfprobePath).toBeNull();
    expect(updated.batchConcurrency).toBe(4);
    expect(updated.proxyCacheQuotaMb).toBe(2048);
    expect(updated.enableHwAccel).toBe(false);

    const store2 = new SettingsStore({ configDir: dir });
    const reloaded = await store2.load();
    expect(reloaded).toEqual(updated);

    const raw = JSON.parse(await readFile(store.getFilePath(), 'utf8')) as Record<string, unknown>;
    expect(raw.batchConcurrency).toBe(4);
  });

  it('recovers cleanly from malformed JSON on disk', async () => {
    const dir = await createTempDir();
    const store = new SettingsStore({ configDir: dir });
    await writeFile(store.getFilePath(), '{ broken json !!!', 'utf8');

    const loaded = await store.load();
    expect(loaded).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('rejects out-of-range settings updates via Zod validation', async () => {
    const dir = await createTempDir();
    const store = new SettingsStore({ configDir: dir });

    await expect(store.update({ batchConcurrency: 9 })).rejects.toThrow();
    await expect(store.update({ proxyCacheQuotaMb: 64 })).rejects.toThrow();
  });
});
