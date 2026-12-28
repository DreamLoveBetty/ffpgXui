import { join } from 'node:path';
import type {
  AppSettings,
  BatchTaskState,
  BinaryStatus,
  CacheStats,
  DownloadProgressPayload,
  HwAccelCapabilities,
  JobProgressEvent,
  PlatformAuthState,
  ProxyState,
  SiteBookmarksSnapshot
} from '../../shared/types';
import { IpcChannels } from '../../shared/ipc';
import type { IpcContext } from '../ipc';
import { CookieSessionManager } from '../download/cookieSessionManager';
import { DownloadBinaryResolver } from '../download/downloadBinaryResolver';
import { DownloadManager } from '../download/downloadManager';
import { DownloadStore } from '../download/downloadStore';
import { SiteBookmarkManager } from '../download/siteBookmarkManager';
import { BinaryResolver } from '../ffmpeg/binaryResolver';
import { HwAccelDetector } from '../ffmpeg/hwAccelDetector';
import { ProbeService } from '../ffmpeg/probeService';
import { ProcessRunner } from '../ffmpeg/processRunner';
import { BatchScheduler } from '../queue/batchScheduler';
import { PresetStore } from '../storage/presetStore';
import { ProjectStore } from '../storage/projectStore';
import { SettingsStore } from '../storage/settingsStore';
import { ProxyService } from './proxyService';
import { RangeMediaServer } from './rangeServer';
import { ThumbnailService } from './thumbnailService';

export interface MediaRuntimeConfig {
  userDataDir: string;
  isPackaged: boolean;
  resourcesPath: string;
  appRootPath: string;
  defaultDownloadsBaseDir?: string;
  onProxyProgress?: (state: ProxyState) => void;
  onJobProgress?: (event: JobProgressEvent) => void;
  onBatchProgress?: (state: BatchTaskState) => void;
  onDownloadProgress?: (payload: DownloadProgressPayload) => void;
  onDownloadAuthUpdated?: (states: PlatformAuthState[]) => void;
  onDownloadBookmarksUpdated?: (snapshot: SiteBookmarksSnapshot) => void;
}

/**
 * Coordinates the backend service instances (settings, presets, projects, FFmpeg binary resolution,
 * hardware acceleration probing, ffprobe metadata, job execution, batch queue, Range streaming,
 * thumbnails, and proxies).
 */
export class MediaRuntime {
  readonly settingsStore: SettingsStore;
  readonly presetStore: PresetStore;
  readonly projectStore: ProjectStore;
  readonly binaryResolver: BinaryResolver;
  readonly hwAccelDetector: HwAccelDetector;
  readonly probeService: ProbeService;
  readonly processRunner: ProcessRunner;
  readonly batchScheduler: BatchScheduler;
  readonly rangeServer: RangeMediaServer;
  readonly thumbnailService: ThumbnailService;
  readonly proxyService: ProxyService;
  readonly downloadStore: DownloadStore;
  readonly downloadBinaryResolver: DownloadBinaryResolver;
  readonly cookieSessionManager: CookieSessionManager;
  readonly downloadManager: DownloadManager;
  readonly siteBookmarkManager: SiteBookmarkManager;

  private readonly cacheDir: string;
  private started = false;

  constructor(config: MediaRuntimeConfig) {
    const configDir = join(config.userDataDir, 'config');
    this.cacheDir = join(config.userDataDir, 'cache');
    const proxyCacheDir = join(this.cacheDir, 'proxy');
    const thumbnailCacheDir = join(this.cacheDir, 'thumbnails');

    this.settingsStore = new SettingsStore({ configDir });
    this.presetStore = new PresetStore({ configDir });
    this.projectStore = new ProjectStore();
    this.binaryResolver = new BinaryResolver({
      isPackaged: config.isPackaged,
      resourcesPath: config.resourcesPath,
      appRootPath: config.appRootPath
    });
    this.hwAccelDetector = new HwAccelDetector();
    this.probeService = new ProbeService();
    this.processRunner = new ProcessRunner({
      tempDir: join(this.cacheDir, 'tmp'),
      onProgress: config.onJobProgress
    });
    this.batchScheduler = new BatchScheduler({
      processRunner: this.processRunner,
      probeService: this.probeService,
      getFfmpegPath: async () => (await this.resolveBinaries()).ffmpegPath,
      getFfprobePath: async () => (await this.resolveBinaries()).ffprobePath,
      getHwAccel: async () => this.detectHwAccel(),
      getEnableHwAccel: async () => (await this.settingsStore.get()).enableHwAccel,
      onProgress: config.onBatchProgress
    });
    this.rangeServer = new RangeMediaServer();

    const resolveUrl = (localPath: string): string => {
      return this.rangeServer.getStreamUrl(localPath).url;
    };

    this.thumbnailService = new ThumbnailService({
      cacheDir: thumbnailCacheDir,
      probeService: this.probeService,
      resolveUrl
    });

    this.proxyService = new ProxyService({
      cacheDir: proxyCacheDir,
      probeService: this.probeService,
      resolveUrl,
      getQuotaBytes: async () => {
        const settings = await this.settingsStore.get();
        return settings.proxyCacheQuotaMb * 1024 * 1024;
      },
      onProgress: config.onProxyProgress
    });

    this.downloadStore = new DownloadStore({ configDir });
    this.downloadBinaryResolver = new DownloadBinaryResolver({
      userDataDir: config.userDataDir,
      isPackaged: config.isPackaged,
      resourcesPath: config.resourcesPath,
      appRootPath: config.appRootPath
    });
    this.cookieSessionManager = new CookieSessionManager({
      configDir,
      cacheDir: this.cacheDir,
      onAuthUpdated: config.onDownloadAuthUpdated
    });
    this.downloadManager = new DownloadManager({
      binaryResolver: this.downloadBinaryResolver,
      cookieManager: this.cookieSessionManager,
      downloadStore: this.downloadStore,
      getSettings: () => this.settingsStore.get(),
      getFfmpegPath: async () => (await this.resolveBinaries()).ffmpegPath,
      getDefaultDownloadsBaseDir: config.defaultDownloadsBaseDir
        ? () => config.defaultDownloadsBaseDir!
        : undefined,
      onProgress: config.onDownloadProgress,
      thumbnailCacheDir: join(thumbnailCacheDir, 'downloads'),
      extractLocalVideoCover: async (videoFilePath, outputPath, durationSec) => {
        const ffmpegPath = (await this.resolveBinaries()).ffmpegPath;
        return this.thumbnailService.extractCoverToFile(
          ffmpegPath,
          videoFilePath,
          outputPath,
          durationSec
        );
      },
      resolveLocalFileUrl: (localFilePath) => this.rangeServer.getStreamUrl(localFilePath).url
    });
    this.siteBookmarkManager = new SiteBookmarkManager({
      configDir,
      coverCacheDir: join(this.cacheDir, 'bookmark-covers'),
      getSettings: () => this.settingsStore.get(),
      resolveLocalFileUrl: (localFilePath) => this.rangeServer.getStreamUrl(localFilePath).url,
      onUpdated: config.onDownloadBookmarksUpdated
    });
  }

  async ensureStarted(): Promise<void> {
    if (!this.started) {
      await this.settingsStore.load();
      await this.cookieSessionManager.load();
      await this.rangeServer.start();
      await this.downloadManager.ensureLoaded();
      await this.siteBookmarkManager.ensureLoaded();
      this.started = true;
    } else if (!this.rangeServer.isRunning()) {
      await this.rangeServer.start();
    }
  }

  async shutdown(): Promise<void> {
    await this.downloadManager.cleanupAll();
    await this.batchScheduler.cleanupAll();
    await this.processRunner.cleanupAll();
    await this.proxyService.cleanupAll();
    await this.rangeServer.stop();
    this.started = false;
  }

  async resolveBinaries(forceRefresh = false): Promise<BinaryStatus> {
    const settings = await this.settingsStore.get();
    return this.binaryResolver.resolve({
      customFfmpegPath: settings.customFfmpegPath,
      customFfprobePath: settings.customFfprobePath,
      forceRefresh
    });
  }

  async detectHwAccel(forceRefresh = false): Promise<HwAccelCapabilities> {
    const binaries = await this.resolveBinaries(forceRefresh);
    return this.hwAccelDetector.detect(binaries.ffmpegPath, forceRefresh);
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const prev = await this.settingsStore.get();
    const next = await this.settingsStore.update(patch);

    if (
      prev.customFfmpegPath !== next.customFfmpegPath ||
      prev.customFfprobePath !== next.customFfprobePath
    ) {
      this.binaryResolver.invalidateCache();
      this.hwAccelDetector.invalidateCache();
      this.downloadBinaryResolver.invalidateCache();
    }

    if (
      prev.customYtDlpPath !== next.customYtDlpPath ||
      prev.customJsRuntimePath !== next.customJsRuntimePath
    ) {
      this.downloadBinaryResolver.invalidateCache();
    }

    if (prev.proxyCacheQuotaMb !== next.proxyCacheQuotaMb) {
      await this.proxyService.enforceQuota(next.proxyCacheQuotaMb * 1024 * 1024);
    }

    return next;
  }

  async getCacheStats(): Promise<CacheStats> {
    const [settings, proxyStats, thumbStats] = await Promise.all([
      this.settingsStore.get(),
      this.proxyService.getStats(),
      this.thumbnailService.getStats()
    ]);

    return {
      cacheDir: this.cacheDir,
      proxyCacheDir: this.proxyService.getCacheDir(),
      thumbnailCacheDir: this.thumbnailService.getCacheDir(),
      totalBytes: proxyStats.totalBytes + thumbStats.totalBytes,
      proxyBytes: proxyStats.totalBytes,
      thumbnailBytes: thumbStats.totalBytes,
      quotaBytes: settings.proxyCacheQuotaMb * 1024 * 1024,
      fileCount: proxyStats.fileCount + thumbStats.fileCount
    };
  }

  async clearCache(scope: 'all' | 'proxy' | 'thumbnails' = 'all'): Promise<CacheStats> {
    if (scope === 'all' || scope === 'proxy') {
      await this.proxyService.clearCache();
    }
    if (scope === 'all' || scope === 'thumbnails') {
      await this.thumbnailService.clearCache();
      this.downloadManager.resetThumbnailBackfillState();
    }
    return this.getCacheStats();
  }
}

let sharedRuntime: MediaRuntime | null = null;
let latestContext: IpcContext | null = null;
let cleanupRegistered = false;

/**
 * Lazily initializes the Electron-backed shared MediaRuntime singleton and attaches
 * its quit cleanup hook to `IpcContext`.
 */
export async function getSharedMediaRuntime(context: IpcContext): Promise<MediaRuntime> {
  latestContext = context;

  if (!sharedRuntime) {
    const { app } = await import('electron');
    sharedRuntime = new MediaRuntime({
      userDataDir: app.getPath('userData'),
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appRootPath: app.getAppPath(),
      defaultDownloadsBaseDir: app.getPath('downloads'),
      onProxyProgress: (state) => {
        latestContext?.emitToRenderer(IpcChannels.MEDIA_PROXY_PROGRESS, state);
      },
      onJobProgress: (event) => {
        latestContext?.emitToRenderer(IpcChannels.JOB_PROGRESS, event);
      },
      onBatchProgress: (state) => {
        latestContext?.emitToRenderer(IpcChannels.BATCH_PROGRESS, state);
      },
      onDownloadProgress: (payload) => {
        latestContext?.emitToRenderer(IpcChannels.DOWNLOAD_PROGRESS, payload);
      },
      onDownloadAuthUpdated: (states) => {
        latestContext?.emitToRenderer(IpcChannels.DOWNLOAD_AUTH_UPDATED, states);
      },
      onDownloadBookmarksUpdated: (snapshot) => {
        latestContext?.emitToRenderer(IpcChannels.DOWNLOAD_BOOKMARKS_UPDATED, snapshot);
      }
    });
  }

  if (!cleanupRegistered) {
    cleanupRegistered = true;
    context.registerCleanup(async () => {
      await sharedRuntime?.shutdown();
    });
  }

  await sharedRuntime.ensureStarted();
  return sharedRuntime;
}
