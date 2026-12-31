import { useMemo, useState } from 'react';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import type { SiteBookmarkFolder } from '@shared/types';

export interface SiteFolderSidebarProps {
  folders: SiteBookmarkFolder[];
  selectedSiteKey: string | null;
  onBackToOverview: () => void;
  onSelectFolder: (siteKey: string) => void;
  onQuickAddUrl: (rawUrl: string) => Promise<boolean>;
}

function darkenMiniHex(hex: string, amount = 0.18): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - amount)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - amount)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - amount)));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Miniature tactile folder icon used inside the middle column drawer.
 */
export function MiniFolderGlyph({ color }: { color: string }) {
  const backColor = darkenMiniHex(color, 0.18);
  return (
    <svg
      viewBox="0 0 36 32"
      aria-hidden="true"
      data-testid="mini-folder-svg"
      className="h-8 w-9 shrink-0"
    >
      {/* Seamless Back Wall + S-Curve Tab */}
      <path
        d="M 1 8 A 3 3 0 0 1 4 5 L 14 5 C 16 5 16.8 8 18.8 8 L 32 8 A 3 3 0 0 1 35 11 L 35 27 A 3.5 3.5 0 0 1 31.5 30.5 L 4.5 30.5 A 3.5 3.5 0 0 1 1 27 Z"
        fill={backColor}
      />
      {/* Mini Peeking Paper Sheets */}
      <rect
        x="7"
        y="7.5"
        width="10.5"
        height="11.5"
        rx="2"
        fill="#FFFFFF"
        stroke="rgba(15,23,42,0.08)"
        strokeWidth="0.6"
        transform="rotate(-8 12.25 13.25)"
      />
      <rect
        x="17.5"
        y="7"
        width="10.5"
        height="11.5"
        rx="2"
        fill="#FFFFFF"
        stroke="rgba(15,23,42,0.08)"
        strokeWidth="0.6"
        transform="rotate(7 22.75 12.75)"
      />
      {/* Seamless Front Pocket with S-Curve Lip */}
      <path
        d="M 1 15.5 A 2.5 2.5 0 0 1 3.5 13 L 19 13 C 21 13 21.8 11 23.8 11 L 32.5 11 A 2.5 2.5 0 0 1 35 13.5 L 35 27 A 3.5 3.5 0 0 1 31.5 30.5 L 4.5 30.5 A 3.5 3.5 0 0 1 1 27 Z"
        fill={color}
      />
      <path
        d="M 2 14.8 A 2.2 2.2 0 0 1 3.5 13.4 L 19 13.4 C 21 13.4 21.8 11.4 23.8 11.4 L 32.5 11.4 A 2.2 2.2 0 0 1 34 12.8"
        fill="none"
        stroke="rgba(255,255,255,0.34)"
        strokeWidth="0.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Middle column drawer (matching `AssetDrawer` proportions) shown when a site folder is expanded
 * in the 3-column bookmark view.
 */
export function SiteFolderSidebar({
  folders,
  selectedSiteKey,
  onBackToOverview,
  onSelectFolder,
  onQuickAddUrl
}: SiteFolderSidebarProps) {
  const [filterText, setFilterText] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [quickUrl, setQuickUrl] = useState('');

  const filteredFolders = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter(
      (f) => f.siteName.toLowerCase().includes(q) || f.domain.toLowerCase().includes(q)
    );
  }, [folders, filterText]);

  const handleSubmitQuickAdd = async () => {
    const trimmed = quickUrl.trim();
    if (!trimmed) return;
    const ok = await onQuickAddUrl(trimmed);
    if (ok) {
      setQuickUrl('');
      setShowAddForm(false);
    }
  };

  return (
    <aside
      aria-label="站点收藏文件夹列表"
      className="glass-panel flex w-[224px] shrink-0 flex-col overflow-hidden"
    >
      {/* Top Bar: Back to Folder Overview + Quick Add */}
      <div className="flex items-center justify-between border-b border-line/[0.07] px-3 py-2.5">
        <button
          type="button"
          onClick={onBackToOverview}
          className="pressable flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[12px] font-semibold text-ink hover:bg-surface/65"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>全部文件夹</span>
        </button>

        <button
          type="button"
          aria-label="快速添加收藏网址"
          title="粘贴网址加入收藏"
          onClick={() => setShowAddForm((prev) => !prev)}
          className="glass-chip pressable flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 hover:text-ink"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Optional Inline Quick-Add Input */}
      {showAddForm && (
        <div className="border-b border-line/[0.07] bg-surface/55 p-2.5">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              aria-label="侧栏快速收藏网址"
              value={quickUrl}
              onChange={(e) => setQuickUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSubmitQuickAdd();
                if (e.key === 'Escape') setShowAddForm(false);
              }}
              placeholder="输入网址自动归类..."
              className="glass-input min-w-0 flex-1 rounded-lg px-2 py-1 text-[11px] text-ink placeholder:text-ink-subtle"
            />
            <button
              type="button"
              onClick={() => void handleSubmitQuickAdd()}
              className="pressable shrink-0 rounded-lg bg-primary px-2 py-1 text-[10px] font-semibold text-on-primary"
            >
              添加
            </button>
          </div>
        </div>
      )}

      {/* Section Title + Optional Search */}
      <div className="space-y-2 px-3 pb-2 pt-2.5">
        <div className="flex items-center justify-between text-[11px] font-semibold text-ink-muted">
          <span>站点文件夹 ({folders.length})</span>
        </div>
        {folders.length > 4 && (
          <div className="glass-input flex items-center gap-1.5 rounded-xl px-2.5 py-1">
            <Search className="h-3 w-3 shrink-0 text-ink-subtle" />
            <input
              type="text"
              aria-label="筛选站点文件夹"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="筛选站点..."
              className="min-w-0 flex-1 bg-transparent text-[11px] text-ink placeholder:text-ink-subtle focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* Scrollable Folder Items */}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2.5 pb-2.5">
        {filteredFolders.map((folder) => {
          const active = folder.siteKey === selectedSiteKey;
          return (
            <button
              key={folder.siteKey}
              type="button"
              aria-current={active ? 'true' : undefined}
              onClick={() => onSelectFolder(folder.siteKey)}
              className={`pressable relative flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left transition-all ${
                active
                  ? 'glass-segment-thumb text-ink shadow-xs'
                  : 'text-ink-2 hover:bg-surface/55 hover:text-ink'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-1 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full"
                  style={{ backgroundColor: folder.color }}
                />
              )}
              <MiniFolderGlyph color={folder.color} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-semibold leading-tight text-ink">
                  {folder.siteName}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-ink-muted">{folder.domain}</div>
              </div>
              <span className="glass-chip shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums text-ink-3">
                {folder.pages.length}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
