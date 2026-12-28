import { useState } from 'react';
import { Download, FilePlus2, Play, Trash2, Video } from 'lucide-react';
import type { SiteBookmarkFolder, SiteBookmarkPage } from '@shared/types';
import { formatTimecode } from '@renderer/utils/formatters';

export interface SiteBookmarkPageCardProps {
  folder: SiteBookmarkFolder;
  page: SiteBookmarkPage;
  downloadedOutputPath?: string;
  onBrowsePage: (url: string) => void;
  onDownloadPage: (url: string) => void;
  onImportLocalVideo?: (filePath: string) => void;
  onRemovePage: (siteKey: string, pageId: string) => void;
}

function formatBookmarkDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${mm}-${dd}`;
  } catch {
    return '';
  }
}

/**
 * Detailed bookmark page card rendered in a 4-column grid (`grid-cols-4`) inside the expanded
 * 3-column site bookmark view.
 */
export function SiteBookmarkPageCard({
  folder,
  page,
  downloadedOutputPath,
  onBrowsePage,
  onDownloadPage,
  onImportLocalVideo,
  onRemovePage
}: SiteBookmarkPageCardProps) {
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const showThumb = Boolean(page.thumbnailUrl && failedThumbUrl !== page.thumbnailUrl);
  const localPath = downloadedOutputPath || page.downloadedPath;
  const isDownloaded = Boolean(localPath);
  const dateLabel = formatBookmarkDate(page.updatedAt || page.createdAt);

  const metaParts: string[] = [];
  if (page.author) metaParts.push(page.author);
  if (page.resolution) metaParts.push(page.resolution);
  if (dateLabel) metaParts.push(dateLabel);
  const metaLine = metaParts.length > 0 ? metaParts.join(' · ') : folder.domain;

  return (
    <article
      data-bookmark-card={page.id}
      className="group flex flex-col overflow-hidden rounded-2xl border border-line/[0.08] bg-surface/85 shadow-[0_6px_18px_-12px_rgba(15,23,42,0.22)] transition-all hover:border-line/[0.16] hover:bg-surface"
    >
      {/* 16:9 Thumbnail Preview (clickable -> opens in built-in browser) */}
      <button
        type="button"
        onClick={() => onBrowsePage(page.url)}
        title={`在内置浏览器中打开：${page.title}`}
        className="relative aspect-video w-full overflow-hidden bg-fill/80 text-left focus:outline-none"
      >
        {showThumb ? (
          <img
            src={page.thumbnailUrl}
            alt={page.title}
            referrerPolicy="no-referrer"
            onError={() => setFailedThumbUrl(page.thumbnailUrl ?? null)}
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
            draggable={false}
          />
        ) : (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-1.5"
            style={{
              background: `linear-gradient(145deg, ${folder.color}1E, ${folder.color}08)`
            }}
          >
            <Video className="h-6 w-6 opacity-70" style={{ color: folder.color }} />
            <span className="text-[10px] font-bold tracking-wide text-ink-muted">
              {folder.badgeText}
            </span>
          </div>
        )}

        {/* Top-Left Status Badge */}
        <span
          className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-semibold backdrop-blur-md ${
            isDownloaded
              ? 'bg-emerald-600/90 text-white'
              : 'bg-black/45 text-white'
          }`}
        >
          {isDownloaded ? '已下载' : page.isHomePage ? '站点首页' : '已收藏'}
        </span>

        {/* Bottom-Right Duration Badge */}
        {typeof page.durationSec === 'number' && page.durationSec > 0 && (
          <span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
            {formatTimecode(page.durationSec)}
          </span>
        )}
      </button>

      {/* Detailed Metadata + Action Bar */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
        <div className="space-y-1">
          <h3
            title={page.title}
            className="line-clamp-2 min-h-[34px] text-[12px] font-bold leading-[1.4] text-ink"
          >
            {page.title}
          </h3>
          <div className="truncate text-[10px] text-ink-muted" title={metaLine}>
            {metaLine}
          </div>
        </div>

        <div className="flex items-center justify-between gap-1.5 pt-1">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onBrowsePage(page.url)}
              className="pressable flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-[10px] font-semibold text-on-primary hover:bg-primary-hover"
            >
              <Play className="h-2.5 w-2.5 fill-current" />
              <span>内置浏览</span>
            </button>

            {isDownloaded && localPath && onImportLocalVideo ? (
              <button
                type="button"
                title="导入已下载视频到素材库"
                onClick={() => onImportLocalVideo(localPath)}
                className="glass-chip pressable flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium text-ink hover:bg-surface"
              >
                <FilePlus2 className="h-2.5 w-2.5" />
                <span>素材库</span>
              </button>
            ) : (
              <button
                type="button"
                title="立即下载该页面视频"
                onClick={() => onDownloadPage(page.url)}
                className="glass-chip pressable flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium text-ink hover:bg-surface"
              >
                <Download className="h-2.5 w-2.5" />
                <span>下载</span>
              </button>
            )}
          </div>

          <button
            type="button"
            aria-label={`移除收藏 ${page.title}`}
            title="从该文件夹移除"
            onClick={() => onRemovePage(folder.siteKey, page.id)}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-rose-500/10 hover:text-rose-600"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    </article>
  );
}
