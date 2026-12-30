import { BRAND_LOGO_PATH } from '../data/fallbackAnime';

interface BrandIconProps {
  size?: number;
  className?: string;
}

export function BrandIcon({ size = 34, className = '' }: BrandIconProps) {
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[26%] shadow-sm ring-1 ring-black/10 dark:ring-white/15 ${className}`}
      style={{ width: size, height: size }}
    >
      <img
        src={BRAND_LOGO_PATH}
        alt="Anime Type mascot icon"
        referrerPolicy="no-referrer"
        className="h-full w-full scale-[1.32] object-cover select-none"
        draggable={false}
      />
    </span>
  );
}
