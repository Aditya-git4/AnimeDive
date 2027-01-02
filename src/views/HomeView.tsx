import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Play,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { HERO_BACKDROP_PATH, BRAND_LOGO_PATH } from '../data/fallbackAnime';
import type {
  AnimeMedia,
  HomeCatalogResponse,
  SiteMode,
  UserProfile,
  WatchHistoryEntry,
} from '../types/anime';
import { getDisplayTitle, stripHtml } from '../types/anime';
import { fetchAnimeDetails, searchAnime } from '../services/animeApi';
import { buildTasteProfile, computeRecommendations } from '../services/recommendations';
import { formatCountdown, formatTimecode } from '../services/storage';
import { AnimeCard } from '../components/AnimeCard';
import { HorizontalCarousel } from '../components/HorizontalCarousel';
import { SafeImage } from '../components/SafeImage';
import { CardRowSkeleton, HeroSkeleton } from '../components/Skeletons';

interface HomeViewProps {
  catalog: HomeCatalogResponse | null;
  loading: boolean;
  siteMode: SiteMode;
  user: UserProfile;
  history: WatchHistoryEntry[];
  watchlist: number[];
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode?: number) => void;
  onToggleSave: (media: AnimeMedia) => void;
  onOpenInterests: () => void;
  onOpenSchedule: () => void;
  onOpenHistory: () => void;
}

const SLIDE_DURATION_MS = 7500;

export function HomeView({
  catalog,
  loading,
  siteMode,
  user,
  history,
  watchlist,
  onSelectAnime,
  onPlayAnime,
  onToggleSave,
  onOpenInterests,
  onOpenSchedule,
  onOpenHistory,
}: HomeViewProps) {
  const [heroState, setHeroState] = useState<{ index: number; direction: number }>({
    index: 0,
    direction: 1,
  });
  const [isPaused, setIsPaused] = useState(false);
  const [rankTab, setRankTab] = useState<'trending' | 'topRated'>('trending');
  const [refreshSeed, setRefreshSeed] = useState(0);
  const [extraPool, setExtraPool] = useState<AnimeMedia[]>([]);
  const [recRefreshing, setRecRefreshing] = useState(false);
  const lastFetchedGenreRef = useRef<string | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  const spotlightList = useMemo(() => {
    if (!catalog) return [];
    return catalog.trending.slice(0, 6);
  }, [catalog]);

  const heroIdx = spotlightList.length ? heroState.index % spotlightList.length : 0;

  const goToSlide = (nextIdx: number, explicitDir?: number) => {
    if (!spotlightList.length) return;
    const wrapped = (nextIdx + spotlightList.length) % spotlightList.length;
    const dir = explicitDir ?? (wrapped >= heroIdx ? 1 : -1);
    setHeroState({ index: wrapped, direction: dir });
  };

  // Auto-advance hero spotlight like Crunchyroll / Netflix (pauses on hover)
  useEffect(() => {
    if (spotlightList.length <= 1 || isPaused) return;
    const id = window.setTimeout(() => {
      setHeroState((prev) => ({
        index: (prev.index + 1) % spotlightList.length,
        direction: 1,
      }));
    }, SLIDE_DURATION_MS);
    return () => window.clearTimeout(id);
  }, [heroIdx, spotlightList.length, isPaused]);

  const activeHero = spotlightList[heroIdx] || spotlightList[0];

  // Build combined lookup map so watchlist & history entries can resolve genres
  const knownMediaMap = useMemo(() => {
    const map = new Map<number, AnimeMedia>();
    if (catalog) {
      [
        ...catalog.trending,
        ...catalog.popular,
        ...catalog.topRated,
        ...catalog.upcoming,
        ...catalog.movies,
      ].forEach((m) => {
        if (!map.has(m.id)) map.set(m.id, m);
      });
    }
    extraPool.forEach((m) => {
      if (!map.has(m.id)) map.set(m.id, m);
    });
    return map;
  }, [catalog, extraPool]);

  // Identify the user's top genre from watch time, history, watchlist & interests
  const primaryTasteGenre = useMemo(() => {
    const profile = buildTasteProfile({
      user,
      history,
      watchlist,
      knownMedia: knownMediaMap,
    });
    return profile.topGenres[0] || null;
  }, [user, history, watchlist, knownMediaMap]);

  // Pull a fresh supplemental pool for the user's top genre when it shifts (signed-in users only)
  const isHindi = siteMode === 'hi';

  useEffect(() => {
    const tasteKey = `${siteMode}:${primaryTasteGenre}`;
    if (user.isGuest || !primaryTasteGenre || lastFetchedGenreRef.current === tasteKey) return;
    lastFetchedGenreRef.current = tasteKey;
    let cancelled = false;
    searchAnime({ genre: primaryTasteGenre, sort: 'TRENDING_DESC', page: 1 }, siteMode)
      .then((res) => {
        if (!cancelled && res.items.length > 0) {
          setExtraPool(res.items);
        }
      })
      .catch(() => {
        // Keep catalog recommendations silently if supplemental fetch fails
      });
    return () => {
      cancelled = true;
    };
  }, [primaryTasteGenre, siteMode, user.isGuest]);

  // Personalized recommendations refreshed by watch history, watch time, watchlist & interests
  const recommendedResult = useMemo(() => {
    if (!catalog) return null;
    const candidates = [
      ...catalog.trending,
      ...catalog.popular,
      ...catalog.topRated,
      ...catalog.movies,
      ...extraPool,
    ];
    return computeRecommendations({
      candidates,
      user,
      history,
      watchlist,
      knownMedia: knownMediaMap,
      limit: 10,
      refreshSeed,
    });
  }, [catalog, extraPool, user, history, watchlist, knownMediaMap, refreshSeed]);

  const recommended = recommendedResult?.items || [];

  const handleRefreshRecommendations = () => {
    setRefreshSeed((s) => s + 1);
    setRecRefreshing(true);
    const targetGenre = primaryTasteGenre;
    if (targetGenre) {
      const nextPage = (refreshSeed % 3) + 1;
      searchAnime({ genre: targetGenre, sort: 'TRENDING_DESC', page: nextPage }, siteMode)
        .then((res) => {
          if (res.items.length > 0) {
            setExtraPool((prev) => {
              const merged = new Map<number, AnimeMedia>();
              [...res.items, ...prev].forEach((m) => merged.set(m.id, m));
              return Array.from(merged.values()).slice(0, 48);
            });
          }
        })
        .catch(() => {})
        .finally(() => {
          window.setTimeout(() => setRecRefreshing(false), 320);
        });
    } else {
      window.setTimeout(() => setRecRefreshing(false), 320);
    }
  };

  const historyMap = useMemo(() => {
    const map = new Map<number, WatchHistoryEntry>();
    history.forEach((entry) => map.set(entry.animeId, entry));
    return map;
  }, [history]);

  const rankingList =
    catalog ? (rankTab === 'trending' ? catalog.trending : catalog.topRated).slice(0, 8) : [];

  const [heroDescriptions, setHeroDescriptions] = useState<Record<number, string>>({});
  const [heroDescLoading, setHeroDescLoading] = useState(false);

  useEffect(() => {
    setHeroDescriptions({});
  }, [siteMode]);

  useEffect(() => {
    if (!activeHero || activeHero.description?.trim()) {
      setHeroDescLoading(false);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(heroDescriptions, activeHero.id)) {
      setHeroDescLoading(false);
      return;
    }
    let active = true;
    const id = activeHero.id;
    setHeroDescLoading(true);
    fetchAnimeDetails(id, siteMode)
      .then((full) => {
        if (!active) return;
        setHeroDescriptions((prev) => ({
          ...prev,
          [id]: full?.description ? full.description : '',
        }));
      })
      .catch(() => {
        if (!active) return;
        setHeroDescriptions((prev) => ({ ...prev, [id]: '' }));
      })
      .finally(() => {
        if (active) setHeroDescLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeHero?.id, activeHero?.description, siteMode, heroDescriptions]);

  const activeHeroDescription =
    activeHero?.description?.trim() || (activeHero ? heroDescriptions[activeHero.id] : '') || '';

  return (
    <div className="space-y-10 pb-10 sm:space-y-12">
      {/* 1. Full-Bleed Netflix / Crunchyroll Cinematic Hero Spotlight */}
      {loading || !activeHero ? (
        <div className="mx-auto max-w-[1380px] px-4 pt-5 sm:px-6 lg:px-8">
          <HeroSkeleton />
        </div>
      ) : (
        <section
          aria-label="Featured Anime Spotlight"
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onTouchStart={(e) => {
            touchStartXRef.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (touchStartXRef.current === null) return;
            const delta = e.changedTouches[0].clientX - touchStartXRef.current;
            touchStartXRef.current = null;
            if (Math.abs(delta) > 48) {
              goToSlide(delta < 0 ? heroIdx + 1 : heroIdx - 1, delta < 0 ? 1 : -1);
            }
          }}
          className="group relative w-full overflow-hidden bg-[#0A0B0F]"
        >
          <div className="relative h-[470px] w-full sm:h-[550px] lg:h-[620px] xl:h-[670px]">
            <AnimatePresence initial={false} mode="wait" custom={heroState.direction}>
              <motion.div
                key={activeHero.id}
                custom={heroState.direction}
                initial={{ opacity: 0.15, x: heroState.direction * 36 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: heroState.direction * -28 }}
                transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                className="absolute inset-0"
              >
                {/* Ken Burns slow cinematic drift on backdrop */}
                <motion.div
                  key={`bg-${activeHero.id}`}
                  initial={{ scale: 1.02 }}
                  animate={{ scale: 1.09 }}
                  transition={{ duration: SLIDE_DURATION_MS / 1000 + 0.6, ease: 'linear' }}
                  className="absolute inset-0 overflow-hidden"
                >
                  {activeHero.bannerImage ? (
                    <SafeImage
                      src={activeHero.bannerImage}
                      alt={getDisplayTitle(activeHero)}
                      loading="eager"
                      className="h-full w-full"
                    />
                  ) : (activeHero.coverImage.extraLarge || activeHero.coverImage.large) ? (
                    <div className="relative h-full w-full bg-[#0A0B0F]">
                      {/* Ambient blurred fill from the real anime poster */}
                      <SafeImage
                        src={activeHero.coverImage.extraLarge || activeHero.coverImage.large}
                        alt=""
                        loading="eager"
                        className="h-full w-full scale-110 opacity-65 blur-2xl"
                      />
                      {/* Sharp real anime poster framed on the right (full on mobile) */}
                      <div className="absolute inset-y-0 right-0 flex w-full items-center justify-end md:w-[58%] lg:w-[46%]">
                        <SafeImage
                          src={activeHero.coverImage.extraLarge || activeHero.coverImage.large}
                          alt={getDisplayTitle(activeHero)}
                          loading="eager"
                          className="h-full w-full object-cover object-top opacity-90 [mask-image:linear-gradient(to_left,black_55%,transparent_100%)]"
                        />
                      </div>
                    </div>
                  ) : (
                    <SafeImage
                      src={HERO_BACKDROP_PATH}
                      alt={getDisplayTitle(activeHero)}
                      loading="eager"
                      className="h-full w-full"
                    />
                  )}
                </motion.div>

                {/* Layered Netflix/Crunchyroll contrast scrims + seamless canvas blend */}
                <div className="absolute inset-0 bg-gradient-to-r from-[#0A0B0F]/95 via-[#0A0B0F]/62 to-[#0A0B0F]/15" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0A0B0F] via-[#0A0B0F]/35 to-[#0A0B0F]/25" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#F5F6FA] via-[#F5F6FA]/30 to-transparent dark:from-[#0A0B0F] dark:via-[#0A0B0F]/45" />

                {/* Foreground Content */}
                <div className="relative z-10 mx-auto flex h-full max-w-[1380px] flex-col justify-end px-4 pb-16 sm:px-6 sm:pb-20 lg:justify-center lg:px-8 lg:pb-24">
                  <div className="max-w-xl xl:max-w-2xl">
                    {/* Staggered unboxed metadata line */}
                    <motion.p
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.38, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
                      className="text-xs font-semibold tracking-wide text-[#FF7074] tabular-nums sm:text-[13px]"
                    >
                      <span>
                        #{heroIdx + 1} {isHindi ? 'Trending in Hindi' : 'Trending'}
                      </span>
                      {activeHero.format && (
                        <>
                          <span className="mx-2 text-white/45" aria-hidden="true">·</span>
                          <span className="text-white/85">{activeHero.format}</span>
                        </>
                      )}
                      {activeHero.seasonYear && (
                        <>
                          <span className="mx-2 text-white/45" aria-hidden="true">·</span>
                          <span className="text-white/85">{activeHero.seasonYear}</span>
                        </>
                      )}
                      {activeHero.averageScore && (
                        <>
                          <span className="mx-2 text-white/45" aria-hidden="true">·</span>
                          <span className="text-white/85">
                            {(activeHero.averageScore / 10).toFixed(1)} / 10
                          </span>
                        </>
                      )}
                      {activeHero.nextAiringEpisode && (
                        <>
                          <span className="mx-2 text-white/45" aria-hidden="true">·</span>
                          <span className="text-white/85">
                            Ep {activeHero.nextAiringEpisode.episode} in{' '}
                            {formatCountdown(activeHero.nextAiringEpisode.airingAt)}
                          </span>
                        </>
                      )}
                    </motion.p>

                    {/* Staggered Title */}
                    <motion.h1
                      initial={{ opacity: 0, y: 18 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.44, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
                      className="mt-3 font-display text-3xl font-extrabold leading-[1.05] tracking-tight text-white text-balance drop-shadow-sm sm:text-5xl lg:text-[3.75rem]"
                    >
                      {getDisplayTitle(activeHero)}
                    </motion.h1>

                    {/* Genres line */}
                    {activeHero.genres.length > 0 && (
                      <motion.p
                        initial={{ opacity: 0, y: 14 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.4, delay: 0.17, ease: [0.16, 1, 0.3, 1] }}
                        className="mt-3 text-xs font-medium text-white/75 sm:text-sm"
                      >
                        {activeHero.genres.slice(0, 4).join(' · ')}
                      </motion.p>
                    )}

                    {/* Synopsis */}
                    {heroDescLoading && !activeHeroDescription ? (
                      <div className="mt-3 max-w-xl space-y-2" aria-label="Loading synopsis">
                        <div className="h-3.5 w-full animate-pulse rounded bg-white/15" />
                        <div className="h-3.5 w-4/5 animate-pulse rounded bg-white/15" />
                      </div>
                    ) : activeHeroDescription ? (
                      <motion.p
                        initial={{ opacity: 0, y: 14 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.4, delay: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="mt-3 line-clamp-2 max-w-xl text-sm leading-relaxed text-white/85 sm:line-clamp-3 sm:text-[15px]"
                      >
                        {stripHtml(activeHeroDescription)}
                      </motion.p>
                    ) : null}

                    {/* Action Controls */}
                    <motion.div
                      initial={{ opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.4, delay: 0.27, ease: [0.16, 1, 0.3, 1] }}
                      className="mt-5 flex flex-wrap items-center gap-2.5 sm:mt-7 sm:gap-3"
                    >
                      <motion.button
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        onClick={() =>
                          onPlayAnime(
                            activeHero,
                            historyMap.get(activeHero.id)?.episode || 1
                          )
                        }
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#FF5A5F] px-5 py-2.5 text-sm font-bold text-white shadow-xl shadow-[#FF5A5F]/35 transition-colors hover:bg-[#FF7074] sm:min-h-[46px] sm:gap-2.5 sm:px-7"
                      >
                        <Play className="h-4 w-4 sm:h-4.5 sm:w-4.5" fill="currentColor" />
                        {historyMap.get(activeHero.id)
                          ? isHindi
                            ? 'Resume Hindi Dub'
                            : 'Resume Episode'
                          : isHindi
                          ? 'Watch in Hindi'
                          : 'Start Watching'}
                      </motion.button>

                      <motion.button
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        onClick={() => onSelectAnime(activeHero)}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/25 bg-white/15 px-4 py-2.5 text-sm font-semibold text-white backdrop-blur-xl transition-colors hover:bg-white/25 sm:min-h-[46px] sm:px-6"
                      >
                        <Info className="h-4 w-4" />
                        More Info
                      </motion.button>

                      <motion.button
                        whileTap={{ scale: 0.9 }}
                        type="button"
                        onClick={() => onToggleSave(activeHero)}
                        aria-label={
                          watchlist.includes(activeHero.id)
                            ? 'Remove from watchlist'
                            : 'Save to watchlist'
                        }
                        className={`flex h-[46px] w-[46px] items-center justify-center rounded-full border backdrop-blur-xl transition-colors ${
                          watchlist.includes(activeHero.id)
                            ? 'border-[#FF5A5F] bg-[#FF5A5F] text-white'
                            : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                        }`}
                      >
                        <Bookmark
                          className="h-4 w-4"
                          fill={watchlist.includes(activeHero.id) ? 'currentColor' : 'none'}
                        />
                      </motion.button>
                    </motion.div>
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>

            {/* Desktop Prev / Next Glass Arrows (reveal on hover) */}
            <button
              type="button"
              onClick={() => goToSlide(heroIdx - 1, -1)}
              aria-label="Previous featured anime"
              className="absolute left-3 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white opacity-0 backdrop-blur-md transition-all duration-200 hover:bg-black/65 group-hover:opacity-100 focus-visible:opacity-100 active:scale-90 lg:flex"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={() => goToSlide(heroIdx + 1, 1)}
              aria-label="Next featured anime"
              className="absolute right-3 top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white opacity-0 backdrop-blur-md transition-all duration-200 hover:bg-black/65 group-hover:opacity-100 focus-visible:opacity-100 active:scale-90 lg:flex"
            >
              <ChevronRight className="h-5 w-5" />
            </button>

            {/* Bottom Animated Progress Bars + Crunchyroll Preview Strip */}
            <div className="pointer-events-none absolute inset-x-0 bottom-7 z-20 mx-auto flex max-w-[1380px] items-end justify-between gap-6 px-4 sm:bottom-8 sm:px-6 lg:px-8">
              <div className="pointer-events-auto flex items-center gap-2">
                {spotlightList.map((item, idx) => {
                  const isActive = idx === heroIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => goToSlide(idx)}
                      aria-label={`Spotlight ${idx + 1}: ${getDisplayTitle(item)}`}
                      className={`relative h-1.5 overflow-hidden rounded-full transition-all duration-300 ${
                        isActive ? 'w-12 bg-white/30' : 'w-5 bg-white/25 hover:bg-white/45'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          key={`progress-${activeHero.id}`}
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: isPaused ? 0.5 : 1 }}
                          transition={{
                            duration: isPaused ? 0.2 : SLIDE_DURATION_MS / 1000,
                            ease: 'linear',
                          }}
                          style={{ transformOrigin: '0% 50%' }}
                          className="absolute inset-0 rounded-full bg-[#FF5A5F]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Next-up miniature poster cards (wide desktop xl+ so zero overlap on 1024px laptops) */}
              <div className="pointer-events-auto hidden items-center gap-2.5 xl:flex">
                {spotlightList.slice(0, 5).map((item, idx) => {
                  const isActive = idx === heroIdx;
                  return (
                    <button
                      key={`thumb-${item.id}`}
                      type="button"
                      onClick={() => goToSlide(idx)}
                      aria-label={`Jump to ${getDisplayTitle(item)}`}
                      className={`relative h-16 w-28 overflow-hidden rounded-xl border transition-all duration-300 ${
                        isActive
                          ? 'scale-105 border-[#FF5A5F] shadow-lg shadow-[#FF5A5F]/25 ring-2 ring-[#FF5A5F]/50'
                          : 'border-white/20 opacity-65 hover:scale-[1.03] hover:opacity-100'
                      }`}
                    >
                      <SafeImage
                        src={item.bannerImage || item.coverImage.large}
                        alt={getDisplayTitle(item)}
                        className="h-full w-full"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                      <span className="absolute bottom-1 left-2 right-2 truncate text-left text-[10px] font-semibold text-white">
                        {getDisplayTitle(item)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Main Content Container */}
      <div className="mx-auto max-w-[1380px] space-y-10 px-4 sm:space-y-12 sm:px-6 lg:px-8">
        {/* 2. Top Personalized Recommendations (Sign-in gated for guests) */}
        {user.isGuest ? (
          <section className="glass-panel flex flex-col items-center justify-between gap-4 rounded-3xl p-5 sm:flex-row sm:p-6">
            <div className="flex items-center gap-4">
              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full ring-2 ring-[#FF5A5F]/45">
                <img
                  src={BRAND_LOGO_PATH}
                  alt="Anime Type mascot"
                  draggable={false}
                  className="h-full w-full scale-[1.28] object-cover select-none"
                />
              </div>
              <div className="min-w-0 space-y-1">
                <h2 className="font-display text-lg font-bold text-[#0E1117] sm:text-xl dark:text-white">
                  Recommended For You
                </h2>
                <p className="text-sm text-[#525B70] dark:text-[#9AA3B5]">
                  {isHindi
                    ? 'Sign in to unlock personalized Hindi-dub picks based on your watch history, watch time, and bookmarks.'
                    : 'Sign in to unlock personalized picks based on your watch history, watch time, and bookmarks.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenInterests}
              className="shrink-0 rounded-full bg-[#FF5A5F] px-6 py-2.5 text-xs font-semibold text-white shadow-sm transition-transform hover:bg-[#FF7074] active:scale-95"
            >
              Sign In
            </button>
          </section>
        ) : (
          <HorizontalCarousel
            title={`Top Picks for ${user.name}`}
            subtitle={
              recommendedResult?.profile.signalSummary ||
              `Matched to ${user.interests.slice(0, 3).join(', ')}`
            }
            action={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRefreshRecommendations}
                  title="Refresh personalized recommendations"
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-black/[0.05] px-3 py-1.5 text-xs font-semibold text-[#0E1117] transition-colors hover:bg-black/[0.1] active:scale-95 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${recRefreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={onOpenInterests}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-black/[0.05] px-3.5 py-1.5 text-xs font-semibold text-[#0E1117] transition-colors hover:bg-black/[0.1] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Interests
                </button>
              </div>
            }
          >
            {loading
              ? Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="w-[156px] shrink-0 sm:w-[178px]">
                    <div className="skeleton-shimmer aspect-[3/4] rounded-2xl" />
                    <div className="skeleton-shimmer mt-2.5 h-4 w-4/5 rounded-md" />
                  </div>
                ))
              : recommended.map((media) => (
                  <div key={`rec-${media.id}`} className="snap-start">
                    <AnimeCard
                      media={media}
                      compact
                      onSelect={onSelectAnime}
                      onQuickPlay={onPlayAnime}
                      isSaved={watchlist.includes(media.id)}
                      onToggleSave={onToggleSave}
                      historyEntry={historyMap.get(media.id)}
                    />
                  </div>
                ))}
          </HorizontalCarousel>
        )}

        {/* 3. Continue Watching Row (signed-in users only) */}
        {!user.isGuest && history.length > 0 && (
          <HorizontalCarousel
            title="Continue Watching"
            subtitle="Pick up right where you paused"
            action={
              <button
                type="button"
                onClick={onOpenHistory}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#D93841] hover:underline dark:text-[#FF7074]"
              >
                View all
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            {history.slice(0, 8).map((entry) => {
              const pct =
                entry.duration > 0
                  ? Math.min(100, Math.round((entry.currentTime / entry.duration) * 100))
                  : 0;
              return (
                <motion.button
                  key={entry.animeId}
                  whileHover={{ y: -3 }}
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  onClick={() =>
                    onPlayAnime(
                      {
                        id: entry.animeId,
                        title: { english: entry.title, romaji: entry.title, native: null },
                        description: '',
                        coverImage: {
                          extraLarge: entry.coverImage,
                          large: entry.coverImage,
                          color: null,
                        },
                        bannerImage: entry.bannerImage,
                        format: 'TV',
                        status: 'RELEASING',
                        episodes: entry.totalEpisodes,
                        duration: 24,
                        season: null,
                        seasonYear: null,
                        averageScore: null,
                        popularity: 0,
                        genres: entry.genres,
                        studios: [],
                        nextAiringEpisode: null,
                        trailer: null,
                      },
                      entry.episode
                    )
                  }
                  className="glass-panel group w-[260px] shrink-0 snap-start overflow-hidden rounded-2xl text-left sm:w-[290px]"
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden">
                    <SafeImage
                      src={entry.bannerImage || entry.coverImage}
                      alt={entry.title}
                      fallbackTitle={entry.title}
                      className="h-full w-full transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                    <span className="absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-[#FF5A5F] text-white shadow-md">
                      <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
                    </span>
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
                      <div
                        className="h-full bg-[#FF5A5F]"
                        style={{ width: `${Math.max(5, pct)}%` }}
                      />
                    </div>
                  </div>
                  <div className="p-3.5">
                    <p className="truncate font-display text-sm font-semibold text-[#0E1117] dark:text-white">
                      {entry.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                      Episode {entry.episode} · {formatTimecode(entry.currentTime)} /{' '}
                      {formatTimecode(entry.duration)}
                    </p>
                  </div>
                </motion.button>
              );
            })}
          </HorizontalCarousel>
        )}

        {/* 4. Trending Grid + Top Rankings Sidebar */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-bold tracking-tight text-[#0E1117] sm:text-2xl dark:text-[#F4F5F8]">
                  {isHindi ? 'Trending Hindi Dubs' : 'Trending Now'}
                </h2>
                <p className="mt-0.5 text-sm text-[#525B70] dark:text-[#9AA3B5]">
                  {isHindi
                    ? 'Popular Hindi-dubbed series and movies streaming now'
                    : 'Currently airing favorites updated live'}
                </p>
              </div>
            </div>

            {loading || !catalog ? (
              <CardRowSkeleton count={8} />
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                {catalog.popular.slice(0, 8).map((media) => (
                  <AnimeCard
                    key={`pop-${media.id}`}
                    media={media}
                    onSelect={onSelectAnime}
                    onQuickPlay={onPlayAnime}
                    isSaved={watchlist.includes(media.id)}
                    onToggleSave={onToggleSave}
                    historyEntry={historyMap.get(media.id)}
                  />
                ))}
              </div>
            )}
          </div>

          <aside className="space-y-4 lg:col-span-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-xl font-bold tracking-tight text-[#0E1117] dark:text-[#F4F5F8]">
                Top Chart
              </h2>
              <div className="flex items-center gap-1 rounded-full bg-black/[0.06] p-1 dark:bg-white/[0.07]">
                {(['trending', 'topRated'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setRankTab(tab)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                      rankTab === tab
                        ? 'bg-white text-[#0E1117] shadow-sm dark:bg-[#222633] dark:text-white'
                        : 'text-[#525B70] dark:text-[#9AA3B5]'
                    }`}
                  >
                    {tab === 'trending' ? 'Now' : 'All Time'}
                  </button>
                ))}
              </div>
            </div>

            <div className="glass-panel divide-y divide-black/[0.07] overflow-hidden rounded-2xl dark:divide-white/[0.08]">
              {loading || !catalog
                ? Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="flex items-center gap-3 p-3.5">
                      <div className="skeleton-shimmer h-6 w-6 rounded-md" />
                      <div className="skeleton-shimmer h-14 w-11 rounded-lg" />
                      <div className="flex-1 space-y-2">
                        <div className="skeleton-shimmer h-3.5 w-3/4 rounded" />
                        <div className="skeleton-shimmer h-3 w-1/2 rounded" />
                      </div>
                    </div>
                  ))
                : rankingList.map((media, idx) => (
                    <button
                      key={`rank-${media.id}`}
                      type="button"
                      onClick={() => onSelectAnime(media)}
                      className="group flex w-full items-center gap-3.5 p-3 text-left transition-colors hover:bg-black/[0.03] active:scale-[0.99] dark:hover:bg-white/[0.04]"
                    >
                      <span
                        className={`w-6 shrink-0 text-center font-mono text-sm font-semibold tabular-nums ${
                          idx < 3
                            ? 'text-[#D93841] dark:text-[#FF7074]'
                            : 'text-[#525B70] dark:text-[#9AA3B5]'
                        }`}
                      >
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <SafeImage
                        src={media.coverImage.large}
                        alt={getDisplayTitle(media)}
                        className="h-14 w-11 shrink-0 rounded-lg"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-display text-sm font-semibold text-[#0E1117] group-hover:text-[#D93841] dark:text-white dark:group-hover:text-[#FF7074]">
                          {getDisplayTitle(media)}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                          {[
                            media.format,
                            media.episodes ? `${media.episodes} eps` : null,
                            media.averageScore
                              ? `${(media.averageScore / 10).toFixed(1)}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </button>
                  ))}
            </div>
          </aside>
        </div>

        {/* 5. Upcoming Episodes Strip */}
        <section className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-bold tracking-tight text-[#0E1117] sm:text-2xl dark:text-[#F4F5F8]">
                {isHindi ? 'Upcoming Hindi Dubs' : 'Upcoming Releases'}
              </h2>
              <p className="mt-0.5 text-sm text-[#525B70] dark:text-[#9AA3B5]">
                {isHindi
                  ? 'Fresh Hindi-dub premieres and theatrical releases'
                  : 'Next scheduled simulcast episodes and premieres'}
              </p>
            </div>
            {!isHindi && (
              <button
                type="button"
                onClick={onOpenSchedule}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#D93841] hover:underline dark:text-[#FF7074]"
              >
                Full schedule
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(catalog?.upcoming || []).slice(0, 4).map((media) => (
              <motion.button
                key={`up-${media.id}`}
                whileTap={{ scale: 0.97 }}
                type="button"
                onClick={() => onSelectAnime(media)}
                className="glass-panel flex items-center gap-3.5 rounded-2xl p-3 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.06]"
              >
                <SafeImage
                  src={media.coverImage.large}
                  alt={getDisplayTitle(media)}
                  className="h-16 w-12 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-sm font-semibold text-[#0E1117] dark:text-white">
                    {getDisplayTitle(media)}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                    <Clock className="h-3 w-3 shrink-0" />
                    {media.nextAiringEpisode
                      ? `Ep ${media.nextAiringEpisode.episode} · ${formatCountdown(
                          media.nextAiringEpisode.airingAt
                        )}`
                      : isHindi
                      ? [
                          'Hindi Dub',
                          media.seasonYear,
                          media.episodes ? `${media.episodes} eps` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : `${media.season || 'TBA'} ${media.seasonYear || ''}`}
                  </p>
                </div>
              </motion.button>
            ))}
          </div>
        </section>

        {/* 6. Featured Anime Movies */}
        <HorizontalCarousel
          title="Anime Films"
          subtitle={isHindi ? 'Hindi-dubbed feature films and theatrical stories' : 'Feature-length theatrical stories'}
        >
          {(catalog?.movies || []).map((media) => (
            <div key={`mov-${media.id}`} className="snap-start">
              <AnimeCard
                media={media}
                compact
                onSelect={onSelectAnime}
                onQuickPlay={onPlayAnime}
                isSaved={watchlist.includes(media.id)}
                onToggleSave={onToggleSave}
                historyEntry={historyMap.get(media.id)}
              />
            </div>
          ))}
        </HorizontalCarousel>
      </div>
    </div>
  );
}
