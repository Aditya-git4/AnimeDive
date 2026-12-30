import { motion } from 'framer-motion';
import { Bookmark, Play } from 'lucide-react';
import type { AnimeMedia, WatchHistoryEntry } from '../types/anime';
import { getDisplayTitle } from '../types/anime';
import { formatTimecode } from '../services/storage';
import { SafeImage } from './SafeImage';

interface AnimeCardProps {
  media: AnimeMedia;
  onSelect: (media: AnimeMedia) => void;
  onQuickPlay?: (media: AnimeMedia, episode?: number) => void;
  isSaved?: boolean;
  onToggleSave?: (media: AnimeMedia) => void;
  historyEntry?: WatchHistoryEntry;
  compact?: boolean;
}

export function AnimeCard({
  media,
  onSelect,
  onQuickPlay,
  isSaved,
  onToggleSave,
  historyEntry,
  compact = false,
}: AnimeCardProps) {
  const title = getDisplayTitle(media);
  const progressPct =
    historyEntry && historyEntry.duration > 0
      ? Math.min(100, Math.round((historyEntry.currentTime / historyEntry.duration) * 100))
      : 0;

  const metaParts: string[] = [];
  if (media.format) metaParts.push(media.format);
  if (media.episodes) metaParts.push(`${media.episodes} eps`);
  else if (media.nextAiringEpisode) metaParts.push(`Ep ${media.nextAiringEpisode.episode} next`);
  if (media.averageScore) metaParts.push(`${(media.averageScore / 10).toFixed(1)}`);

  return (
    <motion.article
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.965 }}
      transition={{ type: 'spring', stiffness: 420, damping: 28 }}
      className={`group flex flex-col ${compact ? 'w-[156px] shrink-0 sm:w-[178px]' : 'w-full'}`}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(media)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(media);
          }
        }}
        className="relative aspect-[3/4] w-full cursor-pointer overflow-hidden rounded-2xl border border-black/[0.07] bg-slate-200/70 shadow-sm transition-shadow duration-200 group-hover:shadow-lg group-hover:shadow-black/15 dark:border-white/[0.08] dark:bg-white/[0.03] dark:group-hover:shadow-black/45"
      >
        <SafeImage
          src={media.coverImage.extraLarge || media.coverImage.large}
          alt={title}
          fallbackTitle={title}
          className="h-full w-full transition-transform duration-500 ease-out group-hover:scale-[1.045]"
        />

        {/* Subtle bottom scrim on hover / progress */}
        <div
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/80 via-black/30 to-transparent transition-opacity duration-200 ${
            historyEntry ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        />

        {/* Hover action controls */}
        <div className="absolute inset-x-0 top-0 flex items-center justify-end p-2.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100 focus-within:opacity-100">
          {onToggleSave && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSave(media);
              }}
              aria-label={isSaved ? 'Remove from watchlist' : 'Add to watchlist'}
              className={`flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                isSaved
                  ? 'bg-[#FF5A5F] text-white'
                  : 'bg-black/55 text-white hover:bg-black/75'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" fill={isSaved ? 'currentColor' : 'none'} />
            </button>
          )}
        </div>

        {/* Center play affordance on hover */}
        {onQuickPlay && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickPlay(media, historyEntry?.episode || 1);
            }}
            aria-label={`Play ${title}`}
            className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#FF5A5F] text-white opacity-0 shadow-md shadow-[#FF5A5F]/35 transition-all duration-200 hover:bg-[#FF7074] group-hover:opacity-100 focus-visible:opacity-100 active:scale-90"
          >
            <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
          </button>
        )}

        {/* Resume progress bar */}
        {historyEntry && (
          <div className="absolute inset-x-0 bottom-0 px-3 pb-2.5 pt-1">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-white tabular-nums">
              <span>Ep {historyEntry.episode}</span>
              <span>{formatTimecode(historyEntry.currentTime)}</span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-white/25">
              <div
                className="h-full rounded-full bg-[#FF5A5F] transition-all"
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Unboxed clean typographic metadata */}
      <button
        type="button"
        onClick={() => onSelect(media)}
        className="mt-2.5 text-left"
      >
        <h3 className="line-clamp-1 font-display text-sm font-semibold leading-snug text-[#0E1117] transition-colors group-hover:text-[#D93841] dark:text-[#F4F5F8] dark:group-hover:text-[#FF7074]">
          {title}
        </h3>
        <p className="mt-0.5 line-clamp-1 text-xs text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
          {metaParts.join(' · ') || 'Anime'}
        </p>
      </button>
    </motion.article>
  );
}
