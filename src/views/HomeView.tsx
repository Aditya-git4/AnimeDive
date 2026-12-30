import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bookmark,
  ChevronRight,
  Clock,
  Info,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import { HERO_BACKDROP_PATH } from '../data/fallbackAnime';
import type {
  AnimeMedia,
  HomeCatalogResponse,
  UserProfile,
  WatchHistoryEntry,
} from '../types/anime';
import { getDisplayTitle, stripHtml } from '../types/anime';
import { formatCountdown, formatTimecode } from '../services/storage';
import { AnimeCard } from '../components/AnimeCard';
import { HorizontalCarousel } from '../components/HorizontalCarousel';
import { SafeImage } from '../components/SafeImage';
import { CardRowSkeleton, HeroSkeleton } from '../components/Skeletons';

interface HomeViewProps {
  catalog: HomeCatalogResponse | null;
  loading: boolean;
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

export function HomeView({
  catalog,
  loading,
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
  const [heroIdx, setHeroIdx] = useState(0);
  const [rankTab, setRankTab] = useState<'trending' | 'topRated'>('trending');

  const spotlightList = useMemo(() => {
    if (!catalog) return [];
    return catalog.trending.slice(0, 5);
  }, [catalog]);

  // Auto-advance hero gently every 8s
  useEffect(() => {
    if (spotlightList.length <= 1) return;
    const id = window.setInterval(() => {
      setHeroIdx((prev) => (prev + 1) % spotlightList.length);
    }, 8000);
    return () => window.clearInterval(id);
  }, [spotlightList.length]);

  const activeHero = spotlightList[heroIdx] || spotlightList[0];

  // Personalized recommendations ranked by user interests + watch history genres
  const recommended = useMemo(() => {
    if (!catalog) return [];
    const genreWeight = new Map<string, number>();
    user.interests.forEach((g) => genreWeight.set(g, (genreWeight.get(g) || 0) + 3));
    history.slice(0, 12).forEach((entry) => {
      entry.genres.forEach((g) => genreWeight.set(g, (genreWeight.get(g) || 0) + 2));
    });

    const poolMap = new Map<number, AnimeMedia>();
    [...catalog.trending, ...catalog.popular, ...catalog.topRated, ...catalog.movies].forEach(
      (m) => {
        if (!poolMap.has(m.id)) poolMap.set(m.id, m);
      }
    );

    const scored = Array.from(poolMap.values()).map((media) => {
      let score = (media.averageScore || 70) * 0.1;
      media.genres.forEach((g) => {
        score += (genreWeight.get(g) || 0) * 5;
      });
      return { media, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 10).map((s) => s.media);
  }, [catalog, user.interests, history]);

  const historyMap = useMemo(() => {
    const map = new Map<number, WatchHistoryEntry>();
    history.forEach((entry) => map.set(entry.animeId, entry));
    return map;
  }, [history]);

  const rankingList =
    catalog ? (rankTab === 'trending' ? catalog.trending : catalog.topRated).slice(0, 8) : [];

  return (
    <div className="space-y-10 pb-10 sm:space-y-12">
      {/* 1. Hero Spotlight Carousel */}
      {loading || !activeHero ? (
        <HeroSkeleton />
      ) : (
        <section className="relative overflow-hidden rounded-3xl border border-black/[0.07] bg-[#0C0E14] shadow-xl shadow-black/15 dark:border-white/[0.09] dark:shadow-black/50">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeHero.id}
              initial={{ opacity: 0.35, scale: 1.02 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0.35 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="relative aspect-[16/11] w-full sm:aspect-[16/8] lg:h-[450px] lg:aspect-auto"
            >
              <SafeImage
                src={activeHero.bannerImage || HERO_BACKDROP_PATH}
                alt={getDisplayTitle(activeHero)}
                loading="eager"
                className="h-full w-full"
              />
              {/* Measured contrast scrims */}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A0B0F] via-[#0A0B0F]/55 to-[#0A0B0F]/15" />
              <div className="absolute inset-0 bg-gradient-to-r from-[#0A0B0F]/92 via-[#0A0B0F]/55 to-transparent" />

              <div className="absolute inset-x-0 bottom-0 p-5 sm:p-8 lg:p-11">
                <div className="max-w-2xl">
                  <p className="text-xs font-medium text-white/80 tabular-nums">
                    {[
                      `Spotlight 0${heroIdx + 1}`,
                      activeHero.format,
                      activeHero.seasonYear,
                      activeHero.averageScore
                        ? `${(activeHero.averageScore / 10).toFixed(1)} / 10`
                        : null,
                      activeHero.nextAiringEpisode
                        ? `Ep ${activeHero.nextAiringEpisode.episode} in ${formatCountdown(
                            activeHero.nextAiringEpisode.airingAt
                          )}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>

                  <h1 className="mt-2 font-display text-2xl font-extrabold leading-[1.08] tracking-tight text-white text-balance sm:text-4xl lg:text-5xl">
                    {getDisplayTitle(activeHero)}
                  </h1>

                  <p className="mt-3 line-clamp-2 max-w-xl text-sm leading-relaxed text-white/80 sm:line-clamp-3 sm:text-[15px]">
                    {stripHtml(activeHero.description)}
                  </p>

                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() =>
                        onPlayAnime(
                          activeHero,
                          historyMap.get(activeHero.id)?.episode || 1
                        )
                      }
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#FF5A5F] px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-[#FF5A5F]/30 transition-colors hover:bg-[#FF7074]"
                    >
                      <Play className="h-4 w-4" fill="currentColor" />
                      {historyMap.get(activeHero.id) ? 'Resume Watching' : 'Watch Now'}
                    </motion.button>

                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => onSelectAnime(activeHero)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/20 bg-white/12 px-5 py-2.5 text-sm font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/20"
                    >
                      <Info className="h-4 w-4" />
                      Details
                    </motion.button>

                    <button
                      type="button"
                      onClick={() => onToggleSave(activeHero)}
                      aria-label={
                        watchlist.includes(activeHero.id)
                          ? 'Remove from watchlist'
                          : 'Save to watchlist'
                      }
                      className={`flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition-all active:scale-90 ${
                        watchlist.includes(activeHero.id)
                          ? 'border-[#FF5A5F] bg-[#FF5A5F] text-white'
                          : 'border-white/20 bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      <Bookmark
                        className="h-4 w-4"
                        fill={watchlist.includes(activeHero.id) ? 'currentColor' : 'none'}
                      />
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Carousel step indicators */}
          <div className="absolute bottom-5 right-5 z-10 hidden items-center gap-1.5 sm:flex lg:bottom-8 lg:right-8">
            {spotlightList.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setHeroIdx(idx)}
                aria-label={`View spotlight ${idx + 1}: ${getDisplayTitle(item)}`}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  idx === heroIdx
                    ? 'w-7 bg-[#FF5A5F]'
                    : 'w-2 bg-white/40 hover:bg-white/70'
                }`}
              />
            ))}
          </div>
        </section>
      )}

      {/* 2. Top Personalized Recommendations (Prominent at top when signed in / guest configured) */}
      <HorizontalCarousel
        title={user.isGuest ? 'Recommended For You' : `Top Picks for ${user.name}`}
        subtitle={`Matched to ${user.interests.slice(0, 3).join(', ')}${
          history.length > 0 ? ' and your recent watch history' : ''
        }`}
        action={
          <button
            type="button"
            onClick={onOpenInterests}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-black/[0.05] px-3.5 py-1.5 text-xs font-semibold text-[#0E1117] transition-colors hover:bg-black/[0.1] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Interests
          </button>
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

      {/* 3. Continue Watching Row (only shown when user has history) */}
      {history.length > 0 && (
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

      {/* 4. Trending Grid + Top Rankings Sidebar (kivaro.to structure with clean glass) */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-bold tracking-tight text-[#0E1117] sm:text-2xl dark:text-[#F4F5F8]">
                Trending Now
              </h2>
              <p className="mt-0.5 text-sm text-[#525B70] dark:text-[#9AA3B5]">
                Currently airing favorites updated live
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

        {/* Right Leaderboard */}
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
              Upcoming Releases
            </h2>
            <p className="mt-0.5 text-sm text-[#525B70] dark:text-[#9AA3B5]">
              Next scheduled simulcast episodes and premieres
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSchedule}
            className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#D93841] hover:underline dark:text-[#FF7074]"
          >
            Full schedule
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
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
        subtitle="Feature-length theatrical stories"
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
  );
}
