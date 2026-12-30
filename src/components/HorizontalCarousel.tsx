import { useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface HorizontalCarouselProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}

export function HorizontalCarousel({
  title,
  subtitle,
  action,
  children,
}: HorizontalCarouselProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const nudge = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = Math.max(280, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  };

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-bold tracking-tight text-[#0E1117] sm:text-2xl dark:text-[#F4F5F8]">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-0.5 text-sm text-[#525B70] dark:text-[#9AA3B5]">{subtitle}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {action}
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => nudge(-1)}
              aria-label={`Scroll ${title} left`}
              className="glass-panel flex h-8 w-8 items-center justify-center rounded-full text-[#0E1117] transition-transform hover:scale-105 active:scale-90 dark:text-[#F4F5F8]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => nudge(1)}
              aria-label={`Scroll ${title} right`}
              className="glass-panel flex h-8 w-8 items-center justify-center rounded-full text-[#0E1117] transition-transform hover:scale-105 active:scale-90 dark:text-[#F4F5F8]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0"
      >
        {children}
      </div>
    </section>
  );
}
