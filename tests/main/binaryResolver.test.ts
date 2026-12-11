import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BinaryResolver } from '@main/ffmpeg/binaryResolver';
import { HwAccelDetector } from '@main/ffmpeg/hwAccelDetector';

async function createFakeBinary(
  dir: string,
  name: string,
  versionBanner: string,
  executable = true
): Promise<string> {
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, name);
  await writeFile(
    filePath,
    `#!/bin/sh\necho "${name} version ${versionBanner}"\n`,
    'utf8'
  );
  await chmod(filePath, executable ? 0o755 : 0o644);
  return filePath;
}

describe('BinaryResolver & HwAccelDetector', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-bin-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('resolves local Homebrew ffmpeg/ffprobe and probes hardware acceleration in < 500ms', async () => {
    const resolver = new BinaryResolver({
      isPackaged: false,
      appRootPath: process.cwd()
    });
    const status = await resolver.resolve();

    expect(status.resolved).toBe(true);
    expect(status.ffmpegPath).toBeTruthy();
    expect(status.ffprobePath).toBeTruthy();
    expect(status.ffmpegVersion).toBeTruthy();
    expect(status.ffprobeVersion).toBeTruthy();

    const detector = new HwAccelDetector();
    const caps = await detector.detect(status.ffmpegPath, true);

    expect(caps.probeDurationMs).toBeLessThan(500);
    expect(caps.availableEncoders.length).toBeGreaterThan(0);
    if (process.platform === 'darwin') {
      expect(caps.hardwareAvailable).toBe(true);
      expect(caps.activeBackend).toBe('videotoolbox');
      expect(caps.preferredH264Encoder).toBe('h264_videotoolbox');
      expect(caps.summaryLabel).toContain('VideoToolbox');
    }

    const missingCaps = await detector.detect(null, true);
    expect(missingCaps.hardwareAvailable).toBe(false);
    expect(missingCaps.activeBackend).toBe('software');
  });

  it('follows strict priority: custom -> bundled -> dev PATH', async () => {
    const root = await makeTempDir();
    const customDir = join(root, 'custom');
    const resourcesDir = join(root, 'resources');
    const bundledDir = join(resourcesDir, 'bin', `${process.platform}-${process.arch}`);
    const pathDir = join(root, 'syspath');

    const customFfmpeg = await createFakeBinary(customDir, 'ffmpeg', '9.9.9-custom');
    const customFfprobe = await createFakeBinary(customDir, 'ffprobe', '9.9.9-custom');
    await createFakeBinary(bundledDir, 'ffmpeg', '8.8.8-bundled');
    await createFakeBinary(bundledDir, 'ffprobe', '8.8.8-bundled');
    await createFakeBinary(pathDir, 'ffmpeg', '7.7.7-path');
    await createFakeBinary(pathDir, 'ffprobe', '7.7.7-path');

    const resolver = new BinaryResolver({
      platform: process.platform,
      arch: process.arch,
      isPackaged: false,
      appRootPath: root,
      resourcesPath: resourcesDir,
      pathEnv: pathDir,
      extraPathDirs: []
    });

    // 1. Custom takes priority
    const res1 = await resolver.resolve({
      customFfmpegPath: customFfmpeg,
      customFfprobePath: customFfprobe
    });
    expect(res1.resolved).toBe(true);
    expect(res1.ffmpegSource).toBe('custom');
    expect(res1.ffprobeSource).toBe('custom');
    expect(res1.ffmpegVersion).toBe('9.9.9-custom');

    // 2. Bundled takes priority when custom is unset
    const res2 = await resolver.resolve({
      customFfmpegPath: null,
      customFfprobePath: null
    });
    expect(res2.resolved).toBe(true);
    expect(res2.ffmpegSource).toBe('bundled');
    expect(res2.ffmpegVersion).toBe('8.8.8-bundled');

    // 3. Dev PATH fallback when bundled is absent
    await rm(bundledDir, { recursive: true, force: true });
    resolver.invalidateCache();
    const res3 = await resolver.resolve();
    expect(res3.resolved).toBe(true);
    expect(res3.ffmpegSource).toBe('path');
    expect(res3.ffmpegVersion).toBe('7.7.7-path');
  });

  it('disables system PATH fallback in packaged mode and strictly honors custom -> bundled only', async () => {
    const root = await makeTempDir();
    const pathDir = join(root, 'syspath');
    const resourcesDir = join(root, 'resources');
    const bundledDir = join(resourcesDir, 'bin', `${process.platform}-${process.arch}`);
    const customDir = join(root, 'custom');

    await createFakeBinary(pathDir, 'ffmpeg', '7.7.7-path');
    await createFakeBinary(pathDir, 'ffprobe', '7.7.7-path');

    // 1. Even with valid executables in pathEnv (and default extraPathDirs), packaged mode never falls back to PATH
    const missingBundledResolver = new BinaryResolver({
      platform: process.platform,
      arch: process.arch,
      isPackaged: true,
      resourcesPath: join(root, 'empty-resources'),
      pathEnv: pathDir
    });
    const missingStatus = await missingBundledResolver.resolve();
    expect(missingStatus.resolved).toBe(false);
    expect(missingStatus.ffmpegSource).toBe('missing');
    expect(missingStatus.ffprobeSource).toBe('missing');
    expect(missingStatus.error?.code).toBe('FFMPEG_NOT_FOUND');
    expect(missingStatus.error?.message).toContain('内置');
    expect(missingStatus.error?.suggestion).toContain(`resources/bin/${process.platform}-${process.arch}`);

    // Also verify empty PATH still yields clear missing guidance
    const emptyPathResolver = new BinaryResolver({
      platform: process.platform,
      arch: process.arch,
      isPackaged: true,
      resourcesPath: join(root, 'empty-resources'),
      pathEnv: ''
    });
    const emptyPathStatus = await emptyPathResolver.resolve();
    expect(emptyPathStatus.resolved).toBe(false);
    expect(emptyPathStatus.error?.code).toBe('FFMPEG_NOT_FOUND');

    // 2. When bundled exists in resourcesPath/bin/<platform>-<arch>, packaged mode picks bundled over PATH
    await createFakeBinary(bundledDir, 'ffmpeg', '8.8.8-bundled');
    await createFakeBinary(bundledDir, 'ffprobe', '8.8.8-bundled');
    const customFfmpeg = await createFakeBinary(customDir, 'ffmpeg', '9.9.9-custom');
    const customFfprobe = await createFakeBinary(customDir, 'ffprobe', '9.9.9-custom');

    const packagedResolver = new BinaryResolver({
      platform: process.platform,
      arch: process.arch,
      isPackaged: true,
      resourcesPath: resourcesDir,
      pathEnv: pathDir
    });
    const bundledStatus = await packagedResolver.resolve();
    expect(bundledStatus.resolved).toBe(true);
    expect(bundledStatus.ffmpegSource).toBe('bundled');
    expect(bundledStatus.ffprobeSource).toBe('bundled');
    expect(bundledStatus.ffmpegVersion).toBe('8.8.8-bundled');

    // 3. Explicit custom path overrides bundled in packaged mode
    const customStatus = await packagedResolver.resolve({
      customFfmpegPath: customFfmpeg,
      customFfprobePath: customFfprobe
    });
    expect(customStatus.resolved).toBe(true);
    expect(customStatus.ffmpegSource).toBe('custom');
    expect(customStatus.ffprobeSource).toBe('custom');
    expect(customStatus.ffmpegVersion).toBe('9.9.9-custom');

    // 4. Non-executable bundled binary in packaged mode reports clear error instead of falling back to PATH
    if (process.platform !== 'win32') {
      await chmod(join(bundledDir, 'ffmpeg'), 0o644);
      packagedResolver.invalidateCache();
      const nonExecBundled = await packagedResolver.resolve({
        customFfmpegPath: null,
        customFfprobePath: null
      });
      expect(nonExecBundled.resolved).toBe(false);
      expect(nonExecBundled.ffmpegSource).toBe('missing');
      expect(nonExecBundled.error?.code).toBe('BINARY_NOT_EXECUTABLE');
    }
  });

  it('rejects non-executable or non-existent custom paths in validateCustomPaths', async () => {
    const root = await makeTempDir();
    const nonExec = await createFakeBinary(root, 'ffmpeg', '1.0.0', false);

    const resolver = new BinaryResolver({
      isPackaged: false,
      appRootPath: root,
      pathEnv: '',
      extraPathDirs: []
    });

    const badFileStatus = await resolver.validateCustomPaths({
      ffmpegPath: join(root, 'does-not-exist'),
      ffprobePath: null
    });
    expect(badFileStatus.resolved).toBe(false);
    expect(badFileStatus.error?.code).toBe('BINARY_NOT_FOUND');

    if (process.platform !== 'win32') {
      const nonExecStatus = await resolver.validateCustomPaths({
        ffmpegPath: nonExec,
        ffprobePath: null
      });
      expect(nonExecStatus.resolved).toBe(false);
      expect(nonExecStatus.error?.code).toBe('BINARY_NOT_EXECUTABLE');
    }
  });
});
