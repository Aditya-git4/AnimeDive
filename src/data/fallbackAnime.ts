import type { AiringScheduleItem, AnimeMedia, HomeCatalogResponse } from '../types/anime';

export const BRAND_LOGO_PATH = '/src/assets/images/anime_type_logo_1798605435618.jpg';
export const HERO_BACKDROP_PATH = '/src/assets/images/hero_featured_anime_1798605437824.jpg';

export const FALLBACK_POSTERS = {
  crimson: '/src/assets/images/anime_poster_crimson_1798605438008.jpg',
  skyline: '/src/assets/images/anime_poster_skyline_1798605439052.jpg',
  chronicle: '/src/assets/images/anime_poster_chronicle_1798605440349.jpg',
  drift: '/src/assets/images/anime_poster_drift_1798605439382.jpg',
};

const nowSec = Math.floor(Date.now() / 1000);

export const FALLBACK_ANIME_LIST: AnimeMedia[] = [
  {
    id: 900101,
    title: {
      english: 'Twilight Meridian',
      romaji: 'Hakubo no Meridian',
      native: '薄暮のメリディアン',
    },
    description:
      'High above a coastal glass metropolis, a young signal runner uncovers a midnight broadcast carrying memories from a station that vanished seven summers ago. As each episode airs alongside the falling tide, two timelines begin to converge across the skyline.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.skyline,
      large: FALLBACK_POSTERS.skyline,
      color: '#ff5a5f',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'TV',
    status: 'RELEASING',
    episodes: 12,
    duration: 24,
    season: 'WINTER',
    seasonYear: 2026,
    averageScore: 91,
    popularity: 184200,
    genres: ['Sci-Fi', 'Drama', 'Mystery', 'Romance'],
    studios: ['Studio Aether'],
    nextAiringEpisode: {
      airingAt: nowSec + 3600 * 6,
      timeUntilAiring: 3600 * 6,
      episode: 8,
    },
    trailer: null,
  },
  {
    id: 900102,
    title: {
      english: 'Ashen Archblade',
      romaji: 'Haiiro no Kyūken',
      native: '灰色の穹剣',
    },
    description:
      'When floating stone sanctuaries fracture across the night sky, an exiled swordfighter binds his blade to a fading coral crest. To stop the falling heavens, he must cross every shattered arch before the final eclipse arrives.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.crimson,
      large: FALLBACK_POSTERS.crimson,
      color: '#ff5a5f',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'TV',
    status: 'RELEASING',
    episodes: 24,
    duration: 24,
    season: 'WINTER',
    seasonYear: 2026,
    averageScore: 89,
    popularity: 242000,
    genres: ['Action', 'Fantasy', 'Adventure', 'Supernatural'],
    studios: ['Kurogane Works'],
    nextAiringEpisode: {
      airingAt: nowSec + 3600 * 28,
      timeUntilAiring: 3600 * 28,
      episode: 11,
    },
    trailer: null,
  },
  {
    id: 900103,
    title: {
      english: 'Celestial Observatory',
      romaji: 'Seikyū no Shoka',
      native: '星穹の書架',
    },
    description:
      'Inside a towering glass dome where constellations drift between bookshelves, an apprentice archivist translates forgotten star charts that predict human wishes—until one entry bears her own handwriting.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.chronicle,
      large: FALLBACK_POSTERS.chronicle,
      color: '#64748b',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'TV',
    status: 'RELEASING',
    episodes: 13,
    duration: 24,
    season: 'WINTER',
    seasonYear: 2026,
    averageScore: 88,
    popularity: 165000,
    genres: ['Fantasy', 'Slice of Life', 'Mystery', 'Drama'],
    studios: ['Mirai Atelier'],
    nextAiringEpisode: {
      airingAt: nowSec + 3600 * 52,
      timeUntilAiring: 3600 * 52,
      episode: 6,
    },
    trailer: null,
  },
  {
    id: 900104,
    title: {
      english: 'Horizon Vector 07',
      romaji: 'Kōsen Vector 07',
      native: '光線ベクター07',
    },
    description:
      'Along storm-carved Pacific highways, prototype interceptor frames race against rising sea walls. A rookie test pilot teams up with a retired mechanic to break the barrier protecting the southern arc.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.drift,
      large: FALLBACK_POSTERS.drift,
      color: '#475569',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'TV',
    status: 'RELEASING',
    episodes: 12,
    duration: 24,
    season: 'WINTER',
    seasonYear: 2026,
    averageScore: 85,
    popularity: 141200,
    genres: ['Mecha', 'Action', 'Sci-Fi', 'Thriller'],
    studios: ['Vortex Film'],
    nextAiringEpisode: {
      airingAt: nowSec + 3600 * 78,
      timeUntilAiring: 3600 * 78,
      episode: 4,
    },
    trailer: null,
  },
  {
    id: 900105,
    title: {
      english: 'Glass Rain Express',
      romaji: 'Garasu Ame no Ressha',
      native: '硝子雨の列車',
    },
    description:
      'Every rainy Friday, the last elevated commuter train pauses at an unlisted stop between Shibuya and Odaiba. Two strangers sharing a coral umbrella begin leaving notes on foggy carriage windows.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.skyline,
      large: FALLBACK_POSTERS.skyline,
      color: '#ff5a5f',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'MOVIE',
    status: 'FINISHED',
    episodes: 1,
    duration: 108,
    season: 'FALL',
    seasonYear: 2025,
    averageScore: 90,
    popularity: 198000,
    genres: ['Romance', 'Drama', 'Slice of Life', 'Music'],
    studios: ['Studio Aether'],
    nextAiringEpisode: null,
    trailer: null,
  },
  {
    id: 900106,
    title: {
      english: 'Eclipse Covenant',
      romaji: 'Gesshoku no Meiyaku',
      native: '月蝕の盟約',
    },
    description:
      'A silent order of nocturnal duelists defends ancient aqueducts beneath a perpetually moonlit capital. When a forbidden ember wakes beneath the river, loyalties fracture overnight.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.crimson,
      large: FALLBACK_POSTERS.crimson,
      color: '#ff5a5f',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'TV',
    status: 'NOT_YET_RELEASED',
    episodes: 12,
    duration: 24,
    season: 'SPRING',
    seasonYear: 2027,
    averageScore: 84,
    popularity: 112400,
    genres: ['Action', 'Supernatural', 'Fantasy', 'Psychological'],
    studios: ['Kurogane Works'],
    nextAiringEpisode: {
      airingAt: nowSec + 3600 * 120,
      timeUntilAiring: 3600 * 120,
      episode: 1,
    },
    trailer: null,
  },
  {
    id: 900107,
    title: {
      english: 'Astrolabe Waltz',
      romaji: 'Seishoku no Warutsu',
      native: '星蝕のワルツ',
    },
    description:
      'In a quiet mountain boarding school built around an antique telescope, three musicians compose a suite synchronized to the orbit of a passing comet.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.chronicle,
      large: FALLBACK_POSTERS.chronicle,
      color: '#64748b',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'TV',
    status: 'FINISHED',
    episodes: 12,
    duration: 24,
    season: 'FALL',
    seasonYear: 2025,
    averageScore: 87,
    popularity: 129300,
    genres: ['Music', 'Drama', 'Romance', 'Slice of Life'],
    studios: ['Mirai Atelier'],
    nextAiringEpisode: null,
    trailer: null,
  },
  {
    id: 900108,
    title: {
      english: 'Pacific Drift Protocol',
      romaji: 'Taiheiyō Drift',
      native: '太平洋ドリフト',
    },
    description:
      'High-altitude salvage pilots race autonomous storm drones across flooded highways in a sunlit coastal archive of Japan.',
    coverImage: {
      extraLarge: FALLBACK_POSTERS.drift,
      large: FALLBACK_POSTERS.drift,
      color: '#334155',
    },
    bannerImage: HERO_BACKDROP_PATH,
    format: 'MOVIE',
    status: 'FINISHED',
    episodes: 1,
    duration: 96,
    season: 'SUMMER',
    seasonYear: 2025,
    averageScore: 83,
    popularity: 95400,
    genres: ['Sci-Fi', 'Action', 'Mecha', 'Adventure'],
    studios: ['Vortex Film'],
    nextAiringEpisode: null,
    trailer: null,
  },
];

export const FALLBACK_HOME_CATALOG: HomeCatalogResponse = {
  trending: FALLBACK_ANIME_LIST.slice(0, 6),
  popular: [
    FALLBACK_ANIME_LIST[1],
    FALLBACK_ANIME_LIST[0],
    FALLBACK_ANIME_LIST[4],
    FALLBACK_ANIME_LIST[2],
    FALLBACK_ANIME_LIST[3],
    FALLBACK_ANIME_LIST[6],
  ],
  topRated: [...FALLBACK_ANIME_LIST].sort((a, b) => (b.averageScore || 0) - (a.averageScore || 0)),
  upcoming: FALLBACK_ANIME_LIST.filter((a) => a.nextAiringEpisode !== null),
  movies: FALLBACK_ANIME_LIST.filter((a) => a.format === 'MOVIE'),
  source: 'fallback',
};

export function buildFallbackSchedule(): AiringScheduleItem[] {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const baseSec = Math.floor(startOfDay.getTime() / 1000);
  const items: AiringScheduleItem[] = [];
  for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
    const mediaA = FALLBACK_ANIME_LIST[dayOffset % 4];
    const mediaB = FALLBACK_ANIME_LIST[(dayOffset + 2) % 4];
    const slot1 = baseSec + dayOffset * 86400 + 18 * 3600;
    const slot2 = baseSec + dayOffset * 86400 + 21 * 3600 + 1800;
    items.push(
      {
        id: 8000 + dayOffset * 2,
        airingAt: slot1,
        timeUntilAiring: slot1 - nowSec,
        episode: (mediaA.nextAiringEpisode?.episode || 4) + (dayOffset > 2 ? 1 : 0),
        media: mediaA,
      },
      {
        id: 8001 + dayOffset * 2,
        airingAt: slot2,
        timeUntilAiring: slot2 - nowSec,
        episode: (mediaB.nextAiringEpisode?.episode || 6) + (dayOffset > 3 ? 1 : 0),
        media: mediaB,
      }
    );
  }
  return items;
}
