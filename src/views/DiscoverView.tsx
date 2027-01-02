import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  ANIME_GENRES,
  HINDI_GENRES,
  type AnimeMedia,
  type SiteMode,
  type WatchHistoryEntry,
} from '../types/anime';
import { searchAnime } from '../services/animeApi';
import { AnimeCard } from '../components/AnimeCard';
import { CardRowSkeleton } from '../components/Skeletons';

interface DiscoverViewProps {
  history: WatchHistoryEntry[];
  watchlist: number[];
  siteMode: SiteMode;
  initialGenre?: string;
  initialSeason?: string | null;
  initialYear?: number | null;
  onFilterChange?: (filters: { genre: string; season: string | null; year: number | null }) => void;
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode?: number) => void;
  onToggleSave: (media: AnimeMedia) => void;
}

const FORMATS = ['All', 'TV', 'MOVIE', 'OVA', 'ONA'];
const HINDI_FORMATS = ['All', 'TV', 'MOVIE'];

export function DiscoverView({
  history,
  watchlist,
  siteMode,
  initialGenre = 'All',
  initialSeason = null,
  initialYear = null,
  onFilterChange,
  onSelectAnime,
  onPlayAnime,
  onToggleSave,
}: DiscoverViewProps) {
  const isHindi = siteMode === 'hi';
  const formats = isHindi ? HINDI_FORMATS : FORMATS;
  const genres = isHindi ? HINDI_GENRES : ANIME_GENRES;
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState(initialGenre);
  const [season, setSeason] = useState<string | null>(initialSeason);
  const [year, setYear] = useState<number | null>(initialYear);
  const [format, setFormat] = useState('All');
  const [sort, setSort] = useState('POPULARITY_DESC');
  const [results, setResults] = useState<AnimeMedia[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  // Sync filters when URL changes via direct navigation or browser Back/Forward
  useEffect(() => {
    setGenre(initialGenre);
    setSeason(initialSeason);
    setYear(initialYear);
  }, [initialGenre, initialSeason, initialYear]);

  const handleGenreSelect = (nextGenre: string) => {
    setGenre(nextGenre);
    setSeason(null);
    setYear(null);
    onFilterChange?.({ genre: nextGenre, season: null, year: null });
  };

  const handleClearSeason = () => {
    setSeason(null);
    setYear(null);
    onFilterChange?.({ genre, season: null, year: null });
  };

  const historyMap = new Map<number, WatchHistoryEntry>();
  history.forEach((h) => historyMap.set(h.animeId, h));

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const data = await searchAnime(
        {
          q: query,
          genre,
          format,
          season: isHindi ? undefined : season || undefined,
          year: isHindi ? null : year,
          sort: isHindi ? undefined : sort,
          page: 1,
        },
        siteMode
      );
      if (active) {
        setResults(data.items);
        setHasNextPage(data.hasNextPage);
        setPage(1);
        setLoading(false);
      }
    }, 260);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, genre, format, season, year, sort, siteMode, isHindi]);

  const handleLoadMore = async () => {
    setLoadingMore(true);
    const nextPage = page + 1;
    const data = await searchAnime(
      {
        q: query,
        genre,
        format,
        season: isHindi ? undefined : season || undefined,
        year: isHindi ? null : year,
        sort: isHindi ? undefined : sort,
        page: nextPage,
      },
      siteMode
    );
    setResults((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      return [...prev, ...data.items.filter((m) => !seen.has(m.id))];
    });
    setHasNextPage(data.hasNextPage);
    setPage(nextPage);
    setLoadingMore(false);
  };

  const seasonLabel =
    !isHindi && season && year
      ? `${season.charAt(0) + season.slice(1).toLowerCase()} ${year}`
      : null;

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl dark:text-white">
            {seasonLabel
              ? `${seasonLabel} Anime`
              : genre !== 'All'
              ? isHindi
                ? `${genre} Hindi Dub Anime`
                : `${genre} Anime`
              : isHindi
              ? 'Discover Hindi Dub Anime'
              : 'Discover Anime'}
          </h1>
          <p className="text-sm text-[#525B70] dark:text-[#9AA3B5]">
            {isHindi
              ? genre !== 'All'
                ? `Hindi-dubbed ${genre} series and movies streaming now.`
                : 'Explore the full catalog of Hindi-dubbed anime series and movies.'
              : seasonLabel
              ? `Seasonal anime releases for ${seasonLabel}.`
              : genre !== 'All'
              ? `Popular and top-rated ${genre} anime series and movies.`
              : 'Search across live seasonal series, classics, and theatrical films.'}
          </p>
        </div>

        {seasonLabel && (
          <button
            type="button"
            onClick={handleClearSeason}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#FF5A5F]/15 px-3.5 py-1.5 text-xs font-semibold text-[#D93841] transition-colors hover:bg-[#FF5A5F]/25 dark:text-[#FF7074]"
          >
            {seasonLabel}
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Search & Controls */}
      <div className="glass-panel space-y-4 rounded-3xl p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#525B70] dark:text-[#9AA3B5]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isHindi
                  ? 'Search Hindi-dubbed anime titles...'
                  : 'Search titles, franchises, or genres...'
              }
              className="min-h-[44px] w-full rounded-2xl border border-black/10 bg-white/75 pl-10 pr-10 text-sm text-[#0E1117] placeholder:text-[#525B70]/70 transition-colors focus:border-black/25 focus:outline-none dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:placeholder:text-[#9AA3B5]/70 dark:focus:border-white/25"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/10 text-[#0E1117] dark:bg-white/15 dark:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {!isHindi && (
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort results"
              className="min-h-[44px] rounded-2xl border border-black/10 bg-white/75 px-4 text-xs font-semibold text-[#0E1117] transition-colors focus:border-black/25 focus:outline-none dark:border-white/10 dark:bg-[#181B25] dark:text-white dark:focus:border-white/25"
            >
              <option value="POPULARITY_DESC">Most Popular</option>
              <option value="TRENDING_DESC">Trending</option>
              <option value="SCORE_DESC">Highest Rated</option>
              <option value="START_DATE_DESC">Newest Releases</option>
            </select>
          )}
        </div>

        {/* Format tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {formats.map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => setFormat(fmt)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors active:scale-95 ${
                format === fmt
                  ? 'bg-[#0E1117] text-white dark:bg-white dark:text-[#0E1117]'
                  : 'bg-black/[0.05] text-[#525B70] hover:text-[#0E1117] dark:bg-white/[0.06] dark:text-[#9AA3B5] dark:hover:text-white'
              }`}
            >
              {fmt === 'MOVIE' ? 'Movies' : isHindi && fmt === 'TV' ? 'Series' : fmt}
            </button>
          ))}
        </div>

        {/* Genre swipe bar */}
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
          {['All', ...genres].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => handleGenreSelect(g)}
              className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition-all active:scale-95 ${
                genre === g
                  ? 'bg-[#FF5A5F] text-white shadow-sm'
                  : 'bg-black/[0.05] text-[#0E1117] hover:bg-black/[0.1] dark:bg-white/[0.06] dark:text-[#E2E6F0] dark:hover:bg-white/[0.12]'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      {/* Results grid */}
      {loading ? (
        <CardRowSkeleton count={12} />
      ) : results.length === 0 ? (
        <div className="glass-panel flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
          <p className="font-display text-lg font-semibold text-[#0E1117] dark:text-white">
            {isHindi ? 'No Hindi-dubbed anime found' : 'No matching anime found'}
          </p>
          <p className="mt-1 text-sm text-[#525B70] dark:text-[#9AA3B5]">
            Try clearing your search term or switching genre filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setFormat('All');
              handleGenreSelect('All');
            }}
            className="mt-5 rounded-full bg-[#FF5A5F] px-5 py-2 text-xs font-semibold text-white"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {results.map((media) => (
              <AnimeCard
                key={media.id}
                media={media}
                onSelect={onSelectAnime}
                onQuickPlay={onPlayAnime}
                isSaved={watchlist.includes(media.id)}
                onToggleSave={onToggleSave}
                historyEntry={historyMap.get(media.id)}
              />
            ))}
          </div>

          {hasNextPage && (
            <div className="flex justify-center pt-4">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="glass-panel inline-flex min-h-[44px] items-center rounded-full px-7 py-2.5 text-sm font-semibold text-[#0E1117] transition-transform active:scale-95 disabled:opacity-60 dark:text-white"
              >
                {loadingMore ? 'Loading more...' : 'Load More Anime'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
