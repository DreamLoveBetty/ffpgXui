import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DownloadTaskRecord } from '../../shared/types';

export interface DownloadStoreOptions {
  configDir: string;
  fileName?: string;
}

const ACTIVE_STATUSES = new Set(['probing', 'queued', 'downloading', 'merging']);

/**
 * Persists categorized online video download records atomically at `<configDir>/downloads.json`.
 */
export class DownloadStore {
  private readonly filePath: string;
  private tasks: DownloadTaskRecord[] | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(options: DownloadStoreOptions) {
    this.filePath = join(options.configDir, options.fileName ?? 'downloads.json');
  }

  getFilePath(): string {
    return this.filePath;
  }

  async load(): Promise<DownloadTaskRecord[]> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const now = new Date().toISOString();
        let mutated = false;
        const normalized = parsed
          .filter((item): item is DownloadTaskRecord => Boolean(item && typeof item === 'object' && 'id' in item))
          .map((item) => {
            if (ACTIVE_STATUSES.has(item.status)) {
              mutated = true;
              return {
                ...item,
                status: 'cancelled' as const,
                speedText: undefined,
                etaText: undefined,
                notice: '应用上次退出时任务中断，可点击重试继续下载',
                updatedAt: now
              };
            }
            return { ...item };
          });
        this.tasks = normalized;
        if (mutated) {
          await this.persistAtomic(normalized);
        }
        return this.snapshot();
      }
    } catch {
      // Missing or corrupted file -> start clean
    }
    this.tasks = [];
    return [];
  }

  async getAll(): Promise<DownloadTaskRecord[]> {
    if (this.tasks === null) {
      return this.load();
    }
    return this.snapshot();
  }

  async saveAll(nextTasks: DownloadTaskRecord[]): Promise<void> {
    this.tasks = nextTasks.map((t) => ({ ...t }));
    await this.persistAtomic(this.tasks);
  }

  private snapshot(): DownloadTaskRecord[] {
    return (this.tasks ?? []).map((t) => ({ ...t }));
  }

  private async persistAtomic(data: DownloadTaskRecord[]): Promise<void> {
    const serialized = `${JSON.stringify(data, null, 2)}\n`;
    const run = this.writeChain.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
      await writeFile(tmpPath, serialized, 'utf8');
      await rename(tmpPath, this.filePath);
    });
    this.writeChain = run.catch(() => undefined);
    await run;
  }
}
