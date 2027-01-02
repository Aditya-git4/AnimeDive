import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  StreamError,
  fetchSubtitle,
  isStreamServerId,
  proxyHlsAsset,
  resolveEpisodeStream,
  resolveSeries,
  type AnilistMatchMeta,
  type StreamAudio,
} from './server/gogoanime.js';
import { registerSeoRoutes, type SeoAnimeItem, type SeoDataProvider } from './server/seo.js';
import {
  analyticsPageViewMiddleware,
  analyticsStore,
  extractAdminKeyFromReq,
  verifyAnalyticsAdminKey,
} from './server/analytics.js';
import {
  fetchHindiDetails,
  fetchHindiEpisodeStream,
  fetchHindiHome,
  fetchHindiSearch,
  fetchHindiSeries,
  fuzzyMatchHindiTitles,
  stripHindiSeasonSuffix,
} from './server/hindi.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const TMDB_API_KEY = process.env.TMDB_API_KEY || '';

interface CacheEntry {
  expiresAt: number;
  data: unknown;
}

const memoryCache = new Map<string, CacheEntry>();

function getCached<T>(key: string): T | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached(key: string, data: unknown, ttlMs: number): void {
  const now = Date.now();
  if (memoryCache.size >= 200) {
    for (const [k, v] of memoryCache) {
      if (now > v.expiresAt) memoryCache.delete(k);
    }
  }
  if (memoryCache.size >= 200) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, { data, expiresAt: now + ttlMs });
}

async function queryAniList(query: string, variables: Record<string, unknown> = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`AniList responded with ${res.status}`);
    }
    const json = (await res.json()) as { data?: Record<string, unknown>; errors?: unknown[] };
    if (!json.data) {
      throw new Error('AniList returned empty data');
    }
    return json.data;
  } finally {
    clearTimeout(timeout);
  }
}

const MEDIA_FIELDS = `
  id
  title {
    romaji
    english
    native
  }
  description(asHtml: false)
  coverImage {
    extraLarge
    large
    color
  }
  bannerImage
  format
  status
  episodes
  duration
  season
  seasonYear
  averageScore
  popularity
  genres
  studios(isMain: true) {
    nodes {
      name
    }
  }
  nextAiringEpisode {
    airingAt
    timeUntilAiring
    episode
  }
  trailer {
    id
    site
  }
`;

function normalizeMedia(raw: Record<string, unknown>) {
  const studiosRaw = raw.studios as { nodes?: { name: string }[] } | undefined;
  const cover = (raw.coverImage || {}) as { extraLarge?: string; large?: string; color?: string | null };
  const title = (raw.title || {}) as { romaji?: string; english?: string | null; native?: string | null };
  return {
    id: Number(raw.id || 0),
    title: {
      romaji: title.romaji || title.english || 'Untitled',
      english: title.english || null,
      native: title.native || null,
    },
    description: typeof raw.description === 'string' ? raw.description : '',
    coverImage: {
      extraLarge: cover.extraLarge || cover.large || '',
      large: cover.large || cover.extraLarge || '',
      color: cover.color || null,
    },
    bannerImage: typeof raw.bannerImage === 'string' ? raw.bannerImage : null,
    format: typeof raw.format === 'string' ? raw.format : null,
    status: typeof raw.status === 'string' ? raw.status : null,
    episodes: typeof raw.episodes === 'number' ? raw.episodes : null,
    duration: typeof raw.duration === 'number' ? raw.duration : 24,
    season: typeof raw.season === 'string' ? raw.season : null,
    seasonYear: typeof raw.seasonYear === 'number' ? raw.seasonYear : null,
    averageScore: typeof raw.averageScore === 'number' ? raw.averageScore : null,
    popularity: typeof raw.popularity === 'number' ? raw.popularity : 0,
    genres: Array.isArray(raw.genres) ? raw.genres.map(String) : [],
    studios: Array.isArray(studiosRaw?.nodes) ? studiosRaw.nodes.map((s) => s.name) : [],
    nextAiringEpisode: (raw.nextAiringEpisode as Record<string, number> | null) || null,
    trailer: (raw.trailer as { id: string; site: string } | null) || null,
  };
}

function resolveTrustProxySetting(): string | number {
  const override = process.env.TRUST_PROXY?.trim();
  if (override) {
    const asNum = Number(override);
    return Number.isInteger(asNum) && asNum >= 0 ? asNum : override;
  }
  // Vercel and Render each place a managed edge/load balancer 1 hop in front of the app.
  // Oracle VM runs behind local Caddy on 127.0.0.1 / ::1, so only loopback is trusted there.
  if (process.env.VERCEL || process.env.RENDER) {
    return 1;
  }
  return 'loopback';
}

function getClientIp(req: express.Request): string {
  if (process.env.VERCEL) {
    const vercelForwarded = req.headers['x-vercel-forwarded-for'];
    if (typeof vercelForwarded === 'string' && vercelForwarded.trim()) {
      const parts = vercelForwarded.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim();
    }
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', resolveTrustProxySetting());
  app.use(express.json({ limit: '1mb' }));
  app.use(analyticsPageViewMiddleware);

  // Baseline security headers
  app.use((req, res, next) => {
    const isAuthProxy = req.path.startsWith('/__/auth') || req.path.startsWith('/__/firebase');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', isAuthProxy ? 'SAMEORIGIN' : 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // Allow OAuth popups (Google Sign-In) to communicate back to window.opener
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' https: data: blob:",
        "media-src 'self' https: blob:",
        "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com wss://*.firebaseio.com https://graphql.anilist.co https:",
        "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com https://www.youtube.com https:",
        isAuthProxy ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
        "base-uri 'self'",
        "object-src 'none'",
      ].join('; ')
    );
    next();
  });

  // Strict CORS allowlist for cross-origin API calls
  const ALLOWED_ORIGINS = new Set([
    'https://animetype.linkpc.net',
    'https://www.animetype.linkpc.net',
    'https://anime-dive.vercel.app',
    'https://anime-type.onrender.com',
    'https://137-23-52-117.sslip.io',
  ]);
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string') {
      const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (ALLOWED_ORIGINS.has(origin) || (process.env.NODE_ENV !== 'production' && isLocal)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
      } else {
        res.status(403).json({ error: 'Origin not allowed' });
        return;
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  // Lightweight per-IP rate limiter (zero external dependencies)
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  function makeRateLimiter(bucketName: string, maxRequests: number, windowMs: number) {
    return (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const now = Date.now();
      if (rateBuckets.size > 5000) {
        for (const [k, v] of rateBuckets) {
          if (now > v.resetAt) rateBuckets.delete(k);
        }
      }
      const ip = getClientIp(req);
      const key = `${bucketName}:${ip}`;
      const existing = rateBuckets.get(key);
      if (!existing || now > existing.resetAt) {
        rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
        next();
        return;
      }
      existing.count += 1;
      if (existing.count > maxRequests) {
        const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
        res.setHeader('Retry-After', String(retryAfter));
        res.status(429).json({ error: 'Too many requests. Please slow down.' });
        return;
      }
      next();
    };
  }

  app.use('/api/anime', makeRateLimiter('anime', 90, 60 * 1000));
  app.use('/api/hindi', makeRateLimiter('hindi', 90, 60 * 1000));
  app.use('/api/stream/series', makeRateLimiter('stream-meta', 45, 60 * 1000));
  app.use('/api/stream/episode', makeRateLimiter('stream-ep', 45, 60 * 1000));
  app.use('/api/stream/hls', makeRateLimiter('hls', 600, 60 * 1000));
  app.use('/api/stream/subtitle', makeRateLimiter('sub', 120, 60 * 1000));
  app.use('/api/tmdb', makeRateLimiter('tmdb', 30, 60 * 1000));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'Anime Type',
      metadata: 'AniList GraphQL (zero key required)',
      streaming: 'Anime Type HLS',
      tmdbEnabled: Boolean(TMDB_API_KEY),
    });
  });

  app.get('/api/anime/home', async (_req, res) => {
    const cacheKey = 'home_catalog';
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const query = `
        query HomeCatalog {
          trending: Page(page: 1, perPage: 12) {
            media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ${MEDIA_FIELDS} }
          }
          popular: Page(page: 1, perPage: 12) {
            media(type: ANIME, sort: POPULARITY_DESC, status: RELEASING, isAdult: false) { ${MEDIA_FIELDS} }
          }
          topRated: Page(page: 1, perPage: 12) {
            media(type: ANIME, sort: SCORE_DESC, isAdult: false) { ${MEDIA_FIELDS} }
          }
          upcoming: Page(page: 1, perPage: 12) {
            media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA_FIELDS} }
          }
          movies: Page(page: 1, perPage: 12) {
            media(type: ANIME, format: MOVIE, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA_FIELDS} }
          }
        }
      `;
      const data = await queryAniList(query);
      const extract = (key: string) => {
        const page = data[key] as { media?: Record<string, unknown>[] } | undefined;
        return Array.isArray(page?.media) ? page.media.map(normalizeMedia) : [];
      };
      const payload = {
        trending: extract('trending'),
        popular: extract('popular'),
        topRated: extract('topRated'),
        upcoming: extract('upcoming'),
        movies: extract('movies'),
        source: 'anilist',
      };
      setCached(cacheKey, payload, 10 * 60 * 1000);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach metadata provider',
      });
    }
  });

  app.get('/api/anime/schedule', async (_req, res) => {
    const cacheKey = 'weekly_schedule';
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const startDate = new Date();
      startDate.setHours(0, 0, 0, 0);
      const start = Math.floor(startDate.getTime() / 1000);
      const end = start + 7 * 86400;

      const query = `
        query WeeklySchedule($start: Int, $end: Int) {
          Page(page: 1, perPage: 50) {
            airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
              id
              airingAt
              timeUntilAiring
              episode
              media {
                ${MEDIA_FIELDS}
              }
            }
          }
        }
      `;
      const data = await queryAniList(query, { start, end });
      const page = data.Page as { airingSchedules?: Record<string, unknown>[] } | undefined;
      const items = (page?.airingSchedules || [])
        .filter((s) => {
          const media = s.media as Record<string, unknown> | undefined;
          if (!media) return false;
          const genres = Array.isArray(media.genres) ? media.genres : [];
          return !genres.includes('Hentai') && Number(media.popularity || 0) >= 800;
        })
        .map((s) => ({
          id: Number(s.id || 0),
          airingAt: Number(s.airingAt || 0),
          timeUntilAiring: Number(s.timeUntilAiring || 0),
          episode: Number(s.episode || 1),
          media: normalizeMedia((s.media || {}) as Record<string, unknown>),
        }));

      const payload = { schedule: items, source: 'anilist' };
      setCached(cacheKey, payload, 8 * 60 * 1000);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load schedule',
      });
    }
  });

  app.get('/api/anime/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim() : '';
    const format = typeof req.query.format === 'string' ? req.query.format.trim() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'POPULARITY_DESC';
    const seasonRaw = typeof req.query.season === 'string' ? req.query.season.trim().toUpperCase() : '';
    const yearRaw = req.query.year !== undefined ? Number(req.query.year) : NaN;
    const page = Math.max(1, Math.min(20, Number(req.query.page || 1)));

    const allowedSorts = ['POPULARITY_DESC', 'TRENDING_DESC', 'SCORE_DESC', 'START_DATE_DESC'];
    const safeSort = allowedSorts.includes(sort) ? sort : 'POPULARITY_DESC';
    const allowedFormats = ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'];
    const safeFormat = allowedFormats.includes(format) ? format : undefined;
    const allowedSeasons = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];
    const safeSeason = allowedSeasons.includes(seasonRaw) ? seasonRaw : undefined;
    const safeYear =
      Number.isInteger(yearRaw) && yearRaw >= 1970 && yearRaw <= 2035 ? yearRaw : undefined;

    const cacheKey = `search:${q}:${genre}:${safeFormat || ''}:${safeSeason || ''}:${safeYear || ''}:${safeSort}:${page}`;
    if (q && page === 1) {
      analyticsStore.recordSearch(q, 'en');
    }
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const variables: Record<string, unknown> = { page, perPage: 24, sort: [safeSort] };
      if (q) variables.search = q;
      if (genre && genre !== 'All') variables.genre = genre;
      if (safeFormat) variables.format = safeFormat;
      if (safeSeason) variables.season = safeSeason;
      if (safeYear) variables.seasonYear = safeYear;

      const query = `
        query SearchAnime($page: Int, $perPage: Int, $search: String, $genre: String, $format: MediaFormat, $season: MediaSeason, $seasonYear: Int, $sort: [MediaSort]) {
          Page(page: $page, perPage: $perPage) {
            pageInfo {
              total
              hasNextPage
              currentPage
            }
            media(type: ANIME, search: $search, genre: $genre, format: $format, season: $season, seasonYear: $seasonYear, sort: $sort, isAdult: false) {
              ${MEDIA_FIELDS}
            }
          }
        }
      `;
      const data = await queryAniList(query, variables);
      const pageObj = data.Page as {
        pageInfo?: { total: number; hasNextPage: boolean; currentPage: number };
        media?: Record<string, unknown>[];
      };
      let items = (pageObj?.media || []).map(normalizeMedia);
      let pageInfo = pageObj?.pageInfo || { total: 0, hasNextPage: false, currentPage: page };

      // Typo-tolerant fallback for English search when AniList returns no matches
      if (q && page === 1 && items.length === 0) {
        const base = stripHindiSeasonSuffix(q);
        if (base && base.toLowerCase() !== q.toLowerCase()) {
          const retryData = await queryAniList(query, { ...variables, search: base });
          const retryPage = retryData.Page as {
            pageInfo?: { total: number; hasNextPage: boolean; currentPage: number };
            media?: Record<string, unknown>[];
          };
          items = (retryPage?.media || []).map(normalizeMedia);
          if (retryPage?.pageInfo) pageInfo = retryPage.pageInfo;
        }
        if (items.length === 0) {
          let fuzzyPool = getCached('en:fuzzy-pool') as ReturnType<typeof normalizeMedia>[] | null;
          if (!fuzzyPool) {
            const popQuery = `
              query PopularPool($page: Int) {
                Page(page: $page, perPage: 50) {
                  media(type: ANIME, sort: [POPULARITY_DESC], isAdult: false) {
                    ${MEDIA_FIELDS}
                  }
                }
              }
            `;
            const [p1, p2] = await Promise.all([
              queryAniList(popQuery, { page: 1 }),
              queryAniList(popQuery, { page: 2 }),
            ]);
            const seen = new Set<number>();
            fuzzyPool = [];
            for (const p of [p1, p2]) {
              const list = ((p.Page as { media?: Record<string, unknown>[] })?.media || []).map(
                normalizeMedia
              );
              for (const m of list) {
                if (seen.has(m.id)) continue;
                seen.add(m.id);
                fuzzyPool.push(m);
              }
            }
            setCached('en:fuzzy-pool', fuzzyPool, 30 * 60 * 1000);
          }
          const filtered = fuzzyPool.filter((m) => {
            if (safeFormat && m.format !== safeFormat) return false;
            if (genre && genre !== 'All' && !m.genres.includes(genre)) return false;
            if (safeSeason && m.season !== safeSeason) return false;
            if (safeYear && m.seasonYear !== safeYear) return false;
            return true;
          });
          const fuzzy = fuzzyMatchHindiTitles(q, filtered, 12);
          if (fuzzy.length > 0) {
            items = fuzzy;
            pageInfo = { total: fuzzy.length, hasNextPage: false, currentPage: 1 };
          }
        }
      }

      const payload = {
        items,
        pageInfo,
        source: 'anilist',
      };
      setCached(cacheKey, payload, 5 * 60 * 1000);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to search anime',
      });
    }
  });

  app.get('/api/anime/details/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid anime ID' });
      return;
    }

    const cacheKey = `details:${id}`;
    const cached = getCached(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const query = `
        query AnimeDetails($id: Int) {
          Media(id: $id, type: ANIME, isAdult: false) {
            ${MEDIA_FIELDS}
            streamingEpisodes {
              title
              thumbnail
            }
            recommendations(perPage: 10, sort: RATING_DESC) {
              nodes {
                mediaRecommendation {
                  ${MEDIA_FIELDS}
                }
              }
            }
          }
        }
      `;
      const data = await queryAniList(query, { id });
      const raw = data.Media as Record<string, unknown> | undefined;
      if (!raw) {
        res.status(404).json({ error: 'Anime not found' });
        return;
      }

      const recsRaw = raw.recommendations as {
        nodes?: { mediaRecommendation?: Record<string, unknown> | null }[];
      } | null;
      const streamingEps = Array.isArray(raw.streamingEpisodes)
        ? (raw.streamingEpisodes as { title?: string; thumbnail?: string }[]).map((ep, idx) => ({
            number: idx + 1,
            title: ep.title || `Episode ${idx + 1}`,
            thumbnail: ep.thumbnail,
          }))
        : [];

      const media = {
        ...normalizeMedia(raw),
        episodeTitles: streamingEps,
        recommendations: (recsRaw?.nodes || [])
          .map((n) => n.mediaRecommendation)
          .filter((m): m is Record<string, unknown> => Boolean(m))
          .map(normalizeMedia),
      };

      const payload = { media, source: 'anilist' };
      setCached(cacheKey, payload, 15 * 60 * 1000);
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch anime details',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Hindi-mode catalog + playback endpoints (AnimeSalt + ravok.buzz)
  // ---------------------------------------------------------------------------

  app.get('/api/hindi/home', async (_req, res) => {
    try {
      const payload = await fetchHindiHome();
      res.json(payload);
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  app.get('/api/hindi/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim().slice(0, 60) : '';
    const format = typeof req.query.format === 'string' ? req.query.format.trim().slice(0, 20) : '';
    const pageRaw = Number(req.query.page || 1);
    const page = Number.isFinite(pageRaw) ? Math.max(1, Math.min(60, Math.floor(pageRaw))) : 1;
    if (q && page === 1) {
      analyticsStore.recordSearch(q, 'hi');
    }
    try {
      const result = await fetchHindiSearch({ q, genre, format, page });
      res.json({
        items: result.items,
        pageInfo: {
          hasNextPage: result.hasNextPage,
          currentPage: page,
          total: result.items.length,
        },
        source: 'animetype-hi',
      });
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  app.get('/api/hindi/details/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid anime ID', code: 'invalid_request' });
      return;
    }
    try {
      const payload = await fetchHindiDetails(id);
      res.json(payload);
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  app.get('/api/hindi/series', async (req, res) => {
    const animeId = Number(req.query.animeId);
    if (!Number.isInteger(animeId) || animeId <= 0) {
      res.status(400).json({ error: 'Invalid animeId', code: 'invalid_request' });
      return;
    }
    try {
      const series = await fetchHindiSeries(animeId);
      const episodes = series.episodes.map((ep) => ({
        number: ep.number,
        season: ep.season,
        seasonEpisode: ep.seasonEpisode,
        title: ep.title,
        jpTitle: '',
        sId: String(ep.number),
        subSId: null,
        dubSId: String(ep.number),
        hasSub: false,
        hasDub: true,
        filler: false,
      }));
      res.json({
        animeId,
        title: series.title,
        confidence: 100,
        episodes,
        counts: { total: episodes.length, sub: 0, dub: episodes.length },
        source: 'animetype-hi',
      });
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  app.get('/api/hindi/episode', async (req, res) => {
    const animeId = Number(req.query.animeId);
    const episode = Number(req.query.episode);
    if (!Number.isInteger(animeId) || animeId <= 0) {
      res.status(400).json({ error: 'Invalid animeId', code: 'invalid_request' });
      return;
    }
    if (!Number.isInteger(episode) || episode <= 0) {
      res.status(400).json({ error: 'Invalid episode', code: 'invalid_request' });
      return;
    }
    try {
      const payload = await fetchHindiEpisodeStream(animeId, episode);
      analyticsStore.recordWatch(
        animeId,
        (payload as { title?: string }).title || `Anime #${animeId}`,
        episode,
        'hi'
      );
      res.json(payload);
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Streaming provider endpoints (gogoanime.com.by -> MegaPlay -> master.m3u8)
  // ---------------------------------------------------------------------------

  async function getStreamMeta(animeId: number): Promise<AnilistMatchMeta> {
    const cacheKey = `streammeta:${animeId}`;
    const cached = getCached<AnilistMatchMeta>(cacheKey);
    if (cached) return cached;

    const query = `
      query StreamMeta($id: Int) {
        Media(id: $id, type: ANIME, isAdult: false) {
          id
          idMal
          title { romaji english native }
          synonyms
          format
          episodes
          seasonYear
          status
        }
      }
    `;
    let data: Record<string, unknown>;
    try {
      data = await queryAniList(query, { id: animeId });
    } catch (err) {
      throw new StreamError(
        'upstream_error',
        err instanceof Error ? err.message : 'Unable to reach metadata provider',
        502
      );
    }
    const raw = data.Media as Record<string, unknown> | undefined;
    if (!raw) {
      throw new StreamError('not_found', 'Anime not found on AniList', 404);
    }
    const title = (raw.title || {}) as AnilistMatchMeta['title'];
    const meta: AnilistMatchMeta = {
      id: Number(raw.id || animeId),
      idMal: typeof raw.idMal === 'number' && raw.idMal > 0 ? raw.idMal : null,
      title: {
        romaji: typeof title.romaji === 'string' ? title.romaji : null,
        english: typeof title.english === 'string' ? title.english : null,
        native: typeof title.native === 'string' ? title.native : null,
      },
      synonyms: Array.isArray(raw.synonyms) ? raw.synonyms.map(String) : [],
      format: typeof raw.format === 'string' ? raw.format : null,
      episodes: typeof raw.episodes === 'number' ? raw.episodes : null,
      seasonYear: typeof raw.seasonYear === 'number' ? raw.seasonYear : null,
      status: typeof raw.status === 'string' ? raw.status : null,
    };
    setCached(cacheKey, meta, 6 * 60 * 60 * 1000);
    return meta;
  }

  function sendStreamError(res: express.Response, err: unknown): void {
    if (err instanceof StreamError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Streaming provider error',
      code: 'upstream_error',
    });
  }

  app.get('/api/stream/series', async (req, res) => {
    const animeId = Number(req.query.animeId);
    if (!Number.isInteger(animeId) || animeId <= 0) {
      res.status(400).json({ error: 'Invalid animeId', code: 'invalid_request' });
      return;
    }
    try {
      const meta = await getStreamMeta(animeId);
      const series = await resolveSeries(meta);
      const subCount = series.episodes.filter((ep) => ep.hasSub).length;
      const dubCount = series.episodes.filter((ep) => ep.hasDub).length;
      res.json({
        animeId,
        title: series.title,
        confidence: series.confidence,
        episodes: series.episodes,
        counts: { total: series.episodes.length, sub: subCount, dub: dubCount },
        source: 'animetype',
      });
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  app.get('/api/stream/episode', async (req, res) => {
    const animeId = Number(req.query.animeId);
    const episode = Number(req.query.episode);
    const audioRaw = typeof req.query.audio === 'string' ? req.query.audio.toLowerCase() : 'sub';
    const audio: StreamAudio = audioRaw === 'dub' ? 'dub' : 'sub';
    const serverRaw = req.query.server;
    const server = serverRaw === undefined || serverRaw === '' ? 'auto' : serverRaw;
    if (!Number.isInteger(animeId) || animeId <= 0) {
      res.status(400).json({ error: 'Invalid animeId', code: 'invalid_request' });
      return;
    }
    if (!Number.isInteger(episode) || episode <= 0) {
      res.status(400).json({ error: 'Invalid episode', code: 'invalid_request' });
      return;
    }
    if (!isStreamServerId(server)) {
      res.status(400).json({ error: 'Invalid stream server', code: 'invalid_request' });
      return;
    }
    try {
      const meta = await getStreamMeta(animeId);
      const resolved = await resolveEpisodeStream(meta, episode, audio, server);
      const { gogoId: _gogoId, ...publicResolved } = resolved;
      analyticsStore.recordWatch(
        animeId,
        meta.title?.english || meta.title?.romaji || `Anime #${animeId}`,
        episode,
        'en'
      );
      res.json({ ...publicResolved, requestedAudio: audio, requestedServer: server });
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  app.get('/api/stream/hls', async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url : '';
    if (!url) {
      res.status(400).json({ error: 'Missing stream url', code: 'invalid_request' });
      return;
    }
    const exp = typeof req.query.exp === 'string' ? req.query.exp : undefined;
    const sig = typeof req.query.sig === 'string' ? req.query.sig : undefined;
    const forceRaw = typeof req.query.force === 'string' ? req.query.force.trim().toLowerCase() : '';
    const force = /^[a-z0-9-]{2,12}$/.test(forceRaw) ? forceRaw : undefined;
    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    try {
      const asset = await proxyHlsAsset(url, range, exp, sig, force);
      res.status(asset.status);
      res.setHeader('Content-Type', asset.contentType);
      res.setHeader('Cache-Control', asset.isPlaylist ? 'no-store' : 'public, max-age=3600');
      res.setHeader('Accept-Ranges', 'bytes');
      if (asset.contentRange) res.setHeader('Content-Range', asset.contentRange);
      res.setHeader('Content-Length', String(asset.body.length));
      res.end(asset.body);
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  app.get('/api/stream/subtitle', async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url : '';
    if (!url) {
      res.status(400).json({ error: 'Missing subtitle url', code: 'invalid_request' });
      return;
    }
    const exp = typeof req.query.exp === 'string' ? req.query.exp : undefined;
    const sig = typeof req.query.sig === 'string' ? req.query.sig : undefined;
    try {
      const subtitle = await fetchSubtitle(url, exp, sig);
      res.setHeader('Content-Type', subtitle.contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(subtitle.body);
    } catch (err) {
      sendStreamError(res, err);
    }
  });

  // Optional TMDB metadata proxy when host supplies TMDB_API_KEY
  app.get('/api/tmdb/search', async (req, res) => {
    if (!TMDB_API_KEY) {
      res.json({ configured: false, results: [] });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ configured: true, results: [] });
      return;
    }
    try {
      const url = `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(
        TMDB_API_KEY
      )}&query=${encodeURIComponent(q)}`;
      const tmdbRes = await fetch(url);
      if (!tmdbRes.ok) throw new Error('TMDB lookup failed');
      const data = await tmdbRes.json();
      res.json({ configured: true, results: data.results || [] });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'TMDB error' });
    }
  });

  // SEO routes (robots.txt, XML sitemaps, server-injected HTML meta + JSON-LD + real 404s)
  const seoProvider: SeoDataProvider = {
    async getHomeCatalog() {
      const cacheKey = 'home_catalog';
      const cached = getCached<{
        trending: SeoAnimeItem[];
        popular: SeoAnimeItem[];
        topRated: SeoAnimeItem[];
        upcoming: SeoAnimeItem[];
        movies: SeoAnimeItem[];
      }>(cacheKey);
      if (cached) return cached;
      const query = `
        query HomeCatalog {
          trending: Page(page: 1, perPage: 12) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { ${MEDIA_FIELDS} } }
          popular: Page(page: 1, perPage: 12) { media(type: ANIME, sort: POPULARITY_DESC, status: RELEASING, isAdult: false) { ${MEDIA_FIELDS} } }
          topRated: Page(page: 1, perPage: 12) { media(type: ANIME, sort: SCORE_DESC, isAdult: false) { ${MEDIA_FIELDS} } }
          upcoming: Page(page: 1, perPage: 12) { media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA_FIELDS} } }
          movies: Page(page: 1, perPage: 12) { media(type: ANIME, format: MOVIE, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA_FIELDS} } }
        }
      `;
      const data = await queryAniList(query);
      const extract = (key: string) => {
        const page = data[key] as { media?: Record<string, unknown>[] } | undefined;
        return Array.isArray(page?.media) ? (page.media.map(normalizeMedia) as SeoAnimeItem[]) : [];
      };
      const payload = {
        trending: extract('trending'),
        popular: extract('popular'),
        topRated: extract('topRated'),
        upcoming: extract('upcoming'),
        movies: extract('movies'),
      };
      setCached(cacheKey, payload, 10 * 60 * 1000);
      return payload;
    },
    async getAnimeById(id: number) {
      const cacheKey = `details:${id}`;
      const cached = getCached<{ media: SeoAnimeItem }>(cacheKey);
      if (cached?.media) return cached.media;
      const query = `
        query AnimeDetails($id: Int) {
          Media(id: $id, type: ANIME, isAdult: false) {
            ${MEDIA_FIELDS}
            recommendations(perPage: 10, sort: RATING_DESC) {
              nodes { mediaRecommendation { ${MEDIA_FIELDS} } }
            }
          }
        }
      `;
      const data = await queryAniList(query, { id });
      const raw = data.Media as Record<string, unknown> | undefined;
      if (!raw) return null;
      const recsRaw = raw.recommendations as {
        nodes?: { mediaRecommendation?: Record<string, unknown> | null }[];
      } | null;
      const media = {
        ...normalizeMedia(raw),
        recommendations: (recsRaw?.nodes || [])
          .map((n) => n.mediaRecommendation)
          .filter((m): m is Record<string, unknown> => Boolean(m))
          .map(normalizeMedia),
      } as SeoAnimeItem;
      setCached(cacheKey, { media, source: 'anilist' }, 15 * 60 * 1000);
      return media;
    },
    async searchAnimeByTitle(q: string) {
      const cacheKey = `seo_title:${q.toLowerCase()}`;
      const cached = getCached<SeoAnimeItem[]>(cacheKey);
      if (cached) return cached;
      const query = `
        query SeoTitleSearch($search: String) {
          Page(page: 1, perPage: 5) {
            media(type: ANIME, search: $search, sort: SEARCH_MATCH, isAdult: false) { ${MEDIA_FIELDS} }
          }
        }
      `;
      const data = await queryAniList(query, { search: q });
      const page = data.Page as { media?: Record<string, unknown>[] } | undefined;
      const items = (page?.media || []).map(normalizeMedia) as SeoAnimeItem[];
      setCached(cacheKey, items, 10 * 60 * 1000);
      return items;
    },
    async searchAnimeByGenre(genre: string) {
      const cacheKey = `seo_genre:${genre}`;
      const cached = getCached<SeoAnimeItem[]>(cacheKey);
      if (cached) return cached;
      const query = `
        query SeoGenre($genre: String) {
          Page(page: 1, perPage: 24) {
            media(type: ANIME, genre: $genre, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA_FIELDS} }
          }
        }
      `;
      const data = await queryAniList(query, { genre });
      const page = data.Page as { media?: Record<string, unknown>[] } | undefined;
      const items = (page?.media || []).map(normalizeMedia) as SeoAnimeItem[];
      setCached(cacheKey, items, 15 * 60 * 1000);
      return items;
    },
    async searchAnimeBySeason(season, year) {
      const cacheKey = `seo_season:${season}:${year}`;
      const cached = getCached<SeoAnimeItem[]>(cacheKey);
      if (cached) return cached;
      const query = `
        query SeoSeason($season: MediaSeason, $seasonYear: Int) {
          Page(page: 1, perPage: 24) {
            media(type: ANIME, season: $season, seasonYear: $seasonYear, sort: POPULARITY_DESC, isAdult: false) { ${MEDIA_FIELDS} }
          }
        }
      `;
      const data = await queryAniList(query, { season, seasonYear: year });
      const page = data.Page as { media?: Record<string, unknown>[] } | undefined;
      const items = (page?.media || []).map(normalizeMedia) as SeoAnimeItem[];
      setCached(cacheKey, items, 15 * 60 * 1000);
      return items;
    },
    async getHindiHomeCatalog() {
      return (await fetchHindiHome()) as unknown as {
        trending: SeoAnimeItem[];
        popular: SeoAnimeItem[];
        topRated: SeoAnimeItem[];
        upcoming: SeoAnimeItem[];
        movies: SeoAnimeItem[];
      };
    },
    async getHindiAnimeById(id: number) {
      const res = await fetchHindiDetails(id);
      return (res?.media || null) as unknown as SeoAnimeItem | null;
    },
    async searchHindiByTitle(q: string) {
      const res = await fetchHindiSearch({ q, page: 1 });
      return (res?.items || []) as unknown as SeoAnimeItem[];
    },
    async searchHindiByGenre(genre: string) {
      const res = await fetchHindiSearch({ genre, page: 1 });
      return (res?.items || []) as unknown as SeoAnimeItem[];
    },
  };

  // Protected server-side analytics dashboard API (requires ANALYTICS_ADMIN_KEY env var)
  app.get('/api/admin/stats', makeRateLimiter('admin-stats', 30, 60 * 1000), (req, res) => {
    const expected = process.env.ANALYTICS_ADMIN_KEY;
    if (!expected || expected.length < 16) {
      res.status(503).json({ error: 'Analytics admin key is not configured on the server.' });
      return;
    }
    const provided = extractAdminKeyFromReq(req);
    if (!verifyAnalyticsAdminKey(provided, expected)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(analyticsStore.getSummary());
  });

  // Same-origin Firebase Auth proxy (/__/auth/* and /__/firebase/*)
  // Avoids third-party cookie/storage blocking by adblockers and privacy shields
  // once https://animetype.linkpc.net/__/auth/handler is registered in Google Cloud Console.
  const FIREBASE_AUTH_ORIGIN = 'https://triple-oasis-x3zd3.firebaseapp.com';
  app.use(
    ['/__/auth', '/__/firebase'],
    makeRateLimiter('fb-auth-proxy', 120, 60 * 1000),
    async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
        res.status(405).send('Method Not Allowed');
        return;
      }
      const upstreamUrl = new URL(req.originalUrl, FIREBASE_AUTH_ORIGIN);
      // Guarantee fixed upstream origin (prevent path-based host overrides)
      if (upstreamUrl.origin !== FIREBASE_AUTH_ORIGIN) {
        res.status(400).send('Invalid auth path');
        return;
      }
      const forwardHeaders: Record<string, string> = {};
      for (const h of ['accept', 'accept-language', 'content-type', 'cookie', 'user-agent', 'origin', 'referer', 'x-requested-with']) {
        const val = req.headers[h];
        if (typeof val === 'string') {
          forwardHeaders[h] = val;
        }
      }
      try {
        const body =
          req.method === 'POST'
            ? typeof req.body === 'string'
              ? req.body
              : JSON.stringify(req.body ?? {})
            : undefined;
        const upstreamRes = await fetch(upstreamUrl.toString(), {
          method: req.method,
          headers: forwardHeaders,
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(10000),
        });
        res.status(upstreamRes.status);
        for (const h of ['content-type', 'cache-control', 'location', 'vary']) {
          const val = upstreamRes.headers.get(h);
          if (val) res.setHeader(h, val);
        }
        const getSetCookie = (upstreamRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
        const cookies = typeof getSetCookie === 'function' ? getSetCookie.call(upstreamRes.headers) : [];
        if (cookies.length > 0) {
          res.setHeader('set-cookie', cookies);
        }
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        res.end(buf);
      } catch (err) {
        console.error('[fb-auth-proxy] upstream error:', err instanceof Error ? err.message : err);
        res.status(502).send('Auth proxy unavailable');
      }
    }
  );

  registerSeoRoutes(app, path.resolve(__dirname, 'dist'), seoProvider);

  return app;
}

async function createApp() {
  const app = createApiApp();
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    // Serve hashed static assets with long-lived immutable caching; SEO HTML is handled by registerSeoRoutes
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1y',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const bindHost = process.env.BIND_HOST || '0.0.0.0';
  app.listen(PORT, bindHost, () => {
    console.log(`Anime Type server listening on http://${bindHost}:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  createApp().catch((err) => {
    console.error('Failed to start Anime Type server:', err);
    process.exit(1);
  });
}
