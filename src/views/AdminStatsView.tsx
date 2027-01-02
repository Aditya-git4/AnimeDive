import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Lock, LogOut, Play, RefreshCw, Search, Users } from 'lucide-react';

interface DailyBucket {
  pageviews: number;
  uniqueVisitors: number;
  watches: number;
  enWatches: number;
  hiWatches: number;
  searches: number;
}

interface AnimeStat {
  id: number;
  title: string;
  mode: 'en' | 'hi';
  count: number;
  lastWatchedAt: number;
}

interface EpisodeStat {
  id: number;
  title: string;
  episode: number;
  mode: 'en' | 'hi';
  count: number;
  lastWatchedAt: number;
}

interface SearchStat {
  query: string;
  mode: 'en' | 'hi';
  count: number;
  lastSearchedAt: number;
}

interface AnalyticsSummary {
  generatedAt: string;
  today: DailyBucket;
  last7Days: DailyBucket;
  last30Days: DailyBucket;
  totalWatches: number;
  dailySeries: Array<DailyBucket & { date: string }>;
  topAnime: AnimeStat[];
  topEpisodes: EpisodeStat[];
  topSearches: SearchStat[];
}

const SESSION_KEY = 'animetype_admin_stats_key';

function formatRelative(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export default function AdminStatsView({ onBack }: { onBack: () => void }) {
  const [adminKey, setAdminKey] = useState<string>(() => {
    try {
      return sessionStorage.getItem(SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [inputKey, setInputKey] = useState('');
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchStats = useCallback(async (key: string) => {
    if (!key) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/stats', {
        headers: { Authorization: `Bearer ${key}` },
        cache: 'no-store',
      });
      if (res.status === 401) {
        setError('Invalid admin key.');
        setData(null);
        return;
      }
      if (res.status === 503) {
        setError('ANALYTICS_ADMIN_KEY is not configured on the server yet.');
        setData(null);
        return;
      }
      if (!res.ok) {
        setError(`Failed to load stats (HTTP ${res.status}).`);
        setData(null);
        return;
      }
      const json = (await res.json()) as AnalyticsSummary;
      setData(json);
      try {
        sessionStorage.setItem(SESSION_KEY, key);
      } catch {
        // ignore storage errors
      }
    } catch {
      setError('Network error while loading stats.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (adminKey) {
      void fetchStats(adminKey);
    }
  }, [adminKey, fetchStats]);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputKey.trim();
    if (!trimmed) return;
    setAdminKey(trimmed);
  };

  const handleLogout = () => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    setAdminKey('');
    setInputKey('');
    setData(null);
    setError(null);
  };

  if (!data) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-12">
        <button
          type="button"
          onClick={onBack}
          className="mb-6 inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-[#525B70] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Anime Type
        </button>

        <form
          onSubmit={handleUnlock}
          className="glass-strong space-y-4 rounded-3xl p-6 shadow-xl"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#FF5A5F]/15 text-[#FF5A5F]">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-[#0E1117] dark:text-white">
                Anime Type Stats
              </h1>
              <p className="text-xs text-[#525B70] dark:text-[#9AA3B5]">
                Private server-side analytics (adblocker-proof)
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="admin-stats-key"
              className="block text-xs font-semibold text-[#525B70] dark:text-[#9AA3B5]"
            >
              Admin Key
            </label>
            <input
              id="admin-stats-key"
              type="password"
              value={inputKey}
              onChange={(e) => setInputKey(e.target.value)}
              placeholder="Enter ANALYTICS_ADMIN_KEY"
              autoFocus
              className="w-full rounded-xl border border-black/10 bg-white/80 px-3.5 py-2.5 text-sm text-[#0E1117] focus:border-[#FF5A5F] focus:outline-none dark:border-white/10 dark:bg-white/[0.06] dark:text-white"
            />
          </div>

          {error && (
            <p className="text-xs font-medium text-[#D93841] dark:text-[#FF7074]">{error}</p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center rounded-full bg-[#FF5A5F] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#FF7074] disabled:opacity-60"
          >
            {loading ? 'Checking...' : 'View Stats'}
          </button>
        </form>
      </div>
    );
  }

  const maxDailyPv = Math.max(1, ...data.dailySeries.map((d) => d.pageviews));
  const enTotal = data.last30Days.enWatches;
  const hiTotal = data.last30Days.hiWatches;
  const langTotal = Math.max(1, enTotal + hiTotal);
  const enPct = Math.round((enTotal / langTotal) * 100);
  const hiPct = enTotal + hiTotal > 0 ? 100 - enPct : 0;

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#525B70] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Anime Type
          </button>
          <h1 className="font-display text-2xl font-bold text-[#0E1117] dark:text-white">
            Site Analytics Dashboard
          </h1>
          <p className="text-xs text-[#525B70] dark:text-[#9AA3B5]">
            Updated {new Date(data.generatedAt).toLocaleString()} · Counts all visitors including adblockers
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchStats(adminKey)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.06] px-4 py-2 text-xs font-semibold text-[#0E1117] hover:bg-black/[0.1] disabled:opacity-60 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.06] px-4 py-2 text-xs font-semibold text-[#525B70] hover:text-[#0E1117] dark:bg-white/10 dark:text-[#9AA3B5] dark:hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Lock
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {[
          {
            label: 'Visitors Today',
            value: data.today.uniqueVisitors,
            sub: `${data.today.pageviews} pageviews`,
            icon: Users,
          },
          {
            label: 'Watches Today',
            value: data.today.watches,
            sub: `EN ${data.today.enWatches} · HI ${data.today.hiWatches}`,
            icon: Play,
          },
          {
            label: 'Last 7 Days',
            value: data.last7Days.uniqueVisitors,
            sub: `${data.last7Days.watches} watches · ${data.last7Days.pageviews} views`,
            icon: Users,
          },
          {
            label: 'Last 30 Days',
            value: data.last30Days.uniqueVisitors,
            sub: `${data.last30Days.watches} watches · ${data.last30Days.searches} searches`,
            icon: Search,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-black/[0.07] bg-white/75 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]"
            >
              <div className="flex items-center justify-between text-xs font-medium text-[#525B70] dark:text-[#9AA3B5]">
                <span>{card.label}</span>
                <Icon className="h-3.5 w-3.5 text-[#FF5A5F]" />
              </div>
              <p className="mt-2 font-display text-2xl font-bold tabular-nums text-[#0E1117] dark:text-white">
                {card.value.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-[#525B70] tabular-nums dark:text-[#9AA3B5]">
                {card.sub}
              </p>
            </div>
          );
        })}
      </div>

      {/* 14-day chart + EN/HI split */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="rounded-2xl border border-black/[0.07] bg-white/75 p-5 dark:border-white/[0.08] dark:bg-white/[0.04]">
          <h2 className="mb-4 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
            Last 14 Days — Pageviews & Watches
          </h2>
          <div className="flex h-40 items-end gap-1.5 sm:gap-2">
            {data.dailySeries.map((d) => {
              const pvH = Math.max(4, Math.round((d.pageviews / maxDailyPv) * 100));
              const wH = Math.round((d.watches / maxDailyPv) * 100);
              return (
                <div
                  key={d.date}
                  title={`${d.date}: ${d.uniqueVisitors} visitors, ${d.pageviews} views, ${d.watches} watches`}
                  className="flex flex-1 flex-col items-center gap-1"
                >
                  <div className="relative flex h-32 w-full items-end justify-center gap-0.5">
                    <div
                      style={{ height: `${pvH}%` }}
                      className="w-1/2 rounded-t bg-[#525B70]/35 dark:bg-white/25"
                    />
                    <div
                      style={{ height: `${Math.max(d.watches > 0 ? 4 : 0, wH)}%` }}
                      className="w-1/2 rounded-t bg-[#FF5A5F]"
                    />
                  </div>
                  <span className="text-[9px] tabular-nums text-[#525B70] dark:text-[#9AA3B5]">
                    {d.date.slice(8)}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex items-center gap-4 text-[11px] text-[#525B70] dark:text-[#9AA3B5]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-[#525B70]/40 dark:bg-white/30" /> Pageviews
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-[#FF5A5F]" /> Episode Watches
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-black/[0.07] bg-white/75 p-5 dark:border-white/[0.08] dark:bg-white/[0.04]">
          <h2 className="mb-4 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
            EN vs HI Watch Split (30d)
          </h2>
          <div className="flex h-4 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10">
            <div style={{ width: `${enPct}%` }} className="bg-[#3B82F6]" />
            <div style={{ width: `${hiPct}%` }} className="bg-[#FF5A5F]" />
          </div>
          <div className="mt-4 space-y-2 text-xs tabular-nums">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-[#525B70] dark:text-[#9AA3B5]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#3B82F6]" /> English (EN)
              </span>
              <span className="font-semibold text-[#0E1117] dark:text-white">
                {enTotal.toLocaleString()} ({enTotal + hiTotal ? enPct : 0}%)
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-[#525B70] dark:text-[#9AA3B5]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#FF5A5F]" /> Hindi (HI)
              </span>
              <span className="font-semibold text-[#0E1117] dark:text-white">
                {hiTotal.toLocaleString()} ({hiPct}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Tables: Top Anime, Recent Episodes, Top Searches */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-black/[0.07] bg-white/75 p-5 dark:border-white/[0.08] dark:bg-white/[0.04]">
          <h2 className="mb-3 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
            Most Watched Anime
          </h2>
          {data.topAnime.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#525B70] dark:text-[#9AA3B5]">
              No watches recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-black/[0.06] text-xs dark:divide-white/[0.07]">
              {data.topAnime.map((a) => (
                <li key={`${a.mode}:${a.id}`} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-[#0E1117] dark:text-white">{a.title}</p>
                    <p className="text-[10px] uppercase text-[#525B70] dark:text-[#9AA3B5]">
                      {a.mode} · {formatRelative(a.lastWatchedAt)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#FF5A5F]/15 px-2 py-0.5 font-semibold tabular-nums text-[#D93841] dark:text-[#FF7074]">
                    {a.count}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-black/[0.07] bg-white/75 p-5 dark:border-white/[0.08] dark:bg-white/[0.04]">
          <h2 className="mb-3 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
            Recently Watched Episodes
          </h2>
          {data.topEpisodes.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#525B70] dark:text-[#9AA3B5]">
              No episodes recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-black/[0.06] text-xs dark:divide-white/[0.07]">
              {data.topEpisodes.map((ep) => (
                <li
                  key={`${ep.mode}:${ep.id}:${ep.episode}`}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-[#0E1117] dark:text-white">
                      {ep.title} · Ep {ep.episode}
                    </p>
                    <p className="text-[10px] uppercase text-[#525B70] dark:text-[#9AA3B5]">
                      {ep.mode} · {formatRelative(ep.lastWatchedAt)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-black/[0.06] px-2 py-0.5 font-semibold tabular-nums text-[#0E1117] dark:bg-white/10 dark:text-white">
                    {ep.count}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-black/[0.07] bg-white/75 p-5 dark:border-white/[0.08] dark:bg-white/[0.04]">
          <h2 className="mb-3 font-display text-sm font-semibold text-[#0E1117] dark:text-white">
            Top Search Queries
          </h2>
          {data.topSearches.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#525B70] dark:text-[#9AA3B5]">
              No searches recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-black/[0.06] text-xs dark:divide-white/[0.07]">
              {data.topSearches.map((s) => (
                <li
                  key={`${s.mode}:${s.query}`}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-[#0E1117] dark:text-white">{s.query}</p>
                    <p className="text-[10px] uppercase text-[#525B70] dark:text-[#9AA3B5]">
                      {s.mode} · {formatRelative(s.lastSearchedAt)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-black/[0.06] px-2 py-0.5 font-semibold tabular-nums text-[#0E1117] dark:bg-white/10 dark:text-white">
                    {s.count}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
