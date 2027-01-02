import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/**
 * Streaming provider for gogoanime.com.by ("AnimeHub").
 *
 * Resolution chain:
 *   AniList title -> search.php -> /anime/{id} (episodesData JSON)
 *     -> streaming.php?ep={s_id}&type={sub|dub}
 *     -> megaplay.buzz/stream/s-2/{s_id}/{type}
 *     -> megaplay.buzz/stream/getSources?id={data-id}
 *     -> AES-256-CBC decrypt -> master.m3u8
 */

const BASE = 'https://gogoanime.com.by';
const MEGAPLAY_BASE = 'https://megaplay.buzz';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Constants embedded in MegaPlay's public player bundle (e1-player.min.js).
const SOURCE_ENC_KEY = 'i?LMTAx0Q6,:}50U';
const SOURCE_ENC_IV = "W0;27ToaUpl_P%'c";
const CDN_TOKEN_SECRET = 'MpCdnT0k3n!9f2K#xQ7vL5mR8wN1pY4s';

const JSON_HEADERS = {
  'User-Agent': UA,
  Accept: 'application/json, text/plain, */*',
};

export type StreamAudio = 'sub' | 'dub';

export type StreamServerId = 'auto' | 'megaplay' | 'megaplay-backup' | 'animehub';
export type ActiveStreamServerId = Exclude<StreamServerId, 'auto'> | 'animetype-hi';

export const STREAM_SERVER_IDS: readonly StreamServerId[] = [
  'auto',
  'megaplay',
  'megaplay-backup',
  'animehub',
];

export function isStreamServerId(value: unknown): value is StreamServerId {
  return typeof value === 'string' && (STREAM_SERVER_IDS as readonly string[]).includes(value);
}

const STREAM_SERVER_LABELS: Record<ActiveStreamServerId, string> = {
  megaplay: 'Anime Type Server 1',
  'megaplay-backup': 'Anime Type Server 2',
  animehub: 'Anime Type Server 3',
  'animetype-hi': 'Anime Type Hindi',
};

export type StreamErrorCode =
  | 'invalid_request'
  | 'not_found'
  | 'episode_not_found'
  | 'episode_unavailable'
  | 'sub_unavailable'
  | 'dub_unavailable'
  | 'stream_unavailable'
  | 'upstream_error';

export class StreamError extends Error {
  code: StreamErrorCode;
  status: number;

  constructor(code: StreamErrorCode, message: string, status = 502) {
    super(message);
    this.name = 'StreamError';
    this.code = code;
    this.status = status;
  }
}

export interface AnilistMatchMeta {
  id: number;
  idMal?: number | null;
  title: { romaji?: string | null; english?: string | null; native?: string | null };
  synonyms?: string[] | null;
  format?: string | null;
  episodes?: number | null;
  seasonYear?: number | null;
  status?: string | null;
}

export interface GogoEpisode {
  number: number;
  title: string;
  jpTitle: string;
  sId: string;
  subSId: string | null;
  dubSId: string | null;
  hasSub: boolean;
  hasDub: boolean;
  filler: boolean;
}

export interface GogoSeries {
  animeId: number;
  gogoId: string;
  title: string;
  confidence: number;
  episodes: GogoEpisode[];
}

export interface StreamTrack {
  file: string;
  label: string;
  kind: string;
  default?: boolean;
  proxiedUrl?: string;
}

export interface ResolvedEpisodeStream {
  animeId: number;
  gogoId: string;
  seriesTitle: string;
  episode: number;
  audio: StreamAudio;
  server: {
    requested: StreamServerId;
    used: ActiveStreamServerId;
    label: string;
  };
  source: {
    url: string;
    type: 'hls' | 'embed';
    label: string;
    audio: StreamAudio;
    updatedAt: number;
  };
  subtitles: StreamTrack[];
  intro: { start: number; end: number } | null;
  outro: { start: number; end: number } | null;
  image: string | null;
}

/** Resolver output before the server-selection metadata is attached. */
type ResolvedEpisodeCore = Omit<ResolvedEpisodeStream, 'server'>;

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const cache = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
const subtitleAllowList = new Map<string, number>();
// Hosts that served a stream URL resolved through the provider. The HLS proxy only fetches from these.
const streamHostAllowList = new Set<string>();

// Stateless HMAC signing so proxied HLS playlists, segments, and subtitles work
// across ephemeral serverless containers (e.g. Vercel) without shared memory.
// In production, set PROXY_SIGN_SECRET to a strong random value (32+ bytes hex).
// Refuse the retired public fallback value by comparing its SHA-256 digest (never stored in plaintext).
const RETIRED_PROXY_SECRET_SHA256 =
  '465caff59726f662a93e3f48e8922c658d50f6abec0b644f0539ca8f198b7ef4';

export function resolveProxySignSecret(rawEnv?: string): string {
  const candidate = (rawEnv ?? process.env.PROXY_SIGN_SECRET ?? process.env.STREAM_PROXY_SECRET ?? '').trim();
  if (candidate) {
    const digest = crypto.createHash('sha256').update(candidate).digest('hex');
    if (digest === RETIRED_PROXY_SECRET_SHA256) {
      throw new Error('PROXY_SIGN_SECRET is set to the retired public fallback value; generate a random secret instead.');
    }
    return candidate;
  }
  console.warn('[security] PROXY_SIGN_SECRET is not set; using ephemeral random per-process secret.');
  return crypto.randomBytes(32).toString('hex');
}

const PROXY_SIGN_SECRET = resolveProxySignSecret();

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function isBlockedIpv4(ip: string): boolean {
  const v = ipv4ToInt(ip);
  if (v === null) return true;
  const o1 = (v >>> 24) & 0xff;
  const o2 = (v >>> 16) & 0xff;
  const o3 = (v >>> 8) & 0xff;

  if (o1 === 0) return true; // 0.0.0.0/8
  if (o1 === 10) return true; // 10.0.0.0/8
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (o1 === 127) return true; // 127.0.0.0/8 (loopback)
  if (o1 === 169 && o2 === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true; // 172.16.0.0/12
  if (o1 === 192 && o2 === 0 && o3 === 0) return true; // 192.0.0.0/24
  if (o1 === 192 && o2 === 0 && o3 === 2) return true; // 192.0.2.0/24
  if (o1 === 192 && o2 === 168) return true; // 192.168.0.0/16
  if (o1 === 198 && (o2 === 18 || o2 === 19)) return true; // 198.18.0.0/15
  if (o1 === 198 && o2 === 51 && o3 === 100) return true; // 198.51.100.0/24
  if (o1 === 203 && o2 === 0 && o3 === 113) return true; // 203.0.113.0/24
  if (o1 >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function expandIpv6(ip: string): number[] | null {
  const clean = ip.toLowerCase().replace(/%.*$/, '');
  const halves = clean.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        const v4 = ipv4ToInt(tok);
        if (v4 === null || i !== tokens.length - 1) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = parseSide(halves[0]);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;

  const right = parseSide(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;

  // :: unspecified
  if (groups.every((g) => g === 0)) return true;
  // ::1 loopback
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true;

  // IPv4-mapped IPv6 ::ffff:a.b.c.d (also catches ::ffff:0:a.b.c.d and hex form)
  const isV4Mapped =
    groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  const isV4Translated =
    groups.slice(0, 4).every((g) => g === 0) && groups[4] === 0xffff && groups[5] === 0;
  if (isV4Mapped || isV4Translated) {
    const g6 = groups[6];
    const g7 = groups[7];
    const mappedV4 = `${(g6 >>> 8) & 0xff}.${g6 & 0xff}.${(g7 >>> 8) & 0xff}.${g7 & 0xff}`;
    return isBlockedIpv4(mappedV4);
  }

  const first = groups[0];
  // fc00::/7 Unique Local (private)
  if ((first & 0xfe00) === 0xfc00) return true;
  // fe80::/10 Link-Local
  if ((first & 0xffc0) === 0xfe80) return true;
  // ff00::/8 Multicast
  if ((first & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedIp(ip: string): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) return isBlockedIpv4(clean);
  if (version === 6) return isBlockedIpv6(clean);
  return true;
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !h ||
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIP(h) !== 0) {
    return isBlockedIp(h);
  }
  return false;
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return !isPrivateOrLocalHost(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Custom DNS lookup invoked by node:http/https right at TCP connect time so
 * DNS rebinding cannot bypass the private/local IP blocklist.
 */
function safeDnsLookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
): void {
  const wantAll = Boolean(options.all);
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) {
      callback(err, '');
      return;
    }
    if (!Array.isArray(addresses) || addresses.length === 0) {
      callback(new Error(`DNS returned no addresses for ${hostname}`) as NodeJS.ErrnoException, '');
      return;
    }
    for (const entry of addresses) {
      if (isBlockedIp(entry.address)) {
        const blockedErr = new Error(
          `Blocked private or reserved IP address for ${hostname}`
        ) as NodeJS.ErrnoException;
        blockedErr.code = 'ESSRFBLOCKED';
        callback(blockedErr, '');
        return;
      }
    }
    if (wantAll) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  });
}

const MAX_PROXY_REDIRECTS = 3;

interface SafeFetchResult {
  status: number;
  ok: boolean;
  finalUrl: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function requestOnceWithSafeDns(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<SafeFetchResult> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      reject(new StreamError('invalid_request', 'Invalid proxy URL', 403));
      return;
    }
    if (!isSafeExternalUrl(url)) {
      reject(new StreamError('invalid_request', 'Blocked unsafe proxy URL', 403));
      return;
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      parsed,
      {
        method: 'GET',
        headers,
        lookup: safeDnsLookup,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const status = res.statusCode || 0;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            finalUrl: url,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', reject);
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream request timed out after ${timeoutMs}ms`));
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ESSRFBLOCKED') {
        reject(new StreamError('invalid_request', 'Blocked private or reserved destination IP', 403));
        return;
      }
      reject(err);
    });
    req.end();
  });
}

/**
 * Fetches a proxy URL with `redirect: 'manual'` semantics, validating every
 * redirect hop (up to MAX_PROXY_REDIRECTS) against both the IP/DNS rules and
 * the caller's hop validator.
 */
async function safeFetchWithRedirects(
  initialUrl: string,
  opts: {
    headers: Record<string, string>;
    timeoutMs: number;
    validateHop: (hopUrl: string, isInitial: boolean) => boolean;
  }
): Promise<SafeFetchResult> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_PROXY_REDIRECTS; hop++) {
    if (!isSafeExternalUrl(currentUrl)) {
      throw new StreamError('invalid_request', 'Blocked unsafe proxy URL', 403);
    }
    if (!opts.validateHop(currentUrl, hop === 0)) {
      throw new StreamError('invalid_request', 'Proxy URL is not in the allowlist', 403);
    }
    const res = await requestOnceWithSafeDns(currentUrl, opts.headers, opts.timeoutMs);
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      if (hop >= MAX_PROXY_REDIRECTS) {
        throw new StreamError('upstream_error', 'Too many redirects from upstream', 502);
      }
      const nextLocation = Array.isArray(res.headers.location)
        ? res.headers.location[0]
        : res.headers.location;
      try {
        currentUrl = new URL(nextLocation, currentUrl).toString();
      } catch {
        throw new StreamError('invalid_request', 'Invalid redirect URL from upstream', 403);
      }
      continue;
    }
    return res;
  }
  throw new StreamError('upstream_error', 'Too many redirects from upstream', 502);
}

function computeProxySignature(url: string, exp: number): string {
  return crypto
    .createHmac('sha256', PROXY_SIGN_SECRET)
    .update(`${url}|${exp}`)
    .digest('base64url');
}

function verifyProxySignature(url: string, expRaw?: string, sig?: string): boolean {
  if (!expRaw || !sig) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  } catch {
    return false;
  }
  const expected = computeProxySignature(url, exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function proxiedSubtitleUrlServer(url: string): string {
  const exp = Date.now() + 2 * 60 * 60 * 1000;
  const sig = computeProxySignature(url, exp);
  return `/api/stream/subtitle?url=${encodeURIComponent(url)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
}

function cacheGet<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

function cacheSet(key: string, data: unknown, ttlMs: number): void {
  if (cache.size > 500) {
    const now = Date.now();
    for (const [k, v] of cache) {
      if (now > v.expiresAt) cache.delete(k);
    }
    if (cache.size > 500) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

async function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const cached = cacheGet<T>(key);
  if (cached) return cached;
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const promise = fn().finally(() => inflight.delete(key));
  inflight.set(key, promise as Promise<unknown>);
  return promise;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

interface HttpResult {
  status: number;
  ok: boolean;
  text: string;
}

async function httpGet(
  url: string,
  opts: { referer?: string; headers?: Record<string, string>; timeoutMs?: number } = {}
): Promise<HttpResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(opts.referer ? { Referer: opts.referer } : {}),
        ...(opts.headers || {}),
      },
    });
    const text = await res.text();
    return { status: res.status, ok: res.ok, text };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'network failure';
    throw new StreamError('upstream_error', `Request failed (${reason})`, 502);
  } finally {
    clearTimeout(timeout);
  }
}

function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => safeFromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function safeFromCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

function stripTags(input: string): string {
  return decodeEntities(input.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Search + anime page parsing
// ---------------------------------------------------------------------------

export interface GogoSearchResult {
  id: string;
  title: string;
  meta: string;
  subCount: number | null;
  dubCount: number | null;
}

export function parseSearchResults(html: string): GogoSearchResult[] {
  const results: GogoSearchResult[] = [];
  const seen = new Set<string>();
  const articleRe = /<article\b[^>]*class="[^"]*show-card[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
  let match: RegExpExecArray | null;
  while ((match = articleRe.exec(html)) !== null) {
    const block = match[1];
    const idMatch = block.match(/\/anime\/(\d+)/);
    if (!idMatch) continue;
    const titleMatch =
      block.match(/class="show-card__title"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/) ||
      block.match(/<img[^>]*alt="([^"]*)"/);
    const metaMatch = block.match(/class="show-card__meta"[^>]*>([\s\S]*?)<\/p>/);
    const subMatch = block.match(/(\d+)\s*sub\b/i);
    const dubMatch = block.match(/(\d+)\s*dub\b/i);
    const id = idMatch[1];
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({
      id,
      title: stripTags(titleMatch?.[1] || ''),
      meta: stripTags(metaMatch?.[1] || ''),
      subCount: subMatch ? Number(subMatch[1]) : null,
      dubCount: dubMatch ? Number(dubMatch[1]) : null,
    });
  }
  return results;
}

async function searchGogo(keyword: string): Promise<GogoSearchResult[]> {
  const url = `${BASE}/search.php?keyword=${encodeURIComponent(keyword)}`;
  const res = await httpGet(url, { referer: `${BASE}/` });
  if (!res.ok) {
    throw new StreamError('upstream_error', `Provider search failed (${res.status})`, 502);
  }
  return parseSearchResults(res.text);
}

interface RawGogoEpisode {
  title?: string;
  chapter_number?: string | number;
  id?: string;
  s_id?: string | number;
  is_filler?: number | string;
  jp_title?: string;
  has_sub?: number | string;
  has_dub?: number | string;
}

export function parseEpisodesFromAnimeHtml(html: string): {
  title: string | null;
  episodes: GogoEpisode[];
} {
  const titleMatch =
    html.match(/class="detail-main__title"[^>]*>([\s\S]*?)<\/h1>/) ||
    html.match(/<title>([\s\S]*?)\s*[-–|]\s*AnimeHub<\/title>/);
  const title = titleMatch ? stripTags(titleMatch[1]) : null;

  const dataMatch = html.match(/episodesData\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!dataMatch) {
    return { title, episodes: [] };
  }

  let raw: RawGogoEpisode[];
  try {
    raw = JSON.parse(dataMatch[1]) as RawGogoEpisode[];
  } catch {
    return { title, episodes: [] };
  }
  if (!Array.isArray(raw)) return { title, episodes: [] };

  const byNumber = new Map<number, GogoEpisode>();
  raw.forEach((item) => {
    const number = Number(item.chapter_number);
    if (!Number.isFinite(number)) return;
    const sId = String(item.s_id ?? '').trim();
    if (!sId) return;
    const hasSub = Number(item.has_sub) === 1;
    const hasDub = Number(item.has_dub) === 1;
    const filler = Number(item.is_filler) === 1;
    const titleText = decodeEntities(String(item.title ?? '')).trim() || `Episode ${number}`;
    const jpTitle = decodeEntities(String(item.jp_title ?? '')).trim();
    const existing = byNumber.get(number);
    if (existing) {
      // Some shows list sub/dub variants as separate rows: merge availability and keep per-audio s_ids.
      existing.hasSub = existing.hasSub || hasSub;
      existing.hasDub = existing.hasDub || hasDub;
      existing.filler = existing.filler && filler;
      if (hasSub && !existing.subSId) existing.subSId = sId;
      if (hasDub && !existing.dubSId) existing.dubSId = sId;
      if (!existing.subSId && !existing.dubSId) existing.subSId = sId;
      if (existing.title.startsWith('Episode ') && !titleText.startsWith('Episode ')) {
        existing.title = titleText;
      }
      if (!existing.jpTitle && jpTitle) existing.jpTitle = jpTitle;
      return;
    }
    byNumber.set(number, {
      number,
      title: titleText,
      jpTitle: jpTitle || `Episode ${number}`,
      sId,
      subSId: hasSub ? sId : null,
      dubSId: hasDub ? sId : null,
      hasSub,
      hasDub,
      filler,
    });
  });

  const episodes = [...byNumber.values()]
    .map((ep) => ({
      ...ep,
      subSId: ep.subSId || ep.sId,
      dubSId: ep.dubSId || (ep.hasDub ? ep.sId : null),
    }))
    .sort((a, b) => a.number - b.number);
  return { title, episodes };
}

async function fetchGogoSeriesPage(
  gogoId: string
): Promise<{ title: string | null; episodes: GogoEpisode[] }> {
  const res = await httpGet(`${BASE}/anime/${encodeURIComponent(gogoId)}`, {
    referer: `${BASE}/`,
  });
  if (res.status === 404) {
    throw new StreamError('not_found', 'Anime page was not found on the streaming provider', 404);
  }
  if (!res.ok) {
    throw new StreamError('upstream_error', `Provider page failed (${res.status})`, 502);
  }
  return parseEpisodesFromAnimeHtml(res.text);
}

// ---------------------------------------------------------------------------
// Title matching: AniList entry -> gogoanime.com.by anime page
// ---------------------------------------------------------------------------

const SPECIAL_RE = /\b(ova|oad|special|specials|movie|film|gekijouban|recap|compilation|picture drama|mini anime|chronicle|memories|sports festival|battle festival)\b/i;

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeTitle(value: string): string {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    // Drop possessives before apostrophe stripping so "Suzume's" normalizes to "suzume".
    .replace(/['’`]s\b/g, '')
    .replace(/['’`]/g, '')
    .replace(/\bvs\.?\b/g, 'versus')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(normalized: string): string[] {
  return normalized.split(' ').filter(Boolean);
}

function tokenDice(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let common = 0;
  for (const t of setA) if (setB.has(t)) common += 1;
  return (2 * common) / (setA.size + setB.size);
}

function trigramDice(a: string, b: string): number {
  const pad = (s: string) => ` ${s.replace(/\s+/g, ' ')} `;
  const grams = (s: string) => {
    const out = new Map<string, number>();
    const p = pad(s);
    for (let i = 0; i < p.length - 2; i += 1) {
      const g = p.slice(i, i + 3);
      out.set(g, (out.get(g) || 0) + 1);
    }
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let overlap = 0;
  let totalA = 0;
  let totalB = 0;
  for (const n of ga.values()) totalA += n;
  for (const n of gb.values()) totalB += n;
  for (const [g, n] of ga) {
    const m = gb.get(g);
    if (m) overlap += Math.min(n, m);
  }
  return (2 * overlap) / (totalA + totalB);
}

function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;
  if (Math.abs(m - n) > Math.max(m, n) * 0.6) return 0;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** Extracts season / part / cour numbers, e.g. "Season 2", "2nd Season", "Part 2", "S3", trailing " 2". */
export function extractSeasonMarkers(title: string): number[] {
  const normalized = normalizeTitle(title);
  const markers = new Set<number>();
  const wordPatterns: RegExp[] = [
    /\bseason\s*(\d{1,2})\b/g,
    /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/g,
    /\bpart\s*(\d{1,2})\b/g,
    /\bcour\s*(\d{1,2})\b/g,
    /\bs(\d{1,2})\b/g,
  ];
  for (const re of wordPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(normalized)) !== null) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 20) markers.add(n);
    }
  }
  // "My Hero Academia 2" / "Spy x Family 2" style trailing number.
  const trailing = normalized.match(/\s(\d{1,2})$/);
  if (trailing) {
    const n = Number(trailing[1]);
    if (n >= 2 && n <= 20) markers.add(n);
  }
  if (/\bfinal season\b/.test(normalized)) markers.add(99);
  return [...markers].sort((a, b) => a - b);
}

function stripSeasonMarkers(title: string): string {
  return normalizeTitle(title)
    .replace(/\bseason\s*\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/g, ' ')
    .replace(/\bpart\s*\d{1,2}\b/g, ' ')
    .replace(/\bcour\s*\d{1,2}\b/g, ' ')
    .replace(/\bs\d{1,2}\b/g, ' ')
    .replace(/\bfinal season\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleSimiliarity(alias: string, candidate: string): number {
  const a = normalizeTitle(alias);
  const b = normalizeTitle(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  // Compare without season markers as well: "My Hero Academia 2nd Season" vs "My Hero Academia 2"
  const aBase = stripSeasonMarkers(alias);
  const bBase = stripSeasonMarkers(candidate);
  const aTokens = tokenize(a);
  const bTokens = tokenize(b);
  const aBaseTokens = tokenize(aBase);
  const bBaseTokens = tokenize(bBase);

  const scorePair = (aT: string[], bT: string[], aStr: string, bStr: string): number => {
    if (!aStr || !bStr) return 0;
    if (aStr === bStr) return 0.97;
    let score = 0.55 * tokenDice(aT, bT) + 0.3 * trigramDice(aStr, bStr) + 0.15 * levenshteinRatio(aStr, bStr);
    const shorter = aStr.length <= bStr.length ? aStr : bStr;
    const longer = aStr.length <= bStr.length ? bStr : aStr;
    const shorterTokens = aStr.length <= bStr.length ? aT : bT;
    const longerTokens = aStr.length <= bStr.length ? bT : aT;
    const allShortInLong = shorterTokens.length > 0 && shorterTokens.every((t) => longerTokens.includes(t));
    if (allShortInLong && shorter.length >= 4 && longer.startsWith(shorter)) {
      score = Math.max(score, 0.8 + 0.15 * (shorter.length / longer.length));
    }
    return score;
  };

  const fullScore = scorePair(aTokens, bTokens, a, b);
  const baseScore = scorePair(aBaseTokens, bBaseTokens, aBase, bBase);
  return Math.max(fullScore, baseScore * 0.99);
}

function parseYear(meta: string): number | null {
  const m = meta.match(/\b(19[5-9]\d|20[0-4]\d)\b/);
  return m ? Number(m[1]) : null;
}

interface ScoredCandidate {
  result: GogoSearchResult;
  score: number;
}

function scoreCandidate(meta: AnilistMatchMeta, result: GogoSearchResult, aliasList: string[]): number {
  const candNorm = normalizeTitle(result.title);
  const candSeason = extractSeasonMarkers(result.title);
  const candHasSpecial = SPECIAL_RE.test(result.title) || SPECIAL_RE.test(candNorm);
  const metaText = `${meta.title.english || ''} ${meta.title.romaji || ''} ${(meta.synonyms || []).join(' ')}`;
  const metaHasSpecial = SPECIAL_RE.test(metaText) || meta.format === 'MOVIE' || meta.format === 'OVA' || meta.format === 'SPECIAL';
  const isMovieFormat = meta.format === 'MOVIE';
  const candLooksMovie = /\b(movie|film|gekijouban|the movie)\b/i.test(result.title);

  let bestSim = 0;
  for (const alias of aliasList) {
    if (!alias) continue;
    const sim = titleSimiliarity(alias, result.title);
    // Season signature alignment: compare markers for this alias/candidate pair.
    const aliasSeason = extractSeasonMarkers(alias);
    let adjusted = sim;
    if (aliasSeason.join(',') !== candSeason.join(',')) {
      const bothEmpty = aliasSeason.length === 0 && candSeason.length === 0;
      if (!bothEmpty) {
        // Allow "Season 1" spelled out on one side but not the other.
        const aliasIsFirst = aliasSeason.length === 0 || (aliasSeason.length === 1 && aliasSeason[0] === 1);
        const candIsFirst = candSeason.length === 0 || (candSeason.length === 1 && candSeason[0] === 1);
        if (aliasIsFirst && candIsFirst) {
          adjusted = sim * 0.97;
        } else {
          adjusted = sim - 0.32;
        }
      }
    }
    if (adjusted > bestSim) {
      bestSim = adjusted;
    }
  }

  let score = bestSim;

  // Special-format penalties/bonuses.
  if (!metaHasSpecial && candHasSpecial) score -= 0.3;
  if (metaHasSpecial && !candHasSpecial && isMovieFormat) score -= 0.12;
  if (isMovieFormat && candLooksMovie) score += 0.08;

  // Year alignment.
  const candYear = parseYear(result.meta);
  if (meta.seasonYear && candYear) {
    const diff = Math.abs(meta.seasonYear - candYear);
    if (diff === 0) score += 0.08;
    else if (diff === 1) score += 0.04;
    else if (diff >= 3) score -= 0.1;
  }

  // Episode-count sanity check (only for finished shows where AniList count is reliable).
  if (typeof meta.episodes === 'number' && meta.episodes > 0 && result.subCount) {
    const diff = Math.abs(meta.episodes - result.subCount);
    if (diff === 0) score += 0.06;
    else if (diff <= 1) score += 0.03;
    else if (diff <= 2) score += 0.01;
    else if (diff >= Math.max(4, meta.episodes * 0.5) && meta.status === 'FINISHED') score -= 0.08;
  }

  // Prefer shorter, more exact titles when everything else ties ("Naruto" over "Naruto x UT").
  score -= Math.min(0.04, Math.max(0, tokenize(candNorm).length - tokenize(normalizeTitle(aliasList[0] || '')).length) * 0.008);
  return score;
}

const MIN_MATCH_SCORE = 0.52;

async function matchGogoSeries(meta: AnilistMatchMeta): Promise<{ gogoId: string; title: string; confidence: number }> {
  const aliases = [
    meta.title.english,
    meta.title.romaji,
    ...(meta.synonyms || []),
    meta.title.native,
  ].filter((t): t is string => typeof t === 'string' && t.trim().length > 0);

  const seenAliases = new Set<string>();
  const aliasList = aliases.filter((a) => {
    const key = a.trim().toLowerCase();
    if (seenAliases.has(key)) return false;
    seenAliases.add(key);
    return true;
  });

  const queries: string[] = [];
  for (const alias of aliasList) {
    const clean = alias.replace(/[^\p{L}\p{N}\s:!'\-]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (clean) queries.push(clean);
    // Also try the part before a colon (many gogo entries drop subtitles).
    const beforeColon = clean.split(':')[0].trim();
    if (beforeColon && beforeColon.length >= 4 && beforeColon !== clean) queries.push(beforeColon);
    if (queries.length >= 6) break;
  }

  const uniqueQueries = [...new Set(queries)].slice(0, 6);
  let best: ScoredCandidate | null = null;
  const tried = new Set<string>();

  for (const query of uniqueQueries) {
    let results: GogoSearchResult[];
    try {
      results = await searchGogo(query);
    } catch {
      continue;
    }
    for (const result of results) {
      if (tried.has(result.id)) continue;
      tried.add(result.id);
      const score = scoreCandidate(meta, result, aliasList);
      if (!best || score > best.score) best = { result, score };
    }
    if (best && best.score >= 0.93) break;
    if (best && best.score >= 0.8 && query !== uniqueQueries[0]) break;
  }

  if (!best || best.score < MIN_MATCH_SCORE) {
    throw new StreamError(
      'not_found',
      `Could not find a matching title on the streaming provider${
        best ? ` (best candidate: "${best.result.title}", confidence ${Math.round(best.score * 100)}%)` : ''
      }`,
      404
    );
  }

  return { gogoId: best.result.id, title: best.result.title, confidence: Math.round(best.score * 1000) / 1000 };
}

// ---------------------------------------------------------------------------
// Series resolution (AniList -> gogo series + episodes)
// ---------------------------------------------------------------------------

const MAPPING_TTL_MS = 12 * 60 * 60 * 1000;
const SERIES_TTL_MS = 10 * 60 * 1000;

export async function resolveSeries(meta: AnilistMatchMeta): Promise<GogoSeries> {
  const cacheKey = `series:${meta.id}`;
  return dedupe(cacheKey, async () => {
    const mappingKey = `mapping:${meta.id}`;
    let mapping = cacheGet<{ gogoId: string; title: string; confidence: number }>(mappingKey);
    if (!mapping) {
      mapping = await matchGogoSeries(meta);
      cacheSet(mappingKey, mapping, MAPPING_TTL_MS);
    }
    const page = await fetchGogoSeriesPage(mapping.gogoId);
    const series: GogoSeries = {
      animeId: meta.id,
      gogoId: mapping.gogoId,
      title: page.title || mapping.title,
      confidence: mapping.confidence,
      episodes: page.episodes,
    };
    cacheSet(cacheKey, series, SERIES_TTL_MS);
    return series;
  });
}

// ---------------------------------------------------------------------------
// Stream resolution (episode -> master.m3u8)
// ---------------------------------------------------------------------------

function padKeyBytes(value: string, length: number): Buffer {
  const out = Buffer.alloc(length);
  Buffer.from(value, 'utf8').copy(out, 0, 0, Math.min(length, Buffer.byteLength(value, 'utf8')));
  return out;
}

export function decryptSourcesPayload(enc: string): Record<string, unknown> {
  const b64 = enc.replace(/-/g, '+').replace(/_/g, '/');
  const data = Buffer.from(b64, 'base64');
  const decipher = crypto.createDecipheriv(
    'aes-256-cbc',
    padKeyBytes(SOURCE_ENC_KEY, 32),
    padKeyBytes(SOURCE_ENC_IV, 16)
  );
  const decoded = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  return JSON.parse(decoded) as Record<string, unknown>;
}

function b64Url(input: Buffer): string {
  return input.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function extractCdnPathKey(url: string): string | null {
  const m = String(url).match(/\/([a-f0-9]{32})\/([a-f0-9]{32})\//i);
  return m ? `${m[1].toLowerCase()}/${m[2].toLowerCase()}` : null;
}

function createCdnToken(pathKey: string): string {
  const exp = Math.floor(Date.now() / 1000) + 90;
  const payload = `${exp}|${pathKey}`;
  const sig = crypto.createHmac('sha256', CDN_TOKEN_SECRET).update(payload).digest();
  return `${b64Url(Buffer.from(payload, 'utf8'))}.${b64Url(sig)}`;
}

function withCdnToken(url: string): string {
  const pathKey = extractCdnPathKey(url);
  if (!pathKey) return url;
  const token = createCdnToken(pathKey);
  try {
    // Replace any previous (possibly expired) token instead of appending a duplicate.
    const parsed = new URL(url);
    parsed.searchParams.set('token', token);
    return parsed.toString();
  } catch {
    return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  }
}

function withAudioType(url: string, audio: StreamAudio): string {
  if (audio !== 'sub' && audio !== 'dub') return url;
  if (!/\/master\.m3u8(?:\?|$)/i.test(url)) return url;
  if (/[?&]t=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}t=${audio}`;
}

function extractIframeSrc(html: string): string | null {
  const tagMatch = html.match(/<iframe\b[^>]*id="gogo-player-frame"[^>]*>/i) || html.match(/<iframe\b[^>]*src="[^"]*"[^>]*>/i);
  if (!tagMatch) return null;
  const src = tagMatch[0].match(/\bsrc="([^"]+)"/i)?.[1];
  return src ? decodeEntities(src) : null;
}

function extractMegaPlayerData(html: string): { dataId: string | null; title: string | null; error: boolean } {
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim() || null;
  const playerTag = html.match(/<div[^>]*\bid="megaplay-player"[^>]*>/i)?.[0] || '';
  const dataId = playerTag.match(/\bdata-id="([^"]+)"/i)?.[1] || null;
  const looksLikeError =
    /<title>\s*Error\b/i.test(html) || /id="megaplay-player"/i.test(html) === false || !dataId;
  return { dataId, title, error: looksLikeError };
}

function normalizeTracks(raw: unknown): StreamTrack[] {
  if (!Array.isArray(raw)) return [];
  const tracks: StreamTrack[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const file = typeof t.file === 'string' ? t.file : '';
    if (!file) continue;
    const kind = typeof t.kind === 'string' ? t.kind : '';
    // Thumbnail storyboards are not subtitles; drop them from the subtitle track list.
    if (/thumbnail|sprite|image/i.test(kind) || /\/preview\/thumbnails\./i.test(file)) continue;
    if (!/caption|subtitle/i.test(kind) && !/\.(vtt|ass|srt)(\?|$)/i.test(file)) continue;
    tracks.push({
      file,
      label: typeof t.label === 'string' ? t.label : 'English',
      kind: kind || 'captions',
      default: Boolean(t.default),
    });
  }
  return tracks;
}

function registerSubtitleUrls(tracks: StreamTrack[]): void {
  const now = Date.now();
  for (const track of tracks) {
    if (/caption|subtitle|\.(vtt|ass|srt)(\?|$)/i.test(`${track.kind} ${track.file}`)) {
      subtitleAllowList.set(track.file, now + 30 * 60 * 1000);
    }
  }
  if (subtitleAllowList.size > 300) {
    for (const [url, exp] of subtitleAllowList) {
      if (now > exp) subtitleAllowList.delete(url);
    }
  }
}

async function resolveMegaPlayStream(
  iframeUrl: string,
  audio: StreamAudio,
  opts: { cdnParam?: 'tcdn' | 'bcdn'; knownDataId?: string } = {}
): Promise<{
  file: string;
  tracks: StreamTrack[];
  intro: { start: number; end: number } | null;
  outro: { start: number; end: number } | null;
  image: string | null;
}> {
  let dataId = opts.knownDataId || '';
  if (!dataId) {
    const megaPage = await httpGet(iframeUrl, { referer: `${MEGAPLAY_BASE}/` });
    if (!megaPage.ok) {
      throw new StreamError('stream_unavailable', `Player page failed (${megaPage.status})`, 502);
    }
    const parsed = extractMegaPlayerData(megaPage.text);
    if (parsed.error || !parsed.dataId) {
      if (audio === 'dub') {
        throw new StreamError('dub_unavailable', 'Dub audio is not available for this episode', 404);
      }
      throw new StreamError('stream_unavailable', 'This episode has no playable stream yet', 404);
    }
    dataId = parsed.dataId;
  }

  // `s=tcdn` is MegaPlay's primary CDN and `s=bcdn` its backup CDN.
  const cdnQuery = opts.cdnParam ? `&s=${encodeURIComponent(opts.cdnParam)}` : '';
  const apiUrl = `${MEGAPLAY_BASE}/stream/getSources?id=${encodeURIComponent(dataId)}&platform=OTHER&st=other${cdnQuery}`;
  const apiRes = await httpGet(apiUrl, {
    referer: iframeUrl,
    headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/plain, */*' },
  });
  if (!apiRes.ok) {
    if (apiRes.status === 404 && audio === 'dub') {
      throw new StreamError('dub_unavailable', 'Dub audio is not available for this episode', 404);
    }
    throw new StreamError('stream_unavailable', `Source API failed (${apiRes.status})`, 502);
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(apiRes.text) as Record<string, unknown>;
  } catch {
    throw new StreamError('stream_unavailable', 'Source API returned an invalid response', 502);
  }

  if (payload.error || (!payload.enc && !payload.sources)) {
    const message =
      typeof payload.message === 'string'
        ? payload.message
        : typeof payload.error === 'string'
        ? payload.error
        : 'Stream sources are unavailable';
    if (audio === 'dub') {
      throw new StreamError('dub_unavailable', message, 404);
    }
    throw new StreamError('stream_unavailable', message, 404);
  }

  let file: string | null = null;
  let extraTracks: unknown = payload.tracks;
  if (typeof payload.enc === 'string' && payload.enc) {
    let decrypted: Record<string, unknown>;
    try {
      decrypted = decryptSourcesPayload(payload.enc);
    } catch {
      throw new StreamError('stream_unavailable', 'Unable to decode stream sources', 502);
    }
    if (typeof decrypted.file === 'string') file = decrypted.file;
    if (Array.isArray(decrypted.tracks) && !Array.isArray(extraTracks)) extraTracks = decrypted.tracks;
    if (typeof decrypted.tracks === 'object' && decrypted.tracks && !Array.isArray(extraTracks)) {
      extraTracks = (decrypted.tracks as { file?: string }).file ? [decrypted.tracks] : extraTracks;
    }
  }
  if (!file && payload.sources) {
    const sources = payload.sources;
    if (Array.isArray(sources) && sources.length > 0) {
      const first = sources[0] as Record<string, unknown>;
      if (typeof first.file === 'string') file = first.file;
    } else if (typeof sources === 'object') {
      const first = sources as Record<string, unknown>;
      if (typeof first.file === 'string') file = first.file;
    }
  }
  if (!file) {
    throw new StreamError('stream_unavailable', 'No playable file was returned by the provider', 502);
  }

  return {
    file,
    tracks: normalizeTracks(extraTracks),
    intro: normalizeMarker(payload.intro),
    outro: normalizeMarker(payload.outro),
    image: typeof payload.image === 'string' ? payload.image : null,
  };
}

function normalizeMarker(raw: unknown): { start: number; end: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const start = Number(m.start);
  const end = Number(m.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

async function probeStreamUrl(url: string, referer: string): Promise<boolean> {
  try {
    const res = await httpGet(url, { referer, timeoutMs: 9000, headers: { Accept: '*/*' } });
    return res.ok && res.text.includes('#EXTM3U');
  } catch {
    return false;
  }
}

// The CDN works without a token today, but the official player signs requests too.
// Probe first; only attach a short-lived signed token when the plain URL is rejected.
async function preparePlayableStreamUrl(file: string, audio: StreamAudio): Promise<string> {
  const fileWithAudio = withAudioType(file, audio);
  let finalUrl = fileWithAudio;
  const plainOk = await probeStreamUrl(fileWithAudio, `${MEGAPLAY_BASE}/`);
  if (!plainOk) {
    const tokenUrl = withCdnToken(fileWithAudio);
    const tokenOk = await probeStreamUrl(tokenUrl, `${MEGAPLAY_BASE}/`);
    if (tokenOk) {
      finalUrl = tokenUrl;
    }
  }
  return finalUrl;
}

function metaDisplayTitle(meta: AnilistMatchMeta): string {
  return meta.title.english || meta.title.romaji || meta.title.native || `Anime ${meta.id}`;
}

// ---------------------------------------------------------------------------
// Direct MegaPlay resolution (no gogoanime mapping required)
//   /stream/ani/{anilistId}/{episode}/{audio}
//   /stream/mal/{malId}/{episode}/{audio}   (fallback when the AniList id misses)
// ---------------------------------------------------------------------------

type MegaPlayEmbedKind = 'ani' | 'mal';
type MegaPlayCdn = 'tcdn' | 'bcdn';

function megaPlayPageUrl(
  kind: MegaPlayEmbedKind,
  id: number,
  episode: number,
  audio: StreamAudio
): string {
  return `${MEGAPLAY_BASE}/stream/${kind}/${id}/${episode}/${audio}`;
}

async function resolveMegaPlayDirectEmbed(
  meta: AnilistMatchMeta,
  episode: number,
  audio: StreamAudio
): Promise<{ via: MegaPlayEmbedKind; pageUrl: string; dataId: string }> {
  const candidates: { via: MegaPlayEmbedKind; id: number }[] = [{ via: 'ani', id: meta.id }];
  const malId = meta.idMal;
  // AniList and MAL ids are separate namespaces even when the numbers match
  // (e.g. Hunter x Hunter 2011: both are 11061), so always try the MAL route too.
  if (typeof malId === 'number' && Number.isInteger(malId) && malId > 0) {
    candidates.push({ via: 'mal', id: malId });
  }

  let firstError: StreamError | null = null;
  for (const candidate of candidates) {
    const pageUrl = megaPlayPageUrl(candidate.via, candidate.id, episode, audio);
    try {
      const page = await httpGet(pageUrl, { referer: `${MEGAPLAY_BASE}/` });
      if (!page.ok) {
        throw new StreamError('stream_unavailable', `Player page failed (${page.status})`, 502);
      }
      const parsed = extractMegaPlayerData(page.text);
      if (parsed.error || !parsed.dataId) {
        if (audio === 'dub') {
          throw new StreamError('dub_unavailable', 'Dub audio is not available for this episode', 404);
        }
        throw new StreamError('stream_unavailable', 'This episode has no playable stream yet', 404);
      }
      return { via: candidate.via, pageUrl, dataId: parsed.dataId };
    } catch (err) {
      if (!(err instanceof StreamError)) throw err;
      if (!firstError) firstError = err;
    }
  }
  throw firstError ?? new StreamError('stream_unavailable', 'This episode has no playable stream yet', 404);
}

async function resolveMegaPlayDirectCore(
  meta: AnilistMatchMeta,
  embed: { via: MegaPlayEmbedKind; pageUrl: string; dataId: string },
  episode: number,
  audio: StreamAudio,
  cdnParam: MegaPlayCdn,
  serverUsed: ActiveStreamServerId
): Promise<ResolvedEpisodeCore> {
  // Reuse the page's data-id and only ask getSources for the chosen CDN.
  const stream = await resolveMegaPlayStream(embed.pageUrl, audio, {
    cdnParam,
    knownDataId: embed.dataId,
  });
  const finalUrl = await preparePlayableStreamUrl(stream.file, audio);
  registerSubtitleUrls(stream.tracks);
  registerStreamUrl(finalUrl);

  return {
    animeId: meta.id,
    gogoId: `megaplay:${embed.via}:${embed.via === 'ani' ? meta.id : meta.idMal}`,
    seriesTitle: metaDisplayTitle(meta),
    episode,
    audio,
    source: {
      url: proxiedHlsUrl(finalUrl),
      type: 'hls',
      label: `${STREAM_SERVER_LABELS[serverUsed]} · ${audio.toUpperCase()}`,
      audio,
      updatedAt: Date.now(),
    },
    subtitles: stream.tracks.map((t) => ({
      ...t,
      proxiedUrl: proxiedSubtitleUrlServer(t.file),
    })),
    intro: stream.intro,
    outro: stream.outro,
    image: stream.image,
  };
}

function attachServerInfo(
  core: ResolvedEpisodeCore,
  requested: StreamServerId,
  used: ActiveStreamServerId
): ResolvedEpisodeStream {
  return {
    ...core,
    server: { requested, used, label: STREAM_SERVER_LABELS[used] },
  };
}

const STREAM_ERROR_RANK: Record<StreamErrorCode, number> = {
  invalid_request: 0,
  dub_unavailable: 1,
  sub_unavailable: 1,
  episode_unavailable: 2,
  episode_not_found: 2,
  not_found: 3,
  stream_unavailable: 4,
  upstream_error: 5,
};

function pickPreferredStreamError(errors: StreamError[]): StreamError {
  let best = errors[errors.length - 1];
  for (const err of errors) {
    if (STREAM_ERROR_RANK[err.code] < STREAM_ERROR_RANK[best.code]) best = err;
  }
  return best;
}

async function resolveEpisodeViaAnimeHub(
  meta: AnilistMatchMeta,
  episode: number,
  audio: StreamAudio
): Promise<ResolvedEpisodeCore> {
  const series = await resolveSeries(meta);
  const ep = series.episodes.find((e) => e.number === episode);
  if (!ep) {
    throw new StreamError(
      'episode_not_found',
      `Episode ${episode} was not found on the streaming provider for "${series.title}"`,
      404
    );
  }
  if (!ep.hasSub && !ep.hasDub) {
    throw new StreamError('episode_unavailable', `Episode ${episode} is not available yet`, 404);
  }
  if (audio === 'dub' && (!ep.hasDub || !ep.dubSId)) {
    throw new StreamError('dub_unavailable', `Episode ${episode} does not have a dub`, 404);
  }
  if (audio === 'sub' && (!ep.hasSub || !ep.subSId)) {
    throw new StreamError('sub_unavailable', `Episode ${episode} does not have a sub`, 404);
  }
  const sId = audio === 'dub' ? ep.dubSId : ep.subSId;
  if (!sId) {
    throw new StreamError('episode_unavailable', `Episode ${episode} has no stream id`, 404);
  }

  const streamPageUrl = `${BASE}/streaming.php?ep=${encodeURIComponent(sId)}&type=${audio}`;
  const streamRes = await httpGet(streamPageUrl, { referer: `${BASE}/anime/${series.gogoId}` });
  if (!streamRes.ok) {
    throw new StreamError('stream_unavailable', `Episode page failed (${streamRes.status})`, 502);
  }
  const iframeUrl = extractIframeSrc(streamRes.text);
  if (!iframeUrl) {
    if (audio === 'dub') {
      throw new StreamError('dub_unavailable', `Episode ${episode} dub is not available`, 404);
    }
    throw new StreamError('stream_unavailable', 'The provider did not return a player embed', 502);
  }

  let host = '';
  try {
    host = new URL(iframeUrl).hostname.toLowerCase();
  } catch {
    throw new StreamError('stream_unavailable', 'The provider returned an invalid player embed', 502);
  }

  // Unexpected embed host: hand the iframe URL back so the player can still render it.
  if (!/(^|\.)megaplay\.(buzz|store|online|site|xyz|club|top)$/.test(host)) {
    return {
      animeId: meta.id,
      gogoId: series.gogoId,
      seriesTitle: series.title,
      episode,
      audio,
      source: {
        url: iframeUrl,
        type: 'embed',
        label: `${STREAM_SERVER_LABELS.animehub} · ${audio.toUpperCase()}`,
        audio,
        updatedAt: Date.now(),
      },
      subtitles: [],
      intro: null,
      outro: null,
      image: null,
    };
  }

  const stream = await resolveMegaPlayStream(iframeUrl, audio);
  const finalUrl = await preparePlayableStreamUrl(stream.file, audio);
  registerSubtitleUrls(stream.tracks);
  registerStreamUrl(finalUrl);

  return {
    animeId: meta.id,
    gogoId: series.gogoId,
    seriesTitle: series.title,
    episode,
    audio,
    source: {
      // The CDN checks the Referer header, which browsers cannot spoof, so playlists and
      // segments are fetched server-side and rewritten through /api/stream/hls.
      url: proxiedHlsUrl(finalUrl),
      type: 'hls',
      label: `${STREAM_SERVER_LABELS.animehub} · ${audio.toUpperCase()}`,
      audio,
      updatedAt: Date.now(),
    },
    subtitles: stream.tracks.map((t) => ({
      ...t,
      proxiedUrl: proxiedSubtitleUrlServer(t.file),
    })),
    intro: stream.intro,
    outro: stream.outro,
    image: stream.image,
  };
}

const STREAM_TTL_MS = 10 * 60 * 1000;

async function resolveEpisodeForServer(
  meta: AnilistMatchMeta,
  episode: number,
  audio: StreamAudio,
  server: StreamServerId
): Promise<ResolvedEpisodeStream> {
  if (server === 'animehub') {
    const core = await resolveEpisodeViaAnimeHub(meta, episode, audio);
    return attachServerInfo(core, server, 'animehub');
  }

  if (server === 'megaplay' || server === 'megaplay-backup') {
    const cdnParam: MegaPlayCdn = server === 'megaplay' ? 'tcdn' : 'bcdn';
    const embed = await resolveMegaPlayDirectEmbed(meta, episode, audio);
    const core = await resolveMegaPlayDirectCore(meta, embed, episode, audio, cdnParam, server);
    return attachServerInfo(core, server, server);
  }

  // auto: direct MegaPlay (primary CDN, then backup CDN) -> AnimeHub mapping fallback.
  const errors: StreamError[] = [];
  let embed: { via: MegaPlayEmbedKind; pageUrl: string; dataId: string } | null = null;
  try {
    embed = await resolveMegaPlayDirectEmbed(meta, episode, audio);
  } catch (err) {
    if (err instanceof StreamError) errors.push(err);
    else throw err;
  }

  if (embed) {
    for (const cdnParam of ['tcdn', 'bcdn'] as const) {
      const used: ActiveStreamServerId = cdnParam === 'tcdn' ? 'megaplay' : 'megaplay-backup';
      try {
        const core = await resolveMegaPlayDirectCore(meta, embed, episode, audio, cdnParam, used);
        return attachServerInfo(core, 'auto', used);
      } catch (err) {
        if (err instanceof StreamError) errors.push(err);
        else throw err;
      }
    }
  }

  try {
    const core = await resolveEpisodeViaAnimeHub(meta, episode, audio);
    return attachServerInfo(core, 'auto', 'animehub');
  } catch (err) {
    if (err instanceof StreamError) errors.push(err);
    else throw err;
  }

  throw pickPreferredStreamError(errors);
}

export async function resolveEpisodeStream(
  meta: AnilistMatchMeta,
  episode: number,
  audio: StreamAudio,
  server: StreamServerId = 'auto'
): Promise<ResolvedEpisodeStream> {
  if (!isStreamServerId(server)) {
    throw new StreamError('invalid_request', 'Invalid stream server', 400);
  }
  if (!Number.isFinite(episode) || episode <= 0) {
    throw new StreamError('invalid_request', 'Episode must be a positive number', 400);
  }
  const cacheKey = `stream:${meta.id}:${episode}:${audio}:${server}`;
  return dedupe(cacheKey, async () => {
    const resolved = await resolveEpisodeForServer(meta, episode, audio, server);
    cacheSet(cacheKey, resolved, resolved.source.type === 'hls' ? STREAM_TTL_MS : 60 * 1000);
    return resolved;
  });
}

export function isAllowedSubtitleUrl(url: string): boolean {
  const exp = subtitleAllowList.get(url);
  if (!exp) return false;
  if (Date.now() > exp) {
    subtitleAllowList.delete(url);
    return false;
  }
  return true;
}

export async function fetchSubtitle(
  url: string,
  exp?: string,
  sig?: string
): Promise<{ body: string; contentType: string }> {
  if (!isSafeExternalUrl(url)) {
    throw new StreamError('invalid_request', 'Blocked unsafe subtitle URL', 403);
  }
  const initialHost = new URL(url).hostname.toLowerCase();
  const initialOk = isAllowedSubtitleUrl(url) || verifyProxySignature(url, exp, sig);
  if (!initialOk) {
    throw new StreamError('invalid_request', 'Subtitle URL is not recognized or has expired', 403);
  }
  const res = await safeFetchWithRedirects(url, {
    timeoutMs: 12000,
    headers: {
      'User-Agent': UA,
      Referer: `${MEGAPLAY_BASE}/`,
      Accept: '*/*',
    },
    validateHop: (hopUrl, isInitial) => {
      if (isInitial) return true;
      try {
        const parsed = new URL(hopUrl);
        return (
          parsed.protocol === 'https:' &&
          (parsed.hostname.toLowerCase() === initialHost || isAllowedSubtitleUrl(hopUrl))
        );
      } catch {
        return false;
      }
    },
  });
  if (!res.ok) {
    throw new StreamError('upstream_error', `Subtitle fetch failed (${res.status})`, 502);
  }
  return { body: res.body.toString('utf8'), contentType: 'text/vtt; charset=utf-8' };
}

// ---------------------------------------------------------------------------
// HLS proxy (playlists, segments, keys)
// ---------------------------------------------------------------------------

export function registerStreamUrl(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') streamHostAllowList.add(parsed.hostname.toLowerCase());
  } catch {
    // ignore malformed URLs
  }
}

export function proxiedHlsUrl(url: string, opts: { forceAudio?: string } = {}): string {
  const exp = Date.now() + 2 * 60 * 60 * 1000;
  const sig = computeProxySignature(url, exp);
  const force =
    opts.forceAudio && /^[a-z0-9-]{2,12}$/i.test(opts.forceAudio)
      ? `&force=${encodeURIComponent(opts.forceAudio.toLowerCase())}`
      : '';
  return `/api/stream/hls?url=${encodeURIComponent(url)}&exp=${exp}&sig=${encodeURIComponent(sig)}${force}`;
}

function isAllowedStreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && streamHostAllowList.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Rewrite every URI in a playlist (variants, segments, keys, maps) to go through the proxy. */
export function rewriteHlsPlaylist(text: string, baseUrl: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line) return line;
      if (line.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (match, uri: string) => {
          try {
            const absolute = new URL(decodeEntities(uri), baseUrl).toString();
            if (!/^https?:\/\//i.test(absolute)) return match;
            registerStreamUrl(absolute);
            return `URI="${proxiedHlsUrl(absolute)}"`;
          } catch {
            return match;
          }
        });
      }
      const trimmed = line.trim();
      if (!trimmed) return line;
      try {
        const absolute = new URL(trimmed, baseUrl).toString();
        if (!/^https?:\/\//i.test(absolute)) return line;
        registerStreamUrl(absolute);
        return proxiedHlsUrl(absolute);
      } catch {
        return line;
      }
    })
    .join('\n');
}

/**
 * Force a single audio language in an HLS master playlist.
 *
 * Keeps only `#EXT-X-MEDIA:TYPE=AUDIO` renditions whose LANGUAGE matches the requested
 * language, marks the kept rendition DEFAULT=YES/AUTOSELECT=YES, and points every
 * `#EXT-X-STREAM-INF` AUDIO group at the kept rendition's group. If the playlist has no
 * matching language rendition (or no stream variants) the original text is returned so
 * playback can still fall back to the provider's default audio.
 */
export function forceHlsAudioLanguage(text: string, language: string): string {
  const want = language.trim().toLowerCase();
  if (!want) return text;
  const lines = text.split(/\r?\n/);

  const parseAudioLine = (line: string): { group: string | null; language: string | null } | null => {
    if (!line.startsWith('#EXT-X-MEDIA:')) return null;
    if (!/(^|,|\:)TYPE=AUDIO(,|$)/i.test(line.slice('#EXT-X-MEDIA:'.length))) return null;
    const group = line.match(/(?:^|[:,])GROUP-ID="([^"]*)"/i)?.[1] ?? null;
    const lang = line.match(/(?:^|[:,])LANGUAGE="([^"]*)"/i)?.[1] ?? null;
    return { group, language: lang };
  };

  let keptGroup: string | null = null;
  for (const line of lines) {
    const info = parseAudioLine(line);
    if (info && info.language && info.language.trim().toLowerCase() === want) {
      keptGroup = info.group;
      break;
    }
  }
  if (keptGroup === null) return text;

  const variantAudioGroups = new Set<string>();
  for (const line of lines) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const m = line.match(/(?:^|[:,])AUDIO="([^"]+)"/i);
    if (m) variantAudioGroups.add(m[1]);
  }
  if (variantAudioGroups.size === 0) return text;
  // If variants reference a different audio group id, remap the kept Hindi rendition
  // into the first referenced group so hls.js can always resolve it.
  const targetGroup = variantAudioGroups.has(keptGroup)
    ? keptGroup
    : Array.from(variantAudioGroups)[0];

  const setAttr = (line: string, key: string, value: string): string =>
    line.replace(new RegExp(`([,:])${key}=[^,]*`, 'i'), `$1${key}=${value}`);

  const out: string[] = [];
  let keptAny = false;
  for (const line of lines) {
    const audio = parseAudioLine(line);
    if (audio) {
      if (audio.language && audio.language.trim().toLowerCase() === want) {
        let next = line;
        if (audio.group !== targetGroup) {
          next = next.replace(/([:,])GROUP-ID="[^"]*"/i, `$1GROUP-ID="${targetGroup}"`);
        }
        next = setAttr(next, 'DEFAULT', 'YES');
        next = setAttr(next, 'AUTOSELECT', 'YES');
        out.push(next);
        keptAny = true;
      }
      continue;
    }
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      out.push(
        line.replace(/([:,])AUDIO="[^"]*"/i, `$1AUDIO="${targetGroup}"`)
      );
      continue;
    }
    out.push(line);
  }
  if (!keptAny) return text;
  return out.join('\n');
}

export interface ProxiedHlsAsset {
  status: number;
  body: Buffer;
  contentType: string;
  contentRange: string | null;
  isPlaylist: boolean;
}

interface RawStreamAsset {
  status: number;
  ok: boolean;
  contentRange: string | null;
  buffer: Buffer;
}

async function fetchStreamAsset(
  url: string,
  initialHost: string,
  rangeHeader?: string
): Promise<RawStreamAsset> {
  const res = await safeFetchWithRedirects(url, {
    timeoutMs: 25000,
    headers: {
      'User-Agent': UA,
      Referer: `${MEGAPLAY_BASE}/`,
      Accept: '*/*',
      ...(rangeHeader ? { Range: rangeHeader } : {}),
    },
    validateHop: (hopUrl, isInitial) => {
      if (isInitial) return true;
      try {
        const parsed = new URL(hopUrl);
        const hopHost = parsed.hostname.toLowerCase();
        return (
          parsed.protocol === 'https:' &&
          (hopHost === initialHost || streamHostAllowList.has(hopHost))
        );
      } catch {
        return false;
      }
    },
  });
  const rangeVal = res.headers['content-range'];
  return {
    status: res.status,
    ok: res.ok,
    contentRange: Array.isArray(rangeVal) ? rangeVal[0] || null : rangeVal || null,
    buffer: res.body,
  };
}

export async function proxyHlsAsset(
  url: string,
  rangeHeader?: string,
  exp?: string,
  sig?: string,
  forceAudio?: string
): Promise<ProxiedHlsAsset> {
  if (!isSafeExternalUrl(url)) {
    throw new StreamError('invalid_request', 'Blocked unsafe stream URL', 403);
  }
  if (!isAllowedStreamUrl(url) && !verifyProxySignature(url, exp, sig)) {
    throw new StreamError('invalid_request', 'Stream URL is not recognized or has expired', 403);
  }
  const initialHost = new URL(url).hostname.toLowerCase();
  try {
    let upstream = await fetchStreamAsset(url, initialHost, rangeHeader);
    if (upstream.status === 403) {
      // If the CDN starts enforcing signed URLs, retry once with a freshly signed token.
      const signedUrl = withCdnToken(url);
      if (signedUrl !== url) {
        upstream = await fetchStreamAsset(signedUrl, initialHost, rangeHeader);
      }
    }
    if (!upstream.ok) {
      throw new StreamError('upstream_error', `Stream CDN responded ${upstream.status}`, 502);
    }

    const head = upstream.buffer
      .subarray(0, Math.min(upstream.buffer.length, 64))
      .toString('utf8')
      .replace(/^\uFEFF/, '')
      .trimStart();
    if (head.startsWith('#EXTM3U')) {
      let playlistText = upstream.buffer.toString('utf8');
      if (forceAudio && /^[a-z0-9-]{2,12}$/i.test(forceAudio)) {
        playlistText = forceHlsAudioLanguage(playlistText, forceAudio);
      }
      const rewritten = rewriteHlsPlaylist(playlistText, url);
      return {
        status: 200,
        body: Buffer.from(rewritten, 'utf8'),
        contentType: 'application/vnd.apple.mpegurl; charset=utf-8',
        contentRange: null,
        isPlaylist: true,
      };
    }
    return {
      status: upstream.status === 206 ? 206 : 200,
      body: upstream.buffer,
      contentType: 'application/octet-stream',
      contentRange: upstream.contentRange,
      isPlaylist: false,
    };
  } catch (err) {
    if (err instanceof StreamError) throw err;
    const reason = err instanceof Error ? err.message : 'network failure';
    throw new StreamError('upstream_error', `Stream CDN request failed (${reason})`, 502);
  }
}

/** Exposed for the matching test script. */
export const __internals = {
  scoreCandidate,
  extractSeasonMarkers,
  titleSimiliarity,
  stripSeasonMarkers,
  searchGogo,
  matchGogoSeries,
  isBlockedIp,
  isPrivateOrLocalHost,
  isSafeExternalUrl,
  safeFetchWithRedirects,
  forceHlsAudioLanguage,
};
