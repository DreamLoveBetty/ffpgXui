import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type {
  AppSettings,
  DownloadEngineStatus,
  DownloadFormatOption,
  DownloadPlatform,
  DownloadProbeResult,
  DownloadProgressPayload,
  DownloadQualityPreset,
  DownloadStartRequest,
  DownloadTaskRecord
} from '../../shared/types';
import { createErrorInfo, toErrorInfo } from '../ffmpeg/errorTranslator';
import type { CookieSessionManager } from './cookieSessionManager';
import type { DownloadBinaryResolver } from './downloadBinaryResolver';
import { translateDownloadError } from './downloadErrorTranslator';
import type { DownloadStore } from './downloadStore';
import {
  detectPlatformFromExtractor,
  detectPlatformFromUrl,
  extractUrlsFromText,
  getPlatformFolderName,
  getPlatformLabel
} from './platformDetector';

const execFileAsync = promisify(execFile);

export interface DownloadManagerDeps {
  binaryResolver: DownloadBinaryResolver;
  cookieManager: CookieSessionManager;
  downloadStore: DownloadStore;
  getSettings: () => Promise<AppSettings>;
  getFfmpegPath: () => Promise<string | null>;
  getDefaultDownloadsBaseDir?: () => string;
  onProgress?: (payload: DownloadProgressPayload) => void;
}

export interface ParsedProgressLine {
  percent?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speedText?: string;
  etaText?: string;
}

export interface BuildYtDlpDownloadArgsInput {
  url: string;
  outputDir: string;
  qualityPreset: DownloadQualityPreset;
  formatId?: string;
  downloadSubtitles?: boolean;
  ffmpegPath?: string | null;
  jsRuntimeKind?: DownloadEngineStatus['jsRuntimeKind'];
  jsRuntimePath?: string | null;
  proxyMode: AppSettings['downloadProxyMode'];
  proxyUrl?: string | null;
  cookiesFilePath?: string | null;
}

/**
 * Pure helper to build yt-dlp format selector arguments from a quality preset.
 */
export function buildFormatArgs(
  qualityPreset: DownloadQualityPreset,
  formatId?: string
): { args: string[]; audioOnly: boolean } {
  if (qualityPreset === 'audio-mp3') {
    return {
      audioOnly: true,
      args: ['-f', 'bestaudio/best', '-x', '--audio-format', 'mp3', '--audio-quality', '0']
    };
  }
  if (qualityPreset === 'audio-m4a') {
    return {
      audioOnly: true,
      args: ['-f', 'bestaudio/best', '-x', '--audio-format', 'm4a', '--audio-quality', '0']
    };
  }

  if (formatId && formatId !== '__login_hd__') {
    return {
      audioOnly: false,
      args: ['-f', `${formatId}+bestaudio/best/${formatId}`, '--merge-output-format', 'mp4']
    };
  }

  const heightMap: Partial<Record<DownloadQualityPreset, number>> = {
    '2160p': 2160,
    '1080p': 1080,
    '720p': 720,
    '480p': 480
  };
  const maxHeight = heightMap[qualityPreset];
  const formatSelector = maxHeight
    ? `bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]/bv*+ba/b`
    : 'bv*+ba/b';

  return {
    audioOnly: false,
    args: ['-f', formatSelector, '--merge-output-format', 'mp4']
  };
}

/**
 * Pure helper to assemble proxy, JS runtime, FFmpeg location, and optional cookies arguments.
 */
export function buildCommonYtDlpArgs(input: {
  ffmpegPath?: string | null;
  jsRuntimeKind?: DownloadEngineStatus['jsRuntimeKind'];
  jsRuntimePath?: string | null;
  proxyMode: AppSettings['downloadProxyMode'];
  proxyUrl?: string | null;
  cookiesFilePath?: string | null;
}): string[] {
  const args: string[] = ['--no-warnings', '--no-color'];

  if (input.ffmpegPath) {
    args.push('--ffmpeg-location', dirname(input.ffmpegPath));
  }

  if (input.jsRuntimeKind && input.jsRuntimeKind !== 'none' && input.jsRuntimePath) {
    args.push('--js-runtimes', `${input.jsRuntimeKind}:${input.jsRuntimePath}`);
  }

  if (input.proxyMode === 'direct') {
    args.push('--proxy', '');
  } else if (input.proxyMode === 'custom' && input.proxyUrl?.trim()) {
    args.push('--proxy', input.proxyUrl.trim());
  }

  if (input.cookiesFilePath) {
    args.push('--cookies', input.cookiesFilePath);
  }

  return args;
}

/**
 * Pure helper to assemble full `yt-dlp` download invocation arguments.
 */
export function buildYtDlpDownloadArgs(input: BuildYtDlpDownloadArgsInput): string[] {
  const common = buildCommonYtDlpArgs(input);
  const { args: formatArgs, audioOnly } = buildFormatArgs(input.qualityPreset, input.formatId);

  const outputTemplate = join(input.outputDir, '%(title).90B [%(id)s].%(ext)s');
  const args: string[] = [
    ...common,
    '--no-playlist',
    '--no-simulate',
    '--newline',
    '--progress',
    '--windows-filenames',
    '--no-overwrites',
    '--progress-template',
    'download:FFPGX_PROGRESS:%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress._speed_str)s|%(progress._eta_str)s',
    '--progress-template',
    'postprocess:FFPGX_POSTPROCESS:%(progress.status)s|%(progress.postprocessor)s',
    '--print',
    'before_dl:FFPGX_META_EXTRACTOR:%(extractor_key)s',
    '--print',
    'before_dl:FFPGX_META_TITLE:%(title)s',
    '--print',
    'before_dl:FFPGX_META_AUTHOR:%(uploader)s',
    '--print',
    'before_dl:FFPGX_META_DURATION:%(duration)s',
    '--print',
    'before_dl:FFPGX_META_HEIGHT:%(height)s',
    '--print',
    'before_dl:FFPGX_META_THUMB:%(thumbnail)s',
    '--print',
    'after_move:FFPGX_FINAL_PATH:%(filepath)s',
    ...formatArgs,
    '-o',
    outputTemplate
  ];

  if (!audioOnly && input.downloadSubtitles) {
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', 'zh.*,en.*', '--embed-subs');
  }

  args.push('--', input.url);
  return args;
}

/**
 * Parses either our structured `FFPGX_PROGRESS:...` line or standard `[download]` output.
 */
export function parseYtDlpProgressLine(line: string): ParsedProgressLine | null {
  const trimmed = line.trim();
  if (trimmed.startsWith('FFPGX_PROGRESS:')) {
    const payload = trimmed.slice('FFPGX_PROGRESS:'.length);
    const [pctRaw, dlRaw, totalRaw, estRaw, speedRaw, etaRaw] = payload.split('|');
    const pctNum = Number.parseFloat((pctRaw ?? '').replace(/[%~]/g, '').trim());
    const downloadedBytes = parsePositiveNumber(dlRaw);
    const totalBytes = parsePositiveNumber(totalRaw) ?? parsePositiveNumber(estRaw);
    const computedPct =
      Number.isFinite(pctNum)
        ? clampPercent(pctNum)
        : downloadedBytes !== undefined && totalBytes && totalBytes > 0
          ? clampPercent((downloadedBytes / totalBytes) * 100)
          : undefined;

    return {
      ...(computedPct !== undefined ? { percent: computedPct } : {}),
      ...(downloadedBytes !== undefined ? { downloadedBytes } : {}),
      ...(totalBytes !== undefined ? { totalBytes } : {}),
      ...(cleanMetricStr(speedRaw) ? { speedText: cleanMetricStr(speedRaw) } : {}),
      ...(cleanMetricStr(etaRaw) ? { etaText: cleanMetricStr(etaRaw) } : {})
    };
  }

  // Fallback for standard yt-dlp `[download]  42.3% of ~120.5MiB at  4.21MiB/s ETA 00:18`
  const stdMatch = trimmed.match(
    /^\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?([^\s]+)(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/i
  );
  if (stdMatch) {
    return {
      percent: clampPercent(Number.parseFloat(stdMatch[1])),
      ...(cleanMetricStr(stdMatch[3]) ? { speedText: cleanMetricStr(stdMatch[3]) } : {}),
      ...(cleanMetricStr(stdMatch[4]) ? { etaText: cleanMetricStr(stdMatch[4]) } : {})
    };
  }

  return null;
}

/**
 * Coordinates URL probing, guest-first + on-demand authenticated downloading,
 * per-platform directory classification, concurrency queue, cancellation, and persistence.
 */
export class DownloadManager {
  private readonly deps: DownloadManagerDeps;
  private tasks: DownloadTaskRecord[] = [];
  private loaded = false;
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly cancelledIds = new Set<string>();
  private runningCount = 0;

  constructor(deps: DownloadManagerDeps) {
    this.deps = deps;
  }

  async ensureLoaded(): Promise<void> {
    if (!this.loaded) {
      this.tasks = await this.deps.downloadStore.load();
      this.loaded = true;
    }
  }

  async getDefaultDownloadRoot(): Promise<string> {
    const settings = await this.deps.getSettings();
    if (settings.defaultDownloadDir) {
      return settings.defaultDownloadDir;
    }
    const base =
      this.deps.getDefaultDownloadsBaseDir?.() ?? join(homedir(), 'Downloads');
    return join(base, 'ffpgXui');
  }

  async resolvePlatformDir(
    platform: DownloadPlatform,
    overrideRootDir?: string | null,
    overrideSubfolder?: boolean
  ): Promise<string> {
    const settings = await this.deps.getSettings();
    const rootDir = overrideRootDir?.trim() || (await this.getDefaultDownloadRoot());
    const useSubfolder =
      overrideSubfolder !== undefined ? overrideSubfolder : settings.downloadSubfolderByPlatform;
    return useSubfolder ? join(rootDir, getPlatformFolderName(platform)) : rootDir;
  }

  async listTasks(): Promise<{ tasks: DownloadTaskRecord[]; defaultDownloadDir: string }> {
    await this.ensureLoaded();
    return {
      tasks: this.tasks.map((t) => ({ ...t })),
      defaultDownloadDir: await this.getDefaultDownloadRoot()
    };
  }

  async getEngineStatus(forceRefresh = false): Promise<DownloadEngineStatus> {
    const [settings, ffmpegPath] = await Promise.all([
      this.deps.getSettings(),
      this.deps.getFfmpegPath()
    ]);
    return this.deps.binaryResolver.resolve({
      customYtDlpPath: settings.customYtDlpPath,
      customJsRuntimePath: settings.customJsRuntimePath,
      ffmpegPath,
      forceRefresh
    });
  }

  /**
   * Probes a single URL's metadata & available formats without downloading.
   * Guest-first by default; automatically reuses isolated cookies if already authenticated.
   */
  async probeUrl(rawInput: string): Promise<DownloadProbeResult> {
    const urls = extractUrlsFromText(rawInput);
    if (urls.length === 0) {
      throw createErrorInfo(
        'DOWNLOAD_INVALID_URL',
        '未识别到有效的视频链接',
        '请粘贴来自 YouTube、X (Twitter)、B 站或小红书的完整链接（支持直接粘贴分享文案）。'
      );
    }

    const url = urls[0];
    const detectedPlatform = detectPlatformFromUrl(url);
    if (!detectedPlatform) {
      throw createErrorInfo(
        'DOWNLOAD_UNSUPPORTED_PLATFORM',
        '当前仅支持 YouTube、X (Twitter)、B 站和小红书链接',
        '请检查链接域名是否正确（支持 youtube.com / youtu.be / x.com / twitter.com / bilibili.com / b23.tv / xiaohongshu.com / xhslink.com）。'
      );
    }

    const [engine, settings] = await Promise.all([
      this.getEngineStatus(),
      this.deps.getSettings()
    ]);
    if (!engine.resolved || !engine.ytDlpPath) {
      throw (
        engine.error ??
        createErrorInfo(
          'YTDLP_NOT_FOUND',
          '未检测到 yt-dlp 内核，无法解析链接',
          '请打开右上角「设置」检查或一键下载 yt-dlp 内核。'
        )
      );
    }

    const cookiesFilePath = await this.deps.cookieManager.exportCookiesForTask(detectedPlatform);
    const usedAuth = Boolean(cookiesFilePath);

    const commonArgs = buildCommonYtDlpArgs({
      ffmpegPath: engine.ffmpegPath,
      jsRuntimeKind: engine.jsRuntimeKind,
      jsRuntimePath: engine.jsRuntimePath,
      proxyMode: settings.downloadProxyMode,
      proxyUrl: settings.downloadProxyUrl,
      cookiesFilePath
    });

    const args = [...commonArgs, '--dump-single-json', '--no-playlist', '--skip-download', '--', url];

    try {
      const { stdout } = await execFileAsync(engine.ytDlpPath, args, {
        timeout: 45000,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024
      });

      const info = parseJsonFromStdout(stdout);
      const extractorKey = String(info.extractor_key ?? info.extractor ?? detectedPlatform);
      const finalPlatform = detectPlatformFromExtractor(extractorKey) ?? detectedPlatform;
      const rawFormats = Array.isArray(info.formats)
        ? (info.formats as Array<Record<string, unknown>>)
        : [];

      const { formats, maxHeight } = summarizeFormats(rawFormats);
      const isBilibiliGuestLimited =
        finalPlatform === 'bilibili' && !usedAuth && maxHeight > 0 && maxHeight <= 720;

      if (isBilibiliGuestLimited) {
        formats.unshift({
          formatId: '__login_hd__',
          label: '1080P / 4K 高清（需登录 B 站解锁）',
          height: 1080,
          ext: 'mp4',
          requiresLogin: true
        });
      }

      return {
        inputUrl: rawInput.trim(),
        normalizedUrl: url,
        platform: finalPlatform,
        extractorKey,
        title: String(info.title || info.fulltitle || url),
        author: stringOrUndefined(info.uploader ?? info.channel ?? info.creator),
        durationSec: numberOrUndefined(info.duration),
        thumbnailUrl: stringOrUndefined(info.thumbnail),
        maxHeight: maxHeight || undefined,
        formats,
        usedAuth,
        ...(isBilibiliGuestLimited
          ? {
              needsLoginForHd: true,
              hdLoginHint:
                '当前为 B 站游客模式（最高仅返回 480P/720P），点击「登录 B 站」即可解锁 1080P / 4K 高清流。'
            }
          : {}),
        ...(Array.isArray(info.entries)
          ? { isPlaylist: true, playlistCount: info.entries.length }
          : {})
      };
    } catch (err) {
      const execErr = err as { stderr?: string; message?: string };
      const rawStderr = `${execErr.stderr ?? ''}\n${execErr.message ?? ''}`.trim();
      const translated = translateDownloadError(rawStderr, detectedPlatform, usedAuth);
      throw translated.error;
    }
  }

  /**
   * Parses one or multiple URLs from user input, creates categorized tasks, persists them,
   * and starts executing up to `settings.downloadConcurrency` concurrent downloads.
   */
  async enqueueDownloads(request: DownloadStartRequest): Promise<DownloadTaskRecord[]> {
    await this.ensureLoaded();

    const urls = extractUrlsFromText(request.rawInput);
    if (urls.length === 0) {
      throw createErrorInfo(
        'DOWNLOAD_INVALID_URL',
        '未在输入内容中找到有效的视频链接',
        '请粘贴一个或多个来自 YouTube、X、B 站或小红书的视频链接（每行一条或直接粘贴分享文本）。'
      );
    }

    const engine = await this.getEngineStatus();
    if (!engine.resolved || !engine.ytDlpPath) {
      throw (
        engine.error ??
        createErrorInfo(
          'YTDLP_NOT_FOUND',
          '未检测到可用的 yt-dlp 下载内核',
          '请先在右上角「设置」中一键下载或指定 yt-dlp 路径。'
        )
      );
    }

    const createdTasks: DownloadTaskRecord[] = [];
    const unsupportedUrls: string[] = [];

    for (const url of urls) {
      const platform = detectPlatformFromUrl(url) ?? request.platformHint ?? null;
      if (!platform) {
        unsupportedUrls.push(url);
        continue;
      }

      const outputDir = await this.resolvePlatformDir(
        platform,
        request.outputRootDir,
        request.subfolderByPlatform
      );
      const now = new Date().toISOString();
      const audioOnly =
        request.qualityPreset === 'audio-mp3' || request.qualityPreset === 'audio-m4a';

      const task: DownloadTaskRecord = {
        id: `dl_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
        platform,
        sourceUrl: url,
        normalizedUrl: url,
        title: `${getPlatformLabel(platform)} 视频解析中...`,
        qualityPreset: request.qualityPreset,
        ...(request.formatId && request.formatId !== '__login_hd__'
          ? { formatId: request.formatId }
          : {}),
        audioOnly,
        downloadSubtitles: Boolean(request.downloadSubtitles),
        outputDir,
        status: 'queued',
        progress: 0,
        usedAuth: false,
        createdAt: now,
        updatedAt: now
      };
      createdTasks.push(task);
    }

    if (createdTasks.length === 0) {
      throw createErrorInfo(
        'DOWNLOAD_UNSUPPORTED_PLATFORM',
        `暂不支持所粘贴链接对应的平台（${unsupportedUrls[0] ?? '未知链接'}）`,
        '当前支持 YouTube、X (Twitter)、B 站和小红书在线视频。'
      );
    }

    this.tasks = [...createdTasks, ...this.tasks];
    await this.deps.downloadStore.saveAll(this.tasks);
    this.emitProgress(createdTasks[0]);
    void this.pumpQueue();

    return createdTasks.map((t) => ({ ...t }));
  }

  async cancelTask(taskId: string): Promise<DownloadTaskRecord | null> {
    await this.ensureLoaded();
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    if (task.status === 'completed' || task.status === 'cancelled') {
      return { ...task };
    }

    this.cancelledIds.add(taskId);
    const proc = this.activeProcesses.get(taskId);
    if (proc) {
      killChildProcess(proc);
    }

    task.status = 'cancelled';
    task.speedText = undefined;
    task.etaText = undefined;
    task.notice = '已取消下载并清理临时分段文件';
    task.updatedAt = new Date().toISOString();
    await this.deps.downloadStore.saveAll(this.tasks);
    this.emitProgress(task);
    return { ...task };
  }

  async retryTask(taskId: string): Promise<DownloadTaskRecord | null> {
    await this.ensureLoaded();
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    if (
      task.status === 'probing' ||
      task.status === 'downloading' ||
      task.status === 'merging' ||
      task.status === 'queued'
    ) {
      return { ...task };
    }

    this.cancelledIds.delete(taskId);
    task.status = 'queued';
    task.progress = 0;
    task.speedText = undefined;
    task.etaText = undefined;
    task.error = undefined;
    task.notice = undefined;
    task.needsLoginForHd = undefined;
    task.hdLoginHint = undefined;
    task.updatedAt = new Date().toISOString();

    await this.deps.downloadStore.saveAll(this.tasks);
    this.emitProgress(task);
    void this.pumpQueue();
    return { ...task };
  }

  async removeTask(taskId: string, deleteFile = false): Promise<DownloadTaskRecord[]> {
    await this.ensureLoaded();
    const task = this.tasks.find((t) => t.id === taskId);
    if (task) {
      if (
        task.status === 'queued' ||
        task.status === 'probing' ||
        task.status === 'downloading' ||
        task.status === 'merging'
      ) {
        await this.cancelTask(taskId);
      }
      if (deleteFile && task.outputPath && existsSync(task.outputPath)) {
        await rm(task.outputPath, { force: true }).catch(() => undefined);
      }
    }

    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    await this.deps.downloadStore.saveAll(this.tasks);
    this.emitProgress();
    return this.tasks.map((t) => ({ ...t }));
  }

  async clearCompleted(platform: DownloadPlatform | 'all' = 'all'): Promise<DownloadTaskRecord[]> {
    await this.ensureLoaded();
    this.tasks = this.tasks.filter((task) => {
      if (task.status !== 'completed') return true;
      if (platform !== 'all' && task.platform !== platform) return true;
      return false;
    });
    await this.deps.downloadStore.saveAll(this.tasks);
    this.emitProgress();
    return this.tasks.map((t) => ({ ...t }));
  }

  async cleanupAll(): Promise<void> {
    for (const [taskId, proc] of this.activeProcesses.entries()) {
      this.cancelledIds.add(taskId);
      killChildProcess(proc);
    }
    this.activeProcesses.clear();
    await this.deps.cookieManager.cleanupTempCookies();
  }

  private async pumpQueue(): Promise<void> {
    const settings = await this.deps.getSettings();
    const maxConcurrency = Math.max(1, Math.min(4, settings.downloadConcurrency || 2));

    while (this.runningCount < maxConcurrency) {
      const next = this.tasks.find((t) => t.status === 'queued');
      if (!next) break;
      this.runningCount += 1;
      void this.executeTask(next).finally(() => {
        this.runningCount = Math.max(0, this.runningCount - 1);
        void this.pumpQueue();
      });
    }
  }

  private async executeTask(task: DownloadTaskRecord): Promise<void> {
    const startedMs = Date.now();
    task.status = 'probing';
    task.progress = 0;
    task.downloadedBytes = undefined;
    task.totalBytes = undefined;
    task.speedText = undefined;
    task.etaText = undefined;
    task.error = undefined;
    task.notice = '正在解析视频信息...';
    task.updatedAt = new Date().toISOString();
    await this.deps.downloadStore.saveAll(this.tasks);
    this.emitProgress(task);

    try {
      const [engine, settings] = await Promise.all([
        this.getEngineStatus(),
        this.deps.getSettings()
      ]);

      if (!engine.resolved || !engine.ytDlpPath) {
        throw (
          engine.error ??
          createErrorInfo('YTDLP_NOT_FOUND', '未找到可用的 yt-dlp 可执行文件')
        );
      }

      if (this.cancelledIds.has(task.id)) {
        return;
      }

      await mkdir(task.outputDir, { recursive: true });

      // Guest-first: exportCookiesForTask returns null unless user authenticated this platform
      const cookiesFilePath = await this.deps.cookieManager.exportCookiesForTask(task.platform);
      task.usedAuth = Boolean(cookiesFilePath);

      const args = buildYtDlpDownloadArgs({
        url: task.normalizedUrl,
        outputDir: task.outputDir,
        qualityPreset: task.qualityPreset,
        formatId: task.formatId,
        downloadSubtitles: task.downloadSubtitles,
        ffmpegPath: engine.ffmpegPath,
        jsRuntimeKind: engine.jsRuntimeKind,
        jsRuntimePath: engine.jsRuntimePath,
        proxyMode: settings.downloadProxyMode,
        proxyUrl: settings.downloadProxyUrl,
        cookiesFilePath
      });

      let detectedHeight = 0;
      let finalFilePath: string | null = null;
      const stderrChunks: string[] = [];
      let lastEmitMs = 0;
      let lastRawPct = -1;
      let streamIndex = 0;

      const handleOutputLine = (rawLine: string): void => {
        const line = rawLine.trim();
        if (!line) return;

        if (line.startsWith('FFPGX_META_EXTRACTOR:')) {
          const extKey = line.slice('FFPGX_META_EXTRACTOR:'.length).trim();
          const calibrated = detectPlatformFromExtractor(extKey);
          if (calibrated) {
            task.platform = calibrated;
          }
          return;
        }
        if (line.startsWith('FFPGX_META_TITLE:')) {
          const title = line.slice('FFPGX_META_TITLE:'.length).trim();
          if (title && title !== 'NA') {
            task.title = title;
          }
          return;
        }
        if (line.startsWith('FFPGX_META_AUTHOR:')) {
          const author = line.slice('FFPGX_META_AUTHOR:'.length).trim();
          if (author && author !== 'NA') {
            task.author = author;
          }
          return;
        }
        if (line.startsWith('FFPGX_META_DURATION:')) {
          const dur = Number.parseFloat(line.slice('FFPGX_META_DURATION:'.length).trim());
          if (Number.isFinite(dur) && dur > 0) {
            task.durationSec = dur;
          }
          return;
        }
        if (line.startsWith('FFPGX_META_HEIGHT:')) {
          const h = Number.parseInt(line.slice('FFPGX_META_HEIGHT:'.length).trim(), 10);
          if (Number.isFinite(h) && h > 0) {
            detectedHeight = Math.max(detectedHeight, h);
            task.resolution = `${detectedHeight}p`;
          }
          return;
        }
        if (line.startsWith('FFPGX_META_THUMB:')) {
          const thumb = line.slice('FFPGX_META_THUMB:'.length).trim();
          if (thumb && thumb !== 'NA' && thumb.startsWith('http')) {
            task.thumbnailUrl = thumb;
          }
          return;
        }
        if (line.startsWith('FFPGX_FINAL_PATH:')) {
          const fp = line.slice('FFPGX_FINAL_PATH:'.length).trim();
          if (fp && fp !== 'NA') {
            finalFilePath = fp;
          }
          return;
        }

        if (line.startsWith('FFPGX_POSTPROCESS:')) {
          const payload = line.slice('FFPGX_POSTPROCESS:'.length);
          const [statusRaw, postprocessorRaw] = payload.split('|');
          const ppStatus = statusRaw?.trim().toLowerCase();
          const ppName = postprocessorRaw?.trim() ?? '';
          if (
            ppStatus === 'started' &&
            /Merger|ExtractAudio|EmbedSubtitle|VideoRemuxer/i.test(ppName)
          ) {
            task.status = 'merging';
            task.progress = Math.max(task.progress, 95);
            task.notice = '正在使用内置 FFmpeg 封装合并音视频...';
            task.updatedAt = new Date().toISOString();
            this.emitProgress(task);
          }
          return;
        }

        if (
          line.startsWith('[Merger]') ||
          line.startsWith('[ExtractAudio]') ||
          line.startsWith('[EmbedSubtitle]') ||
          line.startsWith('[VideoRemuxer]')
        ) {
          task.status = 'merging';
          task.progress = Math.max(task.progress, 95);
          task.notice = '正在使用内置 FFmpeg 封装合并音视频...';
          task.updatedAt = new Date().toISOString();
          this.emitProgress(task);
          return;
        }

        const progress = parseYtDlpProgressLine(line);
        if (progress) {
          if (task.status === 'merging') {
            return;
          }

          const wasDownloading = task.status === 'downloading';
          task.status = 'downloading';

          if (progress.downloadedBytes !== undefined) {
            task.downloadedBytes = progress.downloadedBytes;
          }
          if (progress.totalBytes !== undefined) {
            task.totalBytes = progress.totalBytes;
          }

          const rawPercent =
            progress.percent !== undefined
              ? progress.percent
              : progress.downloadedBytes !== undefined && task.totalBytes && task.totalBytes > 0
                ? clampPercent((progress.downloadedBytes / task.totalBytes) * 100)
                : undefined;

          let switchedStream = false;
          if (rawPercent !== undefined) {
            if (lastRawPct >= 95 && rawPercent < 25) {
              streamIndex += 1;
              switchedStream = true;
            }
            lastRawPct = rawPercent;

            if (streamIndex === 0) {
              task.progress = Math.max(task.progress, Math.min(99, rawPercent));
            } else {
              task.progress = Math.max(task.progress, clampPercent(90 + rawPercent * 0.08));
            }
          }

          if (switchedStream) {
            task.speedText = progress.speedText;
            task.etaText = progress.etaText;
          } else {
            if (progress.speedText) {
              task.speedText = progress.speedText;
            }
            if (progress.etaText) {
              task.etaText = progress.etaText;
            }
          }

          task.notice =
            streamIndex >= 1
              ? '正在下载伴音轨...'
              : task.usedAuth
                ? '已使用隔离登录态下载中'
                : '免登公开下载中';
          task.updatedAt = new Date().toISOString();

          const nowMs = Date.now();
          if (
            !wasDownloading ||
            nowMs - lastEmitMs >= 100 ||
            (rawPercent !== undefined && rawPercent >= 99.5)
          ) {
            lastEmitMs = nowMs;
            this.emitProgress(task);
          }
        }
      };

      const child = spawn(engine.ytDlpPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      this.activeProcesses.set(task.id, child);

      let stdoutBuf = '';
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdoutBuf += chunk;
        const lines = stdoutBuf.split(/\r?\n|\r/);
        stdoutBuf = lines.pop() ?? '';

        for (const rawLine of lines) {
          handleOutputLine(rawLine);
        }
      });
      child.stdout?.on('end', () => {
        if (stdoutBuf.trim()) {
          handleOutputLine(stdoutBuf);
          stdoutBuf = '';
        }
      });

      let stderrBuf = '';
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        stderrChunks.push(chunk);
        if (stderrChunks.length > 60) {
          stderrChunks.shift();
        }
        stderrBuf += chunk;
        const lines = stderrBuf.split(/\r?\n|\r/);
        stderrBuf = lines.pop() ?? '';

        for (const rawLine of lines) {
          handleOutputLine(rawLine);
        }
      });
      child.stderr?.on('end', () => {
        if (stderrBuf.trim()) {
          handleOutputLine(stderrBuf);
          stderrBuf = '';
        }
      });

      const exitCode = await new Promise<number>((resolveExit, rejectExit) => {
        child.once('error', (err) => rejectExit(err));
        child.once('close', (code) => resolveExit(code ?? 1));
      });

      this.activeProcesses.delete(task.id);

      if (this.cancelledIds.has(task.id)) {
        await cleanupTempDownloadArtifacts(task.outputDir, startedMs);
        task.status = 'cancelled';
        task.speedText = undefined;
        task.etaText = undefined;
        task.notice = '已取消下载并清理临时文件';
        task.updatedAt = new Date().toISOString();
        await this.deps.downloadStore.saveAll(this.tasks);
        this.emitProgress(task);
        return;
      }

      if (exitCode !== 0) {
        const stderr = stderrChunks.join('').trim();
        const translated = translateDownloadError(stderr, task.platform, task.usedAuth);
        task.status = translated.requiresAuth ? 'auth_required' : 'failed';
        task.error = translated.error;
        task.speedText = undefined;
        task.etaText = undefined;
        task.notice = translated.authReason;
        task.updatedAt = new Date().toISOString();
        await this.deps.downloadStore.saveAll(this.tasks);
        this.emitProgress(task);
        return;
      }

      if (finalFilePath && existsSync(finalFilePath)) {
        task.outputPath = finalFilePath;
        const st = await stat(finalFilePath).catch(() => null);
        if (st?.isFile()) {
          task.fileSizeBytes = st.size;
        }
      }

      // Check Bilibili guest low-resolution unlock hint (non-blocking)
      if (
        task.platform === 'bilibili' &&
        !task.usedAuth &&
        !task.audioOnly &&
        detectedHeight > 0 &&
        detectedHeight <= 720
      ) {
        task.needsLoginForHd = true;
        task.hdLoginHint = `当前以 B 站游客模式下载（${detectedHeight}p），登录 B 站账号后可重新下载 1080P/4K 高清`;
      }

      task.status = 'completed';
      task.progress = 100;
      task.speedText = undefined;
      task.etaText = undefined;
      task.notice = task.usedAuth ? '已使用隔离登录态完成下载' : '下载完成';
      task.completedAt = new Date().toISOString();
      task.updatedAt = task.completedAt;
      await this.deps.downloadStore.saveAll(this.tasks);
      this.emitProgress(task);
    } catch (err) {
      this.activeProcesses.delete(task.id);
      if (this.cancelledIds.has(task.id)) {
        await cleanupTempDownloadArtifacts(task.outputDir, startedMs);
        return;
      }
      const errInfo = toErrorInfo(err, 'DOWNLOAD_FAILED', '下载任务执行失败');
      task.status = errInfo.code === 'DOWNLOAD_AUTH_REQUIRED' ? 'auth_required' : 'failed';
      task.error = errInfo;
      task.speedText = undefined;
      task.etaText = undefined;
      task.updatedAt = new Date().toISOString();
      await this.deps.downloadStore.saveAll(this.tasks);
      this.emitProgress(task);
    }
  }

  private emitProgress(updatedTask?: DownloadTaskRecord): void {
    this.deps.onProgress?.({
      tasks: this.tasks.map((t) => ({ ...t })),
      ...(updatedTask ? { updatedTask: { ...updatedTask } } : {})
    });
  }
}

function killChildProcess(proc: ChildProcess): void {
  try {
    if (proc.pid && process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/f', '/t'], { windowsHide: true });
      return;
    }
    proc.kill('SIGTERM');
    setTimeout(() => {
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Already exited
        }
      }
    }, 2000).unref();
  } catch {
    // Process already exited
  }
}

async function cleanupTempDownloadArtifacts(outputDir: string, sinceMs: number): Promise<void> {
  try {
    const entries = await readdir(outputDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (
        entry.name.endsWith('.part') ||
        entry.name.endsWith('.ytdl') ||
        entry.name.includes('.part-Frag')
      ) {
        const full = join(outputDir, entry.name);
        const st = await stat(full).catch(() => null);
        if (st && st.mtimeMs >= sinceMs - 2000) {
          await rm(full, { force: true }).catch(() => undefined);
        }
      }
    }
  } catch {
    // Directory might not exist yet
  }
}

function summarizeFormats(rawFormats: Array<Record<string, unknown>>): {
  formats: DownloadFormatOption[];
  maxHeight: number;
} {
  let maxHeight = 0;
  const byHeight = new Map<number, DownloadFormatOption>();

  for (const fmt of rawFormats) {
    const formatId = stringOrUndefined(fmt.format_id);
    if (!formatId) continue;
    const height = numberOrUndefined(fmt.height);
    const vcodec = stringOrUndefined(fmt.vcodec);
    const hasVideo = Boolean(height && height > 0 && vcodec !== 'none');
    if (!hasVideo || !height) continue;

    if (height > maxHeight) {
      maxHeight = height;
    }
    const fps = numberOrUndefined(fmt.fps);
    const ext = stringOrUndefined(fmt.ext) ?? 'mp4';
    const size = numberOrUndefined(fmt.filesize ?? fmt.filesize_approx);
    const existing = byHeight.get(height);
    const preferNew =
      !existing ||
      (fps ?? 0) > (existing.fps ?? 0) ||
      (ext === 'mp4' && existing.ext !== 'mp4');
    if (preferNew) {
      byHeight.set(height, {
        formatId,
        label: `${height}p${fps && fps >= 50 ? ` ${Math.round(fps)}fps` : ''} (${ext.toUpperCase()})`,
        height,
        fps,
        ext,
        filesizeBytes: size
      });
    }
  }

  const formats = Array.from(byHeight.values()).sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  return { formats, maxHeight };
}

function parseJsonFromStdout(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('yt-dlp did not return JSON metadata.');
  }
  return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
}

function parsePositiveNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'NA' || trimmed === 'None') return undefined;
  const num = Number(trimmed);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function cleanMetricStr(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed === 'NA' ||
    trimmed === 'None' ||
    /^~?N\/A$/i.test(trimmed) ||
    /^unknown\b/i.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

function clampPercent(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Number(val.toFixed(1))));
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
