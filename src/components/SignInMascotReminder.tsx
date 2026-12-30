import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bookmark, History, Sparkles, X } from 'lucide-react';

interface SignInMascotReminderProps {
  isGuest: boolean;
  isWatching: boolean;
  /** Increment this counter when a guest clicks a gated action (e.g. bookmark) to show immediately. */
  promptTrigger: number;
  /** Optional custom message when triggered by a specific gated action. */
  promptMessage?: string | null;
  onSignIn: () => void;
}

const SESSION_DISMISS_KEY = 'animetype_signin_reminder_dismissed';
const INITIAL_DELAY_MS = 10000;

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const BENEFIT_ITEMS = [
  { label: 'For You', icon: Sparkles },
  { label: 'Bookmarks', icon: Bookmark },
  { label: 'History', icon: History },
] as const;

export function SignInMascotReminder({
  isGuest,
  isWatching,
  promptTrigger,
  promptMessage,
  onSignIn,
}: SignInMascotReminderProps) {
  const [visible, setVisible] = useState(false);

  // Gentle one-time auto-reminder after browsing for 10s as a guest (never during playback)
  useEffect(() => {
    if (!isGuest || isWatching) {
      setVisible(false);
      return;
    }

    try {
      if (sessionStorage.getItem(SESSION_DISMISS_KEY) === '1') return;
    } catch {
      // ignore storage access errors
    }

    const timer = window.setTimeout(() => {
      setVisible(true);
    }, INITIAL_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [isGuest, isWatching]);

  // Show immediately when a guest explicitly clicks a gated action (bookmark, etc.)
  useEffect(() => {
    if (!isGuest || promptTrigger === 0) return;
    setVisible(true);
  }, [isGuest, promptTrigger]);

  const handleDismiss = () => {
    setVisible(false);
    try {
      sessionStorage.setItem(SESSION_DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  };

  if (!isGuest) return null;

  return (
    <AnimatePresence>
      {visible && (
        <motion.aside
          aria-label="Sign in reminder"
          initial={{ opacity: 0, y: 28, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 22, scale: 0.94 }}
          transition={{ type: 'spring', stiffness: 320, damping: 26 }}
          className="glass-strong fixed bottom-20 right-4 z-30 w-[calc(100%-2rem)] max-w-[300px] overflow-hidden rounded-2xl p-4 shadow-2xl shadow-black/40 ring-1 ring-[#FF5A5F]/25 sm:right-6 md:bottom-6"
        >
          {/* Subtle animated coral top accent line */}
          <motion.span
            aria-hidden="true"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ delay: 0.18, duration: 0.55, ease: EASE_OUT }}
            className="pointer-events-none absolute inset-x-4 top-0 h-[2px] origin-left rounded-full bg-gradient-to-r from-[#FF5A5F] via-[#FB7185] to-transparent"
          />

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss reminder"
            className="absolute right-2.5 top-2.5 z-10 rounded-full p-1 text-[#525B70] transition-colors hover:bg-black/[0.06] hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:bg-white/[0.1] dark:hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>

          {/* Staggered animated content inside popup */}
          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12, duration: 0.36, ease: EASE_OUT }}
            className="pr-5 font-display text-[14px] font-bold leading-snug text-[#0E1117] dark:text-white"
          >
            {promptMessage || 'Sign in to explore more benefits!'}
          </motion.p>

          <motion.p
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, duration: 0.36, ease: EASE_OUT }}
            className="mt-1 text-[11.5px] leading-relaxed text-[#525B70] dark:text-[#9AA3B5]"
          >
            Unlock personalized picks, bookmarks &amp; resume anytime — watching stays free.
          </motion.p>

          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold text-[#0E1117]/80 dark:text-[#E2E8F0]">
            {BENEFIT_ITEMS.map(({ label, icon: Icon }, idx) => (
              <motion.span
                key={label}
                initial={{ opacity: 0, scale: 0.76, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{
                  delay: 0.28 + idx * 0.08,
                  type: 'spring',
                  stiffness: 380,
                  damping: 22,
                }}
                className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 ring-1 ring-black/[0.06] dark:bg-white/[0.08] dark:ring-white/[0.08]"
              >
                <Icon className="h-3 w-3 text-[#FF5A5F]" />
                {label}
              </motion.span>
            ))}
          </div>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, duration: 0.36, ease: EASE_OUT }}
            className="mt-3.5 flex items-center gap-2"
          >
            <button
              type="button"
              onClick={() => {
                setVisible(false);
                onSignIn();
              }}
              className="relative overflow-hidden rounded-full bg-[#FF5A5F] px-4 py-1.5 text-xs font-semibold text-white shadow-md shadow-[#FF5A5F]/25 transition-transform hover:bg-[#FF7074] active:scale-95"
            >
              <span className="relative z-10">Sign In</span>
              <motion.span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                animate={{ x: ['0%', '380%'] }}
                transition={{
                  duration: 1.5,
                  repeat: Infinity,
                  repeatDelay: 2.6,
                  ease: 'easeInOut',
                }}
              />
            </button>

            <button
              type="button"
              onClick={handleDismiss}
              className="rounded-full px-2.5 py-1.5 text-[11px] font-medium text-[#525B70] transition-colors hover:text-[#0E1117] dark:text-[#9AA3B5] dark:hover:text-white"
            >
              Maybe later
            </button>
          </motion.div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
