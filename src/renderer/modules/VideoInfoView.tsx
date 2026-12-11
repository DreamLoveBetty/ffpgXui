import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileJson,
  FolderOpen,
  Info,
  Search,
  Sparkles,
  Upload
} from 'lucide-react';
import type { MediaInfo, StreamInfo } from '@shared/types';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import {
  formatBitrate,
  formatBytes,
  formatDurationChinese,
  formatResolutionFull,
  formatTimecode
} from '@renderer/utils/formatters';

interface TreeNodeProps {
  label: string;
  value: unknown;
  depth?: number;
  searchQuery: string;
  defaultExpanded?: boolean;
}

function TreeNode({
  label,
  value,
  depth = 0,
  searchQuery,
  defaultExpanded = false
}: TreeNodeProps) {
  const [expanded, setExpanded] = useState(
    defaultExpanded || depth < 1 || (depth === 1 && (label === 'format' || label === 'streams'))
  );
  const isObject = value !== null && typeof value === 'object';
  const isArray = Array.isArray(value);

  const entries = useMemo(() => {
    if (!isObject) return [];
    if (isArray) {
      return (value as unknown[]).map((v, idx) => [String(idx), v] as const);
    }
    return Object.entries(value as Record<string, unknown>);
  }, [isObject, isArray, value]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchesSelfOrDescendant = useMemo(() => {
    if (!normalizedQuery) return true;
    if (label.toLowerCase().includes(normalizedQuery)) return true;
    try {
      return JSON.stringify(value).toLowerCase().includes(normalizedQuery);
    } catch {
      return false;
    }
  }, [label, value, normalizedQuery]);

  if (!matchesSelfOrDescendant) {
    return null;
  }

  if (!isObject) {
    const renderedValue =
      typeof value === 'string'
        ? `"${value}"`
        : value === null
          ? 'null'
          : String(value);
    const valueColor =
      typeof value === 'string'
        ? 'text-[#2563EB]'
        : typeof value === 'number'
          ? 'text-[#EA580C]'
          : typeof value === 'boolean'
            ? 'text-emerald-600'
            : 'text-ink-muted';

    return (
      <div
        style={{ paddingLeft: `${depth * 14 + 18}px` }}
        className="selectable-text flex items-baseline gap-2 rounded py-0.5 pr-2 font-mono text-[11px] hover:bg-fill"
      >
        <span className="shrink-0 font-semibold text-ink">{label}:</span>
        <span className={`break-all ${valueColor}`}>{renderedValue}</span>
      </div>
    );
  }

  const isOpen = normalizedQuery ? true : expanded;

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        style={{ paddingLeft: `${depth * 14}px` }}
        className="flex w-full items-center gap-1 rounded py-0.5 pr-2 text-left font-mono text-[11px] hover:bg-fill"
      >
        {isOpen ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
        )}
        <span className="font-semibold text-ink">{label}</span>
        <span className="text-ink-subtle">
          {isArray ? `[${entries.length}]` : `{${entries.length}}`}
        </span>
      </button>

      {isOpen && (
        <div>
          {entries.map(([k, v]) => (
            <TreeNode
              key={`${label}.${k}`}
              label={k}
              value={v}
              depth={depth + 1}
              searchQuery={searchQuery}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function StreamBadgeCard({ stream }: { stream: StreamInfo }) {
  const typeLabelMap: Record<StreamInfo['codecType'], string> = {
    video: '视频流',
    audio: '音频流',
    subtitle: '字幕流',
    data: '数据流',
    attachment: '附件流'
  };

  const badgeToneMap: Record<StreamInfo['codecType'], string> = {
    video: 'bg-primary text-on-primary',
    audio: 'bg-[#2563EB] text-white',
    subtitle: 'bg-[#EA580C] text-white',
    data: 'bg-fill text-ink-3',
    attachment: 'bg-fill text-ink-3'
  };

  return (
    <div className="rounded-xl border border-line/[0.07] bg-surface/55 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${badgeToneMap[stream.codecType]}`}
          >
            #{stream.index} {typeLabelMap[stream.codecType]}
          </span>
          <span className="text-[12px] font-semibold text-ink">
            {stream.codecName.toUpperCase()}
          </span>
          {stream.profile && (
            <span className="glass-chip rounded px-1.5 py-0.5 text-[10px] text-ink-muted">
              {stream.profile}
            </span>
          )}
        </div>
        {stream.language && (
          <span className="glass-chip rounded-full px-2 py-0.5 text-[10px] font-medium text-ink-3">
            语言: {stream.language}
          </span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-3">
        {stream.width && stream.height && (
          <span>
            分辨率: {stream.width}×{stream.height}
          </span>
        )}
        {stream.fps !== undefined && stream.fps > 0 && (
          <span>帧率: {stream.fps.toFixed(2)} fps</span>
        )}
        {stream.pixelFormat && <span>像素格式: {stream.pixelFormat}</span>}
        {stream.colorSpace && <span>色彩空间: {stream.colorSpace}</span>}
        {stream.sampleRate && <span>采样率: {stream.sampleRate} Hz</span>}
        {stream.channels && (
          <span>
            声道: {stream.channels}
            {stream.channelLayout ? ` (${stream.channelLayout})` : ''}
          </span>
        )}
        {stream.bitRate && <span>码率: {formatBitrate(stream.bitRate)}</span>}
      </div>
    </div>
  );
}

export function VideoInfoView() {
  const assets = useWorkspaceStore((s) => s.assets);
  const selectedAssetId = useWorkspaceStore((s) => s.selectedAssetId);
  const proxyStates = useWorkspaceStore((s) => s.proxyStates);
  const openImportDialog = useWorkspaceStore((s) => s.openImportDialog);
  const exportMediaInfoJson = useWorkspaceStore((s) => s.exportMediaInfoJson);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [treeExpanded, setTreeExpanded] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const activeAsset: MediaInfo | null = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0] ?? null,
    [assets, selectedAssetId]
  );

  const proxyState = activeAsset ? (proxyStates[activeAsset.id] ?? activeAsset.proxy) : undefined;

  const handleCopyJson = async () => {
    if (!activeAsset) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(activeAsset.rawFfprobe, null, 2));
      showToast({ type: 'success', title: '已复制完整 ffprobe JSON 到剪贴板' });
    } catch {
      showToast({ type: 'error', title: '复制失败，请使用「导出 JSON」保存文件' });
    }
  };

  if (!activeAsset) {
    return (
      <section
        aria-label="视频信息"
        className="glass-panel flex flex-1 flex-col items-center justify-center p-8 text-center"
      >
        <div className="glass-chip flex h-14 w-14 items-center justify-center rounded-2xl text-ink">
          <Info className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-[16px] font-semibold text-ink">
          导入视频或音频，即刻查看完整媒体体检信息
        </h2>
        <p className="mt-1.5 max-w-md text-[12px] leading-relaxed text-ink-muted">
          基于 ffprobe 深度解析容器封装、编码规格、帧率、色彩空间、音频声道与全部元数据流树，支持一键导出标准 JSON 报告。
        </p>
        <button
          type="button"
          onClick={() => void openImportDialog()}
          className="pressable mt-5 flex items-center gap-2 rounded-full bg-primary px-5 py-2 text-[13px] font-medium text-on-primary hover:bg-primary-hover"
        >
          <Upload className="h-4 w-4" />
          <span>导入文件查看信息</span>
        </button>
      </section>
    );
  }

  const { summary, format } = activeAsset;
  const summaryCards = [
    {
      label: '容器封装',
      value: summary.container.toUpperCase() || activeAsset.extension.toUpperCase(),
      sub: format.formatLongName || format.formatName
    },
    {
      label: '视频编码',
      value: summary.hasVideo ? summary.videoCodec.toUpperCase() : '无视频流',
      sub: activeAsset.primaryVideo?.pixelFormat
        ? `${activeAsset.primaryVideo.pixelFormat}${
            activeAsset.primaryVideo.profile ? ` · ${activeAsset.primaryVideo.profile}` : ''
          }`
        : '纯音频/其他媒体'
    },
    {
      label: '画面分辨率',
      value: summary.hasVideo ? formatResolutionFull(summary.width, summary.height) : '无画面',
      sub: activeAsset.primaryVideo?.displayAspectRatio
        ? `画幅比例 ${activeAsset.primaryVideo.displayAspectRatio}`
        : '—'
    },
    {
      label: '视频帧率',
      value: summary.hasVideo && summary.fps > 0 ? `${summary.fps.toFixed(2)} fps` : '—',
      sub: activeAsset.primaryVideo?.rFrameRate
        ? `原始帧率 ${activeAsset.primaryVideo.rFrameRate}`
        : '—'
    },
    {
      label: '音频编码',
      value: summary.hasAudio ? summary.audioCodec.toUpperCase() : '无音轨',
      sub: summary.hasAudio
        ? `${summary.audioChannels} 声道 · ${summary.sampleRate} Hz`
        : '静音视频文件'
    },
    {
      label: '总码率',
      value: formatBitrate(summary.bitRateBps),
      sub: `共 ${format.nbStreams} 条媒体流`
    },
    {
      label: '媒体时长',
      value: formatTimecode(summary.durationSec),
      sub: formatDurationChinese(summary.durationSec)
    },
    {
      label: '文件体积',
      value: formatBytes(summary.sizeBytes),
      sub: `${summary.sizeBytes.toLocaleString()} 字节`
    }
  ];

  const treeRootData = {
    file: {
      fileName: activeAsset.fileName,
      filePath: activeAsset.filePath,
      mediaKind: activeAsset.mediaKind,
      playability: activeAsset.playability
    },
    format: activeAsset.format,
    streams: activeAsset.streams,
    chapters: activeAsset.chapters,
    rawFfprobe: activeAsset.rawFfprobe
  };

  return (
    <section
      aria-label="视频信息"
      className="glass-panel flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/[0.07] px-5 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[15px] font-bold text-ink">{activeAsset.fileName}</h1>
            {activeAsset.playability.isNativePlayable ? (
              <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                原生流畅支持
              </span>
            ) : (
              <span className="flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700">
                <Sparkles className="h-3 w-3" />
                <span>
                  {proxyState?.status === 'ready'
                    ? '非原生格式 · 代理预览已就绪'
                    : '非原生格式 · 自动准备预览代理'}
                </span>
              </span>
            )}
          </div>
          <div className="selectable-text mt-0.5 truncate text-[11px] text-ink-muted">
            {activeAsset.filePath}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void window.ffpgx?.app.revealInFinder(activeAsset.filePath)}
            className="glass-chip pressable flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-ink-2 hover:bg-surface/90"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>定位源文件</span>
          </button>
          <button
            type="button"
            onClick={() => void exportMediaInfoJson(activeAsset)}
            className="pressable flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-[12px] font-medium text-on-primary hover:bg-primary-hover"
          >
            <Download className="h-3.5 w-3.5" />
            <span>导出 JSON</span>
          </button>
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {/* 8 Summary Cards */}
        <div>
          <h2 className="mb-2.5 text-[12px] font-semibold text-ink-3">核心参数摘要</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {summaryCards.map((card) => (
              <div
                key={card.label}
                className="rounded-2xl border border-line/[0.07] bg-surface/55 px-3.5 py-3"
              >
                <div className="text-[11px] font-medium text-ink-muted">{card.label}</div>
                <div className="mt-1 truncate text-[14px] font-bold tabular-nums text-ink">
                  {card.value}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-ink-muted">{card.sub}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Streams List */}
        <div>
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-[12px] font-semibold text-ink-3">
              媒体轨道流详情（共 {activeAsset.streams.length} 条）
            </h2>
            {activeAsset.chapters.length > 0 && (
              <span className="text-[11px] text-ink-muted">
                含 {activeAsset.chapters.length} 个章节标记
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {activeAsset.streams.map((stream) => (
              <StreamBadgeCard key={stream.index} stream={stream} />
            ))}
          </div>
        </div>

        {/* Collapsible Full ffprobe Tree View */}
        <div className="overflow-hidden rounded-2xl border border-line/[0.07] bg-surface/50">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/[0.07] bg-surface/65 px-4 py-2.5">
            <button
              type="button"
              onClick={() => setTreeExpanded((v) => !v)}
              className="flex items-center gap-1.5 text-[12px] font-semibold text-ink"
            >
              {treeExpanded ? (
                <ChevronDown className="h-4 w-4 text-ink-muted" />
              ) : (
                <ChevronRight className="h-4 w-4 text-ink-muted" />
              )}
              <FileJson className="h-4 w-4 text-ink-3" />
              <span>完整 ffprobe 流与元数据树形视图</span>
            </button>

            <div className="flex items-center gap-2">
              {treeExpanded && (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" />
                  <input
                    type="text"
                    aria-label="筛选元数据字段"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="筛选字段或值..."
                    className="glass-input h-7 w-44 rounded-lg pl-8 pr-2.5 text-[11px] text-ink"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                className="glass-chip pressable flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:bg-surface/90"
              >
                <Copy className="h-3 w-3" />
                <span>复制 JSON</span>
              </button>
            </div>
          </div>

          {treeExpanded && (
            <div className="max-h-[320px] overflow-y-auto p-3">
              <TreeNode
                label="ffprobe"
                value={treeRootData}
                searchQuery={searchQuery}
                defaultExpanded
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
