import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppSettingsPatchSchema, AppSettingsSchema } from '../../shared/schemas';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../../shared/types';

export interface SettingsStoreOptions {
  configDir: string;
  fileName?: string;
}

/**
 * Persists user application settings atomically as JSON under `<configDir>/settings.json`.
 */
export class SettingsStore {
  private readonly filePath: string;
  private cached: AppSettings | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(options: SettingsStoreOptions) {
    this.filePath = join(options.configDir, options.fileName ?? 'settings.json');
  }

  getFilePath(): string {
    return this.filePath;
  }

  /**
   * Loads settings from disk, falling back cleanly to defaults if missing or invalid.
   */
  async load(): Promise<AppSettings> {
    try {
      const rawText = await readFile(this.filePath, 'utf8');
      const parsedJson = JSON.parse(rawText) as unknown;
      const merged = {
        ...DEFAULT_APP_SETTINGS,
        ...(typeof parsedJson === 'object' && parsedJson !== null ? parsedJson : {})
      };
      const result = AppSettingsSchema.safeParse(merged);
      if (result.success) {
        this.cached = result.data;
        return { ...result.data };
      }

      // Recover valid fields individually if schema partially failed
      const patchResult = AppSettingsPatchSchema.safeParse(merged);
      if (patchResult.success) {
        const recovered = { ...DEFAULT_APP_SETTINGS, ...patchResult.data };
        this.cached = recovered;
        return { ...recovered };
      }
    } catch {
      // Missing or malformed file -> initialize defaults below
    }

    const defaults = { ...DEFAULT_APP_SETTINGS, recentProjects: [...DEFAULT_APP_SETTINGS.recentProjects] };
    this.cached = defaults;
    return { ...defaults };
  }

  /**
   * Returns current cached settings, loading from disk on first access.
   */
  async get(): Promise<AppSettings> {
    if (!this.cached) {
      return this.load();
    }
    return { ...this.cached, recentProjects: [...this.cached.recentProjects] };
  }

  /**
   * Validates and atomically persists a partial update to settings.
   */
  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    const patchParsed = AppSettingsPatchSchema.safeParse(patch);
    if (!patchParsed.success) {
      const issue = patchParsed.error.issues[0];
      throw new Error(`设置参数校验失败（${issue?.path.join('.') || 'settings'}）：${issue?.message ?? '格式无效'}`);
    }

    const current = await this.get();
    const nextCandidate: AppSettings = {
      ...current,
      ...patchParsed.data,
      customFfmpegPath: normalizeNullablePath(
        patchParsed.data.customFfmpegPath !== undefined
          ? patchParsed.data.customFfmpegPath
          : current.customFfmpegPath
      ),
      customFfprobePath: normalizeNullablePath(
        patchParsed.data.customFfprobePath !== undefined
          ? patchParsed.data.customFfprobePath
          : current.customFfprobePath
      ),
      defaultOutputDir: normalizeNullablePath(
        patchParsed.data.defaultOutputDir !== undefined
          ? patchParsed.data.defaultOutputDir
          : current.defaultOutputDir
      ),
      customYtDlpPath: normalizeNullablePath(
        patchParsed.data.customYtDlpPath !== undefined
          ? patchParsed.data.customYtDlpPath
          : current.customYtDlpPath
      ),
      customJsRuntimePath: normalizeNullablePath(
        patchParsed.data.customJsRuntimePath !== undefined
          ? patchParsed.data.customJsRuntimePath
          : current.customJsRuntimePath
      ),
      defaultDownloadDir: normalizeNullablePath(
        patchParsed.data.defaultDownloadDir !== undefined
          ? patchParsed.data.defaultDownloadDir
          : current.defaultDownloadDir
      ),
      downloadProxyUrl: normalizeNullablePath(
        patchParsed.data.downloadProxyUrl !== undefined
          ? patchParsed.data.downloadProxyUrl
          : current.downloadProxyUrl
      )
    };

    const validated = AppSettingsSchema.parse(nextCandidate);
    this.cached = validated;
    await this.persistAtomic(validated);
    return { ...validated, recentProjects: [...validated.recentProjects] };
  }

  async reset(): Promise<AppSettings> {
    const defaults: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      recentProjects: []
    };
    this.cached = defaults;
    await this.persistAtomic(defaults);
    return { ...defaults };
  }

  private async persistAtomic(data: AppSettings): Promise<void> {
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    const run = this.writeChain.then(async () => {
      const dir = dirname(this.filePath);
      await mkdir(dir, { recursive: true });
      const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
      await writeFile(tmpPath, serialized, 'utf8');
      await rename(tmpPath, this.filePath);
    });
    this.writeChain = run.catch(() => undefined);
    await run;
  }
}

function normalizeNullablePath(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
