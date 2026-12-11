#!/usr/bin/env node
/**
 * Fetches, verifies (SHA-256 + macOS static linkage + executable self-test), and places
 * official standalone `yt-dlp` (The Unlicense) and `deno` (MIT, YouTube EJS JS runtime)
 * binaries into `resources/bin/<target>/` for both macOS and Windows packaging.
 *
 * Supported targets:
 *   - darwin-arm64 (yt-dlp_macos universal2 + deno-aarch64-apple-darwin.zip)
 *   - darwin-x64   (yt-dlp_macos universal2 + deno-x86_64-apple-darwin.zip)
 *   - win32-x64    (yt-dlp.exe + deno-x86_64-pc-windows-msvc.zip)
 *
 * Usage:
 *   node scripts/fetch-ytdlp.mjs [--target darwin-arm64|darwin-x64|win32-x64]
 *                                [--channel stable|nightly]
 *                                [--local-dir <dir>]
 *                                [--mirror-base <url>]
 *                                [--proxy <url>]
 *                                [--out-dir <dir>]
 *                                [--skip-deno]
 *                                [--verify-only]
 *                                [--force]
 *                                [--dry-run]
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import { createWriteStream, existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

dns.setDefaultResultOrder('ipv4first');

const execFileAsync = promisify(execFile);
const ROOT_DIR = resolve(import.meta.dirname, '..');
const MANIFEST_FILE_NAME = 'ytdlp-manifest.json';

function getYtDlpRepo(channel) {
  return channel === 'nightly' ? 'yt-dlp/yt-dlp-nightly-builds' : 'yt-dlp/yt-dlp';
}

function buildTargetSpecs(channel = 'stable') {
  const ytRepo = getYtDlpRepo(channel);
  const ytBase = `https://github.com/${ytRepo}/releases/latest/download`;
  const denoBase = 'https://github.com/denoland/deno/releases/latest/download';

  return {
    'darwin-arm64': {
      target: 'darwin-arm64',
      platform: 'darwin',
      arch: 'arm64',
      channel,
      ytDlp: {
        binaryName: 'yt-dlp',
        upstreamAssetName: 'yt-dlp_macos',
        provider: `${ytRepo} (macOS universal2 standalone)`,
        license: 'Unlicense',
        url: `${ytBase}/yt-dlp_macos`,
        checksumUrl: `${ytBase}/SHA2-256SUMS`,
        mirrorRelativePath: `yt-dlp/${channel}/yt-dlp_macos`,
        mirrorChecksumRelativePath: `yt-dlp/${channel}/SHA2-256SUMS`
      },
      deno: {
        binaryName: 'deno',
        archiveFileName: 'deno-aarch64-apple-darwin.zip',
        provider: 'denoland/deno (macOS arm64 standalone)',
        license: 'MIT',
        url: `${denoBase}/deno-aarch64-apple-darwin.zip`,
        checksumUrl: `${denoBase}/deno-aarch64-apple-darwin.zip.sha256sum`,
        mirrorRelativePath: 'deno/latest/deno-aarch64-apple-darwin.zip',
        mirrorChecksumRelativePath: 'deno/latest/deno-aarch64-apple-darwin.zip.sha256sum'
      }
    },
    'darwin-x64': {
      target: 'darwin-x64',
      platform: 'darwin',
      arch: 'x64',
      channel,
      ytDlp: {
        binaryName: 'yt-dlp',
        upstreamAssetName: 'yt-dlp_macos',
        provider: `${ytRepo} (macOS universal2 standalone)`,
        license: 'Unlicense',
        url: `${ytBase}/yt-dlp_macos`,
        checksumUrl: `${ytBase}/SHA2-256SUMS`,
        mirrorRelativePath: `yt-dlp/${channel}/yt-dlp_macos`,
        mirrorChecksumRelativePath: `yt-dlp/${channel}/SHA2-256SUMS`
      },
      deno: {
        binaryName: 'deno',
        archiveFileName: 'deno-x86_64-apple-darwin.zip',
        provider: 'denoland/deno (macOS x64 standalone)',
        license: 'MIT',
        url: `${denoBase}/deno-x86_64-apple-darwin.zip`,
        checksumUrl: `${denoBase}/deno-x86_64-apple-darwin.zip.sha256sum`,
        mirrorRelativePath: 'deno/latest/deno-x86_64-apple-darwin.zip',
        mirrorChecksumRelativePath: 'deno/latest/deno-x86_64-apple-darwin.zip.sha256sum'
      }
    },
    'win32-x64': {
      target: 'win32-x64',
      platform: 'win32',
      arch: 'x64',
      channel,
      ytDlp: {
        binaryName: 'yt-dlp.exe',
        upstreamAssetName: 'yt-dlp.exe',
        provider: `${ytRepo} (Windows x64 standalone)`,
        license: 'Unlicense',
        url: `${ytBase}/yt-dlp.exe`,
        checksumUrl: `${ytBase}/SHA2-256SUMS`,
        mirrorRelativePath: `yt-dlp/${channel}/yt-dlp.exe`,
        mirrorChecksumRelativePath: `yt-dlp/${channel}/SHA2-256SUMS`
      },
      deno: {
        binaryName: 'deno.exe',
        archiveFileName: 'deno-x86_64-pc-windows-msvc.zip',
        provider: 'denoland/deno (Windows x64 standalone)',
        license: 'MIT',
        url: `${denoBase}/deno-x86_64-pc-windows-msvc.zip`,
        checksumUrl: `${denoBase}/deno-x86_64-pc-windows-msvc.zip.sha256sum`,
        mirrorRelativePath: 'deno/latest/deno-x86_64-pc-windows-msvc.zip',
        mirrorChecksumRelativePath: 'deno/latest/deno-x86_64-pc-windows-msvc.zip.sha256sum'
      }
    }
  };
}

function parseArgs(argv) {
  const parsed = {
    target: `${process.platform}-${process.arch}`,
    channel: 'stable',
    localDir: null,
    mirrorBase: process.env.FFPGX_YTDLP_MIRROR_BASE || null,
    proxy: process.env.FFPGX_YTDLP_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy || null,
    outDir: null,
    skipDeno: false,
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
    } else if (arg === '--skip-deno') {
      parsed.skipDeno = true;
    } else if (arg === '--target') {
      const val = argv[++i];
      if (!val) throw new Error('--target requires a value');
      parsed.target = val;
    } else if (arg.startsWith('--target=')) {
      parsed.target = arg.slice('--target='.length);
    } else if (arg === '--channel') {
      const val = argv[++i];
      if (!val) throw new Error('--channel requires a value');
      parsed.channel = val;
    } else if (arg.startsWith('--channel=')) {
      parsed.channel = arg.slice('--channel='.length);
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
    } else if (arg === '--proxy') {
      const val = argv[++i];
      if (!val) throw new Error('--proxy requires a value');
      parsed.proxy = val;
    } else if (arg.startsWith('--proxy=')) {
      parsed.proxy = arg.slice('--proxy='.length);
    } else if (arg === '--out-dir') {
      const val = argv[++i];
      if (!val) throw new Error('--out-dir requires a value');
      parsed.outDir = resolve(val);
    } else if (arg.startsWith('--out-dir=')) {
      parsed.outDir = resolve(arg.slice('--out-dir='.length));
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/fetch-ytdlp.mjs [--target darwin-arm64|darwin-x64|win32-x64] [--channel stable|nightly] [--local-dir <dir>] [--mirror-base <url>] [--out-dir <dir>] [--skip-deno] [--verify-only] [--force] [--dry-run]'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (parsed.channel !== 'stable' && parsed.channel !== 'nightly') {
    throw new Error(`Unsupported channel "${parsed.channel}". Supported channels: stable, nightly`);
  }

  return parsed;
}

function joinMirrorUrl(mirrorBase, relativePath) {
  return `${mirrorBase.replace(/\/+$/, '')}/${relativePath.replace(/^\/+/, '')}`;
}

function resolveUrlsForSpec(spec, mirrorBase, skipDeno) {
  const urls = {
    ytDlpUrl: mirrorBase
      ? joinMirrorUrl(mirrorBase, spec.ytDlp.mirrorRelativePath)
      : spec.ytDlp.url,
    ytDlpChecksumUrl: mirrorBase
      ? joinMirrorUrl(mirrorBase, spec.ytDlp.mirrorChecksumRelativePath)
      : spec.ytDlp.checksumUrl
  };
  if (!skipDeno) {
    urls.denoUrl = mirrorBase
      ? joinMirrorUrl(mirrorBase, spec.deno.mirrorRelativePath)
      : spec.deno.url;
    urls.denoChecksumUrl = mirrorBase
      ? joinMirrorUrl(mirrorBase, spec.deno.mirrorChecksumRelativePath)
      : spec.deno.checksumUrl;
  }
  return urls;
}

async function computeSha256(filePath) {
  const hash = createHash('sha256');
  const buf = await readFile(filePath);
  hash.update(buf);
  return hash.digest('hex').toLowerCase();
}

function parseChecksumForAsset(checksumText, assetName) {
  const lines = checksumText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const [, hash, fileField] = match;
    const cleanedName = fileField.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (
      cleanedName.toLowerCase() === assetName.toLowerCase() ||
      cleanedName.toLowerCase().endsWith(`/${assetName.toLowerCase()}`)
    ) {
      return hash.toLowerCase();
    }
  }

  // PowerShell Get-FileHash multi-line format (e.g. deno-x86_64-pc-windows-msvc.zip.sha256sum)
  const psHashLine = lines.find((line) => /^Hash\s*:\s*[a-fA-F0-9]{64}$/i.test(line));
  if (psHashLine) {
    const psPathLine = lines.find((line) => /^Path\s*:\s*.+$/i.test(line));
    const normalizedPath = psPathLine
      ? psPathLine.replace(/^Path\s*:\s*/i, '').trim().replace(/\\/g, '/').toLowerCase()
      : '';
    const assetLower = assetName.toLowerCase();
    if (
      !psPathLine ||
      normalizedPath === assetLower ||
      normalizedPath.endsWith(`/${assetLower}`)
    ) {
      const match = psHashLine.match(/^Hash\s*:\s*([a-fA-F0-9]{64})$/i);
      if (match?.[1]) {
        return match[1].toLowerCase();
      }
    }
  }

  // Fallback for single-hash .sha256sum files (e.g. deno *.zip.sha256sum)
  if (lines.length === 1) {
    const single = lines[0].match(/^([a-fA-F0-9]{64})(?:\s|$)/);
    if (single?.[1]) {
      return single[1].toLowerCase();
    }
  }

  return null;
}

async function downloadToFile(url, destPath, proxyUrl = null) {
  const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const proxyArgs = proxyUrl ? ['--proxy', proxyUrl] : [];
  const curlAttempts = [
    [
      '-fL',
      '--silent',
      '--show-error',
      '--connect-timeout',
      '20',
      '--speed-time',
      '60',
      '--speed-limit',
      '2048',
      '--retry',
      '3',
      '-C',
      '-',
      ...proxyArgs,
      '-o',
      destPath,
      url
    ],
    [
      '--http1.1',
      '-fL',
      '--silent',
      '--show-error',
      '--connect-timeout',
      '20',
      '--speed-time',
      '60',
      '--speed-limit',
      '2048',
      '--retry',
      '3',
      '-C',
      '-',
      ...proxyArgs,
      '-o',
      destPath,
      url
    ]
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
      `[fetch-ytdlp] curl fallback to Node fetch (${lastCurlErr instanceof Error ? lastCurlErr.message : String(lastCurlErr)})`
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

async function downloadText(url, proxyUrl = null) {
  const curlCmd = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const proxyArgs = proxyUrl ? ['--proxy', proxyUrl] : [];
  try {
    const { stdout } = await execFileAsync(
      curlCmd,
      [
        '--http1.1',
        '-fsSL',
        '--connect-timeout',
        '20',
        '--max-time',
        '60',
        '--retry',
        '3',
        ...proxyArgs,
        url
      ],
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
    await execFileAsync('python3', ['-m', 'zipfile', '-e', zipPath, extractDir]);
  }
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

async function verifyYtDlpRun(filePath) {
  const { stdout, stderr } = await execFileAsync(filePath, ['--version'], {
    timeout: 30000,
    windowsHide: true
  });
  const combined = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
  const firstLine = combined.split(/\r?\n/)[0]?.trim() ?? '';
  if (!/^\d{4}\.\d{2}\.\d{2}/.test(firstLine) && !firstLine.toLowerCase().includes('yt-dlp')) {
    throw new Error(
      `Executable self-test failed for ${filePath}: unexpected --version output "${firstLine}"`
    );
  }
  return firstLine;
}

async function verifyDenoRun(filePath) {
  const { stdout, stderr } = await execFileAsync(filePath, ['--version'], {
    timeout: 30000,
    windowsHide: true
  });
  const combined = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
  const firstLine = combined.split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine.toLowerCase().includes('deno')) {
    throw new Error(
      `Executable self-test failed for ${filePath}: unexpected --version output "${firstLine}"`
    );
  }
  return firstLine;
}

async function verifyInstalledTarget(spec, targetDir, options = {}) {
  const ytName = spec.ytDlp.binaryName;
  const denoName = spec.deno.binaryName;
  const ytPath = join(targetDir, ytName);
  const denoPath = join(targetDir, denoName);
  const manifestPath = join(targetDir, MANIFEST_FILE_NAME);

  const requiredFiles = [ytPath, manifestPath];
  const manifestExists = existsSync(manifestPath);
  const manifest = manifestExists ? JSON.parse(await readFile(manifestPath, 'utf8')) : null;
  const expectDeno = !options.skipDeno && Boolean(manifest ? manifest.binaries?.deno : true);
  if (expectDeno) {
    requiredFiles.push(denoPath);
  }

  for (const required of requiredFiles) {
    if (!existsSync(required)) {
      throw new Error(`Missing required bundled artifact: ${required}`);
    }
    const st = await stat(required);
    if (!st.isFile() || st.size === 0) {
      throw new Error(`Invalid or empty artifact: ${required}`);
    }
  }

  const actualYtSha = await computeSha256(ytPath);
  if (manifest?.binaries?.ytDlp?.sha256 !== actualYtSha) {
    throw new Error(
      `SHA-256 mismatch for ${ytPath}: manifest=${manifest?.binaries?.ytDlp?.sha256}, actual=${actualYtSha}`
    );
  }

  let actualDenoSha = null;
  if (expectDeno) {
    actualDenoSha = await computeSha256(denoPath);
    if (manifest?.binaries?.deno?.sha256 !== actualDenoSha) {
      throw new Error(
        `SHA-256 mismatch for ${denoPath}: manifest=${manifest?.binaries?.deno?.sha256}, actual=${actualDenoSha}`
      );
    }
  }

  const hostTarget = `${process.platform}-${process.arch}`;
  const canExecuteOnHost = options.forceExec || hostTarget === spec.target;
  let ytVersionLine = null;
  let denoVersionLine = null;
  let staticCheck = { ytDlp: { checked: false }, deno: { checked: false } };

  if (canExecuteOnHost) {
    ytVersionLine = await verifyYtDlpRun(ytPath);
    if (expectDeno) {
      denoVersionLine = await verifyDenoRun(denoPath);
    }
  }

  if (spec.platform === 'darwin' && process.platform === 'darwin') {
    staticCheck = {
      ytDlp: await verifyStaticMacOsBinary(ytPath),
      deno: expectDeno ? await verifyStaticMacOsBinary(denoPath) : { checked: false }
    };
  }

  return {
    verified: true,
    target: spec.target,
    channel: spec.channel,
    targetDir,
    manifestPath,
    binaries: {
      ytDlp: { path: ytPath, sha256: actualYtSha, versionLine: ytVersionLine },
      ...(expectDeno
        ? { deno: { path: denoPath, sha256: actualDenoSha, versionLine: denoVersionLine } }
        : {})
    },
    staticCheck
  };
}

function buildDryRunPlan(spec, args, targetDir) {
  const urls = resolveUrlsForSpec(spec, args.mirrorBase, args.skipDeno);
  const expectedArtifacts = [join(targetDir, spec.ytDlp.binaryName)];
  if (!args.skipDeno) {
    expectedArtifacts.push(join(targetDir, spec.deno.binaryName));
  }

  return {
    dryRun: true,
    target: spec.target,
    channel: spec.channel,
    providers: {
      ytDlp: spec.ytDlp.provider,
      ...(args.skipDeno ? {} : { deno: spec.deno.provider })
    },
    licenses: {
      ytDlp: spec.ytDlp.license,
      ...(args.skipDeno ? {} : { deno: spec.deno.license })
    },
    mode: args.localDir ? 'local-dir' : 'upstream-release',
    localDir: args.localDir,
    mirrorBase: args.mirrorBase,
    proxy: args.proxy,
    skipDeno: args.skipDeno,
    outputDir: targetDir,
    manifestPath: join(targetDir, MANIFEST_FILE_NAME),
    urls,
    expectedArtifacts,
    checks: {
      sha256: true,
      executableVersionCheck: `${process.platform}-${process.arch}` === spec.target,
      otoolStaticLinkCheck: spec.platform === 'darwin' && process.platform === 'darwin'
    }
  };
}

async function stageFromLocalDir(spec, localDir, stagingDir, skipDeno) {
  if (!existsSync(localDir)) {
    throw new Error(`--local-dir does not exist: ${localDir}`);
  }

  const ytCandidates = [
    join(localDir, spec.ytDlp.binaryName),
    join(localDir, spec.ytDlp.upstreamAssetName)
  ];
  const foundYt = ytCandidates.find((p) => existsSync(p));
  if (!foundYt) {
    throw new Error(
      `Missing ${spec.ytDlp.binaryName} (or ${spec.ytDlp.upstreamAssetName}) in --local-dir: ${localDir}`
    );
  }
  await copyFile(foundYt, join(stagingDir, spec.ytDlp.binaryName));

  const archiveChecksums = {};
  if (!skipDeno) {
    const directDeno = join(localDir, spec.deno.binaryName);
    const zipDeno = join(localDir, spec.deno.archiveFileName);
    if (existsSync(directDeno)) {
      await copyFile(directDeno, join(stagingDir, spec.deno.binaryName));
    } else if (existsSync(zipDeno)) {
      const extDir = join(stagingDir, 'ext-deno');
      await extractZip(zipDeno, extDir);
      const foundDeno = await findFileRecursive(extDir, (_p, n) => n === spec.deno.binaryName);
      if (!foundDeno) {
        throw new Error(`Failed to find ${spec.deno.binaryName} in ${zipDeno}`);
      }
      await copyFile(foundDeno, join(stagingDir, spec.deno.binaryName));
      archiveChecksums[spec.deno.archiveFileName] = await computeSha256(zipDeno);
    } else {
      throw new Error(
        `Missing ${spec.deno.binaryName} (or ${spec.deno.archiveFileName}) in --local-dir: ${localDir}`
      );
    }
  }

  return {
    source: 'local-dir',
    archiveChecksums
  };
}

async function stageFromRemote(spec, mirrorBase, stagingDir, skipDeno, proxyUrl = null) {
  const urls = resolveUrlsForSpec(spec, mirrorBase, skipDeno);
  const archiveChecksums = {};

  // 1. Fetch yt-dlp checksum manifest + standalone binary
  console.error(`[fetch-ytdlp] Fetching checksum manifest ${urls.ytDlpChecksumUrl}`);
  const ytChecksumText = await downloadText(urls.ytDlpChecksumUrl, proxyUrl);
  const expectedYtSha = parseChecksumForAsset(ytChecksumText, spec.ytDlp.upstreamAssetName);
  if (!expectedYtSha) {
    throw new Error(
      `Could not find SHA-256 entry for ${spec.ytDlp.upstreamAssetName} in ${urls.ytDlpChecksumUrl}`
    );
  }

  const stagedYt = join(stagingDir, spec.ytDlp.binaryName);
  console.error(`[fetch-ytdlp] Downloading ${urls.ytDlpUrl}`);
  await downloadToFile(urls.ytDlpUrl, stagedYt, proxyUrl);

  const actualYtSha = await computeSha256(stagedYt);
  if (actualYtSha !== expectedYtSha) {
    throw new Error(
      `SHA-256 verification failed for ${spec.ytDlp.upstreamAssetName}: expected ${expectedYtSha}, got ${actualYtSha}`
    );
  }
  archiveChecksums[spec.ytDlp.upstreamAssetName] = actualYtSha;

  // 2. Fetch Deno JS runtime (YouTube EJS requirement)
  if (!skipDeno) {
    console.error(`[fetch-ytdlp] Fetching Deno checksum ${urls.denoChecksumUrl}`);
    const denoChecksumText = await downloadText(urls.denoChecksumUrl, proxyUrl);
    const expectedDenoSha = parseChecksumForAsset(denoChecksumText, spec.deno.archiveFileName);
    if (!expectedDenoSha) {
      throw new Error(
        `Could not parse SHA-256 checksum from ${urls.denoChecksumUrl}`
      );
    }

    const denoZipPath = join(stagingDir, spec.deno.archiveFileName);
    console.error(`[fetch-ytdlp] Downloading ${urls.denoUrl}`);
    await downloadToFile(urls.denoUrl, denoZipPath, proxyUrl);

    const actualDenoZipSha = await computeSha256(denoZipPath);
    if (actualDenoZipSha !== expectedDenoSha) {
      throw new Error(
        `SHA-256 verification failed for ${spec.deno.archiveFileName}: expected ${expectedDenoSha}, got ${actualDenoZipSha}`
      );
    }
    archiveChecksums[spec.deno.archiveFileName] = actualDenoZipSha;

    const extDeno = join(stagingDir, 'ext-deno');
    await extractZip(denoZipPath, extDeno);
    const foundDeno = await findFileRecursive(
      extDeno,
      (_p, n) => n.toLowerCase() === spec.deno.binaryName.toLowerCase()
    );
    if (!foundDeno) {
      throw new Error(`Extracted ${spec.deno.archiveFileName} did not contain ${spec.deno.binaryName}`);
    }
    await copyFile(foundDeno, join(stagingDir, spec.deno.binaryName));
  }

  return {
    source: mirrorBase ? 'mirror' : 'upstream',
    archiveChecksums
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const specs = buildTargetSpecs(args.channel);
  const spec = specs[args.target];
  if (!spec) {
    throw new Error(
      `Unsupported target "${args.target}". Supported targets: ${Object.keys(specs).join(', ')}`
    );
  }

  const targetDir = args.outDir ?? join(ROOT_DIR, 'resources', 'bin', spec.target);

  if (args.dryRun) {
    console.log(JSON.stringify(buildDryRunPlan(spec, args, targetDir), null, 2));
    return;
  }

  if (args.verifyOnly) {
    const result = await verifyInstalledTarget(spec, targetDir, { skipDeno: args.skipDeno });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (!args.force && !args.localDir) {
    try {
      const existing = await verifyInstalledTarget(spec, targetDir, { skipDeno: args.skipDeno });
      console.log(JSON.stringify({ ...existing, skippedDownload: true }, null, 2));
      return;
    } catch {
      // Proceed to fetch & install
    }
  }

  const stagingDir = await mkdtemp(join(tmpdir(), `ffpgx-fetch-ytdlp-${spec.target}-`));
  try {
    const stageMeta = args.localDir
      ? await stageFromLocalDir(spec, args.localDir, stagingDir, args.skipDeno)
      : await stageFromRemote(spec, args.mirrorBase, stagingDir, args.skipDeno, args.proxy);

    const stagedYt = join(stagingDir, spec.ytDlp.binaryName);
    const stagedDeno = join(stagingDir, spec.deno.binaryName);

    if (spec.platform !== 'win32' && process.platform !== 'win32') {
      await chmod(stagedYt, 0o755);
      if (!args.skipDeno) {
        await chmod(stagedDeno, 0o755);
      }
    }

    const hostTarget = `${process.platform}-${process.arch}`;
    let ytVersion = null;
    let denoVersion = null;
    if (hostTarget === spec.target) {
      ytVersion = await verifyYtDlpRun(stagedYt);
      if (!args.skipDeno) {
        denoVersion = await verifyDenoRun(stagedDeno);
      }
    }
    if (spec.platform === 'darwin' && process.platform === 'darwin') {
      await verifyStaticMacOsBinary(stagedYt);
      if (!args.skipDeno) {
        await verifyStaticMacOsBinary(stagedDeno);
      }
    }

    await mkdir(targetDir, { recursive: true });
    const destYt = join(targetDir, spec.ytDlp.binaryName);
    await copyFile(stagedYt, destYt);
    if (spec.platform !== 'win32' && process.platform !== 'win32') {
      await chmod(destYt, 0o755);
    }

    let denoManifestEntry;
    if (!args.skipDeno) {
      const destDeno = join(targetDir, spec.deno.binaryName);
      await copyFile(stagedDeno, destDeno);
      if (spec.platform !== 'win32' && process.platform !== 'win32') {
        await chmod(destDeno, 0o755);
      }
      const [denoStat, denoSha] = await Promise.all([stat(destDeno), computeSha256(destDeno)]);
      denoManifestEntry = {
        fileName: spec.deno.binaryName,
        provider: spec.deno.provider,
        license: spec.deno.license,
        sha256: denoSha,
        sizeBytes: denoStat.size,
        versionLine: denoVersion
      };
    }

    const [ytStat, ytSha] = await Promise.all([stat(destYt), computeSha256(destYt)]);

    const manifest = {
      schemaVersion: 1,
      target: spec.target,
      channel: spec.channel,
      source: stageMeta.source,
      fetchedAt: new Date().toISOString(),
      archiveChecksums: stageMeta.archiveChecksums,
      binaries: {
        ytDlp: {
          fileName: spec.ytDlp.binaryName,
          provider: spec.ytDlp.provider,
          license: spec.ytDlp.license,
          sha256: ytSha,
          sizeBytes: ytStat.size,
          versionLine: ytVersion
        },
        ...(denoManifestEntry ? { deno: denoManifestEntry } : {})
      }
    };

    const manifestPath = join(targetDir, MANIFEST_FILE_NAME);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const verified = await verifyInstalledTarget(spec, targetDir, { skipDeno: args.skipDeno });
    console.log(JSON.stringify(verified, null, 2));
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[fetch-ytdlp] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
