import {
  errResult,
  IpcChannels,
  okResult,
  type IpcResult,
  type JobPreviewResponse,
  type SafeOutputPathPayload,
  type SafeOutputPathResponse
} from '../../shared/ipc';
import type { JobSpec } from '../../shared/types';
import { compileJobCommand } from '../ffmpeg/commandCompiler';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import { resolveSafeOutputPath } from '../ffmpeg/outputPathGuard';
import { ffmpegSupportsFilter } from '../ffmpeg/textWatermarkRasterizer';
import { getSharedMediaRuntime, type MediaRuntime } from '../media/mediaRuntime';
import type { IpcContext, IpcRegistrar, IpcRouter } from './index';

export interface JobIpcDeps {
  getRuntime: (context: IpcContext) => Promise<MediaRuntime>;
}

/**
 * Creates a testable Job IPC registrar implementing `job:previewCommand`, `job:start`,
 * `job:cancel`, and `job:resolveSafeOutputPath`.
 */
export function createJobIpcRegistrar(deps: JobIpcDeps): IpcRegistrar {
  return async (router: IpcRouter, context: IpcContext) => {
    router.handle(
      IpcChannels.JOB_RESOLVE_SAFE_OUTPUT_PATH,
      async (
        _event,
        payload: SafeOutputPathPayload
      ): Promise<IpcResult<SafeOutputPathResponse>> => {
        if (!payload || typeof payload.desiredOutputPath !== 'string') {
          return errResult(
            createErrorInfo('INVALID_ARGUMENT', '输出路径参数无效', '请提供有效的输出路径。')
          );
        }
        try {
          const resolved = resolveSafeOutputPath({
            inputPaths: Array.isArray(payload.inputPaths) ? payload.inputPaths : [],
            desiredOutputPath: payload.desiredOutputPath,
            extraSourcePaths: Array.isArray(payload.extraSourcePaths)
              ? payload.extraSourcePaths
              : []
          });
          return okResult({
            safeOutputPath: resolved.safeOutputPath,
            renamedFromCollision: resolved.renamedFromCollision
          });
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'RESOLVE_OUTPUT_PATH_FAILED', '校验安全输出路径失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.JOB_PREVIEW_COMMAND,
      async (_event, spec: JobSpec): Promise<IpcResult<JobPreviewResponse>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const [binaries, settings, hwAccel] = await Promise.all([
            runtime.resolveBinaries(),
            runtime.settingsStore.get(),
            runtime.detectHwAccel()
          ]);
          const [supportsDrawtext, supportsSubtitles] = await Promise.all([
            ffmpegSupportsFilter(binaries.ffmpegPath, 'drawtext'),
            ffmpegSupportsFilter(binaries.ffmpegPath, 'subtitles')
          ]);

          const compiled = compileJobCommand(spec, {
            hwAccel,
            enableHwAccel: settings.enableHwAccel,
            supportsDrawtext,
            supportsSubtitles
          });

          return okResult({
            argv: compiled.argv,
            commandLine: compiled.commandLine,
            safeOutputPath: compiled.safeOutputPath,
            selectedVideoEncoder: compiled.selectedVideoEncoder,
            isHardwareEncoder: compiled.isHardwareEncoder,
            warnings: compiled.warnings
          });
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'JOB_PREVIEW_FAILED', '生成 FFmpeg 命令预览失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.JOB_START,
      async (
        _event,
        spec: JobSpec
      ): Promise<IpcResult<{ jobId: string; safeOutputPath: string }>> => {
        try {
          const runtime = await deps.getRuntime(context);
          const [binaries, settings, hwAccel] = await Promise.all([
            runtime.resolveBinaries(),
            runtime.settingsStore.get(),
            runtime.detectHwAccel()
          ]);

          const started = await runtime.processRunner.startJob(spec, {
            ffmpegPath: binaries.ffmpegPath,
            ffprobePath: binaries.ffprobePath,
            probeService: runtime.probeService,
            hwAccel,
            enableHwAccel: settings.enableHwAccel
          });

          return okResult({
            jobId: started.jobId,
            safeOutputPath: started.safeOutputPath
          });
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'JOB_START_FAILED', '启动视频导出任务失败')
          );
        }
      }
    );

    router.handle(
      IpcChannels.JOB_CANCEL,
      async (_event, jobId: string): Promise<IpcResult<void>> => {
        if (!jobId || typeof jobId !== 'string') {
          return okResult(undefined);
        }
        try {
          const runtime = await deps.getRuntime(context);
          await runtime.processRunner.cancelJob(jobId);
          return okResult(undefined);
        } catch (err) {
          return errResult(
            toErrorInfo(err, 'JOB_CANCEL_FAILED', '取消导出任务失败')
          );
        }
      }
    );
  };
}

export const registerJobIpc: IpcRegistrar = createJobIpcRegistrar({
  getRuntime: getSharedMediaRuntime
});
