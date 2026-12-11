import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const SCRIPT_PATH = resolve(process.cwd(), 'scripts/fetch-ytdlp.mjs');
const SUPPORTED_TARGETS = new Set(['darwin-arm64', 'darwin-x64', 'win32-x64']);

function resolveTestTarget(): { target: string; isNativeHostTarget: boolean } {
  const rawHostTarget = `${process.platform}-${process.arch}`;
  const target = SUPPORTED_TARGETS.has(rawHostTarget) ? rawHostTarget : 'darwin-x64';
  return { target, isNativeHostTarget: rawHostTarget === target };
}

async function runFetchYtDlpScript(
  args: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [SCRIPT_PATH, ...args], {
      timeout: 15000,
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

describe('scripts/fetch-ytdlp.mjs', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-fetch-ytdlp-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('outputs valid dry-run plans for darwin-arm64, darwin-x64, win32-x64, nightly channel, and mirror', async () => {
    const targets = ['darwin-arm64', 'darwin-x64', 'win32-x64'] as const;

    for (const target of targets) {
      const res = await runFetchYtDlpScript(['--target', target, '--dry-run']);
      expect(res.code, res.stderr).toBe(0);

      const plan = JSON.parse(res.stdout) as {
        dryRun: boolean;
        target: string;
        channel: string;
        licenses: { ytDlp: string; deno: string };
        expectedArtifacts: string[];
        urls: Record<string, string>;
        checks: { sha256: boolean };
      };

      expect(plan.dryRun).toBe(true);
      expect(plan.target).toBe(target);
      expect(plan.channel).toBe('stable');
      expect(plan.licenses.ytDlp).toBe('Unlicense');
      expect(plan.licenses.deno).toBe('MIT');
      expect(plan.checks.sha256).toBe(true);
      expect(plan.expectedArtifacts).toHaveLength(2);

      if (target === 'win32-x64') {
        expect(plan.expectedArtifacts[0]).toMatch(/yt-dlp\.exe$/);
        expect(plan.expectedArtifacts[1]).toMatch(/deno\.exe$/);
        expect(plan.urls.ytDlpUrl).toContain('yt-dlp.exe');
        expect(plan.urls.denoUrl).toContain('deno-x86_64-pc-windows-msvc.zip');
      } else {
        expect(plan.expectedArtifacts[0]).toMatch(/yt-dlp$/);
        expect(plan.expectedArtifacts[1]).toMatch(/deno$/);
        expect(plan.urls.ytDlpUrl).toContain('yt-dlp_macos');
        expect(plan.urls.denoUrl).toContain(
          target === 'darwin-arm64'
            ? 'deno-aarch64-apple-darwin.zip'
            : 'deno-x86_64-apple-darwin.zip'
        );
      }
      expect(plan.urls.ytDlpChecksumUrl).toContain('SHA2-256SUMS');
      expect(plan.urls.denoChecksumUrl).toMatch(/\.sha256sum$/);
    }

    const nightly = await runFetchYtDlpScript([
      '--target',
      'win32-x64',
      '--channel',
      'nightly',
      '--dry-run'
    ]);
    expect(nightly.code, nightly.stderr).toBe(0);
    const nightlyPlan = JSON.parse(nightly.stdout) as { urls: { ytDlpUrl: string } };
    expect(nightlyPlan.urls.ytDlpUrl).toContain('yt-dlp-nightly-builds');

    const mirrored = await runFetchYtDlpScript([
      '--target',
      'darwin-arm64',
      '--mirror-base',
      'https://mirror.example.local/dl',
      '--proxy',
      'http://127.0.0.1:7890',
      '--dry-run'
    ]);
    expect(mirrored.code, mirrored.stderr).toBe(0);
    const mirroredPlan = JSON.parse(mirrored.stdout) as {
      proxy: string | null;
      urls: { ytDlpUrl: string; denoUrl: string };
    };
    expect(mirroredPlan.proxy).toBe('http://127.0.0.1:7890');
    expect(mirroredPlan.urls.ytDlpUrl.startsWith('https://mirror.example.local/dl/')).toBe(true);
    expect(mirroredPlan.urls.denoUrl.startsWith('https://mirror.example.local/dl/')).toBe(true);
  });

  it('stages mock yt-dlp + deno via --local-dir, generates ytdlp-manifest.json, and verifies SHA-256', async () => {
    const root = await makeTempDir();
    const localDir = join(root, 'local-src');
    const outDir = join(root, 'out-bin');
    await mkdir(localDir, { recursive: true });

    const { target, isNativeHostTarget } = resolveTestTarget();
    const ytName = target === 'win32-x64' ? 'yt-dlp.exe' : 'yt-dlp';
    const denoName = target === 'win32-x64' ? 'deno.exe' : 'deno';

    const ytScript = '#!/bin/sh\necho "2026.01.31"\n';
    const denoScript = '#!/bin/sh\necho "deno 2.3.1 (release, aarch64-apple-darwin)"\n';

    await writeFile(join(localDir, ytName), ytScript, 'utf8');
    await writeFile(join(localDir, denoName), denoScript, 'utf8');
    if (process.platform !== 'win32') {
      await chmod(join(localDir, ytName), 0o755);
      await chmod(join(localDir, denoName), 0o755);
    }

    const stageRes = await runFetchYtDlpScript([
      '--target',
      target,
      '--local-dir',
      localDir,
      '--out-dir',
      outDir
    ]);
    expect(stageRes.code, stageRes.stderr).toBe(0);

    const report = JSON.parse(stageRes.stdout) as {
      verified: boolean;
      target: string;
      binaries: {
        ytDlp: { sha256: string; versionLine: string | null };
        deno: { sha256: string; versionLine: string | null };
      };
    };
    expect(report.verified).toBe(true);
    expect(report.target).toBe(target);
    expect(report.binaries.ytDlp.sha256).toBe(sha256Hex(ytScript));
    expect(report.binaries.deno.sha256).toBe(sha256Hex(denoScript));
    if (isNativeHostTarget) {
      expect(report.binaries.ytDlp.versionLine).toBe('2026.01.31');
      expect(report.binaries.deno.versionLine).toContain('deno');
    } else {
      expect(report.binaries.ytDlp.versionLine).toBeNull();
      expect(report.binaries.deno.versionLine).toBeNull();
    }

    const manifest = JSON.parse(await readFile(join(outDir, 'ytdlp-manifest.json'), 'utf8')) as {
      schemaVersion: number;
      binaries: { ytDlp: { sha256: string }; deno: { sha256: string } };
    };
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.binaries.ytDlp.sha256).toBe(sha256Hex(ytScript));
    expect(manifest.binaries.deno.sha256).toBe(sha256Hex(denoScript));

    const verifyRes = await runFetchYtDlpScript([
      '--target',
      target,
      '--out-dir',
      outDir,
      '--verify-only'
    ]);
    expect(verifyRes.code, verifyRes.stderr).toBe(0);

    // Tamper with yt-dlp and ensure --verify-only catches SHA-256 mismatch
    await writeFile(join(outDir, ytName), '#!/bin/sh\necho "2026.99.99"\n', 'utf8');
    const tampered = await runFetchYtDlpScript([
      '--target',
      target,
      '--out-dir',
      outDir,
      '--verify-only'
    ]);
    expect(tampered.code).not.toBe(0);
    expect(tampered.stderr).toContain('SHA-256 mismatch');
  });

  it('rejects unsupported targets and channels cleanly', async () => {
    const badTarget = await runFetchYtDlpScript(['--target', 'linux-mips', '--dry-run']);
    expect(badTarget.code).not.toBe(0);
    expect(badTarget.stderr).toContain('Unsupported target');

    const badChannel = await runFetchYtDlpScript(['--channel', 'canary', '--dry-run']);
    expect(badChannel.code).not.toBe(0);
    expect(badChannel.stderr).toContain('Unsupported channel');
  });
});
