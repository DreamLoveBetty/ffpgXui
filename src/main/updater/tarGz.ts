import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const TAR_BLOCK_SIZE = 512;
const DEFAULT_MAX_FILES = 500;
const DEFAULT_MAX_TOTAL_BYTES = 64 * 1024 * 1024;

export interface TarArchiveEntry {
  path: string;
  content: Buffer;
}

export interface ExtractTarGzOptions {
  maxFiles?: number;
  maxTotalBytes?: number;
}

function normalizeArchiveEntryPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (
    !cleaned ||
    cleaned.startsWith('/') ||
    /^[a-zA-Z]:/.test(cleaned) ||
    cleaned.includes('\0')
  ) {
    throw new Error(`Unsafe archive path: ${rawPath}`);
  }
  const segments = cleaned.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new Error(`Unsafe relative segment in archive path: ${rawPath}`);
  }
  return cleaned;
}

function writeOctalField(buf: Buffer, offset: number, length: number, value: number): void {
  const digits = length - 1;
  const octal = value.toString(8).padStart(digits, '0');
  if (octal.length > digits) {
    throw new Error(`Numeric field overflow at offset ${offset}`);
  }
  buf.write(octal, offset, digits, 'ascii');
  buf[offset + digits] = 0;
}

function buildUstarHeader(entryPath: string, size: number, mtimeSec: number): Buffer {
  const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);
  const pathBytes = Buffer.byteLength(entryPath, 'utf8');

  if (pathBytes <= 100) {
    header.write(entryPath, 0, pathBytes, 'utf8');
  } else {
    const slashIdx = entryPath.lastIndexOf('/');
    const prefix = slashIdx > 0 ? entryPath.slice(0, slashIdx) : '';
    const name = slashIdx > 0 ? entryPath.slice(slashIdx + 1) : entryPath;
    if (
      !prefix ||
      Buffer.byteLength(prefix, 'utf8') > 155 ||
      Buffer.byteLength(name, 'utf8') > 100
    ) {
      throw new Error(`Archive entry path too long for ustar: ${entryPath}`);
    }
    header.write(name, 0, Buffer.byteLength(name, 'utf8'), 'utf8');
    header.write(prefix, 345, Buffer.byteLength(prefix, 'utf8'), 'utf8');
  }

  writeOctalField(header, 100, 8, 0o644);
  writeOctalField(header, 108, 8, 0);
  writeOctalField(header, 116, 8, 0);
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, Math.max(0, Math.floor(mtimeSec)));
  header.fill(0x20, 148, 156);
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');

  let checksum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    checksum += header[i];
  }
  const chkStr = checksum.toString(8).padStart(6, '0');
  header.write(chkStr, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;

  return header;
}

/**
 * Encodes a list of normalized relative file entries into a deterministic POSIX ustar `.tar.gz` buffer.
 */
export function createTarGz(entries: TarArchiveEntry[]): Buffer {
  const chunks: Buffer[] = [];
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  const fixedMtime = Math.floor(Date.now() / 1000);

  for (const entry of sorted) {
    const safePath = normalizeArchiveEntryPath(entry.path);
    const header = buildUstarHeader(safePath, entry.content.length, fixedMtime);
    chunks.push(header);

    if (entry.content.length > 0) {
      chunks.push(entry.content);
      const remainder = entry.content.length % TAR_BLOCK_SIZE;
      if (remainder !== 0) {
        chunks.push(Buffer.alloc(TAR_BLOCK_SIZE - remainder, 0));
      }
    }
  }

  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}

function readTarString(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length);
  const nulIdx = slice.indexOf(0);
  return (nulIdx >= 0 ? slice.subarray(0, nulIdx) : slice).toString('utf8');
}

function readTarOctal(buf: Buffer, start: number, length: number): number {
  const raw = readTarString(buf, start, length).trim();
  if (!raw) return 0;
  const value = Number.parseInt(raw, 8);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid tar octal value: ${raw}`);
  }
  return value;
}

function verifyHeaderChecksum(header: Buffer): void {
  const recorded = readTarOctal(header, 148, 8);
  let computed = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    computed += i >= 148 && i < 156 ? 0x20 : header[i];
  }
  if (recorded !== computed) {
    throw new Error('Corrupted tar header checksum');
  }
}

/**
 * Extracts a `.tar.gz` bundle safely into `destDir` with path-traversal, symlink, and size guards.
 */
export async function extractTarGz(
  gzBuffer: Buffer,
  destDir: string,
  options: ExtractTarGzOptions = {}
): Promise<string[]> {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;

  const tarBuffer = gunzipSync(gzBuffer, {
    maxOutputLength: maxTotalBytes + 4 * 1024 * 1024
  });

  if (tarBuffer.length % TAR_BLOCK_SIZE !== 0) {
    throw new Error('Invalid tar archive alignment');
  }

  const resolvedRoot = resolve(destDir);
  await mkdir(resolvedRoot, { recursive: true });

  const extractedPaths: string[] = [];
  let offset = 0;
  let totalFileBytes = 0;

  while (offset + TAR_BLOCK_SIZE <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + TAR_BLOCK_SIZE);
    offset += TAR_BLOCK_SIZE;

    if (header.every((byte) => byte === 0)) {
      break;
    }

    verifyHeaderChecksum(header);

    const name = readTarString(header, 0, 100);
    const magic = readTarString(header, 257, 6);
    const prefix = magic.startsWith('ustar') ? readTarString(header, 345, 155) : '';
    const fullName = prefix ? `${prefix}/${name}` : name;
    const typeFlag = readTarString(header, 156, 1) || '0';
    const fileSize = readTarOctal(header, 124, 12);

    const dataBlocks = Math.ceil(fileSize / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    if (offset + dataBlocks > tarBuffer.length) {
      throw new Error(`Truncated tar entry payload: ${fullName}`);
    }
    const payload = tarBuffer.subarray(offset, offset + fileSize);
    offset += dataBlocks;

    // Ignore PAX extended metadata blocks if produced by standard tools
    if (typeFlag === 'x' || typeFlag === 'g') {
      continue;
    }

    // Explicitly reject symlinks, hardlinks, FIFOs, device nodes
    if (typeFlag !== '0' && typeFlag !== '\0' && typeFlag !== '5') {
      throw new Error(`Disallowed tar entry type "${typeFlag}" for ${fullName}`);
    }

    const safeRel = normalizeArchiveEntryPath(fullName);
    const targetPath = resolve(resolvedRoot, safeRel);
    const relFromRoot = relative(resolvedRoot, targetPath);
    if (!relFromRoot || relFromRoot.startsWith('..') || isAbsolute(relFromRoot)) {
      throw new Error(`Archive path escapes target directory: ${fullName}`);
    }

    if (typeFlag === '5') {
      await mkdir(targetPath, { recursive: true });
      continue;
    }

    if (extractedPaths.length >= maxFiles) {
      throw new Error(`Archive exceeds file limit (${maxFiles})`);
    }
    totalFileBytes += fileSize;
    if (totalFileBytes > maxTotalBytes) {
      throw new Error(`Archive exceeds uncompressed byte limit (${maxTotalBytes})`);
    }

    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, payload);
    extractedPaths.push(safeRel);
  }

  return extractedPaths;
}
