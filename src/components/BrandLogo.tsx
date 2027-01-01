interface BrandLogoProps {
  compact?: boolean;
  inverted?: boolean;
  className?: string;
}

export function BrandLogo({ compact = false, inverted = false, className = '' }: BrandLogoProps) {
  const iconSize = compact ? 26 : 32;
  return (
    <div className={`inline-flex items-center gap-2 select-none ${className}`}>
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="32"
          height="32"
          rx="10"
          fill={inverted ? 'rgba(255,255,255,0.14)' : 'var(--accent-soft)'}
          stroke={inverted ? 'rgba(255,255,255,0.32)' : 'var(--accent-ring)'}
          strokeWidth="1.2"
        />
        <circle
          cx="14.5"
          cy="18"
          r="5.8"
          stroke={inverted ? 'rgba(255,255,255,0.72)' : 'var(--accent)'}
          strokeWidth="2.3"
        />
        <circle
          cx="21.5"
          cy="18"
          r="5.8"
          stroke={inverted ? '#FFFFFF' : 'var(--text-primary)'}
          strokeOpacity={inverted ? '1' : '0.85'}
          strokeWidth="2.1"
        />
        <circle
          cx="18"
          cy="18"
          r="2"
          fill={inverted ? '#FFFFFF' : 'var(--accent)'}
        />
      </svg>
      <span
        className={`font-display font-semibold tracking-[0.08em] uppercase ${
          compact ? 'text-[15px]' : 'text-[18px]'
        } ${inverted ? 'text-white' : 'text-[var(--text-primary)]'}`}
      >
        TWIBE
      </span>
    </div>
  );
}
