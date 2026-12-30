import { AnimatePresence, motion } from 'framer-motion';
import { Bookmark, Play, X } from 'lucide-react';
import type { AnimeMedia, WatchHistoryEntry } from '../types/anime';
import { getDisplayTitle, stripHtml } from '../types/anime';
import { formatCountdown, formatTimecode } from '../services/storage';
import { SafeImage } from './SafeImage';

interface AnimeDetailSheetProps {
  media: AnimeMedia | null;
  onClose: () => void;
  onWatch: (media: AnimeMedia, episode: number) => void;
  isSaved: boolean;
  onToggleSave: (media: AnimeMedia) => void;
  historyEntry?: WatchHistoryEntry;
}

export function AnimeDetailSheet({
  media,
  onClose,
  onWatch,
  isSaved,
  onToggleSave,
  historyEntry,
}: AnimeDetailSheetProps) {
  return (
    <AnimatePresence>
      {media && (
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
            className="glass-strong relative z-10 max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl shadow-2xl sm:rounded-3xl"
            role="dialog"
            aria-modal="true"
            aria-label={getDisplayTitle(media)}
          >
            {/* Banner Header */}
            <div className="relative h-52 w-full sm:h-64">
              <SafeImage
                src={media.bannerImage || media.coverImage.extraLarge}
                alt={getDisplayTitle(media)}
                fallbackTitle={getDisplayTitle(media)}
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
                    src={media.coverImage.extraLarge || media.coverImage.large}
                    alt={getDisplayTitle(media)}
                    className="aspect-[3/4] w-full"
                  />
                </div>
                <div className="min-w-0 text-white">
                  <p className="text-xs font-medium text-white/75">
                    {[
                      media.format,
                      media.seasonYear,
                      media.studios[0],
                      media.averageScore ? `${(media.averageScore / 10).toFixed(1)} / 10` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold leading-tight text-balance">
                    {getDisplayTitle(media)}
                  </h2>
                </div>
              </div>
            </div>

            <div className="space-y-6 p-5 sm:p-6">
              {/* Primary Actions */}
              <div className="flex flex-wrap items-center gap-3">
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => onWatch(media, historyEntry?.episode || 1)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#FF5A5F] px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-[#FF5A5F]/25 transition-colors hover:bg-[#FF7074]"
                >
                  <Play className="h-4 w-4" fill="currentColor" />
                  {historyEntry
                    ? `Resume Ep ${historyEntry.episode} (${formatTimecode(historyEntry.currentTime)})`
                    : 'Watch Episode 1'}
                </motion.button>

                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => onToggleSave(media)}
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
                  {media.genres.join(' · ')}
                  {media.nextAiringEpisode && (
                    <>
                      {' · '}
                      <span className="font-semibold text-[#D93841] dark:text-[#FF7074] tabular-nums">
                        Ep {media.nextAiringEpisode.episode} in{' '}
                        {formatCountdown(media.nextAiringEpisode.airingAt)}
                      </span>
                    </>
                  )}
                </p>
                <p className="max-w-prose text-sm leading-relaxed text-[#0E1117]/90 dark:text-[#E2E6F0]/90">
                  {stripHtml(media.description)}
                </p>
              </div>

              {/* Quick Episode Picker */}
              <div>
                <p className="mb-3 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
                  Episodes ({media.episodes || media.nextAiringEpisode?.episode || 12})
                </p>
                <div className="no-scrollbar grid max-h-[300px] grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-6">
                  {Array.from({
                    length: Math.min(2000, media.episodes || media.nextAiringEpisode?.episode || 12),
                  }).map((_, idx) => {
                    const ep = idx + 1;
                    const isCurrent = historyEntry?.episode === ep;
                    return (
                      <button
                        key={ep}
                        type="button"
                        onClick={() => onWatch(media, ep)}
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
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
