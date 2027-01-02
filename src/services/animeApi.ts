import {
  FALLBACK_ANIME_LIST,
  FALLBACK_HOME_CATALOG,
  buildFallbackSchedule,
} from '../data/fallbackAnime';
import type { AiringScheduleItem, AnimeMedia, HomeCatalogResponse } from '../types/anime';

export async function fetchHomeCatalog(): Promise<HomeCatalogResponse> {
  try {
    const res = await fetch('/api/anime/home');
    if (!res.ok) throw new Error('home api unavailable');
    const data = (await res.json()) as HomeCatalogResponse;
    if (!data.trending?.length) throw new Error('empty catalog');
    return data;
  } catch {
    return FALLBACK_HOME_CATALOG;
  }
}

export async function fetchWeeklySchedule(): Promise<{
  schedule: AiringScheduleItem[];
  source: 'anilist' | 'fallback';
}> {
  try {
    const res = await fetch('/api/anime/schedule');
    if (!res.ok) throw new Error('schedule api unavailable');
    const data = (await res.json()) as { schedule: AiringScheduleItem[]; source: 'anilist' };
    if (!data.schedule?.length) throw new Error('empty schedule');
    return data;
  } catch {
    return { schedule: buildFallbackSchedule(), source: 'fallback' };
  }
}

export async function searchAnime(params: {
  q?: string;
  genre?: string;
  format?: string;
  season?: string;
  year?: number | null;
  sort?: string;
  page?: number;
}): Promise<{
  items: AnimeMedia[];
  hasNextPage: boolean;
  source: 'anilist' | 'fallback';
}> {
  try {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.genre && params.genre !== 'All') search.set('genre', params.genre);
    if (params.format && params.format !== 'All') search.set('format', params.format);
    if (params.season) search.set('season', params.season);
    if (params.year) search.set('year', String(params.year));
    if (params.sort) search.set('sort', params.sort);
    if (params.page) search.set('page', String(params.page));

    const res = await fetch(`/api/anime/search?${search.toString()}`);
    if (!res.ok) throw new Error('search api unavailable');
    const data = (await res.json()) as {
      items: AnimeMedia[];
      pageInfo: { hasNextPage: boolean };
      source: 'anilist';
    };
    return {
      items: data.items,
      hasNextPage: Boolean(data.pageInfo?.hasNextPage),
      source: 'anilist',
    };
  } catch {
    const q = (params.q || '').toLowerCase();
    const genre = params.genre || 'All';
    const format = params.format || 'All';
    const filtered = FALLBACK_ANIME_LIST.filter((m) => {
      const title = `${m.title.english || ''} ${m.title.romaji} ${m.title.native || ''}`.toLowerCase();
      if (q && !title.includes(q)) return false;
      if (genre !== 'All' && !m.genres.includes(genre)) return false;
      if (format !== 'All' && m.format !== format) return false;
      if (params.season && m.season !== params.season) return false;
      if (params.year && m.seasonYear !== params.year) return false;
      return true;
    });
    return { items: filtered, hasNextPage: false, source: 'fallback' };
  }
}

export async function fetchAnimeDetails(id: number): Promise<AnimeMedia> {
  const localMatch = FALLBACK_ANIME_LIST.find((item) => item.id === id);
  if (localMatch) {
    return {
      ...localMatch,
      recommendations: FALLBACK_ANIME_LIST.filter((m) => m.id !== id).slice(0, 6),
    };
  }

  try {
    const res = await fetch(`/api/anime/details/${id}`);
    if (!res.ok) throw new Error('details api unavailable');
    const data = (await res.json()) as { media: AnimeMedia };
    return data.media;
  } catch {
    return {
      ...FALLBACK_ANIME_LIST[0],
      id,
      recommendations: FALLBACK_ANIME_LIST.slice(1, 6),
    };
  }
}
