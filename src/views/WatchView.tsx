import { useState } from 'react';
import { ArrowLeft, Bookmark, Link2 } from 'lucide-react';
import {
  DEMO_PREVIEW_STREAMS,
  type AnimeMedia,
  type CustomStreamSource,
  type StreamAudio,
  type WatchHistoryEntry,
} from '../types/anime';
import { getDisplayTitle, stripHtml } from '../types/anime';
import { formatCountdown } from '../services/storage';
import { CustomPlayer } from '../components/CustomPlayer';
import { StreamSourceModal } from '../components/StreamSourceModal';
import { AnimeCard } from '../components/AnimeCard';
import { SafeImage } from '../components/SafeImage';
import { PlayerSkeleton } from '../components/Skeletons';

interface WatchViewProps {
  media: AnimeMedia | null;
  episode: number;
  loading: boolean;
  historyEntry?: WatchHistoryEntry;
  customSource: CustomStreamSource | null;
  isSaved: boolean;
  onBack: () => void;
  onEpisodeChange: (episode: number) => void;
  onSaveStreamSource: (source: CustomStreamSource) => void;
  onClearStreamSource: () => void;
  onProgress: (currentTime: number, duration: number, audio: StreamAudio) => void;
  onToggleSave: (media: AnimeMedia) => void;
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode?: number) => void;
}

export function WatchView({
  media,
  episode,
  loading,
  historyEntry,
  customSource,
  isSaved,
  onBack,
  onEpisodeChange,
  onSaveStreamSource,
  onClearStreamSource,
  onProgress,
  onToggleSave,
  onSelectAnime,
  onPlayAnime,
}: WatchViewProps) {
  const [audio, setAudio] = useState<StreamAudio>(customSource?.audio || historyEntry?.audio || 'sub');
  const [theaterMode, setTheaterMode] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  const [streamModalOpen, setStreamModalOpen] = useState(false);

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

  const totalEpisodes = Math.max(
    episode,
    media.episodes || media.nextAiringEpisode?.episode || 12
  );
  const effectiveSource: CustomStreamSource = customSource || {
    url: DEMO_PREVIEW_STREAMS[0].url,
    type: DEMO_PREVIEW_STREAMS[0].type,
    label: 'Preview Stream (Attach your link anytime)',
    audio,
    updatedAt: 0,
  };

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

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setStreamModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#FF5A5F] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-transform active:scale-95"
          >
            <Link2 className="h-3.5 w-3.5" />
            {customSource ? 'Edit Stream Link' : 'Add Stream Link'}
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
      </div>

      {/* Main layout: Player + Episode Tray */}
      <div className={`grid grid-cols-1 gap-6 ${theaterMode ? '' : 'lg:grid-cols-12'}`}>
        <div className={theaterMode ? 'w-full' : 'space-y-4 lg:col-span-8'}>
          <CustomPlayer
            title={title}
            episode={episode}
            poster={media.bannerImage || media.coverImage.extraLarge}
            source={effectiveSource}
            initialTime={initialTime}
            audio={audio}
            theaterMode={theaterMode}
            autoNext={autoNext}
            hasNextEpisode={episode < totalEpisodes}
            onAudioChange={setAudio}
            onToggleTheater={() => setTheaterMode((p) => !p)}
            onToggleAutoNext={() => setAutoNext((p) => !p)}
            onNextEpisode={() => onEpisodeChange(Math.min(totalEpisodes, episode + 1))}
            onOpenStreamModal={() => setStreamModalOpen(true)}
            onProgress={(ct, dur) => onProgress(ct, dur, audio)}
          />

          {/* Clean source info strip */}
          <div className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs">
            <p className="text-[#525B70] dark:text-[#9AA3B5]">
              Source:{' '}
              <span className="font-semibold text-[#0E1117] dark:text-white">
                {effectiveSource.label}
              </span>
              {!customSource && (
                <span>
                  {' · '}Showing sample HLS stream until you attach your own URL.
                </span>
              )}
            </p>
            <button
              type="button"
              onClick={() => setStreamModalOpen(true)}
              className="font-semibold text-[#D93841] hover:underline dark:text-[#FF7074]"
            >
              Paste custom URL
            </button>
          </div>

          {/* Anime Info Panel */}
          <div className="glass-panel flex flex-col gap-5 rounded-3xl p-5 sm:flex-row">
            <SafeImage
              src={media.coverImage.extraLarge || media.coverImage.large}
              alt={title}
              className="hidden h-44 w-32 shrink-0 rounded-2xl sm:block"
            />
            <div className="min-w-0 space-y-2.5">
              <p className="text-xs font-medium text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                {[
                  media.format,
                  media.seasonYear,
                  media.studios[0],
                  media.averageScore ? `${(media.averageScore / 10).toFixed(1)} / 10` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <h1 className="font-display text-xl font-bold leading-snug text-[#0E1117] sm:text-2xl dark:text-white">
                {title} — Episode {episode}
              </h1>
              <p className="text-xs font-medium text-[#525B70] dark:text-[#9AA3B5]">
                {media.genres.join(' · ')}
                {media.nextAiringEpisode && (
                  <>
                    {' · '}
                    <span className="font-semibold text-[#D93841] dark:text-[#FF7074] tabular-nums">
                      Ep {media.nextAiringEpisode.episode} airs in{' '}
                      {formatCountdown(media.nextAiringEpisode.airingAt)}
                    </span>
                  </>
                )}
              </p>
              <p className="text-sm leading-relaxed text-[#0E1117]/85 dark:text-[#E2E6F0]/85">
                {stripHtml(media.description)}
              </p>
            </div>
          </div>
        </div>

        {/* Episode List Tray */}
        <aside className={theaterMode ? 'w-full' : 'lg:col-span-4'}>
          <div className="glass-panel rounded-3xl p-4 sm:p-5">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="font-display text-base font-bold text-[#0E1117] dark:text-white">
                Episodes
              </h2>
              <span className="text-xs text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                {totalEpisodes} total
              </span>
            </div>

            <div className="no-scrollbar grid max-h-[460px] grid-cols-5 gap-2 overflow-y-auto pr-1 sm:grid-cols-6 lg:grid-cols-4">
              {Array.from({ length: Math.min(100, totalEpisodes) }).map((_, idx) => {
                const epNum = idx + 1;
                const isActive = epNum === episode;
                const isWatched =
                  historyEntry && epNum < historyEntry.episode;
                return (
                  <button
                    key={epNum}
                    type="button"
                    onClick={() => onEpisodeChange(epNum)}
                    className={`min-h-[42px] rounded-xl text-xs font-semibold tabular-nums transition-all active:scale-95 ${
                      isActive
                        ? 'bg-[#FF5A5F] text-white shadow-sm shadow-[#FF5A5F]/30'
                        : isWatched
                        ? 'bg-black/[0.03] text-[#525B70] dark:bg-white/[0.03] dark:text-[#9AA3B5]'
                        : 'bg-black/[0.06] text-[#0E1117] hover:bg-black/[0.11] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]'
                    }`}
                  >
                    {epNum}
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

      <StreamSourceModal
        open={streamModalOpen}
        onClose={() => setStreamModalOpen(false)}
        title={title}
        episode={episode}
        currentSource={customSource}
        onSaveSource={onSaveStreamSource}
        onClearSource={onClearStreamSource}
      />
    </div>
  );
}
