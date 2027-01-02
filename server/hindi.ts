import { StreamError, proxiedHlsUrl, registerStreamUrl } from './gogoanime.js';

/**
 * Hindi-dub catalog + playback provider backed by AnimeSalt (animesalt.pw).
 *
 * Catalog: WordPress listing pages (cards carry `category-hindi` class), detail
 * pages (`/?p=<postId>`), season episode lists via admin-ajax, and episode pages
 * embedding a ravok.buzz player iframe.
 *
 * Playback: ravok.buzz/video/<hash> -> getVideo JSON -> master.m3u8 -> proxied
 * through /api/stream/hls with `force=hin` so only the Hindi audio rendition is
 * exposed to the browser.
 */

const HINDI_BASE = 'https://animesalt.pw';
const RAVOK_BASE = 'https://ravok.buzz';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ---------------------------------------------------------------------------
// Tiny in-process cache with request deduplication
// ---------------------------------------------------------------------------

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<unknown>>();

async function withCache<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.value as T;
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const promise = loader()
    .then((value) => {
      if (cache.size >= 400) {
        const now = Date.now();
        for (const [k, v] of cache) {
          if (now > v.expiresAt) cache.delete(k);
        }
        if (cache.size >= 400) {
          const firstKey = cache.keys().next().value;
          if (firstKey) cache.delete(firstKey);
        }
      }
      cache.set(key, { expiresAt: Date.now() + ttlMs, value });
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, promise as Promise<unknown>);
  return promise;
}

// ---------------------------------------------------------------------------
// HTML fetch + parsing helpers (dependency-free)
// ---------------------------------------------------------------------------

interface FetchTextResult {
  ok: boolean;
  status: number;
  text: string;
  url: string;
  headers: Headers;
}

interface FetchTextOptions {
  method?: string;
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

async function fetchText(url: string, opts: FetchTextOptions = {}): Promise<FetchTextResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12000);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      body: opts.body,
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(opts.headers || {}),
      },
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, url: res.url || url, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
}

function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return '';
      }
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&hellip;/gi, '…')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&rsquo;/gi, '’')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&amp;/gi, '&');
}

function stripTags(html: string): string {
  if (!html) return '';
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeImage(raw: string): string {
  let url = decodeEntities(raw || '').trim();
  if (!url) return '';
  if (url.startsWith('//')) url = `https:${url}`;
  else if (url.startsWith('/')) url = `${HINDI_BASE}${url}`;
  else if (url.startsWith('http://')) url = `https://${url.slice('http://'.length)}`;
  // Upgrade TMDB poster sizes so cards/details stay crisp.
  url = url.replace(/\/t\/p\/w(?:185|300|342)\//i, '/t/p/w500/');
  return url;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) {
    attrs[m[1].toLowerCase()] = m[2];
  }
  return attrs;
}

function normalizeAnimeSaltLink(raw: string): string | null {
  let url = decodeEntities(raw || '').trim();
  if (!url) return null;
  if (url.startsWith('//')) url = `https:${url}`;
  else if (url.startsWith('/')) url = `${HINDI_BASE}${url}`;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:') return null;
    if (host !== 'animesalt.pw' && host !== 'www.animesalt.pw') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Genre mapping
// ---------------------------------------------------------------------------

const GENRE_SLUG_NAMES: Record<string, string> = {
  action: 'Action',
  adventure: 'Adventure',
  comedy: 'Comedy',
  drama: 'Drama',
  fantasy: 'Fantasy',
  'sci-fi': 'Sci-Fi',
  romance: 'Romance',
  'slice-of-life': 'Slice of Life',
  sports: 'Sports',
  supernatural: 'Supernatural',
  thriller: 'Thriller',
  mystery: 'Mystery',
  psychological: 'Psychological',
  school: 'School',
  shounen: 'Shounen',
  'super-power': 'Super Power',
  medical: 'Medical',
  kids: 'Kids',
  crime: 'Crime',
  family: 'Family',
  music: 'Music',
  mecha: 'Mecha',
  historical: 'Historical',
  military: 'Military',
  war: 'War',
  isekai: 'Isekai',
  gourmet: 'Gourmet',
  'time-travel': 'Time Travel',
  suspense: 'Suspense',
  'action-adventure': 'Action & Adventure',
  'sci-fi-fantasy': 'Sci-Fi & Fantasy',
  horror: 'Horror',
  'horror-genre': 'Horror',
  animation: 'Animation',
  cartoon: 'Cartoon',
  reincarnation: 'Reincarnation',
  parody: 'Parody',
  strategy: 'Strategy',
  samurai: 'Samurai',
  gore: 'Gore',
  ecchi: 'Ecchi',
  'adult-cast': 'Adult Cast',
  'martial-arts': 'Martial Arts',
  'award-winning': 'Award Winning',
  'school-life': 'School Life',
  'shoujo': 'Shoujo',
  'shounen-ai': 'Shounen Ai',
  'seinen': 'Seinen',
  'josei': 'Josei',
  'villainess': 'Villainess',
  'detective': 'Detective',
  'food': 'Food',
  'survival': 'Survival',
  'harem': 'Harem',
  'idols': 'Idols',
  'video-game': 'Video Game',
  'space': 'Space',
  'superhero': 'Superhero',
  'magic': 'Magic',
  'demons': 'Demons',
  'vampire': 'Vampire',
  'ghosts': 'Ghosts',
};

const GENRE_NAME_TO_SLUG: Record<string, string> = {};
for (const [slug, name] of Object.entries(GENRE_SLUG_NAMES)) {
  GENRE_NAME_TO_SLUG[name.toLowerCase()] = slug;
  GENRE_NAME_TO_SLUG[slug] = slug;
}
// Prefer the verified genre slugs when multiple slugs share a display name.
GENRE_NAME_TO_SLUG['horror'] = 'horror-genre';

function genresFromClasses(classes: string[]): string[] {
  const names: string[] = [];
  for (const cls of classes) {
    const m = /^category-(.+)$/.exec(cls);
    if (!m) continue;
    const name = GENRE_SLUG_NAMES[m[1]];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function resolveGenreSlug(raw: string): 'all' | 'invalid' | { slug: string } {
  const text = (raw || '').trim();
  if (!text || text.toLowerCase() === 'all') return 'all';
  const key = text.toLowerCase();
  const slug = GENRE_NAME_TO_SLUG[key];
  if (!slug) return 'invalid';
  return { slug };
}

// ---------------------------------------------------------------------------
// Catalog card parsing
// ---------------------------------------------------------------------------

export interface HindiAnimeMedia {
  id: number;
  title: { romaji: string; english: string | null; native: string | null };
  description: string;
  coverImage: { extraLarge: string; large: string; color: string | null };
  bannerImage: string | null;
  format: string | null;
  status: string | null;
  episodes: number | null;
  duration: number | null;
  season: string | null;
  seasonYear: number | null;
  averageScore: number | null;
  popularity: number;
  genres: string[];
  studios: string[];
  nextAiringEpisode: null;
  trailer: null;
  recommendations?: HindiAnimeMedia[];
  episodeTitles?: { number: number; title: string; thumbnail?: string }[];
}

interface ParsedCard {
  media: HindiAnimeMedia;
  classes: string[];
}

function parseCards(html: string): ParsedCard[] {
  const out: ParsedCard[] = [];
  const seen = new Set<number>();
  const re = /<li\s+id="post-(\d+)"\s+class="([^"]*)"[^>]*>([\s\S]*?)<\/li>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const id = Number(m[1]);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    const classes = m[2].split(/\s+/).filter(Boolean);
    const isSeries = classes.includes('type-series');
    const isMovie = classes.includes('type-movies');
    if (!isSeries && !isMovie) continue;

    const content = m[3];
    const titleHtml =
      /<h2[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(content)?.[1] ||
      /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(content)?.[1] ||
      '';
    const title = stripTags(titleHtml);
    if (!title) continue;

    let image = '';
    const imgTag = /<img[^>]*>/i.exec(content)?.[0];
    if (imgTag) {
      const attrs = parseAttributes(imgTag);
      const candidate = attrs['data-src'] || attrs['src'] || '';
      if (candidate && !candidate.startsWith('data:')) image = normalizeImage(candidate);
    }
    if (!image) {
      const bg = /background-image\s*:\s*url\((['"]?)([^)'"]+)\1\)/i.exec(content);
      if (bg) image = normalizeImage(bg[2]);
    }
    if (!image) continue;

    seen.add(id);
    out.push({
      media: {
        id,
        title: { romaji: title, english: title, native: null },
        description: '',
        coverImage: { extraLarge: image, large: image, color: null },
        bannerImage: image,
        format: isMovie ? 'MOVIE' : 'TV',
        status: null,
        episodes: null,
        duration: isMovie ? null : 24,
        season: null,
        seasonYear: null,
        averageScore: null,
        popularity: 0,
        genres: genresFromClasses(classes),
        studios: [],
        nextAiringEpisode: null,
        trailer: null,
      },
      classes,
    });
  }
  return out;
}

function filterCards(
  cards: ParsedCard[],
  opts: { hindiOnly?: boolean; format?: 'TV' | 'MOVIE'; genreSlug?: string } = {}
): ParsedCard[] {
  const seen = new Set<number>();
  const out: ParsedCard[] = [];
  for (const card of cards) {
    if (seen.has(card.media.id)) continue;
    const classes = card.classes;
    if (opts.hindiOnly && !classes.includes('category-hindi')) continue;
    if (opts.format === 'TV' && !classes.includes('type-series')) continue;
    if (opts.format === 'MOVIE' && !classes.includes('type-movies')) continue;
    if (opts.genreSlug && !classes.includes(`category-${opts.genreSlug}`)) continue;
    seen.add(card.media.id);
    out.push(card);
  }
  return out;
}

function hasNextPage(html: string): boolean {
  if (!html) return false;
  if (/<link[^>]+rel=["']next["'][^>]*href=/i.test(html)) return true;
  return /<a[^>]+class=["'][^"']*\bnext\b[^"']*["'][^>]*href=/i.test(html);
}

// ---------------------------------------------------------------------------
// Listing fetch + search
// ---------------------------------------------------------------------------

interface ListingResult {
  ok: boolean;
  status: number;
  html: string;
  hasNext: boolean;
}

async function fetchListing(url: string): Promise<ListingResult> {
  return withCache(`hindi:listing:${url}`, 5 * 60 * 1000, async () => {
    try {
      const res = await fetchText(url, { timeoutMs: 12000 });
      if (res.status === 404) return { ok: false, status: 404, html: '', hasNext: false };
      if (!res.ok) return { ok: false, status: res.status, html: '', hasNext: false };
      return { ok: true, status: res.status, html: res.text, hasNext: hasNextPage(res.text) };
    } catch {
      return { ok: false, status: 0, html: '', hasNext: false };
    }
  });
}

function normalizeFormat(input: unknown): 'ALL' | 'TV' | 'MOVIE' {
  if (typeof input !== 'string') return 'ALL';
  const v = input.trim().toLowerCase();
  if (v === 'movie' || v === 'movies' || v === 'film' || v === 'films') return 'MOVIE';
  if (v === 'tv' || v === 'series' || v === 'show' || v === 'shows' || v === 'ona' || v === 'ova') {
    return 'TV';
  }
  return 'ALL';
}

export interface HindiSearchResult {
  items: HindiAnimeMedia[];
  hasNextPage: boolean;
  page: number;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[b.length];
}

function normalizeFuzzyText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function fuzzyMatchHindiTitles<T extends { title: { english?: string | null; romaji: string } }>(
  query: string,
  pool: T[],
  limit = 12
): T[] {
  const qNorm = normalizeFuzzyText(stripHindiSeasonSuffix(query) || query);
  if (qNorm.length < 2) return [];
  const qCompact = qNorm.replace(/\s+/g, '');
  const qTokens = qNorm.split(' ').filter((t) => t.length >= 2);

  const scored: { item: T; score: number }[] = [];
  for (const item of pool) {
    const titleRaw = item.title.english || item.title.romaji || '';
    const tNorm = normalizeFuzzyText(titleRaw);
    if (!tNorm) continue;
    const tCompact = tNorm.replace(/\s+/g, '');
    const tTokens = tNorm.split(' ').filter((t) => t.length >= 2);

    let score = 0;
    if (tNorm === qNorm || tCompact === qCompact) {
      score = 1.0;
    } else if (tNorm.includes(qNorm) || tCompact.includes(qCompact)) {
      score = 0.88 + Math.min(0.1, qNorm.length / Math.max(1, tNorm.length) * 0.1);
    } else {
      // Full-string edit similarity (handles missing spaces like "sololevelng")
      const fullDist = levenshtein(qCompact, tCompact);
      const fullSim = 1 - fullDist / Math.max(qCompact.length, tCompact.length, 1);

      // Token-level best fuzzy match (handles "narto", "blak clover", "demon slyer")
      let tokenSum = 0;
      let matchedTokens = 0;
      for (const qt of qTokens) {
        let best = 0;
        for (const tt of tTokens) {
          if (tt === qt) {
            best = 1;
            break;
          }
          if (tt.startsWith(qt) || qt.startsWith(tt)) {
            best = Math.max(best, 0.85);
            continue;
          }
          const d = levenshtein(qt, tt);
          const sim = 1 - d / Math.max(qt.length, tt.length, 1);
          if (sim > best) best = sim;
        }
        if (best >= 0.6) matchedTokens++;
        tokenSum += best;
      }
      const tokenScore = qTokens.length > 0 ? tokenSum / qTokens.length : 0;
      const coverage = qTokens.length > 0 ? matchedTokens / qTokens.length : 0;
      score = Math.max(fullSim, tokenScore * (0.55 + 0.45 * coverage));
    }

    if (score >= 0.56) {
      scored.push({ item, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
}

async function loadHindiFuzzyPool(): Promise<HindiAnimeMedia[]> {
  return withCache('hindi:fuzzy-pool', 30 * 60 * 1000, async () => {
    const urls = [
      `${HINDI_BASE}/`,
      `${HINDI_BASE}/category/language/hindi/?type=series`,
      `${HINDI_BASE}/category/language/hindi/page/2/?type=series`,
      `${HINDI_BASE}/category/language/hindi/page/3/?type=series`,
      `${HINDI_BASE}/category/language/hindi/page/4/?type=series`,
      `${HINDI_BASE}/category/language/hindi/?type=movies`,
      `${HINDI_BASE}/category/genre/action/?cat=661&type=series`,
      `${HINDI_BASE}/category/genre/action/page/2/?cat=661&type=series`,
      `${HINDI_BASE}/category/genre/action/page/3/?cat=661&type=series`,
      `${HINDI_BASE}/category/genre/fantasy/?cat=661&type=series`,
      `${HINDI_BASE}/category/genre/shounen/?cat=661&type=series`,
      `${HINDI_BASE}/category/genre/shounen/page/2/?cat=661&type=series`,
    ];
    const results = await Promise.allSettled(urls.map((u) => fetchListing(u)));
    const seen = new Set<number>();
    const pool: HindiAnimeMedia[] = [];
    for (const r of results) {
      if (r.status !== 'fulfilled' || !r.value.ok) continue;
      for (const card of filterCards(parseCards(r.value.html), { hindiOnly: true })) {
        if (seen.has(card.media.id)) continue;
        seen.add(card.media.id);
        pool.push(card.media);
      }
    }
    return pool;
  });
}

export function stripHindiSeasonSuffix(raw: string): string {
  let q = raw.trim();
  if (!q) return '';
  q = q
    .replace(/\s*[:\-–—]?\s*\b(?:final\s+season|season\s+\d+(?:\s+part\s+\d+)?|s\s*\d+(?:\s*e\s*\d+)?|\d+(?:st|nd|rd|th)\s+season|part\s+\d+|cour\s+\d+|vol(?:ume)?\.?\s*\d+)\s*$/i, '')
    .replace(/\s*[:\-–—]\s*$/g, '')
    .trim();
  return q;
}

export async function fetchHindiSearch(params: {
  q?: string;
  genre?: string;
  format?: string;
  page?: number;
}): Promise<HindiSearchResult> {
  const q = (params.q || '').trim().slice(0, 100);
  const fmt = normalizeFormat(params.format);
  const pageRaw = Number(params.page || 1);
  const page = Math.max(1, Math.min(60, Number.isFinite(pageRaw) ? Math.floor(pageRaw) : 1));
  const genreParam = (params.genre || '').trim();
  const genreRes = resolveGenreSlug(genreParam);
  const cacheKey = `hindi:search:${q.toLowerCase()}|${genreRes === 'all' ? '' : genreRes === 'invalid' ? 'invalid' : genreRes.slug}|${fmt}|${page}`;

  return withCache(cacheKey, 5 * 60 * 1000, async () => {
    if (genreRes === 'invalid') return { items: [], hasNextPage: false, page };
    const genreSlug = genreRes === 'all' ? null : genreRes.slug;
    const formatFilter = fmt === 'ALL' ? undefined : fmt;

    if (q) {
      if (page > 1) return { items: [], hasNextPage: false, page };
      const runQuery = async (term: string) => {
        const listing = await fetchListing(`${HINDI_BASE}/?s=${encodeURIComponent(term)}`);
        if (!listing.ok) throw new StreamError('upstream_error', 'Unable to search the Hindi catalog right now.', 502);
        return filterCards(parseCards(listing.html), {
          hindiOnly: true,
          format: formatFilter,
          genreSlug: genreSlug || undefined,
        });
      };
      let cards = await runQuery(q);
      if (cards.length === 0) {
        const base = stripHindiSeasonSuffix(q);
        if (base && base.toLowerCase() !== q.toLowerCase()) {
          cards = await runQuery(base);
        }
      }
      if (cards.length === 0) {
        // Fuzzy typo-tolerant fallback against cached Hindi catalog pool
        const pool = await loadHindiFuzzyPool();
        const filteredPool = pool.filter((m) => {
          if (formatFilter && m.format !== formatFilter) return false;
          if (genreSlug && !m.genres.some((g) => g.toLowerCase().replace(/[^a-z0-9]+/g, '-') === genreSlug)) {
            return false;
          }
          return true;
        });
        const fuzzy = fuzzyMatchHindiTitles(q, filteredPool, 12);
        if (fuzzy.length > 0) {
          return { items: fuzzy, hasNextPage: false, page };
        }
      }
      return { items: cards.slice(0, 24).map((c) => c.media), hasNextPage: false, page };
    }

    if (genreSlug) {
      const genreBase = `${HINDI_BASE}/category/genre/${genreSlug}/`;
      if (formatFilter === 'TV') {
        const url = `${genreBase}${page > 1 ? `page/${page}/` : ''}?cat=661&type=series`;
        const listing = await fetchListing(url);
        if (!listing.ok) {
          if (listing.status === 404) return { items: [], hasNextPage: false, page };
          throw new StreamError('upstream_error', 'Unable to load the Hindi catalog right now.', 502);
        }
        const cards = filterCards(parseCards(listing.html), {
          hindiOnly: true,
          format: 'TV',
          genreSlug,
        });
        return { items: cards.map((c) => c.media), hasNextPage: listing.hasNext, page };
      }

      if (formatFilter === 'MOVIE') {
        // Adding `&type=movies` drops the Hindi category filter on AnimeSalt, so scan
        // a small chunk of mixed genre pages and keep only Hindi movie cards.
        const CHUNK = 3;
        const startRaw = (page - 1) * CHUNK + 1;
        const rawPages = Array.from({ length: CHUNK }, (_, i) => startRaw + i);
        const results = await Promise.all(
          rawPages.map(async (rawPage) => {
            const url = `${genreBase}${rawPage > 1 ? `page/${rawPage}/` : ''}?cat=661`;
            const listing = await fetchListing(url);
            return { rawPage, listing };
          })
        );
        const ordered = results.sort((a, b) => a.rawPage - b.rawPage);
        const anyOk = ordered.some((r) => r.listing.ok);
        if (!anyOk) {
          if (ordered.every((r) => r.listing.status === 404)) {
            return { items: [], hasNextPage: false, page };
          }
          throw new StreamError('upstream_error', 'Unable to load the Hindi catalog right now.', 502);
        }
        const seen = new Set<number>();
        const items: HindiAnimeMedia[] = [];
        for (const r of ordered) {
          if (!r.listing.ok) continue;
          const cards = filterCards(parseCards(r.listing.html), {
            hindiOnly: true,
            format: 'MOVIE',
            genreSlug,
          });
          for (const card of cards) {
            if (seen.has(card.media.id)) continue;
            seen.add(card.media.id);
            items.push(card.media);
          }
        }
        const last = ordered[ordered.length - 1];
        return { items: items.slice(0, 24), hasNextPage: Boolean(last?.listing.ok && last.listing.hasNext), page };
      }

      const url = `${genreBase}${page > 1 ? `page/${page}/` : ''}?cat=661`;
      const listing = await fetchListing(url);
      if (!listing.ok) {
        if (listing.status === 404) return { items: [], hasNextPage: false, page };
        throw new StreamError('upstream_error', 'Unable to load the Hindi catalog right now.', 502);
      }
      const cards = filterCards(parseCards(listing.html), { hindiOnly: true, genreSlug });
      return { items: cards.map((c) => c.media), hasNextPage: listing.hasNext, page };
    }

    const typeQuery = fmt === 'TV' ? '?type=series' : fmt === 'MOVIE' ? '?type=movies' : '';
    const url = `${HINDI_BASE}/category/language/hindi/${page > 1 ? `page/${page}/` : ''}${typeQuery}`;
    const listing = await fetchListing(url);
    if (!listing.ok) {
      if (listing.status === 404) return { items: [], hasNextPage: false, page };
      throw new StreamError('upstream_error', 'Unable to load the Hindi catalog right now.', 502);
    }
    const cards = filterCards(parseCards(listing.html), { hindiOnly: true, format: formatFilter });
    return { items: cards.map((c) => c.media), hasNextPage: listing.hasNext, page };
  });
}

// ---------------------------------------------------------------------------
// Home catalog
// ---------------------------------------------------------------------------

function dedupePool(pools: HindiAnimeMedia[][], limit: number, exclude?: Set<number>): HindiAnimeMedia[] {
  const seen = new Set<number>(exclude ? Array.from(exclude) : []);
  const out: HindiAnimeMedia[] = [];
  for (const pool of pools) {
    for (const item of pool) {
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export async function fetchHindiHome(): Promise<{
  trending: HindiAnimeMedia[];
  popular: HindiAnimeMedia[];
  topRated: HindiAnimeMedia[];
  upcoming: HindiAnimeMedia[];
  movies: HindiAnimeMedia[];
  source: 'animetype-hi';
}> {
  return withCache('hindi:home-catalog', 4 * 60 * 1000, async () => {
    const [homeResult, catSeriesResult, catSeriesPage2Result, catMoviesResult] = await Promise.all([
      fetchListing(`${HINDI_BASE}/`),
      fetchListing(`${HINDI_BASE}/category/language/hindi/?type=series`),
      fetchListing(`${HINDI_BASE}/category/language/hindi/page/2/?type=series`),
      fetchListing(`${HINDI_BASE}/category/language/hindi/?type=movies`),
    ]);
    if (!homeResult.ok && !catSeriesResult.ok && !catMoviesResult.ok) {
      throw new StreamError('upstream_error', 'Unable to load the Hindi catalog right now.', 502);
    }

    const homeCards = homeResult.ok ? filterCards(parseCards(homeResult.html), { hindiOnly: true }) : [];
    const homeSeries = homeCards.filter((c) => c.classes.includes('type-series')).map((c) => c.media);
    const homeMovies = homeCards.filter((c) => c.classes.includes('type-movies')).map((c) => c.media);
    const catSeries = catSeriesResult.ok
      ? filterCards(parseCards(catSeriesResult.html), { hindiOnly: true, format: 'TV' }).map((c) => c.media)
      : [];
    const catSeriesPage2 = catSeriesPage2Result.ok
      ? filterCards(parseCards(catSeriesPage2Result.html), { hindiOnly: true, format: 'TV' }).map((c) => c.media)
      : [];
    const catMovies = catMoviesResult.ok
      ? filterCards(parseCards(catMoviesResult.html), { hindiOnly: true, format: 'MOVIE' }).map((c) => c.media)
      : [];

    const trending = dedupePool([homeSeries, catSeries], 12);
    const trendingIds = new Set(trending.map((m) => m.id));
    const popular = dedupePool([catSeriesPage2, homeSeries.slice(12), catSeries], 12, trendingIds);
    const usedIds = new Set([...trendingIds, ...popular.map((m) => m.id)]);
    const topRated = dedupePool([catSeriesPage2.slice(6), catSeries, homeSeries], 12);
    const movies = dedupePool([homeMovies, catMovies], 12);
    const upcoming = dedupePool([catSeriesPage2.slice(12), catMovies, catSeriesPage2, homeMovies], 12, usedIds);
    const fallbackPool = trending.length ? trending : topRated;
    return {
      trending: trending.length ? trending : topRated,
      popular: popular.length ? popular : fallbackPool,
      topRated: topRated.length ? topRated : fallbackPool,
      upcoming: upcoming.length ? upcoming : topRated,
      movies: movies.length ? movies : homeMovies,
      source: 'animetype-hi' as const,
    };
  });
}

// ---------------------------------------------------------------------------
// Detail page parsing
// ---------------------------------------------------------------------------

interface EpisodeItem {
  seasonEpisode: number;
  title: string;
  link: string | null;
  thumbnail: string | null;
}

interface SeasonInfo {
  season: number;
  first: number | null;
  last: number | null;
  count: number | null;
}

interface DetailPage {
  id: number;
  slug: string;
  canonicalUrl: string;
  isMovie: boolean;
  title: string;
  description: string;
  poster: string;
  chips: string[];
  genres: string[];
  languages: string[];
  networks: string[];
  year: number | null;
  durationMinutes: number | null;
  seasonsCount: number | null;
  episodesChip: number | null;
  seasons: SeasonInfo[];
  inlineEpisodes: EpisodeItem[];
}

function parseEpisodeItems(html: string): EpisodeItem[] {
  const out: EpisodeItem[] = [];
  const seen = new Set<number>();
  const re = /<article[^>]*class="[^"]*\bepisodes\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const content = m[1];
    const numRaw = /<span[^>]*class="[^"]*num-epi[^"]*"[^>]*>\s*([^<]+?)\s*<\/span>/i.exec(content)?.[1] || '';
    const num = Number(numRaw);
    if (!Number.isFinite(num) || num <= 0 || seen.has(num)) continue;
    const titleHtml =
      /<h2[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(content)?.[1] || '';
    const title = stripTags(titleHtml);
    const linkMatch =
      /<a[^>]*href="([^"]+)"[^>]*class="[^"]*lnk-blk[^"]*"[^>]*>/i.exec(content) ||
      /<a[^>]*class="[^"]*lnk-blk[^"]*"[^>]*href="([^"]+)"[^>]*>/i.exec(content);
    const link = linkMatch ? normalizeAnimeSaltLink(linkMatch[1]) : null;
    let thumbnail: string | null = null;
    const imgTag = /<img[^>]*>/i.exec(content)?.[0];
    if (imgTag) {
      const attrs = parseAttributes(imgTag);
      const candidate = attrs['data-src'] || attrs['src'] || '';
      if (candidate && !candidate.startsWith('data:')) thumbnail = normalizeImage(candidate);
    }
    seen.add(num);
    out.push({ seasonEpisode: num, title: title || '', link, thumbnail });
  }
  return out;
}

function parseSeasonButtons(html: string): SeasonInfo[] {
  const out: SeasonInfo[] = [];
  const seen = new Set<number>();
  const re = /<a[^>]*class="[^"]*season-btn[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = /^<a[^>]*>/i.exec(m[0])?.[0] || '';
    const season = Number(/data-season="(\d+)"/i.exec(tag)?.[1]);
    if (!Number.isFinite(season) || season <= 0 || seen.has(season)) continue;
    const label = stripTags(m[1]);
    const range = /(\d+)\s*-\s*(\d+)/.exec(label);
    const countMatch = /\((\d+)\)/.exec(label);
    const first = range ? Number(range[1]) : null;
    const last = range ? Number(range[2]) : null;
    let count = countMatch ? Number(countMatch[1]) : null;
    if (count == null && first != null && last != null && last >= first) count = last - first + 1;
    seen.add(season);
    out.push({ season, first, last, count });
  }
  return out.sort((a, b) => a.season - b.season);
}

function parseSectionLinks(html: string, heading: string, segment: string): string[] {
  const idx = html.search(new RegExp(`<h4[^>]*>\\s*${heading}\\s*</h4>`, 'i'));
  if (idx < 0) return [];
  const rest = html.slice(idx);
  const nextHeading = rest.slice(8).search(/<h4[\s>]/i);
  const block = nextHeading >= 0 ? rest.slice(0, nextHeading + 12) : rest.slice(0, 5000);
  const out: string[] = [];
  const re = new RegExp(
    `<a[^>]*href="[^"]*\\/category\\/${segment}\\/[^"]*"[^>]*>([\\s\\S]*?)<\\/a>`,
    'gi'
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const name = stripTags(m[1]);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

function parseDurationMinutes(text: string): number | null {
  const minMatch = /(\d+)\s*min/i.exec(text);
  if (minMatch) return Number(minMatch[1]);
  const hourMin = /(\d+)\s*h\s*(\d+)?\s*m?/i.exec(text);
  if (hourMin) {
    const hours = Number(hourMin[1]);
    const mins = hourMin[2] !== undefined ? Number(hourMin[2]) : 0;
    const total = hours * 60 + mins;
    return total > 0 ? total : null;
  }
  return null;
}

async function loadDetailPage(id: number): Promise<DetailPage> {
  return withCache(`hindi:detail-page:${id}`, 20 * 60 * 1000, async () => {
    let res: FetchTextResult;
    try {
      res = await fetchText(`${HINDI_BASE}/?p=${encodeURIComponent(String(id))}`, {
        headers: { Referer: `${HINDI_BASE}/` },
        timeoutMs: 12000,
      });
    } catch {
      throw new StreamError('upstream_error', 'Unable to reach the Hindi catalog right now.', 502);
    }
    if (!res.ok) {
      if (res.status === 404) throw new StreamError('not_found', 'Anime not found in the Hindi catalog.', 404);
      throw new StreamError('upstream_error', `Hindi catalog responded ${res.status}.`, 502);
    }
    const html = res.text;
    const bodyClass = /<body[^>]*class="([^"]*)"/i.exec(html)?.[1] || '';
    if (!new RegExp(`\\bpostid-${id}\\b`).test(bodyClass)) {
      throw new StreamError('not_found', 'Anime not found in the Hindi catalog.', 404);
    }
    const isMovie = /\bsingle-movies\b/.test(bodyClass) || /\btype-movies\b/.test(bodyClass);

    let canonicalUrl = res.url || `${HINDI_BASE}/?p=${id}`;
    let slug = '';
    try {
      const parsed = new URL(canonicalUrl);
      if (parsed.hostname.toLowerCase().endsWith('animesalt.pw')) {
        const segments = parsed.pathname.split('/').filter(Boolean);
        if (segments.length >= 2 && /^(series|movies)$/i.test(segments[0])) {
          slug = segments[1];
        }
      }
    } catch {
      canonicalUrl = `${HINDI_BASE}/?p=${id}`;
    }
    if (!/^[a-z0-9-]+$/i.test(slug)) slug = '';

    const bdIdx = html.search(/class="[^"]*\bbd\b[^"]*"/i);
    const titleScope = bdIdx >= 0 ? html.slice(bdIdx) : html;
    const title =
      stripTags(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(titleScope)?.[1] || '') ||
      stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '').replace(/\s*-\s*Watch.*$/i, '');
    if (!title) throw new StreamError('not_found', 'Anime not found in the Hindi catalog.', 404);

    let poster = '';
    if (bdIdx >= 0) {
      const posterBlock = html.slice(bdIdx, bdIdx + 1600);
      const imgTag = /<img[^>]*>/i.exec(posterBlock)?.[0];
      if (imgTag) {
        const attrs = parseAttributes(imgTag);
        const candidate = attrs['data-src'] || attrs['src'] || '';
        if (candidate && !candidate.startsWith('data:')) poster = normalizeImage(candidate);
      }
    }
    if (!poster) {
      const og = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1];
      if (og && !/icon/i.test(og)) poster = normalizeImage(og);
    }

    const overviewMatch = /id="overview-text"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
    const description = overviewMatch ? stripTags(overviewMatch[1]) : '';

    const chips: string[] = [];
    const chipRe = /<div[^>]*style="[^"]*font-size:\s*12px[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
    let cm: RegExpExecArray | null;
    while ((cm = chipRe.exec(html))) {
      const text = stripTags(cm[1]);
      if (text && !chips.includes(text)) chips.push(text);
    }

    let seasonsCount: number | null = null;
    let episodesChip: number | null = null;
    let year: number | null = null;
    let durationMinutes: number | null = null;
    const networks: string[] = [];
    for (const chip of chips) {
      const seasonsMatch = /^(\d+)\s+Seasons?$/i.exec(chip);
      const episodesMatch = /^(\d+)\s+Episodes?$/i.exec(chip);
      const yearMatch = /^(19|20)\d{2}$/.exec(chip);
      if (seasonsMatch) {
        seasonsCount = Number(seasonsMatch[1]);
        continue;
      }
      if (episodesMatch) {
        episodesChip = Number(episodesMatch[1]);
        continue;
      }
      if (yearMatch) {
        if (year == null) year = Number(chip);
        continue;
      }
      if (/^\d+\s*(?:h|m|min)\b/i.test(chip)) {
        if (durationMinutes == null) durationMinutes = parseDurationMinutes(chip);
        continue;
      }
      if (!networks.includes(chip)) networks.push(chip);
    }

    const genres = parseSectionLinks(html, 'Genres', 'genre');
    const languages = parseSectionLinks(html, 'Languages', 'language');
    const seasons = parseSeasonButtons(html);

    let inlineEpisodes: EpisodeItem[] = [];
    const epBlockIdx = html.indexOf('id="episode_by_temp"');
    if (epBlockIdx >= 0) {
      const endIdx = html.indexOf('</ul>', epBlockIdx);
      const block = endIdx > epBlockIdx ? html.slice(epBlockIdx, endIdx) : html.slice(epBlockIdx, epBlockIdx + 60000);
      inlineEpisodes = parseEpisodeItems(block);
    }

    return {
      id,
      slug,
      canonicalUrl,
      isMovie,
      title,
      description,
      poster,
      chips,
      genres,
      languages,
      networks,
      year,
      durationMinutes,
      seasonsCount,
      episodesChip,
      seasons,
      inlineEpisodes,
    };
  });
}

function mediaFromDetail(detail: DetailPage): HindiAnimeMedia {
  const totalFromSeasons = detail.seasons.reduce(
    (sum, s) => sum + (s.count || (s.first != null && s.last != null ? Math.max(0, s.last - s.first + 1) : 0)),
    0
  );
  const episodes = detail.isMovie
    ? 1
    : detail.episodesChip || totalFromSeasons || detail.inlineEpisodes.length || null;
  return {
    id: detail.id,
    title: { romaji: detail.title, english: detail.title, native: null },
    description: detail.description,
    coverImage: { extraLarge: detail.poster, large: detail.poster, color: null },
    bannerImage: detail.poster || null,
    format: detail.isMovie ? 'MOVIE' : 'TV',
    status: detail.isMovie ? 'FINISHED' : null,
    episodes,
    duration: detail.durationMinutes ?? (detail.isMovie ? null : 24),
    season: null,
    seasonYear: detail.year,
    averageScore: null,
    popularity: 0,
    genres: detail.genres,
    studios: detail.networks,
    nextAiringEpisode: null,
    trailer: null,
  };
}

export async function fetchHindiDetails(id: number): Promise<{ media: HindiAnimeMedia; source: 'animetype-hi' }> {
  return withCache(`hindi:details:${id}`, 15 * 60 * 1000, async () => {
    const detail = await loadDetailPage(id);
    if (detail.languages.length > 0 && !detail.languages.some((l) => /^hindi$/i.test(l))) {
      throw new StreamError('not_found', 'This title is not available in Hindi dub.', 404);
    }
    const media = mediaFromDetail(detail);

    // Fill in episode titles from the inline season-1 list for richer metadata.
    if (!detail.isMovie && detail.inlineEpisodes.length > 0) {
      media.episodeTitles = detail.inlineEpisodes.map((ep, idx) => ({
        number: idx + 1,
        title: ep.title || `Episode ${idx + 1}`,
        thumbnail: ep.thumbnail || undefined,
      }));
    } else if (detail.isMovie) {
      media.episodeTitles = [{ number: 1, title: detail.title, thumbnail: detail.poster || undefined }];
    }

    // Recommendations: pull other Hindi titles from the first usable genre page.
    try {
      let recs: HindiAnimeMedia[] = [];
      for (const genre of detail.genres) {
        const resolved = resolveGenreSlug(genre);
        if (resolved === 'all' || resolved === 'invalid') continue;
        const found = await fetchHindiSearch({ genre, format: 'All', page: 1 });
        recs = found.items.filter((m) => m.id !== id).slice(0, 6);
        if (recs.length > 0) break;
      }
      const seen = new Set<number>();
      media.recommendations = recs.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });
    } catch {
      media.recommendations = [];
    }

    return { media, source: 'animetype-hi' as const };
  });
}

// ---------------------------------------------------------------------------
// Series + episodes
// ---------------------------------------------------------------------------

interface HindiEpisodeEntry {
  number: number; // linear episode index across seasons (1..N)
  title: string;
  season: number;
  seasonEpisode: number; // episode number within its season
  link: string | null;
  thumbnail: string | null;
}

export interface HindiSeriesData {
  animeId: number;
  title: string;
  episodes: HindiEpisodeEntry[];
  totalEpisodes: number;
  poster: string;
}

async function fetchSeasonEpisodes(
  postId: number,
  season: number,
  refererUrl: string
): Promise<EpisodeItem[]> {
  return withCache(`hindi:season:${postId}:${season}`, 6 * 60 * 60 * 1000, async () => {
    const url = `${HINDI_BASE}/wp-admin/admin-ajax.php?action=action_select_season&season=${season}&post=${postId}`;
    const res = await fetchText(url, {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Referer: refererUrl || `${HINDI_BASE}/`,
        Accept: '*/*',
      },
      timeoutMs: 12000,
    });
    if (!res.ok) return [];
    return parseEpisodeItems(res.text);
  });
}

function episodeLinkFor(slug: string, season: number, seasonEpisode: number): string | null {
  if (!slug) return null;
  return `${HINDI_BASE}/episode/${slug}-${season}x${seasonEpisode}/`;
}

export async function fetchHindiSeries(postId: number): Promise<HindiSeriesData> {
  return withCache(`hindi:series:${postId}`, 6 * 60 * 60 * 1000, async () => {
    const detail = await loadDetailPage(postId);
    const episodes: HindiEpisodeEntry[] = [];

    if (detail.isMovie) {
      episodes.push({
        number: 1,
        title: detail.title,
        season: 1,
        seasonEpisode: 1,
        link: detail.canonicalUrl,
        thumbnail: detail.poster || null,
      });
    } else if (detail.seasons.length > 0) {
      const seasonLists = await Promise.all(
        detail.seasons.map(async (info) => {
          let items: EpisodeItem[] = [];
          try {
            items = await fetchSeasonEpisodes(postId, info.season, detail.canonicalUrl);
          } catch {
            items = [];
          }
          if (items.length === 0) {
            const count =
              info.count ??
              (info.first != null && info.last != null && info.last >= info.first
                ? info.last - info.first + 1
                : 0);
            const first = info.first ?? 1;
            const synthesized: EpisodeItem[] = [];
            for (let i = 0; i < count; i++) {
              const seasonEpisode = first + i;
              synthesized.push({
                seasonEpisode,
                title: '',
                link: episodeLinkFor(detail.slug, info.season, seasonEpisode),
                thumbnail: null,
              });
            }
            items = synthesized;
          }
          return { season: info.season, items };
        })
      );
      seasonLists.sort((a, b) => a.season - b.season);
      let running = 0;
      for (const seasonList of seasonLists) {
        for (const item of seasonList.items) {
          running += 1;
          episodes.push({
            number: running,
            title: item.title || `Episode ${running}`,
            season: seasonList.season,
            seasonEpisode: item.seasonEpisode,
            link: item.link || episodeLinkFor(detail.slug, seasonList.season, item.seasonEpisode),
            thumbnail: item.thumbnail,
          });
        }
      }
    } else {
      let items = detail.inlineEpisodes;
      if (items.length === 0) {
        try {
          items = await fetchSeasonEpisodes(postId, 1, detail.canonicalUrl);
        } catch {
          items = [];
        }
      }
      if (items.length === 0) {
        const total = detail.episodesChip || 0;
        items = Array.from({ length: total }, (_, idx) => ({
          seasonEpisode: idx + 1,
          title: '',
          link: episodeLinkFor(detail.slug, 1, idx + 1),
          thumbnail: null,
        }));
      }
      items.forEach((item, idx) => {
        const number = idx + 1;
        episodes.push({
          number,
          title: item.title || `Episode ${number}`,
          season: 1,
          seasonEpisode: item.seasonEpisode,
          link: item.link || episodeLinkFor(detail.slug, 1, item.seasonEpisode),
          thumbnail: item.thumbnail,
        });
      });
    }

    return {
      animeId: postId,
      title: detail.title,
      episodes,
      totalEpisodes: episodes.length,
      poster: detail.poster,
    };
  });
}

// ---------------------------------------------------------------------------
// Playback resolution (ravok.buzz)
// ---------------------------------------------------------------------------

function collectSetCookies(headers: Headers): string {
  const headerWithMethod = headers as unknown as { getSetCookie?: () => string[] };
  if (typeof headerWithMethod.getSetCookie === 'function') {
    const list = headerWithMethod.getSetCookie();
    if (Array.isArray(list) && list.length > 0) {
      return list
        .map((c) => c.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
    }
  }
  const raw = headers.get('set-cookie');
  if (!raw) return '';
  return raw
    .split(/,(?=\s*[^;=]+=)/)
    .map((c) => c.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

async function resolveRavokHash(hash: string): Promise<string> {
  return withCache(`hindi:ravok:${hash}`, 3 * 60 * 1000, async () => {
    const videoPage = `${RAVOK_BASE}/video/${hash}`;
    let pageRes: FetchTextResult;
    try {
      pageRes = await fetchText(videoPage, {
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: `${HINDI_BASE}/`,
        },
        timeoutMs: 12000,
      });
    } catch {
      throw new StreamError('upstream_error', 'Unable to reach the Hindi stream host.', 502);
    }
    if (!pageRes.ok) {
      throw new StreamError('upstream_error', `Hindi stream host responded ${pageRes.status}.`, 502);
    }
    const cookies = collectSetCookies(pageRes.headers);
    const body = new URLSearchParams({ hash, r: videoPage }).toString();

    let apiRes: FetchTextResult;
    try {
      apiRes = await fetchText(
        `${RAVOK_BASE}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`,
        {
          method: 'POST',
          body,
          timeoutMs: 12000,
          headers: {
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Referer: videoPage,
            Origin: RAVOK_BASE,
            ...(cookies ? { Cookie: cookies } : {}),
          },
        }
      );
    } catch {
      throw new StreamError('upstream_error', 'Unable to resolve the Hindi stream.', 502);
    }
    if (!apiRes.ok) {
      throw new StreamError('upstream_error', `Hindi stream resolver responded ${apiRes.status}.`, 502);
    }

    let payload: { hls?: boolean; videoSource?: string; securedLink?: string } = {};
    try {
      payload = JSON.parse(apiRes.text) as typeof payload;
    } catch {
      throw new StreamError('upstream_error', 'Unexpected response from the Hindi stream resolver.', 502);
    }
    const candidate =
      typeof payload.videoSource === 'string' && payload.videoSource
        ? payload.videoSource
        : typeof payload.securedLink === 'string'
        ? payload.securedLink
        : '';
    if (!candidate) {
      throw new StreamError('dub_unavailable', 'Hindi dub audio is not available for this episode.', 404);
    }

    let masterUrl: URL;
    try {
      masterUrl = new URL(candidate);
    } catch {
      throw new StreamError('upstream_error', 'Hindi stream resolver returned an invalid URL.', 502);
    }
    if (masterUrl.protocol !== 'https:' || !/(^|\.)ravok\.buzz$/i.test(masterUrl.hostname)) {
      throw new StreamError('upstream_error', 'Hindi stream host is not recognized.', 502);
    }
    registerStreamUrl(masterUrl.toString());

    // Verify the master actually exposes a Hindi audio rendition so we never
    // silently fall back to another language when force=hin is applied.
    try {
      const masterRes = await fetch(masterUrl.toString(), {
        headers: { 'User-Agent': UA, Referer: 'https://megaplay.buzz/', Accept: '*/*' },
        signal: AbortSignal.timeout(12000),
      });
      if (masterRes.ok) {
        const masterText = await masterRes.text();
        const hasAudioRenditions = /#EXT-X-MEDIA:[^\n]*TYPE=AUDIO/i.test(masterText);
        const hasHindi = /#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*LANGUAGE="hin"/i.test(masterText);
        if (hasAudioRenditions && !hasHindi) {
          throw new StreamError('dub_unavailable', 'Hindi dub audio is not available for this episode.', 404);
        }
      }
    } catch (err) {
      if (err instanceof StreamError) throw err;
      // Network hiccup while probing the playlist: let the proxy retry later.
    }

    return masterUrl.toString();
  });
}

export function extractAbyssHindiBackupUrl(html: string): string | null {
  const match = /plyr\/player\.php\?data=([A-Za-z0-9+/=_-]+)/i.exec(html);
  if (!match) return null;
  let decoded = '';
  try {
    const raw = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = raw.padEnd(Math.ceil(raw.length / 4) * 4, '=');
    decoded = Buffer.from(padded, 'base64').toString('utf8');
  } catch {
    return null;
  }
  let entries: Array<{ language?: unknown; link?: unknown }>;
  try {
    const parsed = JSON.parse(decoded);
    if (!Array.isArray(parsed)) return null;
    entries = parsed;
  } catch {
    return null;
  }
  const hindiEntry = entries.find(
    (item) => typeof item?.language === 'string' && /^(?:hindi|hin)$/i.test(item.language.trim())
  );
  if (!hindiEntry || typeof hindiEntry.link !== 'string' || !hindiEntry.link.trim()) return null;
  let url: URL;
  try {
    url = new URL(hindiEntry.link.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || (host !== 'player.abyssplayer.com' && !host.endsWith('.abyssplayer.com'))) {
    return null;
  }
  return url.toString();
}

export interface HindiEpisodeStreamResult {
  animeId: number;
  seriesTitle: string;
  episode: number;
  audio: 'dub';
  requestedAudio: 'dub';
  requestedServer: 'auto';
  server: { requested: 'auto'; used: 'animetype-hi'; label: string };
  source: { url: string; type: 'hls' | 'embed'; label: string; audio: 'dub'; updatedAt: number };
  backupEmbedUrl?: string | null;
  subtitles: [];
  intro: null;
  outro: null;
  image: string | null;
}

export async function fetchHindiEpisodeStream(
  animeId: number,
  episode: number
): Promise<HindiEpisodeStreamResult> {
  const series = await fetchHindiSeries(animeId);
  const entry = series.episodes.find((ep) => ep.number === episode);
  if (!entry) {
    throw new StreamError('episode_unavailable', 'This episode is not available in Hindi dub yet.', 404);
  }
  if (!entry.link) {
    throw new StreamError('episode_unavailable', 'This episode is not available in Hindi dub yet.', 404);
  }
  const episodeUrl = entry.link;

  let page: FetchTextResult;
  try {
    page = await withCache(`hindi:episode-page:${episodeUrl}`, 15 * 60 * 1000, () =>
      fetchText(episodeUrl, { headers: { Referer: `${HINDI_BASE}/` }, timeoutMs: 12000 })
    );
  } catch {
    throw new StreamError('upstream_error', 'Unable to reach the Hindi catalog right now.', 502);
  }
  if (!page.ok) {
    if (page.status === 404) {
      throw new StreamError('episode_unavailable', 'This episode is not available in Hindi dub yet.', 404);
    }
    throw new StreamError('upstream_error', `Hindi catalog responded ${page.status}.`, 502);
  }

  const html = page.text;
  let hash = '';
  const iframeMatch = /ravok\.buzz\/video\/([a-f0-9]{16,64})/i.exec(html);
  if (iframeMatch) hash = iframeMatch[1].toLowerCase();

  if (!hash) {
    throw new StreamError('episode_unavailable', 'Hindi dub stream is not available for this episode yet.', 404);
  }

  const masterUrl = await resolveRavokHash(hash);
  const proxied = proxiedHlsUrl(masterUrl, { forceAudio: 'hin' });
  const directEmbedUrl = `${RAVOK_BASE}/video/${hash}`;

  return {
    animeId,
    seriesTitle: series.title,
    episode,
    audio: 'dub',
    requestedAudio: 'dub',
    requestedServer: 'auto',
    server: { requested: 'auto', used: 'animetype-hi', label: 'Anime Type Hindi' },
    source: {
      url: proxied,
      type: 'hls',
      label: 'Anime Type Hindi',
      audio: 'dub',
      updatedAt: Date.now(),
    },
    backupEmbedUrl: directEmbedUrl,
    subtitles: [],
    intro: null,
    outro: null,
    image: entry.thumbnail || series.poster || null,
  };
}
