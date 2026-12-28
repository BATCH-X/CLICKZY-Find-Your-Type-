interface BrandLogoProps {
  compact?: boolean;
  showTagline?: boolean;
  className?: string;
}

export function BrandLogo({ compact = false, showTagline = false, className = '' }: BrandLogoProps) {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={compact ? 28 : 32}
        height={compact ? 28 : 32}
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
          fill="var(--accent-soft)"
          stroke="var(--accent-ring)"
          strokeWidth="1.2"
        />
        <circle cx="14.5" cy="18" r="5.8" stroke="var(--accent)" strokeWidth="2.3" />
        <circle cx="21.5" cy="18" r="5.8" stroke="var(--text-primary)" strokeOpacity="0.85" strokeWidth="2.1" />
        <circle cx="18" cy="18" r="2" fill="var(--accent)" />
      </svg>
      <div className="flex flex-col leading-none">
        <span
          className={`font-display font-semibold tracking-[-0.03em] text-[var(--text-primary)] whitespace-nowrap ${
            compact ? 'text-[17px]' : 'text-[21px]'
          }`}
        >
          CLICKSY
        </span>
        {showTagline && (
          <span className="mt-0.5 text-[11px] font-medium tracking-[0.01em] text-[var(--text-muted)] whitespace-nowrap">
            Find Your Kind of Weird.
          </span>
        )}
      </div>
    </div>
  );
}
