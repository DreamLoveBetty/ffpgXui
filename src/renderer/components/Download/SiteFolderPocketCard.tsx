import { useId, useState, type MouseEvent } from 'react';
import { Globe, MoreHorizontal, Pencil, Trash2, Video } from 'lucide-react';
import type { SiteBookmarkFolder, SiteBookmarkPage } from '@shared/types';

export interface SiteFolderPocketCardProps {
  folder: SiteBookmarkFolder;
  onOpenFolder: (siteKey: string) => void;
  onBrowseHome: (homeUrl: string) => void;
  onRenameFolder: (siteKey: string, nextName: string) => void;
  onDeleteFolder: (siteKey: string) => void;
}

interface PreviewSlot {
  key: string;
  page: SiteBookmarkPage | null;
  isBackingSheet: boolean;
  left: string;
  width: string;
  rotate: string;
  offsetY: string;
  zIndex: number;
}

const FOLDER_BACK_PATH =
  'M 0 46 A 18 18 0 0 1 18 28 L 88 28 C 100 28 104 44 116 44 L 222 44 A 18 18 0 0 1 240 62 L 240 198 A 22 22 0 0 1 218 220 L 22 220 A 22 22 0 0 1 0 198 Z';

const FOLDER_FRONT_PATH =
  'M 0 104 A 14 14 0 0 1 14 90 L 124 90 C 136 90 140 78 152 78 L 226 78 A 14 14 0 0 1 240 92 L 240 198 A 22 22 0 0 1 218 220 L 22 220 A 22 22 0 0 1 0 198 Z';

const FOLDER_FRONT_HIGHLIGHT_PATH =
  'M 1.5 101 A 13 13 0 0 1 14 90.75 L 124 90.75 C 136 90.75 140 78.75 152 78.75 L 226 78.75 A 13 13 0 0 1 238.5 89';

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

function darkenHex(hex: string, amount = 0.16): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex;
  const [r, g, b] = rgb.map((c) => Math.max(0, Math.round(c * (1 - amount))));
  return `rgb(${r}, ${g}, ${b})`;
}

function lightenHex(hex: string, amount = 0.05): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex;
  const [r, g, b] = rgb.map((c) => Math.min(255, Math.round(c + (255 - c) * amount)));
  return `rgb(${r}, ${g}, ${b})`;
}

function getBadgeFontClass(text: string): string {
  const hasCjk = /[\u4e00-\u9fff]/.test(text);
  if (hasCjk && text.length >= 3) {
    return 'text-[8.5px] font-bold tracking-tighter';
  }
  if (text.length <= 2) {
    return 'text-[10px] font-black tracking-tight';
  }
  return 'text-[9px] font-extrabold tracking-tight';
}

function buildPreviewSlots(recentPages: SiteBookmarkPage[]): PreviewSlot[] {
  const count = recentPages.length;
  if (count === 0) {
    return [
      {
        key: 'empty-0',
        page: null,
        isBackingSheet: false,
        left: '13%',
        width: '36%',
        rotate: '-8deg',
        offsetY: '6px',
        zIndex: 1
      },
      {
        key: 'empty-1',
        page: null,
        isBackingSheet: false,
        left: '32%',
        width: '36%',
        rotate: '-1deg',
        offsetY: '0px',
        zIndex: 2
      },
      {
        key: 'empty-2',
        page: null,
        isBackingSheet: false,
        left: '51%',
        width: '36%',
        rotate: '7deg',
        offsetY: '5px',
        zIndex: 3
      }
    ];
  }

  if (count === 1) {
    const first = recentPages[0]!;
    return [
      {
        key: 'backing-left',
        page: null,
        isBackingSheet: true,
        left: '15%',
        width: '38%',
        rotate: '-8deg',
        offsetY: '6px',
        zIndex: 1
      },
      {
        key: 'backing-right',
        page: null,
        isBackingSheet: true,
        left: '47%',
        width: '38%',
        rotate: '7deg',
        offsetY: '5px',
        zIndex: 2
      },
      {
        key: first.id,
        page: first,
        isBackingSheet: false,
        left: '28%',
        width: '42%',
        rotate: '-2deg',
        offsetY: '0px',
        zIndex: 3
      }
    ];
  }

  if (count === 2) {
    return [
      {
        key: 'backing-right',
        page: null,
        isBackingSheet: true,
        left: '49%',
        width: '37%',
        rotate: '8deg',
        offsetY: '6px',
        zIndex: 1
      },
      {
        key: recentPages[0]!.id,
        page: recentPages[0]!,
        isBackingSheet: false,
        left: '16%',
        width: '39%',
        rotate: '-6deg',
        offsetY: '4px',
        zIndex: 2
      },
      {
        key: recentPages[1]!.id,
        page: recentPages[1]!,
        isBackingSheet: false,
        left: '35%',
        width: '39%',
        rotate: '3deg',
        offsetY: '1px',
        zIndex: 3
      }
    ];
  }

  if (count === 3) {
    return [
      {
        key: recentPages[0]!.id,
        page: recentPages[0]!,
        isBackingSheet: false,
        left: '13%',
        width: '36%',
        rotate: '-8deg',
        offsetY: '6px',
        zIndex: 1
      },
      {
        key: recentPages[1]!.id,
        page: recentPages[1]!,
        isBackingSheet: false,
        left: '32%',
        width: '36%',
        rotate: '-1deg',
        offsetY: '0px',
        zIndex: 2
      },
      {
        key: recentPages[2]!.id,
        page: recentPages[2]!,
        isBackingSheet: false,
        left: '51%',
        width: '36%',
        rotate: '7deg',
        offsetY: '5px',
        zIndex: 3
      }
    ];
  }

  return [
    {
      key: recentPages[0]!.id,
      page: recentPages[0]!,
      isBackingSheet: false,
      left: '11%',
      width: '34%',
      rotate: '-9deg',
      offsetY: '7px',
      zIndex: 1
    },
    {
      key: recentPages[1]!.id,
      page: recentPages[1]!,
      isBackingSheet: false,
      left: '26%',
      width: '34%',
      rotate: '-3deg',
      offsetY: '1px',
      zIndex: 2
    },
    {
      key: recentPages[2]!.id,
      page: recentPages[2]!,
      isBackingSheet: false,
      left: '42%',
      width: '34%',
      rotate: '4deg',
      offsetY: '2px',
      zIndex: 3
    },
    {
      key: recentPages[3]!.id,
      page: recentPages[3]!,
      isBackingSheet: false,
      left: '56%',
      width: '34%',
      rotate: '9deg',
      offsetY: '8px',
      zIndex: 4
    }
  ];
}

/**
 * Tactile 3-layer site folder pocket (State 1: 5-column overview grid).
 * Uses seamless single-path SVGs for the back tab wall and S-curve front pocket,
 * sandwiching count-aware balanced peeking thumbnails.
 */
export function SiteFolderPocketCard({
  folder,
  onOpenFolder,
  onBrowseHome,
  onRenameFolder,
  onDeleteFolder
}: SiteFolderPocketCardProps) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const backGradId = `folder-back-${rawId}`;
  const frontGradId = `folder-front-${rawId}`;

  const [menuOpen, setMenuOpen] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(folder.siteName);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const recentPages = folder.pages.slice(0, 4);
  const previewSlots = buildPreviewSlots(recentPages);

  const backTopColor = darkenHex(folder.color, 0.16);
  const backBottomColor = darkenHex(folder.color, 0.25);
  const frontTopColor = lightenHex(folder.color, 0.05);
  const frontBottomColor = darkenHex(folder.color, 0.1);
  const badgeLabel = folder.badgeText.slice(0, 4);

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
      className={`group relative aspect-[240/220] w-full cursor-pointer select-none rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
        menuOpen ? 'z-30' : 'z-0'
      }`}
    >
      {/* Layer 1: Seamless Single-Path SVG Back Wall & Smooth S-Curve Tab */}
      <svg
        viewBox="0 0 240 220"
        aria-hidden="true"
        data-testid="folder-back-svg"
        className="pointer-events-none absolute inset-0 h-full w-full drop-shadow-[0_12px_22px_rgba(15,23,42,0.16)] transition-transform duration-200 ease-out group-hover:-translate-y-0.5"
      >
        <defs>
          <linearGradient id={backGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={backTopColor} />
            <stop offset="100%" stopColor={backBottomColor} />
          </linearGradient>
        </defs>
        <path d={FOLDER_BACK_PATH} fill={`url(#${backGradId})`} />
      </svg>

      {/* Layer 2: Count-Aware Balanced Peeking Thumbnail Cards */}
      <div
        aria-hidden="true"
        data-testid="folder-preview-fan"
        className="pointer-events-none absolute inset-0 z-[2]"
      >
        {previewSlots.map((slot) => {
          const thumbUrl =
            slot.page?.thumbnailUrl && !failedUrls[slot.page.thumbnailUrl]
              ? slot.page.thumbnailUrl
              : null;

          return (
            <div
              key={slot.key}
              data-preview-kind={slot.isBackingSheet ? 'backing' : 'card'}
              className="absolute top-[8%] h-[54%] transition-transform duration-300 ease-out group-hover:-translate-y-2.5"
              style={{
                left: slot.left,
                width: slot.width,
                zIndex: slot.zIndex
              }}
            >
              <div
                className={`h-full w-full overflow-hidden rounded-[11px] border-[1.5px] shadow-[0_6px_14px_rgba(15,23,42,0.18)] ${
                  slot.isBackingSheet
                    ? 'border-white/75 bg-white/80'
                    : 'border-white/90 bg-white'
                }`}
                style={{
                  transform: `translateY(${slot.offsetY}) rotate(${slot.rotate})`
                }}
              >
                {slot.isBackingSheet ? (
                  <div
                    className="h-full w-full"
                    style={{
                      background: `linear-gradient(155deg, rgba(255,255,255,0.92), ${folder.color}1C)`
                    }}
                  />
                ) : thumbUrl ? (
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
                      {slot.page?.title ?? folder.siteName}
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Layer 3: Seamless Single-Path SVG S-Curve Front Pocket */}
      <svg
        viewBox="0 0 240 220"
        aria-hidden="true"
        data-testid="folder-front-svg"
        className="pointer-events-none absolute inset-0 z-10 h-full w-full drop-shadow-[0_-4px_8px_rgba(15,23,42,0.14)] transition-transform duration-200 ease-out group-hover:translate-y-[1px]"
      >
        <defs>
          <linearGradient id={frontGradId} x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stopColor={frontTopColor} />
            <stop offset="100%" stopColor={frontBottomColor} />
          </linearGradient>
        </defs>
        <path d={FOLDER_FRONT_PATH} fill={`url(#${frontGradId})`} />
        <path
          d={FOLDER_FRONT_HIGHLIGHT_PATH}
          fill="none"
          stroke="rgba(255,255,255,0.32)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>

      {/* Layer 4: Interactive Pocket Surface Content */}
      <div className="absolute inset-x-0 bottom-0 top-[36%] z-20 flex flex-col justify-between p-3.5 text-white transition-transform duration-200 ease-out group-hover:translate-y-[1px]">
        {/* Top Row: Quick Actions Trigger */}
        <div className="flex items-start justify-end">
          <div className="relative">
            <button
              type="button"
              aria-label={`更多操作 ${folder.siteName}`}
              onClick={stopAnd(() => setMenuOpen((prev) => !prev))}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-black/15 text-white/90 opacity-0 backdrop-blur-sm transition-opacity hover:bg-black/30 group-hover:opacity-100 focus:opacity-100"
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

        {/* Bottom Row: Site Name + Domain/Count (Left) & Frosted Ring Circular Badge (Right) */}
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
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/45 bg-white/[0.18] px-0.5 leading-none text-white shadow-sm backdrop-blur-sm ${getBadgeFontClass(
              badgeLabel
            )}`}
          >
            {badgeLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
