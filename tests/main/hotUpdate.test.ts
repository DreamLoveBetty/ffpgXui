import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  compareSemver,
  getVersionBundleDir,
  readHotUpdateStateSync,
  resolveHotBootPlanSync,
  validateExtractedBundleDirSync,
  writeHotUpdateStateSync
} from '@main/updater/hotUpdateState';
import { HotUpdateManager } from '@main/updater/hotUpdateManager';
import { fetchWithRetry } from '@main/download/electronProxyFetch';
import { createTarGz, extractTarGz } from '@main/updater/tarGz';
import { DEFAULT_APP_SETTINGS, type HotUpdateManifest } from '@shared/types';

type BuildHotUpdateFn = (options?: {
  rootDir?: string;
  outDir?: string;
  version?: string;
  minShellVersion?: string;
  repo?: string;
  notes?: string;
}) => {
  bundlePath: string;
  manifestPath: string;
  manifest: HotUpdateManifest;
  entryCount: number;
};

function makeDummyBundleEntries(version: string, minShellVersion = '0.1.2') {
  const longAssetPath =
    'renderer/assets/very-long-component-chunk-name-that-exercises-ustar-prefix-splitting-and-nested-paths-1234567890.js';
  return [
    {
      path: 'main/app.js',
      content: Buffer.from(`exports.startApp = async () => 'boot-${version}';\n`, 'utf8')
    },
    {
      path: 'preload/index.js',
      content: Buffer.from(`console.log('preload-${version}');\n`, 'utf8')
    },
    {
      path: 'renderer/index.html',
      content: Buffer.from(`<!doctype html><html><body>${version}</body></html>\n`, 'utf8')
    },
    {
      path: longAssetPath,
      content: Buffer.from(`export const ver = "${version}";\n`, 'utf8')
    },
    {
      path: 'bundle.json',
      content: Buffer.from(
        JSON.stringify(
          {
            schemaVersion: 1,
            version,
            minShellVersion,
            builtAt: '2026-12-12T10:00:00Z'
          },
          null,
          2
        ),
        'utf8'
      )
    }
  ];
}

function buildSingleHeaderTarGz(entryName: string, typeFlag: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(entryName, 0, Math.min(100, Buffer.byteLength(entryName, 'utf8')), 'utf8');
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(payload.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
  header.write('00000000000\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header.write(typeFlag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');

  let chksum = 0;
  for (let i = 0; i < 512; i += 1) chksum += header[i];
  header.write(chksum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;

  const chunks: Uint8Array[] = [header];
  if (payload.length > 0) {
    chunks.push(payload);
    const rem = payload.length % 512;
    if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(chunks));
}

describe('Zero-Signing Hot Update Engine (tarGz, Boot State Machine, HotUpdateManager, Packer)', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-hotupdate-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('compares semantic versions accurately', () => {
    expect(compareSemver('0.1.2', '0.1.10')).toBe(-1);
    expect(compareSemver('v0.2.0', '0.1.9')).toBe(1);
    expect(compareSemver('1.0.0', 'v1.0.0')).toBe(0);
  });

  it('packs & safely extracts .tar.gz with ustar long-path support and rejects traversal or symlinks', async () => {
    const root = await makeTempDir();
    const outDir = join(root, 'extracted');
    const entries = makeDummyBundleEntries('0.2.0');
    const gz = createTarGz(entries);

    const extracted = await extractTarGz(gz, outDir);
    expect(extracted).toContain('main/app.js');
    expect(extracted).toContain('renderer/index.html');
    expect(extracted).toContain(entries[3].path);
    expect(await readFile(join(outDir, 'main', 'app.js'), 'utf8')).toContain('boot-0.2.0');

    // Path traversal blocked
    const evilTraversal = buildSingleHeaderTarGz('../escape.txt', '0', Buffer.from('bad'));
    await expect(extractTarGz(evilTraversal, join(root, 'evil1'))).rejects.toThrow();

    // Symlink blocked
    const evilSymlink = buildSingleHeaderTarGz('main/link.js', '2', Buffer.alloc(0));
    await expect(extractTarGz(evilSymlink, join(root, 'evil2'))).rejects.toThrow();
  });

  it('promotes healthy trial boots, automatically rolls back crashed hot bundles, and retires older hot versions on shell upgrade', async () => {
    const root = await makeTempDir();
    const updatesRootDir = join(root, 'updates');
    const bundledEntry = join(root, 'builtin', 'main', 'app.js');

    // Seed v0.1.3 first
    const dir013 = getVersionBundleDir(updatesRootDir, '0.1.3');
    const dir020 = getVersionBundleDir(updatesRootDir, '0.2.0');
    await extractTarGz(createTarGz(makeDummyBundleEntries('0.1.3', '0.1.2')), dir013);

    writeHotUpdateStateSync(updatesRootDir, {
      schemaVersion: 1,
      activeVersion: '0.1.3',
      pendingVersion: '0.1.3',
      bootAttempts: 0,
      lastGoodVersion: null,
      blockedVersions: [],
      updatedAt: '2026-12-12T09:00:00Z'
    });

    // 1. Healthy boot for v0.1.3
    const plan1 = resolveHotBootPlanSync({
      updatesRootDir,
      bundledAppEntry: bundledEntry,
      shellVersion: '0.1.2',
      allowHotLoad: true
    });
    expect(plan1.bootContext.isHotLoaded).toBe(true);
    expect(plan1.bootContext.activeVersion).toBe('0.1.3');
    expect(plan1.entryPath).toBe(join(dir013, 'main', 'app.js'));
    expect(readHotUpdateStateSync(updatesRootDir).bootAttempts).toBe(1);

    plan1.bootContext.markBootHealthy();
    const afterHealthy = readHotUpdateStateSync(updatesRootDir);
    expect(afterHealthy.pendingVersion).toBeNull();
    expect(afterHealthy.bootAttempts).toBe(0);
    expect(afterHealthy.lastGoodVersion).toBe('0.1.3');

    // 2. Stage v0.2.0 while v0.1.3 is healthy, simulate crash BEFORE markBootHealthy() -> next boot rolls back to v0.1.3!
    await extractTarGz(createTarGz(makeDummyBundleEntries('0.2.0', '0.1.2')), dir020);
    writeHotUpdateStateSync(updatesRootDir, {
      schemaVersion: 1,
      activeVersion: '0.2.0',
      pendingVersion: '0.2.0',
      bootAttempts: 0,
      lastGoodVersion: '0.1.3',
      blockedVersions: [],
      updatedAt: '2026-12-12T10:00:00Z'
    });

    const trial020 = resolveHotBootPlanSync({
      updatesRootDir,
      bundledAppEntry: bundledEntry,
      shellVersion: '0.1.2',
      allowHotLoad: true
    });
    expect(trial020.bootContext.activeVersion).toBe('0.2.0');
    expect(readHotUpdateStateSync(updatesRootDir).bootAttempts).toBe(1);
    // Notice we DO NOT call trial020.bootContext.markBootHealthy() -> crash simulation!

    const rollbackPlan = resolveHotBootPlanSync({
      updatesRootDir,
      bundledAppEntry: bundledEntry,
      shellVersion: '0.1.2',
      allowHotLoad: true
    });
    expect(rollbackPlan.bootContext.isHotLoaded).toBe(true);
    expect(rollbackPlan.bootContext.activeVersion).toBe('0.1.3');
    expect(rollbackPlan.bootContext.lastRollbackNotice).toContain('v0.2.0');
    expect(readHotUpdateStateSync(updatesRootDir).blockedVersions).toContain('0.2.0');

    // 3. Simulated load error in same launch falls back to built-in shell immediately
    const fb = rollbackPlan.recordFailureAndGetFallback(new Error('SyntaxError in hot module'));
    expect(fb.entryPath).toBe(bundledEntry);
    expect(fb.bootContext.isHotLoaded).toBe(false);
    expect(readHotUpdateStateSync(updatesRootDir).blockedVersions).toContain('0.1.3');

    // 4. Upgrading full shell to 0.3.0 ignores older hot bundle state
    writeHotUpdateStateSync(updatesRootDir, {
      schemaVersion: 1,
      activeVersion: '0.2.5',
      pendingVersion: null,
      bootAttempts: 0,
      lastGoodVersion: '0.2.5',
      blockedVersions: [],
      updatedAt: '2026-12-12T11:00:00Z'
    });
    const upgradedShellPlan = resolveHotBootPlanSync({
      updatesRootDir,
      bundledAppEntry: bundledEntry,
      shellVersion: '0.3.0',
      allowHotLoad: true
    });
    expect(upgradedShellPlan.bootContext.isHotLoaded).toBe(false);
    expect(upgradedShellPlan.bootContext.activeVersion).toBe('0.3.0');
    expect(upgradedShellPlan.entryPath).toBe(bundledEntry);
  });

  it('checks manifest compatibility, rejects SHA256 tampering, stages valid bundle, and triggers relaunch', async () => {
    const root = await makeTempDir();
    const updatesRootDir = join(root, 'updates');
    const bundledEntry = join(root, 'builtin', 'main', 'app.js');

    const bundleGz = createTarGz(makeDummyBundleEntries('0.2.0', '0.1.2'));
    const validSha = createHash('sha256').update(bundleGz).digest('hex');

    let activeManifest: HotUpdateManifest = {
      schemaVersion: 1,
      version: '0.2.0',
      minShellVersion: '0.1.2',
      publishedAt: '2026-12-12T10:00:00Z',
      bundleFile: 'ffpgXui-0.2.0-hotupdate.tar.gz',
      bundleUrl: 'https://github.com/DreamLoveBetty/ffpgXui/releases/download/v0.2.0/ffpgXui-0.2.0-hotupdate.tar.gz',
      sha256: validSha,
      sizeBytes: bundleGz.length,
      releaseUrl: 'https://github.com/DreamLoveBetty/ffpgXui/releases/tag/v0.2.0',
      notes: '修复小红书封面并新增增量热更新'
    };

    let returnCorruptBundle = false;
    const relaunchSpy = vi.fn();

    const plan = resolveHotBootPlanSync({
      updatesRootDir,
      bundledAppEntry: bundledEntry,
      shellVersion: '0.1.2',
      allowHotLoad: true
    });

    const manager = new HotUpdateManager({
      bootContext: plan.bootContext,
      getSettings: async () => ({ ...DEFAULT_APP_SETTINGS }),
      relaunchApp: relaunchSpy,
      manifestUrl: 'https://example.invalid/hotupdate-manifest.json',
      fetchBytes: async (url, opts) => {
        if (url.endsWith('.json')) {
          return Buffer.from(JSON.stringify(activeManifest), 'utf8');
        }
        opts.onProgress?.(45);
        opts.onProgress?.(90);
        return returnCorruptBundle ? Buffer.from('corrupted-payload') : bundleGz;
      }
    });

    // 1. Check finds available update
    const available = await manager.checkForUpdates();
    expect(available.phase).toBe('available');
    expect(available.availableVersion).toBe('0.2.0');

    // 2. Tampered / corrupted payload fails SHA256 without writing state.json
    returnCorruptBundle = true;
    const badDownload = await manager.downloadAndStageUpdate();
    expect(badDownload.phase).toBe('error');
    expect(badDownload.error?.code).toBe('HOTUPDATE_CHECKSUM_MISMATCH');
    expect(readHotUpdateStateSync(updatesRootDir).pendingVersion).toBeNull();

    // 3. Valid download verifies SHA256, extracts bundle, stages state.json, and marks ready-to-restart
    returnCorruptBundle = false;
    const ready = await manager.downloadAndStageUpdate();
    expect(ready.phase).toBe('ready-to-restart');
    expect(ready.downloadProgress).toBe(100);
    expect(existsSync(join(getVersionBundleDir(updatesRootDir, '0.2.0'), 'main', 'app.js'))).toBe(
      true
    );

    manager.restartAndApplyUpdate();
    expect(relaunchSpy).toHaveBeenCalledTimes(1);

    // 4. Higher minShellVersion requires full installer upgrade
    activeManifest = {
      ...activeManifest,
      version: '0.3.0',
      minShellVersion: '0.2.5'
    };
    const needShell = await manager.checkForUpdates();
    expect(needShell.phase).toBe('shell-upgrade-required');
    expect(needShell.minShellVersion).toBe('0.2.5');
  });

  it('packs compiled out/ via buildHotUpdatePackage cleanly into extractable hotupdate bundle', async () => {
    const root = await makeTempDir();
    await mkdir(join(root, 'out', 'main'), { recursive: true });
    await mkdir(join(root, 'out', 'preload'), { recursive: true });
    await mkdir(join(root, 'out', 'renderer', 'assets'), { recursive: true });

    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'ffpgxui', version: '0.1.9', ffpgxMinShellVersion: '0.1.2' }),
      'utf8'
    );
    await writeFile(join(root, 'out', 'main', 'index.js'), '// thin shell');
    await writeFile(join(root, 'out', 'main', 'app.js'), 'exports.startApp = async () => {};');
    await writeFile(join(root, 'out', 'main', 'app.js.map'), 'skip-sourcemap');
    await writeFile(join(root, 'out', 'preload', 'index.js'), '// preload');
    await writeFile(join(root, 'out', 'renderer', 'index.html'), '<html></html>');
    await writeFile(join(root, 'out', 'renderer', 'assets', 'app.js'), '// chunk');

    const { buildHotUpdatePackage } = (await import(
      '../../scripts/build-hotupdate.mjs' as string
    )) as { buildHotUpdatePackage: BuildHotUpdateFn };

    const packed = buildHotUpdatePackage({
      rootDir: root,
      outDir: 'release',
      notes: '测试热更新打包脚本\n第二行提交说明'
    });

    expect(packed.manifest.version).toBe('0.1.9');
    expect(packed.manifest.minShellVersion).toBe('0.1.2');
    expect(packed.manifest.notes).toBe('测试热更新打包脚本');

    const unpackDir = join(root, 'unpacked');
    const extracted = await extractTarGz(await readFile(packed.bundlePath), unpackDir);
    expect(extracted).toContain('main/app.js');
    expect(extracted).toContain('preload/index.js');
    expect(extracted).toContain('renderer/index.html');
    expect(extracted).not.toContain('main/app.js.map');
    expect(validateExtractedBundleDirSync(unpackDir, '0.1.9', '0.1.2')?.version).toBe('0.1.9');
  });

  it('retries transient TLS/network errors and HTTP 503 responses in fetchWithRetry', async () => {
    let attempts = 0;
    const recovered = await fetchWithRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('SSL_ERROR_SYSCALL in connection to github.com:443');
        }
        if (attempts === 2) {
          return new Response('temporary outage', { status: 503 });
        }
        return new Response('ok-payload', { status: 200 });
      },
      'https://github.com/DreamLoveBetty/ffpgXui/releases/latest/download/hotupdate-manifest.json',
      () => ({ redirect: 'follow' }),
      { retries: 2, baseDelayMs: 0 }
    );
    expect(attempts).toBe(3);
    expect(recovered.status).toBe(200);
    expect(await recovered.text()).toBe('ok-payload');

    let failingAttempts = 0;
    await expect(
      fetchWithRetry(
        async () => {
          failingAttempts += 1;
          throw new Error('persistent failure');
        },
        'https://example.invalid/update',
        () => ({}),
        { retries: 2, baseDelayMs: 0 }
      )
    ).rejects.toThrow('persistent failure');
    expect(failingAttempts).toBe(3);
  });
});
