#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const TAR_BLOCK_SIZE = 512;

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function writeOctalField(buf, offset, length, value) {
  const digits = length - 1;
  const octal = value.toString(8).padStart(digits, '0');
  if (octal.length > digits) {
    throw new Error(`Octal overflow at offset ${offset}`);
  }
  buf.write(octal, offset, digits, 'ascii');
  buf[offset + digits] = 0;
}

function buildUstarHeader(entryPath, size, mtimeSec) {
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
      throw new Error(`Archive path too long for ustar: ${entryPath}`);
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

function encodeTarGz(entries) {
  const chunks = [];
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  const mtimeSec = Math.floor(Date.now() / 1000);

  for (const entry of sorted) {
    const header = buildUstarHeader(entry.path, entry.content.length, mtimeSec);
    chunks.push(header);
    if (entry.content.length > 0) {
      chunks.push(entry.content);
      const rem = entry.content.length % TAR_BLOCK_SIZE;
      if (rem !== 0) {
        chunks.push(Buffer.alloc(TAR_BLOCK_SIZE - rem, 0));
      }
    }
  }

  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}

function collectFilesRecursively(rootDir, baseDir, outEntries) {
  for (const item of readdirSync(rootDir, { withFileTypes: true })) {
    const absPath = join(rootDir, item.name);
    if (item.isDirectory()) {
      collectFilesRecursively(absPath, baseDir, outEntries);
      continue;
    }
    if (!item.isFile() || item.name.endsWith('.map')) {
      continue;
    }
    const relPath = relative(baseDir, absPath).replace(/\\/g, '/');
    outEntries.push({
      path: relPath,
      content: readFileSync(absPath)
    });
  }
}

export function buildHotUpdatePackage(options = {}) {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const outDir = resolve(rootDir, options.outDir ?? getArg('--out-dir') ?? 'release');
  const pkgPath = join(rootDir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

  const version = String(options.version ?? getArg('--version') ?? pkg.version).trim();
  const minShellVersion = String(
    options.minShellVersion ?? getArg('--min-shell') ?? pkg.ffpgxMinShellVersion ?? '0.1.2'
  ).trim();
  const repo = String(options.repo ?? getArg('--repo') ?? 'DreamLoveBetty/ffpgXui').trim();
  const rawNotes =
    options.notes ?? getArg('--notes') ?? process.env['FFPGX_HOTUPDATE_NOTES'] ?? '';
  const firstLineNotes = String(rawNotes).split(/\r?\n/)[0]?.trim() ?? '';

  const buildOutDir = join(rootDir, 'out');
  for (const reqFile of ['main/app.js', 'preload/index.js', 'renderer/index.html']) {
    const abs = join(buildOutDir, reqFile);
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      throw new Error(`Missing compiled bundle file: ${abs}. Run pnpm build first.`);
    }
  }

  const entries = [];
  for (const sub of ['main', 'preload', 'renderer']) {
    const subDir = join(buildOutDir, sub);
    if (existsSync(subDir)) {
      collectFilesRecursively(subDir, buildOutDir, entries);
    }
  }

  const builtAt = new Date().toISOString();
  const bundleMeta = {
    schemaVersion: 1,
    version,
    minShellVersion,
    builtAt
  };
  entries.push({
    path: 'bundle.json',
    content: Buffer.from(`${JSON.stringify(bundleMeta, null, 2)}\n`, 'utf8')
  });

  const gzBuffer = encodeTarGz(entries);
  const sha256 = createHash('sha256').update(gzBuffer).digest('hex');
  const bundleFile = `ffpgXui-${version}-hotupdate.tar.gz`;
  const bundlePath = join(outDir, bundleFile);
  const manifestPath = join(outDir, 'hotupdate-manifest.json');

  const manifest = {
    schemaVersion: 1,
    version,
    minShellVersion,
    publishedAt: builtAt,
    bundleFile,
    bundleUrl: `https://github.com/${repo}/releases/download/v${version}/${bundleFile}`,
    sha256,
    sizeBytes: gzBuffer.length,
    releaseUrl: `https://github.com/${repo}/releases/tag/v${version}`,
    ...(firstLineNotes ? { notes: firstLineNotes } : {})
  };

  mkdirSync(outDir, { recursive: true });
  writeFileSync(bundlePath, gzBuffer);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    bundlePath,
    manifestPath,
    manifest,
    entryCount: entries.length
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = buildHotUpdatePackage();
  console.log(
    `[hotupdate] Packed ${result.entryCount} files -> ${result.bundlePath} (${result.manifest.sizeBytes} bytes, sha256=${result.manifest.sha256})`
  );
  console.log(`[hotupdate] Manifest -> ${result.manifestPath}`);
}
