import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bookmark, RefreshCw, TriangleAlert } from 'lucide-react';
import {
  type AnimeMedia,
  type CustomStreamSource,
  type SiteMode,
  type StreamAudio,
  type StreamServerId,
  type WatchHistoryEntry,
  getDisplayTitle,
  stripHtml,
} from '../types/anime';
import { formatCountdown } from '../services/storage';
import { STREAM_SERVERS, type StreamSeries } from '../services/streamApi';
import { CustomPlayer } from '../components/CustomPlayer';
import { AnimeCard } from '../components/AnimeCard';
import { SafeImage } from '../components/SafeImage';
import { PlayerSkeleton } from '../components/Skeletons';

interface WatchViewProps {
  media: AnimeMedia | null;
  siteMode: SiteMode;
  episode: number;
  loading: boolean;
  historyEntry?: WatchHistoryEntry;
  customSource: CustomStreamSource | null;
  subtitles: { url: string; label: string; default?: boolean }[];
  intro: { start: number; end: number } | null;
  streamLoading: boolean;
  streamError: string | null;
  streamSeries: StreamSeries | null;
  audio: StreamAudio;
  server: StreamServerId;
  serverSwitching: boolean;
  isSaved: boolean;
  onBack: () => void;
  onEpisodeChange: (episode: number) => void;
  onAudioChange: (audio: StreamAudio) => void;
  onServerChange: (server: StreamServerId) => void;
  onRetryStream: () => void;
  onProgress: (currentTime: number, duration: number, audio: StreamAudio) => void;
  onToggleSave: (media: AnimeMedia) => void;
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode?: number) => void;
}

interface DisplayEpisode {
  number: number;
  season?: number;
  seasonEpisode?: number;
  title: string;
  hasSub: boolean;
  hasDub: boolean;
  filler: boolean;
}

export function WatchView({
  media,
  siteMode,
  episode,
  loading,
  historyEntry,
  customSource,
  subtitles,
  intro,
  streamLoading,
  streamError,
  streamSeries,
  audio,
  server,
  serverSwitching,
  isSaved,
  onBack,
  onEpisodeChange,
  onAudioChange,
  onServerChange,
  onRetryStream,
  onProgress,
  onToggleSave,
  onSelectAnime,
  onPlayAnime,
}: WatchViewProps) {
  const [theaterMode, setTheaterMode] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  const [useBackupEmbed, setUseBackupEmbed] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);
  const activeEpRef = useRef<HTMLButtonElement>(null);
  const isHindi = siteMode === 'hi';

  useEffect(() => {
    setUseBackupEmbed(false);
  }, [media?.id, episode, customSource?.url]);

  const providerEpisodes = streamSeries?.episodes;
  const providerTotal = providerEpisodes?.length ?? 0;

  const displayEpisodes = useMemo<DisplayEpisode[]>(() => {
    if (providerEpisodes && providerEpisodes.length > 0) {
      return providerEpisodes.map((ep) => ({
        number: ep.number,
        season: ep.season,
        seasonEpisode: ep.seasonEpisode,
        title: ep.title,
        hasSub: isHindi ? false : ep.hasSub,
        hasDub: ep.hasDub,
        filler: ep.filler,
      }));
    }
    const fallbackTotal = Math.max(
      episode,
      media?.episodes || media?.nextAiringEpisode?.episode || (isHindi ? 1 : 12)
    );
    return Array.from({ length: Math.min(2000, fallbackTotal) }, (_, idx) => ({
      number: idx + 1,
      title: `Episode ${idx + 1}`,
      hasSub: !isHindi,
      hasDub: true,
      filler: false,
    }));
  }, [providerEpisodes, episode, media?.episodes, media?.nextAiringEpisode?.episode, isHindi]);

  const availableSeasons = useMemo(() => {
    if (!isHindi) return [];
    const set = new Set<number>();
    for (const ep of displayEpisodes) {
      if (typeof ep.season === 'number' && ep.season > 0) set.add(ep.season);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [isHindi, displayEpisodes]);

  const currentEpSeason = useMemo(() => {
    const found = displayEpisodes.find((ep) => ep.number === episode);
    return found?.season ?? availableSeasons[0] ?? null;
  }, [displayEpisodes, episode, availableSeasons]);

  useEffect(() => {
    if (availableSeasons.length > 1 && currentEpSeason != null) {
      setSelectedSeason(currentEpSeason);
    } else {
      setSelectedSeason(null);
    }
  }, [media?.id, episode, currentEpSeason, availableSeasons.length]);

  const hasSeasonTabs = isHindi && availableSeasons.length > 1;
  const activeSeason = hasSeasonTabs
    ? selectedSeason && availableSeasons.includes(selectedSeason)
      ? selectedSeason
      : currentEpSeason ?? availableSeasons[0]
    : null;
  const visibleEpisodes = useMemo(() => {
    if (!hasSeasonTabs || activeSeason == null) return displayEpisodes;
    return displayEpisodes.filter((ep) => ep.season === activeSeason);
  }, [hasSeasonTabs, activeSeason, displayEpisodes]);

  const activeEpInfo = displayEpisodes.find((ep) => ep.number === episode);

  useEffect(() => {
    activeEpRef.current?.scrollIntoView({ block: 'nearest' });
  }, [episode, displayEpisodes.length, activeSeason]);

  if (loading || !media) {
    return (
      <div className="space-y-4 pb-10">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#525B70] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
        <PlayerSkeleton />
      </div>
    );
  }

  const totalEpisodes = Math.max(episode, displayEpisodes.length || providerTotal);
  const backupEmbedUrl = isHindi ? customSource?.backupEmbedUrl || null : null;
  const canToggleBackup = Boolean(backupEmbedUrl && customSource?.type !== 'embed');
  const effectiveSource: CustomStreamSource | null =
    customSource && useBackupEmbed && backupEmbedUrl
      ? {
          ...customSource,
          url: backupEmbedUrl,
          type: 'embed',
          label: 'Anime Type Hindi Direct',
        }
      : customSource;

  const providerEntry = providerEpisodes?.find((ep) => ep.number === episode);
  const subAvailable = isHindi ? false : providerEntry ? providerEntry.hasSub : true;
  const dubAvailable = providerEntry ? providerEntry.hasDub : true;

  const nextEpisodeNumber = (() => {
    if (providerEpisodes && providerEpisodes.length > 0) {
      const next = providerEpisodes.find((ep) => ep.number > episode);
      return next ? next.number : null;
    }
    return episode < totalEpisodes ? episode + 1 : null;
  })();

  const title = getDisplayTitle(media);
  const initialTime = historyEntry?.episode === episode ? historyEntry.currentTime : 0;

  return (
    <div className="space-y-8 pb-12">
      {/* Top breadcrumb bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-full bg-black/[0.05] px-4 py-2 text-xs font-semibold text-[#0E1117] transition-transform active:scale-95 dark:bg-white/[0.08] dark:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>

        <button
          type="button"
          onClick={() => onToggleSave(media)}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-colors active:scale-95 ${
            isSaved
              ? 'bg-[#0E1117] text-white dark:bg-white dark:text-[#0E1117]'
              : 'bg-black/[0.05] text-[#0E1117] dark:bg-white/[0.08] dark:text-white'
          }`}
        >
          <Bookmark className="h-3.5 w-3.5" fill={isSaved ? 'currentColor' : 'none'} />
          {isSaved ? 'Saved' : 'Save'}
        </button>
      </div>

      {/* Main layout: Player + Episode Tray */}
      <div className={`grid grid-cols-1 gap-6 ${theaterMode ? '' : 'lg:grid-cols-12'}`}>
        <div className={theaterMode ? 'w-full' : 'space-y-4 lg:col-span-8'}>
          {effectiveSource ? (
            <CustomPlayer
              title={title}
              episode={episode}
              poster={media.bannerImage || media.coverImage.extraLarge}
              source={effectiveSource}
              initialTime={initialTime}
              audio={audio}
              subtitles={isHindi ? [] : subtitles}
              intro={intro}
              subAvailable={subAvailable}
              dubAvailable={dubAvailable}
              siteMode={siteMode}
              theaterMode={theaterMode}
              autoNext={autoNext}
              hasNextEpisode={nextEpisodeNumber !== null}
              serverSwitching={isHindi ? false : serverSwitching}
              onAudioChange={onAudioChange}
              onServerChange={isHindi ? undefined : onServerChange}
              onSwitchToFasterServer={
                canToggleBackup && !useBackupEmbed ? () => setUseBackupEmbed(true) : undefined
              }
              onToggleTheater={() => setTheaterMode((p) => !p)}
              onToggleAutoNext={() => setAutoNext((p) => !p)}
              onNextEpisode={() => {
                if (nextEpisodeNumber !== null) onEpisodeChange(nextEpisodeNumber);
              }}
              onProgress={(ct, dur) => onProgress(ct, dur, audio)}
            />
          ) : streamError ? (
            <div className="flex aspect-video min-h-[260px] w-full flex-col items-center justify-center gap-3 rounded-3xl bg-black px-4 py-6 text-center text-white shadow-2xl shadow-black/40 ring-1 ring-white/10 sm:px-6">
              <TriangleAlert className="h-8 w-8 text-[#FF7074]" />
              <p className="max-w-md text-sm text-white/90">{streamError}</p>
              <button
                type="button"
                onClick={onRetryStream}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#FF5A5F] px-4 py-2 text-xs font-semibold text-white transition-transform active:scale-95 hover:bg-[#FF7074]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Try again
              </button>
              {!isHindi && (
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-white/45">
                    Server
                  </span>
                  {STREAM_SERVERS.map((option) => {
                    const selected = server === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          if (!selected) onServerChange(option.id);
                        }}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors active:scale-95 ${
                          selected
                            ? 'bg-white text-black'
                            : 'bg-white/10 text-white/75 hover:bg-white/20 hover:text-white'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-3xl bg-black text-white shadow-2xl shadow-black/40 ring-1 ring-white/10">
              <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/25 border-t-[#FF5A5F]" />
              <p className="text-xs text-white/70">
                {streamLoading ? 'Finding the best stream…' : 'Preparing player…'}
              </p>
            </div>
          )}

          {/* Anime Info Panel */}
          {canToggleBackup && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/[0.07] bg-black/[0.03] px-3.5 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]">
              <span className="text-[#525B70] dark:text-[#9AA3B5]">
                {useBackupEmbed ? 'Playing on faster server.' : 'Buffering slowly? Try the faster server.'}
              </span>
              <button
                type="button"
                onClick={() => setUseBackupEmbed((prev) => !prev)}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors active:scale-95 ${
                  useBackupEmbed
                    ? 'bg-[#0E1117] text-white dark:bg-white dark:text-[#0E1117]'
                    : 'bg-[#FF5A5F] text-white hover:bg-[#FF7074]'
                }`}
              >
                {useBackupEmbed ? 'Back to Primary Server' : 'Faster Server'}
              </button>
            </div>
          )}
          <div className="glass-panel flex flex-col gap-5 rounded-3xl p-5 sm:flex-row">
            <SafeImage
              src={media.coverImage.extraLarge || media.coverImage.large}
              alt={title}
              className="hidden h-44 w-32 shrink-0 rounded-2xl sm:block"
            />
            <div className="min-w-0 space-y-2.5">
              <p className="text-xs font-medium text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                {[
                  isHindi ? 'Hindi Dub' : null,
                  isHindi && media.format === 'TV' ? 'Series' : media.format,
                  isHindi ? null : media.seasonYear,
                  isHindi ? null : media.studios[0],
                  !isHindi && media.averageScore
                    ? `${(media.averageScore / 10).toFixed(1)} / 10`
                    : null,
                  isHindi && media.episodes ? `${media.episodes} episodes` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <h1 className="font-display text-xl font-bold leading-snug text-[#0E1117] sm:text-2xl dark:text-white">
                {hasSeasonTabs && activeEpInfo?.season && activeEpInfo?.seasonEpisode
                  ? `${title} — Season ${activeEpInfo.season}, Episode ${activeEpInfo.seasonEpisode}`
                  : `${title} — Episode ${episode}`}
              </h1>
              {providerEntry && (
                <p className="text-sm font-medium text-[#0E1117] dark:text-[#E2E6F0]">
                  {providerEntry.title}
                </p>
              )}
              <p className="text-xs font-medium text-[#525B70] dark:text-[#9AA3B5]">
                {media.genres.join(' · ')}
                {media.nextAiringEpisode && (
                  <>
                    {' · '}
                    <span className="font-semibold text-[#D93841] tabular-nums dark:text-[#FF7074]">
                      Ep {media.nextAiringEpisode.episode} airs in{' '}
                      {formatCountdown(media.nextAiringEpisode.airingAt)}
                    </span>
                  </>
                )}
              </p>
              {media.description?.trim() ? (
                <p className="text-sm leading-relaxed text-[#0E1117]/85 dark:text-[#E2E6F0]/85">
                  {stripHtml(media.description)}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Episode List Tray */}
        <aside className={theaterMode ? 'w-full' : 'lg:col-span-4'}>
          <div className="glass-panel rounded-3xl p-4 sm:p-5">
            <div className="mb-1 flex items-baseline justify-between">
              <h2 className="font-display text-base font-bold text-[#0E1117] dark:text-white">
                Episodes
              </h2>
              <span className="text-xs text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                {displayEpisodes.length || providerTotal} total
              </span>
            </div>
            {streamSeries && (
              <p className="mb-3 text-[11px] text-[#525B70] dark:text-[#9AA3B5]">
                {isHindi
                  ? hasSeasonTabs
                    ? `${availableSeasons.length} seasons · ${streamSeries.counts.dub || streamSeries.counts.total || 0} episodes in Hindi dub`
                    : `${streamSeries.counts.dub || streamSeries.counts.total || 0} episodes in Hindi dub`
                  : `${streamSeries.counts.sub} sub · ${streamSeries.counts.dub} dub available`}
              </p>
            )}

            {hasSeasonTabs && (
              <div
                role="tablist"
                aria-label="Seasons"
                className="no-scrollbar mb-3 flex gap-1.5 overflow-x-auto pb-1"
              >
                {availableSeasons.map((s) => {
                  const selected = s === activeSeason;
                  const count = displayEpisodes.filter((ep) => ep.season === s).length;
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

            <div
              className={`no-scrollbar grid max-h-[460px] gap-2 overflow-y-auto pr-1 ${
                theaterMode
                  ? 'grid-cols-5 sm:grid-cols-8 md:grid-cols-10 lg:grid-cols-12'
                  : 'mt-3 grid-cols-5 sm:grid-cols-8 md:grid-cols-10 lg:grid-cols-4 xl:grid-cols-5'
              }`}
            >
              {visibleEpisodes.map((ep) => {
                const isActive = ep.number === episode;
                const isWatched = historyEntry && ep.number < historyEntry.episode;
                const labelNumber = hasSeasonTabs && ep.seasonEpisode ? ep.seasonEpisode : ep.number;
                const missingAudio = isHindi
                  ? !ep.hasDub
                  : audio === 'dub'
                  ? !ep.hasDub
                  : !ep.hasSub;
                const unplayable = isHindi ? !ep.hasDub : !ep.hasSub && !ep.hasDub;
                const tooltip = `${ep.filler ? 'Filler · ' : ''}${
                  hasSeasonTabs && ep.season && ep.seasonEpisode
                    ? `S${ep.season} E${ep.seasonEpisode}`
                    : `Episode ${ep.number}`
                }: ${ep.title}${
                  isHindi ? ' · Hindi Dub' : `${ep.hasSub ? ' · SUB' : ''}${ep.hasDub ? ' · DUB' : ''}`
                }`;
                return (
                  <button
                    key={ep.number}
                    ref={isActive ? activeEpRef : undefined}
                    type="button"
                    disabled={unplayable}
                    title={tooltip}
                    onClick={() => onEpisodeChange(ep.number)}
                    className={`min-h-[42px] rounded-xl text-xs font-semibold tabular-nums transition-all active:scale-95 ${
                      unplayable
                        ? 'cursor-not-allowed bg-black/[0.02] text-[#525B70]/45 line-through dark:bg-white/[0.02] dark:text-[#9AA3B5]/40'
                        : isActive
                        ? 'bg-[#FF5A5F] text-white shadow-sm shadow-[#FF5A5F]/30'
                        : isWatched
                        ? 'bg-black/[0.03] text-[#525B70] dark:bg-white/[0.03] dark:text-[#9AA3B5]'
                        : missingAudio
                        ? 'bg-black/[0.05] text-[#0E1117]/55 dark:bg-white/[0.06] dark:text-white/50'
                        : 'bg-black/[0.06] text-[#0E1117] hover:bg-black/[0.11] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]'
                    }`}
                  >
                    {labelNumber}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>

      {/* Recommendations below player */}
      {media.recommendations && media.recommendations.length > 0 && (
        <section className="space-y-4 pt-2">
          <h2 className="font-display text-xl font-bold tracking-tight text-[#0E1117] dark:text-white">
            More Like This
          </h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {media.recommendations.slice(0, 6).map((rec) => (
              <AnimeCard
                key={rec.id}
                media={rec}
                onSelect={onSelectAnime}
                onQuickPlay={onPlayAnime}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
