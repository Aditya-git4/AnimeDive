import { motion } from 'framer-motion';
import { CalendarDays, Compass, History, Home, Search, User } from 'lucide-react';
import type { AppView, SiteMode, UserProfile } from '../types/anime';
import { AnimatedBrandLogo } from './AnimatedBrandLogo';

interface HeaderNavProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  user: UserProfile;
  siteMode: SiteMode;
  onToggleSiteMode: () => void;
  onOpenAccount: () => void;
  onOpenSearch: () => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'discover', label: 'Discover' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'history', label: 'History' },
];

const MOBILE_TABS: { id: AppView; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'history', label: 'History', icon: History },
];

export function HeaderNav({
  activeView,
  onNavigate,
  user,
  siteMode,
  onToggleSiteMode,
  onOpenAccount,
  onOpenSearch,
}: HeaderNavProps) {
  const navItems = NAV_ITEMS.filter((item) => !(siteMode === 'hi' && item.id === 'schedule'));
  const mobileTabs = MOBILE_TABS.filter((tab) => !(siteMode === 'hi' && tab.id === 'schedule'));

  return (
    <>
      <header className="glass-bar sticky top-0 z-40 h-14 border-b pt-safe">
        <div className="mx-auto flex h-full max-w-[1380px] items-center justify-between gap-2.5 px-3.5 sm:gap-6 sm:px-6 lg:gap-8 lg:px-8">
          {/* Zone 1: Animated Brand mark (TV on desktop, Phone on mobile) */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex shrink-0 items-center whitespace-nowrap transition-transform active:scale-[0.97]"
            aria-label="Anime Type Home"
          >
            <AnimatedBrandLogo />
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center md:flex md:gap-5 lg:gap-7"
          >
            {navItems.map((item) => {
              const isActive =
                activeView === item.id || (activeView === 'watch' && item.id === 'home');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative shrink-0 whitespace-nowrap py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'text-[#0E1117] dark:text-white'
                      : 'text-[#525B70] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <motion.span
                      layoutId="desktop-nav-underline"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-x-0 -bottom-[15px] h-[2px] rounded-full bg-[#FF5A5F]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Language toggle + search button + primary account action */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div
              role="group"
              aria-label="Language mode"
              className="inline-flex h-9 shrink-0 items-center rounded-full bg-black/[0.06] p-0.5 dark:bg-white/[0.09]"
            >
              {(['en', 'hi'] as const).map((mode) => {
                const active = siteMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    title={mode === 'hi' ? 'Switch to Hindi mode' : 'Switch to English mode'}
                    aria-label={mode === 'hi' ? 'Hindi mode' : 'English mode'}
                    onClick={() => {
                      if (!active) onToggleSiteMode();
                    }}
                    className={`relative inline-flex h-8 min-w-[30px] items-center justify-center rounded-full px-2 text-[11px] font-semibold tracking-wide transition-colors ${
                      active
                        ? 'text-white dark:text-[#0E1117]'
                        : 'text-[#525B70] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="language-mode-thumb"
                        transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-[#0E1117] dark:bg-white"
                      />
                    )}
                    <span className="relative z-10">{mode === 'hi' ? 'HI' : 'EN'}</span>
                  </button>
                );
              })}
            </div>

            <motion.button
              whileTap={{ scale: 0.92 }}
              type="button"
              onClick={onOpenSearch}
              aria-label="Search anime"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-black/[0.06] text-xs font-medium text-[#0E1117] transition-colors hover:bg-black/[0.11] sm:w-auto sm:px-3.5 dark:bg-white/[0.09] dark:text-white dark:hover:bg-white/[0.16]"
            >
              <Search className="h-4 w-4 shrink-0" strokeWidth={2.1} />
              <span className="hidden sm:inline">Search</span>
            </motion.button>

            <motion.button
              whileTap={{ scale: 0.95 }}
              type="button"
              onClick={onOpenAccount}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0E1117] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#1F2533] sm:gap-2 sm:px-4 dark:bg-white dark:text-[#0E1117] dark:hover:bg-slate-200"
            >
              <User className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
              <span className="max-w-[74px] truncate sm:max-w-[110px]">
                {user.isGuest ? 'Sign In' : user.name}
              </span>
            </motion.button>
          </div>
        </div>
      </header>

      {/* Mobile iOS Frosted Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="glass-bar fixed inset-x-0 bottom-0 z-40 border-t pb-safe md:hidden"
      >
        <div
          className={`grid h-14 items-center px-2 ${
            mobileTabs.length === 3 ? 'grid-cols-3' : 'grid-cols-4'
          }`}
        >
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive =
              activeView === tab.id || (activeView === 'watch' && tab.id === 'home');
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigate(tab.id)}
                className="relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-transform active:scale-90"
              >
                <Icon
                  className={`h-5 w-5 transition-colors ${
                    isActive
                      ? 'text-[#FF5A5F]'
                      : 'text-[#525B70] dark:text-[#9AA3B5]'
                  }`}
                  strokeWidth={isActive ? 2.25 : 1.75}
                />
                <span
                  className={`text-[10px] font-medium leading-none ${
                    isActive
                      ? 'text-[#D93841] dark:text-[#FF7074]'
                      : 'text-[#525B70] dark:text-[#9AA3B5]'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
