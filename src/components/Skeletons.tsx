export function HeroSkeleton() {
  return (
    <div className="glass-panel relative overflow-hidden rounded-3xl">
      <div className="skeleton-shimmer aspect-[16/10] w-full sm:aspect-[16/7] lg:h-[440px] lg:aspect-auto" />
      <div className="absolute inset-x-0 bottom-0 p-6 sm:p-10">
        <div className="skeleton-shimmer mb-3 h-4 w-44 rounded-lg" />
        <div className="skeleton-shimmer mb-4 h-10 w-3/4 max-w-md rounded-xl" />
        <div className="skeleton-shimmer mb-6 h-12 w-full max-w-xl rounded-xl" />
        <div className="flex gap-3">
          <div className="skeleton-shimmer h-11 w-36 rounded-2xl" />
          <div className="skeleton-shimmer h-11 w-32 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

export function CardRowSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex flex-col gap-2.5">
          <div className="skeleton-shimmer aspect-[3/4] w-full rounded-2xl" />
          <div className="skeleton-shimmer h-4 w-4/5 rounded-md" />
          <div className="skeleton-shimmer h-3 w-1/2 rounded-md" />
        </div>
      ))}
    </div>
  );
}

export function ScheduleSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="glass-panel flex items-center gap-4 rounded-2xl p-3.5">
          <div className="skeleton-shimmer h-20 w-16 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2.5">
            <div className="skeleton-shimmer h-4 w-3/5 rounded-md" />
            <div className="skeleton-shimmer h-3 w-2/5 rounded-md" />
          </div>
          <div className="skeleton-shimmer h-7 w-16 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

export function PlayerSkeleton() {
  return (
    <div className="space-y-6">
      <div className="skeleton-shimmer aspect-video w-full rounded-3xl" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <div className="skeleton-shimmer h-8 w-2/3 rounded-xl" />
          <div className="skeleton-shimmer h-24 w-full rounded-2xl" />
        </div>
        <div className="skeleton-shimmer h-64 w-full rounded-2xl" />
      </div>
    </div>
  );
}
