import { useMemo, useState, type DragEvent } from 'react';
import {
  ArrowUpDown,
  FileAudio,
  FilePlus2,
  FolderOpen,
  Info,
  MoreHorizontal,
  Music,
  Plus,
  Trash2,
  Video
} from 'lucide-react';
import type { MediaInfo } from '@shared/types';
import { useWorkspaceStore } from '@renderer/stores/useWorkspaceStore';
import {
  extractDroppedFilePaths,
  formatResolutionBadge,
  formatTimecode,
  getRevealInFolderLabel
} from '@renderer/utils/formatters';

export function AssetDrawer() {
  const assets = useWorkspaceStore((s) => s.assets);
  const platform = useWorkspaceStore((s) => s.platformInfo?.platform);
  const locateLabel = getRevealInFolderLabel(platform, 'locate');
  const selectedAssetId = useWorkspaceStore((s) => s.selectedAssetId);
  const assetSortMode = useWorkspaceStore((s) => s.assetSortMode);
  const assetThumbnails = useWorkspaceStore((s) => s.assetThumbnails);
  const proxyStates = useWorkspaceStore((s) => s.proxyStates);
  const timelineTracks = useWorkspaceStore((s) => s.timeline.tracks);
  const isImporting = useWorkspaceStore((s) => s.isImporting);

  const openImportDialog = useWorkspaceStore((s) => s.openImportDialog);
  const importFilePaths = useWorkspaceStore((s) => s.importFilePaths);
  const toggleAssetSort = useWorkspaceStore((s) => s.toggleAssetSort);
  const selectAsset = useWorkspaceStore((s) => s.selectAsset);
  const addMediaToTimeline = useWorkspaceStore((s) => s.addMediaToTimeline);
  const removeAsset = useWorkspaceStore((s) => s.removeAsset);
  const setActiveModule = useWorkspaceStore((s) => s.setActiveModule);

  const [isDragActive, setIsDragActive] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const activeMediaIdsOnTimeline = useMemo(() => {
    const ids = new Set<string>();
    for (const track of timelineTracks) {
      for (const clip of track.clips) {
        ids.add(clip.mediaId);
      }
    }
    return ids;
  }, [timelineTracks]);

  const sortedAssets = useMemo(() => {
    if (assetSortMode === 'order') {
      return assets;
    }
    const list = [...assets];
    list.sort((a, b) =>
      assetSortMode === 'asc'
        ? a.fileName.localeCompare(b.fileName, 'zh-CN')
        : b.fileName.localeCompare(a.fileName, 'zh-CN')
    );
    return list;
  }, [assets, assetSortMode]);

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isDragActive) {
      setIsDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    if (
      event.clientX <= rect.left ||
      event.clientX >= rect.right ||
      event.clientY <= rect.top ||
      event.clientY >= rect.bottom
    ) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragActive(false);
    const paths = extractDroppedFilePaths(event.dataTransfer);
    if (paths.length > 0) {
      void importFilePaths(paths);
    }
  };

  const getProxyBadge = (asset: MediaInfo) => {
    const state = proxyStates[asset.id] ?? asset.proxy;
    if (!asset.playability.requiresProxy && !state) return null;
    if (!state || state.status === 'not_needed') return null;

    if (state.status === 'pending' || state.status === 'transcoding') {
      return (
        <span className="rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
          代理生成 {Math.round(state.progress)}%
        </span>
      );
    }
    if (state.status === 'ready') {
      return (
        <span className="rounded-full bg-emerald-600/90 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
          流畅预览
        </span>
      );
    }
    if (state.status === 'failed') {
      return (
        <span className="rounded-full bg-rose-600/90 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
          代理失败
        </span>
      );
    }
    return null;
  };

  return (
    <aside
      aria-label="素材库"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`glass-panel relative flex w-[218px] shrink-0 flex-col overflow-hidden transition-colors ${
        isDragActive ? 'ring-2 ring-primary/30 bg-surface/85' : ''
      }`}
    >
      {/* Header matching Figure 1 "+ Import" + sort arrows */}
      <div className="flex items-center justify-between px-3.5 pb-2.5 pt-3">
        <button
          type="button"
          onClick={() => void openImportDialog()}
          disabled={isImporting}
          className="pressable flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-[13px] font-semibold text-ink hover:bg-surface/60 disabled:opacity-60"
        >
          <Plus className="h-4 w-4" />
          <span>{isImporting ? '导入中...' : '导入素材'}</span>
        </button>

        <button
          type="button"
          aria-label="切换素材排序"
          title={
            assetSortMode === 'order'
              ? '当前按导入顺序'
              : assetSortMode === 'asc'
                ? '当前按名称升序'
                : '当前按名称降序'
          }
          onClick={toggleAssetSort}
          className="pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-surface/60 hover:text-ink"
        >
          <ArrowUpDown className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Asset List */}
      <div className="flex-1 space-y-3 overflow-y-auto px-3 pb-3">
        {sortedAssets.length === 0 ? (
          <button
            type="button"
            onClick={() => void openImportDialog()}
            className="flex h-48 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line/15 bg-surface/55 p-4 text-center transition-colors hover:border-line/30 hover:bg-surface/75"
          >
            <span className="glass-chip flex h-10 w-10 items-center justify-center rounded-full text-ink">
              <FilePlus2 className="h-5 w-5" />
            </span>
            <span className="text-[12px] font-semibold text-ink">点击或拖拽导入音视频</span>
            <span className="text-[11px] leading-relaxed text-ink-muted">
              支持 MP4、MOV、MKV、WebM、MP3 等常见格式
            </span>
          </button>
        ) : (
          sortedAssets.map((asset) => {
            const isSelected = asset.id === selectedAssetId;
            const isInWorkspace =
              activeMediaIdsOnTimeline.has(asset.id) || asset.id === selectedAssetId;
            const strip = assetThumbnails[asset.id];
            const thumbSrc = asset.thumbnailUrl || strip?.coverUrl || strip?.frames[0]?.url;
            const resBadge =
              asset.mediaKind === 'audio'
                ? '音频'
                : formatResolutionBadge(asset.summary.width, asset.summary.height);
            const durationText = formatTimecode(asset.summary.durationSec);
            const proxyBadge = getProxyBadge(asset);

            return (
              <div key={asset.id} className="relative">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setOpenMenuId(null);
                    selectAsset(asset.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectAsset(asset.id);
                    }
                  }}
                  className={`group relative aspect-video w-full cursor-pointer overflow-hidden rounded-xl border transition-all ${
                    isSelected
                      ? 'border-primary ring-2 ring-primary/15'
                      : 'border-line/[0.08] hover:border-line-stronger'
                  }`}
                >
                  {asset.mediaKind === 'audio' ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-[#2563EB] to-[#1E40AF] text-white">
                      <Music className="h-6 w-6 opacity-90" />
                      <span className="text-[10px] font-medium opacity-80">
                        {asset.summary.audioCodec.toUpperCase()}
                      </span>
                    </div>
                  ) : thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={asset.fileName}
                      className="h-full w-full object-cover"
                      draggable={false}
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[#18181B] text-[#A1A1AA]">
                      <Video className="h-5 w-5" />
                      <span className="text-[10px]">预览提取中...</span>
                    </div>
                  )}

                  {/* Top-left "已加入" badge matching Figure 1 "Added" */}
                  {isInWorkspace && (
                    <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                      已加入
                    </span>
                  )}

                  {/* Bottom-left proxy badge */}
                  {proxyBadge && <div className="absolute bottom-2 left-2">{proxyBadge}</div>}

                  {/* Bottom-right resolution / duration badge */}
                  <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white backdrop-blur-sm">
                    {resBadge ? `${resBadge} · ${durationText}` : durationText}
                  </span>
                </div>

                {/* Filename + more action menu */}
                <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5">
                  <button
                    type="button"
                    onClick={() => selectAsset(asset.id)}
                    title={asset.fileName}
                    className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-ink-2 hover:text-ink"
                  >
                    {asset.fileName}
                  </button>
                  <button
                    type="button"
                    aria-label={`素材操作 ${asset.fileName}`}
                    onClick={() => setOpenMenuId(openMenuId === asset.id ? null : asset.id)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-fill hover:text-ink"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>

                {openMenuId === asset.id && (
                  <div
                    role="menu"
                    className="glass-panel-strong absolute right-0 top-[calc(100%+2px)] z-30 w-40 rounded-xl p-1"
                  >
                    {asset.mediaKind !== 'audio' ? (
                      <button
                        type="button"
                        onClick={() => {
                          addMediaToTimeline(asset, 'v1');
                          setOpenMenuId(null);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ink-2 hover:bg-fill"
                      >
                        <Video className="h-3.5 w-3.5" />
                        <span>加入 V1 视频轨</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          addMediaToTimeline(asset, 'a2');
                          setOpenMenuId(null);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ink-2 hover:bg-fill"
                      >
                        <FileAudio className="h-3.5 w-3.5" />
                        <span>加入 A2 配乐轨</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        selectAsset(asset.id);
                        setActiveModule('video-info');
                        setOpenMenuId(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ink-2 hover:bg-fill"
                    >
                      <Info className="h-3.5 w-3.5" />
                      <span>查看视频信息</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void window.ffpgx?.app.revealInFinder(asset.filePath);
                        setOpenMenuId(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-ink-2 hover:bg-fill"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>{locateLabel}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        removeAsset(asset.id);
                        setOpenMenuId(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>移出素材库</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Drag overlay */}
      {isDragActive && (
        <div className="pointer-events-none absolute inset-2 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-primary bg-surface/90 backdrop-blur-sm">
          <FilePlus2 className="mb-2 h-7 w-7 text-ink" />
          <span className="text-[13px] font-semibold text-ink">松开即可导入媒体文件</span>
        </div>
      )}
    </aside>
  );
}
