import type { AnimeMedia, UserProfile, WatchHistoryEntry } from '../types/anime';

export interface TasteProfile {
  genreWeights: Map<string, number>;
  topGenres: string[];
  totalWatchMinutes: number;
  watchedIds: Set<number>;
  completedIds: Set<number>;
  likedIds: Set<number>;
  historyCount: number;
  likedCount: number;
  signalSummary: string;
}

export interface RecommendationResult {
  items: AnimeMedia[];
  profile: TasteProfile;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENCY_HALF_LIFE_DAYS = 21;
const DEFAULT_EP_DURATION_MIN = 24;
const MIN_ENGAGEMENT_SECONDS = 120; // 2 minutes: shorter on ep 1 is treated as a quick bounce

/** Deterministic pseudo-random number in [0, 1) for smooth refresh ordering. */
function seededJitter(seed: number, itemId: number): number {
  let x = Math.imul(seed ^ itemId, 0x27d4eb2d);
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  x = (x ^ (x >>> 13)) >>> 0;
  return x / 4294967296;
}

function estimateEntryWatchMinutes(entry: WatchHistoryEntry): number {
  const epDurationMin =
    entry.duration > 60 ? Math.min(180, entry.duration / 60) : DEFAULT_EP_DURATION_MIN;
  const completedEpisodes = Math.max(0, entry.episode - 1);
  const currentMinutes = Math.max(0, Math.min(epDurationMin, entry.currentTime / 60));
  return completedEpisodes * epDurationMin + currentMinutes;
}

function formatWatchDuration(totalMinutes: number): string {
  const rounded = Math.round(totalMinutes);
  if (rounded < 60) return `${rounded}m`;
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

/**
 * Builds a personalized taste profile from:
 * - Watch history (genres, episodes binged, completion, watch time, recency decay)
 * - Watchlist / liked anime (strong positive genre signal)
 * - Explicit user interests (baseline & cold-start signal)
 */
export function buildTasteProfile(params: {
  user: UserProfile;
  history: WatchHistoryEntry[];
  watchlist: number[];
  knownMedia: Map<number, AnimeMedia>;
  nowMs?: number;
}): TasteProfile {
  const { user, history, watchlist, knownMedia, nowMs = Date.now() } = params;
  const genreWeights = new Map<string, number>();
  const watchedIds = new Set<number>();
  const completedIds = new Set<number>();
  const likedIds = new Set<number>(watchlist);

  const addWeight = (genre: string, amount: number) => {
    if (!genre || !Number.isFinite(amount) || amount <= 0) return;
    genreWeights.set(genre, (genreWeights.get(genre) || 0) + amount);
  };

  // 1. Explicit interests act as a stable baseline (especially for new/guest users)
  user.interests.forEach((genre) => {
    addWeight(genre, 2.5);
  });

  // 2. Watch history weighted by engagement, watch time, completion, and recency
  let totalWatchMinutes = 0;

  history.forEach((entry) => {
    watchedIds.add(entry.animeId);
    if (entry.completed) completedIds.add(entry.animeId);

    const watchMinutes = estimateEntryWatchMinutes(entry);
    totalWatchMinutes += watchMinutes;

    const ageDays = Math.max(0, (nowMs - entry.updatedAt) / DAY_MS);
    const recencyFactor = Math.exp(-ageDays / RECENCY_HALF_LIFE_DAYS);

    const completionRatio =
      entry.duration > 0 ? Math.max(0, Math.min(1, entry.currentTime / entry.duration)) : 0;

    // Treat very brief ep 1 peeks (< 2 min) as a weak signal instead of a full preference
    const isBounce = entry.episode === 1 && !entry.completed && entry.currentTime < MIN_ENGAGEMENT_SECONDS;
    const bingeFactor = 1 + Math.log2(Math.max(1, entry.episode));
    const timeFactor = 0.6 + Math.min(2.5, watchMinutes / 60);
    const completionBonus = entry.completed ? 1.5 : 0.7 + completionRatio * 0.6;

    const entryStrength = isBounce
      ? 0.25 * recencyFactor
      : bingeFactor * timeFactor * completionBonus * recencyFactor;

    const mediaGenres =
      entry.genres.length > 0 ? entry.genres : knownMedia.get(entry.animeId)?.genres || [];
    mediaGenres.forEach((genre) => {
      addWeight(genre, entryStrength);
    });
  });

  // 3. Watchlist / liked anime give a strong positive affinity signal
  let likedWithGenres = 0;
  watchlist.forEach((animeId) => {
    const media = knownMedia.get(animeId);
    if (!media || media.genres.length === 0) return;
    likedWithGenres += 1;
    // Slightly higher than a single short watch, slightly lower than a completed binge
    const likeStrength = completedIds.has(animeId) ? 2.2 : 3.2;
    media.genres.forEach((genre) => {
      addWeight(genre, likeStrength);
    });
  });

  const topGenres = Array.from(genreWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([genre]) => genre);

  const summaryParts: string[] = [];
  if (topGenres.length > 0) summaryParts.push(topGenres.join(', '));
  if (totalWatchMinutes >= 5) summaryParts.push(`${formatWatchDuration(totalWatchMinutes)} watched`);
  if (likedWithGenres > 0) {
    summaryParts.push(`${likedWithGenres} saved`);
  }

  return {
    genreWeights,
    topGenres,
    totalWatchMinutes,
    watchedIds,
    completedIds,
    likedIds,
    historyCount: history.length,
    likedCount: likedWithGenres,
    signalSummary:
      summaryParts.length > 0
        ? `Personalized from ${summaryParts.join(' · ')}`
        : 'Pick interests or watch an episode to personalize',
  };
}

/**
 * Ranks anime candidates for the user's "For You" carousel.
 * - Normalizes genre score so shows with many genres don't crowd out tight matches
 * - Filters out completed shows and down-ranks actively watched shows
 * - Balances top matches with a light diversity cap and refresh seed jitter
 */
export function computeRecommendations(params: {
  candidates: AnimeMedia[];
  user: UserProfile;
  history: WatchHistoryEntry[];
  watchlist: number[];
  knownMedia: Map<number, AnimeMedia>;
  limit?: number;
  refreshSeed?: number;
}): RecommendationResult {
  const {
    candidates,
    user,
    history,
    watchlist,
    knownMedia,
    limit = 10,
    refreshSeed = 0,
  } = params;

  const profile = buildTasteProfile({ user, history, watchlist, knownMedia });

  // Deduplicate candidate pool
  const uniqueMap = new Map<number, AnimeMedia>();
  candidates.forEach((media) => {
    if (!uniqueMap.has(media.id)) uniqueMap.set(media.id, media);
  });

  const maxGenreWeight = Math.max(1, ...Array.from(profile.genreWeights.values()));

  const scored = Array.from(uniqueMap.values()).map((media) => {
    // Normalized genre affinity: rewards strong overlap without penalizing concise genre lists
    const matchedWeights = media.genres
      .map((g) => (profile.genreWeights.get(g) || 0) / maxGenreWeight)
      .filter((w) => w > 0)
      .sort((a, b) => b - a);

    const topMatchSum = matchedWeights.slice(0, 3).reduce((acc, w) => acc + w, 0);
    const coverageRatio = media.genres.length > 0 ? matchedWeights.length / media.genres.length : 0;
    const genreScore = topMatchSum * 24 + coverageRatio * 8;

    // Quality + popularity tie-breaker
    const qualityScore = ((media.averageScore || 70) / 100) * 14;
    const popularityBonus = Math.min(4, Math.log10(Math.max(1, media.popularity || 1)) * 0.7);

    // Light deterministic jitter so refreshing surfaces fresh picks while preserving relevance
    const jitter = refreshSeed > 0 ? seededJitter(refreshSeed, media.id) * 6 : seededJitter(1, media.id) * 1.5;

    let score = genreScore + qualityScore + popularityBonus + jitter;

    // Prefer fresh discoveries over titles already completed or in progress
    if (profile.completedIds.has(media.id)) {
      score -= 40;
    } else if (profile.watchedIds.has(media.id)) {
      score -= 18;
    }

    return { media, score };
  });

  scored.sort((a, b) => b.score - a.score);

  // Soft diversity cap: keep top picks varied across primary genres
  const primaryGenreCounts = new Map<string, number>();
  const picked: AnimeMedia[] = [];
  const overflow: AnimeMedia[] = [];

  for (const { media } of scored) {
    if (picked.length >= limit) break;
    const primary = media.genres[0] || 'Other';
    const count = primaryGenreCounts.get(primary) || 0;
    if (count < 4) {
      picked.push(media);
      primaryGenreCounts.set(primary, count + 1);
    } else {
      overflow.push(media);
    }
  }

  for (const media of overflow) {
    if (picked.length >= limit) break;
    picked.push(media);
  }

  return { items: picked, profile };
}
