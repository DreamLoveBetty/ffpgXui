import { useMemo, useState } from 'react';
import { ArrowLeft, Globe, ListVideo, Plus, Search } from 'lucide-react';
import type { SiteBookmarkFolder } from '@shared/types';

export interface SiteFolderSidebarProps {
  folders: SiteBookmarkFolder[];
  selectedSiteKey: string | null;
  browserOpen: boolean;
  onBackToOverview: () => void;
  onSelectFolder: (siteKey: string) => void;
  onQuickAddUrl: (rawUrl: string) => Promise<boolean>;
  onGoToQueue: () => void;
  onGoToBrowser: () => void;
}

/**
 * Miniature tactile folder icon used inside the middle column drawer.
 */
export function MiniFolderGlyph({ color }: { color: string }) {
  return (
    <span className="relative inline-flex h-8 w-9 shrink-0 items-end justify-center" aria-hidden="true">
      {/* Back plate + tab */}
      <span
        className="absolute inset-x-0.5 bottom-0.5 top-2 rounded-[6px] opacity-75"
        style={{ backgroundColor: color }}
      />
      <span
        className="absolute left-0.5 top-1 h-2 w-4 rounded-t-[4px] opacity-80"
        style={{ backgroundColor: color }}
      />
      {/* Tiny peeking paper cards */}
      <span className="absolute left-2 top-1.5 h-3.5 w-2.5 -rotate-6 rounded-[2px] border border-black/5 bg-white/95 shadow-2xs" />
      <span className="absolute right-2 top-1 h-3.5 w-2.5 rotate-6 rounded-[2px] border border-black/5 bg-white/95 shadow-2xs" />
      {/* Front pocket */}
      <span
        className="relative z-10 h-5 w-full rounded-[7px] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]"
        style={{ backgroundColor: color }}
      />
    </span>
  );
}

/**
 * Middle column drawer (matching `AssetDrawer` proportions) shown when a site folder is expanded
 * or while browsing in the inline browser.
 */
export function SiteFolderSidebar({
  folders,
  selectedSiteKey,
  browserOpen,
  onBackToOverview,
  onSelectFolder,
  onQuickAddUrl,
  onGoToQueue,
  onGoToBrowser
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

      {/* Bottom Quick Navigation Footer */}
      <div className="grid grid-cols-2 gap-1.5 border-t border-line/[0.07] p-2.5">
        <button
          type="button"
          onClick={onGoToQueue}
          className="glass-chip pressable flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[10px] font-semibold text-ink-2 hover:text-ink"
        >
          <ListVideo className="h-3 w-3" />
          <span>下载队列</span>
        </button>
        <button
          type="button"
          onClick={onGoToBrowser}
          className={`pressable flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[10px] font-semibold transition-colors ${
            browserOpen
              ? 'bg-primary text-on-primary'
              : 'glass-chip text-ink-2 hover:text-ink'
          }`}
        >
          <Globe className="h-3 w-3" />
          <span>内置浏览器</span>
        </button>
      </div>
    </aside>
  );
}
