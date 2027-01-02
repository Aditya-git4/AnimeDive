import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AtSign,
  Check,
  Cloud,
  Download,
  LogOut,
  Moon,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import {
  ANIME_GENRES,
  HINDI_GENRES,
  type SiteMode,
  type ThemeMode,
  type UserProfile,
} from '../types/anime';
import { PROFILE_AVATARS, getAvatarUrl } from '../data/avatars';
import { BrandIcon } from './BrandIcon';

interface AccountSheetProps {
  open: boolean;
  siteMode: SiteMode;
  onClose: () => void;
  user: UserProfile;
  isCloudSignedIn: boolean;
  authBusy: boolean;
  authError: string | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onGoogleSignIn: () => void;
  onGoogleRedirectSignIn?: () => void;
  onGoogleSignOut: () => void;
  onUpdateAvatar: (avatarId: string) => void;
  onUpdateHandle: (rawHandle: string) => Promise<{ ok: true; handle: string } | { ok: false; error: string }>;
  onUpdateInterests: (interests: string[]) => void;
  onExportData: () => void;
  onImportData: (jsonText: string) => boolean;
}

export function AccountSheet({
  open,
  siteMode,
  onClose,
  user,
  isCloudSignedIn,
  authBusy,
  authError,
  theme,
  onToggleTheme,
  onGoogleSignIn,
  onGoogleRedirectSignIn,
  onGoogleSignOut,
  onUpdateAvatar,
  onUpdateHandle,
  onUpdateInterests,
  onExportData,
  onImportData,
}: AccountSheetProps) {
  const [mode, setMode] = useState<'profile' | 'signin'>('profile');
  const [handleInput, setHandleInput] = useState(user.handle || '');
  const [handleBusy, setHandleBusy] = useState(false);
  const [handleNotice, setHandleNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isHindi = siteMode === 'hi';
  const genres = isHindi ? HINDI_GENRES : ANIME_GENRES;
  const activeAvatarUrl = isCloudSignedIn ? getAvatarUrl(user.avatarId) : null;

  useEffect(() => {
    setHandleInput(user.handle || '');
  }, [user.handle, open]);

  const toggleInterest = (genre: string) => {
    const next = user.interests.includes(genre)
      ? user.interests.filter((g) => g !== genre)
      : [...user.interests, genre];
    onUpdateInterests(next);
  };

  const handleSaveHandle = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = handleInput.trim().toLowerCase().replace(/^@+/, '');
    if (!trimmed) return;
    setHandleBusy(true);
    setHandleNotice(null);
    const res = await onUpdateHandle(trimmed);
    setHandleBusy(false);
    if (res.ok) {
      setHandleInput(res.handle);
      setHandleNotice({ type: 'ok', text: `ID updated to @${res.handle}` });
    } else {
      setHandleNotice({ type: 'err', text: res.error });
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const ok = onImportData(String(reader.result || ''));
      setBackupNotice(ok ? 'Backup imported.' : 'Could not read backup file.');
      window.setTimeout(() => setBackupNotice(null), 3000);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/55 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, y: 40, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 32, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="glass-strong relative z-10 max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl p-6 shadow-2xl sm:rounded-3xl"
            role="dialog"
            aria-modal="true"
            aria-label="Account and Preferences"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-black/15 sm:hidden dark:bg-white/20" />

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {activeAvatarUrl ? (
                  <img
                    src={activeAvatarUrl}
                    alt={user.name}
                    className="h-[42px] w-[42px] rounded-xl object-cover ring-2 ring-[#FF5A5F]/40"
                  />
                ) : (
                  <BrandIcon size={42} />
                )}
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0E1117] dark:text-white">
                    {user.isGuest ? 'Guest Mode' : user.handle ? `@${user.handle}` : user.name}
                  </h2>
                  <p className="flex items-center gap-1.5 text-xs text-[#525B70] dark:text-[#9AA3B5]">
                    {isCloudSignedIn ? (
                      <>
                        <Cloud className="h-3 w-3 text-[#FF5A5F]" />
                        {isHindi ? 'Hindi mode · synced across devices' : 'Synced across devices'}
                      </>
                    ) : isHindi ? (
                      'Hindi mode · stored locally on this device'
                    ) : (
                      'Stored locally on this device'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close account panel"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/[0.06] text-[#0E1117] transition-transform active:scale-90 dark:bg-white/10 dark:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-1 rounded-2xl bg-black/[0.06] p-1 dark:bg-white/[0.07]">
              <button
                type="button"
                onClick={() => setMode('profile')}
                className={`rounded-xl py-2 text-xs font-semibold transition-all ${
                  mode === 'profile'
                    ? 'bg-white text-[#0E1117] shadow-sm dark:bg-[#1E222E] dark:text-white'
                    : 'text-[#525B70] dark:text-[#9AA3B5]'
                }`}
              >
                Interests & Display
              </button>
              <button
                type="button"
                onClick={() => setMode('signin')}
                className={`rounded-xl py-2 text-xs font-semibold transition-all ${
                  mode === 'signin'
                    ? 'bg-white text-[#0E1117] shadow-sm dark:bg-[#1E222E] dark:text-white'
                    : 'text-[#525B70] dark:text-[#9AA3B5]'
                }`}
              >
                {isCloudSignedIn ? 'Profile & Sync' : 'Sign In & Sync'}
              </button>
            </div>

            {mode === 'profile' ? (
              <div className="mt-6 space-y-6">
                <div className="flex items-center justify-between border-b border-black/[0.08] pb-5 dark:border-white/[0.09]">
                  <div>
                    <p className="text-sm font-semibold text-[#0E1117] dark:text-white">
                      Appearance
                    </p>
                    <p className="text-xs text-[#525B70] dark:text-[#9AA3B5]">
                      {theme === 'dark' ? 'Obsidian dark glass' : 'Crisp daylight glass'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    className="inline-flex items-center gap-2 rounded-full bg-black/[0.06] px-4 py-2 text-xs font-semibold text-[#0E1117] transition-transform active:scale-95 dark:bg-white/10 dark:text-white"
                  >
                    {theme === 'dark' ? (
                      <>
                        <Sun className="h-3.5 w-3.5" />
                        Light
                      </>
                    ) : (
                      <>
                        <Moon className="h-3.5 w-3.5" />
                        Dark
                      </>
                    )}
                  </button>
                </div>

                <div>
                  <div className="mb-3 flex items-baseline justify-between">
                    <p className="text-sm font-semibold text-[#0E1117] dark:text-white">
                      Your Interests
                    </p>
                    <span className="text-xs text-[#525B70] dark:text-[#9AA3B5]">
                      {isHindi ? 'Powers Hindi-dub homepage picks' : 'Powers top homepage picks'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {genres.map((genre) => {
                      const active = user.interests.includes(genre);
                      return (
                        <button
                          key={genre}
                          type="button"
                          onClick={() => toggleInterest(genre)}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all active:scale-95 ${
                            active
                              ? 'bg-[#FF5A5F] text-white shadow-sm'
                              : 'bg-black/[0.05] text-[#0E1117] hover:bg-black/[0.1] dark:bg-white/[0.08] dark:text-[#E2E6F0] dark:hover:bg-white/[0.14]'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" strokeWidth={2.6} />}
                          {genre}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-black/[0.08] pt-5 dark:border-white/[0.09]">
                  <p className="mb-2 text-sm font-semibold text-[#0E1117] dark:text-white">
                    Portable Watch Data
                  </p>
                  <p className="mb-3 text-xs text-[#525B70] dark:text-[#9AA3B5]">
                    {isHindi
                      ? 'Export or restore your Hindi-mode watch history, watchlist, and interests anytime.'
                      : 'Export or restore your watch history, watchlist, and interests anytime.'}
                  </p>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={onExportData}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-black/[0.06] px-3.5 py-2 text-xs font-semibold text-[#0E1117] transition-transform active:scale-95 dark:bg-white/10 dark:text-white"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-black/[0.06] px-3.5 py-2 text-xs font-semibold text-[#0E1117] transition-transform active:scale-95 dark:bg-white/10 dark:text-white"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Import JSON
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </div>
                  {backupNotice && (
                    <p className="mt-2 text-xs font-medium text-[#D93841] dark:text-[#FF7074]">
                      {backupNotice}
                    </p>
                  )}
                </div>
              </div>
            ) : !isCloudSignedIn ? (
              /* Signed-out state: ONLY the Google Sign-In option (no local profile clutter) */
              <div className="mt-6">
                <div className="space-y-3 rounded-2xl border border-black/[0.08] bg-black/[0.03] p-5 dark:border-white/[0.09] dark:bg-white/[0.04]">
                  <p className="text-sm font-semibold text-[#0E1117] dark:text-white">
                    Sign in to Anime Type
                  </p>
                  <p className="text-xs leading-relaxed text-[#525B70] dark:text-[#9AA3B5]">
                    {isHindi
                      ? 'Sign in with Google to customize your profile DP, claim a unique ID, and sync your Hindi-mode history & watchlist across devices.'
                      : 'Sign in with Google to customize your profile DP, claim a unique ID, and sync your watch history & watchlist across devices.'}
                  </p>

                  <button
                    type="button"
                    onClick={onGoogleSignIn}
                    disabled={authBusy}
                    className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#FF5A5F] py-3 text-sm font-semibold text-white shadow-md shadow-[#FF5A5F]/25 transition-transform active:scale-95 disabled:opacity-60"
                  >
                    <Cloud className="h-4 w-4" />
                    {authBusy ? 'Signing in...' : 'Continue with Google'}
                  </button>

                  {authError && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-[#D93841] dark:text-[#FF7074]">
                        {authError}
                      </p>
                      {onGoogleRedirectSignIn && (
                        <button
                          type="button"
                          onClick={onGoogleRedirectSignIn}
                          disabled={authBusy}
                          className="text-xs font-semibold text-[#FF5A5F] underline underline-offset-2 hover:opacity-80 disabled:opacity-60"
                        >
                          Try redirect sign-in instead
                        </button>
                      )}
                    </div>
                  )}
                  {!authError && onGoogleRedirectSignIn && (
                    <button
                      type="button"
                      onClick={onGoogleRedirectSignIn}
                      disabled={authBusy}
                      className="block w-full text-center text-[11px] font-medium text-[#525B70] transition-colors hover:text-[#0E1117] disabled:opacity-60 dark:text-[#9AA3B5] dark:hover:text-white"
                    >
                      Popup blocked by adblocker? Use redirect sign-in
                    </button>
                  )}
                </div>
              </div>
            ) : (
              /* Signed-in state: DP avatar picker + unique ID editor + Sign out */
              <div className="mt-6 space-y-5">
                {/* Anime DP Picker (3 Male + 3 Female) */}
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-[#0E1117] dark:text-white">
                    Choose Your DP
                  </p>
                  {(['Male', 'Female'] as const).map((group) => (
                    <div key={group} className="space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#525B70] dark:text-[#9AA3B5]">
                        {group}
                      </p>
                      <div className="grid grid-cols-3 gap-2.5">
                        {PROFILE_AVATARS.filter((a) => a.group === group).map((av) => {
                          const selected = user.avatarId === av.id;
                          return (
                            <button
                              key={av.id}
                              type="button"
                              onClick={() => onUpdateAvatar(av.id)}
                              className={`group relative overflow-hidden rounded-2xl border-2 transition-all active:scale-95 ${
                                selected
                                  ? 'border-[#FF5A5F] ring-2 ring-[#FF5A5F]/35'
                                  : 'border-transparent hover:border-black/15 dark:hover:border-white/20'
                              }`}
                            >
                              <img
                                src={av.src}
                                alt={av.label}
                                className="aspect-square w-full object-cover"
                              />
                              {selected && (
                                <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#FF5A5F] text-white shadow">
                                  <Check className="h-3 w-3" strokeWidth={3} />
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Unique User ID (@handle) editor */}
                <form
                  onSubmit={handleSaveHandle}
                  className="space-y-2.5 border-t border-black/[0.08] pt-5 dark:border-white/[0.09]"
                >
                  <label
                    htmlFor="profile-unique-id"
                    className="block text-sm font-semibold text-[#0E1117] dark:text-white"
                  >
                    Unique ID Name
                  </label>
                  <p className="text-xs text-[#525B70] dark:text-[#9AA3B5]">
                    3–20 lowercase letters, numbers, or underscore. No duplicates allowed.
                  </p>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <AtSign className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#525B70] dark:text-[#9AA3B5]" />
                      <input
                        id="profile-unique-id"
                        type="text"
                        value={handleInput}
                        onChange={(e) => setHandleInput(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                        placeholder="your_unique_id"
                        maxLength={20}
                        className="w-full rounded-xl border border-black/10 bg-white/70 py-2.5 pl-9 pr-3.5 text-sm text-[#0E1117] placeholder:text-[#525B70]/70 focus:border-[#FF5A5F] focus:outline-none dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:placeholder:text-[#9AA3B5]/70"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={handleBusy || !handleInput.trim()}
                      className="inline-flex shrink-0 items-center rounded-xl bg-[#0E1117] px-4 py-2.5 text-xs font-semibold text-white transition-transform active:scale-95 disabled:opacity-50 dark:bg-white dark:text-[#0E1117]"
                    >
                      {handleBusy ? 'Saving...' : 'Save ID'}
                    </button>
                  </div>
                  {handleNotice && (
                    <p
                      className={`text-xs font-medium ${
                        handleNotice.type === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[#D93841] dark:text-[#FF7074]'
                      }`}
                    >
                      {handleNotice.text}
                    </p>
                  )}
                </form>

                {/* Sign out */}
                <div className="border-t border-black/[0.08] pt-4 dark:border-white/[0.09]">
                  <button
                    type="button"
                    onClick={onGoogleSignOut}
                    disabled={authBusy}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.08] py-2.5 text-xs font-semibold text-[#0E1117] transition-transform active:scale-95 disabled:opacity-60 dark:bg-white/12 dark:text-white"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out of Google
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
