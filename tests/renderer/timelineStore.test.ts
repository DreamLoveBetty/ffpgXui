import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, type BatchTaskState, type MediaInfo, type Preset, type ProjectFileV1 } from '@shared/types';
import { JobSpecSchema } from '@shared/schemas';
import {
  createInitialSubtitlePreviewState,
  useWorkspaceStore
} from '@renderer/stores/useWorkspaceStore';
import {
  extractDroppedFilePaths,
  formatBitrate,
  formatBytes,
  formatCentisecondTimecode,
  formatTimecode,
  getRevealInFolderLabel,
  parseTimecodeInput
} from '@renderer/utils/formatters';
import {
  buildAudioProcessJobSpec,
  buildBatchConvertSpecs,
  buildBatchEditSpecs,
  buildFormatConvertJobSpec,
  buildFrameExtractJobSpec,
  buildGifJobSpec,
  buildSubtitleJobSpec,
  buildTargetSizeJobSpec,
  buildVideoEditJobSpec,
  collectProtectedSources,
  estimateTargetSizeBitrates,
  FALLBACK_FORMAT_PRESETS,
  parseExtraArgs,
  suggestOutputPath
} from '@renderer/utils/jobSpecBuilder';

function createSampleMedia(overrides: Partial<MediaInfo> = {}): MediaInfo {
  return {
    id: 'media_1',
    filePath: '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
    fileName: 'sample_1080p.mp4',
    extension: 'mp4',
    mediaKind: 'video',
    format: {
      formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
      formatLongName: 'QuickTime / MOV',
      durationSec: 12,
      sizeBytes: 7_200_000,
      bitRate: 4_800_000,
      nbStreams: 2,
      tags: {}
    },
    streams: [
      {
        index: 0,
        codecType: 'video',
        codecName: 'h264',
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
      bitRateBps: 4_800_000,
      durationSec: 12,
      sizeBytes: 7_200_000,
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
    streamUrl: 'http://127.0.0.1:41234/stream?token=abc',
    rawFfprobe: { format: {}, streams: [] },
    probedAt: '2026-12-09T12:00:00Z',
    ...overrides
  };
}

function resetStore(): void {
  useWorkspaceStore.setState({
    activeModule: 'video-edit',
    lastBatchMode: 'batch-convert',
    inspectorTab: 'video',
    assets: [],
    selectedAssetId: null,
    assetThumbnails: {},
    assetWaveforms: {},
    proxyStates: {},
    activeJob: null,
    isSubmittingJob: false,
    settings: { ...DEFAULT_APP_SETTINGS },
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
    },
    playback: {
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: 0,
      volume: 1,
      muted: false
    },
    subtitlePreview: createInitialSubtitlePreviewState(),
    seekRequest: null
  });
}

describe('useWorkspaceStore, formatters & jobSpecBuilder', () => {
  beforeEach(() => {
    resetStore();
  });

  it('formats timecode, bytes and bitrate cleanly', () => {
    expect(formatTimecode(65)).toBe('01:05');
    expect(formatTimecode(3.8, true)).toBe('00:03.8');
    expect(formatTimecode(3661)).toBe('01:01:01');
    expect(formatBytes(7_200_000)).toBe('6.9 MB');
    expect(formatBitrate(4_800_000)).toBe('4.80 Mbps');
    expect(formatBitrate(320_000)).toBe('320 kbps');
    expect(getRevealInFolderLabel('darwin', 'show')).toBe('在访达中显示');
    expect(getRevealInFolderLabel('darwin', 'locate')).toBe('在访达中定位');
    expect(getRevealInFolderLabel('win32', 'show')).toBe('在资源管理器中显示');
    expect(getRevealInFolderLabel('win32', 'locate')).toBe('在资源管理器中定位');
  });

  it('adds video to V1+A1, supports split, duplicate, trim, reorder and delete with V1 repacking', () => {
    const store = useWorkspaceStore.getState();
    const video = createSampleMedia();
    store.addMediaToTimeline(video, 'v1');

    let state = useWorkspaceStore.getState();
    expect(state.timeline.tracks[0].clips).toHaveLength(1);
    expect(state.timeline.tracks[1].clips).toHaveLength(1);
    expect(state.timeline.durationSec).toBe(12);

    const clipId = state.timeline.tracks[0].clips[0].id;
    state.selectClip(clipId);
    state.setPlayhead(5);
    state.splitSelectedClipAtPlayhead();

    state = useWorkspaceStore.getState();
    expect(state.timeline.tracks[0].clips).toHaveLength(2);
    expect(state.timeline.tracks[0].clips[0].sourceOutSec).toBe(5);
    expect(state.timeline.tracks[0].clips[1].sourceInSec).toBe(5);

    // Reorder second clip to left -> sequential packing preserves contiguous timeline
    state.moveSelectedClip('left');
    state = useWorkspaceStore.getState();
    expect(state.timeline.tracks[0].clips[0].sourceInSec).toBe(5);
    expect(state.timeline.tracks[0].clips[0].timelineStartSec).toBe(0);
    expect(state.timeline.tracks[0].clips[1].sourceInSec).toBe(0);
    expect(state.timeline.tracks[0].clips[1].timelineStartSec).toBe(7);

    state.duplicateSelectedClip();
    state = useWorkspaceStore.getState();
    expect(state.timeline.tracks[0].clips).toHaveLength(3);
    expect(state.timeline.durationSec).toBe(19);

    const clonedId = state.timeline.selectedClipId!;
    state.trimClipEdge(clonedId, 'end', -2);
    state = useWorkspaceStore.getState();
    expect(state.timeline.durationSec).toBe(17);

    state.deleteSelectedClip();
    state = useWorkspaceStore.getState();
    expect(state.timeline.tracks[0].clips).toHaveLength(2);
  });

  it('supports independent A2 BGM offset dragging and track muting', () => {
    const store = useWorkspaceStore.getState();
    const bgm = createSampleMedia({
      id: 'bgm_1',
      filePath: '/tmp/ffpgxui-fixtures/bgm.mp3',
      fileName: 'bgm.mp3',
      mediaKind: 'audio',
      summary: {
        container: 'mp3',
        videoCodec: '',
        resolution: '',
        width: 0,
        height: 0,
        fps: 0,
        audioCodec: 'mp3',
        audioChannels: 2,
        sampleRate: 44100,
        bitRateBps: 192_000,
        durationSec: 5,
        sizeBytes: 120_000,
        hasVideo: false,
        hasAudio: true,
        subtitleCount: 0
      }
    });

    store.addMediaToTimeline(bgm, 'a2');
    const bgmClipId = useWorkspaceStore.getState().timeline.tracks[2].clips[0].id;
    store.moveClipTimelineStart(bgmClipId, 2.5);
    store.toggleTrackMute('a2');

    const a2 = useWorkspaceStore.getState().timeline.tracks[2];
    expect(a2.clips[0].timelineStartSec).toBe(2.5);
    expect(a2.muted).toBe(true);
    expect(useWorkspaceStore.getState().timeline.durationSec).toBe(7.5);
  });

  it('keeps uniform scale synced and allows independent X/Y scaling when disabled', () => {
    const store = useWorkspaceStore.getState();
    store.addMediaToTimeline(createSampleMedia(), 'v1');
    const clipId = useWorkspaceStore.getState().timeline.selectedClipId!;

    store.updateClipTransform(clipId, { scale: 1.5 });
    let clip = useWorkspaceStore.getState().timeline.tracks[0].clips[0];
    expect(clip.transform?.scaleX).toBe(1.5);
    expect(clip.transform?.scaleY).toBe(1.5);

    store.updateClipTransform(clipId, { uniformScale: false, scaleX: 1.2, scaleY: 0.8 });
    clip = useWorkspaceStore.getState().timeline.tracks[0].clips[0];
    expect(clip.transform?.uniformScale).toBe(false);
    expect(clip.transform?.scaleX).toBe(1.2);
    expect(clip.transform?.scaleY).toBe(0.8);
  });

  it('builds schema-valid JobSpec for video-edit & format-convert with protected sources', () => {
    const video = createSampleMedia();
    const bgm = createSampleMedia({
      id: 'bgm_1',
      filePath: '/tmp/ffpgxui-fixtures/bgm.mp3',
      fileName: 'bgm.mp3',
      mediaKind: 'audio'
    });
    useWorkspaceStore.setState({ assets: [video, bgm] });
    useWorkspaceStore.getState().addMediaToTimeline(video, 'v1');
    useWorkspaceStore.getState().addMediaToTimeline(bgm, 'a2');

    const clipId = useWorkspaceStore.getState().timeline.tracks[0].clips[0].id;
    useWorkspaceStore.getState().updateClipWatermark(clipId, {
      enabled: true,
      type: 'image',
      imagePath: '/tmp/logo.png'
    });

    const timeline = useWorkspaceStore.getState().timeline;
    const protectedSources = collectProtectedSources(timeline, [video, bgm], video);
    expect(protectedSources.inputPaths).toContain('/tmp/ffpgxui-fixtures/sample_1080p.mp4');
    expect(protectedSources.inputPaths).toContain('/tmp/ffpgxui-fixtures/bgm.mp3');
    expect(protectedSources.extraSourcePaths).toContain('/tmp/logo.png');

    const outPath = suggestOutputPath({
      primaryFilePath: video.filePath,
      defaultOutputDir: null,
      container: 'mp4',
      suffix: '已处理'
    });
    expect(outPath).toBe('/tmp/ffpgxui-fixtures/sample_1080p_已处理.mp4');

    const editSpec = buildVideoEditJobSpec({
      timeline,
      assets: [video, bgm],
      outputPath: outPath,
      container: 'mp4',
      videoCodec: 'auto',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 20,
      preferHardwareAccel: true
    });
    expect(JobSpecSchema.safeParse(editSpec).success).toBe(true);
    expect(editSpec.mediaSources?.media_1?.filePath).toBe('/tmp/ffpgxui-fixtures/sample_1080p.mp4');

    const convertSpec = buildFormatConvertJobSpec({
      sourceAsset: video,
      assets: [video, bgm],
      outputPath: '/tmp/out/douyin.mp4',
      presetId: 'preset-douyin-vertical',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      qualityMode: 'crf',
      crf: 20,
      videoBitrateKbps: 6000,
      width: 1080,
      height: 1920,
      fps: 60,
      preferHardwareAccel: true,
      trimEnabled: true,
      trimStartSec: 1,
      trimEndSec: 3.5
    });
    expect(JobSpecSchema.safeParse(convertSpec).success).toBe(true);
    expect(convertSpec.trimStartSec).toBe(1);
    expect(convertSpec.trimEndSec).toBe(3.5);
  });

  it('extracts dropped file paths via preload getPathForFile', () => {
    const originalFfmpeg = window.ffpgx;
    window.ffpgx = {
      app: {
        getPathForFile: (file: File) => `/mock/dir/${file.name}`
      }
    } as unknown as typeof window.ffpgx;

    const fakeFileA = new File(['a'], 'clip1.mp4', { type: 'video/mp4' });
    const fakeFileB = new File(['b'], 'bgm.mp3', { type: 'audio/mp3' });
    const dt = { files: [fakeFileA, fakeFileB, fakeFileA] } as unknown as DataTransfer;

    expect(extractDroppedFilePaths(dt)).toEqual(['/mock/dir/clip1.mp4', '/mock/dir/bgm.mp3']);
    window.ffpgx = originalFfmpeg;
  });

  it('prevents stale importFiles snapshot from overwriting newer proxyProgress state', async () => {
    const mediaId = 'm_race';
    const hevcMedia = createSampleMedia({
      id: mediaId,
      filePath: '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
      fileName: 'sample_hevc.mkv',
      extension: 'mkv',
      playability: {
        isNativePlayable: false,
        requiresProxy: true,
        reasons: ['MKV'],
        recommendedStrategy: 'proxy'
      },
      proxy: {
        mediaId,
        sourcePath: '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
        status: 'pending',
        progress: 0,
        updatedAt: '2026-12-09T12:00:00Z'
      }
    });

    const originalFfmpeg = window.ffpgx;
    let resolveImport!: (value: unknown) => void;
    window.ffpgx = {
      media: {
        importFiles: () =>
          new Promise((resolve) => {
            resolveImport = resolve;
          }),
        getThumbnails: async () => ({ ok: false, error: { code: 'SKIP', message: '' } }),
        getWaveform: async () => ({ ok: false, error: { code: 'SKIP', message: '' } }),
        requestProxy: async () => ({ ok: false, error: { code: 'SKIP', message: '' } })
      }
    } as unknown as typeof window.ffpgx;

    const importPromise = useWorkspaceStore
      .getState()
      .importFilePaths(['/tmp/ffpgxui-fixtures/sample_hevc.mkv']);

    useWorkspaceStore.getState().updateProxyState({
      mediaId,
      sourcePath: '/tmp/ffpgxui-fixtures/sample_hevc.mkv',
      status: 'ready',
      progress: 100,
      streamUrl: 'http://127.0.0.1:45555/proxy?id=m_race',
      updatedAt: '2026-12-09T12:00:02Z'
    });

    resolveImport({
      ok: true,
      data: { imported: [hevcMedia], failed: [] }
    });
    await importPromise;

    const state = useWorkspaceStore.getState();
    expect(state.proxyStates[mediaId]?.status).toBe('ready');
    expect(state.proxyStates[mediaId]?.progress).toBe(100);
    expect(state.assets[0]?.proxy?.status).toBe('ready');

    window.ffpgx = originalFfmpeg;
  });

  it('builds valid M3 audio-process, subtitle, target-size, frame-extract, gif and batch JobSpecs', () => {
    const video = createSampleMedia();
    expect(parseExtraArgs('-tune film -metadata title="My Video" -preset \'fast\'')).toEqual([
      '-tune',
      'film',
      '-metadata',
      'title=My Video',
      '-preset',
      'fast'
    ]);

    const lowBitrate = estimateTargetSizeBitrates(120, 1, 128);
    expect(lowBitrate.isTooLow).toBe(true);
    const okBitrate = estimateTargetSizeBitrates(12, 20, 128);
    expect(okBitrate.isTooLow).toBe(false);
    expect(okBitrate.videoKbps).toBeGreaterThan(10000);

    const extractSpec = buildAudioProcessJobSpec({
      sourceAsset: video,
      assets: [video],
      outputPath: '/tmp/ffpgxui-fixtures/sample_1080p_提取音频.wav',
      operation: 'extract',
      outputFormat: 'wav',
      originalVolume: 1,
      bgmVolume: 0.4,
      gainDb: 0,
      loudnorm: true,
      fadeInSec: 0,
      fadeOutSec: 0
    });
    expect(JobSpecSchema.safeParse(extractSpec).success).toBe(true);
    expect(extractSpec.videoCodec).toBe('none');
    expect(extractSpec.audioCodec).toBe('pcm_s16le');

    const mixSpec = buildAudioProcessJobSpec({
      sourceAsset: video,
      assets: [video],
      outputPath: '/tmp/ffpgxui-fixtures/sample_1080p_混音.mp4',
      operation: 'mix-bgm',
      outputFormat: 'mp3',
      bgmPath: '/tmp/ffpgxui-fixtures/bgm.mp3',
      originalVolume: 0.9,
      bgmVolume: 0.35,
      gainDb: 2,
      loudnorm: false,
      fadeInSec: 1,
      fadeOutSec: 1.5
    });
    expect(JobSpecSchema.safeParse(mixSpec).success).toBe(true);
    expect(mixSpec.audioOptions?.bgmPath).toBe('/tmp/ffpgxui-fixtures/bgm.mp3');
    expect(mixSpec.audioOptions?.durationSec).toBe(12);

    const subtitleSpec = buildSubtitleJobSpec({
      sourceAsset: video,
      assets: [video],
      outputPath: '/tmp/ffpgxui-fixtures/sample_1080p_字幕.mp4',
      mode: 'burn-in',
      subtitlePath: '/tmp/ffpgxui-fixtures/sample_sub.srt',
      fontSize: 28,
      fontColor: '#FACC15',
      position: 'bottom',
      extraArgs: ['-threads', '2']
    });
    expect(JobSpecSchema.safeParse(subtitleSpec).success).toBe(true);
    expect(subtitleSpec.subtitleOptions?.fontColor).toBe('#FACC15');
    expect(subtitleSpec.advancedExtraArgs).toEqual(['-threads', '2']);

    const targetSizeSpec = buildTargetSizeJobSpec({
      sourceAsset: video,
      assets: [video],
      outputPath: '/tmp/ffpgxui-fixtures/sample_1080p_压缩.mp4',
      targetSizeMb: 5
    });
    expect(JobSpecSchema.safeParse(targetSizeSpec).success).toBe(true);
    expect(targetSizeSpec.qualityMode).toBe('target-size');

    const frameSpec = buildFrameExtractJobSpec({
      sourceAsset: video,
      assets: [video],
      mode: 'interval',
      intervalSec: 2,
      timestampSec: 0,
      imageFormat: 'png',
      outputDir: '/tmp/out'
    });
    expect(JobSpecSchema.safeParse(frameSpec).success).toBe(true);
    expect(frameSpec.frameExtractOptions?.intervalSec).toBe(2);

    const gifSpec = buildGifJobSpec({
      sourceAsset: video,
      assets: [video],
      outputPath: '/tmp/ffpgxui-fixtures/sample_1080p_动图.gif',
      startSec: 1,
      durationSec: 3,
      fps: 15,
      width: 640,
      paletteMode: 'high-quality'
    });
    expect(JobSpecSchema.safeParse(gifSpec).success).toBe(true);
    expect(gifSpec.gifOptions?.paletteMode).toBe('high-quality');

    const item2 = createSampleMedia({
      id: 'media_2',
      filePath: '/tmp/ffpgxui-fixtures/sample_4k.mp4',
      fileName: 'sample_4k.mp4'
    });
    const batchConvert = buildBatchConvertSpecs([video, item2], {
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'aac',
      crf: 22,
      preferHardwareAccel: true,
      outputDir: null
    });
    expect(batchConvert).toHaveLength(2);
    expect(batchConvert.every((s) => JobSpecSchema.safeParse(s).success)).toBe(true);
    expect(batchConvert[0].outputPath).not.toBe(video.filePath);

    const batchEdit = buildBatchEditSpecs([video, item2], {
      scale: 0.9,
      rotationDeg: 90,
      speed: 1.25,
      brightness: 0.1,
      contrast: 1.05,
      saturation: 1.1,
      muteAudio: false,
      volume: 1,
      watermarkEnabled: true,
      watermarkText: 'ffpgXui',
      watermarkPosition: 'bottom-right',
      container: 'mp4',
      preferHardwareAccel: false,
      outputDir: '/tmp/batch-out'
    });
    expect(batchEdit).toHaveLength(2);
    expect(batchEdit.every((s) => JobSpecSchema.safeParse(s).success)).toBe(true);
    expect(batchEdit[0].timeline?.tracks[0].clips[0].watermark?.text).toBe('ffpgXui');
  });

  it('supports custom presets, batch lifecycle, and .ffpgx project relinking with mediaId remapping', async () => {
    const originalFfmpeg = window.ffpgx;
    const savedPresets: Preset[] = [...FALLBACK_FORMAT_PRESETS];
    const relinkedMedia = createSampleMedia({
      id: 'new_relinked_id',
      filePath: '/tmp/relocated/video_new.mp4',
      fileName: 'video_new.mp4'
    });
    const mockBatchState: BatchTaskState = {
      batchId: 'batch_1',
      mode: 'batch-convert',
      status: 'running',
      concurrency: 2,
      totalCount: 1,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      runningCount: 1,
      items: [
        {
          id: 'item_1',
          sourcePath: '/tmp/ffpgxui-fixtures/sample_1080p.mp4',
          fileName: 'sample_1080p.mp4',
          outputPath: '/tmp/ffpgxui-fixtures/sample_1080p_批量转换.mp4',
          status: 'running',
          progress: 50
        }
      ]
    };

    const projectOpenData: ProjectFileV1 = {
      schemaVersion: 1,
      appVersion: '0.1.0',
      name: '恢复测试工程',
      createdAt: '2026-12-09T12:00:00Z',
      updatedAt: '2026-12-09T12:00:00Z',
      activeModule: 'video-edit',
      moduleParams: {},
      assets: [
        {
          id: 'old_asset_id',
          filePath: '/missing/old.mp4',
          fileName: 'old.mp4',
          mediaKind: 'video',
          durationSec: 12,
          sizeBytes: 7_200_000
        }
      ],
      timeline: {
        projectName: '恢复测试工程',
        durationSec: 12,
        playheadSec: 3,
        zoomLevel: 1.5,
        selectedClipId: 'clip_old',
        tracks: [
          {
            id: 'v1',
            type: 'video',
            name: 'V1 视频轨',
            colorToken: 'dark',
            muted: false,
            locked: false,
            clips: [
              {
                id: 'clip_old',
                mediaId: 'old_asset_id',
                trackId: 'v1',
                trackType: 'video',
                label: 'old.mp4',
                sourceInSec: 0,
                sourceOutSec: 12,
                timelineStartSec: 0,
                speed: 1,
                volume: 1,
                muted: false,
                fadeInSec: 0,
                fadeOutSec: 0,
                transform: {
                  scale: 1,
                  uniformScale: true,
                  scaleX: 1,
                  scaleY: 1,
                  rotationDeg: 0,
                  flipH: false,
                  flipV: false
                },
                color: { brightness: 0, contrast: 1, saturation: 1 },
                watermark: {
                  enabled: false,
                  type: 'text',
                  text: '',
                  position: 'bottom-right',
                  fontSize: 24,
                  fontColor: '#FFFFFF',
                  opacity: 0.85,
                  marginPx: 24
                }
              }
            ]
          },
          { id: 'a1', type: 'audio', name: 'A1 原声轨', colorToken: 'blue', muted: false, locked: false, clips: [] },
          { id: 'a2', type: 'audio', name: 'A2 配乐轨', colorToken: 'orange', muted: false, locked: false, clips: [] }
        ]
      },
      exportDefaults: {
        container: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        qualityMode: 'crf',
        crf: 18,
        videoBitrateKbps: 8000,
        preferHardwareAccel: true
      }
    };

    const batchStartMock = vi.fn().mockResolvedValue({ ok: true, data: mockBatchState });
    const batchCancelMock = vi.fn().mockResolvedValue({ ok: true, data: undefined });
    const batchCancelItemMock = vi.fn().mockResolvedValue({ ok: true, data: undefined });
    const batchRetryMock = vi.fn().mockResolvedValue({ ok: true, data: mockBatchState });
    const projectSaveMock = vi.fn().mockResolvedValue({
      ok: true,
      data: { canceled: false, savedPath: '/tmp/test.ffpgx' }
    });

    window.ffpgx = {
      media: {
        importFiles: vi.fn().mockResolvedValue({
          ok: true,
          data: { imported: [relinkedMedia], failed: [] }
        }),
        getThumbnails: vi.fn().mockResolvedValue({ ok: false, error: { code: 'SKIP', message: '' } }),
        getWaveform: vi.fn().mockResolvedValue({ ok: false, error: { code: 'SKIP', message: '' } }),
        requestProxy: vi.fn().mockResolvedValue({ ok: false, error: { code: 'SKIP', message: '' } })
      },
      batch: {
        start: batchStartMock,
        cancel: batchCancelMock,
        cancelItem: batchCancelItemMock,
        retryFailed: batchRetryMock
      },
      project: {
        save: projectSaveMock,
        open: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            canceled: false,
            filePath: '/tmp/test.ffpgx',
            project: projectOpenData,
            missingAssets: [
              { assetId: 'old_asset_id', filePath: '/missing/old.mp4', fileName: 'old.mp4' }
            ]
          }
        }),
        saveCustomPreset: vi.fn().mockImplementation(async (preset: Preset) => {
          savedPresets.push(preset);
          return { ok: true, data: [...savedPresets] };
        }),
        deleteCustomPreset: vi.fn().mockImplementation(async (id: string) => {
          const filtered = savedPresets.filter((p) => p.id !== id);
          return { ok: true, data: filtered };
        })
      }
    } as unknown as typeof window.ffpgx;

    // 1. Custom presets
    const okPreset = await useWorkspaceStore.getState().saveCustomPreset({
      name: 'B站 1080p 高码率',
      description: '测试自定义预设',
      module: 'format-convert',
      jobTemplate: { container: 'mp4', videoCodec: 'h264', crf: 18 }
    });
    expect(okPreset).toBe(true);
    const customPreset = useWorkspaceStore.getState().presets.find((p) => !p.isBuiltIn);
    expect(customPreset?.name).toBe('B站 1080p 高码率');

    await useWorkspaceStore.getState().deleteCustomPreset(customPreset!.id);
    expect(useWorkspaceStore.getState().presets.find((p) => p.id === customPreset!.id)).toBeUndefined();

    // 2. Project open with missing asset -> relink -> restore & verify mediaId remapped
    await useWorkspaceStore.getState().openProjectFile('/tmp/test.ffpgx');
    expect(useWorkspaceStore.getState().pendingProjectLoad?.missingAssets).toHaveLength(1);

    useWorkspaceStore.getState().relinkMissingAsset('old_asset_id', '/tmp/relocated/video_new.mp4');
    expect(useWorkspaceStore.getState().pendingProjectLoad?.missingAssets).toHaveLength(0);

    await useWorkspaceStore.getState().confirmRestorePendingProject(false);
    const restored = useWorkspaceStore.getState();
    expect(restored.pendingProjectLoad).toBeNull();
    expect(restored.timeline.projectName).toBe('恢复测试工程');
    expect(restored.timeline.tracks[0].clips[0].mediaId).toBe('new_relinked_id');

    // 3. Project save
    await useWorkspaceStore.getState().saveProjectFile();
    expect(projectSaveMock).toHaveBeenCalledTimes(1);

    // 4. Batch queue lifecycle
    useWorkspaceStore.setState({
      batchQueueAssets: [relinkedMedia],
      activeModule: 'batch-convert',
      lastBatchMode: 'batch-convert'
    });
    await useWorkspaceStore.getState().startBatchQueue();
    expect(batchStartMock).toHaveBeenCalledTimes(1);
    expect(useWorkspaceStore.getState().batchState?.batchId).toBe('batch_1');

    await useWorkspaceStore.getState().cancelBatchItem('item_1');
    expect(batchCancelItemMock).toHaveBeenCalledWith({ batchId: 'batch_1', itemId: 'item_1' });

    await useWorkspaceStore.getState().retryBatchFailed();
    expect(batchRetryMock).toHaveBeenCalledWith('batch_1');

    await useWorkspaceStore.getState().cancelBatchQueue();
    expect(batchCancelMock).toHaveBeenCalledWith('batch_1');

    // Corrupt on-disk file in addFilesToBatchQueue enters batchQueueAssets with placeholder without polluting left assets
    useWorkspaceStore.setState({
      assets: [],
      batchQueueAssets: [],
      batchState: null,
      toast: null
    });
    (window.ffpgx.media.importFiles as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      data: {
        imported: [relinkedMedia],
        failed: [
          {
            filePath: '/tmp/ffpgxui-fixtures/sample_corrupt.mp4',
            error: {
              code: 'MEDIA_CORRUPTED_MOOV',
              message: '视频文件索引信息（moov atom）缺失或已损坏，无法正常读取',
              recoverable: true
            }
          },
          {
            filePath: '/tmp/ffpgxui-fixtures/nonexistent.mp4',
            error: {
              code: 'FILE_NOT_FOUND',
              message: '无法访问媒体文件',
              recoverable: true
            }
          }
        ]
      }
    });

    await useWorkspaceStore
      .getState()
      .addFilesToBatchQueue([
        relinkedMedia.filePath,
        '/tmp/ffpgxui-fixtures/sample_corrupt.mp4',
        '/tmp/ffpgxui-fixtures/nonexistent.mp4'
      ]);

    const afterBatchAdd = useWorkspaceStore.getState();
    expect(afterBatchAdd.assets).toHaveLength(1);
    expect(afterBatchAdd.assets[0].filePath).toBe(relinkedMedia.filePath);
    expect(afterBatchAdd.batchQueueAssets).toHaveLength(2);
    expect(afterBatchAdd.batchQueueAssets[1].filePath).toBe('/tmp/ffpgxui-fixtures/sample_corrupt.mp4');
    expect(afterBatchAdd.batchQueueAssets[1].summary.durationSec).toBe(0);
    expect(afterBatchAdd.batchQueueAssets[1].summary.width).toBe(0);
    expect(afterBatchAdd.toast?.title).toBe('有 1 个文件未能加入队列');

    await useWorkspaceStore.getState().startBatchQueue();
    expect(batchStartMock).toHaveBeenCalledTimes(2);
    const secondSpecs = batchStartMock.mock.calls[1][0].specs;
    expect(secondSpecs).toHaveLength(2);
    expect(secondSpecs[1].inputPaths).toEqual(['/tmp/ffpgxui-fixtures/sample_corrupt.mp4']);

    window.ffpgx = originalFfmpeg;
  });

  it('supports seekToTime clamping, loadSubtitlePreview race-safety, auto-seek, and project restore reload', async () => {
    const originalFfmpeg = window.ffpgx;
    const video = createSampleMedia();
    useWorkspaceStore.setState({
      assets: [video],
      selectedAssetId: video.id
    });

    // 1. seekToTime clamps cleanly and increments seq even for fine 0.2s jump
    useWorkspaceStore.getState().seekToTime(0.2);
    let state = useWorkspaceStore.getState();
    expect(state.playback.currentTimeSec).toBe(0.2);
    expect(state.timeline.playheadSec).toBe(0.2);
    expect(state.seekRequest).toEqual({ timeSec: 0.2, seq: 1 });

    useWorkspaceStore.getState().seekToTime(999);
    state = useWorkspaceStore.getState();
    expect(state.playback.currentTimeSec).toBe(12);
    expect(state.seekRequest?.seq).toBe(2);

    // 2. Concurrent loadSubtitlePreview race safety + autoSeekToFirstCue
    let resolveSlow!: (val: unknown) => void;
    const slowPromise = new Promise((r) => {
      resolveSlow = r;
    });
    const parseSubtitleMock = vi
      .fn()
      .mockReturnValueOnce(slowPromise)
      .mockResolvedValueOnce({
        ok: true,
        data: {
          filePath: '/tmp/fast.srt',
          format: 'srt',
          cues: [{ index: 1, startSec: 1.5, endSec: 3.0, text: 'Fast Cue' }],
          totalCount: 1,
          firstCueStartSec: 1.5,
          lastCueEndSec: 3.0
        }
      })
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'SUBTITLE_EMPTY_OR_INVALID',
          message: '未在字幕文件中解析到有效的时间轴对白条目',
          recoverable: true
        }
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          filePath: '/tmp/restored.srt',
          format: 'srt',
          cues: [{ index: 1, startSec: 0.5, endSec: 2.0, text: 'Restored Cue' }],
          totalCount: 1,
          firstCueStartSec: 0.5,
          lastCueEndSec: 2.0
        }
      });

    window.ffpgx = {
      media: {
        parseSubtitle: parseSubtitleMock,
        importFiles: vi.fn().mockResolvedValue({ ok: true, data: { imported: [video], failed: [] } }),
        getThumbnails: vi.fn().mockResolvedValue({ ok: false, error: { code: 'SKIP', message: '' } }),
        getWaveform: vi.fn().mockResolvedValue({ ok: false, error: { code: 'SKIP', message: '' } }),
        requestProxy: vi.fn().mockResolvedValue({ ok: false, error: { code: 'SKIP', message: '' } })
      }
    } as unknown as typeof window.ffpgx;

    useWorkspaceStore.getState().seekToTime(0);
    const pSlow = useWorkspaceStore
      .getState()
      .loadSubtitlePreview('/tmp/slow.srt', { autoSeekToFirstCue: true });
    await useWorkspaceStore
      .getState()
      .loadSubtitlePreview('/tmp/fast.srt', { autoSeekToFirstCue: true });

    // Resolve slow first request AFTER fast second request completed
    resolveSlow({
      ok: true,
      data: {
        filePath: '/tmp/slow.srt',
        format: 'srt',
        cues: [{ index: 1, startSec: 0.2, endSec: 1.0, text: 'Stale Cue' }],
        totalCount: 1,
        firstCueStartSec: 0.2,
        lastCueEndSec: 1.0
      }
    });
    await pSlow;

    state = useWorkspaceStore.getState();
    expect(state.subtitlePreview.filePath).toBe('/tmp/fast.srt');
    expect(state.subtitlePreview.cues[0]?.text).toBe('Fast Cue');
    // autoSeekToFirstCue moved playhead to 1.5s
    expect(state.playback.currentTimeSec).toBe(1.5);

    // 3. Error & empty reset
    await useWorkspaceStore.getState().loadSubtitlePreview('/tmp/broken.srt');
    state = useWorkspaceStore.getState();
    expect(state.subtitlePreview.error).toBe('未在字幕文件中解析到有效的时间轴对白条目');
    expect(state.subtitlePreview.cues).toHaveLength(0);

    await useWorkspaceStore.getState().loadSubtitlePreview('   ');
    state = useWorkspaceStore.getState();
    expect(state.subtitlePreview.filePath).toBe('');
    expect(state.subtitlePreview.error).toBeNull();

    // 4. Prefs toggle
    useWorkspaceStore.getState().updateSubtitlePreviewPrefs({
      showPreviewOverlay: false,
      showStyleFallbackWhenIdle: false
    });
    expect(useWorkspaceStore.getState().subtitlePreview.showPreviewOverlay).toBe(false);
    expect(useWorkspaceStore.getState().subtitlePreview.showStyleFallbackWhenIdle).toBe(false);

    // 5. confirmRestorePendingProject reloads restored subtitlePreview without overriding playhead
    useWorkspaceStore.setState({
      pendingProjectLoad: {
        filePath: '/tmp/test.ffpgx',
        missingAssets: [],
        project: {
          schemaVersion: 1,
          appVersion: '0.1.0',
          name: '字幕工程',
          createdAt: '2026-12-09T12:00:00Z',
          updatedAt: '2026-12-09T12:00:00Z',
          activeModule: 'advanced',
          assets: [
            {
              id: video.id,
              filePath: video.filePath,
              fileName: video.fileName,
              mediaKind: 'video',
              durationSec: 12,
              sizeBytes: 7_200_000
            }
          ],
          timeline: {
            projectName: '字幕工程',
            durationSec: 12,
            playheadSec: 4.2,
            zoomLevel: 1,
            selectedClipId: null,
            tracks: [
              { id: 'v1', type: 'video', name: 'V1 视频轨', colorToken: 'dark', muted: false, locked: false, clips: [] },
              { id: 'a1', type: 'audio', name: 'A1 原声轨', colorToken: 'blue', muted: false, locked: false, clips: [] },
              { id: 'a2', type: 'audio', name: 'A2 配乐轨', colorToken: 'orange', muted: false, locked: false, clips: [] }
            ]
          },
          moduleParams: {
            advanced: {
              subTab: 'subtitle',
              subtitlePath: '/tmp/restored.srt'
            }
          }
        }
      }
    });

    await useWorkspaceStore.getState().confirmRestorePendingProject(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(parseSubtitleMock).toHaveBeenLastCalledWith('/tmp/restored.srt');
    expect(useWorkspaceStore.getState().subtitlePreview.cues[0]?.text).toBe('Restored Cue');

    window.ffpgx = originalFfmpeg;
  });

  it('formats centisecond timecodes and parses user timecode inputs accurately', () => {
    expect(formatCentisecondTimecode(0)).toBe('00:00:00');
    expect(formatCentisecondTimecode(0.5)).toBe('00:00:50');
    expect(formatCentisecondTimecode(1.5)).toBe('00:01:50');
    expect(formatCentisecondTimecode(0.996)).toBe('00:01:00');
    expect(formatCentisecondTimecode(65.5)).toBe('01:05:50');
    expect(formatCentisecondTimecode(3661.5)).toBe('01:01:01:50');
    expect(formatCentisecondTimecode(-1)).toBe('00:00:00');
    expect(formatCentisecondTimecode(Number.NaN)).toBe('00:00:00');

    expect(parseTimecodeInput('00:00:50')).toBe(0.5);
    expect(parseTimecodeInput('00:01:00')).toBe(1);
    expect(parseTimecodeInput('01:05:50')).toBe(65.5);
    expect(parseTimecodeInput('00：02：50')).toBe(2.5);
    expect(parseTimecodeInput('01:01:01:50')).toBe(3661.5);
    expect(parseTimecodeInput('00:02.5')).toBe(2.5);
    expect(parseTimecodeInput('01:05')).toBe(65);
    expect(parseTimecodeInput('01:02:03.5')).toBe(3723.5);
    expect(parseTimecodeInput('2.5')).toBe(2.5);
    expect(parseTimecodeInput('3.5s')).toBe(3.5);

    expect(parseTimecodeInput('')).toBeNull();
    expect(parseTimecodeInput('   ')).toBeNull();
    expect(parseTimecodeInput('-1')).toBeNull();
    expect(parseTimecodeInput('abc')).toBeNull();
    expect(parseTimecodeInput('00:65:00')).toBeNull();
    expect(parseTimecodeInput('00:00:1234')).toBeNull();
  });

  it('trims selected clip via setClipTrimRange, syncs A1 mirror, clamps to asset duration, and rejects invalid ranges', () => {
    const video = createSampleMedia();
    useWorkspaceStore.setState({ assets: [video] });
    useWorkspaceStore.getState().addMediaToTimeline(video, 'v1');

    let state = useWorkspaceStore.getState();
    const vClipId = state.timeline.tracks[0]!.clips[0]!.id;
    expect(state.timeline.tracks[1]!.clips).toHaveLength(1);

    const ok = state.setClipTrimRange(vClipId, 0.5, 2.5);
    expect(ok).toBe(true);

    state = useWorkspaceStore.getState();
    expect(state.timeline.tracks[0]!.clips[0]!.sourceInSec).toBe(0.5);
    expect(state.timeline.tracks[0]!.clips[0]!.sourceOutSec).toBe(2.5);
    expect(state.timeline.tracks[1]!.clips[0]!.sourceInSec).toBe(0.5);
    expect(state.timeline.tracks[1]!.clips[0]!.sourceOutSec).toBe(2.5);
    expect(state.timeline.durationSec).toBe(2);

    // Clamps end time to asset duration (12s)
    expect(state.setClipTrimRange(vClipId, 1, 99)).toBe(true);
    state = useWorkspaceStore.getState();
    expect(state.timeline.tracks[0]!.clips[0]!.sourceInSec).toBe(1);
    expect(state.timeline.tracks[0]!.clips[0]!.sourceOutSec).toBe(12);
    expect(state.timeline.durationSec).toBe(11);

    // Rejects end <= start or span < 0.1s with error toast
    expect(state.setClipTrimRange(vClipId, 5, 4)).toBe(false);
    expect(useWorkspaceStore.getState().toast?.type).toBe('error');
    expect(useWorkspaceStore.getState().toast?.title).toBe('剪切时间区间无效');
    expect(useWorkspaceStore.getState().timeline.tracks[0]!.clips[0]!.sourceInSec).toBe(1);

    expect(state.setClipTrimRange(vClipId, 2, 2.05)).toBe(false);
    expect(state.setClipTrimRange('missing_clip', 0, 2)).toBe(false);
  });
});
