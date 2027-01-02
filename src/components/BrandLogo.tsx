export type BrandLogoVariant =
  | 'auto'
  | 'light'
  | 'dark'
  | 'app-icon'
  | 'app-icon-orange'
  | 'mono-white'
  | 'mono-black';

interface BrandLogoProps {
  /** Compact lockup for top navigation bars */
  compact?: boolean;
  /** High-contrast variant for dark photography or overlays */
  inverted?: boolean;
  /** Render the standalone mascot without the TWIBE wordmark */
  iconOnly?: boolean;
  /** Explicit color mode variation */
  variant?: BrandLogoVariant;
  /** Override mascot dimensions in pixels */
  iconSize?: number;
  className?: string;
}

/** Official user-selected TWIBE mascot logo asset */
export const TWIBE_LOGO_SRC = '/assets/aistudio/twibe-mascot-only_main_0cb17659.png';

export function BrandMark({
  size = 32,
  variant = 'auto',
  className = '',
}: {
  size?: number;
  variant?: BrandLogoVariant;
  inverted?: boolean;
  className?: string;
}) {
  if (variant === 'mono-white') {
    return (
      <img
        src="/brand/twibe-mono-white.png"
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className={`shrink-0 object-contain select-none ${className}`}
      />
    );
  }

  if (variant === 'mono-black') {
    return (
      <img
        src="/brand/twibe-mono-black.png"
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className={`shrink-0 object-contain select-none ${className}`}
      />
    );
  }

  if (variant === 'app-icon' || variant === 'app-icon-orange') {
    const bgClass = variant === 'app-icon-orange' ? 'bg-[#FF4500]' : 'bg-[#000000]';
    const padding = Math.max(2, Math.round(size * 0.08));
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size, padding }}
        className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[24%] ${bgClass} ${className}`}
      >
        <img
          src={TWIBE_LOGO_SRC}
          alt=""
          draggable={false}
          className="h-full w-full object-contain select-none"
        />
      </span>
    );
  }

  return (
    <img
      src={TWIBE_LOGO_SRC}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={`shrink-0 object-contain select-none ${className}`}
    />
  );
}

export function BrandLogo({
  compact = false,
  inverted = false,
  iconOnly = false,
  variant = 'auto',
  iconSize,
  className = '',
}: BrandLogoProps) {
  const resolvedSize = iconSize ?? (compact ? 28 : 34);
  const wordmarkColor =
    variant === 'dark' || variant === 'mono-white' || inverted
      ? 'text-[#FFFFFF]'
      : variant === 'light' || variant === 'mono-black'
      ? 'text-[#000000]'
      : 'text-[var(--text-primary)]';

  return (
    <div className={`inline-flex items-center gap-2 select-none ${className}`}>
      <BrandMark size={resolvedSize} variant={variant} inverted={inverted} />
      {!iconOnly && (
        <span
          className={`font-display font-bold tracking-[0.09em] uppercase leading-none ${
            compact ? 'text-[15px]' : 'text-[19px]'
          } ${wordmarkColor}`}
        >
          TWIBE
        </span>
      )}
    </div>
  );
}
