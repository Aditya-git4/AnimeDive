import { useState } from 'react';
import { motion } from 'framer-motion';
import { Play, Trash2 } from 'lucide-react';
import { BRAND_LOGO_PATH } from '../data/fallbackAnime';
import type { AnimeMedia, WatchHistoryEntry } from '../types/anime';
import { formatTimecode } from '../services/storage';
import { AnimeCard } from '../components/AnimeCard';
import { SafeImage } from '../components/SafeImage';

interface HistoryViewProps {
  isGuest?: boolean;
  history: WatchHistoryEntry[];
  watchlistItems: AnimeMedia[];
  watchlistIds: number[];
  onPlayHistory: (entry: WatchHistoryEntry) => void;
  onRemoveHistory: (animeId: number) => void;
  onClearHistory: () => void;
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode?: number) => void;
  onToggleSave: (media: AnimeMedia) => void;
  onOpenDiscover: () => void;
  onSignIn?: () => void;
}

export function HistoryView({
  isGuest = false,
  history,
  watchlistItems,
  watchlistIds,
  onPlayHistory,
  onRemoveHistory,
  onClearHistory,
  onSelectAnime,
  onPlayAnime,
  onToggleSave,
  onOpenDiscover,
  onSignIn,
}: HistoryViewProps) {
  const [tab, setTab] = useState<'history' | 'watchlist'>('history');

  if (isGuest) {
    return (
      <div className="space-y-6 pb-10">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl dark:text-white">
            Your Library
          </h1>
          <p className="text-sm text-[#525B70] dark:text-[#9AA3B5]">
            Sign in to save bookmarks, track watch history, and get personalized picks.
          </p>
        </div>

        <div className="glass-panel flex flex-col items-center rounded-3xl px-6 py-14 text-center">
          <div className="mb-4 h-20 w-20 overflow-hidden rounded-full shadow-lg ring-2 ring-[#FF5A5F]/50">
            <img
              src={BRAND_LOGO_PATH}
              alt="Anime Type mascot"
              draggable={false}
              className="h-full w-full scale-[1.28] object-cover select-none"
            />
          </div>
          <p className="font-display text-xl font-bold text-[#0E1117] dark:text-white">
            Sign in to unlock your library
          </p>
          <p className="mx-auto mt-2 max-w-md text-sm text-[#525B70] dark:text-[#9AA3B5]">
            Bookmark your favorite anime, pick up episodes right where you paused, and get recommendations tailored to your watch time.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onSignIn}
              className="rounded-full bg-[#FF5A5F] px-7 py-2.5 text-xs font-semibold text-white shadow-sm transition-transform hover:bg-[#FF7074] active:scale-95"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={onOpenDiscover}
              className="rounded-full bg-black/[0.06] px-6 py-2.5 text-xs font-semibold text-[#0E1117] transition-colors hover:bg-black/[0.11] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]"
            >
              Browse Anime
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl dark:text-white">
            Your Library
          </h1>
          <p className="text-sm text-[#525B70] dark:text-[#9AA3B5]">
            Resume right where you paused or jump back into saved series.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-full bg-black/[0.06] p-1 dark:bg-white/[0.07]">
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'history'
                ? 'bg-white text-[#0E1117] shadow-sm dark:bg-[#222633] dark:text-white'
                : 'text-[#525B70] dark:text-[#9AA3B5]'
            }`}
          >
            History ({history.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('watchlist')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'watchlist'
                ? 'bg-white text-[#0E1117] shadow-sm dark:bg-[#222633] dark:text-white'
                : 'text-[#525B70] dark:text-[#9AA3B5]'
            }`}
          >
            Watchlist ({watchlistIds.length})
          </button>
        </div>
      </div>

      {tab === 'history' ? (
        history.length === 0 ? (
          <div className="glass-panel rounded-3xl px-6 py-16 text-center">
            <p className="font-display text-lg font-semibold text-[#0E1117] dark:text-white">
              Your watch history is empty
            </p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-[#525B70] dark:text-[#9AA3B5]">
              Start watching any episode in the custom player and Anime Type will remember your exact timestamp.
            </p>
            <button
              type="button"
              onClick={onOpenDiscover}
              className="mt-5 rounded-full bg-[#FF5A5F] px-6 py-2.5 text-xs font-semibold text-white"
            >
              Browse Anime
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClearHistory}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#525B70] hover:bg-black/[0.05] hover:text-[#D93841] dark:text-[#9AA3B5] dark:hover:bg-white/[0.07] dark:hover:text-[#FF7074]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear all history
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {history.map((entry) => {
                const pct =
                  entry.duration > 0
                    ? Math.min(100, Math.round((entry.currentTime / entry.duration) * 100))
                    : 0;
                return (
                  <motion.div
                    key={entry.animeId}
                    layout
                    className="glass-panel flex items-center gap-3 rounded-2xl p-3 sm:gap-4 sm:p-3.5"
                  >
                    <button
                      type="button"
                      onClick={() => onPlayHistory(entry)}
                      className="relative h-16 w-24 shrink-0 overflow-hidden rounded-xl sm:h-20 sm:w-32"
                    >
                      <SafeImage
                        src={entry.bannerImage || entry.coverImage}
                        alt={entry.title}
                        fallbackTitle={entry.title}
                        className="h-full w-full"
                      />
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/30">
                        <div
                          className="h-full bg-[#FF5A5F]"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </button>

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onPlayHistory(entry)}
                        className="block max-w-full truncate text-left font-display text-sm font-semibold text-[#0E1117] hover:text-[#D93841] dark:text-white dark:hover:text-[#FF7074]"
                      >
                        {entry.title}
                      </button>
                      <p className="mt-0.5 truncate text-[11px] text-[#525B70] tabular-nums sm:text-xs dark:text-[#9AA3B5]">
                        Ep {entry.episode} · {formatTimecode(entry.currentTime)} /{' '}
                        {formatTimecode(entry.duration)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#525B70]/80 dark:text-[#9AA3B5]/80">
                        {pct}% watched · {entry.audio.toUpperCase()}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-col items-center gap-1 sm:flex-row sm:gap-1.5">
                      <button
                        type="button"
                        onClick={() => onPlayHistory(entry)}
                        aria-label={`Resume ${entry.title}`}
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FF5A5F] text-white transition-transform active:scale-90"
                      >
                        <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveHistory(entry.animeId)}
                        aria-label={`Remove ${entry.title} from history`}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-[#525B70] hover:bg-black/[0.06] hover:text-[#D93841] sm:h-9 sm:w-9 dark:text-[#9AA3B5] dark:hover:bg-white/10 dark:hover:text-[#FF7074]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        )
      ) : watchlistItems.length === 0 ? (
        <div className="glass-panel rounded-3xl px-6 py-16 text-center">
          <p className="font-display text-lg font-semibold text-[#0E1117] dark:text-white">
            Nothing saved yet
          </p>
          <p className="mt-1 text-sm text-[#525B70] dark:text-[#9AA3B5]">
            Tap the bookmark button on any anime to keep it handy here.
          </p>
          <button
            type="button"
            onClick={onOpenDiscover}
            className="mt-5 rounded-full bg-[#FF5A5F] px-6 py-2.5 text-xs font-semibold text-white"
          >
            Explore Shows
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {watchlistItems.map((media) => (
            <AnimeCard
              key={media.id}
              media={media}
              onSelect={onSelectAnime}
              onQuickPlay={onPlayAnime}
              isSaved={watchlistIds.includes(media.id)}
              onToggleSave={onToggleSave}
            />
          ))}
        </div>
      )}
    </div>
  );
}
