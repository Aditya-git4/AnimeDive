import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';

export const SITE_ORIGIN = (process.env.SITE_URL || 'https://animetype.linkpc.net').replace(/\/+$/, '');
export const SITE_NAME = 'Anime Type';
export const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/og-image.jpg`;

export const VALID_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
] as const;

const VALID_SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'] as const;
type SeasonName = (typeof VALID_SEASONS)[number];

export interface SeoAnimeItem {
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
  recommendations?: SeoAnimeItem[];
}

export interface SeoDataProvider {
  getHomeCatalog: () => Promise<{
    trending: SeoAnimeItem[];
    popular: SeoAnimeItem[];
    topRated: SeoAnimeItem[];
    upcoming: SeoAnimeItem[];
    movies: SeoAnimeItem[];
  }>;
  getAnimeById: (id: number) => Promise<SeoAnimeItem | null>;
  searchAnimeByTitle: (query: string) => Promise<SeoAnimeItem[]>;
  searchAnimeByGenre: (genre: string) => Promise<SeoAnimeItem[]>;
  searchAnimeBySeason: (season: SeasonName, year: number) => Promise<SeoAnimeItem[]>;
  getHindiHomeCatalog?: () => Promise<{
    trending: SeoAnimeItem[];
    popular: SeoAnimeItem[];
    topRated: SeoAnimeItem[];
    upcoming: SeoAnimeItem[];
    movies: SeoAnimeItem[];
  }>;
  getHindiAnimeById?: (id: number) => Promise<SeoAnimeItem | null>;
  searchHindiByTitle?: (query: string) => Promise<SeoAnimeItem[]>;
  searchHindiByGenre?: (genre: string) => Promise<SeoAnimeItem[]>;
}

// ---------------------------------------------------------------------------
// Escaping & slug helpers
// ---------------------------------------------------------------------------

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeJsonLd(data: unknown): string {
  // Prevent closing </script> injection inside JSON-LD blocks
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export function stripHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncate(text: string, maxLen: number): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function getDisplayTitle(media: Pick<SeoAnimeItem, 'title'>): string {
  return media.title.english || media.title.romaji || media.title.native || 'Untitled';
}

export function buildAnimeSlug(media: Pick<SeoAnimeItem, 'id' | 'title'>): string {
  const base = slugify(getDisplayTitle(media)) || 'anime';
  return `${media.id}-${base}`;
}

export function parseAnimeSlug(slug: string): { id: number | null; titleQuery: string } {
  const trimmed = slug.trim();
  const idPrefix = trimmed.match(/^(\d+)(?:-|$)/);
  if (idPrefix) {
    const id = Number(idPrefix[1]);
    if (Number.isInteger(id) && id > 0) {
      return { id, titleQuery: trimmed.slice(idPrefix[0].length).replace(/-/g, ' ').trim() };
    }
  }
  return { id: null, titleQuery: trimmed.replace(/-/g, ' ').trim() };
}

export function findGenreBySlug(slug: string): string | null {
  const norm = slugify(slug);
  return VALID_GENRES.find((g) => slugify(g) === norm) || null;
}

export function parseSeasonSlug(slug: string): { season: SeasonName; year: number } | null {
  const match = slug.toLowerCase().match(/^(winter|spring|summer|fall)-(\d{4})$/);
  if (!match) return null;
  const season = match[1].toUpperCase() as SeasonName;
  const year = Number(match[2]);
  if (!VALID_SEASONS.includes(season) || year < 1970 || year > 2035) return null;
  return { season, year };
}

// ---------------------------------------------------------------------------
// Sitemap XML & robots.txt generators
// ---------------------------------------------------------------------------

interface SitemapUrl {
  loc: string;
  lastmod?: string;
  changefreq?: string;
  priority?: string;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function renderRobotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Allow: /anime/',
    'Allow: /hindi/',
    'Allow: /genre/',
    'Allow: /season/',
    'Allow: /discover',
    'Allow: /schedule',
    'Disallow: /api/',
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
}

export function renderSitemapIndex(paths: string[]): string {
  const lastmod = todayIsoDate();
  const entries = paths
    .map(
      (p) =>
        `  <sitemap>\n    <loc>${escapeXml(`${SITE_ORIGIN}${p}`)}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </sitemap>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</sitemapindex>\n`;
}

export function renderUrlSet(urls: SitemapUrl[]): string {
  const capped = urls.slice(0, 50000);
  const body = capped
    .map((u) => {
      const parts = [`    <loc>${escapeXml(u.loc)}</loc>`];
      if (u.lastmod) parts.push(`    <lastmod>${escapeXml(u.lastmod)}</lastmod>`);
      if (u.changefreq) parts.push(`    <changefreq>${escapeXml(u.changefreq)}</changefreq>`);
      if (u.priority) parts.push(`    <priority>${escapeXml(u.priority)}</priority>`);
      return `  <url>\n${parts.join('\n')}\n  </url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

// ---------------------------------------------------------------------------
// HTML meta + JSON-LD + semantic initial content injector
// ---------------------------------------------------------------------------

interface PageSeoMeta {
  title: string;
  description: string;
  canonical: string;
  ogType?: 'website' | 'video.tv_show' | 'video.movie';
  ogImage?: string;
  ogImageAlt?: string;
  robots?: string;
  jsonLd?: unknown[];
  initialHtml?: string;
}

export function injectSeoIntoHtml(template: string, meta: PageSeoMeta): string {
  const safeTitle = escapeHtml(meta.title);
  const safeDesc = escapeHtml(meta.description);
  const safeCanonical = escapeHtml(meta.canonical);
  const ogType = meta.ogType || 'website';
  const ogImage = escapeHtml(meta.ogImage || DEFAULT_OG_IMAGE);
  const ogImageAlt = escapeHtml(meta.ogImageAlt || meta.title);
  const robots = escapeHtml(meta.robots || 'index, follow');

  let html = template;

  // Replace existing title & core meta tags cleanly
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  html = html.replace(
    /<meta\s+name="description"[\s\S]*?\/>/i,
    `<meta name="description" content="${safeDesc}" />`
  );
  html = html.replace(
    /<meta\s+property="og:title"[\s\S]*?\/>/i,
    `<meta property="og:title" content="${safeTitle}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/i,
    `<meta property="og:description" content="${safeDesc}" />`
  );
  html = html.replace(
    /<meta\s+property="og:type"[\s\S]*?\/>/i,
    `<meta property="og:type" content="${escapeHtml(ogType)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:url"[\s\S]*?\/>/i,
    `<meta property="og:url" content="${safeCanonical}" />`
  );
  html = html.replace(
    /<meta\s+property="og:image"[\s\S]*?\/>/i,
    `<meta property="og:image" content="${ogImage}" />`
  );
  html = html.replace(
    /<meta\s+property="og:image:alt"[\s\S]*?\/>/i,
    `<meta property="og:image:alt" content="${ogImageAlt}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:title"[\s\S]*?\/>/i,
    `<meta name="twitter:title" content="${safeTitle}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:description"[\s\S]*?\/>/i,
    `<meta name="twitter:description" content="${safeDesc}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:image"[\s\S]*?\/>/i,
    `<meta name="twitter:image" content="${ogImage}" />`
  );

  const extraHeadParts = [
    `<link rel="canonical" href="${safeCanonical}" />`,
    `<meta name="robots" content="${robots}" />`,
  ];
  if (meta.jsonLd && meta.jsonLd.length > 0) {
    for (const block of meta.jsonLd) {
      extraHeadParts.push(`<script type="application/ld+json">${safeJsonLd(block)}</script>`);
    }
  }
  html = html.replace('</head>', `    ${extraHeadParts.join('\n    ')}\n  </head>`);

  // Place meaningful semantic HTML inside #root for crawlers & non-JS clients.
  // Visually hidden only while JS boots (via html.at-js .seo-ssr-boot) to prevent unstyled text flash.
  // React 19 createRoot().render() replaces #root contents cleanly on boot (zero hydration mismatch).
  if (meta.initialHtml) {
    html = html.replace(
      '<div id="root"></div>',
      `<div id="root"><div class="seo-ssr-boot">${meta.initialHtml}</div></div>`
    );
  }

  return html;
}

function buildWebsiteJsonLd() {
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_NAME,
      url: SITE_ORIGIN,
      logo: DEFAULT_OG_IMAGE,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      url: SITE_ORIGIN,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${SITE_ORIGIN}/discover?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
  ];
}

function buildBreadcrumbJsonLd(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

function buildAnimePageHtml(media: SeoAnimeItem, canonical: string): string {
  const title = getDisplayTitle(media);
  const altTitles = [media.title.romaji, media.title.native].filter(
    (t): t is string => Boolean(t && t !== title)
  );
  const desc = stripHtml(media.description) || `Explore ${title} episodes, genres, and recommendations on ${SITE_NAME}.`;
  const seasonLink =
    media.season && media.seasonYear
      ? `<a href="/season/${escapeHtml(media.season.toLowerCase())}-${media.seasonYear}">${escapeHtml(
          media.season
        )} ${media.seasonYear}</a>`
      : '';
  const genreLinks = media.genres
    .map((g) => `<a href="/genre/${escapeHtml(slugify(g))}">${escapeHtml(g)}</a>`)
    .join(' · ');
  const relatedLinks = (media.recommendations || [])
    .slice(0, 8)
    .map((rec) => `<li><a href="/anime/${escapeHtml(buildAnimeSlug(rec))}">${escapeHtml(getDisplayTitle(rec))}</a></li>`)
    .join('');

  return `<main style="max-width:960px;margin:0 auto;padding:24px;font-family:sans-serif;line-height:1.6">
    <nav aria-label="Breadcrumb"><a href="/">Home</a> &rsaquo; <a href="/discover">Discover</a> &rsaquo; <span>${escapeHtml(title)}</span></nav>
    <article>
      <h1>${escapeHtml(title)}</h1>
      ${altTitles.length ? `<p>${altTitles.map(escapeHtml).join(' · ')}</p>` : ''}
      <p>${escapeHtml(desc)}</p>
      <ul>
        ${media.format ? `<li>Format: ${escapeHtml(media.format)}</li>` : ''}
        ${media.episodes ? `<li>Episodes: ${media.episodes}</li>` : ''}
        ${media.status ? `<li>Status: ${escapeHtml(media.status)}</li>` : ''}
        ${seasonLink ? `<li>Season: ${seasonLink}</li>` : ''}
        ${media.averageScore ? `<li>Score: ${(media.averageScore / 10).toFixed(1)} / 10 (Source: AniList)</li>` : ''}
        ${media.studios.length ? `<li>Studios: ${media.studios.map(escapeHtml).join(', ')}</li>` : ''}
      </ul>
      ${genreLinks ? `<p>Genres: ${genreLinks}</p>` : ''}
      ${relatedLinks ? `<section><h2>Related Anime</h2><ul>${relatedLinks}</ul></section>` : ''}
      <p><a href="${escapeHtml(canonical)}">${escapeHtml(title)} on ${SITE_NAME}</a></p>
    </article>
  </main>`;
}

function buildListPageHtml(
  heading: string,
  subtitle: string,
  items: SeoAnimeItem[],
  itemBasePath: '/anime' | '/hindi' = '/anime'
): string {
  const suffix = itemBasePath === '/hindi' ? ' (Hindi Dub)' : '';
  const list = items
    .slice(0, 24)
    .map(
      (m) =>
        `<li><a href="${itemBasePath}/${escapeHtml(buildAnimeSlug(m))}">${escapeHtml(getDisplayTitle(m))}${suffix}</a>${
          m.seasonYear ? ` (${m.seasonYear})` : ''
        }</li>`
    )
    .join('');
  return `<main style="max-width:960px;margin:0 auto;padding:24px;font-family:sans-serif;line-height:1.6">
    <nav aria-label="Breadcrumb"><a href="/">Home</a> &rsaquo; <span>${escapeHtml(heading)}</span></nav>
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(subtitle)}</p>
    ${list ? `<ul>${list}</ul>` : ''}
  </main>`;
}

// ---------------------------------------------------------------------------
// Express route registration
// ---------------------------------------------------------------------------

export function registerSeoRoutes(
  app: Express,
  distDir: string,
  provider: SeoDataProvider
): void {
  const readTemplate = (): string => {
    const prodHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(prodHtml)) return fs.readFileSync(prodHtml, 'utf8');
    const devHtml = path.resolve(distDir, '..', 'index.html');
    if (fs.existsSync(devHtml)) return fs.readFileSync(devHtml, 'utf8');
    return '<!doctype html><html lang="en"><head><title>Anime Type</title><meta name="description" content="" /><meta property="og:title" content="" /><meta property="og:description" content="" /><meta property="og:type" content="website" /><meta property="og:url" content="" /><meta property="og:image" content="" /><meta property="og:image:alt" content="" /><meta name="twitter:title" content="" /><meta name="twitter:description" content="" /><meta name="twitter:image" content="" /></head><body><div id="root"></div></body></html>';
  };

  // robots.txt
  app.get('/robots.txt', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(renderRobotsTxt());
  });

  // Sitemap index
  app.get('/sitemap.xml', (_req: Request, res: Response) => {
    const sitemaps = ['/sitemaps/static.xml', '/sitemaps/genres.xml', '/sitemaps/anime-1.xml'];
    if (provider.getHindiHomeCatalog) {
      sitemaps.push('/sitemaps/hindi-1.xml');
    }
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(renderSitemapIndex(sitemaps));
  });

  app.get('/sitemaps/static.xml', (_req: Request, res: Response) => {
    const lastmod = todayIsoDate();
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      renderUrlSet([
        { loc: `${SITE_ORIGIN}/`, lastmod, changefreq: 'daily', priority: '1.0' },
        { loc: `${SITE_ORIGIN}/discover`, lastmod, changefreq: 'daily', priority: '0.9' },
        { loc: `${SITE_ORIGIN}/schedule`, lastmod, changefreq: 'daily', priority: '0.8' },
        ...(provider.getHindiHomeCatalog
          ? [{ loc: `${SITE_ORIGIN}/hindi`, lastmod, changefreq: 'daily' as const, priority: '0.95' }]
          : []),
      ])
    );
  });

  app.get('/sitemaps/genres.xml', (_req: Request, res: Response) => {
    const lastmod = todayIsoDate();
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(
      renderUrlSet(
        VALID_GENRES.map((genre) => ({
          loc: `${SITE_ORIGIN}/genre/${slugify(genre)}`,
          lastmod,
          changefreq: 'weekly',
          priority: '0.7',
        }))
      )
    );
  });

  app.get('/sitemaps/anime-1.xml', async (_req: Request, res: Response) => {
    try {
      const catalog = await provider.getHomeCatalog();
      const unique = new Map<number, SeoAnimeItem>();
      [
        ...catalog.trending,
        ...catalog.popular,
        ...catalog.topRated,
        ...catalog.upcoming,
        ...catalog.movies,
      ].forEach((m) => {
        if (m && m.id > 0 && !unique.has(m.id)) unique.set(m.id, m);
      });
      const lastmod = todayIsoDate();
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(
        renderUrlSet(
          Array.from(unique.values()).map((m) => ({
            loc: `${SITE_ORIGIN}/anime/${buildAnimeSlug(m)}`,
            lastmod,
            changefreq: m.status === 'RELEASING' ? 'daily' : 'weekly',
            priority: '0.8',
          }))
        )
      );
    } catch {
      res.status(502).setHeader('Content-Type', 'text/plain; charset=utf-8').send('Unable to generate sitemap');
    }
  });

  // Lookup endpoint for SPA direct navigation to /anime/:slug
  app.get('/api/anime/by-slug/:slug', async (req: Request, res: Response) => {
    const parsed = parseAnimeSlug(req.params.slug || '');
    try {
      let media: SeoAnimeItem | null = null;
      if (parsed.id) {
        media = await provider.getAnimeById(parsed.id);
      } else if (parsed.titleQuery) {
        const matches = await provider.searchAnimeByTitle(parsed.titleQuery);
        media = matches[0] ? (await provider.getAnimeById(matches[0].id)) || matches[0] : null;
      }
      if (!media) {
        res.status(404).json({ error: 'Anime not found' });
        return;
      }
      res.json({ media, slug: buildAnimeSlug(media), source: 'anilist' });
    } catch {
      res.status(502).json({ error: 'Unable to fetch anime details' });
    }
  });

  // Helper to serve injected HTML
  const sendHtml = (res: Response, status: number, meta: PageSeoMeta, cacheControl = 'public, max-age=300') => {
    const html = injectSeoIntoHtml(readTemplate(), meta);
    res.status(status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', cacheControl);
    res.send(html);
  };

  // Homepage
  app.get('/', async (_req: Request, res: Response) => {
    let trending: SeoAnimeItem[] = [];
    try {
      trending = (await provider.getHomeCatalog()).trending;
    } catch {
      // still render cleanly
    }
    sendHtml(res, 200, {
      title: `${SITE_NAME} — Watch Anime Online`,
      description:
        'Stream anime online, discover trending and seasonal releases, track weekly airing schedules, and get personalized recommendations.',
      canonical: `${SITE_ORIGIN}/`,
      jsonLd: buildWebsiteJsonLd(),
      initialHtml: buildListPageHtml(
        'Anime Type — Watch Anime Online',
        'Discover trending, popular, top-rated, and seasonal anime with weekly simulcast schedules.',
        trending
      ),
    });
  });

  // Discover
  app.get('/discover', (_req: Request, res: Response) => {
    const canonical = `${SITE_ORIGIN}/discover`;
    sendHtml(res, 200, {
      title: `Discover Anime by Genre & Format — ${SITE_NAME}`,
      description:
        'Browse and filter anime by genre, format, and popularity on Anime Type.',
      canonical,
      jsonLd: [
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Discover', url: canonical },
        ]),
      ],
    });
  });

  // Schedule
  app.get('/schedule', (_req: Request, res: Response) => {
    const canonical = `${SITE_ORIGIN}/schedule`;
    sendHtml(res, 200, {
      title: `Weekly Anime Airing Schedule — ${SITE_NAME}`,
      description:
        'Track upcoming anime episode release dates and simulcast countdowns for the entire week.',
      canonical,
      jsonLd: [
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Schedule', url: canonical },
        ]),
      ],
    });
  });

  // Private & player routes: keep out of search index
  app.get('/history', (_req: Request, res: Response) => {
    sendHtml(
      res,
      200,
      {
        title: `Your Library — ${SITE_NAME}`,
        description: 'Manage your watch history and saved anime bookmarks.',
        canonical: `${SITE_ORIGIN}/history`,
        robots: 'noindex, nofollow',
      },
      'no-store'
    );
  });

  app.get('/watch/*', (_req: Request, res: Response) => {
    sendHtml(
      res,
      200,
      {
        title: `Watch — ${SITE_NAME}`,
        description: 'Anime Type video player.',
        canonical: `${SITE_ORIGIN}/`,
        robots: 'noindex, nofollow',
      },
      'no-store'
    );
  });

  app.get(['/admin', '/admin/*'], (_req: Request, res: Response) => {
    sendHtml(
      res,
      200,
      {
        title: `Stats — ${SITE_NAME}`,
        description: 'Private server-side analytics dashboard.',
        canonical: `${SITE_ORIGIN}/admin/stats`,
        robots: 'noindex, nofollow',
      },
      'no-store'
    );
  });

  // Public SEO anime detail page: /anime/:slug (real 200 or 404)
  app.get('/anime/:slug', async (req: Request, res: Response) => {
    const parsed = parseAnimeSlug(req.params.slug || '');
    let media: SeoAnimeItem | null = null;
    try {
      if (parsed.id) {
        media = await provider.getAnimeById(parsed.id);
      } else if (parsed.titleQuery) {
        const matches = await provider.searchAnimeByTitle(parsed.titleQuery);
        media = matches[0] ? (await provider.getAnimeById(matches[0].id)) || matches[0] : null;
      }
    } catch {
      media = null;
    }

    if (!media) {
      sendHtml(
        res,
        404,
        {
          title: `Anime Not Found — ${SITE_NAME}`,
          description: 'The requested anime page could not be found.',
          canonical: `${SITE_ORIGIN}/discover`,
          robots: 'noindex, nofollow',
          initialHtml: `<main style="max-width:720px;margin:0 auto;padding:48px 24px;font-family:sans-serif"><h1>Anime Not Found</h1><p>We could not find that anime title.</p><p><a href="/discover">Browse all anime</a></p></main>`,
        },
        'no-store'
      );
      return;
    }

    const title = getDisplayTitle(media);
    const canonicalSlug = buildAnimeSlug(media);
    if (req.params.slug !== canonicalSlug) {
      const qIndex = req.originalUrl.indexOf('?');
      const querySuffix = qIndex >= 0 ? req.originalUrl.slice(qIndex) : '';
      res.redirect(301, `/anime/${canonicalSlug}${querySuffix}`);
      return;
    }
    const canonical = `${SITE_ORIGIN}/anime/${canonicalSlug}`;
    const rawDesc = stripHtml(media.description);
    const description = truncate(
      rawDesc || `${title} — episodes, genres, release year, score, and recommendations on ${SITE_NAME}.`,
      160
    );
    const isMovie = media.format === 'MOVIE';
    const image = media.bannerImage || media.coverImage.extraLarge || media.coverImage.large || DEFAULT_OG_IMAGE;

    const schemaBlock: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': isMovie ? 'Movie' : 'TVSeries',
      name: title,
      url: canonical,
      description,
      image,
      genre: media.genres,
    };
    if (media.title.romaji && media.title.romaji !== title) {
      schemaBlock.alternateName = media.title.romaji;
    }
    if (!isMovie && media.episodes) {
      schemaBlock.numberOfEpisodes = media.episodes;
    }
    if (media.seasonYear) {
      schemaBlock.startDate = String(media.seasonYear);
    }

    sendHtml(res, 200, {
      title: `${title}${media.seasonYear ? ` (${media.seasonYear})` : ''} — ${SITE_NAME}`,
      description,
      canonical,
      ogType: isMovie ? 'video.movie' : 'video.tv_show',
      ogImage: image,
      ogImageAlt: title,
      jsonLd: [
        schemaBlock,
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Discover', url: `${SITE_ORIGIN}/discover` },
          { name: title, url: canonical },
        ]),
      ],
      initialHtml: buildAnimePageHtml(media, canonical),
    });
  });

  // Public SEO genre page: /genre/:slug (real 200 or 404)
  app.get('/genre/:slug', async (req: Request, res: Response) => {
    const genre = findGenreBySlug(req.params.slug || '');
    if (!genre) {
      sendHtml(
        res,
        404,
        {
          title: `Genre Not Found — ${SITE_NAME}`,
          description: 'The requested anime genre could not be found.',
          canonical: `${SITE_ORIGIN}/discover`,
          robots: 'noindex, nofollow',
        },
        'no-store'
      );
      return;
    }
    const slug = slugify(genre);
    const canonical = `${SITE_ORIGIN}/genre/${slug}`;
    let items: SeoAnimeItem[] = [];
    try {
      items = await provider.searchAnimeByGenre(genre);
    } catch {
      items = [];
    }
    sendHtml(res, 200, {
      title: `Best ${genre} Anime — ${SITE_NAME}`,
      description: `Explore popular and top-rated ${genre} anime series and movies on ${SITE_NAME}.`,
      canonical,
      jsonLd: [
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Discover', url: `${SITE_ORIGIN}/discover` },
          { name: `${genre} Anime`, url: canonical },
        ]),
      ],
      initialHtml: buildListPageHtml(
        `${genre} Anime`,
        `Popular and top-rated ${genre} anime series and movies.`,
        items
      ),
    });
  });

  // Public SEO seasonal page: /season/:seasonYear (real 200 or 404)
  app.get('/season/:seasonYear', async (req: Request, res: Response) => {
    const parsed = parseSeasonSlug(req.params.seasonYear || '');
    if (!parsed) {
      sendHtml(
        res,
        404,
        {
          title: `Season Not Found — ${SITE_NAME}`,
          description: 'The requested anime season could not be found.',
          canonical: `${SITE_ORIGIN}/schedule`,
          robots: 'noindex, nofollow',
        },
        'no-store'
      );
      return;
    }
    const prettySeason = parsed.season.charAt(0) + parsed.season.slice(1).toLowerCase();
    const canonical = `${SITE_ORIGIN}/season/${parsed.season.toLowerCase()}-${parsed.year}`;
    let items: SeoAnimeItem[] = [];
    try {
      items = await provider.searchAnimeBySeason(parsed.season, parsed.year);
    } catch {
      items = [];
    }
    sendHtml(res, 200, {
      title: `${prettySeason} ${parsed.year} Anime — ${SITE_NAME}`,
      description: `Browse ${prettySeason} ${parsed.year} seasonal anime releases, episode counts, and ratings on ${SITE_NAME}.`,
      canonical,
      jsonLd: [
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Schedule', url: `${SITE_ORIGIN}/schedule` },
          { name: `${prettySeason} ${parsed.year} Anime`, url: canonical },
        ]),
      ],
      initialHtml: buildListPageHtml(
        `${prettySeason} ${parsed.year} Anime`,
        `Seasonal anime releases for ${prettySeason} ${parsed.year}.`,
        items
      ),
    });
  });

  // -------------------------------------------------------------------------
  // Hindi-dub SEO sitemap and routes (/hindi, /hindi/genre/:slug, /hindi/:slug)
  // -------------------------------------------------------------------------

  app.get('/sitemaps/hindi-1.xml', async (_req: Request, res: Response) => {
    if (!provider.getHindiHomeCatalog) {
      res.status(404).setHeader('Content-Type', 'text/plain; charset=utf-8').send('Not found');
      return;
    }
    try {
      const catalog = await provider.getHindiHomeCatalog();
      const unique = new Map<number, SeoAnimeItem>();
      [
        ...catalog.trending,
        ...catalog.popular,
        ...catalog.topRated,
        ...catalog.upcoming,
        ...catalog.movies,
      ].forEach((m) => {
        if (m && m.id > 0 && !unique.has(m.id)) unique.set(m.id, m);
      });
      const lastmod = todayIsoDate();
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(
        renderUrlSet([
          { loc: `${SITE_ORIGIN}/hindi`, lastmod, changefreq: 'daily', priority: '0.95' },
          ...VALID_GENRES.map((genre) => ({
            loc: `${SITE_ORIGIN}/hindi/genre/${slugify(genre)}`,
            lastmod,
            changefreq: 'weekly' as const,
            priority: '0.7',
          })),
          ...Array.from(unique.values()).map((m) => ({
            loc: `${SITE_ORIGIN}/hindi/${buildAnimeSlug(m)}`,
            lastmod,
            changefreq: 'weekly' as const,
            priority: '0.85',
          })),
        ])
      );
    } catch {
      res.status(502).setHeader('Content-Type', 'text/plain; charset=utf-8').send('Unable to generate sitemap');
    }
  });

  app.get('/hindi', async (_req: Request, res: Response) => {
    if (!provider.getHindiHomeCatalog) {
      sendHtml(res, 404, {
        title: `Not Found — ${SITE_NAME}`,
        description: 'Hindi catalog is not available.',
        canonical: `${SITE_ORIGIN}/`,
        robots: 'noindex, nofollow',
      });
      return;
    }
    let items: SeoAnimeItem[] = [];
    try {
      const catalog = await provider.getHindiHomeCatalog();
      const seen = new Set<number>();
      for (const m of [...catalog.trending, ...catalog.popular, ...catalog.movies]) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          items.push(m);
        }
      }
    } catch {
      items = [];
    }
    const canonical = `${SITE_ORIGIN}/hindi`;
    sendHtml(res, 200, {
      title: `Watch Hindi Dubbed Anime Online — ${SITE_NAME}`,
      description: `Stream Hindi dubbed anime series and movies online on ${SITE_NAME}. Browse trending Hindi dubs, seasons, and episodes.`,
      canonical,
      jsonLd: [
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Hindi Dub Anime', url: canonical },
        ]),
      ],
      initialHtml: buildListPageHtml(
        'Watch Hindi Dubbed Anime Online',
        'Trending Hindi dubbed anime series and movies with episode lists and seasons.',
        items,
        '/hindi'
      ),
    });
  });

  app.get('/hindi/genre/:slug', async (req: Request, res: Response) => {
    const genre = findGenreBySlug(req.params.slug || '');
    if (!genre || !provider.searchHindiByGenre) {
      sendHtml(
        res,
        404,
        {
          title: `Genre Not Found — ${SITE_NAME}`,
          description: 'The requested Hindi anime genre could not be found.',
          canonical: `${SITE_ORIGIN}/hindi`,
          robots: 'noindex, nofollow',
        },
        'no-store'
      );
      return;
    }
    const slug = slugify(genre);
    const canonical = `${SITE_ORIGIN}/hindi/genre/${slug}`;
    let items: SeoAnimeItem[] = [];
    try {
      items = await provider.searchHindiByGenre(genre);
    } catch {
      items = [];
    }
    sendHtml(res, 200, {
      title: `Best ${genre} Anime in Hindi Dub — ${SITE_NAME}`,
      description: `Watch popular ${genre} anime series and movies in Hindi dub online on ${SITE_NAME}.`,
      canonical,
      jsonLd: [
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Hindi Dub Anime', url: `${SITE_ORIGIN}/hindi` },
          { name: `${genre} Hindi Dub`, url: canonical },
        ]),
      ],
      initialHtml: buildListPageHtml(
        `${genre} Anime in Hindi Dub`,
        `Popular ${genre} anime series and movies available in Hindi dub.`,
        items,
        '/hindi'
      ),
    });
  });

  app.get('/hindi/:slug', async (req: Request, res: Response) => {
    if (!provider.getHindiAnimeById || !provider.searchHindiByTitle) {
      sendHtml(res, 404, {
        title: `Not Found — ${SITE_NAME}`,
        description: 'Hindi catalog is not available.',
        canonical: `${SITE_ORIGIN}/`,
        robots: 'noindex, nofollow',
      });
      return;
    }
    const rawSlug = req.params.slug || '';
    const parsed = parseAnimeSlug(rawSlug);
    let media: SeoAnimeItem | null = null;
    try {
      if (parsed.id) {
        media = await provider.getHindiAnimeById(parsed.id);
      } else if (parsed.searchTerm) {
        const matches = await provider.searchHindiByTitle(parsed.searchTerm);
        media = matches[0] || null;
      }
    } catch {
      media = null;
    }

    if (!media) {
      sendHtml(
        res,
        404,
        {
          title: `Hindi Anime Not Found — ${SITE_NAME}`,
          description: 'The requested Hindi dubbed anime could not be found.',
          canonical: `${SITE_ORIGIN}/hindi`,
          robots: 'noindex, nofollow',
        },
        'no-store'
      );
      return;
    }

    const canonicalSlug = buildAnimeSlug(media);
    if (rawSlug !== canonicalSlug) {
      const qIdx = req.originalUrl.indexOf('?');
      const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
      res.redirect(301, `/hindi/${canonicalSlug}${qs}`);
      return;
    }

    const title = media.title.english || media.title.romaji || 'Anime';
    const canonical = `${SITE_ORIGIN}/hindi/${canonicalSlug}`;
    const descRaw = stripHtml(media.description);
    const epPart = media.episodes ? ` — All ${media.episodes} Episodes` : '';
    const description = descRaw
      ? `Watch ${title} in Hindi dub on ${SITE_NAME}. ${descRaw}`.slice(0, 160)
      : `Watch ${title} Hindi dubbed online on ${SITE_NAME}${epPart}.`;
    const image = media.bannerImage || media.coverImage?.extraLarge || DEFAULT_OG_IMAGE;

    const schemaBlock: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': media.format === 'MOVIE' ? 'Movie' : 'TVSeries',
      name: `${title} (Hindi Dub)`,
      alternateName: title,
      inLanguage: 'hi',
      url: canonical,
      description,
      image,
      genre: media.genres,
    };
    if (media.episodes) schemaBlock.numberOfEpisodes = media.episodes;

    sendHtml(res, 200, {
      title: `${title} Hindi Dub${epPart} — Watch Online | ${SITE_NAME}`,
      description,
      canonical,
      ogImage: image,
      ogImageAlt: `${title} Hindi Dub`,
      jsonLd: [
        schemaBlock,
        buildBreadcrumbJsonLd([
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'Hindi Dub Anime', url: `${SITE_ORIGIN}/hindi` },
          { name: `${title} Hindi Dub`, url: canonical },
        ]),
      ],
      initialHtml: buildAnimePageHtml(media, canonical),
    });
  });
}
