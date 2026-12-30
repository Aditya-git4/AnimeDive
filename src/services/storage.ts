import type {
  CustomStreamSource,
  StreamServerId,
  ThemeMode,
  UserProfile,
  WatchHistoryEntry,
} from '../types/anime';

const KEYS = {
  THEME: 'animetype_theme',
  ACTIVE_USER: 'animetype_active_user',
  ACCOUNTS: 'animetype_accounts_v1',
  DATA_PREFIX: 'animetype_userdata_v1_',
  STREAM_SERVER: 'animetype_stream_server',
};

const STREAM_SERVER_IDS: readonly StreamServerId[] = [
  'auto',
  'megaplay',
  'megaplay-backup',
  'animehub',
];

export interface UserDataBundle {
  history: WatchHistoryEntry[];
  watchlist: number[];
  customStreams: Record<string, CustomStreamSource>; // key: `${animeId}:${episode}`
}

const DEFAULT_GUEST: UserProfile = {
  id: 'guest',
  name: 'Guest Viewer',
  isGuest: true,
  avatarColor: '#ff5a5f',
  useMascotAvatar: true,
  interests: ['Action', 'Sci-Fi', 'Fantasy'],
  createdAt: Date.now(),
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors gracefully
  }
}

export function loadTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEYS.THEME);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(mode: ThemeMode): void {
  try {
    localStorage.setItem(KEYS.THEME, mode);
    document.documentElement.classList.toggle('dark', mode === 'dark');
    document.documentElement.style.colorScheme = mode;
  } catch {
    // ignore
  }
}

export function loadStreamServer(): StreamServerId {
  try {
    const saved = localStorage.getItem(KEYS.STREAM_SERVER);
    if (saved && (STREAM_SERVER_IDS as readonly string[]).includes(saved)) {
      return saved as StreamServerId;
    }
  } catch {
    // ignore
  }
  return 'auto';
}

export function saveStreamServer(server: StreamServerId): void {
  try {
    localStorage.setItem(KEYS.STREAM_SERVER, server);
  } catch {
    // ignore
  }
}

export function loadAccounts(): UserProfile[] {
  const accounts = safeRead<UserProfile[]>(KEYS.ACCOUNTS, []);
  return Array.isArray(accounts) ? accounts : [];
}

export function saveAccounts(accounts: UserProfile[]): void {
  safeWrite(KEYS.ACCOUNTS, accounts);
}

export function loadActiveProfile(): UserProfile {
  const saved = safeRead<UserProfile | null>(KEYS.ACTIVE_USER, null);
  if (!saved) return DEFAULT_GUEST;
  return saved;
}

export function saveActiveProfile(profile: UserProfile): void {
  safeWrite(KEYS.ACTIVE_USER, profile);
  if (!profile.isGuest) {
    const accounts = loadAccounts();
    const exists = accounts.some((a) => a.id === profile.id);
    if (exists) {
      saveAccounts(accounts.map((a) => (a.id === profile.id ? profile : a)));
    } else {
      saveAccounts([profile, ...accounts]);
    }
  }
}

export function createAccountProfile(name: string, interests: string[]): UserProfile {
  const cleanName = name.trim().slice(0, 32) || 'Anime Fan';
  const id = `user_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const profile: UserProfile = {
    id,
    name: cleanName,
    isGuest: false,
    avatarColor: '#ff5a5f',
    useMascotAvatar: true,
    interests: interests.length ? interests : ['Action', 'Sci-Fi', 'Fantasy'],
    createdAt: Date.now(),
  };
  saveActiveProfile(profile);
  return profile;
}

export function switchToGuest(): UserProfile {
  const existing = safeRead<UserProfile | null>('animetype_guest_profile', null);
  const profile = existing || DEFAULT_GUEST;
  safeWrite(KEYS.ACTIVE_USER, profile);
  return profile;
}

export function updateProfileInterests(profile: UserProfile, interests: string[]): UserProfile {
  const updated: UserProfile = { ...profile, interests };
  if (profile.isGuest) {
    safeWrite('animetype_guest_profile', updated);
  }
  saveActiveProfile(updated);
  return updated;
}

export function loadUserData(userId: string): UserDataBundle {
  return safeRead<UserDataBundle>(`${KEYS.DATA_PREFIX}${userId}`, {
    history: [],
    watchlist: [],
    customStreams: {},
  });
}

export function saveUserData(userId: string, bundle: UserDataBundle): void {
  safeWrite(`${KEYS.DATA_PREFIX}${userId}`, bundle);
}

export function upsertWatchHistory(
  bundle: UserDataBundle,
  entry: WatchHistoryEntry
): UserDataBundle {
  const filtered = bundle.history.filter((h) => h.animeId !== entry.animeId);
  const next = [entry, ...filtered].slice(0, 100);
  return { ...bundle, history: next };
}

export function removeWatchHistoryItem(bundle: UserDataBundle, animeId: number): UserDataBundle {
  return {
    ...bundle,
    history: bundle.history.filter((h) => h.animeId !== animeId),
  };
}

export function toggleWatchlistItem(bundle: UserDataBundle, animeId: number): UserDataBundle {
  const exists = bundle.watchlist.includes(animeId);
  return {
    ...bundle,
    watchlist: exists
      ? bundle.watchlist.filter((id) => id !== animeId)
      : [animeId, ...bundle.watchlist],
  };
}

export function setCustomStreamSource(
  bundle: UserDataBundle,
  animeId: number,
  episode: number,
  source: CustomStreamSource | null
): UserDataBundle {
  const key = `${animeId}:${episode}`;
  const nextStreams = { ...bundle.customStreams };
  if (!source) {
    delete nextStreams[key];
  } else {
    nextStreams[key] = source;
  }
  return { ...bundle, customStreams: nextStreams };
}

export function exportPortableBackup(profile: UserProfile, bundle: UserDataBundle): string {
  return JSON.stringify(
    {
      app: 'Anime Type',
      version: 1,
      exportedAt: new Date().toISOString(),
      profile,
      data: bundle,
    },
    null,
    2
  );
}

export function parsePortableBackup(
  jsonText: string
): { profile?: UserProfile; data: UserDataBundle } | null {
  try {
    const parsed = JSON.parse(jsonText) as {
      profile?: UserProfile;
      data?: UserDataBundle;
    };
    if (!parsed || typeof parsed !== 'object' || !parsed.data) return null;
    if (!Array.isArray(parsed.data.history) || !Array.isArray(parsed.data.watchlist)) return null;
    return {
      profile: parsed.profile,
      data: {
        history: parsed.data.history,
        watchlist: parsed.data.watchlist,
        customStreams: parsed.data.customStreams || {},
      },
    };
  } catch {
    return null;
  }
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatCountdown(airingAtSec: number): string {
  const diff = airingAtSec - Math.floor(Date.now() / 1000);
  if (diff <= 0) return 'Aired';
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}
