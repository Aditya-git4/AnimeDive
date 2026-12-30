import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

type LogoPhase = 'closed' | 'opening' | 'open' | 'closing';

// Exact millisecond timing per phase (guaranteed regardless of keyframe interpolation)
// - closed:  550ms (small TV/phone closed before opening)
// - opening: 450ms (door swings open + subtle glints)
// - open:   6500ms ("Anime Type" fully visible & crisp for 6.5 full seconds!)
// - closing: 650ms (text smoothly tucks back in, door shuts)
const PHASE_TIMINGS: Record<LogoPhase, { next: LogoPhase; ms: number }> = {
  closed: { next: 'opening', ms: 550 },
  opening: { next: 'open', ms: 450 },
  open: { next: 'closing', ms: 6500 },
  closing: { next: 'closed', ms: 650 },
};

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

function DeviceIcon({ variant, phase }: { variant: 'tv' | 'phone'; phase: LogoPhase }) {
  const isTv = variant === 'tv';
  const doorOpen = phase === 'opening' || phase === 'open';
  const showSparks = phase === 'opening';

  return (
    <motion.span
      aria-hidden="true"
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{
        width: isTv ? 34 : 24,
        height: isTv ? 32 : 34,
        perspective: 220,
      }}
      animate={{
        scale: phase === 'opening' ? 1.06 : phase === 'open' ? 1 : 0.96,
        rotate: phase === 'opening' ? -2 : 0,
      }}
      transition={{ duration: 0.45, ease: EASE_OUT }}
    >
      {/* Subtle coral ambient glow behind device */}
      <motion.span
        className="pointer-events-none absolute -inset-1 rounded-xl blur-[7px]"
        style={{
          background:
            'radial-gradient(circle, rgba(255,90,95,0.55) 0%, rgba(148,163,184,0.22) 60%, transparent 100%)',
        }}
        animate={{
          opacity: doorOpen ? 0.42 : 0.14,
          scale: doorOpen ? 1.08 : 0.92,
        }}
        transition={{ duration: 0.5, ease: 'easeInOut' }}
      />

      {/* TV antennas (desktop only) */}
      {isTv && (
        <span className="pointer-events-none absolute -top-[1px] left-1/2 flex -translate-x-1/2 items-end gap-[5px]">
          <span className="block h-[7px] w-[2px] origin-bottom -rotate-[28deg] rounded-full bg-gradient-to-t from-[#ff5a5f] to-[#94a3b8]" />
          <span className="block h-[7px] w-[2px] origin-bottom rotate-[28deg] rounded-full bg-gradient-to-t from-[#64748b] to-[#ff7074]" />
        </span>
      )}

      {/* Device outer refined frame */}
      <span
        className={`relative z-10 flex items-center justify-center p-[2px] shadow-md ring-1 ring-black/15 dark:ring-white/15 ${
          isTv ? 'mt-[3px] h-[23px] w-[32px] rounded-[7px]' : 'h-[31px] w-[21px] rounded-[6px]'
        }`}
        style={{
          background:
            'linear-gradient(135deg, #ff5a5f 0%, #fb7185 38%, #64748b 78%, #334155 100%)',
        }}
      >
        {/* Inner glowing portal revealed when door opens */}
        <span
          className={`relative h-full w-full overflow-hidden ${
            isTv ? 'rounded-[5px]' : 'rounded-[4px]'
          }`}
          style={{
            background:
              'radial-gradient(circle at 38% 50%, #ff8589 0%, #ff5a5f 48%, #1e293b 100%)',
          }}
        >
          {/* Phone notch */}
          {!isTv && (
            <span className="absolute left-1/2 top-[2px] z-30 h-[2px] w-[6px] -translate-x-1/2 rounded-full bg-white/75" />
          )}

          {/* Soft light sweep inside portal */}
          <motion.span
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(110deg, transparent 22%, rgba(255,255,255,0.4) 50%, transparent 78%)',
            }}
            animate={{ x: doorOpen ? '140%' : '-120%' }}
            transition={{ duration: 1.1, ease: 'easeInOut' }}
          />

          {/* Crisp play triangle inside the screen portal */}
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="ml-[1px] block h-0 w-0 border-y-[4px] border-l-[6px] border-y-transparent border-l-white drop-shadow-sm" />
          </span>

          {/* Swinging door panel (opens like a hinge on the left edge) */}
          <motion.span
            className={`absolute inset-0 z-20 flex origin-left items-center justify-end pr-[3px] shadow-inner ${
              isTv ? 'rounded-[5px]' : 'rounded-[4px]'
            }`}
            style={{
              background: 'linear-gradient(145deg, #272d3d 0%, #151924 100%)',
              transformStyle: 'preserve-3d',
              backfaceVisibility: 'hidden',
            }}
            animate={{ rotateY: doorOpen ? -108 : 0 }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
          >
            {/* Subtle coral door knob */}
            <span className="h-[3px] w-[3px] rounded-full bg-[#ff7074] shadow-[0_0_4px_rgba(255,112,116,0.85)]" />
          </motion.span>
        </span>
      </span>

      {/* TV stand feet (desktop only) */}
      {isTv && (
        <span className="pointer-events-none absolute bottom-[1px] left-1/2 flex w-[20px] -translate-x-1/2 justify-between">
          <span className="block h-[3px] w-[5px] -skew-x-12 rounded-full bg-[#64748b] dark:bg-[#94a3b8]" />
          <span className="block h-[3px] w-[5px] skew-x-12 rounded-full bg-[#64748b] dark:bg-[#94a3b8]" />
        </span>
      )}

      {/* Phone home bar indicator (mobile only) */}
      {!isTv && (
        <span className="pointer-events-none absolute bottom-[3px] left-1/2 z-30 h-[1.5px] w-[7px] -translate-x-1/2 rounded-full bg-white/70" />
      )}

      {/* Subtle coral/white glints released when the door opens */}
      {[
        { color: '#ff7074', x: 15, y: -9, size: 3.5 },
        { color: '#f8fafc', x: 20, y: 4, size: 3 },
      ].map((spark, idx) => (
        <motion.span
          key={idx}
          className="pointer-events-none absolute z-30 rounded-full"
          style={{
            width: spark.size,
            height: spark.size,
            backgroundColor: spark.color,
            boxShadow: `0 0 5px ${spark.color}`,
          }}
          animate={{
            opacity: showSparks ? 0.9 : 0,
            x: showSparks ? spark.x : 0,
            y: showSparks ? spark.y : 0,
            scale: showSparks ? 1 : 0,
          }}
          transition={{ duration: showSparks ? 0.45 : 0.25, ease: 'easeOut' }}
        />
      ))}
    </motion.span>
  );
}

export function AnimatedBrandLogo() {
  const prefersReducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<LogoPhase>('opening');

  useEffect(() => {
    if (prefersReducedMotion) return;
    const { next, ms } = PHASE_TIMINGS[phase];
    const timer = window.setTimeout(() => setPhase(next), ms);
    return () => window.clearTimeout(timer);
  }, [phase, prefersReducedMotion]);

  const activePhase: LogoPhase = prefersReducedMotion ? 'open' : phase;
  const textVisible = activePhase === 'open';

  return (
    <span className="relative inline-flex items-center gap-2 sm:gap-2.5">
      {/* Desktop: TV opens and releases the logo name */}
      <span className="hidden md:inline-flex">
        <DeviceIcon variant="tv" phase={activePhase} />
      </span>

      {/* Mobile: Phone opens and releases the logo name */}
      <span className="inline-flex md:hidden">
        <DeviceIcon variant="phone" phase={activePhase} />
      </span>

      {/* Clipping mask directly beside the device door so text emerges from inside */}
      <span className="relative inline-flex overflow-hidden py-0.5 pr-0.5">
        <motion.span
          className="inline-block origin-left whitespace-nowrap font-display text-[16px] font-bold tracking-tight text-[#0E1117] sm:text-[17px] dark:text-[#F4F5F8]"
          initial={false}
          animate={{
            x: textVisible ? '0%' : '-105%',
            opacity: textVisible ? 1 : 0,
            scale: textVisible ? 1 : 0.88,
          }}
          transition={{
            duration: textVisible ? 0.52 : 0.42,
            ease: EASE_OUT,
          }}
        >
          Anime <span className="text-[#FF5A5F] dark:text-[#FF7074]">Type</span>
        </motion.span>
      </span>
    </span>
  );
}
