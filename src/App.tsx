import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  type AiringScheduleItem,
  type AnimeMedia,
  type AppView,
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
  type UserDataBundle,
  createAccountProfile,
  exportPortableBackup,
  loadAccounts,
  loadActiveProfile,
  loadTheme,
  loadUserData,
  parsePortableBackup,
  removeWatchHistoryItem,
  saveActiveProfile,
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
import { HomeView } from './views/HomeView';
import { DiscoverView } from './views/DiscoverView';
import { ScheduleView } from './views/ScheduleView';
import { HistoryView } from './views/HistoryView';
import { WatchView } from './views/WatchView';

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [activeView, setActiveView] = useState<AppView>('home');
  const [prevView, setPrevView] = useState<AppView>('home');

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
  const [watchEpisode, setWatchEpisode] = useState(1);
  const [watchLoading, setWatchLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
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

  const navigate = useCallback((next: AppView) => {
    setActiveView((current) => {
      if (current !== 'watch') setPrevView(current);
      return next;
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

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
      const willSave = !userData.watchlist.includes(media.id);
      setUserData((prev) => toggleWatchlistItem(prev, media.id));
      showToast(willSave ? 'Saved to watchlist' : 'Removed from watchlist');
      if (authReady && firebaseUser) {
        void setCloudWatchlistItem(firebaseUser.uid, media, willSave).catch(() => {});
      }
    },
    [userData.watchlist, showToast, authReady, firebaseUser]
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
      window.scrollTo({ top: 0, behavior: 'smooth' });

      const detailed = await fetchAnimeDetails(media.id);
      setWatchMedia(detailed);
      setWatchLoading(false);
    },
    [activeView, prevView]
  );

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
      if (!watchMedia || duration <= 0) return;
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
    [watchMedia, watchEpisode, authReady, firebaseUser]
  );

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Signed in with Google');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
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
                <DiscoverView
                  history={userData.history}
                  watchlist={userData.watchlist}
                  onSelectAnime={setSelectedAnime}
                  onPlayAnime={handlePlayAnime}
                  onToggleSave={handleToggleSave}
                />
              )}

              {activeView === 'schedule' && (
                <ScheduleView
                  schedule={schedule}
                  loading={scheduleLoading}
                  onSelectAnime={setSelectedAnime}
                  onPlayAnime={handlePlayAnime}
                />
              )}

              {activeView === 'history' && (
                <HistoryView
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
                />
              )}

              {activeView === 'watch' && (
                <WatchView
                  media={watchMedia}
                  episode={watchEpisode}
                  loading={watchLoading}
                  historyEntry={currentWatchHistory}
                  customSource={currentCustomSource}
                  isSaved={watchMedia ? userData.watchlist.includes(watchMedia.id) : false}
                  onBack={() => navigate(prevView)}
                  onEpisodeChange={setWatchEpisode}
                  onProgress={handleProgress}
                  onToggleSave={handleToggleSave}
                  onSelectAnime={setSelectedAnime}
                  onPlayAnime={handlePlayAnime}
                />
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
              <span aria-hidden="true">·</span>
              <span>Portable glassmorphic anime streaming</span>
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
