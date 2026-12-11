import {
  errResult,
  IpcChannels,
  okResult,
  type IpcResult
} from '../../shared/ipc';
import type { BatchTaskState, JobSpec } from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import { getSharedMediaRuntime, type MediaRuntime } from '../media/mediaRuntime';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

export interface BatchIpcDeps {
  getRuntime: (context: IpcContext) => Promise<MediaRuntime>;
}

/**
 * Creates a testable Batch IPC registrar implementing `batch:start`, `batch:cancel`,
 * `batch:cancelItem`, `batch:retryFailed`, and `batch:getState`.
 */
export function createBatchIpcRegistrar(deps: BatchIpcDeps): IpcRegistrar {
  return async (router: IpcRouter, context: IpcContext) => {
    router.handle(
      IpcChannels.BATCH_START,
      async (
        _event,
        payload: {
          mode: 'batch-edit' | 'batch-convert';
          specs: JobSpec[];
          concurrency?: number;
        }
      ): Promise<IpcResult<BatchTaskState>> => {
        if (!payload || !Array.isArray(payload.specs)) {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '批量任务参数无效', '请检查待处理文件列表。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          const settings = await runtime.settingsStore.get();
          const state = await runtime.batchScheduler.startBatch({
            mode: payload.mode === 'batch-edit' ? 'batch-edit' : 'batch-convert',
            specs: payload.specs,
            concurrency: payload.concurrency ?? settings.batchConcurrency
          });
          return okResult(state);
        } catch (err) {
          return errResult(toErrorInfo(err, 'BATCH_START_FAILED', '启动批量处理队列失败'));
        }
      }
    );

    router.handle(
      IpcChannels.BATCH_CANCEL,
      async (_event, batchId: string): Promise<IpcResult<void>> => {
        if (!batchId || typeof batchId !== 'string') {
          return okResult(undefined);
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.batchScheduler.cancelBatch(batchId);
          return okResult(undefined);
        } catch (err) {
          return errResult(toErrorInfo(err, 'BATCH_CANCEL_FAILED', '取消批量队列失败'));
        }
      }
    );

    router.handle(
      IpcChannels.BATCH_CANCEL_ITEM,
      async (
        _event,
        payload: { batchId: string; itemId: string }
      ): Promise<IpcResult<void>> => {
        if (!payload?.batchId || !payload?.itemId) {
          return okResult(undefined);
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.batchScheduler.cancelItem(payload.batchId, payload.itemId);
          return okResult(undefined);
        } catch (err) {
          return errResult(toErrorInfo(err, 'BATCH_CANCEL_ITEM_FAILED', '取消单项批量任务失败'));
        }
      }
    );

    router.handle(
      IpcChannels.BATCH_RETRY_FAILED,
      async (_event, batchId: string): Promise<IpcResult<BatchTaskState>> => {
        if (!batchId || typeof batchId !== 'string') {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '缺少批量队列 ID', '请刷新后重试。')
          );
        }
        try {
          const runtime = await deps.getRuntime(context);
          const next = await runtime.batchScheduler.retryFailed(batchId);
          return okResult(next);
        } catch (err) {
          return errResult(toErrorInfo(err, 'BATCH_RETRY_FAILED', '重试失败任务失败'));
        }
      }
    );

    router.handle(
      IpcChannels.BATCH_GET_STATE,
      async (_event, batchId: string): Promise<IpcResult<BatchTaskState | null>> => {
        if (!batchId || typeof batchId !== 'string') {
          return okResult(null);
        }
        try {
          const runtime = await deps.getRuntime(context);
          return okResult(runtime.batchScheduler.getState(batchId));
        } catch (err) {
          return errResult(toErrorInfo(err, 'BATCH_STATE_FAILED', '读取批量队列状态失败'));
        }
      }
    );
  };
}

export const registerBatchIpc: IpcRegistrar = createBatchIpcRegistrar({
  getRuntime: getSharedMediaRuntime
});
