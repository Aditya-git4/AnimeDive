export interface NextAiringEpisode {
  airingAt: number; // unix seconds
  timeUntilAiring: number;
  episode: number;
}

export interface AnimeTitle {
  romaji: string;
  english: string | null;
  native: string | null;
}

export interface AnimeTrailer {
  id: string;
  site: string;
}

export interface AnimeMedia {
  id: number;
  title: AnimeTitle;
  description: string;
  coverImage: {
    extraLarge: string;
    large: string;
    color: string | null;
  };
  bannerImage: string | null;
  format: string | null; // TV, MOVIE, OVA, ONA, SPECIAL
  status: string | null; // RELEASING, FINISHED, NOT_YET_RELEASED
  episodes: number | null;
  duration: number | null; // minutes per episode
  season: string | null;
  seasonYear: number | null;
  averageScore: number | null; // 0-100
  popularity: number;
  genres: string[];
  studios: string[];
  nextAiringEpisode: NextAiringEpisode | null;
  trailer: AnimeTrailer | null;
  recommendations?: AnimeMedia[];
  episodeTitles?: { number: number; title: string; thumbnail?: string }[];
  sourceNote?: string;
}

export interface AiringScheduleItem {
  id: number;
  airingAt: number; // unix seconds
  timeUntilAiring: number;
  episode: number;
  media: AnimeMedia;
}

export interface HomeCatalogResponse {
  trending: AnimeMedia[];
  popular: AnimeMedia[];
  topRated: AnimeMedia[];
  upcoming: AnimeMedia[];
  movies: AnimeMedia[];
  source: 'anilist' | 'fallback' | 'animetype-hi';
}

export type SiteMode = 'en' | 'hi';

export type StreamServerId = 'auto' | 'megaplay' | 'megaplay-backup' | 'animehub';
export type ActiveStreamServerId = Exclude<StreamServerId, 'auto'> | 'animetype-hi';

export interface StreamServerInfo {
  requested: StreamServerId;
  used: ActiveStreamServerId;
  label: string;
}

export interface CustomStreamSource {
  url: string;
  type: 'auto' | 'hls' | 'mp4' | 'embed';
  label: string;
  audio: 'sub' | 'dub';
  updatedAt: number;
  server?: StreamServerInfo;
  backupEmbedUrl?: string | null;
}

export interface WatchHistoryEntry {
  animeId: number;
  title: string;
  coverImage: string;
  bannerImage: string | null;
  genres: string[];
  episode: number;
  totalEpisodes: number | null;
  currentTime: number; // seconds
  duration: number; // seconds
  audio: 'sub' | 'dub';
  updatedAt: number; // ms
  completed: boolean;
}

export interface UserProfile {
  id: string;
  name: string;
  handle?: string;
  avatarId?: string;
  isGuest: boolean;
  avatarColor: string;
  useMascotAvatar: boolean;
  interests: string[];
  createdAt: number;
}

export type AppView = 'home' | 'discover' | 'schedule' | 'history' | 'watch';
export type ThemeMode = 'dark' | 'light';
export type StreamAudio = 'sub' | 'dub';

export const ANIME_GENRES = [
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

// Genres that have a verified Hindi-dub catalog page on AnimeSalt.
export const HINDI_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Sci-Fi',
  'Romance',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
  'Mystery',
  'Psychological',
  'School',
  'Shounen',
  'Super Power',
  'Medical',
  'Kids',
  'Crime',
  'Family',
  'Music',
  'Mecha',
  'Historical',
  'Military',
  'War',
  'Isekai',
  'Gourmet',
  'Time Travel',
  'Suspense',
  'Action & Adventure',
  'Sci-Fi & Fantasy',
] as const;

export const DEMO_PREVIEW_STREAMS: { label: string; type: 'hls' | 'mp4'; url: string }[] = [
  {
    label: 'Adaptive HLS Test Stream',
    type: 'hls',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  },
  {
    label: 'Direct MP4 Preview',
    type: 'mp4',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
  },
];

export function slugifyGenre(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function getDisplayTitle(media: Pick<AnimeMedia, 'title'>): string {
  return media.title.english || media.title.romaji || media.title.native || 'Untitled';
}

export function stripHtml(raw: string | null | undefined): string {
  if (!raw) return 'No synopsis available yet.';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}
