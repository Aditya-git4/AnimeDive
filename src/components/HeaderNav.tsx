import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, CalendarDays, Compass, History, Home, Play, Search, User, X } from 'lucide-react';
import type { AnimeMedia, AppView, SiteMode, UserProfile } from '../types/anime';
import { getDisplayTitle } from '../types/anime';
import { searchAnime } from '../services/animeApi';
import { AnimatedBrandLogo } from './AnimatedBrandLogo';
import { SafeImage } from './SafeImage';
import { useBodyScrollLock } from '../services/useBodyScrollLock';
import { getAvatarUrl } from '../data/avatars';

interface HeaderNavProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  user: UserProfile;
  siteMode: SiteMode;
  onToggleSiteMode: () => void;
  onOpenAccount: () => void;
  searchOpen: boolean;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode?: number) => void;
  onOpenDiscover: () => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'discover', label: 'Discover' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'history', label: 'History' },
];

const MOBILE_TABS: { id: AppView; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'history', label: 'History', icon: History },
];

export function HeaderNav({
  activeView,
  onNavigate,
  user,
  siteMode,
  onToggleSiteMode,
  onOpenAccount,
  searchOpen,
  onOpenSearch,
  onCloseSearch,
  onSelectAnime,
  onPlayAnime,
  onOpenDiscover,
}: HeaderNavProps) {
  const isHindi = siteMode === 'hi';
  useBodyScrollLock(searchOpen);
  const navItems = NAV_ITEMS.filter((item) => !(siteMode === 'hi' && item.id === 'schedule'));
  const mobileTabs = MOBILE_TABS.filter((tab) => !(siteMode === 'hi' && tab.id === 'schedule'));

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AnimeMedia[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      setQuery('');
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseSearch();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        onCloseSearch();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [searchOpen, onCloseSearch]);

  useEffect(() => {
    if (!searchOpen) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const data = await searchAnime(
        {
          q: query.trim(),
          format: 'All',
          genre: 'All',
          sort: query.trim() ? 'POPULARITY_DESC' : 'TRENDING_DESC',
          page: 1,
        },
        siteMode
      );
      if (active) {
        setResults(data.items.slice(0, 8));
        setLoading(false);
      }
    }, query.trim() ? 200 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, searchOpen, siteMode]);

  return (
    <>
      <header className="glass-bar sticky top-0 z-40 h-14 border-b pt-safe">
        <div className="mx-auto flex h-full max-w-[1380px] items-center justify-between gap-2.5 px-3.5 sm:gap-6 sm:px-6 lg:gap-8 lg:px-8">
          {/* Zone 1: Animated Brand mark (TV on desktop, Phone on mobile) */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex shrink-0 items-center whitespace-nowrap transition-transform active:scale-[0.97]"
            aria-label="Anime Type Home"
          >
            <AnimatedBrandLogo />
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center md:flex md:gap-5 lg:gap-7"
          >
            {navItems.map((item) => {
              const isActive =
                activeView === item.id || (activeView === 'watch' && item.id === 'home');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative shrink-0 whitespace-nowrap py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'text-[#0E1117] dark:text-white'
                      : 'text-[#525B70] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <motion.span
                      layoutId="desktop-nav-underline"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-x-0 -bottom-[15px] h-[2px] rounded-full bg-[#FF5A5F]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Language toggle + inline expanding search bar + primary account action */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div
              role="group"
              aria-label="Language mode"
              className={`h-9 shrink-0 items-center rounded-full bg-black/[0.06] p-0.5 dark:bg-white/[0.09] ${
                searchOpen ? 'hidden sm:inline-flex' : 'inline-flex'
              }`}
            >
              {(['en', 'hi'] as const).map((mode) => {
                const active = siteMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    title={mode === 'hi' ? 'Switch to Hindi mode' : 'Switch to English mode'}
                    aria-label={mode === 'hi' ? 'Hindi mode' : 'English mode'}
                    onClick={() => {
                      if (!active) onToggleSiteMode();
                    }}
                    className={`relative inline-flex h-8 min-w-[30px] items-center justify-center rounded-full px-2 text-[11px] font-semibold tracking-wide transition-colors ${
                      active
                        ? 'text-white dark:text-[#0E1117]'
                        : 'text-[#525B70] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="language-mode-thumb"
                        transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-[#0E1117] dark:bg-white"
                      />
                    )}
                    <span className="relative z-10">{mode === 'hi' ? 'HI' : 'EN'}</span>
                  </button>
                );
              })}
            </div>

            <div ref={searchWrapRef} className="relative flex items-center">
              <AnimatePresence mode="wait" initial={false}>
                {searchOpen ? (
                  <motion.div
                    key="inline-search-bar"
                    initial={{ opacity: 0, scale: 0.96, width: 180 }}
                    animate={{ opacity: 1, scale: 1, width: 'auto' }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    className="flex h-9 w-[calc(100vw-88px)] items-center gap-2 rounded-full border border-[#FF5A5F]/45 bg-white/95 px-3 shadow-sm ring-2 ring-[#FF5A5F]/15 sm:w-[220px] md:w-[240px] lg:w-[340px] dark:border-[#FF5A5F]/45 dark:bg-[#141722]/95"
                  >
                    <Search className="h-4 w-4 shrink-0 text-[#FF5A5F]" strokeWidth={2.2} />
                    <input
                      ref={inputRef}
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={
                        isHindi
                          ? 'Search Hindi anime...'
                          : 'Search anime...'
                      }
                      aria-label="Search anime"
                      className="min-w-0 flex-1 bg-transparent text-xs font-medium text-[#0E1117] placeholder:text-[#525B70]/70 focus:outline-none focus:ring-0 sm:text-sm dark:text-white dark:placeholder:text-[#9AA3B5]/70"
                    />
                    <button
                      type="button"
                      onClick={() => (query ? setQuery('') : onCloseSearch())}
                      aria-label={query ? 'Clear search' : 'Close search'}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/[0.07] text-[#525B70] transition-colors hover:text-[#0E1117] active:scale-90 dark:bg-white/10 dark:text-[#9AA3B5] dark:hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </motion.div>
                ) : (
                  <motion.button
                    key="inline-search-trigger"
                    whileTap={{ scale: 0.92 }}
                    type="button"
                    onClick={onOpenSearch}
                    aria-label="Search anime"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-black/[0.06] text-xs font-medium text-[#0E1117] transition-colors hover:bg-black/[0.11] sm:w-auto sm:px-3.5 dark:bg-white/[0.09] dark:text-white dark:hover:bg-white/[0.16]"
                  >
                    <Search className="h-4 w-4 shrink-0" strokeWidth={2.1} />
                    <span className="hidden sm:inline">Search</span>
                  </motion.button>
                )}
              </AnimatePresence>

              {/* Live suggestions dropdown directly beneath the inline search bar */}
              <AnimatePresence>
                {searchOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    className="glass-strong fixed inset-x-3 top-14 z-50 flex max-h-[70dvh] flex-col overflow-hidden rounded-2xl shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[400px] md:w-[440px]"
                    role="listbox"
                    aria-label="Search suggestions"
                  >
                    <div className="no-scrollbar flex-1 overflow-y-auto overscroll-contain p-2.5 sm:p-3">
                      <div className="mb-2 flex items-center justify-between px-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#525B70] dark:text-[#9AA3B5]">
                          {query.trim()
                            ? 'Suggestions'
                            : isHindi
                            ? 'Trending Hindi Dubs'
                            : 'Trending Right Now'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            onCloseSearch();
                            onOpenDiscover();
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D93841] hover:underline dark:text-[#FF7074]"
                        >
                          Full Catalog
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>

                      {loading ? (
                        <div className="space-y-1.5">
                          {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} className="flex items-center gap-3 rounded-xl p-1.5">
                              <div className="skeleton-shimmer h-14 w-10 shrink-0 rounded-lg" />
                              <div className="flex-1 space-y-1.5">
                                <div className="skeleton-shimmer h-3.5 w-2/3 rounded" />
                                <div className="skeleton-shimmer h-2.5 w-1/3 rounded" />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : results.length === 0 ? (
                        <div className="py-8 text-center">
                          <p className="font-display text-sm font-semibold text-[#0E1117] dark:text-white">
                            {query.trim()
                              ? `No anime matched “${query}”`
                              : isHindi
                              ? 'No Hindi-dubbed titles available right now'
                              : 'No anime matched'}
                          </p>
                          <p className="mt-1 text-xs text-[#525B70] dark:text-[#9AA3B5]">
                            Try another title or browse genres in Discover.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          {results.map((media) => {
                            const title = getDisplayTitle(media);
                            return (
                              <div
                                key={media.id}
                                className="group flex items-center gap-3 rounded-xl p-1.5 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    onCloseSearch();
                                    onSelectAnime(media);
                                  }}
                                  className="shrink-0"
                                >
                                  <SafeImage
                                    src={media.coverImage.large || media.coverImage.extraLarge}
                                    alt={title}
                                    fallbackTitle={title}
                                    className="h-14 w-10 rounded-lg"
                                  />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    onCloseSearch();
                                    onSelectAnime(media);
                                  }}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <p className="truncate font-display text-sm font-semibold text-[#0E1117] group-hover:text-[#D93841] dark:text-white dark:group-hover:text-[#FF7074]">
                                    {title}
                                  </p>
                                  <p className="mt-0.5 truncate text-[11px] text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                                    {[
                                      media.format,
                                      media.seasonYear,
                                      media.episodes ? `${media.episodes} eps` : null,
                                      media.averageScore
                                        ? `${(media.averageScore / 10).toFixed(1)}`
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    onCloseSearch();
                                    onPlayAnime(media, 1);
                                  }}
                                  aria-label={`Play ${title}`}
                                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FF5A5F]/15 text-[#D93841] transition-all hover:bg-[#FF5A5F] hover:text-white active:scale-90 dark:text-[#FF7074]"
                                >
                                  <Play className="ml-0.5 h-3.5 w-3.5" fill="currentColor" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

              <motion.button
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={onOpenAccount}
                className={`h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0E1117] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#1F2533] sm:gap-2 sm:px-4 dark:bg-white dark:text-[#0E1117] dark:hover:bg-slate-200 ${
                  searchOpen ? 'hidden sm:inline-flex' : 'inline-flex'
                }`}
              >
                {!user.isGuest && getAvatarUrl(user.avatarId) ? (
                  <img
                    src={getAvatarUrl(user.avatarId)!}
                    alt=""
                    className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-white/40 dark:ring-black/20"
                  />
                ) : (
                  <User className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
                )}
                <span className="max-w-[74px] truncate sm:max-w-[110px]">
                  {user.isGuest ? 'Sign In' : user.handle ? `@${user.handle}` : user.name}
                </span>
              </motion.button>
          </div>
        </div>
      </header>

      {/* Mobile iOS Frosted Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="glass-bar fixed inset-x-0 bottom-0 z-40 border-t pb-safe md:hidden"
      >
        <div
          className={`grid h-14 items-center px-2 ${
            mobileTabs.length === 3 ? 'grid-cols-3' : 'grid-cols-4'
          }`}
        >
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive =
              activeView === tab.id || (activeView === 'watch' && tab.id === 'home');
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigate(tab.id)}
                className="relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-transform active:scale-90"
              >
                <Icon
                  className={`h-5 w-5 transition-colors ${
                    isActive
                      ? 'text-[#FF5A5F]'
                      : 'text-[#525B70] dark:text-[#9AA3B5]'
                  }`}
                  strokeWidth={isActive ? 2.25 : 1.75}
                />
                <span
                  className={`text-[10px] font-medium leading-none ${
                    isActive
                      ? 'text-[#D93841] dark:text-[#FF7074]'
                      : 'text-[#525B70] dark:text-[#9AA3B5]'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
