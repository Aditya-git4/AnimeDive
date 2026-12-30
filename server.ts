import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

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
  if (memoryCache.size > 200) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
  }
  memoryCache.set(key, { data, expiresAt: Date.now() + ttlMs });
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

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'Anime Type',
      metadata: 'AniList GraphQL (zero key required)',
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
    const page = Math.max(1, Math.min(20, Number(req.query.page || 1)));

    const allowedSorts = ['POPULARITY_DESC', 'TRENDING_DESC', 'SCORE_DESC', 'START_DATE_DESC'];
    const safeSort = allowedSorts.includes(sort) ? sort : 'POPULARITY_DESC';
    const allowedFormats = ['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL'];
    const safeFormat = allowedFormats.includes(format) ? format : undefined;

    const cacheKey = `search:${q}:${genre}:${safeFormat || ''}:${safeSort}:${page}`;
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

      const query = `
        query SearchAnime($page: Int, $perPage: Int, $search: String, $genre: String, $format: MediaFormat, $sort: [MediaSort]) {
          Page(page: $page, perPage: $perPage) {
            pageInfo {
              total
              hasNextPage
              currentPage
            }
            media(type: ANIME, search: $search, genre: $genre, format: $format, sort: $sort, isAdult: false) {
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
      const payload = {
        items: (pageObj?.media || []).map(normalizeMedia),
        pageInfo: pageObj?.pageInfo || { total: 0, hasNextPage: false, currentPage: page },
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

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Anime Type server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start Anime Type server:', err);
  process.exit(1);
});
