import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  ANIME_GENRES,
  type AiringScheduleItem,
  type AnimeMedia,
  type AppView,
  type CustomStreamSource,
  type HomeCatalogResponse,
  type StreamAudio,
  type ThemeMode,
  type UserProfile,
  type WatchHistoryEntry,
  getDisplayTitle,
} from './types/anime';
import {
  fetchAnimeDetails,
  fetchHomeCatalog,
  fetchWeeklySchedule,
} from './services/animeApi';
import {
  StreamApiError,
  fetchEpisodeStream,
  fetchStreamSeries,
  proxiedSubtitleUrl,
  streamErrorMessage,
  streamServerLabel,
  type EpisodeStreamResponse,
  type StreamSeries,
  type StreamServerId,
} from './services/streamApi';
import {
  type UserDataBundle,
  createAccountProfile,
  exportPortableBackup,
  loadAccounts,
  loadActiveProfile,
  loadStreamServer,
  loadTheme,
  loadUserData,
  parsePortableBackup,
  removeWatchHistoryItem,
  saveActiveProfile,
  saveStreamServer,
  saveTheme,
  saveUserData,
  switchToGuest,
  toggleWatchlistItem,
  updateProfileInterests,
  upsertWatchHistory,
} from './services/storage';
import {
  deleteCloudWatchHistory,
  ensureCloudUserProfile,
  loadCloudUserData,
  saveCloudWatchHistory,
  setCloudWatchlistItem,
  updateCloudUserPrefs,
} from './services/cloudSync';
import { auth, googleProvider } from './firebase';
import { HeaderNav } from './components/HeaderNav';
import { BrandIcon } from './components/BrandIcon';
import { AccountSheet } from './components/AccountSheet';
import { AnimeDetailSheet } from './components/AnimeDetailSheet';
import { SearchOverlay } from './components/SearchOverlay';
import { SignInMascotReminder } from './components/SignInMascotReminder';
import { HomeView } from './views/HomeView';
import { HistoryView } from './views/HistoryView';

const DiscoverView = lazy(() =>
  import('./views/DiscoverView').then((m) => ({ default: m.DiscoverView }))
);
const ScheduleView = lazy(() =>
  import('./views/ScheduleView').then((m) => ({ default: m.ScheduleView }))
);
const WatchView = lazy(() =>
  import('./views/WatchView').then((m) => ({ default: m.WatchView }))
);

interface ParsedRoute {
  view: AppView;
  animeId?: number;
  episode?: number;
  animeSlug?: string;
  genre?: string;
  season?: string | null;
  year?: number | null;
}

function slugifySimple(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseRoute(pathname: string): ParsedRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/discover') return { view: 'discover', genre: 'All', season: null, year: null };
  const genreMatch = clean.match(/^\/genre\/([^/]+)$/);
  if (genreMatch) {
    const slug = slugifySimple(decodeURIComponent(genreMatch[1]));
    const matched = ANIME_GENRES.find((g) => slugifySimple(g) === slug);
    return { view: 'discover', genre: matched || 'All', season: null, year: null };
  }
  const seasonMatch = clean.match(/^\/season\/(winter|spring|summer|fall)-(\d{4})$/i);
  if (seasonMatch) {
    return {
      view: 'discover',
      genre: 'All',
      season: seasonMatch[1].toUpperCase(),
      year: Number(seasonMatch[2]),
    };
  }
  if (clean === '/schedule') return { view: 'schedule' };
  if (clean === '/history') return { view: 'history' };
  const animeMatch = clean.match(/^\/anime\/([^/]+)$/);
  if (animeMatch) {
    return { view: 'home', animeSlug: decodeURIComponent(animeMatch[1]) };
  }
  const watchMatch = clean.match(/^\/watch\/(\d+)(?:\/(\d+))?$/);
  if (watchMatch) {
    const animeId = Number(watchMatch[1]);
    const episode = Math.max(1, Number(watchMatch[2] || 1));
    if (Number.isInteger(animeId) && animeId > 0) {
      return { view: 'watch', animeId, episode };
    }
  }
  return { view: 'home' };
}

function buildRoutePath(view: AppView, animeId?: number, episode?: number): string {
  if (view === 'discover') return '/discover';
  if (view === 'schedule') return '/schedule';
  if (view === 'history') return '/history';
  if (view === 'watch' && animeId && animeId > 0) {
    return `/watch/${animeId}/${Math.max(1, episode || 1)}`;
  }
  return '/';
}

export default function App() {
  const initialRoute = useMemo(() => parseRoute(window.location.pathname), []);
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [activeView, setActiveView] = useState<AppView>(initialRoute.view);
  const [prevView, setPrevView] = useState<AppView>('home');
  const [discoverFilters, setDiscoverFilters] = useState<{
    genre: string;
    season: string | null;
    year: number | null;
  }>({
    genre: initialRoute.genre || 'All',
    season: initialRoute.season || null,
    year: initialRoute.year || null,
  });

  // Firebase Auth readiness gate
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Active profile (Cloud Google user OR Guest/local profile)
  const [user, setUser] = useState<UserProfile>(() => loadActiveProfile());
  const [accounts, setAccounts] = useState<UserProfile[]>(() => loadAccounts());
  const [userData, setUserData] = useState<UserDataBundle>(() => loadUserData(loadActiveProfile().id));

  // Throttle cloud progress saves (>= 8s unless paused/completed)
  const lastCloudProgressWriteRef = useRef<number>(0);

  // Metadata state
  const [catalog, setCatalog] = useState<HomeCatalogResponse | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [schedule, setSchedule] = useState<AiringScheduleItem[]>([]);
  const [scheduleLoading, setScheduleLoading] = useState(true);

  // Overlays & watch state
  const [accountOpen, setAccountOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedAnime, setSelectedAnime] = useState<AnimeMedia | null>(null);
  const [watchMedia, setWatchMedia] = useState<AnimeMedia | null>(null);
  const [watchEpisode, setWatchEpisode] = useState(initialRoute.episode || 1);
  const [watchLoading, setWatchLoading] = useState(initialRoute.view === 'watch');
  const [toast, setToast] = useState<string | null>(null);
  const [signInPromptTrigger, setSignInPromptTrigger] = useState(0);
  const [signInPromptMsg, setSignInPromptMsg] = useState<string | null>(null);

  // Streaming provider state (gogoanime.com.by -> MegaPlay HLS)
  const [watchAudio, setWatchAudio] = useState<StreamAudio>('sub');
  const [streamSource, setStreamSource] = useState<CustomStreamSource | null>(null);
  const [streamContext, setStreamContext] = useState<{
    animeId: number;
    episode: number;
    audio: StreamAudio;
  } | null>(null);
  const [streamSeries, setStreamSeries] = useState<StreamSeries | null>(null);
  const [streamSubtitles, setStreamSubtitles] = useState<
    { url: string; label: string; default?: boolean }[]
  >([]);
  const [streamIntro, setStreamIntro] = useState<{ start: number; end: number } | null>(null);
  const [streamLoading, setStreamLoading] = useState(false);
  const [streamError, setStreamError] = useState<{
    message: string;
    animeId: number;
    episode: number;
    audio: StreamAudio;
  } | null>(null);
  const [streamReloadNonce, setStreamReloadNonce] = useState(0);
  const [watchServer, setWatchServer] = useState<StreamServerId>(() => loadStreamServer());
  const [streamSwitching, setStreamSwitching] = useState(false);
  const streamRequestRef = useRef(0);
  // Last request that actually produced the source currently on screen.
  const activeStreamRef = useRef<{
    animeId: number;
    episode: number;
    audio: StreamAudio;
    requestedServer: StreamServerId;
    reloadNonce: number;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  // Remember the preferred stream server across episodes and sessions.
  useEffect(() => {
    saveStreamServer(watchServer);
  }, [watchServer]);

  const handleServerChange = useCallback((server: StreamServerId) => {
    setWatchServer(server);
  }, []);

  // Sync theme to documentElement
  useEffect(() => {
    saveTheme(theme);
  }, [theme]);

  // Global Cmd/Ctrl+K or '/' shortcut to open Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (!inField && e.key === '/') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Surface any error returned from a redirect-based Google sign-in
  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
      setAuthError(msg);
    });
  }, []);

  // Subscribe to Firebase Auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);

      if (fbUser && fbUser.email) {
        try {
          const initialTheme = loadTheme();
          const initialInterests = loadActiveProfile().interests;
          const profileDoc = await ensureCloudUserProfile({
            uid: fbUser.uid,
            displayName: fbUser.displayName || fbUser.email.split('@')[0] || 'Anime Fan',
            email: fbUser.email,
            interests: initialInterests.length ? initialInterests : ['Action', 'Sci-Fi', 'Fantasy'],
            theme: initialTheme,
          });
          setUser({
            id: fbUser.uid,
            name: profileDoc.displayName,
            isGuest: false,
            avatarColor: '#ff5a5f',
            useMascotAvatar: true,
            interests: profileDoc.interests,
            createdAt: Date.now(),
          });
          setTheme(profileDoc.theme);
          const cloudBundle = await loadCloudUserData(fbUser.uid);
          setUserData(cloudBundle);
        } catch (err) {
          console.error('Cloud profile sync failed:', err);
          showToast('Cloud sync unavailable — using local data.');
        }
      }
    });
    return unsubscribe;
  }, [showToast]);

  // Persist local data when NOT using Firebase cloud user
  useEffect(() => {
    if (!firebaseUser) {
      saveUserData(user.id, userData);
    }
  }, [firebaseUser, user.id, userData]);

  // Fetch initial home catalog and weekly schedule
  useEffect(() => {
    let mounted = true;
    fetchHomeCatalog().then((data) => {
      if (mounted) {
        setCatalog(data);
        setCatalogLoading(false);
      }
    });
    fetchWeeklySchedule().then((data) => {
      if (mounted) {
        setSchedule(data.schedule);
        setScheduleLoading(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Open anime detail sheet directly when visiting /anime/:slug
  useEffect(() => {
    if (!initialRoute.animeSlug) return;
    let cancelled = false;
    fetch(`/api/anime/by-slug/${encodeURIComponent(initialRoute.animeSlug)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { media?: AnimeMedia } | null) => {
        if (!cancelled && data?.media) {
          setSelectedAnime(data.media);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore watch view on direct load / refresh of /watch/:animeId/:episode
  useEffect(() => {
    if (initialRoute.view !== 'watch' || !initialRoute.animeId) return;
    let cancelled = false;
    setWatchLoading(true);
    setWatchEpisode(initialRoute.episode || 1);
    fetchAnimeDetails(initialRoute.animeId)
      .then((detailed) => {
        if (cancelled) return;
        setWatchMedia(detailed);
        setWatchLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setWatchLoading(false);
        setActiveView('home');
        window.history.replaceState({}, '', '/');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep URL episode in sync when switching episodes inside the Watch view
  useEffect(() => {
    if (activeView !== 'watch' || !watchMedia) return;
    const targetPath = buildRoutePath('watch', watchMedia.id, watchEpisode);
    if (window.location.pathname !== targetPath) {
      window.history.replaceState({}, '', targetPath);
    }
  }, [activeView, watchMedia, watchEpisode]);

  // Support browser Back / Forward navigation
  useEffect(() => {
    const onPopState = () => {
      const route = parseRoute(window.location.pathname);
      setActiveView(route.view);
      if (route.view === 'discover') {
        setDiscoverFilters({
          genre: route.genre || 'All',
          season: route.season || null,
          year: route.year || null,
        });
      }
      if (route.view === 'watch' && route.animeId) {
        const nextEp = route.episode || 1;
        setWatchEpisode(nextEp);
        if (watchMedia?.id !== route.animeId) {
          setWatchLoading(true);
          fetchAnimeDetails(route.animeId)
            .then((detailed) => {
              setWatchMedia(detailed);
              setWatchLoading(false);
            })
            .catch(() => {
              setWatchLoading(false);
              setActiveView('home');
            });
        }
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [watchMedia?.id]);

  const navigate = useCallback((next: AppView) => {
    setActiveView((current) => {
      if (current !== 'watch') setPrevView(current);
      return next;
    });
    if (next === 'discover') {
      setDiscoverFilters({ genre: 'All', season: null, year: null });
    }
    const targetPath = buildRoutePath(next);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleDiscoverFilterChange = useCallback(
    (filters: { genre: string; season: string | null; year: number | null }) => {
      setDiscoverFilters(filters);
      let targetPath = '/discover';
      if (filters.season && filters.year) {
        targetPath = `/season/${filters.season.toLowerCase()}-${filters.year}`;
      } else if (filters.genre && filters.genre !== 'All') {
        targetPath = `/genre/${slugifySimple(filters.genre)}`;
      }
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    },
    []
  );

  const allKnownMedia = useMemo(() => {
    const map = new Map<number, AnimeMedia>();
    if (catalog) {
      [
        ...catalog.trending,
        ...catalog.popular,
        ...catalog.topRated,
        ...catalog.upcoming,
        ...catalog.movies,
      ].forEach((m) => map.set(m.id, m));
    }
    schedule.forEach((s) => {
      if (!map.has(s.media.id)) map.set(s.media.id, s.media);
    });
    if (watchMedia) map.set(watchMedia.id, watchMedia);
    if (selectedAnime) map.set(selectedAnime.id, selectedAnime);
    return map;
  }, [catalog, schedule, watchMedia, selectedAnime]);

  const watchlistItems = useMemo(() => {
    return userData.watchlist
      .map((id) => allKnownMedia.get(id))
      .filter((m): m is AnimeMedia => Boolean(m));
  }, [userData.watchlist, allKnownMedia]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      if (authReady && firebaseUser) {
        void updateCloudUserPrefs(firebaseUser.uid, { theme: next }).catch(() => {});
      }
      return next;
    });
  }, [authReady, firebaseUser]);

  const handleToggleSave = useCallback(
    (media: AnimeMedia) => {
      if (user.isGuest) {
        setSignInPromptMsg('Sign in to bookmark your favorite anime!');
        setSignInPromptTrigger((n) => n + 1);
        return;
      }
      const willSave = !userData.watchlist.includes(media.id);
      setUserData((prev) => toggleWatchlistItem(prev, media.id));
      showToast(willSave ? 'Saved to watchlist' : 'Removed from watchlist');
      if (authReady && firebaseUser) {
        void setCloudWatchlistItem(firebaseUser.uid, media, willSave).catch(() => {});
      }
    },
    [user.isGuest, userData.watchlist, showToast, authReady, firebaseUser]
  );

  const handlePlayAnime = useCallback(
    async (media: AnimeMedia, episode = 1) => {
      setSelectedAnime(null);
      setSearchOpen(false);
      setPrevView(activeView === 'watch' ? prevView : activeView);
      setActiveView('watch');
      setWatchEpisode(episode);
      setWatchMedia(media);
      setWatchLoading(true);
      const targetPath = buildRoutePath('watch', media.id, episode);
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
      const historyEntry = userData.history.find((h) => h.animeId === media.id);
      setWatchAudio(historyEntry?.audio === 'dub' ? 'dub' : 'sub');
      setStreamReloadNonce((n) => n + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });

      const detailed = await fetchAnimeDetails(media.id);
      setWatchMedia(detailed);
      setWatchLoading(false);
    },
    [activeView, prevView, userData.history]
  );

  // Load the provider's series mapping (episode list, sub/dub availability) for the watch view.
  useEffect(() => {
    if (activeView !== 'watch' || !watchMedia) return;
    const animeId = watchMedia.id;
    let cancelled = false;
    setStreamSeries(null);
    fetchStreamSeries(animeId)
      .then((series) => {
        if (!cancelled) setStreamSeries(series);
      })
      .catch(() => {
        if (!cancelled) setStreamSeries(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeView, watchMedia?.id]);

  // Resolve the actual playable stream whenever the anime, episode, audio track or
  // selected server changes.
  useEffect(() => {
    if (activeView !== 'watch' || !watchMedia) return;
    const animeId = watchMedia.id;
    const active = activeStreamRef.current;
    const sameContent = Boolean(
      active &&
        active.animeId === animeId &&
        active.episode === watchEpisode &&
        active.audio === watchAudio
    );
    // Nothing changed since this stream was resolved (e.g. a failed server switch
    // restored the previous selection): keep the player that is already on screen.
    if (
      sameContent &&
      active &&
      active.requestedServer === watchServer &&
      active.reloadNonce === streamReloadNonce
    ) {
      setStreamSwitching(false);
      setStreamLoading(false);
      return;
    }
    // A server switch keeps the current player mounted so playback position survives;
    // the new source replaces it once it resolves.
    const isServerSwitch = sameContent && active?.reloadNonce === streamReloadNonce;
    const requestId = ++streamRequestRef.current;
    const controller = new AbortController();
    setStreamLoading(true);
    setStreamError(null);
    if (isServerSwitch) {
      setStreamSwitching(true);
    } else {
      // The current player is about to be replaced, so nothing is active on screen
      // anymore. Clearing this also makes returning to a previous episode/audio
      // re-resolve instead of hitting the "already active" skip below.
      activeStreamRef.current = null;
      setStreamSwitching(false);
      setStreamSource(null);
      setStreamContext(null);
      setStreamSubtitles([]);
      setStreamIntro(null);
    }

    const run = async () => {
      try {
        let data: EpisodeStreamResponse;
        try {
          data = await fetchEpisodeStream(
            animeId,
            watchEpisode,
            watchAudio,
            watchServer,
            controller.signal
          );
        } catch (err) {
          if (!isServerSwitch && err instanceof StreamApiError && err.code === 'dub_unavailable' && watchAudio === 'dub') {
            if (requestId !== streamRequestRef.current) return;
            showToast('Dub is not available for this episode — switching to sub.');
            setStreamLoading(false);
            setWatchAudio('sub');
            return;
          }
          if (!isServerSwitch && err instanceof StreamApiError && err.code === 'sub_unavailable' && watchAudio === 'sub') {
            if (requestId !== streamRequestRef.current) return;
            showToast('Sub is not available for this episode — switching to dub.');
            setStreamLoading(false);
            setWatchAudio('dub');
            return;
          }
          throw err;
        }
        if (requestId !== streamRequestRef.current) return;
        activeStreamRef.current = {
          animeId,
          episode: watchEpisode,
          audio: watchAudio,
          requestedServer: watchServer,
          reloadNonce: streamReloadNonce,
        };
        setStreamSource({
          url: data.source.url,
          type: data.source.type,
          label: data.source.label,
          audio: data.source.audio,
          updatedAt: data.source.updatedAt || Date.now(),
          server: data.server,
        });
        // Browsers can only render WebVTT tracks; ASS/SRT tracks and thumbnails are ignored.
        const vttTracks = data.subtitles.filter(
          (t) => !/thumbnail/i.test(t.kind) && /\.vtt(\?|$)/i.test(t.file)
        );
        const providerDefault = vttTracks.findIndex((t) => t.default);
        const englishDefault = vttTracks.findIndex((t) => /\benglish\b/i.test(t.label));
        const defaultTrackIndex =
          providerDefault >= 0 ? providerDefault : englishDefault >= 0 ? englishDefault : 0;
        setStreamSubtitles(
          vttTracks.map((t, idx) => ({
            url: proxiedSubtitleUrl(t),
            label: t.label || 'Subtitles',
            default: idx === defaultTrackIndex,
          }))
        );
        setStreamIntro(data.intro);
        setStreamContext({ animeId, episode: watchEpisode, audio: watchAudio });
        setStreamLoading(false);
        setStreamSwitching(false);
        setStreamError(null);
      } catch (err) {
        if (controller.signal.aborted || requestId !== streamRequestRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (isServerSwitch && active) {
          // Keep the working stream on screen and restore the previous selection.
          showToast(
            `${streamServerLabel(watchServer)} failed — keeping ${streamServerLabel(
              active.requestedServer
            )}.`
          );
          setStreamLoading(false);
          setStreamSwitching(false);
          if (watchServer !== active.requestedServer) {
            setWatchServer(active.requestedServer);
          }
          return;
        }
        activeStreamRef.current = null;
        setStreamError({
          message: streamErrorMessage(err),
          animeId,
          episode: watchEpisode,
          audio: watchAudio,
        });
        setStreamLoading(false);
        setStreamSwitching(false);
      }
    };
    void run();
    return () => controller.abort();
  }, [activeView, watchMedia?.id, watchEpisode, watchAudio, watchServer, streamReloadNonce, showToast]);

  const handlePlayHistory = useCallback(
    (entry: WatchHistoryEntry) => {
      const existing = allKnownMedia.get(entry.animeId);
      const media: AnimeMedia = existing || {
        id: entry.animeId,
        title: { english: entry.title, romaji: entry.title, native: null },
        description: '',
        coverImage: { extraLarge: entry.coverImage, large: entry.coverImage, color: null },
        bannerImage: entry.bannerImage,
        format: 'TV',
        status: 'RELEASING',
        episodes: entry.totalEpisodes,
        duration: 24,
        season: null,
        seasonYear: null,
        averageScore: null,
        popularity: 0,
        genres: entry.genres,
        studios: [],
        nextAiringEpisode: null,
        trailer: null,
      };
      handlePlayAnime(media, entry.episode);
    },
    [allKnownMedia, handlePlayAnime]
  );

  const handleProgress = useCallback(
    (currentTime: number, duration: number, audio: StreamAudio) => {
      if (user.isGuest || !watchMedia || duration <= 0) return;
      const completed = currentTime / duration >= 0.92;
      const entry: WatchHistoryEntry = {
        animeId: watchMedia.id,
        title: getDisplayTitle(watchMedia),
        coverImage: watchMedia.coverImage.large || watchMedia.coverImage.extraLarge,
        bannerImage: watchMedia.bannerImage,
        genres: watchMedia.genres,
        episode: watchEpisode,
        totalEpisodes: watchMedia.episodes,
        currentTime,
        duration,
        audio,
        updatedAt: Date.now(),
        completed,
      };
      setUserData((prev) => upsertWatchHistory(prev, entry));

      if (authReady && firebaseUser) {
        const now = Date.now();
        if (completed || now - lastCloudProgressWriteRef.current >= 8000) {
          lastCloudProgressWriteRef.current = now;
          void saveCloudWatchHistory(firebaseUser.uid, entry).catch(() => {});
        }
      }
    },
    [user.isGuest, watchMedia, watchEpisode, authReady, firebaseUser]
  );

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Signed in with Google');
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setAuthError(
            redirectErr instanceof Error ? redirectErr.message : 'Unable to redirect to Google sign-in.'
          );
          return;
        }
      }
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOut(auth);
      const guest = switchToGuest();
      setUser(guest);
      setUserData(loadUserData(guest.id));
      showToast('Signed out to Guest Mode');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSwitchAccount = (profile: UserProfile) => {
    saveActiveProfile(profile);
    setUser(profile);
    setUserData(loadUserData(profile.id));
    showToast(`Signed in as ${profile.name}`);
  };

  const handleCreateAccount = (name: string, interests: string[]) => {
    const profile = createAccountProfile(name, interests);
    setAccounts(loadAccounts());
    setUser(profile);
    setUserData(loadUserData(profile.id));
    showToast(`Welcome, ${profile.name}`);
  };

  const handleSwitchGuest = () => {
    const guest = switchToGuest();
    setUser(guest);
    setUserData(loadUserData(guest.id));
    showToast('Switched to Guest Mode');
  };

  const handleUpdateInterests = (interests: string[]) => {
    if (authReady && firebaseUser) {
      setUser((prev) => ({ ...prev, interests }));
      void updateCloudUserPrefs(firebaseUser.uid, { interests }).catch(() => {});
      return;
    }
    const updated = updateProfileInterests(user, interests);
    setUser(updated);
    setAccounts(loadAccounts());
  };

  const handleRemoveHistory = (animeId: number) => {
    setUserData((prev) => removeWatchHistoryItem(prev, animeId));
    showToast('Removed from history');
    if (authReady && firebaseUser) {
      void deleteCloudWatchHistory(firebaseUser.uid, animeId).catch(() => {});
    }
  };

  const handleClearHistory = () => {
    const ids = userData.history.map((h) => h.animeId);
    setUserData((prev) => ({ ...prev, history: [] }));
    showToast('Watch history cleared');
    if (authReady && firebaseUser) {
      ids.forEach((id) => {
        void deleteCloudWatchHistory(firebaseUser.uid, id).catch(() => {});
      });
    }
  };

  const handleExportData = () => {
    const content = exportPortableBackup(user, userData);
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `anime-type-backup-${user.name.toLowerCase().replace(/\s+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exported');
  };

  const handleImportData = (jsonText: string): boolean => {
    const parsed = parsePortableBackup(jsonText);
    if (!parsed) return false;
    setUserData(parsed.data);
    if (parsed.profile?.interests?.length) {
      handleUpdateInterests(parsed.profile.interests);
    }
    showToast('Backup restored');
    return true;
  };

  const currentWatchHistory = watchMedia
    ? userData.history.find((h) => h.animeId === watchMedia.id)
    : undefined;
  const currentCustomSource = watchMedia
    ? userData.customStreams[`${watchMedia.id}:${watchEpisode}`] || null
    : null;

  // Only expose stream data that belongs to the anime/episode/audio currently on screen.
  // This closes the one-render gap between changing episodes and the resolve effect running.
  const streamContextMatches = Boolean(
    streamContext &&
      watchMedia &&
      streamContext.animeId === watchMedia.id &&
      streamContext.episode === watchEpisode &&
      streamContext.audio === watchAudio
  );
  const activeStreamSource = streamContextMatches ? streamSource : null;
  const activeStreamSeries =
    streamSeries && watchMedia && streamSeries.animeId === watchMedia.id ? streamSeries : null;
  const activeStreamError =
    streamError &&
    watchMedia &&
    streamError.animeId === watchMedia.id &&
    streamError.episode === watchEpisode &&
    streamError.audio === watchAudio
      ? streamError.message
      : null;

  const isHome = activeView === 'home';

  return (
    <MotionConfig reducedMotion="user">
      <div className="ambient-canvas flex min-h-dvh flex-col overflow-x-clip bg-[#F5F6FA] text-[#0E1117] transition-colors duration-300 dark:bg-[#0A0B0F] dark:text-[#F4F5F8]">
        <HeaderNav
          activeView={activeView}
          onNavigate={navigate}
          user={user}
          onOpenAccount={() => setAccountOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
        />

        <main
          className={
            isHome
              ? 'w-full flex-1 pb-20 md:pb-8'
              : 'mx-auto w-full max-w-[1380px] flex-1 px-4 pb-20 pt-5 sm:px-6 sm:pt-7 md:pb-8 lg:px-8'
          }
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeView === 'watch' ? `watch-${watchMedia?.id || 0}` : activeView}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeView === 'home' && (
                <HomeView
                  catalog={catalog}
                  loading={catalogLoading}
                  user={user}
                  history={userData.history}
                  watchlist={userData.watchlist}
                  onSelectAnime={setSelectedAnime}
                  onPlayAnime={handlePlayAnime}
                  onToggleSave={handleToggleSave}
                  onOpenInterests={() => setAccountOpen(true)}
                  onOpenSchedule={() => navigate('schedule')}
                  onOpenHistory={() => navigate('history')}
                />
              )}

              {activeView === 'discover' && (
                <Suspense
                  fallback={
                    <div className="flex min-h-[40vh] items-center justify-center">
                      <div className="h-9 w-9 animate-spin rounded-full border-2 border-black/15 border-t-[#FF5A5F] dark:border-white/20" />
                    </div>
                  }
                >
                  <DiscoverView
                    history={userData.history}
                    watchlist={userData.watchlist}
                    initialGenre={discoverFilters.genre}
                    initialSeason={discoverFilters.season}
                    initialYear={discoverFilters.year}
                    onFilterChange={handleDiscoverFilterChange}
                    onSelectAnime={setSelectedAnime}
                    onPlayAnime={handlePlayAnime}
                    onToggleSave={handleToggleSave}
                  />
                </Suspense>
              )}

              {activeView === 'schedule' && (
                <Suspense
                  fallback={
                    <div className="flex min-h-[40vh] items-center justify-center">
                      <div className="h-9 w-9 animate-spin rounded-full border-2 border-black/15 border-t-[#FF5A5F] dark:border-white/20" />
                    </div>
                  }
                >
                  <ScheduleView
                    schedule={schedule}
                    loading={scheduleLoading}
                    onSelectAnime={setSelectedAnime}
                    onPlayAnime={handlePlayAnime}
                  />
                </Suspense>
              )}

              {activeView === 'history' && (
                <HistoryView
                  isGuest={user.isGuest}
                  history={userData.history}
                  watchlistItems={watchlistItems}
                  watchlistIds={userData.watchlist}
                  onPlayHistory={handlePlayHistory}
                  onRemoveHistory={handleRemoveHistory}
                  onClearHistory={handleClearHistory}
                  onSelectAnime={setSelectedAnime}
                  onPlayAnime={handlePlayAnime}
                  onToggleSave={handleToggleSave}
                  onOpenDiscover={() => navigate('discover')}
                  onSignIn={() => setAccountOpen(true)}
                />
              )}

              {activeView === 'watch' && (
                <Suspense
                  fallback={
                    <div className="flex min-h-[50vh] items-center justify-center">
                      <div className="h-10 w-10 animate-spin rounded-full border-2 border-black/15 border-t-[#FF5A5F] dark:border-white/20" />
                    </div>
                  }
                >
                  <WatchView
                    media={watchMedia}
                    episode={watchEpisode}
                    loading={watchLoading}
                    historyEntry={currentWatchHistory}
                    customSource={currentCustomSource || activeStreamSource}
                    subtitles={currentCustomSource || !streamContextMatches ? [] : streamSubtitles}
                    intro={currentCustomSource || !streamContextMatches ? null : streamIntro}
                    streamLoading={
                      streamLoading && !currentCustomSource && !activeStreamSource && !activeStreamError
                    }
                    streamError={activeStreamError}
                    streamSeries={activeStreamSeries}
                    audio={watchAudio}
                    server={watchServer}
                    serverSwitching={streamSwitching}
                    isSaved={watchMedia ? userData.watchlist.includes(watchMedia.id) : false}
                    onBack={() => navigate(prevView)}
                    onEpisodeChange={setWatchEpisode}
                    onAudioChange={setWatchAudio}
                    onServerChange={handleServerChange}
                    onRetryStream={() => setStreamReloadNonce((n) => n + 1)}
                    onProgress={handleProgress}
                    onToggleSave={handleToggleSave}
                    onSelectAnime={setSelectedAnime}
                    onPlayAnime={handlePlayAnime}
                  />
                </Suspense>
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="hidden border-t border-black/[0.07] py-6 md:block dark:border-white/[0.07]">
          <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-4 px-6 text-xs text-[#525B70] lg:px-8 dark:text-[#9AA3B5]">
            <div className="flex items-center gap-2.5">
              <BrandIcon size={22} />
              <span className="font-display font-semibold text-[#0E1117] dark:text-white">
                Anime Type
              </span>
            </div>
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() => navigate('home')}
                className="hover:text-[#0E1117] dark:hover:text-white"
              >
                Home
              </button>
              <button
                type="button"
                onClick={() => navigate('discover')}
                className="hover:text-[#0E1117] dark:hover:text-white"
              >
                Discover
              </button>
              <button
                type="button"
                onClick={() => navigate('schedule')}
                className="hover:text-[#0E1117] dark:hover:text-white"
              >
                Schedule
              </button>
              <button
                type="button"
                onClick={() => setAccountOpen(true)}
                className="hover:text-[#0E1117] dark:hover:text-white"
              >
                Preferences
              </button>
            </div>
          </div>
        </footer>

        <SearchOverlay
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSelectAnime={setSelectedAnime}
          onPlayAnime={handlePlayAnime}
          onOpenDiscover={() => navigate('discover')}
        />

        <AccountSheet
          open={accountOpen}
          onClose={() => setAccountOpen(false)}
          user={user}
          isCloudSignedIn={Boolean(firebaseUser)}
          authBusy={authBusy}
          authError={authError}
          accounts={accounts}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleGoogleSignOut}
          onSwitchAccount={handleSwitchAccount}
          onCreateAccount={handleCreateAccount}
          onSwitchGuest={handleSwitchGuest}
          onUpdateInterests={handleUpdateInterests}
          onExportData={handleExportData}
          onImportData={handleImportData}
        />

        <AnimeDetailSheet
          media={selectedAnime}
          onClose={() => setSelectedAnime(null)}
          onWatch={handlePlayAnime}
          isSaved={selectedAnime ? userData.watchlist.includes(selectedAnime.id) : false}
          onToggleSave={handleToggleSave}
          historyEntry={
            selectedAnime
              ? userData.history.find((h) => h.animeId === selectedAnime.id)
              : undefined
          }
        />

        <SignInMascotReminder
          isGuest={user.isGuest}
          isWatching={activeView === 'watch'}
          promptTrigger={signInPromptTrigger}
          promptMessage={signInPromptMsg}
          onSignIn={() => {
            setSignInPromptMsg(null);
            setAccountOpen(true);
          }}
        />

        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: 16, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 460, damping: 32 }}
              className="glass-strong pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full px-5 py-2.5 text-xs font-semibold text-[#0E1117] shadow-xl md:bottom-6 dark:text-white"
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
