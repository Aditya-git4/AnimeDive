export type StreamAudio = 'sub' | 'dub';

export interface StreamEpisode {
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

export interface StreamSeries {
  animeId: number;
  gogoId: string;
  title: string;
  confidence: number;
  episodes: StreamEpisode[];
  counts: { total: number; sub: number; dub: number };
  source: string;
}

export interface StreamSubtitleTrack {
  file: string;
  label: string;
  kind: string;
  default?: boolean;
  proxiedUrl?: string;
}

export interface EpisodeStreamResponse {
  animeId: number;
  gogoId: string;
  seriesTitle: string;
  episode: number;
  audio: StreamAudio;
  requestedAudio?: StreamAudio;
  source: {
    url: string;
    type: 'hls' | 'mp4' | 'embed';
    label: string;
    audio: StreamAudio;
    updatedAt: number;
  };
  subtitles: StreamSubtitleTrack[];
  intro: { start: number; end: number } | null;
  outro: { start: number; end: number } | null;
  image: string | null;
}

export class StreamApiError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = 'StreamApiError';
    this.code = code;
    this.status = status;
  }
}

async function requestJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new StreamApiError('network_error', 'Could not reach the streaming server.', 0);
  }

  let payload: (T & { error?: string; code?: string }) | null = null;
  try {
    payload = (await res.json()) as T & { error?: string; code?: string };
  } catch {
    payload = null;
  }

  if (!res.ok || !payload) {
    throw new StreamApiError(
      payload?.code || (res.status === 404 ? 'not_found' : 'upstream_error'),
      payload?.error || `Streaming request failed (${res.status}).`,
      res.status
    );
  }
  return payload;
}

export function streamErrorMessage(err: unknown): string {
  if (err instanceof StreamApiError) {
    switch (err.code) {
      case 'not_found':
        return 'This anime is not available on the streaming provider yet.';
      case 'episode_not_found':
      case 'episode_unavailable':
        return err.message || 'This episode is not available yet.';
      case 'sub_unavailable':
        return 'Subbed audio is not available for this episode.';
      case 'dub_unavailable':
        return 'Dub audio is not available for this episode.';
      case 'network_error':
        return 'Could not reach the streaming server. Check that the dev server is running and try again.';
      default:
        return err.message || 'Unable to load this stream right now.';
    }
  }
  if (err instanceof Error) return err.message;
  return 'Unable to load this stream right now.';
}

export async function fetchStreamSeries(animeId: number, signal?: AbortSignal): Promise<StreamSeries> {
  return requestJson<StreamSeries>(`/api/stream/series?animeId=${encodeURIComponent(String(animeId))}`, signal);
}

export async function fetchEpisodeStream(
  animeId: number,
  episode: number,
  audio: StreamAudio,
  signal?: AbortSignal
): Promise<EpisodeStreamResponse> {
  const params = new URLSearchParams({
    animeId: String(animeId),
    episode: String(episode),
    audio,
  });
  return requestJson<EpisodeStreamResponse>(`/api/stream/episode?${params.toString()}`, signal);
}

export function proxiedSubtitleUrl(track: StreamSubtitleTrack): string {
  return track.proxiedUrl || `/api/stream/subtitle?url=${encodeURIComponent(track.file)}`;
}
