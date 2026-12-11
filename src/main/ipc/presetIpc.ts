import { errResult, IpcChannels, okResult, type IpcResult } from '../../shared/ipc';
import type { Preset } from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import { getSharedMediaRuntime, type MediaRuntime } from '../media/mediaRuntime';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

export interface PresetIpcDeps {
  getRuntime: (context: IpcContext) => Promise<MediaRuntime>;
}

/**
 * Creates a testable Preset IPC registrar implementing `preset:list`, `preset:saveCustom`,
 * and `preset:deleteCustom`.
 */
export function createPresetIpcRegistrar(deps: PresetIpcDeps): IpcRegistrar {
  return async (router: IpcRouter, context: IpcContext) => {
    router.handle(
      IpcChannels.PRESET_LIST,
      async (): Promise<IpcResult<Preset[]>> => {
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.presetStore.listPresets());
        } catch (err) {
          return errResult(toErrorInfo(err, 'PRESET_LIST_FAILED', '读取场景预设列表失败'));
        }
      }
    );

    router.handle(
      IpcChannels.PRESET_SAVE_CUSTOM,
      async (_event, preset: Preset): Promise<IpcResult<Preset[]>> => {
        if (!preset || typeof preset !== 'object') {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '自定义预设参数无效', '请检查预设名称与参数设置。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.presetStore.saveCustomPreset(preset));
        } catch (err) {
          return errResult(toErrorInfo(err, 'PRESET_SAVE_FAILED', '保存自定义预设失败'));
        }
      }
    );

    router.handle(
      IpcChannels.PRESET_DELETE_CUSTOM,
      async (_event, presetId: string): Promise<IpcResult<Preset[]>> => {
        if (!presetId || typeof presetId !== 'string') {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '预设 ID 无效', '请选择要删除的自定义预设。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(await runtime.presetStore.deleteCustomPreset(presetId));
        } catch (err) {
          return errResult(toErrorInfo(err, 'PRESET_DELETE_FAILED', '删除自定义预设失败'));
        }
      }
    );
  };
}

export const registerPresetIpc: IpcRegistrar = createPresetIpcRegistrar({
  getRuntime: getSharedMediaRuntime
});
