import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Play, Search, X } from 'lucide-react';
import type { AnimeMedia, SiteMode } from '../types/anime';
import { getDisplayTitle } from '../types/anime';
import { searchAnime } from '../services/animeApi';
import { SafeImage } from './SafeImage';

interface SearchOverlayProps {
  open: boolean;
  siteMode: SiteMode;
  onClose: () => void;
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode?: number) => void;
  onOpenDiscover: () => void;
}

export function SearchOverlay({
  open,
  siteMode,
  onClose,
  onSelectAnime,
  onPlayAnime,
  onOpenDiscover,
}: SearchOverlayProps) {
  const isHindi = siteMode === 'hi';
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AnimeMedia[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    } else {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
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
    }, query.trim() ? 220 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, open, siteMode]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-16 sm:px-6 sm:pt-20">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-md"
          />

          <motion.div
            initial={{ opacity: 0, y: -18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -14, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            className="glass-strong relative z-10 flex max-h-[78dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Search Anime"
          >
            {/* Search input header */}
            <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3.5 sm:px-5 dark:border-white/[0.09]">
              <Search className="h-5 w-5 shrink-0 text-[#FF5A5F]" strokeWidth={2.2} />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  isHindi
                    ? 'Search Hindi-dubbed anime titles...'
                    : 'Search anime titles, genres, or movies...'
                }
                className="flex-1 bg-transparent text-sm font-medium text-[#0E1117] placeholder:text-[#525B70]/70 focus:outline-none focus:ring-0 sm:text-base dark:text-white dark:placeholder:text-[#9AA3B5]/70"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.08] text-[#0E1117] transition-transform active:scale-90 dark:bg-white/10 dark:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close search"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[#525B70] transition-all hover:text-[#0E1117] active:scale-90 dark:bg-white/10 dark:text-[#9AA3B5] dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Live Results */}
            <div className="no-scrollbar flex-1 overflow-y-auto p-3 sm:p-4">
              <div className="mb-2.5 flex items-center justify-between px-2">
                <p className="text-xs font-semibold text-[#525B70] dark:text-[#9AA3B5]">
                  {query.trim()
                    ? 'Search Results'
                    : isHindi
                    ? 'Trending Hindi Dubs'
                    : 'Trending Right Now'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDiscover();
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#D93841] hover:underline dark:text-[#FF7074]"
                >
                  Full Catalog
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              {loading ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="flex items-center gap-3.5 rounded-2xl p-2">
                      <div className="skeleton-shimmer h-16 w-12 shrink-0 rounded-xl" />
                      <div className="flex-1 space-y-2">
                        <div className="skeleton-shimmer h-4 w-2/3 rounded" />
                        <div className="skeleton-shimmer h-3 w-1/3 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : results.length === 0 ? (
                <div className="py-12 text-center">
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
                <div className="space-y-1">
                  {results.map((media) => {
                    const title = getDisplayTitle(media);
                    return (
                      <div
                        key={media.id}
                        className="group flex items-center gap-3.5 rounded-2xl p-2 transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectAnime(media);
                          }}
                          className="shrink-0"
                        >
                          <SafeImage
                            src={media.coverImage.large || media.coverImage.extraLarge}
                            alt={title}
                            fallbackTitle={title}
                            className="h-16 w-12 rounded-xl"
                          />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectAnime(media);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate font-display text-sm font-semibold text-[#0E1117] group-hover:text-[#D93841] dark:text-white dark:group-hover:text-[#FF7074]">
                            {title}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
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
                            onClose();
                            onPlayAnime(media, 1);
                          }}
                          aria-label={`Play ${title}`}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#FF5A5F]/15 text-[#D93841] transition-all hover:bg-[#FF5A5F] hover:text-white active:scale-90 dark:text-[#FF7074]"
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
        </div>
      )}
    </AnimatePresence>
  );
}
