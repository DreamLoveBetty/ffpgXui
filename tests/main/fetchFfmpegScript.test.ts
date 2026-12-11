import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const SCRIPT_PATH = resolve(process.cwd(), 'scripts/fetch-ffmpeg.mjs');
const SUPPORTED_TARGETS = new Set(['darwin-arm64', 'darwin-x64', 'win32-x64']);

function resolveTestTarget(): { target: string; isNativeHostTarget: boolean } {
  const rawHostTarget = `${process.platform}-${process.arch}`;
  const target = SUPPORTED_TARGETS.has(rawHostTarget) ? rawHostTarget : 'darwin-x64';
  return { target, isNativeHostTarget: rawHostTarget === target };
}

async function runFetchScript(
  args: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [SCRIPT_PATH, ...args], {
      timeout: 10000,
      windowsHide: true
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const execErr = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof execErr.code === 'number' ? execErr.code : 1,
      stdout: execErr.stdout ?? '',
      stderr: execErr.stderr ?? ''
    };
  }
}

function sha256Hex(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex').toLowerCase();
}

describe('scripts/fetch-ffmpeg.mjs', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-fetch-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('outputs valid JSON dry-run plans for darwin-arm64, darwin-x64, and win32-x64', async () => {
    const targets = ['darwin-arm64', 'darwin-x64', 'win32-x64'] as const;

    for (const target of targets) {
      const res = await runFetchScript(['--target', target, '--dry-run']);
      expect(res.code, res.stderr).toBe(0);

      const plan = JSON.parse(res.stdout) as {
        dryRun: boolean;
        target: string;
        license: string;
        expectedArtifacts: string[];
        urls: Record<string, string>;
        checks: { sha256: boolean };
      };

      expect(plan.dryRun).toBe(true);
      expect(plan.target).toBe(target);
      expect(plan.license).toBe('GPL-3.0-or-later');
      expect(plan.checks.sha256).toBe(true);
      expect(plan.expectedArtifacts).toHaveLength(2);

      if (target === 'win32-x64') {
        expect(plan.expectedArtifacts[0]).toMatch(/ffmpeg\.exe$/);
        expect(plan.expectedArtifacts[1]).toMatch(/ffprobe\.exe$/);
        expect(plan.urls.archiveUrl).toContain('win64-gpl.zip');
        expect(plan.urls.checksumUrl).toContain('checksums.sha256');
      } else {
        expect(plan.expectedArtifacts[0]).toMatch(/ffmpeg$/);
        expect(plan.expectedArtifacts[1]).toMatch(/ffprobe$/);
        expect(plan.urls.ffmpegUrl).toContain('ffmpeg.zip');
        expect(plan.urls.ffprobeUrl).toContain('ffprobe.zip');
      }
    }

    const mirrored = await runFetchScript([
      '--target',
      'darwin-arm64',
      '--mirror-base',
      'https://mirror.example.local/bins',
      '--dry-run'
    ]);
    expect(mirrored.code).toBe(0);
    const mirroredPlan = JSON.parse(mirrored.stdout) as { urls: { ffmpegUrl: string } };
    expect(mirroredPlan.urls.ffmpegUrl.startsWith('https://mirror.example.local/bins/')).toBe(true);
  });

  it('copies mock binaries with --local-dir, generates manifest.json, and validates with --verify-only', async () => {
    const root = await makeTempDir();
    const localDir = join(root, 'local-src');
    const outDir = join(root, 'out-bin');
    await mkdir(localDir, { recursive: true });

    const { target, isNativeHostTarget } = resolveTestTarget();
    const ffmpegName = target === 'win32-x64' ? 'ffmpeg.exe' : 'ffmpeg';
    const ffprobeName = target === 'win32-x64' ? 'ffprobe.exe' : 'ffprobe';

    const ffmpegScript = '#!/bin/sh\necho "ffmpeg version 9.0.1-static-test"\n';
    const ffprobeScript = '#!/bin/sh\necho "ffprobe version 9.0.1-static-test"\n';
    await writeFile(join(localDir, ffmpegName), ffmpegScript, 'utf8');
    await writeFile(join(localDir, ffprobeName), ffprobeScript, 'utf8');
    if (process.platform !== 'win32') {
      await chmod(join(localDir, ffmpegName), 0o755);
      await chmod(join(localDir, ffprobeName), 0o755);
    }

    const copyRes = await runFetchScript([
      '--target',
      target,
      '--local-dir',
      localDir,
      '--out-dir',
      outDir
    ]);
    expect(copyRes.code, copyRes.stderr).toBe(0);

    const copyReport = JSON.parse(copyRes.stdout) as {
      verified: boolean;
      target: string;
      manifestPath: string;
      binaries: {
        ffmpeg: { sha256: string; versionLine: string | null };
        ffprobe: { sha256: string; versionLine: string | null };
      };
    };
    expect(copyReport.verified).toBe(true);
    expect(copyReport.target).toBe(target);
    expect(copyReport.binaries.ffmpeg.sha256).toBe(sha256Hex(ffmpegScript));
    expect(copyReport.binaries.ffprobe.sha256).toBe(sha256Hex(ffprobeScript));
    if (isNativeHostTarget) {
      expect(copyReport.binaries.ffmpeg.versionLine).toContain('ffmpeg');
    } else {
      expect(copyReport.binaries.ffmpeg.versionLine).toBeNull();
    }

    const manifest = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8')) as {
      schemaVersion: number;
      source: string;
      binaries: { ffmpeg: { sha256: string }; ffprobe: { sha256: string } };
    };
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.source).toBe('local-dir-binaries');
    expect(manifest.binaries.ffmpeg.sha256).toBe(sha256Hex(ffmpegScript));
    expect(manifest.binaries.ffprobe.sha256).toBe(sha256Hex(ffprobeScript));

    const verifyRes = await runFetchScript([
      '--target',
      target,
      '--out-dir',
      outDir,
      '--verify-only'
    ]);
    expect(verifyRes.code, verifyRes.stderr).toBe(0);
    const verifyReport = JSON.parse(verifyRes.stdout) as { verified: boolean };
    expect(verifyReport.verified).toBe(true);
  });

  it('exits non-zero when local-dir files are missing, out-dir is incomplete, or manifest SHA-256 mismatches', async () => {
    const root = await makeTempDir();
    const partialLocal = join(root, 'partial-local');
    const outDir = join(root, 'out-bin');
    const emptyOut = join(root, 'empty-out');
    await mkdir(partialLocal, { recursive: true });
    await mkdir(emptyOut, { recursive: true });

    const { target } = resolveTestTarget();
    const ffmpegName = target === 'win32-x64' ? 'ffmpeg.exe' : 'ffmpeg';
    const ffprobeName = target === 'win32-x64' ? 'ffprobe.exe' : 'ffprobe';

    // Only write ffmpeg, omit ffprobe
    await writeFile(join(partialLocal, ffmpegName), '#!/bin/sh\necho "ffmpeg version 1.0"\n', 'utf8');

    const missingLocalRes = await runFetchScript([
      '--target',
      target,
      '--local-dir',
      partialLocal,
      '--out-dir',
      outDir
    ]);
    expect(missingLocalRes.code).not.toBe(0);
    expect(missingLocalRes.stderr).toContain('Missing');

    const missingOutRes = await runFetchScript([
      '--target',
      target,
      '--out-dir',
      emptyOut,
      '--verify-only'
    ]);
    expect(missingOutRes.code).not.toBe(0);
    expect(missingOutRes.stderr).toContain('Missing required bundled artifact');

    // Stage valid files then tamper with ffmpeg to verify SHA-256 enforcement
    await writeFile(join(partialLocal, ffprobeName), '#!/bin/sh\necho "ffprobe version 1.0"\n', 'utf8');
    const staged = await runFetchScript([
      '--target',
      target,
      '--local-dir',
      partialLocal,
      '--out-dir',
      outDir
    ]);
    expect(staged.code, staged.stderr).toBe(0);

    await writeFile(join(outDir, ffmpegName), '#!/bin/sh\necho "ffmpeg version tampered"\n', 'utf8');
    const tamperedVerify = await runFetchScript([
      '--target',
      target,
      '--out-dir',
      outDir,
      '--verify-only'
    ]);
    expect(tamperedVerify.code).not.toBe(0);
    expect(tamperedVerify.stderr).toContain('SHA-256 mismatch');

    const badTarget = await runFetchScript(['--target', 'linux-mips', '--dry-run']);
    expect(badTarget.code).not.toBe(0);
    expect(badTarget.stderr).toContain('Unsupported target');
  });
});
