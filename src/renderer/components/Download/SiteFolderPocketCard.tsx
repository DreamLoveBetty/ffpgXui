import { useState, type MouseEvent } from 'react';
import { Globe, MoreHorizontal, Pencil, Trash2, Video } from 'lucide-react';
import type { SiteBookmarkFolder } from '@shared/types';

export interface SiteFolderPocketCardProps {
  folder: SiteBookmarkFolder;
  onOpenFolder: (siteKey: string) => void;
  onBrowseHome: (homeUrl: string) => void;
  onRenameFolder: (siteKey: string, nextName: string) => void;
  onDeleteFolder: (siteKey: string) => void;
}

const FAN_TRANSFORMS: Array<{
  left: string;
  rotate: string;
  hoverRotate: string;
  zIndex: number;
  offsetY: string;
}> = [
  { left: '8%', rotate: '-9deg', hoverRotate: '-13deg', zIndex: 1, offsetY: '6px' },
  { left: '26%', rotate: '-3deg', hoverRotate: '-5deg', zIndex: 2, offsetY: '0px' },
  { left: '46%', rotate: '4deg', hoverRotate: '6deg', zIndex: 3, offsetY: '2px' },
  { left: '61%', rotate: '10deg', hoverRotate: '14deg', zIndex: 4, offsetY: '8px' }
];

function darkenHex(hex: string, amount = 0.16): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - amount)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - amount)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - amount)));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Tactile 3-layer site folder pocket (State 1: 5-column overview grid).
 * Displays a colored back tab, 3–4 recent page thumbnails fanned out of the top opening,
 * and a plump front pocket surface with site title, domain/count, and circular badge.
 */
export function SiteFolderPocketCard({
  folder,
  onOpenFolder,
  onBrowseHome,
  onRenameFolder,
  onDeleteFolder
}: SiteFolderPocketCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(folder.siteName);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const recentPages = folder.pages.slice(0, 4);
  const previewSlots = recentPages.length > 0 ? recentPages : [null, null, null];
  const backColor = darkenHex(folder.color, 0.16);
  const deepColor = darkenHex(folder.color, 0.08);

  const handleCardClick = () => {
    if (isRenaming || menuOpen) return;
    onOpenFolder(folder.siteKey);
  };

  const stopAnd = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    fn();
  };

  const commitRename = () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== folder.siteName) {
      onRenameFolder(folder.siteKey, trimmed);
    }
    setIsRenaming(false);
    setMenuOpen(false);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-site-folder={folder.siteKey}
      aria-label={`打开站点文件夹 ${folder.siteName}，共 ${folder.pages.length} 个收藏`}
      onClick={handleCardClick}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !isRenaming) {
          e.preventDefault();
          onOpenFolder(folder.siteKey);
        }
      }}
      onMouseLeave={() => setMenuOpen(false)}
      className="group relative flex aspect-[1/0.94] w-full cursor-pointer select-none flex-col justify-end pt-7 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-[22px]"
    >
      {/* Layer 1: Folder Back Tab + Back Wall */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 top-[22%] rounded-[20px] transition-transform duration-200 ease-out group-hover:-translate-y-0.5"
        style={{ backgroundColor: backColor }}
      >
        <div
          className="absolute -top-3.5 left-0 h-5 w-[44%] rounded-t-[13px]"
          style={{ backgroundColor: backColor }}
        />
      </div>

      {/* Layer 2: Peeking Fanned Video Thumbnail Cards (3–4 recent items) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-2 top-[4%] bottom-[38%] z-[2]"
      >
        {previewSlots.map((page, index) => {
          const layout = FAN_TRANSFORMS[Math.min(index, FAN_TRANSFORMS.length - 1)]!;
          const thumbUrl = page?.thumbnailUrl && !failedUrls[page.thumbnailUrl] ? page.thumbnailUrl : null;
          return (
            <div
              key={page?.id ?? `placeholder-${index}`}
              className="absolute top-0 h-[76%] w-[34%] overflow-hidden rounded-[10px] border border-white/85 bg-white/95 shadow-[0_6px_14px_rgba(15,23,42,0.18)] transition-transform duration-300 ease-out group-hover:-translate-y-2.5"
              style={{
                left: layout.left,
                zIndex: layout.zIndex,
                transform: `translateY(${layout.offsetY}) rotate(${layout.rotate})`
              }}
            >
              {thumbUrl ? (
                <img
                  src={thumbUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setFailedUrls((prev) => ({ ...prev, [thumbUrl]: true }))}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                <div
                  className="flex h-full w-full flex-col items-center justify-center gap-1 p-1.5"
                  style={{
                    background: `linear-gradient(145deg, rgba(255,255,255,0.96), ${folder.color}22)`
                  }}
                >
                  <Video className="h-3.5 w-3.5 opacity-60" style={{ color: folder.color }} />
                  <span className="line-clamp-2 text-center text-[8px] font-semibold leading-tight text-slate-500">
                    {page?.title ?? folder.siteName}
                  </span>
                </div>
              )}
              {/* Subtle top-right folded page corner highlight */}
              <span
                className="pointer-events-none absolute right-0 top-0 h-2.5 w-2.5 rounded-bl-[4px] bg-white/80 shadow-xs"
                style={{ clipPath: 'polygon(0 0, 100% 100%, 0 100%)' }}
              />
            </div>
          );
        })}
      </div>

      {/* Layer 3: Plump Front Folder Pocket Surface */}
      <div
        className="relative z-10 flex h-[64%] w-full flex-col justify-between rounded-[20px] p-3.5 text-white shadow-[0_10px_24px_-10px_rgba(15,23,42,0.34)] transition-all duration-200 ease-out group-hover:translate-y-[1px] group-hover:shadow-[0_14px_28px_-10px_rgba(15,23,42,0.42)]"
        style={{
          background: `linear-gradient(155deg, ${folder.color} 0%, ${deepColor} 100%)`,
          boxShadow:
            'inset 0 1px 0 rgba(255,255,255,0.38), 0 10px 24px -10px rgba(15,23,42,0.34)'
        }}
      >
        {/* Top Row: Subtle Folder Notch Contour + Quick Actions Trigger */}
        <div className="flex items-start justify-end">
          <div className="relative">
            <button
              type="button"
              aria-label={`更多操作 ${folder.siteName}`}
              onClick={stopAnd(() => setMenuOpen((prev) => !prev))}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-black/15 text-white/90 opacity-0 backdrop-blur-xs transition-opacity hover:bg-black/30 group-hover:opacity-100 focus:opacity-100"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>

            {menuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="glass-panel-strong absolute right-0 top-7 z-30 w-36 rounded-xl p-1 text-[11px] text-ink shadow-xl"
              >
                <button
                  type="button"
                  onClick={stopAnd(() => {
                    setMenuOpen(false);
                    onBrowseHome(folder.homeUrl);
                  })}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-fill"
                >
                  <Globe className="h-3 w-3 text-ink-muted" />
                  <span>内置浏览首页</span>
                </button>
                <button
                  type="button"
                  onClick={stopAnd(() => {
                    setDraftName(folder.siteName);
                    setIsRenaming(true);
                    setMenuOpen(false);
                  })}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-fill"
                >
                  <Pencil className="h-3 w-3 text-ink-muted" />
                  <span>重命名文件夹</span>
                </button>
                <button
                  type="button"
                  onClick={stopAnd(() => {
                    setMenuOpen(false);
                    onDeleteFolder(folder.siteKey);
                  })}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-rose-600 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>删除站点文件夹</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Row: Site Name + Domain/Count (Left) & Circular Badge (Right) */}
        <div className="flex items-end justify-between gap-2">
          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <input
                type="text"
                autoFocus
                aria-label="编辑站点文件夹名称"
                value={draftName}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') {
                    setDraftName(folder.siteName);
                    setIsRenaming(false);
                  }
                }}
                className="w-full rounded-lg bg-white/25 px-1.5 py-0.5 text-[13px] font-bold text-white placeholder:text-white/70 focus:outline-none focus:ring-1 focus:ring-white/80"
              />
            ) : (
              <div className="truncate text-[14px] font-bold leading-snug tracking-tight text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.14)]">
                {folder.siteName}
              </div>
            )}
            <div className="mt-0.5 truncate text-[11px] font-medium text-white/85">
              {folder.domain} · {folder.pages.length} 个
            </div>
          </div>

          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/95 text-[9px] font-black tracking-tight shadow-xs"
            style={{ color: folder.color }}
          >
            {folder.badgeText.slice(0, 4)}
          </span>
        </div>
      </div>
    </div>
  );
}
