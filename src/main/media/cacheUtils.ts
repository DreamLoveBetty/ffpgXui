import { createHash } from 'node:crypto';
import { readdir, rm, stat, utimes } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/**
 * Generates a stable deterministic media ID from a canonical file path.
 */
export function createMediaId(filePath: string): string {
  const digest = createHash('sha1').update(resolve(filePath)).digest('hex').slice(0, 16);
  return `media_${digest}`;
}

/**
 * Generates a fingerprint incorporating path, file size, and mtime so cached artifacts
 * automatically invalidate if the source file changes on disk.
 */
export async function computeFileFingerprint(filePath: string): Promise<{
  resolvedPath: string;
  sizeBytes: number;
  mtimeMs: number;
  key: string;
}> {
  const resolvedPath = resolve(filePath);
  const info = await stat(resolvedPath);
  const key = createHash('sha1')
    .update(`${resolvedPath}:${info.size}:${Math.trunc(info.mtimeMs)}`)
    .digest('hex')
    .slice(0, 20);
  return {
    resolvedPath,
    sizeBytes: info.size,
    mtimeMs: info.mtimeMs,
    key
  };
}

export interface FileEntryMeta {
  path: string;
  size: number;
  atimeMs: number;
  mtimeMs: number;
}

/**
 * Recursively collects regular file stats and total byte count inside a directory.
 */
export async function collectDirectoryFiles(
  rootDir: string,
  ignoreNames: Set<string> = new Set()
): Promise<{ totalBytes: number; files: FileEntryMeta[] }> {
  const files: FileEntryMeta[] = [];
  let totalBytes = 0;

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (ignoreNames.has(entry.name) || entry.name.startsWith('.ffpgx.tmp.')) {
        continue;
      }
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        try {
          const info = await stat(fullPath);
          totalBytes += info.size;
          files.push({
            path: fullPath,
            size: info.size,
            atimeMs: info.atimeMs,
            mtimeMs: info.mtimeMs
          });
        } catch {
          // Ignore files removed concurrently
        }
      }
    }
  }

  await walk(rootDir);
  return { totalBytes, files };
}

/**
 * Removes all contents inside a directory without deleting the root directory itself.
 */
export async function clearDirectoryContents(rootDir: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(rootDir);
  } catch {
    return;
  }

  await Promise.all(
    entries.map((name) => rm(join(rootDir, name), { recursive: true, force: true }))
  );
}

/**
 * Updates access/modification time to mark a cached artifact as recently used for LRU eviction.
 */
export async function touchCacheFile(filePath: string): Promise<void> {
  const now = new Date();
  try {
    await utimes(filePath, now, now);
  } catch {
    // Non-fatal
  }
}
