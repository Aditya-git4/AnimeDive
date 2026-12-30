import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Clock, Play } from 'lucide-react';
import type { AiringScheduleItem, AnimeMedia } from '../types/anime';
import { getDisplayTitle } from '../types/anime';
import { formatCountdown } from '../services/storage';
import { SafeImage } from '../components/SafeImage';
import { ScheduleSkeleton } from '../components/Skeletons';

interface ScheduleViewProps {
  schedule: AiringScheduleItem[];
  loading: boolean;
  onSelectAnime: (media: AnimeMedia) => void;
  onPlayAnime: (media: AnimeMedia, episode: number) => void;
}

export function ScheduleView({
  schedule,
  loading,
  onSelectAnime,
  onPlayAnime,
}: ScheduleViewProps) {
  const days = useMemo(() => {
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return {
        index: i,
        key: d.toDateString(),
        short: i === 0 ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' }),
        dateNum: d.getDate(),
        month: d.toLocaleDateString(undefined, { month: 'short' }),
      };
    });
  }, []);

  const [selectedKey, setSelectedKey] = useState(days[0].key);
  const [, setTick] = useState(0);

  // Refresh countdown text every 60s
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 60000);
    return () => window.clearInterval(id);
  }, []);

  const filtered = useMemo(() => {
    return schedule.filter((item) => {
      const itemDate = new Date(item.airingAt * 1000).toDateString();
      return itemDate === selectedKey;
    });
  }, [schedule, selectedKey]);

  return (
    <div className="space-y-6 pb-10">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0E1117] sm:text-3xl dark:text-white">
          Broadcast Schedule
        </h1>
        <p className="text-sm text-[#525B70] dark:text-[#9AA3B5]">
          Weekly upcoming simulcast episodes converted to your local time zone.
        </p>
      </div>

      {/* Horizontal iOS day selector */}
      <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
        {days.map((day) => {
          const active = day.key === selectedKey;
          return (
            <button
              key={day.key}
              type="button"
              onClick={() => setSelectedKey(day.key)}
              className={`relative flex min-w-[78px] shrink-0 flex-col items-center rounded-2xl px-4 py-3 text-center transition-all active:scale-95 ${
                active
                  ? 'bg-[#FF5A5F] text-white shadow-lg shadow-[#FF5A5F]/25'
                  : 'glass-panel text-[#0E1117] hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.08]'
              }`}
            >
              <span className="text-[11px] font-medium opacity-85">{day.short}</span>
              <span className="mt-0.5 font-display text-lg font-bold tabular-nums">
                {day.dateNum}
              </span>
              <span className="text-[10px] opacity-75">{day.month}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <ScheduleSkeleton />
      ) : filtered.length === 0 ? (
        <div className="glass-panel rounded-3xl px-6 py-14 text-center">
          <p className="font-display text-base font-semibold text-[#0E1117] dark:text-white">
            No scheduled premieres for this day
          </p>
          <p className="mt-1 text-sm text-[#525B70] dark:text-[#9AA3B5]">
            Pick another day on the strip above to browse upcoming episodes.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((item) => {
            const airingDate = new Date(item.airingAt * 1000);
            const localTime = airingDate.toLocaleTimeString(undefined, {
              hour: '2-digit',
              minute: '2-digit',
            });
            const hasAired = item.airingAt * 1000 <= Date.now();
            return (
              <motion.div
                key={item.id}
                whileTap={{ scale: 0.985 }}
                className="glass-panel flex items-center gap-4 rounded-2xl p-3.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.055]"
              >
                <button
                  type="button"
                  onClick={() => onSelectAnime(item.media)}
                  className="shrink-0"
                >
                  <SafeImage
                    src={item.media.coverImage.large}
                    alt={getDisplayTitle(item.media)}
                    className="h-20 w-15 rounded-xl"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => onSelectAnime(item.media)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-xs font-medium text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                    {localTime} · Episode {item.episode}
                  </p>
                  <h3 className="mt-0.5 line-clamp-1 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
                    {getDisplayTitle(item.media)}
                  </h3>
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-medium tabular-nums">
                    <Clock className="h-3 w-3 shrink-0 text-[#FF5A5F]" />
                    <span
                      className={
                        hasAired
                          ? 'text-[#525B70] dark:text-[#9AA3B5]'
                          : 'text-[#D93841] dark:text-[#FF7074]'
                      }
                    >
                      {hasAired ? 'Aired today' : `In ${formatCountdown(item.airingAt)}`}
                    </span>
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => onPlayAnime(item.media, item.episode)}
                  aria-label={`Watch ${getDisplayTitle(item.media)} episode ${item.episode}`}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FF5A5F]/15 text-[#D93841] transition-colors hover:bg-[#FF5A5F] hover:text-white dark:text-[#FF7074]"
                >
                  <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
                </button>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}
