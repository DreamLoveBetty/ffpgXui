import { useEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import { ArrowUpRight, Globe, Layers, Search, Sparkles, X } from 'lucide-react';
import {
  SUPPORTED_PRIMARY_SITE_COUNT,
  SUPPORTED_SITES,
  type SupportedSiteEntry
} from '@renderer/data/supportedSites';

export interface SupportedSitesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSite: (url: string) => void;
}

type SiteFilterTab = 'all' | 'featured' | 'core' | 'popular' | 'adult';

const CHUNK_SIZE = 120;

const FEATURED_ADULT_DOMAINS = new Set([
  'pornhub.com',
  'xvideos.com',
  'xhamster.com',
  'xnxx.com',
  'spankbang.com',
  'missav.com',
  'jable.tv',
  'hanime1.me',
  'redtube.com',
  'youporn.com',
  'eporner.com',
  'chaturbate.com'
]);

const CATEGORY_DOT_COLORS: Record<SupportedSiteEntry['category'], string> = {
  core: '#EA580C',
  popular: '#2563EB',
  adult: '#E11D48',
  general: '#64748B'
};

function getSiteMonogram(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const asciiAlnum = trimmed.match(/[A-Za-z0-9]/g);
  if (asciiAlnum && asciiAlnum.length >= 2 && /^[A-Za-z0-9]/.test(trimmed)) {
    return `${asciiAlnum[0]}${asciiAlnum[1]}`.toUpperCase();
  }
  return Array.from(trimmed).slice(0, 2).join('').toUpperCase();
}

function resolveDirectVisitUrl(rawQuery: string): string | null {
  const trimmed = rawQuery.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.includes('.') &&
      parsed.hostname.length >= 4
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function SupportedSitesModal({
  isOpen,
  onClose,
  onSelectSite
}: SupportedSitesModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SiteFilterTab>('all');
  const [uniqueDomainsOnly, setUniqueDomainsOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(CHUNK_SIZE);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    setVisibleCount(CHUNK_SIZE);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [searchQuery, activeTab, uniqueDomainsOnly, isOpen]);

  const tabCounts = useMemo(() => {
    let featured = 0;
    let core = 0;
    let popular = 0;
    let adult = 0;
    for (const site of SUPPORTED_SITES) {
      if (site.category === 'core') {
        core += 1;
        if (site.isPrimary) featured += 1;
      } else if (site.category === 'popular') {
        popular += 1;
        if (site.isPrimary) featured += 1;
      } else if (site.category === 'adult') {
        adult += 1;
        if (site.isPrimary && FEATURED_ADULT_DOMAINS.has(site.domain)) {
          featured += 1;
        }
      }
    }
    return {
      all: SUPPORTED_SITES.length,
      featured,
      core,
      popular,
      adult
    };
  }, []);

  const filteredSites = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return SUPPORTED_SITES.filter((site) => {
      if (uniqueDomainsOnly && !site.isPrimary) {
        return false;
      }
      if (activeTab === 'core' && site.category !== 'core') {
        return false;
      }
      if (activeTab === 'popular' && site.category !== 'popular') {
        return false;
      }
      if (activeTab === 'adult' && site.category !== 'adult') {
        return false;
      }
      if (activeTab === 'featured') {
        const isFeatured =
          site.isPrimary &&
          (site.category === 'core' ||
            site.category === 'popular' ||
            (site.category === 'adult' && FEATURED_ADULT_DOMAINS.has(site.domain)));
        if (!isFeatured) return false;
      }
      if (q) {
        const hay = `${site.name} ${site.id} ${site.url} ${site.domain} ${site.desc ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [searchQuery, activeTab, uniqueDomainsOnly]);

  const visibleSites = useMemo(
    () => filteredSites.slice(0, visibleCount),
    [filteredSites, visibleCount]
  );

  const directVisitUrl = useMemo(() => resolveDirectVisitUrl(searchQuery), [searchQuery]);

  if (!isOpen) return null;

  const remainingCount = Math.max(0, filteredSites.length - visibleSites.length);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    if (remainingCount <= 0) return;
    const el = event.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 320) {
      setVisibleCount((prev) => Math.min(filteredSites.length, prev + CHUNK_SIZE));
    }
  };

  const tabs: Array<{ id: SiteFilterTab; label: string; count: number }> = [
    { id: 'all', label: '全部站点', count: tabCounts.all },
    { id: 'featured', label: '常用精选', count: tabCounts.featured },
    { id: 'core', label: '核心平台', count: tabCounts.core },
    { id: 'popular', label: '主流影视/社交', count: tabCounts.popular },
    { id: 'adult', label: '18+ 站点', count: tabCounts.adult }
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="支持的 1,700+ 站点地址列表"
      className="glass-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-panel-strong flex h-[82vh] max-h-[760px] w-full max-w-4xl flex-col overflow-hidden rounded-[24px]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line/[0.07] px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="glass-chip mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center !rounded-xl text-ink">
              <Globe className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-bold text-ink">支持的 1,700+ 站点地址目录</h2>
                <span className="glass-chip rounded-full px-2.5 py-0.5 text-[10px] font-semibold tabular-nums text-ink-3">
                  共 {SUPPORTED_SITES.length.toLocaleString()} 个站点解析器 ·{' '}
                  {SUPPORTED_PRIMARY_SITE_COUNT.toLocaleString()} 个独立主站
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                点击任意站点卡片或网址即可直接跳转至内置浏览器访问，支持边逛边收藏及携带会话 Cookie 一键下载当前页视频
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="关闭支持站点列表"
            onClick={onClose}
            className="glass-chip pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-3 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="space-y-2.5 border-b border-line/[0.07] bg-surface/40 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="glass-composer flex min-w-[220px] flex-1 items-center gap-2 rounded-xl px-3 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
              <input
                type="text"
                autoFocus
                aria-label="搜索支持站点"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索站点名称、域名或网址（如 YouTube、B站、PornHub、10play、vimeo.com）..."
                className="min-w-0 flex-1 border-0 bg-transparent text-[12px] text-ink placeholder:text-ink-subtle shadow-none focus:outline-none focus:ring-0"
              />
              {searchQuery.trim() && (
                <button
                  type="button"
                  aria-label="清空站点搜索"
                  onClick={() => setSearchQuery('')}
                  className="rounded-md p-0.5 text-ink-muted hover:bg-fill hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              aria-pressed={uniqueDomainsOnly}
              onClick={() => setUniqueDomainsOnly((prev) => !prev)}
              title="隐藏同域名下的播放列表、分集、搜索等子解析器条目"
              className={`pressable flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-medium transition-colors ${
                uniqueDomainsOnly
                  ? 'border-primary/30 bg-primary/10 text-ink'
                  : 'glass-chip text-ink-muted hover:text-ink'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>仅看独立主站</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="支持站点分类"
              className="glass-segment-track flex flex-wrap items-center gap-1 rounded-xl p-1"
            >
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] transition-all ${
                      active
                        ? 'glass-segment-thumb font-semibold text-ink'
                        : 'font-medium text-ink-3 hover:text-ink'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="rounded-full bg-fill px-1.5 py-0.2 text-[9px] tabular-nums text-ink-muted">
                      {tab.count.toLocaleString()}
                    </span>
                  </button>
                );
              })}
            </div>

            <span className="text-[11px] tabular-nums text-ink-muted">
              当前显示 {filteredSites.length.toLocaleString()} 个站点
            </span>
          </div>
        </div>

        {/* Scrollable Site Grid */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="min-h-0 flex-1 overflow-y-auto p-4"
        >
          {filteredSites.length === 0 ? (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-line/[0.14] bg-surface/40 p-6 text-center">
              <Globe className="mb-2.5 h-8 w-8 text-ink-subtle" />
              <div className="text-[13px] font-semibold text-ink">
                未匹配到包含「{searchQuery.trim()}」的内置站点条目
              </div>
              <div className="mt-1 max-w-md text-[11px] leading-relaxed text-ink-muted">
                即使站点不在预设列表中，yt-dlp 通用引擎也支持绝大多数标准 HLS (.m3u8) / MP4 网页视频解析。
              </div>
              {directVisitUrl && (
                <button
                  type="button"
                  onClick={() => onSelectSite(directVisitUrl)}
                  className="pressable mt-3 flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-[11px] font-semibold text-on-primary hover:bg-primary-hover"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>在内置浏览器中打开 {directVisitUrl}</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                data-testid="supported-sites-grid"
                className="grid grid-cols-1 content-start gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
              >
                {visibleSites.map((site) => (
                  <button
                    key={site.id}
                    type="button"
                    onClick={() => onSelectSite(site.url)}
                    title={`点击在内置浏览器中打开 ${site.url}`}
                    className="group pressable flex min-w-0 items-center gap-2.5 rounded-2xl border border-line/[0.08] bg-surface/65 px-3 py-2.5 text-left transition-all hover:border-primary/30 hover:bg-surface/95"
                  >
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[10px] font-bold tracking-tight text-white shadow-sm"
                      style={{ backgroundColor: CATEGORY_DOT_COLORS[site.category] }}
                      aria-hidden="true"
                    >
                      {getSiteMonogram(site.name)}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-semibold text-ink">
                          {site.name}
                        </span>
                        {site.category === 'core' && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                            核心
                          </span>
                        )}
                        {!site.isPrimary && (
                          <span className="shrink-0 rounded-full bg-fill px-1.5 py-0.2 text-[9px] font-medium text-ink-muted">
                            子解析
                          </span>
                        )}
                        {site.broken && (
                          <span className="shrink-0 rounded-full bg-rose-500/12 px-1.5 py-0.2 text-[9px] font-medium text-rose-600">
                            上游维护
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted group-hover:text-ink-2">
                        {site.url}
                      </div>

                      {site.desc && (
                        <div className="mt-0.5 truncate text-[10px] text-ink-subtle">
                          {site.desc}
                        </div>
                      )}
                    </div>

                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition-colors group-hover:bg-primary/10 group-hover:text-ink"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </span>
                  </button>
                ))}
              </div>

              {remainingCount > 0 && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleCount((prev) => Math.min(filteredSites.length, prev + CHUNK_SIZE))
                    }
                    className="glass-chip pressable rounded-full px-4 py-1.5 text-[11px] font-semibold text-ink-2 hover:bg-surface hover:text-ink"
                  >
                    加载更多站点（剩余 {remainingCount.toLocaleString()} 个）
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/[0.07] bg-surface/50 px-5 py-3">
          <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              内置 yt-dlp 通用引擎同时支持未列出的标准 HLS (.m3u8) / MP4 视频网页解析，点击任意站点即可内置访问
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="glass-chip pressable rounded-full px-4 py-1.5 text-[11px] font-semibold text-ink-2 hover:text-ink"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
