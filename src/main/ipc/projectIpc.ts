import {
  errResult,
  IpcChannels,
  okResult,
  type IpcResult,
  type ProjectOpenResponse
} from '../../shared/ipc';
import type { ProjectFileV1 } from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import { getSharedMediaRuntime, type MediaRuntime } from '../media/mediaRuntime';
import { appendRecentProject } from '../storage/projectStore';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

export interface ProjectIpcDeps {
  getRuntime: (context: IpcContext) => Promise<MediaRuntime>;
  showSaveProjectDialog?: (
    context: IpcContext,
    defaultName: string
  ) => Promise<{ canceled: boolean; filePath: string | null }>;
  showOpenProjectDialog?: (
    context: IpcContext
  ) => Promise<{ canceled: boolean; filePath: string | null }>;
}

async function defaultShowSaveProjectDialog(
  context: IpcContext,
  defaultName: string
): Promise<{ canceled: boolean; filePath: string | null }> {
  const { dialog } = await import('electron');
  const parent = context.getMainWindow() ?? undefined;
  const safeStem = defaultName.replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名工程';
  const options = {
    title: '保存 ffpgXui 工程文件',
    defaultPath: `${safeStem}.ffpgx`,
    filters: [{ name: 'ffpgXui 工程文件 (*.ffpgx)', extensions: ['ffpgx'] }]
  };
  const res = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options);
  return {
    canceled: res.canceled,
    filePath: res.filePath ?? null
  };
}

async function defaultShowOpenProjectDialog(
  context: IpcContext
): Promise<{ canceled: boolean; filePath: string | null }> {
  const { dialog } = await import('electron');
  const parent = context.getMainWindow() ?? undefined;
  const options = {
    title: '打开 ffpgXui 工程文件',
    filters: [{ name: 'ffpgXui 工程文件 (*.ffpgx)', extensions: ['ffpgx'] }],
    properties: ['openFile' as const]
  };
  const res = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  return {
    canceled: res.canceled,
    filePath: res.filePaths[0] ?? null
  };
}

/**
 * Creates a testable Project IPC registrar implementing `project:save` and `project:open`.
 */
export function createProjectIpcRegistrar(deps: ProjectIpcDeps): IpcRegistrar {
  return async (router: IpcRouter, context: IpcContext) => {
    const saveDialog = deps.showSaveProjectDialog ?? defaultShowSaveProjectDialog;
    const openDialog = deps.showOpenProjectDialog ?? defaultShowOpenProjectDialog;

    router.handle(
      IpcChannels.PROJECT_SAVE,
      async (
        _event,
        payload: { project: ProjectFileV1; targetPath?: string }
      ): Promise<IpcResult<{ canceled: boolean; savedPath: string | null }>> => {
        if (!payload?.project) {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '缺少要保存的工程数据', '请刷新界面后重试。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          let targetPath = payload.targetPath?.trim();
          if (!targetPath) {
            const dlg = await saveDialog(context, payload.project.name);
            if (dlg.canceled || !dlg.filePath) {
              return okResult({ canceled: true, savedPath: null });
            }
            targetPath = dlg.filePath;
          }

          const { savedPath } = await runtime.projectStore.saveProject(
            payload.project,
            targetPath
          );
          const settings = await runtime.settingsStore.get();
          await runtime.updateSettings({
            recentProjects: appendRecentProject(settings.recentProjects, savedPath)
          });

          return okResult({ canceled: false, savedPath });
        } catch (err) {
          return errResult(toErrorInfo(err, 'PROJECT_SAVE_FAILED', '保存工程文件失败'));
        }
      }
    );

    router.handle(
      IpcChannels.PROJECT_OPEN,
      async (_event, filePath?: string): Promise<IpcResult<ProjectOpenResponse>> => {
        try {
          const runtime = await deps.getRuntime(context);
          let targetPath = filePath?.trim();
          if (!targetPath) {
            const dlg = await openDialog(context);
            if (dlg.canceled || !dlg.filePath) {
              return okResult({
                canceled: true,
                filePath: null,
                project: null,
                missingAssets: []
              });
            }
            targetPath = dlg.filePath;
          }

          const opened = await runtime.projectStore.openProject(targetPath);
          const settings = await runtime.settingsStore.get();
          await runtime.updateSettings({
            recentProjects: appendRecentProject(settings.recentProjects, opened.filePath)
          });

          return okResult({
            canceled: false,
            filePath: opened.filePath,
            project: opened.project,
            missingAssets: opened.missingAssets
          });
        } catch (err) {
          return errResult(toErrorInfo(err, 'PROJECT_OPEN_FAILED', '打开工程文件失败'));
        }
      }
    );
  };
}

export const registerProjectIpc: IpcRegistrar = createProjectIpcRegistrar({
  getRuntime: getSharedMediaRuntime
});
