import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_APP_SETTINGS,
  type BatchTaskState,
  type DownloadPlatform,
  type DownloadProgressPayload,
  type DownloadTaskRecord,
  type HotUpdateStatus,
  type InlineBrowserState,
  type JobProgressEvent,
  type JobSpec,
  type MediaInfo,
  type PlatformAuthState,
  type Preset,
  type ProjectFileV1,
  type ProxyState,
  type SiteBookmarkFolder,
  type SiteBookmarksSnapshot
} from '@shared/types';
import type { WindowApi } from '@shared/ipc';
import App from '@renderer/App';
import { SUPPORTED_SITES } from '@renderer/data/supportedSites';
import { useDownloadStore } from '@renderer/stores/useDownloadStore';
import {
  createInitialSubtitlePreviewState,
  useWorkspaceStore
} from '@renderer/stores/useWorkspaceStore';
import {
  THEME_STORAGE_KEY,
  readStoredTheme,
  useThemeStore
} from '@renderer/stores/useThemeStore';
import { cancelThemeTransition } from '@renderer/utils/themeTransition';
import { FALLBACK_FORMAT_PRESETS } from '@renderer/utils/jobSpecBuilder';

function makeMedia(overrides: Partial<MediaInfo> = {}): MediaInfo {
  return {
    id: 'm_1080p',
    filePath: '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
    fileName: 'sample_1080p.mp4',
    extension: 'mp4',
    mediaKind: 'video',
    format: {
      formatName: 'mov,mp4',
      formatLongName: 'QuickTime / MOV',
      durationSec: 4,
      sizeBytes: 7_400_000,
      bitRate: 14_800_000,
      nbStreams: 2,
      tags: { major_brand: 'isom' }
    },
    streams: [
      {
        index: 0,
        codecType: 'video',
        codecName: 'h264',
        profile: 'High',
        width: 1920,
        height: 1080,
        fps: 30,
        pixelFormat: 'yuv420p'
      },
      {
        index: 1,
        codecType: 'audio',
        codecName: 'aac',
        channels: 2,
        sampleRate: 48000
      }
    ],
    chapters: [],
    primaryVideo: {
      index: 0,
      codecType: 'video',
      codecName: 'h264',
      profile: 'High',
      width: 1920,
      height: 1080,
      fps: 30,
      pixelFormat: 'yuv420p'
    },
    summary: {
      container: 'mp4',
      videoCodec: 'h264',
      resolution: '1920x1080',
      width: 1920,
      height: 1080,
      fps: 30,
      audioCodec: 'aac',
      audioChannels: 2,
      sampleRate: 48000,
      bitRateBps: 14_800_000,
      durationSec: 4,
      sizeBytes: 7_400_000,
      hasVideo: true,
      hasAudio: true,
      subtitleCount: 0
    },
    playability: {
      isNativePlayable: true,
      requiresProxy: false,
      reasons: [],
      recommendedStrategy: 'direct'
    },
    streamUrl: 'http://127.0.0.1:45555/media?id=1080p&token=xyz',
    thumbnailUrl: 'data:image/png;base64,iVBORw0KGgo=',
    rawFfprobe: {
      format: { filename: '/tmp/ffpgxui-fixtures/sample_1080p.mp4', bit_rate: '14800000' },
      streams: [{ index: 0, codec_name: 'h264', width: 1920, height: 1080 }]
    },
    probedAt: '2026-12-09T12:00:00Z',
    ...overrides
  };
}

function createMockWindowApi(mediaList: MediaInfo[]) {
  let proxyListener: ((state: ProxyState) => void) | null = null;
  let jobListener: ((event: JobProgressEvent) => void) | null = null;
  let batchListener: ((state: BatchTaskState) => void) | null = null;
  let openSettingsListener: (() => void) | null = null;
  let updateStatusListener: ((status: HotUpdateStatus) => void) | null = null;
  let downloadProgressListener: ((payload: DownloadProgressPayload) => void) | null = null;
  let downloadAuthListener: ((states: PlatformAuthState[]) => void) | null = null;
  let bookmarksListener: ((snapshot: SiteBookmarksSnapshot) => void) | null = null;
  let browserStateListener: ((state: InlineBrowserState) => void) | null = null;
  let presetsStore: Preset[] = [...FALLBACK_FORMAT_PRESETS];
  let downloadTasksStore: DownloadTaskRecord[] = [];
  let bookmarksStore: SiteBookmarksSnapshot = { folders: [], mutedPromptSiteKeys: [] };
  let browserStateStore: InlineBrowserState = {
    isOpen: false,
    visible: false,
    url: '',
    title: '',
    siteKey: null,
    siteName: null,
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    blockedPopupCount: 0,
    errorText: null
  };
  let downloadAuthStore: PlatformAuthState[] = [
    { platform: 'youtube', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
    { platform: 'x', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
    { platform: 'bilibili', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
    { platform: 'xiaohongshu', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
    { platform: 'douyin', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
    { platform: 'tiktok', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
    { platform: 'other', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null }
  ];

  const api: WindowApi = {
    app: {
      getVersion: vi.fn().mockResolvedValue('0.1.0'),
      getPlatform: vi.fn().mockResolvedValue({ platform: 'darwin', arch: 'arm64' }),
      getPathForFile: vi.fn((file: File) => `/tmp/${file.name}`),
      revealInFinder: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
      getLegalInfo: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          license: 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\nTest GPLv3 License',
          thirdPartyNotices: 'FFmpeg / ffprobe GPLv3 static build\nlibx264, libx265, libass'
        }
      }),
      onOpenSettings: vi.fn().mockImplementation((listener) => {
        openSettingsListener = listener;
        return () => {
          openSettingsListener = null;
        };
      }),
      setNativeTheme: vi.fn().mockImplementation(async (theme) => ({ ok: true, data: { theme } }))
    },
    dialog: {
      openFiles: vi.fn().mockResolvedValue({
        ok: true,
        data: { canceled: false, filePaths: mediaList.map((m) => m.filePath) }
      }),
      openDirectory: vi.fn().mockResolvedValue({
        ok: true,
        data: { canceled: false, dirPath: '/tmp/out' }
      }),
      saveFile: vi.fn().mockResolvedValue({
        ok: true,
        data: { canceled: false, filePath: '/tmp/out.json' }
      })
    },
    media: {
      probe: vi.fn().mockResolvedValue({ ok: true, data: mediaList[0] }),
      importFiles: vi.fn().mockResolvedValue({
        ok: true,
        data: { imported: mediaList, failed: [] }
      }),
      exportInfoJson: vi.fn().mockResolvedValue({
        ok: true,
        data: { canceled: false, savedPath: '/tmp/sample_1080p_ffprobe.json' }
      }),
      getStreamUrl: vi.fn().mockResolvedValue({
        ok: true,
        data: { url: mediaList[0]?.streamUrl ?? 'http://127.0.0.1:45555/media?id=wm', token: 'xyz' }
      }),
      getThumbnails: vi.fn().mockImplementation(async (req) => ({
        ok: true,
        data: {
          mediaId: req.mediaId,
          frames: [{ timestampSec: 0, url: 'data:image/png;base64,iVBORw0KGgo=', width: 160, height: 90 }],
          coverUrl: 'data:image/png;base64,iVBORw0KGgo=',
          cached: false
        }
      })),
      getWaveform: vi.fn().mockImplementation(async (req) => ({
        ok: true,
        data: {
          mediaId: req.mediaId,
          peaks: [0.2, 0.8, 0.5, 0.9, 0.3],
          durationSec: 4,
          sampleRate: 48000,
          channels: 2,
          cached: false
        }
      })),
      getProxyState: vi.fn().mockResolvedValue({ ok: true, data: null }),
      requestProxy: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          mediaId: 'm_hevc',
          sourcePath: '/tmp/sample_hevc.mkv',
          status: 'transcoding',
          progress: 25,
          updatedAt: '2026-12-09T12:00:00Z'
        }
      }),
      cancelProxy: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
      onProxyProgress: vi.fn().mockImplementation((listener) => {
        proxyListener = listener;
        return () => {
          proxyListener = null;
        };
      }),
      parseSubtitle: vi.fn().mockImplementation(async (filePath: string) => ({
        ok: true,
        data: {
          filePath,
          format: 'srt',
          cues: [
            {
              index: 1,
              startSec: 0.2,
              endSec: 1.4,
              text: '欢迎使用 ffpgXui 视频处理工作台\nWelcome to ffpgXui Studio'
            },
            {
              index: 2,
              startSec: 1.5,
              endSec: 2.7,
              text: '正在测试中文字幕烧录与封装\nTesting Chinese Subtitle Burn-in'
            },
            {
              index: 3,
              startSec: 2.8,
              endSec: 3.8,
              text: '高清导出 · 原文件安全保护\nHD Export with Safe Guard'
            }
          ],
          totalCount: 3,
          firstCueStartSec: 0.2,
          lastCueEndSec: 3.8
        }
      }))
    },
    settings: {
      get: vi.fn().mockResolvedValue({ ok: true, data: DEFAULT_APP_SETTINGS }),
      update: vi.fn().mockImplementation(async (patch) => ({
        ok: true,
        data: { ...DEFAULT_APP_SETTINGS, ...patch }
      })),
      getBinaryStatus: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          resolved: true,
          ffmpegPath: '/opt/homebrew/bin/ffmpeg',
          ffprobePath: '/opt/homebrew/bin/ffprobe',
          ffmpegVersion: '9.0.1',
          ffprobeVersion: '9.0.1',
          ffmpegSource: 'path',
          ffprobeSource: 'path'
        }
      }),
      validateFfmpegPath: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          resolved: true,
          ffmpegPath: '/custom/ffmpeg',
          ffprobePath: '/opt/homebrew/bin/ffprobe',
          ffmpegVersion: '9.0.1',
          ffprobeVersion: '9.0.1',
          ffmpegSource: 'custom',
          ffprobeSource: 'path'
        }
      }),
      detectHwAccel: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          checkedAt: '2026-12-09T12:00:00Z',
          probeDurationMs: 180,
          platform: 'darwin',
          arch: 'arm64',
          availableEncoders: ['h264_videotoolbox', 'hevc_videotoolbox'],
          preferredH264Encoder: 'h264_videotoolbox',
          preferredHevcEncoder: 'hevc_videotoolbox',
          hardwareAvailable: true,
          activeBackend: 'videotoolbox',
          summaryLabel: 'VideoToolbox 硬件加速可用'
        }
      }),
      getCacheStats: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          cacheDir: '/tmp/cache',
          proxyCacheDir: '/tmp/cache/proxy',
          thumbnailCacheDir: '/tmp/cache/thumbs',
          totalBytes: 1024 * 1024,
          proxyBytes: 512 * 1024,
          thumbnailBytes: 512 * 1024,
          quotaBytes: 4 * 1024 * 1024 * 1024,
          fileCount: 3
        }
      }),
      clearCache: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          cacheDir: '/tmp/cache',
          proxyCacheDir: '/tmp/cache/proxy',
          thumbnailCacheDir: '/tmp/cache/thumbs',
          totalBytes: 0,
          proxyBytes: 0,
          thumbnailBytes: 0,
          quotaBytes: 4 * 1024 * 1024 * 1024,
          fileCount: 0
        }
      })
    },
    job: {
      previewCommand: vi.fn().mockImplementation(async (spec) => ({
        ok: true,
        data: {
          argv: ['-y', '-i', spec.inputPaths[0] ?? 'in.mp4', '-c:v', 'h264_videotoolbox', spec.outputPath],
          commandLine: `ffmpeg -y -i ${spec.inputPaths[0] ?? 'in.mp4'} -c:v h264_videotoolbox ${spec.outputPath}`,
          safeOutputPath: spec.outputPath,
          selectedVideoEncoder: 'h264_videotoolbox',
          isHardwareEncoder: true,
          warnings: []
        }
      })),
      start: vi.fn().mockImplementation(async (spec) => ({
        ok: true,
        data: { jobId: spec.id, safeOutputPath: spec.outputPath }
      })),
      cancel: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
      resolveSafeOutputPath: vi.fn().mockImplementation(async (payload) => ({
        ok: true,
        data: {
          safeOutputPath: payload.desiredOutputPath,
          renamedFromCollision: false
        }
      })),
      onProgress: vi.fn().mockImplementation((listener) => {
        jobListener = listener;
        return () => {
          jobListener = null;
        };
      })
    },
    batch: {
      start: vi.fn().mockImplementation(async ({ mode, specs, concurrency = 2 }) => ({
        ok: true,
        data: {
          batchId: 'batch_mock_1',
          mode,
          status: 'running',
          concurrency,
          totalCount: specs.length,
          completedCount: 0,
          failedCount: 0,
          cancelledCount: 0,
          runningCount: Math.min(concurrency, specs.length),
          items: specs.map((spec: JobSpec, idx: number) => ({
            id: `item_${idx + 1}`,
            sourcePath: spec.inputPaths[0] ?? '',
            fileName: (spec.inputPaths[0] ?? '').split('/').pop() ?? `file_${idx + 1}.mp4`,
            outputPath: spec.outputPath,
            status: idx === 0 ? 'running' : 'pending',
            progress: 0
          }))
        }
      })),
      cancel: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
      cancelItem: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
      retryFailed: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          batchId: 'batch_mock_1',
          mode: 'batch-convert',
          status: 'running',
          concurrency: 2,
          totalCount: 1,
          completedCount: 0,
          failedCount: 0,
          cancelledCount: 0,
          runningCount: 1,
          items: []
        }
      }),
      getState: vi.fn().mockResolvedValue({ ok: true, data: null }),
      onProgress: vi.fn().mockImplementation((listener) => {
        batchListener = listener;
        return () => {
          batchListener = null;
        };
      })
    },
    project: {
      save: vi.fn().mockResolvedValue({
        ok: true,
        data: { canceled: false, savedPath: '/tmp/my_project.ffpgx' }
      }),
      open: vi.fn().mockResolvedValue({
        ok: true,
        data: { canceled: true, filePath: null, project: null, missingAssets: [] }
      }),
      listPresets: vi.fn().mockImplementation(async () => ({ ok: true, data: presetsStore })),
      saveCustomPreset: vi.fn().mockImplementation(async (preset: Preset) => {
        presetsStore = [...presetsStore.filter((p) => p.id !== preset.id), preset];
        return { ok: true, data: presetsStore };
      }),
      deleteCustomPreset: vi.fn().mockImplementation(async (presetId: string) => {
        presetsStore = presetsStore.filter((p) => p.id !== presetId);
        return { ok: true, data: presetsStore };
      })
    },
    download: {
      getEngineStatus: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          resolved: true,
          ytDlpPath: '/opt/homebrew/bin/yt-dlp',
          ytDlpVersion: '2026.01.31',
          ytDlpSource: 'bundled',
          jsRuntimeKind: 'deno',
          jsRuntimePath: '/opt/homebrew/bin/deno',
          jsRuntimeVersion: '2.3.1',
          jsRuntimeSource: 'bundled',
          ffmpegPath: '/opt/homebrew/bin/ffmpeg',
          ffmpegReady: true
        }
      }),
      validatePaths: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          resolved: true,
          ytDlpPath: '/custom/yt-dlp',
          ytDlpVersion: '2026.01.31',
          ytDlpSource: 'custom',
          jsRuntimeKind: 'deno',
          jsRuntimePath: '/opt/homebrew/bin/deno',
          jsRuntimeVersion: '2.3.1',
          jsRuntimeSource: 'bundled',
          ffmpegPath: '/opt/homebrew/bin/ffmpeg',
          ffmpegReady: true
        }
      }),
      updateYtDlp: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          resolved: true,
          ytDlpPath: '/tmp/userData/bin/yt-dlp',
          ytDlpVersion: '2026.02.28',
          ytDlpSource: 'user-updated',
          jsRuntimeKind: 'deno',
          jsRuntimePath: '/opt/homebrew/bin/deno',
          jsRuntimeVersion: '2.3.1',
          jsRuntimeSource: 'bundled',
          ffmpegPath: '/opt/homebrew/bin/ffmpeg',
          ffmpegReady: true
        }
      }),
      probeUrl: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          inputUrl: 'https://www.bilibili.com/video/BV1xx411c7m9',
          normalizedUrl: 'https://www.bilibili.com/video/BV1xx411c7m9',
          platform: 'bilibili',
          extractorKey: 'BiliBili',
          title: 'B站示例高清测试视频',
          author: '科技UP主',
          durationSec: 185,
          maxHeight: 480,
          usedAuth: false,
          needsLoginForHd: true,
          hdLoginHint: '当前为 B 站游客模式（最高仅返回 480P/720P），登录 B 站可解锁 1080P/4K',
          formats: [
            {
              formatId: '__login_hd__',
              label: '1080P / 4K 高清（需登录 B 站解锁）',
              height: 1080,
              ext: 'mp4',
              requiresLogin: true
            },
            { formatId: '32', label: '480p (MP4)', height: 480, ext: 'mp4' }
          ]
        }
      }),
      start: vi.fn().mockImplementation(async (req) => {
        const now = '2026-12-10T10:00:00Z';
        const created: DownloadTaskRecord[] = [
          {
            id: `dl_mock_${downloadTasksStore.length + 1}`,
            platform: req.rawInput.includes('xhslink')
              ? 'xiaohongshu'
              : req.rawInput.includes('douyin')
                ? 'douyin'
                : req.rawInput.includes('tiktok')
                  ? 'tiktok'
                  : req.rawInput.includes('pornhub')
                    ? 'other'
                    : req.rawInput.includes('x.com')
                      ? 'x'
                      : req.rawInput.includes('bilibili')
                        ? 'bilibili'
                        : 'youtube',
            ...(req.rawInput.includes('pornhub') ? { siteName: 'PornHub' } : {}),
            sourceUrl: req.rawInput,
            normalizedUrl: req.rawInput,
            title: '示例在线视频',
            qualityPreset: req.qualityPreset,
            audioOnly: false,
            downloadSubtitles: Boolean(req.downloadSubtitles),
            outputDir: '/tmp/Downloads/ffpgXui/YouTube',
            status: 'downloading',
            progress: 35,
            usedAuth: false,
            createdAt: now,
            updatedAt: now
          }
        ];
        downloadTasksStore = [...created, ...downloadTasksStore];
        return { ok: true, data: created };
      }),
      list: vi.fn().mockImplementation(async () => ({
        ok: true,
        data: { tasks: downloadTasksStore, defaultDownloadDir: '/tmp/Downloads/ffpgXui' }
      })),
      cancel: vi.fn().mockResolvedValue({ ok: true, data: null }),
      retry: vi.fn().mockImplementation(async (taskId: string) => {
        const target = downloadTasksStore.find((t) => t.id === taskId) ?? null;
        if (target) {
          const updated: DownloadTaskRecord = { ...target, status: 'queued', error: undefined };
          downloadTasksStore = downloadTasksStore.map((t) => (t.id === taskId ? updated : t));
          return { ok: true, data: updated };
        }
        return { ok: true, data: null };
      }),
      remove: vi.fn().mockImplementation(async ({ taskId }) => {
        downloadTasksStore = downloadTasksStore.filter((t) => t.id !== taskId);
        return { ok: true, data: downloadTasksStore };
      }),
      clearCompleted: vi.fn().mockImplementation(async () => {
        downloadTasksStore = downloadTasksStore.filter((t) => t.status !== 'completed');
        return { ok: true, data: downloadTasksStore };
      }),
      openPlatformDir: vi.fn().mockResolvedValue({ ok: true, data: '/tmp/Downloads/ffpgXui' }),
      getAuthStates: vi.fn().mockImplementation(async () => ({
        ok: true,
        data: downloadAuthStore
      })),
      openLoginWindow: vi.fn().mockImplementation(async (platform: DownloadPlatform) => {
        const authState: PlatformAuthState = {
          platform,
          loggedIn: true,
          authSource: 'session',
          cookieCount: 8,
          cookiesFilePath: null,
          updatedAt: '2026-12-10T10:05:00Z'
        };
        downloadAuthStore = downloadAuthStore.map((s) =>
          s.platform === platform ? authState : s
        );
        return { ok: true, data: { platform, loggedIn: true, canceled: false, authState } };
      }),
      importCookiesFile: vi.fn().mockImplementation(async ({ platform }) => {
        const authState: PlatformAuthState = {
          platform,
          loggedIn: true,
          authSource: 'cookies-file',
          cookieCount: 12,
          cookiesFilePath: '/tmp/cookies.txt',
          updatedAt: '2026-12-10T10:05:00Z'
        };
        return { ok: true, data: { canceled: false, authState } };
      }),
      logoutPlatform: vi.fn().mockImplementation(async (platform: DownloadPlatform) => {
        const authState: PlatformAuthState = {
          platform,
          loggedIn: false,
          authSource: 'none',
          cookieCount: 0,
          cookiesFilePath: null
        };
        downloadAuthStore = downloadAuthStore.map((s) =>
          s.platform === platform ? authState : s
        );
        return { ok: true, data: authState };
      }),
      onProgress: vi.fn().mockImplementation((listener) => {
        downloadProgressListener = listener;
        return () => {
          downloadProgressListener = null;
        };
      }),
      onAuthUpdated: vi.fn().mockImplementation((listener) => {
        downloadAuthListener = listener;
        return () => {
          downloadAuthListener = null;
        };
      }),
      onYtDlpUpdateProgress: vi.fn().mockImplementation(() => () => {}),
      getBookmarks: vi.fn().mockImplementation(async () => ({
        ok: true,
        data: bookmarksStore
      })),
      addBookmark: vi.fn().mockImplementation(async (input) => {
        const raw = String(input?.rawInput ?? '').trim();
        const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        const parsed = new URL(url);
        const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
        const siteKey = host.endsWith('bilibili.com')
          ? 'bilibili.com'
          : host.endsWith('vimeo.com')
            ? 'vimeo.com'
            : host;
        const siteName =
          siteKey === 'bilibili.com'
            ? '哔哩哔哩'
            : siteKey === 'vimeo.com'
              ? 'Vimeo'
              : siteKey.split('.')[0] ?? siteKey;
        const now = '2026-12-28T10:00:00Z';
        let folder = bookmarksStore.folders.find((f) => f.siteKey === siteKey);
        let createdFolder = false;
        if (!folder) {
          createdFolder = true;
          folder = {
            siteKey,
            siteName,
            domain: siteKey,
            homeUrl: `https://${siteKey}/`,
            platform: siteKey === 'bilibili.com' ? 'bilibili' : 'other',
            color: siteKey === 'bilibili.com' ? '#FB7299' : '#0EA5E9',
            badgeText: siteKey === 'bilibili.com' ? 'BILI' : 'VIM',
            pages: [],
            createdAt: now,
            updatedAt: now
          };
          bookmarksStore = {
            ...bookmarksStore,
            folders: [folder, ...bookmarksStore.folders]
          };
        }
        const page = {
          id: `bm_${folder.pages.length + 1}_${Date.now()}`,
          url,
          normalizedUrl: url,
          title: input?.title || `${siteName} 收藏页面`,
          author: input?.author,
          durationSec: input?.durationSec,
          resolution: input?.resolution,
          downloadedPath: input?.downloadedPath,
          thumbnailUrl: input?.remoteThumbnailUrl,
          createdAt: now,
          updatedAt: now
        };
        folder.pages = [page, ...folder.pages.filter((p) => p.normalizedUrl !== url)];
        bookmarksStore = {
          ...bookmarksStore,
          folders: bookmarksStore.folders.map((f) => (f.siteKey === siteKey ? { ...folder! } : f))
        };
        bookmarksListener?.(bookmarksStore);
        return {
          ok: true,
          data: { snapshot: bookmarksStore, folder, page, createdFolder }
        };
      }),
      renameBookmarkFolder: vi.fn().mockImplementation(async ({ siteKey, siteName, color }) => {
        bookmarksStore = {
          ...bookmarksStore,
          folders: bookmarksStore.folders.map((f) =>
            f.siteKey === siteKey ? { ...f, siteName, ...(color ? { color } : {}) } : f
          )
        };
        return { ok: true, data: bookmarksStore };
      }),
      removeBookmarkFolder: vi.fn().mockImplementation(async (siteKey: string) => {
        bookmarksStore = {
          ...bookmarksStore,
          folders: bookmarksStore.folders.filter((f) => f.siteKey !== siteKey)
        };
        return { ok: true, data: bookmarksStore };
      }),
      removeBookmarkPage: vi.fn().mockImplementation(async ({ siteKey, pageId }) => {
        bookmarksStore = {
          ...bookmarksStore,
          folders: bookmarksStore.folders.map((f) =>
            f.siteKey === siteKey ? { ...f, pages: f.pages.filter((p) => p.id !== pageId) } : f
          )
        };
        return { ok: true, data: bookmarksStore };
      }),
      muteBookmarkPrompt: vi.fn().mockImplementation(async (siteKey: string) => {
        bookmarksStore = {
          ...bookmarksStore,
          mutedPromptSiteKeys: [...bookmarksStore.mutedPromptSiteKeys, siteKey]
        };
        return { ok: true, data: bookmarksStore };
      }),
      onBookmarksUpdated: vi.fn().mockImplementation((listener) => {
        bookmarksListener = listener;
        return () => {
          bookmarksListener = null;
        };
      }),
      getBrowserState: vi.fn().mockImplementation(async () => ({
        ok: true,
        data: browserStateStore
      })),
      openBrowser: vi.fn().mockImplementation(async (url: string) => {
        const host = new URL(url).hostname.replace(/^www\./, '');
        browserStateStore = {
          ...browserStateStore,
          isOpen: true,
          visible: true,
          url,
          title: `Live ${host}`,
          siteKey: host,
          siteName: host,
          isLoading: false,
          canGoBack: false,
          canGoForward: false
        };
        browserStateListener?.(browserStateStore);
        return { ok: true, data: browserStateStore };
      }),
      navigateBrowser: vi.fn().mockImplementation(async (url: string) => {
        const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
        const host = new URL(normalized).hostname.replace(/^www\./, '');
        browserStateStore = {
          ...browserStateStore,
          isOpen: true,
          url: normalized,
          title: `Navigated ${host}`,
          siteKey: host,
          siteName: host,
          canGoBack: true
        };
        browserStateListener?.(browserStateStore);
        return { ok: true, data: browserStateStore };
      }),
      goBackBrowser: vi.fn().mockImplementation(async () => ({
        ok: true,
        data: browserStateStore
      })),
      goForwardBrowser: vi.fn().mockImplementation(async () => ({
        ok: true,
        data: browserStateStore
      })),
      reloadBrowser: vi.fn().mockImplementation(async () => ({
        ok: true,
        data: browserStateStore
      })),
      setBrowserBounds: vi.fn().mockImplementation(async (bounds) => {
        browserStateStore = { ...browserStateStore, visible: Boolean(bounds?.visible) };
        return { ok: true, data: browserStateStore };
      }),
      popoutBrowser: vi.fn().mockImplementation(async () => {
        browserStateStore = { ...browserStateStore, visible: false };
        return { ok: true, data: browserStateStore };
      }),
      bookmarkCurrentBrowserPage: vi.fn().mockImplementation(async () => {
        const res = await api.download.addBookmark({
          rawInput: browserStateStore.url,
          title: browserStateStore.title || '当前浏览页'
        });
        return res;
      }),
      closeBrowser: vi.fn().mockImplementation(async () => {
        browserStateStore = {
          isOpen: false,
          visible: false,
          url: '',
          title: '',
          siteKey: null,
          siteName: null,
          isLoading: false,
          canGoBack: false,
          canGoForward: false,
          blockedPopupCount: 0,
          errorText: null
        };
        browserStateListener?.(browserStateStore);
        return { ok: true, data: browserStateStore };
      }),
      onBrowserStateUpdated: vi.fn().mockImplementation((listener) => {
        browserStateListener = listener;
        return () => {
          browserStateListener = null;
        };
      })
    },
    updater: {
      getStatus: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          phase: 'idle',
          currentVersion: '0.1.0',
          shellVersion: '0.1.0',
          isHotLoaded: false
        } satisfies HotUpdateStatus
      }),
      check: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          phase: 'up-to-date',
          currentVersion: '0.1.0',
          shellVersion: '0.1.0',
          isHotLoaded: false
        } satisfies HotUpdateStatus
      }),
      download: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          phase: 'ready-to-restart',
          currentVersion: '0.1.0',
          shellVersion: '0.1.0',
          isHotLoaded: false,
          availableVersion: '0.2.0',
          downloadProgress: 100
        } satisfies HotUpdateStatus
      }),
      restartToApply: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
      openReleasePage: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
      onStatus: vi.fn().mockImplementation((listener) => {
        updateStatusListener = listener;
        return () => {
          updateStatusListener = null;
        };
      })
    }
  };

  return {
    api,
    emitProxy: (state: ProxyState) => {
      proxyListener?.(state);
    },
    emitJobProgress: (event: JobProgressEvent) => {
      jobListener?.(event);
    },
    emitBatchProgress: (state: BatchTaskState) => {
      batchListener?.(state);
    },
    emitOpenSettings: () => {
      openSettingsListener?.();
    },
    emitUpdateStatus: (status: HotUpdateStatus) => {
      updateStatusListener?.(status);
    },
    emitDownloadProgress: (payload: DownloadProgressPayload) => {
      downloadTasksStore = payload.tasks;
      downloadProgressListener?.(payload);
    },
    emitDownloadAuth: (states: PlatformAuthState[]) => {
      downloadAuthStore = states;
      downloadAuthListener?.(states);
    },
    seedBookmarks: (folders: SiteBookmarkFolder[], mutedPromptSiteKeys: string[] = []) => {
      bookmarksStore = { folders, mutedPromptSiteKeys };
    }
  };
}

describe('ffpgXui M1/M2 Workbench UI', () => {
  beforeEach(() => {
    try {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {
      // ignore
    }
    delete document.documentElement.dataset.theme;
    document.documentElement.style.colorScheme = '';
    useThemeStore.setState({ theme: 'light' });
    useDownloadStore.setState({
      initialized: false,
      engineStatus: null,
      tasks: [],
      defaultDownloadDir: '/tmp/Downloads/ffpgXui',
      authStates: [
        { platform: 'youtube', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
        { platform: 'x', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
        { platform: 'bilibili', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
        { platform: 'xiaohongshu', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
        { platform: 'douyin', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
        { platform: 'tiktok', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null },
        { platform: 'other', loggedIn: false, authSource: 'none', cookieCount: 0, cookiesFilePath: null }
      ],
      rawUrlInput: '',
      qualityPreset: 'best',
      selectedFormatId: '',
      downloadSubtitles: false,
      activePlatformTab: 'all',
      statusFilter: 'all',
      searchQuery: '',
      probeResult: null,
      probeError: null,
      probeErrorPlatform: null,
      isProbing: false,
      isStarting: false,
      isUpdatingYtDlp: false,
      ytDlpUpdateProgress: null,
      loggingInPlatform: null,
      isAccountModalOpen: false,
      isSupportedSitesModalOpen: false,
      subView: 'queue',
      browserReturnSubView: 'bookmarks',
      bookmarks: { folders: [], mutedPromptSiteKeys: [] },
      selectedFolderSiteKey: null,
      folderSearchQuery: '',
      pendingBookmarkPromptTask: null,
      browserState: {
        isOpen: false,
        visible: false,
        url: '',
        title: '',
        siteKey: null,
        siteName: null,
        isLoading: false,
        canGoBack: false,
        canGoForward: false,
        blockedPopupCount: 0,
        errorText: null
      },
      isAddingBookmark: false,
      isBookmarkingBrowserPage: false
    });
    useWorkspaceStore.setState({
      activeModule: 'video-edit',
      lastBatchMode: 'batch-convert',
      inspectorTab: 'video',
      assets: [],
      selectedAssetId: null,
      updateStatus: null,
      assetThumbnails: {},
      assetWaveforms: {},
      proxyStates: {},
      presets: FALLBACK_FORMAT_PRESETS,
      activeJob: null,
      isSubmittingJob: false,
      batchQueueAssets: [],
      batchState: null,
      isStartingBatch: false,
      currentProjectPath: null,
      pendingProjectLoad: null,
      isSettingsOpen: false,
      isExportOpen: false,
      toast: null,
      subtitlePreview: createInitialSubtitlePreviewState(),
      seekRequest: null,
      playback: {
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: 0,
        volume: 1,
        muted: false
      },
      audioProcess: {
        operation: 'extract',
        outputFormat: 'mp3',
        gainDb: 0,
        loudnorm: true,
        fadeInSec: 0.5,
        fadeOutSec: 1.0,
        bgmAssetId: null,
        bgmPath: '',
        muteOriginal: false,
        originalVolume: 1,
        bgmVolume: 0.35,
        outputDir: null,
        showAdvancedCommand: false
      },
      advanced: {
        subTab: 'subtitle',
        subtitleMode: 'burn-in',
        subtitlePath: '',
        subtitleFontSize: 28,
        subtitleColor: '#FFFFFF',
        subtitlePosition: 'bottom',
        subtitleContainer: 'mp4',
        targetSizeMb: 20,
        frameMode: 'interval',
        frameIntervalSec: 2,
        frameTimestampSec: 0,
        frameFormat: 'png',
        frameOutputDir: null,
        gifStartSec: 0,
        gifDurationSec: 4,
        gifFps: 15,
        gifWidth: 640,
        gifPaletteMode: 'high-quality',
        outputDir: null,
        showProfessionalMode: false,
        customExtraArgs: ''
      },
      batchConfig: {
        concurrency: 2,
        selectedPresetId: 'preset-universal-mp4',
        outputDir: null,
        convertTemplate: {
          presetId: 'preset-universal-mp4',
          container: 'mp4',
          videoCodec: 'h264',
          audioCodec: 'aac',
          crf: 21,
          preferHardwareAccel: true,
          outputDir: null
        },
        editTemplate: {
          scale: 1,
          rotationDeg: 0,
          speed: 1,
          brightness: 0,
          contrast: 1,
          saturation: 1,
          muteAudio: false,
          volume: 1,
          watermarkEnabled: false,
          watermarkText: 'ffpgXui',
          watermarkPosition: 'bottom-right',
          container: 'mp4',
          preferHardwareAccel: true,
          outputDir: null
        }
      },
      timeline: {
        projectName: '未命名视频项目',
        durationSec: 0,
        playheadSec: 0,
        zoomLevel: 1,
        selectedClipId: null,
        tracks: [
          { id: 'v1', type: 'video', name: 'V1 视频轨', colorToken: 'dark', muted: false, locked: false, clips: [] },
          { id: 'a1', type: 'audio', name: 'A1 原声轨', colorToken: 'blue', muted: false, locked: false, clips: [] },
          { id: 'a2', type: 'audio', name: 'A2 配乐轨', colorToken: 'orange', muted: false, locked: false, clips: [] }
        ]
      }
    });
  });

  afterEach(() => {
    cancelThemeTransition();
    cleanup();
  });

  it('renders TopBar, all 6 Figure-2 navigation modules, and switches views cleanly', async () => {
    const { api } = createMockWindowApi([makeMedia()]);
    window.ffpgx = api;

    render(<App />);

    expect(screen.getByText('ffpgXui')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导出' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('VideoToolbox 硬编就绪')).toBeInTheDocument();
    });

    for (const label of ['视频编辑', '格式转换', '音频处理', '高级功能', '视频信息', '批量处理']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }

    expect(screen.getByRole('tab', { name: '画面' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '音频与水印' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '多轨时间轴' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '格式转换' }));
    expect(screen.getByText('一键场景预设')).toBeInTheDocument();
    expect(screen.getByText('抖音 / 快手竖屏')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '音频处理' }));
    expect(screen.getByText('选择处理方式')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '高级功能' }));
    expect(screen.getByRole('tab', { name: '字幕' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'GIF' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '批量处理' }));
    expect(screen.getByText('批量格式转换队列')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '批量视频编辑' }));
    expect(screen.getByText('批量视频编辑队列')).toBeInTheDocument();
  });

  it('imports media, adjusts crop/watermark live preview, displays VideoInfo and exports JSON', async () => {
    const sample = makeMedia();
    const { api } = createMockWindowApi([sample]);
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));

    await waitFor(() => {
      expect(api.media.importFiles).toHaveBeenCalledWith(['/tmp/ffpgxui-fixtures/sample_1080p.mp4']);
      expect(screen.getAllByText('sample_1080p.mp4').length).toBeGreaterThan(0);
      expect(screen.getByText('已加入')).toBeInTheDocument();
    });

    // Enable 9:16 crop in 画面 tab
    fireEvent.click(screen.getByRole('button', { name: /画面裁切/ }));
    fireEvent.click(screen.getByRole('button', { name: '9:16' }));
    expect(useWorkspaceStore.getState().timeline.tracks[0].clips[0].transform?.crop?.width).toBe(608);

    // Enable text watermark in 音频与水印 tab and verify live overlay in Player
    fireEvent.click(screen.getByRole('tab', { name: '音频与水印' }));
    fireEvent.click(screen.getByRole('switch', { name: '启用画面水印' }));
    const wmInput = screen.getByLabelText('水印文字');
    fireEvent.change(wmInput, { target: { value: '测试水印2026' } });
    expect(screen.getByText('测试水印2026')).toBeInTheDocument();

    // Switch to 视频信息 module
    fireEvent.click(screen.getByRole('button', { name: '视频信息' }));
    expect(screen.getByText('核心参数摘要')).toBeInTheDocument();
    expect(screen.getAllByText('H264').length).toBeGreaterThan(0);
    expect(screen.getByText('1920 × 1080 (1080p)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '导出 JSON' }));
    await waitFor(() => {
      expect(api.media.exportInfoJson).toHaveBeenCalledTimes(1);
    });
  });

  it('executes real format-convert job with command preview, fallback notice, and revealInFinder', async () => {
    const sample = makeMedia();
    const { api, emitJobProgress } = createMockWindowApi([sample]);
    window.ffpgx = api;

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(screen.getAllByText('sample_1080p.mp4').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: '格式转换' }));
    fireEvent.click(screen.getByRole('button', { name: /抖音 \/ 快手竖屏/ }));

    // Expand Professional Mode -> calls job.previewCommand
    fireEvent.click(screen.getByRole('button', { name: /专业模式：查看 FFmpeg 命令/ }));
    await waitFor(() => {
      expect(api.job.previewCommand).toHaveBeenCalled();
      expect(screen.getByText(/编码器：h264_videotoolbox/)).toBeInTheDocument();
    });

    // Click 开始格式转换 -> calls job.start
    fireEvent.click(screen.getByRole('button', { name: '开始格式转换' }));
    await waitFor(() => {
      expect(api.job.start).toHaveBeenCalledTimes(1);
    });

    const startedSpec = (api.job.start as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(startedSpec.kind).toBe('format-convert');
    expect(startedSpec.width).toBe(1080);
    expect(startedSpec.height).toBe(1920);

    // Emit running + fallback software completed events
    act(() => {
      emitJobProgress({
        jobId: startedSpec.id,
        status: 'running',
        progress: 55,
        fps: 58,
        speed: '2.1x',
        etaSec: 2
      });
    });
    expect(screen.getByText(/正在处理导出 \(55%\)/)).toBeInTheDocument();

    act(() => {
      emitJobProgress({
        jobId: startedSpec.id,
        status: 'completed',
        progress: 100,
        usedFallbackSoftware: true,
        notice: '已自动切换兼容模式完成导出',
        outputPath: '/tmp/ffpgxui-fixtures/sample_1080p_转换.mp4'
      });
    });

    await waitFor(() => {
      expect(screen.getByText('导出已完成')).toBeInTheDocument();
      expect(screen.getAllByText('已自动切换兼容模式完成导出').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: '在访达中显示' }));
    expect(api.app.revealInFinder).toHaveBeenCalledWith('/tmp/ffpgxui-fixtures/sample_1080p_转换.mp4');
  });

  it('opens ExportModal for video-edit, resolves safe path, and starts timeline export', async () => {
    const sample = makeMedia();
    const { api, emitJobProgress } = createMockWindowApi([sample]);
    (api.job.resolveSafeOutputPath as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      data: {
        safeOutputPath: '/tmp/ffpgxui-fixtures/sample_1080p_已处理_1.mp4',
        renamedFromCollision: true
      }
    });
    window.ffpgx = api;

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(screen.getByText('已加入')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '导出' }));
    expect(screen.getByRole('dialog', { name: '导出视频' })).toBeInTheDocument();

    await waitFor(() => {
      expect(api.job.resolveSafeOutputPath).toHaveBeenCalled();
      expect(
        screen.getByText(/检测到同名或源文件路径冲突，已自动追加安全后缀避免覆盖原文件/)
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '开始导出' }));
    await waitFor(() => {
      expect(api.job.start).toHaveBeenCalledTimes(1);
    });

    const spec = (api.job.start as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(spec.kind).toBe('video-edit');
    expect(spec.timeline.tracks[0].clips).toHaveLength(1);
    expect(spec.mediaSources.m_1080p.filePath).toBe('/tmp/ffpgxui-fixtures/sample_1080p.mp4');

    act(() => {
      emitJobProgress({
        jobId: spec.id,
        status: 'running',
        progress: 30
      });
    });

    fireEvent.click(screen.getByRole('button', { name: '取消任务' }));
    expect(api.job.cancel).toHaveBeenCalledWith(spec.id);
  });

  it('switches player source seamlessly when non-native proxy finishes transcoding', async () => {
    const hevcSample = makeMedia({
      id: 'm_hevc',
      filePath: '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
      fileName: 'sample_hevc.mkv',
      extension: 'mkv',
      playability: {
        isNativePlayable: false,
        requiresProxy: true,
        reasons: ['MKV 容器非原生直播'],
        recommendedStrategy: 'proxy'
      },
      proxy: {
        mediaId: 'm_hevc',
        sourcePath: '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
        status: 'transcoding',
        progress: 40,
        updatedAt: '2026-12-09T12:00:00Z'
      }
    });

    const { api, emitProxy } = createMockWindowApi([hevcSample]);
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));

    await waitFor(() => {
      expect(screen.getByText(/正在准备流畅预览/)).toBeInTheDocument();
    });

    act(() => {
      emitProxy({
        mediaId: 'm_hevc',
        sourcePath: '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
        status: 'ready',
        progress: 100,
        streamUrl: 'http://127.0.0.1:45555/proxy?id=m_hevc&token=proxy',
        updatedAt: '2026-12-09T12:00:05Z'
      });
    });

    await waitFor(() => {
      expect(screen.getByText('流畅预览模式')).toBeInTheDocument();
      const videoEl = document.querySelector('video');
      expect(videoEl).toHaveAttribute('src', 'http://127.0.0.1:45555/proxy?id=m_hevc&token=proxy');
    });
  });

  it('opens SettingsModal and validates custom FFmpeg path', async () => {
    const { api } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: '打开设置' }));
    expect(screen.getByRole('dialog', { name: '引擎与偏好设置' })).toBeInTheDocument();

    const ffmpegInput = screen.getByLabelText('自定义 ffmpeg 路径');
    fireEvent.change(ffmpegInput, { target: { value: '/custom/ffmpeg' } });
    fireEvent.click(screen.getByRole('button', { name: '校验并保存路径' }));

    await waitFor(() => {
      expect(api.settings.validateFfmpegPath).toHaveBeenCalledWith({
        ffmpegPath: '/custom/ffmpeg',
        ffprobePath: null
      });
    });

    fireEvent.click(screen.getByRole('button', { name: '清理全部缓存' }));
    await waitFor(() => {
      expect(api.settings.clearCache).toHaveBeenCalledWith('all');
    });

    // Opening SettingsModal calls getCacheStats at least once in addition to initApp
    expect((api.settings.getCacheStats as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(2);

    // Invalid custom path error toast must remain visible via role="status" while SettingsModal is open
    (api.settings.validateFfmpegPath as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'BINARY_NOT_FOUND',
        message: '找不到指定的 ffmpeg 可执行文件',
        recoverable: true
      }
    });
    fireEvent.change(ffmpegInput, { target: { value: '/tmp/does-not-exist-ffmpeg' } });
    fireEvent.click(screen.getByRole('button', { name: '校验并保存路径' }));

    await waitFor(() => {
      const statusToast = screen.getByRole('status');
      expect(statusToast).toHaveTextContent('找不到指定的 ffmpeg 可执行文件');
    });
  });

  it('executes AudioProcess mix-bgm workflow and surfaces output in JobProgressCard', async () => {
    const video = makeMedia();
    const bgm = makeMedia({
      id: 'm_bgm',
      filePath: '/tmp/ffpgxui-fixtures/bgm.mp3',
      fileName: 'bgm.mp3',
      extension: 'mp3',
      mediaKind: 'audio',
      summary: {
        ...video.summary,
        container: 'mp3',
        videoCodec: '无',
        resolution: '-',
        width: 0,
        height: 0,
        fps: 0,
        audioCodec: 'mp3',
        hasVideo: false,
        hasAudio: true
      }
    });

    const { api, emitJobProgress } = createMockWindowApi([video, bgm]);
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(screen.getAllByText('sample_1080p.mp4').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: '音频处理' }));
    expect(screen.getByRole('complementary', { name: '音频处理面板' })).toBeInTheDocument();

    fireEvent.click(screen.getByText('混入 BGM'));
    fireEvent.change(screen.getByLabelText('选择背景音乐'), { target: { value: 'm_bgm' } });

    const startBtn = screen.getByRole('button', { name: '开始音频处理' });
    expect(startBtn).toBeEnabled();
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(api.job.start).toHaveBeenCalledTimes(1);
    });
    const spec = (api.job.start as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(spec.kind).toBe('audio-process');
    expect(spec.audioOptions.operation).toBe('mix-bgm');
    expect(spec.audioOptions.bgmPath).toBe('/tmp/ffpgxui-fixtures/bgm.mp3');

    act(() => {
      emitJobProgress({
        jobId: spec.id,
        status: 'completed',
        progress: 100,
        outputPath: spec.outputPath
      });
    });

    await waitFor(() => {
      expect(screen.getByText('处理完成')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '在访达中显示' })).toBeInTheDocument();
    });
  });

  it('supports AdvancedModule tabs, collapsed professional mode, low-bitrate warning and frame outputPaths', async () => {
    const longVideo = makeMedia({
      summary: {
        ...makeMedia().summary,
        durationSec: 240
      }
    });
    const { api, emitJobProgress } = createMockWindowApi([longVideo]);
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(screen.getAllByText('sample_1080p.mp4').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: '高级功能' }));
    const profBtn = screen.getByRole('button', { name: /专业模式（FFmpeg 命令与自定义参数）/ });
    expect(profBtn).toHaveAttribute('aria-expanded', 'false');

    // Compression tab low-bitrate warning (1MB for 240s video -> below 120 kbps)
    fireEvent.click(screen.getByRole('tab', { name: '压缩' }));
    fireEvent.change(screen.getByLabelText('目标体积MB'), { target: { value: '1' } });
    expect(
      screen.getByText('目标体积过小可能导致画质严重受损，导出时将自动使用安全保底码率。')
    ).toBeInTheDocument();

    // Subtitle burn-in tab
    fireEvent.click(screen.getByRole('tab', { name: '字幕' }));
    fireEvent.change(screen.getByLabelText('字幕文件路径'), {
      target: { value: '/tmp/ffpgxui-fixtures/sample_sub.srt' }
    });
    fireEvent.click(screen.getByRole('button', { name: '开始处理' }));

    await waitFor(() => {
      expect(api.job.start).toHaveBeenCalledTimes(1);
    });
    const subSpec = (api.job.start as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(subSpec.kind).toBe('subtitle');
    expect(subSpec.subtitleOptions.subtitlePath).toBe('/tmp/ffpgxui-fixtures/sample_sub.srt');

    act(() => {
      emitJobProgress({
        jobId: subSpec.id,
        status: 'completed',
        progress: 100,
        outputPath: subSpec.outputPath
      });
    });

    // Frame-extract tab & multi-file outputPaths
    fireEvent.click(screen.getByRole('tab', { name: '截帧' }));
    fireEvent.click(screen.getByRole('button', { name: '开始处理' }));

    await waitFor(() => {
      expect(api.job.start).toHaveBeenCalledTimes(2);
    });
    const frameSpec = (api.job.start as ReturnType<typeof vi.fn>).mock.calls[1][0];
    expect(frameSpec.kind).toBe('frame-extract');

    act(() => {
      emitJobProgress({
        jobId: frameSpec.id,
        status: 'completed',
        progress: 100,
        outputPath: '/tmp/out/sample_1080p_frames',
        outputPaths: ['/tmp/out/sample_1080p_frames/frame_0001.png', '/tmp/out/sample_1080p_frames/frame_0002.png']
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/已输出 2 个文件/)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '在访达中显示' }));
    expect(api.app.revealInFinder).toHaveBeenCalledWith(
      '/tmp/out/sample_1080p_frames/frame_0001.png'
    );
  });

  it('supports BatchWorkspaceView mode switch, custom preset CRUD, failure isolation & retry', async () => {
    const sampleA = makeMedia({
      id: 'm_a',
      filePath: '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
      fileName: 'sample_1080p.mp4'
    });
    const sampleBad = makeMedia({
      id: 'm_bad',
      filePath: '/tmp/ffpgxui-fixtures/sample_corrupt.mp4',
      fileName: 'sample_corrupt.mp4'
    });
    const { api, emitBatchProgress, emitJobProgress } = createMockWindowApi([sampleA, sampleBad]);
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(screen.getAllByText('sample_1080p.mp4').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: '批量处理' }));
    expect(screen.getByRole('region', { name: '批量处理工作区' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '同步左侧素材' }));
    expect(screen.getByText('待处理队列（2 个文件）')).toBeInTheDocument();

    // Save & delete custom preset inside Batch Convert
    fireEvent.click(screen.getByRole('button', { name: '存为预设' }));
    fireEvent.change(screen.getByLabelText('批量自定义预设名称'), { target: { value: '我的横屏压制' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(api.project.saveCustomPreset).toHaveBeenCalledTimes(1);
    });

    // Switch between batch modes
    fireEvent.click(screen.getByRole('tab', { name: '批量视频编辑' }));
    expect(screen.getByText('批量视频编辑队列')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '批量格式转换' }));

    // Launch batch queue
    fireEvent.click(screen.getByRole('button', { name: /启动批量队列 \(2 项\)/ }));
    await waitFor(() => {
      expect(api.batch.start).toHaveBeenCalledTimes(1);
    });

    act(() => {
      emitBatchProgress({
        batchId: 'batch_mock_1',
        mode: 'batch-convert',
        status: 'partial_failed',
        concurrency: 2,
        totalCount: 2,
        completedCount: 1,
        failedCount: 1,
        cancelledCount: 0,
        runningCount: 0,
        items: [
          {
            id: 'item_1',
            sourcePath: sampleA.filePath,
            fileName: sampleA.fileName,
            outputPath: '/tmp/out/sample_1080p_批量转换.mp4',
            status: 'completed',
            progress: 100,
            elapsedMs: 1200
          },
          {
            id: 'item_2',
            sourcePath: sampleBad.filePath,
            fileName: sampleBad.fileName,
            outputPath: '/tmp/out/sample_corrupt_批量转换.mp4',
            status: 'failed',
            progress: 0,
            error: {
              code: 'CORRUPT_INPUT',
              message: '输入文件损坏或缺少有效音视频流',
              suggestion: '请更换有效的媒体文件后重试'
            }
          }
        ]
      });
    });

    await waitFor(() => {
      expect(screen.getByText('输入文件损坏或缺少有效音视频流')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '重试失败项' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '重试失败项' }));
    await waitFor(() => {
      expect(api.batch.retryFailed).toHaveBeenCalledWith('batch_mock_1');
    });

    // Batch-item job:onProgress events must not resurrect activeJob or pop stray export toast
    act(() => {
      emitJobProgress({
        jobId: 'batch_item_foreign_job_999',
        status: 'completed',
        progress: 100,
        outputPath: '/tmp/out/sample_1080p_批量转换.mp4'
      });
      emitBatchProgress({
        batchId: 'batch_mock_1',
        mode: 'batch-convert',
        status: 'completed',
        concurrency: 2,
        totalCount: 1,
        completedCount: 1,
        failedCount: 0,
        cancelledCount: 0,
        runningCount: 0,
        items: []
      });
    });
    expect(useWorkspaceStore.getState().activeJob).toBeNull();
    expect(screen.queryByText('视频导出完成')).not.toBeInTheDocument();
  });

  it('saves .ffpgx project and relinks missing assets via MissingAssetsModal', async () => {
    const sample = makeMedia();
    const { api } = createMockWindowApi([sample]);
    const savedProject: ProjectFileV1 = {
      schemaVersion: 1,
      appVersion: '0.1.0',
      name: '重连工程测试',
      createdAt: '2026-12-09T12:00:00Z',
      updatedAt: '2026-12-09T12:00:00Z',
      activeModule: 'video-edit',
      moduleParams: {},
      assets: [
        {
          id: 'old_missing_id',
          filePath: '/moved/sample_1080p.mp4',
          fileName: 'sample_1080p.mp4',
          mediaKind: 'video',
          durationSec: 4,
          sizeBytes: 7_400_000
        }
      ],
      timeline: {
        projectName: '重连工程测试',
        durationSec: 4,
        playheadSec: 0,
        zoomLevel: 1,
        selectedClipId: null,
        tracks: [
          { id: 'v1', type: 'video', name: 'V1 视频轨', colorToken: 'dark', muted: false, locked: false, clips: [] },
          { id: 'a1', type: 'audio', name: 'A1 原声轨', colorToken: 'blue', muted: false, locked: false, clips: [] },
          { id: 'a2', type: 'audio', name: 'A2 配乐轨', colorToken: 'orange', muted: false, locked: false, clips: [] }
        ]
      },
      exportDefaults: {
        container: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        qualityMode: 'crf',
        crf: 21,
        videoBitrateKbps: 6000,
        preferHardwareAccel: true
      }
    };

    (api.project.open as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      data: {
        canceled: false,
        filePath: '/tmp/relink.ffpgx',
        project: savedProject,
        missingAssets: [
          {
            assetId: 'old_missing_id',
            filePath: '/moved/sample_1080p.mp4',
            fileName: 'sample_1080p.mp4'
          }
        ]
      }
    });
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: '保存工程' }));
    await waitFor(() => {
      expect(api.project.save).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: '打开工程' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '定位缺失素材' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '重新定位' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '确认恢复工程' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '确认恢复工程' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '定位缺失素材' })).not.toBeInTheDocument();
      expect(screen.getByText('重连工程测试')).toBeInTheDocument();
    });
  });

  it('renders live subtitle preview inside VideoPlayer, supports timeline cue click, style controls, idle fallback & scoping', async () => {
    const sample = makeMedia();
    const { api } = createMockWindowApi([sample]);
    (api.dialog.openFiles as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: true, data: { canceled: false, filePaths: [sample.filePath] } })
      .mockResolvedValueOnce({
        ok: true,
        data: { canceled: false, filePaths: ['/tmp/ffpgxui-fixtures/sample_sub.srt'] }
      });
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(screen.getAllByText('sample_1080p.mp4').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: '高级功能' }));
    fireEvent.click(screen.getByRole('button', { name: '浏览' }));

    const player = screen.getByRole('region', { name: '播放器' });
    await waitFor(() => {
      expect(api.media.parseSubtitle).toHaveBeenCalledWith('/tmp/ffpgxui-fixtures/sample_sub.srt');
      expect(screen.getByText(/已解析 3 条字幕/)).toBeInTheDocument();
      expect(within(player).getByTestId('subtitle-preview-text')).toHaveTextContent(
        '欢迎使用 ffpgXui 视频处理工作台'
      );
      expect(within(player).getByText('字幕预览中 · 3 句')).toBeInTheDocument();
    });

    // Click cue 2 in scrollable cue timeline list -> overlay updates immediately
    const cueList = screen.getByLabelText('字幕时间轴预览列表');
    fireEvent.click(within(cueList).getByRole('button', { name: /正在测试中文字幕烧录与封装/ }));
    expect(within(player).getByTestId('subtitle-preview-text')).toHaveTextContent(
      '正在测试中文字幕烧录与封装'
    );

    // Live style updates: color #FACC15, top position, font size
    fireEvent.click(screen.getByRole('button', { name: '字幕颜色 #FACC15' }));
    fireEvent.click(screen.getByRole('button', { name: '画面顶部居中' }));
    fireEvent.change(screen.getByLabelText('硬烧录字号'), { target: { value: '36' } });

    const previewText = within(player).getByTestId('subtitle-preview-text');
    expect(previewText).toHaveStyle({ color: '#FACC15' });
    const previewOverlay = within(player).getByTestId('subtitle-preview-overlay');
    expect(previewOverlay.style.top).not.toBe('');

    // Soft-mux overrides burn-in color/position to clean white bottom
    fireEvent.click(screen.getByRole('button', { name: /外挂软封装/ }));
    expect(within(player).getByTestId('subtitle-preview-text')).toHaveStyle({
      color: '#FFFFFF'
    });
    expect(within(player).getByTestId('subtitle-preview-overlay').style.bottom).not.toBe('');
    fireEvent.click(screen.getByRole('button', { name: /画面硬烧录/ }));

    // Outside cue interval (3.95s) while paused -> idle style fallback card + switch
    act(() => {
      useWorkspaceStore.getState().seekToTime(3.95);
    });
    expect(within(player).getByText(/样式预览/)).toBeInTheDocument();
    expect(within(player).getByTestId('subtitle-preview-text')).toHaveTextContent(
      '欢迎使用 ffpgXui 视频处理工作台'
    );

    const fallbackSwitch = screen.getByRole('switch', { name: '无字幕时段显示样式预览' });
    fireEvent.click(fallbackSwitch);
    expect(within(player).queryByTestId('subtitle-preview-overlay')).not.toBeInTheDocument();

    fireEvent.click(fallbackSwitch);
    expect(within(player).getByTestId('subtitle-preview-overlay')).toBeInTheDocument();

    // Hide / show preview toggle
    fireEvent.click(screen.getByRole('button', { name: '隐藏预览' }));
    expect(within(player).queryByTestId('subtitle-preview-overlay')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '显示预览' }));
    expect(within(player).getByTestId('subtitle-preview-overlay')).toBeInTheDocument();

    // Scoped strictly to advanced -> subtitle tab
    fireEvent.click(screen.getByRole('tab', { name: '压缩' }));
    expect(within(player).queryByTestId('subtitle-preview-overlay')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '字幕' }));
    expect(within(player).getByTestId('subtitle-preview-overlay')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '视频编辑' }));
    expect(within(player).queryByTestId('subtitle-preview-overlay')).not.toBeInTheDocument();
  });

  it('expands GPLv3 license and third-party notices viewer inside SettingsModal', async () => {
    const { api } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: '打开设置' }));
    const dialog = screen.getByRole('dialog', { name: '引擎与偏好设置' });
    expect(within(dialog).getByText('关于与开源许可')).toBeInTheDocument();

    const toggleBtn = within(dialog).getByRole('button', {
      name: /查看 GPLv3 协议与第三方声明/
    });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(api.app.getLegalInfo).toHaveBeenCalledTimes(1);
      expect(within(dialog).getByText(/GNU GENERAL PUBLIC LICENSE/)).toBeInTheDocument();
    });

    fireEvent.click(within(dialog).getByRole('tab', { name: /第三方开源声明/ }));
    expect(within(dialog).getByText(/FFmpeg \/ ffprobe GPLv3 static build/)).toBeInTheDocument();
  });

  it('shows friendly Chinese onboarding CTA across FormatConvert/AudioProcess/Advanced when empty', async () => {
    const { api } = createMockWindowApi([]);
    (api.dialog.openFiles as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      data: { canceled: true, filePaths: [] }
    });
    window.ffpgx = api;

    render(<App />);

    for (const moduleName of ['格式转换', '音频处理', '高级功能'] as const) {
      fireEvent.click(screen.getByRole('button', { name: moduleName }));
      expect(screen.getByText('尚未导入或选择媒体文件')).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole('button', { name: '导入媒体文件' }));
    await waitFor(() => {
      expect(api.dialog.openFiles).toHaveBeenCalled();
    });
  });

  it('adapts Finder vs Windows Explorer reveal labels when host platform is win32', async () => {
    const sample = makeMedia();
    const { api, emitJobProgress } = createMockWindowApi([sample]);
    (api.app.getPlatform as ReturnType<typeof vi.fn>).mockResolvedValue({
      platform: 'win32',
      arch: 'x64'
    });
    window.ffpgx = api;

    render(<App />);

    await waitFor(() => {
      expect(useWorkspaceStore.getState().platformInfo?.platform).toBe('win32');
    });

    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(screen.getByLabelText('素材操作 sample_1080p.mp4')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('素材操作 sample_1080p.mp4'));
    expect(screen.getByRole('button', { name: '在资源管理器中定位' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '格式转换' }));
    fireEvent.click(screen.getByRole('button', { name: '开始格式转换' }));
    await waitFor(() => {
      expect(api.job.start).toHaveBeenCalledTimes(1);
    });
    const spec = (api.job.start as ReturnType<typeof vi.fn>).mock.calls[0][0];

    act(() => {
      emitJobProgress({
        jobId: spec.id,
        status: 'completed',
        progress: 100,
        outputPath: spec.outputPath
      });
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '在资源管理器中显示' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '批量处理' }));
    act(() => {
      useWorkspaceStore.setState({
        batchState: {
          batchId: 'b_win',
          mode: 'batch-convert',
          status: 'completed',
          concurrency: 2,
          totalCount: 1,
          completedCount: 1,
          failedCount: 0,
          cancelledCount: 0,
          runningCount: 0,
          items: [
            {
              id: 'item_win',
              sourcePath: sample.filePath,
              fileName: sample.fileName,
              outputPath: 'C:\\out\\sample_1080p.mp4',
              status: 'completed',
              progress: 100
            }
          ]
        }
      });
    });
    expect(screen.getByRole('button', { name: '在资源管理器中显示' })).toBeInTheDocument();
  });

  it('marks TopBar header with app-drag-region, interactive controls with app-no-drag, and handles tray onOpenSettings', async () => {
    const { api, emitOpenSettings } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    const header = screen.getByRole('banner');
    expect(header).toHaveClass('app-drag-region');

    for (const label of ['保存工程', '打开工程', '未命名视频项目', '导出', '打开设置']) {
      expect(within(header).getByRole('button', { name: label })).toHaveClass('app-no-drag');
    }
    await waitFor(() => {
      expect(within(header).getByRole('button', { name: /VideoToolbox/ })).toHaveClass(
        'app-no-drag'
      );
    });

    // Inline project name editor input & confirm button must also opt out of drag
    fireEvent.click(within(header).getByRole('button', { name: '未命名视频项目' }));
    expect(within(header).getByLabelText('项目名称')).toHaveClass('app-no-drag');
    expect(within(header).getByRole('button', { name: '确认项目名称' })).toHaveClass('app-no-drag');
    fireEvent.click(within(header).getByRole('button', { name: '确认项目名称' }));

    // Tray menu / Cmd+, event opens SettingsModal
    expect(screen.queryByRole('dialog', { name: '引擎与偏好设置' })).not.toBeInTheDocument();
    act(() => {
      emitOpenSettings();
    });
    expect(screen.getByRole('dialog', { name: '引擎与偏好设置' })).toBeInTheDocument();
  });

  it('renders G2 BrandMark in TopBar, EmptyAssetGuideCard and SettingsModal, and syncs dataset.platform', async () => {
    delete document.documentElement.dataset.platform;
    const { api } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    const header = screen.getByRole('banner');
    expect(header.querySelector('svg[data-brand-mark="g2"]')).toBeInTheDocument();

    await waitFor(() => {
      expect(document.documentElement.dataset.platform).toBe('darwin');
    });

    // FormatConvert empty state includes EmptyAssetGuideCard with BrandMark
    fireEvent.click(screen.getByRole('button', { name: '格式转换' }));
    const main = screen.getByRole('main');
    expect(main.querySelector('svg[data-brand-mark="g2"]')).toBeInTheDocument();

    // SettingsModal About section also renders BrandMark
    fireEvent.click(within(header).getByRole('button', { name: '打开设置' }));
    const settingsDialog = screen.getByRole('dialog', { name: '引擎与偏好设置' });
    expect(settingsDialog.querySelector('svg[data-brand-mark="g2"]')).toBeInTheDocument();
  });

  it('defaults to light theme, switches light/dark via LeftIconRail ThemeToggle, persists to localStorage, and syncs nativeTheme', async () => {
    vi.useFakeTimers();
    try {
      expect(readStoredTheme()).toBe('light');
      window.localStorage.setItem(THEME_STORAGE_KEY, 'invalid-value');
      expect(readStoredTheme()).toBe('light');
      window.localStorage.removeItem(THEME_STORAGE_KEY);

      const { api } = createMockWindowApi([]);
      window.ffpgx = api;

      render(<App />);

      expect(document.documentElement.dataset.theme).toBe('light');
      expect(document.documentElement.style.colorScheme).toBe('light');

      const nav = screen.getByRole('navigation', { name: '主功能导航' });
      const radioGroup = within(nav).getByRole('radiogroup', { name: '外观模式' });
      const lightBtn = within(radioGroup).getByRole('radio', { name: '日间模式' });
      const darkBtn = within(radioGroup).getByRole('radio', { name: '夜间模式' });

      expect(lightBtn).toHaveAttribute('aria-checked', 'true');
      expect(darkBtn).toHaveAttribute('aria-checked', 'false');

      fireEvent.click(darkBtn);
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
      expect(darkBtn).toHaveAttribute('aria-checked', 'true');
      expect(lightBtn).toHaveAttribute('aria-checked', 'false');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1700);
      });
      expect(api.app.setNativeTheme).toHaveBeenCalledWith('dark');

      // Keyboard ArrowLeft switches back to light mode
      fireEvent.keyDown(darkBtn, { key: 'ArrowLeft' });
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
      expect(lightBtn).toHaveAttribute('aria-checked', 'true');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1700);
      });
      expect(api.app.setNativeTheme).toHaveBeenCalledWith('light');

      // Keyboard ArrowRight switches to dark, then clicking 日间模式 restores light
      fireEvent.keyDown(lightBtn, { key: 'ArrowRight' });
      expect(document.documentElement.dataset.theme).toBe('dark');
      fireEvent.click(lightBtn);
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(document.documentElement.style.colorScheme).toBe('light');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1700);
      });
      expect(api.app.setNativeTheme).toHaveBeenLastCalledWith('light');
    } finally {
      cancelThemeTransition();
      vi.useRealTimers();
    }
  });

  it('renders Online Download module below 批量处理, detects 4 platforms, filters by platform, supports on-demand login & asset import', async () => {
    const sample = makeMedia({
      filePath: '/tmp/Downloads/ffpgXui/YouTube/demo_yt.mp4',
      fileName: 'demo_yt.mp4'
    });
    const { api, emitDownloadProgress } = createMockWindowApi([sample]);
    window.ffpgx = api;

    render(<App />);

    // Verify 「在线下载」 appears in LeftIconRail below 「批量处理」
    const nav = screen.getByRole('navigation', { name: '主功能导航' });
    const navButtons = within(nav).getAllByRole('button');
    const batchIdx = navButtons.findIndex((b) => b.textContent?.includes('批量处理'));
    const downloadIdx = navButtons.findIndex((b) => b.textContent?.includes('在线下载'));
    expect(batchIdx).toBeGreaterThan(-1);
    expect(downloadIdx).toBeGreaterThan(batchIdx);

    // Switch to 在线下载 module -> AssetDrawer hides; switching back to 视频编辑 restores it
    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));
    expect(screen.getByRole('heading', { name: '在线视频下载' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: '素材库' })).not.toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: '视频编辑' }));
    expect(screen.getByRole('complementary', { name: '素材库' })).toBeInTheDocument();

    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));
    expect(screen.queryByRole('complementary', { name: '素材库' })).not.toBeInTheDocument();

    // Paste mixed XHS share text + Bilibili URL -> verifies live platform detection
    const input = screen.getByLabelText('视频链接输入框');
    fireEvent.change(input, {
      target: {
        value:
          '快看这个小红书视频 http://xhslink.com/a/test123，还有B站 https://www.bilibili.com/video/BV1xx411c7m9'
      }
    });
    expect(screen.getByRole('button', { name: '批量下载 (2)' })).toBeInTheDocument();

    // Probe Bilibili guest video -> renders HD unlock hint
    fireEvent.change(input, {
      target: { value: 'https://www.bilibili.com/video/BV1xx411c7m9' }
    });
    fireEvent.click(screen.getByRole('button', { name: '解析详情' }));
    await waitFor(() => {
      expect(screen.getByText('B站示例高清测试视频')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '登录 B站 解锁高清' })).toBeInTheDocument();
    });

    // Emit categorized tasks across YouTube (completed) and X (auth_required)
    act(() => {
      emitDownloadProgress({
        tasks: [
          {
            id: 'dl_yt_1',
            platform: 'youtube',
            sourceUrl: 'https://www.youtube.com/watch?v=pub1',
            normalizedUrl: 'https://www.youtube.com/watch?v=pub1',
            title: 'YouTube 公开 4K 风景',
            author: 'ScenicChannel',
            resolution: '2160p',
            qualityPreset: 'best',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/YouTube',
            outputPath: '/tmp/Downloads/ffpgXui/YouTube/demo_yt.mp4',
            fileSizeBytes: 52_000_000,
            status: 'completed',
            progress: 100,
            usedAuth: false,
            createdAt: '2026-12-10T10:00:00Z',
            updatedAt: '2026-12-10T10:01:00Z'
          },
          {
            id: 'dl_x_1',
            platform: 'x',
            sourceUrl: 'https://x.com/user/status/999',
            normalizedUrl: 'https://x.com/user/status/999',
            title: 'X 敏感视频推文',
            qualityPreset: 'best',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/X',
            status: 'auth_required',
            progress: 0,
            usedAuth: false,
            error: {
              code: 'DOWNLOAD_AUTH_REQUIRED',
              message: 'X (Twitter) 游客接口受限或该推文需要登录后查看',
              suggestion: '请点击「登录 X 并重试」'
            },
            createdAt: '2026-12-10T10:02:00Z',
            updatedAt: '2026-12-10T10:02:10Z'
          }
        ]
      });
    });

    expect(screen.getByText('YouTube 公开 4K 风景')).toBeInTheDocument();
    expect(screen.getByText('X 敏感视频推文')).toBeInTheDocument();

    // Filter by X platform tab -> only X task shown
    const platformTablist = screen.getByRole('tablist', { name: '按平台分类' });
    fireEvent.click(within(platformTablist).getByRole('tab', { name: /X/ }));
    expect(screen.queryByText('YouTube 公开 4K 风景')).not.toBeInTheDocument();
    expect(screen.getByText('X 敏感视频推文')).toBeInTheDocument();

    // Click 「登录 X 并重试」 -> opens isolated X login window and auto-retries task
    fireEvent.click(screen.getByRole('button', { name: '登录 X 并重试' }));
    await waitFor(() => {
      expect(api.download.openLoginWindow).toHaveBeenCalledWith('x');
      expect(api.download.retry).toHaveBeenCalledWith('dl_x_1');
    });

    // Switch to YouTube tab and click 「导入素材库」 -> imports downloaded file into AssetDrawer
    fireEvent.click(within(platformTablist).getByRole('tab', { name: /YouTube/ }));
    fireEvent.click(screen.getByRole('button', { name: '导入素材库' }));
    await waitFor(() => {
      expect(api.media.importFiles).toHaveBeenCalledWith([
        '/tmp/Downloads/ffpgXui/YouTube/demo_yt.mp4'
      ]);
    });
  });

  it('renders Flighty-style downloading card with dot-matrix header, speed, ETA, byte progress, and action controls', async () => {
    const { api, emitDownloadProgress } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    await waitFor(() => {
      expect(useDownloadStore.getState().initialized).toBe(true);
    });

    const nav = screen.getByRole('navigation', { name: '主功能导航' });
    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));

    act(() => {
      emitDownloadProgress({
        tasks: [
          {
            id: 'dl_yt_live',
            platform: 'youtube',
            sourceUrl: 'https://www.youtube.com/watch?v=live1',
            normalizedUrl: 'https://www.youtube.com/watch?v=live1',
            title: 'Flighty Telemetry Demo 4K',
            author: 'VisualStudio',
            resolution: '2160p',
            qualityPreset: '2160p',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/YouTube',
            status: 'downloading',
            progress: 64,
            speedText: '14.2 MB/s',
            etaText: '00:24',
            downloadedBytes: 185_000_000,
            totalBytes: 289_000_000,
            usedAuth: false,
            createdAt: '2026-12-10T10:10:00Z',
            updatedAt: '2026-12-10T10:10:12Z'
          }
        ]
      });
    });

    const card = document.querySelector('[data-download-card="dl_yt_live"]') as HTMLElement;
    expect(card).toBeInTheDocument();
    expect(card).toHaveAttribute('data-download-status', 'downloading');

    // Dot-matrix SVG glyphs for platform & target resolution
    const matrixSvgs = card.querySelectorAll('svg[aria-hidden="true"]');
    const dotSvgs = Array.from(matrixSvgs).filter((svg) => svg.querySelectorAll('circle').length > 0);
    expect(dotSvgs.length).toBeGreaterThanOrEqual(2);

    expect(within(card).getByText('64%')).toBeInTheDocument();
    expect(within(card).getByText('64% · 剩 00:24')).toBeInTheDocument();
    expect(within(card).getByText('-00:24')).toBeInTheDocument();
    expect(within(card).getByText('SPEED 14.2 MB/S')).toBeInTheDocument();
    expect(card.textContent).toMatch(/176\s*MB\s*\/\s*276\s*MB/i);

    const pill64 = card.querySelector('.dl-progress-pill--downloading') as HTMLElement;
    expect(pill64).toHaveStyle({ width: '64%' });
    expect(card.querySelector('.dl-icon-glide')).toBeNull();

    // Test low progress (8%) true width & probing (0%) without indeterminate wobble
    act(() => {
      emitDownloadProgress({
        tasks: [
          {
            id: 'dl_yt_low',
            platform: 'youtube',
            sourceUrl: 'https://www.youtube.com/watch?v=low1',
            normalizedUrl: 'https://www.youtube.com/watch?v=low1',
            title: 'Low Progress Sample',
            resolution: '1080p',
            qualityPreset: '1080p',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/YouTube',
            status: 'downloading',
            progress: 8,
            speedText: '3.2 MB/s',
            etaText: '01:12',
            usedAuth: false,
            createdAt: '2026-12-10T10:11:00Z',
            updatedAt: '2026-12-10T10:11:04Z'
          },
          {
            id: 'dl_bili_probe',
            platform: 'bilibili',
            sourceUrl: 'https://www.bilibili.com/video/BV1xx411c7m9',
            normalizedUrl: 'https://www.bilibili.com/video/BV1xx411c7m9',
            title: 'Probing Stream Sample',
            qualityPreset: 'best',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/Bilibili',
            status: 'probing',
            progress: 0,
            usedAuth: false,
            createdAt: '2026-12-10T10:11:05Z',
            updatedAt: '2026-12-10T10:11:06Z'
          },
          {
            id: 'dl_yt_live',
            platform: 'youtube',
            sourceUrl: 'https://www.youtube.com/watch?v=live1',
            normalizedUrl: 'https://www.youtube.com/watch?v=live1',
            title: 'Flighty Telemetry Demo 4K',
            author: 'VisualStudio',
            resolution: '2160p',
            qualityPreset: '2160p',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/YouTube',
            status: 'downloading',
            progress: 64,
            speedText: '14.2 MB/s',
            etaText: '00:24',
            downloadedBytes: 185_000_000,
            totalBytes: 289_000_000,
            usedAuth: false,
            createdAt: '2026-12-10T10:10:00Z',
            updatedAt: '2026-12-10T10:10:12Z'
          }
        ]
      });
    });

    const lowCard = document.querySelector('[data-download-card="dl_yt_low"]') as HTMLElement;
    const pill8 = lowCard.querySelector('.dl-progress-pill--downloading') as HTMLElement;
    expect(pill8).toHaveStyle({ width: '8%', minWidth: '8px' });
    expect(within(lowCard).getByText('8%')).toBeInTheDocument();
    expect(within(lowCard).getByText('8% · 剩 01:12')).toBeInTheDocument();

    const probeCard = document.querySelector('[data-download-card="dl_bili_probe"]') as HTMLElement;
    expect(within(probeCard).getByText('0%')).toBeInTheDocument();
    expect(probeCard.querySelector('.dl-progress-pill--indeterminate')).toBeNull();
    expect(probeCard.querySelector('.dl-progress-pill--probing')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: '取消下载 Flighty Telemetry Demo 4K' }));
    await waitFor(() => {
      expect(api.download.cancel).toHaveBeenCalledWith('dl_yt_live');
    });

    // Transition to failed and verify Retry + Remove controls still work
    act(() => {
      emitDownloadProgress({
        tasks: [
          {
            id: 'dl_yt_live',
            platform: 'youtube',
            sourceUrl: 'https://www.youtube.com/watch?v=live1',
            normalizedUrl: 'https://www.youtube.com/watch?v=live1',
            title: 'Flighty Telemetry Demo 4K',
            resolution: '2160p',
            qualityPreset: '2160p',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/YouTube',
            status: 'failed',
            progress: 64,
            usedAuth: false,
            error: {
              code: 'NETWORK_TIMEOUT',
              message: '下载超时',
              suggestion: '请检查代理设置后重试',
              rawStderr: 'ERROR: timed out'
            },
            createdAt: '2026-12-10T10:10:00Z',
            updatedAt: '2026-12-10T10:10:20Z'
          }
        ]
      });
    });

    fireEvent.click(within(card).getByRole('button', { name: '重试' }));
    await waitFor(() => {
      expect(api.download.retry).toHaveBeenCalledWith('dl_yt_live');
    });
  });

  it('sets referrerPolicy="no-referrer" on DownloadTaskCard thumbnails, falls back on error, and recovers when local stream URL arrives', async () => {
    const { api, emitDownloadProgress } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    const nav = screen.getByRole('navigation', { name: '主功能导航' });
    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));

    act(() => {
      emitDownloadProgress({
        tasks: [
          {
            id: 'dl_xhs_broken',
            platform: 'xiaohongshu',
            sourceUrl: 'https://www.xiaohongshu.com/discovery/item/demo',
            normalizedUrl: 'https://www.xiaohongshu.com/discovery/item/demo',
            title: '小红书过期封面测试',
            qualityPreset: 'best',
            audioOnly: false,
            downloadSubtitles: false,
            thumbnailUrl: 'http://sns-webpic-qc.xhscdn.com/expired/thumb.jpg',
            outputDir: '/tmp/Downloads/ffpgXui/Xiaohongshu',
            status: 'completed',
            progress: 100,
            usedAuth: false,
            createdAt: '2026-12-10T12:00:00Z',
            updatedAt: '2026-12-10T12:01:00Z'
          }
        ]
      });
    });

    const card = screen
      .getByRole('heading', { name: '小红书过期封面测试' })
      .closest('article')!;
    const img = within(card).getByAltText('小红书过期封面测试');
    expect(img).toHaveAttribute('referrerPolicy', 'no-referrer');

    // Simulate expired remote CDN 403 -> hides broken <img> and displays fallback platform label
    fireEvent.error(img);
    expect(within(card).queryByAltText('小红书过期封面测试')).not.toBeInTheDocument();
    expect(within(card).getAllByText('小红书')).toHaveLength(2);

    // When backend self-heal finishes and emits local RangeMediaServer URL, card recovers <img>
    act(() => {
      emitDownloadProgress({
        tasks: [
          {
            id: 'dl_xhs_broken',
            platform: 'xiaohongshu',
            sourceUrl: 'https://www.xiaohongshu.com/discovery/item/demo',
            normalizedUrl: 'https://www.xiaohongshu.com/discovery/item/demo',
            title: '小红书过期封面测试',
            qualityPreset: 'best',
            audioOnly: false,
            downloadSubtitles: false,
            thumbnailPath: '/tmp/cache/thumbnails/downloads/task_dl_xhs_broken_frame.jpg',
            thumbnailUrl: 'http://127.0.0.1:45678/stream/recovered?token=demo',
            outputDir: '/tmp/Downloads/ffpgXui/Xiaohongshu',
            status: 'completed',
            progress: 100,
            usedAuth: false,
            createdAt: '2026-12-10T12:00:00Z',
            updatedAt: '2026-12-10T12:02:00Z'
          }
        ]
      });
    });

    const recoveredImg = within(card).getByAltText('小红书过期封面测试');
    expect(recoveredImg).toHaveAttribute(
      'src',
      'http://127.0.0.1:45678/stream/recovered?token=demo'
    );
  });

  it('detects Douyin share text, TikTok, and generic PornHub URLs live and renders site-specific card badges & cookie-only auth controls', async () => {
    const { api, emitDownloadProgress } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    const nav = screen.getByRole('navigation', { name: '主功能导航' });
    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));

    const input = screen.getByLabelText('视频链接输入框');
    fireEvent.change(input, {
      target: {
        value: [
          '3.89 复制打开抖音 https://v.douyin.com/iRNB56K/复制此链接',
          'https://vm.tiktok.com/ZM6abc123/',
          'https://www.pornhub.com/view_video.php?viewkey=ph64000001'
        ].join('\n')
      }
    });

    expect(screen.getByRole('button', { name: '批量下载 (3)' })).toBeInTheDocument();
    expect(screen.getByText('已识别：').parentElement).toHaveTextContent('抖音');
    expect(screen.getByText('已识别：').parentElement).toHaveTextContent('TikTok');
    expect(screen.getByText('已识别：').parentElement).toHaveTextContent('PornHub');

    act(() => {
      emitDownloadProgress({
        tasks: [
          {
            id: 'dl_ph_done',
            platform: 'other',
            siteName: 'PornHub',
            sourceUrl: 'https://www.pornhub.com/view_video.php?viewkey=ph64000001',
            normalizedUrl: 'https://www.pornhub.com/view_video.php?viewkey=ph64000001',
            title: 'PornHub Demo Clip',
            qualityPreset: 'best',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/PornHub',
            status: 'completed',
            progress: 100,
            usedAuth: false,
            createdAt: '2026-12-12T10:00:00Z',
            updatedAt: '2026-12-12T10:01:00Z'
          },
          {
            id: 'dl_ph_auth',
            platform: 'other',
            siteName: 'PornHub',
            sourceUrl: 'https://www.pornhub.com/view_video.php?viewkey=ph64000002',
            normalizedUrl: 'https://www.pornhub.com/view_video.php?viewkey=ph64000002',
            title: 'PornHub Cookie Required Clip',
            qualityPreset: 'best',
            audioOnly: false,
            downloadSubtitles: false,
            outputDir: '/tmp/Downloads/ffpgXui/PornHub',
            status: 'auth_required',
            progress: 0,
            usedAuth: false,
            error: {
              code: 'DOWNLOAD_AUTH_REQUIRED',
              message: 'PornHub 该内容需要登录 Cookie 才能下载',
              suggestion: '请点击导入 cookies.txt'
            },
            createdAt: '2026-12-12T10:02:00Z',
            updatedAt: '2026-12-12T10:02:10Z'
          }
        ]
      });
    });

    const doneCard = document.querySelector('[data-download-card="dl_ph_done"]') as HTMLElement;
    expect(within(doneCard).getByText('SAVED · PORNHUB')).toBeInTheDocument();

    const authCard = document.querySelector('[data-download-card="dl_ph_auth"]') as HTMLElement;
    expect(within(authCard).queryByRole('button', { name: /登录.*并重试/ })).not.toBeInTheDocument();
    expect(within(authCard).getByRole('button', { name: '导入 cookies.txt' })).toBeInTheDocument();
    expect(within(authCard).getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('renders 0.5-second precision timeline ruler ticks at default zoom', async () => {
    const { api } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    const ruler = screen.getByRole('slider', { name: '时间标尺' });
    for (const label of ['00:00:00', '00:00:50', '00:01:00', '00:01:50', '00:02:00']) {
      expect(within(ruler).getByText(label)).toBeInTheDocument();
    }
  });

  it('supports entering start/end times above timeline to trim selected clip and rejects invalid input', async () => {
    const sample = makeMedia();
    const { api } = createMockWindowApi([sample]);
    window.ffpgx = api;

    render(<App />);

    const startInput = screen.getByLabelText('剪切开始时间') as HTMLInputElement;
    const endInput = screen.getByLabelText('剪切结束时间') as HTMLInputElement;
    const trimBtn = screen.getByRole('button', { name: '按输入时间剪切' });

    expect(startInput).toBeDisabled();
    expect(endInput).toBeDisabled();
    expect(trimBtn).toBeDisabled();

    // Import sample video (auto-added and selected on timeline)
    fireEvent.click(screen.getByRole('button', { name: /导入素材/ }));
    await waitFor(() => {
      expect(startInput).not.toBeDisabled();
    });

    expect(startInput.value).toBe('00:00:00');
    expect(endInput.value).toBe('00:04:00');

    // Trim via button click
    fireEvent.change(startInput, { target: { value: '00:00:50' } });
    fireEvent.change(endInput, { target: { value: '00:02:50' } });
    fireEvent.click(trimBtn);

    let vClip = useWorkspaceStore.getState().timeline.tracks[0]!.clips[0]!;
    expect(vClip.sourceInSec).toBe(0.5);
    expect(vClip.sourceOutSec).toBe(2.5);
    expect(startInput.value).toBe('00:00:50');
    expect(endInput.value).toBe('00:02:50');

    // Trim via pressing Enter in endInput
    fireEvent.change(endInput, { target: { value: '00:03:00' } });
    fireEvent.keyDown(endInput, { key: 'Enter' });

    vClip = useWorkspaceStore.getState().timeline.tracks[0]!.clips[0]!;
    expect(vClip.sourceInSec).toBe(0.5);
    expect(vClip.sourceOutSec).toBe(3);

    // Invalid input shows error toast without altering clip bounds
    fireEvent.change(startInput, { target: { value: 'invalid-time' } });
    fireEvent.click(trimBtn);

    await waitFor(() => {
      expect(screen.getByText('时间格式无效')).toBeInTheDocument();
    });
    vClip = useWorkspaceStore.getState().timeline.tracks[0]!.clips[0]!;
    expect(vClip.sourceInSec).toBe(0.5);
    expect(vClip.sourceOutSec).toBe(3);
  });

  it('triggers CanvasHub View Transition water-ripple animation on theme switch and defers nativeTheme sync until completion', async () => {
    const { api } = createMockWindowApi([]);
    window.ffpgx = api;

    let resolveReady!: () => void;
    let resolveFinished!: () => void;
    const ready = new Promise<void>((r) => {
      resolveReady = r;
    });
    const finished = new Promise<void>((r) => {
      resolveFinished = r;
    });

    const docAny = document as unknown as { startViewTransition?: unknown };
    const origStartViewTransition = docAny.startViewTransition;
    const origAnimate = document.documentElement.animate;
    const origMatchMedia = window.matchMedia;

    const pauseMock = vi.fn();
    const cancelMock = vi.fn();
    const animateMock = vi.fn().mockReturnValue({
      currentTime: 0,
      pause: pauseMock,
      cancel: cancelMock,
      finished
    });
    const startViewTransitionMock = vi.fn((cb: () => void) => {
      cb();
      return { ready, finished, skipTransition: vi.fn() };
    });

    docAny.startViewTransition = startViewTransitionMock;
    document.documentElement.animate = animateMock;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }));

    try {
      render(<App />);
      vi.useFakeTimers();

      const darkBtn = screen.getByRole('radio', { name: '夜间模式' });
      fireEvent.click(darkBtn, { clientX: 48, clientY: 850 });

      expect(startViewTransitionMock).toHaveBeenCalledTimes(1);
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(document.documentElement.dataset.themeRipple).toBe('snapshot');
      expect(document.documentElement.dataset.themeTransitioning).toBe('true');

      const edgeCanvas = document.querySelector('canvas.theme-ripple-edge') as HTMLCanvasElement | null;
      expect(edgeCanvas).toBeInTheDocument();
      expect(edgeCanvas?.dataset.from).toBe('light');
      expect(edgeCanvas?.style.viewTransitionName).toBe('theme-ripple-edge');
      expect(api.app.setNativeTheme).not.toHaveBeenCalled();

      await act(async () => {
        resolveReady();
        for (let i = 0; i < 6; i += 1) {
          await Promise.resolve();
        }
      });

      expect(animateMock).toHaveBeenCalledWith(
        [{ opacity: 1 }, { opacity: 1 }],
        expect.objectContaining({
          duration: 2000,
          pseudoElement: '::view-transition-group(root)'
        })
      );

      const clipCall = animateMock.mock.calls.find(
        (call) => (call[1] as KeyframeAnimationOptions)?.pseudoElement === '::view-transition-new(root)'
      );
      expect(clipCall).toBeDefined();
      const clipKeyframes = clipCall![0] as Array<{ clipPath: string }>;
      expect(clipKeyframes).toHaveLength(61);
      for (const frame of clipKeyframes) {
        expect(frame.clipPath).toMatch(/^path\("M.+Q.+Z"\)$/);
      }
      expect(clipCall![1]).toEqual(
        expect.objectContaining({
          duration: 1400,
          fill: 'both',
          pseudoElement: '::view-transition-new(root)'
        })
      );
      expect(pauseMock).toHaveBeenCalledTimes(1);

      resolveFinished();
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
      }

      // Staggered Frame T: View Transition edge & snapshot attribute unmount immediately,
      // while themeTransitioning & nativeTheme sync defer to Frame T+1.
      expect(document.documentElement.dataset.themeRipple).toBeUndefined();
      expect(document.querySelectorAll('.theme-ripple-edge')).toHaveLength(0);
      expect(document.documentElement.dataset.themeTransitioning).toBe('true');
      expect(api.app.setNativeTheme).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(25);
      });

      expect(document.documentElement.dataset.themeTransitioning).toBeUndefined();
      expect(api.app.setNativeTheme).toHaveBeenCalledWith('dark');
    } finally {
      cancelThemeTransition();
      vi.useRealTimers();
      docAny.startViewTransition = origStartViewTransition;
      document.documentElement.animate = origAnimate;
      window.matchMedia = origMatchMedia;
    }
  });

  it('displays hot-update badge in TopBar, downloads update in SettingsModal, and triggers restart to apply', async () => {
    const { api, emitUpdateStatus } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    await waitFor(() => {
      expect(api.updater.getStatus).toHaveBeenCalledTimes(1);
    });

    // Emit available hot update -> TopBar displays orange update pill
    act(() => {
      emitUpdateStatus({
        phase: 'available',
        currentVersion: '0.1.0',
        shellVersion: '0.1.0',
        isHotLoaded: false,
        availableVersion: '0.2.0',
        minShellVersion: '0.1.2',
        bundleSizeBytes: 512 * 1024,
        releaseNotes: '修复下载封面与新增快捷键'
      });
    });

    const topUpdateBtn = await screen.findByRole('button', { name: '新版本 v0.2.0' });
    fireEvent.click(topUpdateBtn);

    // Clicking opens SettingsModal showing hot-update action
    const downloadUpdateBtn = await screen.findByRole('button', { name: '立即热更新' });
    expect(screen.getByText(/修复下载封面与新增快捷键/)).toBeInTheDocument();
    fireEvent.click(downloadUpdateBtn);

    await waitFor(() => {
      expect(api.updater.download).toHaveBeenCalledTimes(1);
    });

    const restartBtn = await screen.findByRole('button', { name: '立即重启生效' });
    fireEvent.click(restartBtn);
    await waitFor(() => {
      expect(api.updater.restartToApply).toHaveBeenCalledTimes(1);
    });
  });

  it('renders the full appVersion dynamically in LeftIconRail instead of static V1', async () => {
    const { api } = createMockWindowApi([]);
    api.app.getVersion = vi.fn().mockResolvedValue('0.1.4');
    window.ffpgx = api;

    render(<App />);

    const nav = screen.getByRole('navigation', { name: '主功能导航' });
    await waitFor(() => {
      expect(within(nav).getByTestId('sidebar-app-version')).toHaveTextContent('v0.1.4');
    });
    expect(within(nav).getByTestId('sidebar-app-version')).toHaveAttribute(
      'title',
      'ffpgXui v0.1.4'
    );
    expect(within(nav).queryByText('V1')).not.toBeInTheDocument();
  });

  it('prompts to bookmark an unbookmarked site after download completes and groups saved pages into tactile folder pockets', async () => {
    const { api, emitDownloadProgress } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);
    const nav = screen.getByRole('navigation', { name: '主功能导航' });
    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));

    const completedVimeoTask: DownloadTaskRecord = {
      id: 'dl_vimeo_1',
      platform: 'other',
      siteName: 'Vimeo',
      sourceUrl: 'https://vimeo.com/987654321',
      normalizedUrl: 'https://vimeo.com/987654321',
      title: 'Iceland Drone Reel',
      author: 'StudioNorth',
      durationSec: 214,
      resolution: '4K',
      qualityPreset: 'best',
      audioOnly: false,
      downloadSubtitles: false,
      outputDir: '/tmp/Downloads/ffpgXui/Vimeo',
      outputPath: '/tmp/Downloads/ffpgXui/Vimeo/Iceland.mp4',
      status: 'completed',
      progress: 100,
      usedAuth: false,
      createdAt: '2026-12-28T10:00:00Z',
      updatedAt: '2026-12-28T10:01:00Z',
      completedAt: '2026-12-28T10:01:00Z'
    };

    act(() => {
      emitDownloadProgress({
        tasks: [completedVimeoTask],
        updatedTask: completedVimeoTask
      });
    });

    const promptBanner = await screen.findByRole('region', { name: '下载完成站点收藏提示' });
    expect(promptBanner).toHaveTextContent('Vimeo');

    fireEvent.click(within(promptBanner).getByRole('button', { name: '加入站点收藏' }));

    await waitFor(() => {
      expect(api.download.addBookmark).toHaveBeenCalledWith(
        expect.objectContaining({
          rawInput: 'https://vimeo.com/987654321',
          title: 'Iceland Drone Reel',
          author: 'StudioNorth'
        })
      );
    });

    // Switch to Site Bookmarks -> State 1 5-column folder pocket overview
    fireEvent.click(screen.getByRole('button', { name: /站点收藏/ }));
    const folderGrid = await screen.findByTestId('site-folders-grid');
    expect(folderGrid.className).toContain('lg:grid-cols-5');
    expect(within(folderGrid).getByText('Vimeo')).toBeInTheDocument();
    expect(within(folderGrid).getByText('vimeo.com · 1 个')).toBeInTheDocument();

    // Verify seamless dual-layer SVG folder geometry & centered 1-item fan with backing sheets
    const vimeoFolder = folderGrid.querySelector('[data-site-folder="vimeo.com"]') as HTMLElement;
    expect(vimeoFolder).not.toBeNull();
    expect(within(vimeoFolder).getByTestId('folder-back-svg').querySelectorAll('path').length).toBe(1);
    expect(within(vimeoFolder).getByTestId('folder-front-svg').querySelectorAll('path').length).toBe(2);
    const fanContainer = within(vimeoFolder).getByTestId('folder-preview-fan');
    const primaryCards = fanContainer.querySelectorAll('[data-preview-kind="card"]');
    const backingSheets = fanContainer.querySelectorAll('[data-preview-kind="backing"]');
    expect(primaryCards.length).toBe(1);
    expect(backingSheets.length).toBe(2);
    expect((primaryCards[0] as HTMLElement).style.left).toBe('28%');

    // Verify action menu elevates stacking context & renames cleanly
    fireEvent.click(within(vimeoFolder).getByRole('button', { name: '更多操作 Vimeo' }));
    expect(vimeoFolder.className).toContain('z-30');
    fireEvent.click(within(vimeoFolder).getByRole('button', { name: '重命名文件夹' }));
    const renameInput = within(vimeoFolder).getByLabelText('编辑站点文件夹名称');
    fireEvent.change(renameInput, { target: { value: 'Vimeo 精选' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });
    await waitFor(() => {
      expect(api.download.renameBookmarkFolder).toHaveBeenCalledWith({
        siteKey: 'vimeo.com',
        siteName: 'Vimeo 精选',
        color: undefined
      });
    });
  });

  it('expands a site folder into the 3-column 4-cards-per-row layout and opens pages in the built-in browser with one-click download', async () => {
    const { api, seedBookmarks } = createMockWindowApi([]);
    seedBookmarks([
      {
        siteKey: 'bilibili.com',
        siteName: '哔哩哔哩',
        domain: 'bilibili.com',
        homeUrl: 'https://www.bilibili.com/',
        platform: 'bilibili',
        color: '#FB7299',
        badgeText: 'BILI',
        createdAt: '2026-12-28T09:00:00Z',
        updatedAt: '2026-12-28T10:00:00Z',
        pages: [
          {
            id: 'bm_b1',
            url: 'https://www.bilibili.com/video/BV1xx411c7m9',
            normalizedUrl: 'https://www.bilibili.com/video/BV1xx411c7m9',
            title: 'FFmpeg VideoToolbox 硬编调优实战',
            author: '技术飓风',
            durationSec: 510,
            resolution: '1080P',
            createdAt: '2026-12-28T10:00:00Z',
            updatedAt: '2026-12-28T10:00:00Z'
          },
          {
            id: 'bm_b2',
            url: 'https://www.bilibili.com/video/BV1yy411c7m2',
            normalizedUrl: 'https://www.bilibili.com/video/BV1yy411c7m2',
            title: '4K 60fps 胶片调色样片',
            author: '影视工坊',
            durationSec: 258,
            resolution: '4K',
            createdAt: '2026-12-27T10:00:00Z',
            updatedAt: '2026-12-27T10:00:00Z'
          }
        ]
      },
      {
        siteKey: 'pornhub.com',
        siteName: 'PornHub',
        domain: 'pornhub.com',
        homeUrl: 'https://www.pornhub.com/',
        platform: 'other',
        color: '#EA580C',
        badgeText: 'PHUB',
        createdAt: '2026-12-28T08:00:00Z',
        updatedAt: '2026-12-28T08:00:00Z',
        pages: [
          {
            id: 'bm_p1',
            url: 'https://www.pornhub.com/view_video.php?viewkey=ph99',
            normalizedUrl: 'https://www.pornhub.com/view_video.php?viewkey=ph99',
            title: 'PH Sample Page',
            createdAt: '2026-12-28T08:00:00Z',
            updatedAt: '2026-12-28T08:00:00Z'
          }
        ]
      }
    ]);
    window.ffpgx = api;

    render(<App />);
    const nav = screen.getByRole('navigation', { name: '主功能导航' });
    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));

    // Verify Online Download expands submenu (下载队列 / 站点收藏 / 内置浏览) directly under 在线下载
    const downloadSubNav = within(nav).getByRole('group', { name: '在线下载子视图' });
    expect(within(downloadSubNav).getByRole('button', { name: '下载队列' })).toBeInTheDocument();
    expect(within(downloadSubNav).getByRole('button', { name: '站点收藏' })).toBeInTheDocument();
    expect(within(downloadSubNav).getByRole('button', { name: '内置浏览' })).toBeInTheDocument();

    fireEvent.click(within(downloadSubNav).getByRole('button', { name: '站点收藏' }));

    // State 1: Click 哔哩哔哩 folder pocket -> enters State 2 3-column layout
    const biliFolderBtn = await screen.findByRole('button', { name: /打开站点文件夹 哔哩哔哩/ });
    fireEvent.click(biliFolderBtn);

    const middleSidebar = await screen.findByRole('complementary', { name: '站点收藏文件夹列表' });
    expect(within(middleSidebar).getByText('哔哩哔哩')).toBeInTheDocument();
    expect(within(middleSidebar).getByText('PornHub')).toBeInTheDocument();
    expect(within(middleSidebar).getAllByTestId('mini-folder-svg').length).toBeGreaterThanOrEqual(2);

    const pagesGrid = screen.getByTestId('folder-pages-grid');
    expect(pagesGrid.className).toContain('lg:grid-cols-4');
    expect(within(pagesGrid).getByText('FFmpeg VideoToolbox 硬编调优实战')).toBeInTheDocument();
    expect(within(pagesGrid).getByText('4K 60fps 胶片调色样片')).toBeInTheDocument();

    // Switch folder directly from the middle column drawer
    fireEvent.click(within(middleSidebar).getByRole('button', { name: /PornHub/ }));
    expect(screen.getByText('PH Sample Page')).toBeInTheDocument();

    // Click "内置浏览" on card -> opens full-width 2-column built-in WebContentsView browser (no middle folder drawer)
    const phCard = document.querySelector('[data-bookmark-card="bm_p1"]') as HTMLElement;
    fireEvent.click(within(phCard).getByRole('button', { name: '内置浏览' }));

    await waitFor(() => {
      expect(api.download.openBrowser).toHaveBeenCalledWith(
        'https://www.pornhub.com/view_video.php?viewkey=ph99'
      );
    });

    const browserWorkspace = await screen.findByLabelText('内置浏览器工作区');
    expect(within(browserWorkspace).getByTestId('inline-browser-viewport')).toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: '站点收藏文件夹列表' })
    ).not.toBeInTheDocument();
    const browserSubBtn = within(downloadSubNav).getByRole('button', { name: '内置浏览' });
    expect(browserSubBtn.className).toContain('whitespace-nowrap');
    expect(within(browserSubBtn).getByTestId('browser-active-bar')).toBeInTheDocument();

    // One-click bookmark & download current browser page
    fireEvent.click(within(browserWorkspace).getByRole('button', { name: /下载当前页视频/ }));
    await waitFor(() => {
      expect(api.download.start).toHaveBeenCalledWith(
        expect.objectContaining({
          rawInput: 'https://www.pornhub.com/view_video.php?viewkey=ph99'
        })
      );
    });

    // Return back to bookmarks (State 2) & click left submenu 「站点收藏」 again to return to State 1 overview
    fireEvent.click(within(browserWorkspace).getByRole('button', { name: '返回收藏' }));
    expect(await screen.findByRole('complementary', { name: '站点收藏文件夹列表' })).toBeInTheDocument();
    fireEvent.click(within(downloadSubNav).getByRole('button', { name: '站点收藏' }));
    expect(await screen.findByTestId('site-folders-grid')).toBeInTheDocument();

    // Closing browser removes the green underline indicator bar
    fireEvent.click(within(downloadSubNav).getByRole('button', { name: '内置浏览' }));
    const browserAgain = await screen.findByLabelText('内置浏览器工作区');
    fireEvent.click(within(browserAgain).getByRole('button', { name: '关闭内置浏览器' }));
    await waitFor(() => {
      expect(within(downloadSubNav).queryByTestId('browser-active-bar')).not.toBeInTheDocument();
    });
  });

  it('replaces archive subtitle text with a circular ? button that opens the 1,700+ sites modal and jumps into the built-in browser', async () => {
    expect(SUPPORTED_SITES.length).toBeGreaterThanOrEqual(1700);
    const seenIds = new Set<string>();
    for (const site of SUPPORTED_SITES) {
      expect(seenIds.has(site.id.toLowerCase())).toBe(false);
      seenIds.add(site.id.toLowerCase());
      const parsed = new URL(site.url);
      expect(parsed.protocol).toBe('https:');
      expect(parsed.hostname).toContain('.');
    }

    const { api } = createMockWindowApi([]);
    window.ffpgx = api;

    render(<App />);

    const nav = await screen.findByRole('navigation', { name: '主功能导航' });
    fireEvent.click(within(nav).getByRole('button', { name: '在线下载' }));

    const workspace = await screen.findByLabelText('在线视频下载工作区');
    expect(
      within(workspace).getByText('支持 6 大核心平台及 PornHub / XVideos / XHamster 等 1,700+ 站点')
    ).toBeInTheDocument();
    expect(within(workspace).queryByText(/按平台\/站点名自动建子目录归档/)).not.toBeInTheDocument();

    const helpBadge = within(workspace).getByRole('button', {
      name: '查看支持的 1,700+ 站点地址'
    });
    expect(helpBadge).toHaveTextContent('?');
    expect(helpBadge.className).toContain('rounded-full');

    // Open the 1,700+ supported sites directory modal
    fireEvent.click(helpBadge);
    const modal = await screen.findByRole('dialog', { name: '支持的 1,700+ 站点地址列表' });
    expect(within(modal).getByText(/共 1,7\d{2} 个站点解析器/)).toBeInTheDocument();

    // Search PornHub and verify real URL (plus unique-domain filter toggle)
    const searchInput = within(modal).getByLabelText('搜索支持站点');
    fireEvent.change(searchInput, { target: { value: 'pornhub' } });
    expect(within(modal).getAllByText('https://www.pornhub.com').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(within(modal).getByRole('button', { name: '仅看独立主站' }));
    expect(within(modal).getByText('https://www.pornhub.com')).toBeInTheDocument();
    fireEvent.click(within(modal).getByRole('button', { name: '仅看独立主站' }));

    // Search 10play and click to open directly in built-in browser
    fireEvent.change(searchInput, { target: { value: '10play' } });
    const tenPlayUrl = within(modal).getAllByText('https://10.com.au')[0]!;
    fireEvent.click(tenPlayUrl);

    await waitFor(() => {
      expect(api.download.openBrowser).toHaveBeenCalledWith('https://10.com.au');
    });
    expect(
      screen.queryByRole('dialog', { name: '支持的 1,700+ 站点地址列表' })
    ).not.toBeInTheDocument();

    const browserWorkspace = await screen.findByLabelText('内置浏览器工作区');
    const backBtn = within(browserWorkspace).getByRole('button', { name: '返回下载' });
    fireEvent.click(backBtn);

    expect(await screen.findByRole('heading', { name: '在线视频下载' })).toBeInTheDocument();
  });
});
