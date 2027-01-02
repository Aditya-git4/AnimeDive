import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bookmark, Play, X } from 'lucide-react';
import type { AnimeMedia, SiteMode, WatchHistoryEntry } from '../types/anime';
import { getDisplayTitle, stripHtml } from '../types/anime';
import { fetchAnimeDetails } from '../services/animeApi';
import { fetchStreamSeries, type StreamEpisode } from '../services/streamApi';
import { formatCountdown, formatTimecode } from '../services/storage';
import { SafeImage } from './SafeImage';
import { useBodyScrollLock } from '../services/useBodyScrollLock';

interface AnimeDetailSheetProps {
  media: AnimeMedia | null;
  siteMode: SiteMode;
  onClose: () => void;
  onWatch: (media: AnimeMedia, episode: number) => void;
  isSaved: boolean;
  onToggleSave: (media: AnimeMedia) => void;
  historyEntry?: WatchHistoryEntry;
}

export function AnimeDetailSheet({
  media,
  siteMode,
  onClose,
  onWatch,
  isSaved,
  onToggleSave,
  historyEntry,
}: AnimeDetailSheetProps) {
  const isHindi = siteMode === 'hi';
  useBodyScrollLock(Boolean(media));
  const [hydrated, setHydrated] = useState<AnimeMedia | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [hindiEpisodes, setHindiEpisodes] = useState<StreamEpisode[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);

  useEffect(() => {
    if (!media) {
      setHydrated(null);
      setHydrating(false);
      setHindiEpisodes([]);
      setSelectedSeason(null);
      return;
    }
    const needsFetch = isHindi || !media.episodes || !media.description;
    if (!needsFetch) {
      setHydrated(null);
      setHydrating(false);
      setHindiEpisodes([]);
      return;
    }
    let active = true;
    setHydrated(null);
    setHydrating(true);
    setHindiEpisodes([]);
    fetchAnimeDetails(media.id, siteMode)
      .then((full) => {
        if (!active) return;
        setHydrated(full && full.id === media.id ? full : null);
      })
      .catch(() => {
        if (!active) return;
        setHydrated(null);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });
    if (isHindi) {
      fetchStreamSeries(media.id, undefined, 'hi')
        .then((series) => {
          if (!active) return;
          setHindiEpisodes(Array.isArray(series?.episodes) ? series.episodes : []);
        })
        .catch(() => {
          if (!active) return;
          setHindiEpisodes([]);
        });
    }
    return () => {
      active = false;
    };
  }, [media?.id, siteMode, isHindi, media?.episodes, media?.description]);

  const availableSeasons = useMemo(() => {
    if (!isHindi || hindiEpisodes.length === 0) return [];
    const set = new Set<number>();
    for (const ep of hindiEpisodes) {
      if (typeof ep.season === 'number' && ep.season > 0) set.add(ep.season);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [isHindi, hindiEpisodes]);

  const hasSeasonTabs = isHindi && availableSeasons.length > 1;
  const activeSeason = hasSeasonTabs
    ? selectedSeason && availableSeasons.includes(selectedSeason)
      ? selectedSeason
      : (() => {
          const histEp = historyEntry?.episode
            ? hindiEpisodes.find((ep) => ep.number === historyEntry.episode)
            : null;
          return histEp?.season ?? availableSeasons[0];
        })()
    : null;

  useEffect(() => {
    if (hasSeasonTabs && activeSeason != null && selectedSeason == null) {
      setSelectedSeason(activeSeason);
    }
  }, [hasSeasonTabs, activeSeason, selectedSeason]);

  const visibleHindiEpisodes = useMemo(() => {
    if (!hasSeasonTabs || activeSeason == null) return [];
    return hindiEpisodes.filter((ep) => ep.season === activeSeason);
  }, [hasSeasonTabs, activeSeason, hindiEpisodes]);

  const activeMedia =
    media && hydrated && hydrated.id === media.id
      ? {
          ...media,
          ...hydrated,
          coverImage: hydrated.coverImage?.extraLarge ? hydrated.coverImage : media.coverImage,
          bannerImage: hydrated.bannerImage || media.bannerImage,
          genres: hydrated.genres?.length ? hydrated.genres : media.genres,
          description: hydrated.description || media.description,
          episodes: hydrated.episodes ?? media.episodes,
        }
      : media;

  const episodeCount = activeMedia
    ? Math.max(
        1,
        Math.min(
          2000,
          activeMedia.episodes || activeMedia.nextAiringEpisode?.episode || (isHindi ? 1 : 12)
        )
      )
    : 0;

  return (
    <AnimatePresence>
      {activeMedia && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-5">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, y: 44, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 36, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 410, damping: 32 }}
            className="glass-strong relative z-10 max-h-[90dvh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-t-3xl shadow-2xl sm:rounded-3xl lg:max-w-5xl"
            role="dialog"
            aria-modal="true"
            aria-label={getDisplayTitle(activeMedia)}
          >
            {/* Banner Header */}
            <div className="relative h-52 w-full sm:h-60 lg:h-64">
              <SafeImage
                src={activeMedia.bannerImage || activeMedia.coverImage.extraLarge}
                alt={getDisplayTitle(activeMedia)}
                fallbackTitle={getDisplayTitle(activeMedia)}
                className="h-full w-full"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/15" />

              <button
                type="button"
                onClick={onClose}
                aria-label="Close details"
                className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-transform active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>

              <div className="absolute inset-x-5 bottom-5 flex items-end gap-4">
                <div className="hidden w-24 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/20 shadow-lg sm:block">
                  <SafeImage
                    src={activeMedia.coverImage.extraLarge || activeMedia.coverImage.large}
                    alt={getDisplayTitle(activeMedia)}
                    className="aspect-[3/4] w-full"
                  />
                </div>
                <div className="min-w-0 text-white">
                  <p className="text-xs font-medium text-white/75">
                    {[
                      isHindi ? 'Hindi Dub' : null,
                      isHindi && activeMedia.format === 'TV' ? 'Series' : activeMedia.format,
                      isHindi ? null : activeMedia.seasonYear,
                      isHindi ? null : activeMedia.studios[0],
                      !isHindi && activeMedia.averageScore
                        ? `${(activeMedia.averageScore / 10).toFixed(1)} / 10`
                        : null,
                      isHindi && activeMedia.episodes ? `${activeMedia.episodes} episodes` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold leading-tight text-balance">
                    {getDisplayTitle(activeMedia)}
                  </h2>
                </div>
              </div>
            </div>

            <div className="p-5 sm:p-6 lg:p-7">
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:items-start lg:gap-8">
                {/* LEFT: Actions, metadata & synopsis */}
                <div className="space-y-5">
                  {/* Primary Actions */}
                  <div className="flex flex-wrap items-center gap-3">
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => onWatch(activeMedia, historyEntry?.episode || 1)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#FF5A5F] px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-[#FF5A5F]/25 transition-colors hover:bg-[#FF7074]"
                    >
                      <Play className="h-4 w-4" fill="currentColor" />
                      {historyEntry
                        ? `Resume Ep ${historyEntry.episode} (${formatTimecode(historyEntry.currentTime)})`
                        : isHindi
                        ? 'Watch in Hindi'
                        : 'Watch Episode 1'}
                    </motion.button>

                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => onToggleSave(activeMedia)}
                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-colors ${
                        isSaved
                          ? 'bg-[#0E1117] text-white dark:bg-white dark:text-[#0E1117]'
                          : 'bg-black/[0.06] text-[#0E1117] hover:bg-black/[0.1] dark:bg-white/10 dark:text-white dark:hover:bg-white/15'
                      }`}
                    >
                      <Bookmark className="h-4 w-4" fill={isSaved ? 'currentColor' : 'none'} />
                      {isSaved ? 'Saved' : 'Watchlist'}
                    </motion.button>
                  </div>

                  {/* Clean unboxed details */}
                  <div className="space-y-3">
                    <p className="text-xs font-medium text-[#525B70] dark:text-[#9AA3B5]">
                      {activeMedia.genres.join(' · ')}
                      {activeMedia.nextAiringEpisode && (
                        <>
                          {' · '}
                          <span className="font-semibold text-[#D93841] dark:text-[#FF7074] tabular-nums">
                            Ep {activeMedia.nextAiringEpisode.episode} in{' '}
                            {formatCountdown(activeMedia.nextAiringEpisode.airingAt)}
                          </span>
                        </>
                      )}
                    </p>
                    {hydrating && !activeMedia.description ? (
                      <div className="max-w-prose space-y-2" aria-label="Loading synopsis">
                        <div className="skeleton-shimmer h-3.5 w-full rounded" />
                        <div className="skeleton-shimmer h-3.5 w-11/12 rounded" />
                        <div className="skeleton-shimmer h-3.5 w-3/4 rounded" />
                      </div>
                    ) : activeMedia.description?.trim() ? (
                      <p className="max-w-prose text-sm leading-relaxed text-[#0E1117]/90 dark:text-[#E2E6F0]/90">
                        {stripHtml(activeMedia.description)}
                      </p>
                    ) : null}
                  </div>
                </div>

                {/* RIGHT: Quick Episode Picker */}
                <div className="lg:border-l lg:border-black/[0.08] lg:pl-7 dark:lg:border-white/[0.09]">
                  <p className="mb-3 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
                    {hydrating && !activeMedia.episodes
                      ? isHindi
                        ? 'Episodes in Hindi Dub…'
                        : 'Loading episodes…'
                      : isHindi
                      ? hasSeasonTabs
                        ? `Episodes in Hindi Dub (${availableSeasons.length} seasons · ${hindiEpisodes.length})`
                        : `Episodes in Hindi Dub (${episodeCount})`
                      : `Episodes (${episodeCount})`}
                  </p>

                  {hasSeasonTabs && (
                    <div
                      role="tablist"
                      aria-label="Seasons"
                      className="no-scrollbar mb-3 flex gap-1.5 overflow-x-auto pb-1"
                    >
                      {availableSeasons.map((s) => {
                        const selected = s === activeSeason;
                        const count = hindiEpisodes.filter((ep) => ep.season === s).length;
                        return (
                          <button
                            key={s}
                            role="tab"
                            aria-selected={selected}
                            type="button"
                            onClick={() => setSelectedSeason(s)}
                            className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold transition-colors active:scale-95 ${
                              selected
                                ? 'bg-[#FF5A5F] text-white'
                                : 'bg-black/[0.06] text-[#525B70] hover:bg-black/[0.1] hover:text-[#0E1117] dark:bg-white/[0.08] dark:text-[#9AA3B5] dark:hover:bg-white/[0.14] dark:hover:text-white'
                            }`}
                          >
                            Season {s} <span className="opacity-75 tabular-nums">({count})</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="no-scrollbar grid max-h-[300px] grid-cols-4 gap-2 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-6 lg:max-h-[380px] lg:grid-cols-5 xl:grid-cols-6">
                    {hydrating && !activeMedia.episodes
                      ? Array.from({ length: 12 }).map((_, idx) => (
                          <div key={idx} className="skeleton-shimmer h-[40px] rounded-xl" />
                        ))
                      : hasSeasonTabs
                      ? visibleHindiEpisodes.map((ep) => {
                          const isCurrent = historyEntry?.episode === ep.number;
                          return (
                            <button
                              key={ep.number}
                              type="button"
                              title={`S${ep.season} E${ep.seasonEpisode || ep.number}: ${ep.title}`}
                              onClick={() => onWatch(activeMedia, ep.number)}
                              className={`min-h-[40px] rounded-xl text-xs font-semibold tabular-nums transition-all active:scale-95 ${
                                isCurrent
                                  ? 'bg-[#FF5A5F] text-white'
                                  : 'bg-black/[0.05] text-[#0E1117] hover:bg-black/[0.1] dark:bg-white/[0.07] dark:text-[#E2E6F0] dark:hover:bg-white/[0.14]'
                              }`}
                            >
                              {ep.seasonEpisode || ep.number}
                            </button>
                          );
                        })
                      : Array.from({ length: episodeCount }).map((_, idx) => {
                          const ep = idx + 1;
                          const isCurrent = historyEntry?.episode === ep;
                          return (
                            <button
                              key={ep}
                              type="button"
                              onClick={() => onWatch(activeMedia, ep)}
                              className={`min-h-[40px] rounded-xl text-xs font-semibold tabular-nums transition-all active:scale-95 ${
                                isCurrent
                                  ? 'bg-[#FF5A5F] text-white'
                                  : 'bg-black/[0.05] text-[#0E1117] hover:bg-black/[0.1] dark:bg-white/[0.07] dark:text-[#E2E6F0] dark:hover:bg-white/[0.14]'
                              }`}
                            >
                              {ep}
                            </button>
                          );
                        })}
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
