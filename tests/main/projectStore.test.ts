import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { IpcContext, IpcRouter } from '@main/ipc';
import { createProjectIpcRegistrar } from '@main/ipc/projectIpc';
import { MediaRuntime } from '@main/media/mediaRuntime';
import { appendRecentProject, ProjectStore } from '@main/storage/projectStore';
import { IpcChannels, type IpcChannelName, type ProjectOpenResponse } from '@shared/ipc';
import type { ProjectFileV1 } from '@shared/types';

const FIXTURES_DIR = '/tmp/ffpgxui-fixtures';

describe('ProjectStore & projectIpc (.ffpgx persistence & missing asset relink)', () => {
  const tempDirs: string[] = [];
  const runtimes: MediaRuntime[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ffpgx-proj-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((r) => r.shutdown()));
    await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  function buildSampleProject(assetPath: string, missingPath?: string): ProjectFileV1 {
    const assets: ProjectFileV1['assets'] = [
      {
        id: 'asset_1',
        filePath: assetPath,
        fileName: 'sample_1080p.mp4',
        mediaKind: 'video',
        durationSec: 4,
        width: 1920,
        height: 1080,
        sizeBytes: 7403031
      }
    ];
    if (missingPath) {
      assets.push({
        id: 'asset_missing',
        filePath: missingPath,
        fileName: 'moved_video.mp4',
        mediaKind: 'video',
        durationSec: 5,
        width: 1280,
        height: 720,
        sizeBytes: 123456
      });
    }
    return {
      schemaVersion: 1,
      appVersion: '0.1.0',
      name: '测试剪辑工程',
      createdAt: '2026-12-09T10:00:00Z',
      updatedAt: '2026-12-09T10:00:00Z',
      activeModule: 'video-edit',
      assets,
      timeline: {
        projectName: '测试剪辑工程',
        durationSec: 4,
        playheadSec: 1.2,
        zoomLevel: 1.2,
        selectedClipId: 'clip_1',
        tracks: [
          {
            id: 'v1',
            type: 'video',
            name: 'V1 视频轨',
            muted: false,
            locked: false,
            clips: [
              {
                id: 'clip_1',
                mediaId: 'asset_1',
                trackId: 'v1',
                trackType: 'video',
                label: 'sample_1080p.mp4',
                sourceInSec: 0,
                sourceOutSec: 4,
                timelineStartSec: 0,
                speed: 1,
                volume: 1,
                muted: false,
                fadeInSec: 0,
                fadeOutSec: 0
              }
            ]
          }
        ]
      },
      moduleParams: { formatConvert: { crf: 20 } }
    };
  }

  it('saves and opens .ffpgx project atomically and detects missing assets cleanly', async () => {
    const dir = await makeTempDir();
    const store = new ProjectStore();
    const rawTarget = join(dir, 'demo_project');

    const project = buildSampleProject(
      `${FIXTURES_DIR}/sample_1080p.mp4`,
      join(dir, 'moved_video.mp4')
    );

    const { savedPath } = await store.saveProject(project, rawTarget);
    expect(savedPath).toBe(join(dir, 'demo_project.ffpgx'));

    const fileJson = JSON.parse(await readFile(savedPath, 'utf8')) as ProjectFileV1;
    expect(fileJson.schemaVersion).toBe(1);
    expect(fileJson.name).toBe('测试剪辑工程');

    const opened = await store.openProject(savedPath);
    expect(opened.project.assets).toHaveLength(2);
    expect(opened.missingAssets).toEqual([
      {
        assetId: 'asset_missing',
        filePath: join(dir, 'moved_video.mp4'),
        fileName: 'moved_video.mp4'
      }
    ]);

    // Recent projects list capped at 10 unique entries
    let recent: string[] = [];
    for (let i = 1; i <= 12; i++) {
      recent = appendRecentProject(recent, `/tmp/p${i}.ffpgx`, 10);
    }
    expect(recent).toHaveLength(10);
    expect(recent[0]).toBe('/tmp/p12.ffpgx');
  });

  it('runs projectIpc save & open roundtrip and updates settings.recentProjects', async () => {
    const userDataDir = await makeTempDir();
    const projDir = await makeTempDir();
    const runtime = new MediaRuntime({
      userDataDir,
      isPackaged: false,
      resourcesPath: process.cwd(),
      appRootPath: process.cwd()
    });
    runtimes.push(runtime);

    const handlers = new Map<IpcChannelName, (event: unknown, ...args: unknown[]) => unknown>();
    const router: IpcRouter = {
      handle(ch, handler) {
        handlers.set(ch, handler as (event: unknown, ...args: unknown[]) => unknown);
      }
    };
    const ctx: IpcContext = {
      getMainWindow: () => null,
      registerCleanup: () => () => undefined,
      emitToRenderer: () => undefined
    };

    await createProjectIpcRegistrar({ getRuntime: async () => runtime })(router, ctx);

    const projectPath = join(projDir, 'ipc_test.ffpgx');
    const proj = buildSampleProject(`${FIXTURES_DIR}/sample_1080p.mp4`);

    const saveRes = (await handlers.get(IpcChannels.PROJECT_SAVE)!({}, {
      project: proj,
      targetPath: projectPath
    })) as { ok: true; data: { canceled: boolean; savedPath: string } };
    expect(saveRes.ok).toBe(true);
    expect(saveRes.data.savedPath).toBe(projectPath);

    const openRes = (await handlers.get(IpcChannels.PROJECT_OPEN)!({}, projectPath)) as {
      ok: true;
      data: ProjectOpenResponse;
    };
    expect(openRes.ok).toBe(true);
    expect(openRes.data.canceled).toBe(false);
    expect(openRes.data.missingAssets).toEqual([]);
    expect(openRes.data.project?.name).toBe('测试剪辑工程');

    const settings = await runtime.settingsStore.get();
    expect(settings.recentProjects[0]).toBe(projectPath);
  });
});
