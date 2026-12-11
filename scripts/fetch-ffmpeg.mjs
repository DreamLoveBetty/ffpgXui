#!/usr/bin/env node
/**
 * Fetches, verifies (SHA-256 + static linkage + executable self-test), and places
 * static GPLv3 FFmpeg and ffprobe binaries into `resources/bin/<target>/`.
 *
 * Supported targets:
 *   - darwin-arm64 (Martin Riedl pinned static macOS arm64 build)
 *   - darwin-x64   (Martin Riedl pinned static macOS amd64 build)
 *   - win32-x64    (BtbN/FFmpeg-Builds win64-gpl zip + checksums.sha256)
 *
 * Usage:
 *   node scripts/fetch-ffmpeg.mjs [--target darwin-arm64|darwin-x64|win32-x64]
 *                                 [--local-dir <dir>]
 *                                 [--mirror-base <url>]
 *                                 [--out-dir <dir>]
 *                                 [--verify-only]
 *                                 [--force]
 *                                 [--dry-run]
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import { createWriteStream, existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

dns.setDefaultResultOrder('ipv4first');

const execFileAsync = promisify(execFile);

const ROOT_DIR = resolve(import.meta.dirname, '..');

const TARGET_SPECS = {
  'darwin-arm64': {
    target: 'darwin-arm64',
    platform: 'darwin',
    arch: 'arm64',
    provider: 'Martin Riedl Static FFmpeg Builds (macOS arm64)',
    license: 'GPL-3.0-or-later',
    buildId: '1796396154_N-129481-gfd77d02270',
    mode: 'split-zip',
    binaries: {
      ffmpeg: {
        binaryName: 'ffmpeg',
        url: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1796396154_N-129481-gfd77d02270/ffmpeg.zip',
        mirrorRelativePath: 'macos/arm64/1796396154_N-129481-gfd77d02270/ffmpeg.zip',
        archiveFileName: 'ffmpeg.zip',
        sha256: 'e8d059f4af59554ff390a8d3038841bb78cf1f5bd66b83e0cf899f55999e3b65'
      },
      ffprobe: {
        binaryName: 'ffprobe',
        url: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1796396154_N-129481-gfd77d02270/ffprobe.zip',
        mirrorRelativePath: 'macos/arm64/1796396154_N-129481-gfd77d02270/ffprobe.zip',
        archiveFileName: 'ffprobe.zip',
        sha256: 'dba5aa27f2004f5f1f0ce3c715dd23ea6ae7ae52c9f981ff60702bec7a662d1d'
      }
    }
  },
  'darwin-x64': {
    target: 'darwin-x64',
    platform: 'darwin',
    arch: 'x64',
    provider: 'Martin Riedl Static FFmpeg Builds (macOS amd64)',
    license: 'GPL-3.0-or-later',
    buildId: '1767299902_N-122320-g38e89fe502',
    mode: 'split-zip',
    binaries: {
      ffmpeg: {
        binaryName: 'ffmpeg',
        url: 'https://ffmpeg.martin-riedl.de/download/macos/amd64/1767299902_N-122320-g38e89fe502/ffmpeg.zip',
        mirrorRelativePath: 'macos/amd64/1767299902_N-122320-g38e89fe502/ffmpeg.zip',
        archiveFileName: 'ffmpeg.zip',
        sha256: '6f0736d424b7426f8cbb7bba5c5448d94c976c138c669593b1f40ba534ed192f',
        sha256Url:
          'https://ffmpeg.martin-riedl.de/download/macos/amd64/1767299902_N-122320-g38e89fe502/ffmpeg.zip.sha256'
      },
      ffprobe: {
        binaryName: 'ffprobe',
        url: 'https://ffmpeg.martin-riedl.de/download/macos/amd64/1767299902_N-122320-g38e89fe502/ffprobe.zip',
        mirrorRelativePath: 'macos/amd64/1767299902_N-122320-g38e89fe502/ffprobe.zip',
        archiveFileName: 'ffprobe.zip',
        sha256: '46852ce00ae6f722ed30be269f310ea96c106a4246f2905d3147c5e02293081c',
        sha256Url:
          'https://ffmpeg.martin-riedl.de/download/macos/amd64/1767299902_N-122320-g38e89fe502/ffprobe.zip.sha256'
      }
    }
  },
  'win32-x64': {
    target: 'win32-x64',
    platform: 'win32',
    arch: 'x64',
    provider: 'BtbN/FFmpeg-Builds (win64-gpl)',
    license: 'GPL-3.0-or-later',
    buildId: 'master-latest-win64-gpl',
    mode: 'bundle-zip',
    archiveUrl:
      'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
    archiveFileName: 'ffmpeg-master-latest-win64-gpl.zip',
    checksumUrl:
      'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/checksums.sha256',
    mirrorArchiveRelativePath: 'win32/x64/ffmpeg-master-latest-win64-gpl.zip',
    mirrorChecksumRelativePath: 'win32/x64/checksums.sha256',
    binaries: {
      ffmpeg: { binaryName: 'ffmpeg.exe', archiveEntrySuffix: '/bin/ffmpeg.exe' },
      ffprobe: { binaryName: 'ffprobe.exe', archiveEntrySuffix: '/bin/ffprobe.exe' }
    }
  }
};

function parseArgs(argv) {
  const parsed = {
    target: `${process.platform}-${process.arch}`,
    localDir: null,
    mirrorBase: process.env.FFPGX_FFMPEG_MIRROR_BASE || null,
    outDir: null,
    verifyOnly: false,
    force: false,
    dryRun: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--verify-only') {
      parsed.verifyOnly = true;
    } else if (arg === '--force') {
      parsed.force = true;
    } else if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '--target') {
      const val = argv[++i];
      if (!val) throw new Error('--target requires a value');
      parsed.target = val;
    } else if (arg.startsWith('--target=')) {
      parsed.target = arg.slice('--target='.length);
    } else if (arg === '--local-dir') {
      const val = argv[++i];
      if (!val) throw new Error('--local-dir requires a value');
      parsed.localDir = resolve(val);
    } else if (arg.startsWith('--local-dir=')) {
      parsed.localDir = resolve(arg.slice('--local-dir='.length));
    } else if (arg === '--mirror-base') {
      const val = argv[++i];
      if (!val) throw new Error('--mirror-base requires a value');
      parsed.mirrorBase = val;
    } else if (arg.startsWith('--mirror-base=')) {
      parsed.mirrorBase = arg.slice('--mirror-base='.length);
    } else if (arg === '--out-dir') {
      const val = argv[++i];
      if (!val) throw new Error('--out-dir requires a value');
      parsed.outDir = resolve(val);
    } else if (arg.startsWith('--out-dir=')) {
      parsed.outDir = resolve(arg.slice('--out-dir='.length));
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/fetch-ffmpeg.mjs [--target darwin-arm64|darwin-x64|win32-x64] [--local-dir <dir>] [--mirror-base <url>] [--out-dir <dir>] [--verify-only] [--force] [--dry-run]'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return parsed;
}

function joinMirrorUrl(mirrorBase, relativePath) {
  return `${mirrorBase.replace(/\/+$/, '')}/${relativePath.replace(/^\/+/, '')}`;
}

function resolveUrlsForSpec(spec, mirrorBase) {
  if (spec.mode === 'split-zip') {
    return {
      ffmpegUrl: mirrorBase
        ? joinMirrorUrl(mirrorBase, spec.binaries.ffmpeg.mirrorRelativePath)
        : spec.binaries.ffmpeg.url,
      ffprobeUrl: mirrorBase
        ? joinMirrorUrl(mirrorBase, spec.binaries.ffprobe.mirrorRelativePath)
        : spec.binaries.ffprobe.url
    };
  }
  return {
    archiveUrl: mirrorBase
      ? joinMirrorUrl(mirrorBase, spec.mirrorArchiveRelativePath)
      : spec.archiveUrl,
    checksumUrl: mirrorBase
      ? joinMirrorUrl(mirrorBase, spec.mirrorChecksumRelativePath)
      : spec.checksumUrl
  };
}

async function computeSha256(filePath) {
  const hash = createHash('sha256');
  const buf = await readFile(filePath);
  hash.update(buf);
  return hash.digest('hex').toLowerCase();
}

async function downloadToFile(url, destPath) {
  const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const curlAttempts = [
    ['-fL', '--silent', '--show-error', '--connect-timeout', '20', '--speed-time', '60', '--speed-limit', '2048', '--retry', '3', '-C', '-', '-o', destPath, url],
    ['--http1.1', '-fL', '--silent', '--show-error', '--connect-timeout', '20', '--speed-time', '60', '--speed-limit', '2048', '--retry', '3', '-C', '-', '-o', destPath, url]
  ];

  let lastCurlErr = null;
  for (const args of curlAttempts) {
    try {
      await execFileAsync(curlCmd, args, { timeout: 600000, windowsHide: true });
      return;
    } catch (curlErr) {
      lastCurlErr = curlErr;
      if (curlErr && curlErr.code === 'ENOENT') {
        break;
      }
      // If resume failed with HTTP 416 or range mismatch, clear partial file before next attempt
      if (existsSync(destPath)) {
        const msg = curlErr instanceof Error ? curlErr.message : String(curlErr);
        if (msg.includes('416') || msg.includes('range')) {
          await rm(destPath, { force: true }).catch(() => {});
        }
      }
    }
  }

  if (lastCurlErr && lastCurlErr.code !== 'ENOENT') {
    await rm(destPath, { force: true }).catch(() => {});
    console.error(
      `[fetch-ffmpeg] curl fallback to Node fetch (${lastCurlErr instanceof Error ? lastCurlErr.message : String(lastCurlErr)})`
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Timeout fetching ${url}`)), 180000);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: controller.signal });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText} while fetching ${url}`);
    }
    await pipeline(Readable.fromWeb(res.body), createWriteStream(destPath));
  } finally {
    clearTimeout(timer);
  }
}

async function downloadText(url) {
  const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
  try {
    const { stdout } = await execFileAsync(
      curlCmd,
      ['--http1.1', '-fsSL', '--connect-timeout', '20', '--max-time', '60', '--retry', '3', url],
      { timeout: 90000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    return stdout;
  } catch {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Timeout fetching ${url}`)), 60000);
    try {
      const res = await fetch(url, { redirect: 'follow', signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText} while fetching ${url}`);
      }
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }
}

async function extractZip(zipPath, extractDir) {
  await mkdir(extractDir, { recursive: true });
  if (process.platform === 'win32') {
    const escapedZip = zipPath.replace(/'/g, "''");
    const escapedDir = extractDir.replace(/'/g, "''");
    let tarErr = null;
    try {
      await execFileAsync('tar.exe', ['-xf', zipPath, '-C', extractDir], {
        timeout: 180000,
        windowsHide: true
      });
    } catch (err) {
      tarErr = err;
    }

    const tarEntries = await readdir(extractDir).catch(() => []);
    if (tarErr || tarEntries.length === 0) {
      await rm(extractDir, { recursive: true, force: true }).catch(() => {});
      await mkdir(extractDir, { recursive: true });
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${escapedZip}', '${escapedDir}')`
        ],
        { timeout: 180000, windowsHide: true }
      );
    }

    const finalEntries = await readdir(extractDir);
    if (finalEntries.length === 0) {
      throw new Error(`Windows archive extraction produced an empty directory for ${zipPath}`);
    }
    return;
  }

  try {
    await execFileAsync('unzip', ['-q', '-o', zipPath, '-d', extractDir]);
  } catch {
    // Fallback to Python zipfile if unzip binary is unavailable on minimal Linux hosts
    await execFileAsync('python3', ['-m', 'zipfile', '-e', zipPath, extractDir]);
  }
}

async function listFilesRecursive(dir, rootDir = dir, out = [], limit = 30) {
  if (out.length >= limit) return out;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (out.length >= limit) break;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await listFilesRecursive(full, rootDir, out, limit);
    } else if (entry.isFile()) {
      out.push(relative(rootDir, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

async function findFileRecursive(dir, predicate) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await findFileRecursive(full, predicate);
      if (nested) return nested;
    } else if (entry.isFile() && predicate(full, entry.name)) {
      return full;
    }
  }
  return null;
}

async function isMachOBinary(filePath) {
  const fh = await readFile(filePath);
  if (fh.length < 4) return false;
  const magicBE = fh.readUInt32BE(0);
  const magicLE = fh.readUInt32LE(0);
  const machMagics = new Set([0xfeedface, 0xfeedfacf, 0xcafebabe, 0xcefaedfe, 0xcffaedfe]);
  return machMagics.has(magicBE) || machMagics.has(magicLE);
}

async function verifyStaticMacOsBinary(filePath) {
  if (process.platform !== 'darwin') {
    return { checked: false, reason: 'non-darwin-host' };
  }
  const machO = await isMachOBinary(filePath);
  if (!machO) {
    return { checked: false, reason: 'non-macho-binary' };
  }
  const { stdout } = await execFileAsync('otool', ['-L', filePath]);
  const lines = stdout
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean);

  const forbidden = lines.filter(
    (line) => line.includes('/opt/homebrew') || line.includes('/usr/local')
  );
  if (forbidden.length > 0) {
    throw new Error(
      `Static verification failed for ${filePath}: forbidden non-system dylib links detected:\n${forbidden.join('\n')}`
    );
  }
  return { checked: true, dylibs: lines };
}

async function verifyExecutableRun(filePath, kind) {
  const { stdout, stderr } = await execFileAsync(filePath, ['-version'], {
    timeout: 30000,
    windowsHide: true
  });
  const combined = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
  const firstLine = combined.split(/\r?\n/)[0] ?? '';
  if (!firstLine.toLowerCase().includes(kind)) {
    throw new Error(
      `Executable self-test failed for ${filePath}: unexpected -version output "${firstLine}"`
    );
  }
  return firstLine;
}

async function verifyInstalledTarget(spec, targetDir, options = {}) {
  const ffmpegName = spec.binaries.ffmpeg.binaryName;
  const ffprobeName = spec.binaries.ffprobe.binaryName;
  const ffmpegPath = join(targetDir, ffmpegName);
  const ffprobePath = join(targetDir, ffprobeName);
  const manifestPath = join(targetDir, 'manifest.json');

  for (const required of [ffmpegPath, ffprobePath, manifestPath]) {
    if (!existsSync(required)) {
      throw new Error(`Missing required bundled artifact: ${required}`);
    }
    const st = await stat(required);
    if (!st.isFile() || st.size === 0) {
      throw new Error(`Invalid or empty artifact: ${required}`);
    }
  }

  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const actualFfmpegSha = await computeSha256(ffmpegPath);
  const actualFfprobeSha = await computeSha256(ffprobePath);

  if (manifest?.binaries?.ffmpeg?.sha256 !== actualFfmpegSha) {
    throw new Error(
      `SHA-256 mismatch for ${ffmpegPath}: manifest=${manifest?.binaries?.ffmpeg?.sha256}, actual=${actualFfmpegSha}`
    );
  }
  if (manifest?.binaries?.ffprobe?.sha256 !== actualFfprobeSha) {
    throw new Error(
      `SHA-256 mismatch for ${ffprobePath}: manifest=${manifest?.binaries?.ffprobe?.sha256}, actual=${actualFfprobeSha}`
    );
  }

  const hostTarget = `${process.platform}-${process.arch}`;
  const canExecuteOnHost = options.forceExec || hostTarget === spec.target;
  let ffmpegVersionLine = null;
  let ffprobeVersionLine = null;
  let staticCheck = { ffmpeg: { checked: false }, ffprobe: { checked: false } };

  if (canExecuteOnHost) {
    ffmpegVersionLine = await verifyExecutableRun(ffmpegPath, 'ffmpeg');
    ffprobeVersionLine = await verifyExecutableRun(ffprobePath, 'ffprobe');
  }

  if (spec.platform === 'darwin' && process.platform === 'darwin') {
    staticCheck = {
      ffmpeg: await verifyStaticMacOsBinary(ffmpegPath),
      ffprobe: await verifyStaticMacOsBinary(ffprobePath)
    };
  }

  return {
    verified: true,
    target: spec.target,
    targetDir,
    manifestPath,
    binaries: {
      ffmpeg: { path: ffmpegPath, sha256: actualFfmpegSha, versionLine: ffmpegVersionLine },
      ffprobe: { path: ffprobePath, sha256: actualFfprobeSha, versionLine: ffprobeVersionLine }
    },
    staticCheck
  };
}

function buildDryRunPlan(spec, args, targetDir) {
  const urls = resolveUrlsForSpec(spec, args.mirrorBase);
  return {
    dryRun: true,
    target: spec.target,
    provider: spec.provider,
    license: spec.license,
    buildId: spec.buildId,
    mode: args.localDir ? 'local-dir' : spec.mode,
    localDir: args.localDir,
    mirrorBase: args.mirrorBase,
    outputDir: targetDir,
    manifestPath: join(targetDir, 'manifest.json'),
    urls,
    expectedArtifacts: [
      join(targetDir, spec.binaries.ffmpeg.binaryName),
      join(targetDir, spec.binaries.ffprobe.binaryName)
    ],
    checks: {
      sha256: true,
      executableVersionCheck: `${process.platform}-${process.arch}` === spec.target,
      otoolStaticLinkCheck: spec.platform === 'darwin' && process.platform === 'darwin'
    }
  };
}

async function stageFromLocalDir(spec, localDir, stagingDir) {
  if (!existsSync(localDir)) {
    throw new Error(`--local-dir does not exist: ${localDir}`);
  }
  const ffmpegName = spec.binaries.ffmpeg.binaryName;
  const ffprobeName = spec.binaries.ffprobe.binaryName;

  const stagedFfmpeg = join(stagingDir, ffmpegName);
  const stagedFfprobe = join(stagingDir, ffprobeName);

  const directFfmpeg = join(localDir, ffmpegName);
  const directFfprobe = join(localDir, ffprobeName);

  if (existsSync(directFfmpeg) && existsSync(directFfprobe)) {
    await copyFile(directFfmpeg, stagedFfmpeg);
    await copyFile(directFfprobe, stagedFfprobe);
    return {
      source: 'local-dir-binaries',
      archiveChecksums: {}
    };
  }

  // Fallback: look for archives inside localDir
  if (spec.mode === 'split-zip') {
    const zipFfmpeg = join(localDir, spec.binaries.ffmpeg.archiveFileName);
    const zipFfprobe = join(localDir, spec.binaries.ffprobe.archiveFileName);
    if (existsSync(zipFfmpeg) && existsSync(zipFfprobe)) {
      const fHash = await computeSha256(zipFfmpeg);
      const pHash = await computeSha256(zipFfprobe);
      if (fHash !== spec.binaries.ffmpeg.sha256) {
        throw new Error(`Local ${zipFfmpeg} SHA-256 mismatch: expected ${spec.binaries.ffmpeg.sha256}, got ${fHash}`);
      }
      if (pHash !== spec.binaries.ffprobe.sha256) {
        throw new Error(`Local ${zipFfprobe} SHA-256 mismatch: expected ${spec.binaries.ffprobe.sha256}, got ${pHash}`);
      }
      const extF = join(stagingDir, 'ext-ffmpeg');
      const extP = join(stagingDir, 'ext-ffprobe');
      await extractZip(zipFfmpeg, extF);
      await extractZip(zipFfprobe, extP);
      const foundF = await findFileRecursive(extF, (_p, n) => n === ffmpegName);
      const foundP = await findFileRecursive(extP, (_p, n) => n === ffprobeName);
      if (!foundF || !foundP) {
        throw new Error(`Failed to find ${ffmpegName}/${ffprobeName} in local zip archives`);
      }
      await copyFile(foundF, stagedFfmpeg);
      await copyFile(foundP, stagedFfprobe);
      return {
        source: 'local-dir-archives',
        archiveChecksums: {
          [spec.binaries.ffmpeg.archiveFileName]: fHash,
          [spec.binaries.ffprobe.archiveFileName]: pHash
        }
      };
    }
  } else if (spec.mode === 'bundle-zip') {
    const bundleZip = join(localDir, spec.archiveFileName);
    if (existsSync(bundleZip)) {
      const extDir = join(stagingDir, 'ext-bundle');
      await extractZip(bundleZip, extDir);
      const foundF = await findFileRecursive(extDir, (_p, n) => n === ffmpegName);
      const foundP = await findFileRecursive(extDir, (_p, n) => n === ffprobeName);
      if (!foundF || !foundP) {
        throw new Error(`Failed to find ${ffmpegName}/${ffprobeName} in ${bundleZip}`);
      }
      await copyFile(foundF, stagedFfmpeg);
      await copyFile(foundP, stagedFfprobe);
      return {
        source: 'local-dir-bundle',
        archiveChecksums: {
          [spec.archiveFileName]: await computeSha256(bundleZip)
        }
      };
    }
  }

  throw new Error(
    `Missing ${ffmpegName} and ${ffprobeName} (or expected zip archives) in --local-dir: ${localDir}`
  );
}

async function stageFromRemote(spec, mirrorBase, stagingDir) {
  const urls = resolveUrlsForSpec(spec, mirrorBase);
  const ffmpegName = spec.binaries.ffmpeg.binaryName;
  const ffprobeName = spec.binaries.ffprobe.binaryName;
  const stagedFfmpeg = join(stagingDir, ffmpegName);
  const stagedFfprobe = join(stagingDir, ffprobeName);

  if (spec.mode === 'split-zip') {
    const zipF = join(stagingDir, 'ffmpeg.zip');
    const zipP = join(stagingDir, 'ffprobe.zip');
    console.error(`[fetch-ffmpeg] Downloading ${urls.ffmpegUrl}`);
    await downloadToFile(urls.ffmpegUrl, zipF);
    console.error(`[fetch-ffmpeg] Downloading ${urls.ffprobeUrl}`);
    await downloadToFile(urls.ffprobeUrl, zipP);

    const fHash = await computeSha256(zipF);
    const pHash = await computeSha256(zipP);

    if (fHash !== spec.binaries.ffmpeg.sha256) {
      throw new Error(
        `SHA-256 verification failed for ${urls.ffmpegUrl}: expected ${spec.binaries.ffmpeg.sha256}, got ${fHash}`
      );
    }
    if (pHash !== spec.binaries.ffprobe.sha256) {
      throw new Error(
        `SHA-256 verification failed for ${urls.ffprobeUrl}: expected ${spec.binaries.ffprobe.sha256}, got ${pHash}`
      );
    }

    const extF = join(stagingDir, 'ext-ffmpeg');
    const extP = join(stagingDir, 'ext-ffprobe');
    await extractZip(zipF, extF);
    await extractZip(zipP, extP);

    const foundF = await findFileRecursive(extF, (_p, n) => n === ffmpegName);
    const foundP = await findFileRecursive(extP, (_p, n) => n === ffprobeName);
    if (!foundF || !foundP) {
      throw new Error(`Extracted archive did not contain ${ffmpegName} and ${ffprobeName}`);
    }
    await copyFile(foundF, stagedFfmpeg);
    await copyFile(foundP, stagedFfprobe);

    return {
      source: mirrorBase ? 'mirror' : 'upstream',
      archiveChecksums: {
        [spec.binaries.ffmpeg.archiveFileName]: fHash,
        [spec.binaries.ffprobe.archiveFileName]: pHash
      }
    };
  }

  // win32-x64 bundle zip + dynamic checksums.sha256
  console.error(`[fetch-ffmpeg] Fetching checksum manifest ${urls.checksumUrl}`);
  const checksumText = await downloadText(urls.checksumUrl);
  const checksumLine = checksumText
    .split(/\r?\n/)
    .find((line) => line.trim().endsWith(spec.archiveFileName));
  if (!checksumLine) {
    throw new Error(
      `Could not find SHA-256 entry for ${spec.archiveFileName} in ${urls.checksumUrl}`
    );
  }
  const expectedArchiveSha = checksumLine.trim().split(/\s+/)[0].toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedArchiveSha)) {
    throw new Error(`Invalid SHA-256 entry parsed from checksums.sha256: "${checksumLine}"`);
  }

  const bundleZip = join(stagingDir, spec.archiveFileName);
  console.error(`[fetch-ffmpeg] Downloading ${urls.archiveUrl}`);
  await downloadToFile(urls.archiveUrl, bundleZip);

  const actualArchiveSha = await computeSha256(bundleZip);
  if (actualArchiveSha !== expectedArchiveSha) {
    throw new Error(
      `SHA-256 verification failed for ${spec.archiveFileName}: expected ${expectedArchiveSha}, got ${actualArchiveSha}`
    );
  }

  const extDir = join(stagingDir, 'ext-bundle');
  await extractZip(bundleZip, extDir);
  const ffmpegLower = ffmpegName.toLowerCase();
  const ffprobeLower = ffprobeName.toLowerCase();
  const foundF =
    (await findFileRecursive(
      extDir,
      (full, name) => name.toLowerCase() === ffmpegLower && full.replace(/\\/g, '/').toLowerCase().endsWith('/bin/ffmpeg.exe')
    )) ?? (await findFileRecursive(extDir, (_full, name) => name.toLowerCase() === ffmpegLower));
  const foundP =
    (await findFileRecursive(
      extDir,
      (full, name) => name.toLowerCase() === ffprobeLower && full.replace(/\\/g, '/').toLowerCase().endsWith('/bin/ffprobe.exe')
    )) ?? (await findFileRecursive(extDir, (_full, name) => name.toLowerCase() === ffprobeLower));
  if (!foundF || !foundP) {
    const sampleFiles = await listFilesRecursive(extDir, extDir, [], 30).catch(() => []);
    throw new Error(
      `Extracted ${spec.archiveFileName} did not contain bin/${ffmpegName} and bin/${ffprobeName} (sample files: ${sampleFiles.join(', ') || 'none'})`
    );
  }
  await copyFile(foundF, stagedFfmpeg);
  await copyFile(foundP, stagedFfprobe);

  return {
    source: mirrorBase ? 'mirror' : 'upstream',
    archiveChecksums: {
      [spec.archiveFileName]: actualArchiveSha
    }
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const spec = TARGET_SPECS[args.target];
  if (!spec) {
    throw new Error(
      `Unsupported target "${args.target}". Supported targets: ${Object.keys(TARGET_SPECS).join(', ')}`
    );
  }

  const targetDir = args.outDir ?? join(ROOT_DIR, 'resources', 'bin', spec.target);

  if (args.dryRun) {
    console.log(JSON.stringify(buildDryRunPlan(spec, args, targetDir), null, 2));
    return;
  }

  if (args.verifyOnly) {
    const result = await verifyInstalledTarget(spec, targetDir);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  // Skip re-downloading if valid artifacts are already installed and --force is not set
  if (!args.force && !args.localDir) {
    try {
      const existing = await verifyInstalledTarget(spec, targetDir);
      console.log(JSON.stringify({ ...existing, skippedDownload: true }, null, 2));
      return;
    } catch {
      // Proceed to fetch & install
    }
  }

  const stagingDir = await mkdtemp(join(tmpdir(), `ffpgx-fetch-${spec.target}-`));
  try {
    const stageMeta = args.localDir
      ? await stageFromLocalDir(spec, args.localDir, stagingDir)
      : await stageFromRemote(spec, args.mirrorBase, stagingDir);

    const ffmpegName = spec.binaries.ffmpeg.binaryName;
    const ffprobeName = spec.binaries.ffprobe.binaryName;
    const stagedFfmpeg = join(stagingDir, ffmpegName);
    const stagedFfprobe = join(stagingDir, ffprobeName);

    if (spec.platform !== 'win32' && process.platform !== 'win32') {
      await chmod(stagedFfmpeg, 0o755);
      await chmod(stagedFfprobe, 0o755);
    }

    const hostTarget = `${process.platform}-${process.arch}`;
    let ffmpegVersion = null;
    let ffprobeVersion = null;
    if (hostTarget === spec.target) {
      ffmpegVersion = await verifyExecutableRun(stagedFfmpeg, 'ffmpeg');
      ffprobeVersion = await verifyExecutableRun(stagedFfprobe, 'ffprobe');
    }
    if (spec.platform === 'darwin' && process.platform === 'darwin') {
      await verifyStaticMacOsBinary(stagedFfmpeg);
      await verifyStaticMacOsBinary(stagedFfprobe);
    }

    await mkdir(targetDir, { recursive: true });
    const destFfmpeg = join(targetDir, ffmpegName);
    const destFfprobe = join(targetDir, ffprobeName);
    await copyFile(stagedFfmpeg, destFfmpeg);
    await copyFile(stagedFfprobe, destFfprobe);
    if (spec.platform !== 'win32' && process.platform !== 'win32') {
      await chmod(destFfmpeg, 0o755);
      await chmod(destFfprobe, 0o755);
    }

    const [ffmpegStat, ffprobeStat, ffmpegSha, ffprobeSha] = await Promise.all([
      stat(destFfmpeg),
      stat(destFfprobe),
      computeSha256(destFfmpeg),
      computeSha256(destFfprobe)
    ]);

    const manifest = {
      schemaVersion: 1,
      target: spec.target,
      provider: spec.provider,
      license: spec.license,
      buildId: spec.buildId,
      source: stageMeta.source,
      fetchedAt: new Date().toISOString(),
      archiveChecksums: stageMeta.archiveChecksums,
      binaries: {
        ffmpeg: {
          fileName: ffmpegName,
          sha256: ffmpegSha,
          sizeBytes: ffmpegStat.size,
          versionLine: ffmpegVersion
        },
        ffprobe: {
          fileName: ffprobeName,
          sha256: ffprobeSha,
          sizeBytes: ffprobeStat.size,
          versionLine: ffprobeVersion
        }
      }
    };

    const manifestPath = join(targetDir, 'manifest.json');
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const verified = await verifyInstalledTarget(spec, targetDir);
    console.log(JSON.stringify(verified, null, 2));
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[fetch-ffmpeg] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
