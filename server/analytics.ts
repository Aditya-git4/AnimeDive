import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), 'data', 'analytics.json');
const MAX_DAYS = 90;
const MAX_ANIME_ENTRIES = 500;
const MAX_EPISODE_ENTRIES = 400;
const MAX_SEARCH_ENTRIES = 300;
const MAX_DAILY_HASHES = 20000;
const FLUSH_DEBOUNCE_MS = 15_000;

const BOT_RE =
  /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|whatsapp|telegrambot|discordbot|curl\/|wget\/|python-requests|go-http-client|headlesschrome|lighthouse|pingdom|uptimerobot/i;

export interface DailyBucket {
  pageviews: number;
  uniqueVisitors: number;
  watches: number;
  enWatches: number;
  hiWatches: number;
  searches: number;
}

export interface AnimeStat {
  id: number;
  title: string;
  mode: 'en' | 'hi';
  count: number;
  lastWatchedAt: number;
}

export interface EpisodeStat {
  id: number;
  title: string;
  episode: number;
  mode: 'en' | 'hi';
  count: number;
  lastWatchedAt: number;
}

export interface SearchStat {
  query: string;
  mode: 'en' | 'hi';
  count: number;
  lastSearchedAt: number;
}

interface PersistedAnalytics {
  version: 1;
  days: Record<string, DailyBucket>;
  anime: Record<string, AnimeStat>;
  episodes: Record<string, EpisodeStat>;
  searches: Record<string, SearchStat>;
}

export interface AnalyticsSummary {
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

function emptyBucket(): DailyBucket {
  return {
    pageviews: 0,
    uniqueVisitors: 0,
    watches: 0,
    enWatches: 0,
    hiWatches: 0,
    searches: 0,
  };
}

function getDateKey(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function isBotUserAgent(ua: string): boolean {
  return BOT_RE.test(ua);
}

function isTrackablePagePath(pathname: string): boolean {
  if (!pathname.startsWith('/')) return false;
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/__/auth') ||
    pathname.startsWith('/__/firebase') ||
    pathname.startsWith('/sitemaps/') ||
    pathname.startsWith('/admin') ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/favicon.ico' ||
    pathname === '/og-image.jpg'
  ) {
    return false;
  }
  if (/\.(js|mjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|xml|txt|json)$/i.test(pathname)) {
    return false;
  }
  return true;
}

function pruneMapByRecency<T extends { count: number }>(
  map: Record<string, T>,
  maxEntries: number,
  getTs: (item: T) => number
) {
  const keys = Object.keys(map);
  if (keys.length <= maxEntries) return;
  keys.sort((a, b) => {
    const ca = map[a].count;
    const cb = map[b].count;
    if (cb !== ca) return cb - ca;
    return getTs(map[b]) - getTs(map[a]);
  });
  for (let i = maxEntries; i < keys.length; i += 1) {
    delete map[keys[i]];
  }
}

export class AnalyticsStore {
  private readonly filePath: string;
  private readonly salt: string;
  private data: PersistedAnalytics;
  private dailyVisitorHashes: Map<string, Set<string>> = new Map();
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(filePath = DEFAULT_STORE_PATH) {
    this.filePath = filePath;
    this.salt = crypto.randomBytes(16).toString('hex');
    this.data = this.load();
  }

  private load(): PersistedAnalytics {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedAnalytics>;
        if (parsed && parsed.version === 1 && parsed.days) {
          return {
            version: 1,
            days: parsed.days || {},
            anime: parsed.anime || {},
            episodes: parsed.episodes || {},
            searches: parsed.searches || {},
          };
        }
      }
    } catch {
      // Corrupt or unreadable file — start fresh without crashing server
    }
    return {
      version: 1,
      days: {},
      anime: {},
      episodes: {},
      searches: {},
    };
  }

  private ensureDay(dateKey = getDateKey()): DailyBucket {
    if (!this.data.days[dateKey]) {
      this.data.days[dateKey] = emptyBucket();
    }
    // Prune days older than MAX_DAYS
    const allDays = Object.keys(this.data.days).sort();
    while (allDays.length > MAX_DAYS) {
      const oldest = allDays.shift();
      if (oldest) {
        delete this.data.days[oldest];
        this.dailyVisitorHashes.delete(oldest);
      }
    }
    return this.data.days[dateKey];
  }

  private markDirty() {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, FLUSH_DEBOUNCE_MS);
    if (typeof this.flushTimer.unref === 'function') {
      this.flushTimer.unref();
    }
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      console.error('[analytics] flush error:', err instanceof Error ? err.message : err);
    }
  }

  recordPageView(ip: string, userAgent: string, pathname: string, now = Date.now()) {
    if (!isTrackablePagePath(pathname)) return;
    if (isBotUserAgent(userAgent)) return;

    const dateKey = getDateKey(now);
    const bucket = this.ensureDay(dateKey);
    bucket.pageviews += 1;

    // Privacy-safe daily unique visitor hash (no raw IP ever stored)
    const visitorHash = crypto
      .createHash('sha256')
      .update(`${this.salt}:${dateKey}:${ip}:${userAgent.slice(0, 80)}`)
      .digest('hex')
      .slice(0, 16);

    let set = this.dailyVisitorHashes.get(dateKey);
    if (!set) {
      set = new Set<string>();
      this.dailyVisitorHashes.set(dateKey, set);
      // Keep only the last 2 days of hash sets in RAM
      const hashKeys = Array.from(this.dailyVisitorHashes.keys()).sort();
      while (hashKeys.length > 2) {
        const oldKey = hashKeys.shift();
        if (oldKey) this.dailyVisitorHashes.delete(oldKey);
      }
    }
    if (!set.has(visitorHash) && set.size < MAX_DAILY_HASHES) {
      set.add(visitorHash);
      bucket.uniqueVisitors += 1;
    }
    this.markDirty();
  }

  recordWatch(
    animeId: number,
    title: string,
    episode: number,
    mode: 'en' | 'hi',
    now = Date.now()
  ) {
    if (!Number.isInteger(animeId) || animeId <= 0) return;
    if (!Number.isInteger(episode) || episode <= 0) return;
    const safeTitle = (title || `Anime #${animeId}`).trim().slice(0, 120);

    const bucket = this.ensureDay(getDateKey(now));
    bucket.watches += 1;
    if (mode === 'hi') bucket.hiWatches += 1;
    else bucket.enWatches += 1;

    const animeKey = `${mode}:${animeId}`;
    const existingAnime = this.data.anime[animeKey];
    if (existingAnime) {
      existingAnime.count += 1;
      existingAnime.lastWatchedAt = now;
      if (safeTitle && safeTitle !== `Anime #${animeId}`) {
        existingAnime.title = safeTitle;
      }
    } else {
      this.data.anime[animeKey] = {
        id: animeId,
        title: safeTitle,
        mode,
        count: 1,
        lastWatchedAt: now,
      };
    }

    const epKey = `${mode}:${animeId}:${episode}`;
    const existingEp = this.data.episodes[epKey];
    if (existingEp) {
      existingEp.count += 1;
      existingEp.lastWatchedAt = now;
      if (safeTitle && safeTitle !== `Anime #${animeId}`) {
        existingEp.title = safeTitle;
      }
    } else {
      this.data.episodes[epKey] = {
        id: animeId,
        title: safeTitle,
        episode,
        mode,
        count: 1,
        lastWatchedAt: now,
      };
    }

    pruneMapByRecency(this.data.anime, MAX_ANIME_ENTRIES, (a) => a.lastWatchedAt);
    pruneMapByRecency(this.data.episodes, MAX_EPISODE_ENTRIES, (e) => e.lastWatchedAt);
    this.markDirty();
  }

  recordSearch(rawQuery: string, mode: 'en' | 'hi', now = Date.now()) {
    const query = rawQuery.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
    if (query.length < 2) return;

    const bucket = this.ensureDay(getDateKey(now));
    bucket.searches += 1;

    const key = `${mode}:${query}`;
    const existing = this.data.searches[key];
    if (existing) {
      existing.count += 1;
      existing.lastSearchedAt = now;
    } else {
      this.data.searches[key] = {
        query,
        mode,
        count: 1,
        lastSearchedAt: now,
      };
    }

    pruneMapByRecency(this.data.searches, MAX_SEARCH_ENTRIES, (s) => s.lastSearchedAt);
    this.markDirty();
  }

  getSummary(now = Date.now()): AnalyticsSummary {
    const todayKey = getDateKey(now);
    const today = this.data.days[todayKey] || emptyBucket();

    const last7Days = emptyBucket();
    const last30Days = emptyBucket();
    const dailySeries: Array<DailyBucket & { date: string }> = [];

    for (let i = 29; i >= 0; i -= 1) {
      const key = getDateKey(now - i * 86_400_000);
      const b = this.data.days[key] || emptyBucket();
      last30Days.pageviews += b.pageviews;
      last30Days.uniqueVisitors += b.uniqueVisitors;
      last30Days.watches += b.watches;
      last30Days.enWatches += b.enWatches;
      last30Days.hiWatches += b.hiWatches;
      last30Days.searches += b.searches;

      if (i < 7) {
        last7Days.pageviews += b.pageviews;
        last7Days.uniqueVisitors += b.uniqueVisitors;
        last7Days.watches += b.watches;
        last7Days.enWatches += b.enWatches;
        last7Days.hiWatches += b.hiWatches;
        last7Days.searches += b.searches;
      }

      if (i < 14) {
        dailySeries.push({ date: key, ...b });
      }
    }

    const totalWatches = Object.values(this.data.anime).reduce((sum, a) => sum + a.count, 0);
    const topAnime = Object.values(this.data.anime)
      .sort((a, b) => b.count - a.count || b.lastWatchedAt - a.lastWatchedAt)
      .slice(0, 25);
    const topEpisodes = Object.values(this.data.episodes)
      .sort((a, b) => b.lastWatchedAt - a.lastWatchedAt || b.count - a.count)
      .slice(0, 25);
    const topSearches = Object.values(this.data.searches)
      .sort((a, b) => b.count - a.count || b.lastSearchedAt - a.lastSearchedAt)
      .slice(0, 25);

    return {
      generatedAt: new Date(now).toISOString(),
      today,
      last7Days,
      last30Days,
      totalWatches,
      dailySeries,
      topAnime,
      topEpisodes,
      topSearches,
    };
  }
}

export const analyticsStore = new AnalyticsStore();

// Flush gracefully on process exit
process.once('SIGTERM', () => analyticsStore.flush());
process.once('SIGINT', () => analyticsStore.flush());

export function analyticsPageViewMiddleware(req: Request, _res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    const ua = String(req.headers['user-agent'] || '');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    analyticsStore.recordPageView(ip, ua, req.path);
  }
  next();
}

export function verifyAnalyticsAdminKey(provided: string | undefined, expected: string | undefined): boolean {
  if (!expected || expected.length < 16 || !provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function extractAdminKeyFromReq(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerKey = req.headers['x-admin-key'];
  if (typeof headerKey === 'string') return headerKey.trim();
  return undefined;
}
