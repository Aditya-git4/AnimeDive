import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Cloud,
  Download,
  LogOut,
  Moon,
  Sun,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  ANIME_GENRES,
  HINDI_GENRES,
  type SiteMode,
  type ThemeMode,
  type UserProfile,
} from '../types/anime';
import { BrandIcon } from './BrandIcon';

interface AccountSheetProps {
  open: boolean;
  siteMode: SiteMode;
  onClose: () => void;
  user: UserProfile;
  isCloudSignedIn: boolean;
  authBusy: boolean;
  authError: string | null;
  accounts: UserProfile[];
  theme: ThemeMode;
  onToggleTheme: () => void;
  onGoogleSignIn: () => void;
  onGoogleRedirectSignIn?: () => void;
  onGoogleSignOut: () => void;
  onSwitchAccount: (profile: UserProfile) => void;
  onCreateAccount: (name: string, interests: string[]) => void;
  onSwitchGuest: () => void;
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
  accounts,
  theme,
  onToggleTheme,
  onGoogleSignIn,
  onGoogleRedirectSignIn,
  onGoogleSignOut,
  onSwitchAccount,
  onCreateAccount,
  onSwitchGuest,
  onUpdateInterests,
  onExportData,
  onImportData,
}: AccountSheetProps) {
  const [mode, setMode] = useState<'profile' | 'signin'>('profile');
  const [newName, setNewName] = useState('');
  const [draftInterests, setDraftInterests] = useState<string[]>(user.interests);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isHindi = siteMode === 'hi';
  const genres = isHindi ? HINDI_GENRES : ANIME_GENRES;

  const toggleInterest = (genre: string) => {
    const base = mode === 'profile' ? user.interests : draftInterests;
    const next = base.includes(genre) ? base.filter((g) => g !== genre) : [...base, genre];
    setDraftInterests(next);
    if (mode === 'profile') {
      onUpdateInterests(next);
    }
  };

  const handleOpenProfile = () => {
    setDraftInterests(user.interests);
    setMode('profile');
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreateAccount(newName.trim(), draftInterests);
    setNewName('');
    setMode('profile');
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
            className="glass-strong relative z-10 max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-6 shadow-2xl sm:rounded-3xl"
            role="dialog"
            aria-modal="true"
            aria-label="Account and Preferences"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-black/15 sm:hidden dark:bg-white/20" />

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <BrandIcon size={42} />
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0E1117] dark:text-white">
                    {user.isGuest ? 'Guest Mode' : user.name}
                  </h2>
                  <p className="flex items-center gap-1.5 text-xs text-[#525B70] dark:text-[#9AA3B5]">
                    {isCloudSignedIn ? (
                      <>
                        <Cloud className="h-3 w-3 text-[#FF5A5F]" />
                        {isHindi ? 'Hindi mode · synced across devices' : 'Synced across devices'}
                      </>
                    ) : user.isGuest ? (
                      isHindi ? 'Hindi mode · stored locally on this device' : 'Stored locally on this device'
                    ) : (
                      isHindi
                        ? 'Hindi mode · local profile · sign in to sync'
                        : 'Local profile · Sign in to sync'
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
                onClick={handleOpenProfile}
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
                Sign In & Sync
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
            ) : (
              <div className="mt-6 space-y-5">
                {/* Cloud Sync with Google */}
                <div className="space-y-2.5 rounded-2xl border border-black/[0.08] bg-black/[0.03] p-4 dark:border-white/[0.09] dark:bg-white/[0.04]">
                  <p className="text-sm font-semibold text-[#0E1117] dark:text-white">
                    Cloud Sync
                  </p>
                  <p className="text-xs text-[#525B70] dark:text-[#9AA3B5]">
                    {isHindi
                      ? 'Sign in with Google to sync your Hindi-mode watch history, resume timestamps, watchlist, and interests across devices. This stays separate from English mode.'
                      : 'Sign in with Google to sync your watch history, resume timestamps, watchlist, and interests across devices.'}
                  </p>

                  {isCloudSignedIn ? (
                    <button
                      type="button"
                      onClick={onGoogleSignOut}
                      disabled={authBusy}
                      className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.08] py-2.5 text-xs font-semibold text-[#0E1117] transition-transform active:scale-95 disabled:opacity-60 dark:bg-white/12 dark:text-white"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign out of Google
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onGoogleSignIn}
                      disabled={authBusy}
                      className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#FF5A5F] py-2.5 text-xs font-semibold text-white shadow-md shadow-[#FF5A5F]/25 transition-transform active:scale-95 disabled:opacity-60"
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      {authBusy ? 'Signing in...' : 'Continue with Google'}
                    </button>
                  )}

                  {authError && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-[#D93841] dark:text-[#FF7074]">
                        {authError}
                      </p>
                      {!isCloudSignedIn && onGoogleRedirectSignIn && (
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
                  {!isCloudSignedIn && !authError && onGoogleRedirectSignIn && (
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

                {/* Local Profile Option for Offline Testing */}
                <form onSubmit={handleCreate} className="space-y-3 border-t border-black/[0.08] pt-4 dark:border-white/[0.09]">
                  <label className="block text-sm font-semibold text-[#0E1117] dark:text-white">
                    Or use a local testing profile
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Profile name..."
                      maxLength={32}
                      className="flex-1 rounded-xl border border-black/10 bg-white/70 px-3.5 py-2.5 text-sm text-[#0E1117] placeholder:text-[#525B70]/70 transition-colors focus:border-black/25 focus:outline-none dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:placeholder:text-[#9AA3B5]/70 dark:focus:border-white/25"
                    />
                    <button
                      type="submit"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0E1117] px-4 py-2.5 text-xs font-semibold text-white transition-transform active:scale-95 dark:bg-white dark:text-[#0E1117]"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Use
                    </button>
                  </div>
                </form>

                {accounts.length > 0 && !isCloudSignedIn && (
                  <div className="space-y-1.5">
                    {accounts.map((acc) => {
                      const isCurrent = acc.id === user.id;
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => {
                            onSwitchAccount(acc);
                            setMode('profile');
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm transition-colors ${
                            isCurrent
                              ? 'bg-[#FF5A5F]/15 font-semibold text-[#D93841] dark:text-[#FF7074]'
                              : 'bg-black/[0.04] text-[#0E1117] hover:bg-black/[0.08] dark:bg-white/[0.05] dark:text-white dark:hover:bg-white/10'
                          }`}
                        >
                          <span className="truncate">{acc.name}</span>
                          <span className="text-xs opacity-75">
                            {isCurrent ? 'Active' : 'Switch'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {!isCloudSignedIn && (
                  <div className="border-t border-black/[0.08] pt-4 dark:border-white/[0.09]">
                    <button
                      type="button"
                      onClick={() => {
                        onSwitchGuest();
                        setMode('profile');
                      }}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-black/[0.06] py-2.5 text-xs font-semibold text-[#0E1117] transition-transform active:scale-95 dark:bg-white/10 dark:text-white"
                    >
                      Continue in Guest Mode
                    </button>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
