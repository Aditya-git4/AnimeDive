import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import {
  buildAnimeSlug,
  findGenreBySlug,
  injectSeoIntoHtml,
  parseAnimeSlug,
  parseSeasonSlug,
  registerSeoRoutes,
  type SeoAnimeItem,
  type SeoDataProvider,
} from './seo.js';

const sampleAnime: SeoAnimeItem = {
  id: 151807,
  title: { romaji: 'Ore dake Level Up na Ken', english: 'Solo Leveling', native: '俺だけレベルアップな件' },
  description: 'A weak hunter gains a mysterious system and rises to the top. <script>alert(1)</script>',
  coverImage: { extraLarge: 'https://s4.anilist.co/file/cover.jpg', large: 'https://s4.anilist.co/file/cover.jpg', color: '#3b82f6' },
  bannerImage: 'https://s4.anilist.co/file/banner.jpg',
  format: 'TV',
  status: 'FINISHED',
  episodes: 12,
  duration: 24,
  season: 'WINTER',
  seasonYear: 2024,
  averageScore: 83,
  popularity: 350000,
  genres: ['Action', 'Adventure', 'Fantasy'],
  studios: ['A-1 Pictures'],
  recommendations: [
    {
      id: 21,
      title: { romaji: 'ONE PIECE', english: 'ONE PIECE', native: null },
      description: 'Pirates.',
      coverImage: { extraLarge: '', large: '', color: null },
      bannerImage: null,
      format: 'TV',
      status: 'RELEASING',
      episodes: null,
      duration: 24,
      season: 'FALL',
      seasonYear: 1999,
      averageScore: 88,
      popularity: 600000,
      genres: ['Action', 'Adventure'],
      studios: ['Toei Animation'],
    },
  ],
};

// Unit checks on slug/route parsers
assert.equal(buildAnimeSlug(sampleAnime), '151807-solo-leveling');
assert.deepEqual(parseAnimeSlug('151807-solo-leveling'), { id: 151807, titleQuery: 'solo leveling' });
assert.deepEqual(parseAnimeSlug('solo-leveling'), { id: null, titleQuery: 'solo leveling' });
assert.equal(findGenreBySlug('slice-of-life'), 'Slice of Life');
assert.equal(findGenreBySlug('not-a-genre'), null);
assert.deepEqual(parseSeasonSlug('winter-2026'), { season: 'WINTER', year: 2026 });
assert.equal(parseSeasonSlug('autumn-2026'), null);

// XSS escaping check in HTML meta + JSON-LD
const injected = injectSeoIntoHtml(
  '<!doctype html><html><head><title>x</title><meta name="description" content="" /><meta property="og:title" content="" /><meta property="og:description" content="" /><meta property="og:type" content="website" /><meta property="og:url" content="" /><meta property="og:image" content="" /><meta property="og:image:alt" content="" /><meta name="twitter:title" content="" /><meta name="twitter:description" content="" /><meta name="twitter:image" content="" /></head><body><div id="root"></div></body></html>',
  {
    title: 'Bad </title><script>alert(1)</script>',
    description: 'Desc "quoted" <tag>',
    canonical: 'https://animetype.linkpc.net/anime/151807-solo-leveling',
    jsonLd: [{ '@type': 'TVSeries', name: '</script><script>x</script>' }],
  }
);
assert.equal(injected.includes('<script>alert(1)</script>'), false, 'XSS must be escaped');
assert.equal(injected.includes('</script><script>x</script>'), false, 'JSON-LD must escape </script>');

// Spin up ephemeral Express app with stubbed SeoDataProvider
const mockProvider: SeoDataProvider = {
  getHomeCatalog: async () => ({
    trending: [sampleAnime],
    popular: [sampleAnime],
    topRated: [sampleAnime],
    upcoming: [],
    movies: [],
  }),
  getAnimeById: async (id) => (id === 151807 ? sampleAnime : null),
  searchAnimeByTitle: async (q) => (q.toLowerCase().includes('solo') ? [sampleAnime] : []),
  searchAnimeByGenre: async () => [sampleAnime],
  searchAnimeBySeason: async () => [sampleAnime],
};

const app = express();
registerSeoRoutes(app, path.resolve(process.cwd(), 'dist'), mockProvider);
const srv = http.createServer(app);
await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
const { port } = srv.address() as { port: number };

async function req(p: string) {
  return new Promise<{ status: number; type: string; location: string; body: string }>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: p }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () =>
          resolve({
            status: res.statusCode || 0,
            type: String(res.headers['content-type'] || ''),
            location: String(res.headers.location || ''),
            body,
          })
        );
      })
      .on('error', reject);
  });
}

try {
  const robots = await req('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.type, /text\/plain/);
  assert.match(robots.body, /Disallow: \/api\//);
  assert.equal(robots.body.includes('Disallow: /watch/'), false, 'robots.txt must allow /watch/ so Google sees noindex');
  assert.equal(robots.body.includes('Disallow: /history'), false, 'robots.txt must allow /history so Google sees noindex');
  assert.match(robots.body, /Sitemap: https:\/\/animetype\.linkpc\.net\/sitemap\.xml/);

  const sitemapIndex = await req('/sitemap.xml');
  assert.equal(sitemapIndex.status, 200);
  assert.match(sitemapIndex.type, /application\/xml/);
  assert.match(sitemapIndex.body, /sitemaps\/anime-1\.xml/);

  const staticMap = await req('/sitemaps/static.xml');
  assert.equal(staticMap.status, 200);
  assert.match(staticMap.body, /\/discover/);

  const genreMap = await req('/sitemaps/genres.xml');
  assert.equal(genreMap.status, 200);
  assert.match(genreMap.body, /\/genre\/slice-of-life/);

  const animeMap = await req('/sitemaps/anime-1.xml');
  assert.equal(animeMap.status, 200);
  assert.match(animeMap.body, /\/anime\/151807-solo-leveling/);

  const home = await req('/');
  assert.equal(home.status, 200);
  assert.match(home.body, /application\/ld\+json/);
  assert.match(home.body, /WebSite/);

  // Non-canonical slug redirects 301 permanently to canonical ID+slug URL
  const animeRedirect = await req('/anime/solo-leveling');
  assert.equal(animeRedirect.status, 301);
  assert.equal(animeRedirect.location, '/anime/151807-solo-leveling');

  // Query parameters are preserved on canonical 301 redirect
  const animeRedirectQuery = await req('/anime/solo-leveling?ref=share');
  assert.equal(animeRedirectQuery.status, 301);
  assert.equal(animeRedirectQuery.location, '/anime/151807-solo-leveling?ref=share');

  // Canonical URL itself returns HTTP 200 (no redirect loop)
  const animeOk = await req('/anime/151807-solo-leveling');
  assert.equal(animeOk.status, 200);
  assert.match(animeOk.body, /<title>Solo Leveling \(2024\)/);
  assert.match(animeOk.body, /canonical" href="https:\/\/animetype\.linkpc\.net\/anime\/151807-solo-leveling"/);
  assert.match(animeOk.body, /"TVSeries"/);
  assert.match(animeOk.body, /\/genre\/action/);
  assert.match(animeOk.body, /\/season\/winter-2024/);
  assert.match(animeOk.body, /\/anime\/21-one-piece/);

  const anime404 = await req('/anime/does-not-exist-999999');
  assert.equal(anime404.status, 404);
  assert.match(anime404.body, /noindex, nofollow/);

  const genreOk = await req('/genre/action');
  assert.equal(genreOk.status, 200);
  assert.match(genreOk.body, /Best Action Anime/);

  const genre404 = await req('/genre/invalid-genre');
  assert.equal(genre404.status, 404);

  const seasonOk = await req('/season/winter-2026');
  assert.equal(seasonOk.status, 200);
  assert.match(seasonOk.body, /Winter 2026 Anime/);

  const season404 = await req('/season/bad-9999');
  assert.equal(season404.status, 404);

  const watch = await req('/watch/21/1');
  assert.equal(watch.status, 200);
  assert.match(watch.body, /noindex, nofollow/);

  const history = await req('/history');
  assert.equal(history.status, 200);
  assert.match(history.body, /noindex, nofollow/);

  console.log('All SEO tests passed (robots, 4 sitemaps, 200/404 status, JSON-LD, XSS escaping, noindex)');
} finally {
  srv.close();
}
