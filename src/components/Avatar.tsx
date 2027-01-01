import { memo, useEffect, useState } from 'react';
import { isSafeMediaUrl } from '../services/api.ts';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl.ts';

interface AvatarProps {
  src?: string;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  showPresence?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
  xl: 'h-20 w-20 text-2xl',
};

// 2x Retina pixel sizes so avatars never download full-resolution originals
const SIZE_PX: Record<NonNullable<AvatarProps['size']>, { render: number; request: number }> = {
  xs: { render: 28, request: 64 },
  sm: { render: 36, request: 80 },
  md: { render: 40, request: 96 },
  lg: { render: 48, request: 128 },
  xl: { render: 80, request: 192 },
};

const DOT_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-2 w-2 border',
  sm: 'h-2.5 w-2.5 border-[1.5px]',
  md: 'h-2.5 w-2.5 border-[1.5px]',
  lg: 'h-3 w-3 border-2',
  xl: 'h-4 w-4 border-2',
};

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'C';
  const parts = cleaned.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const Avatar = memo(function Avatar({
  src,
  name = 'Member',
  size = 'md',
  isOnline = false,
  showPresence = false,
  className = '',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const dims = SIZE_PX[size];
  const validSrc =
    src && !failed && isSafeMediaUrl(src)
      ? optimizeCloudinaryImageUrl(src, {
          width: dims.request,
          height: dims.request,
          crop: 'fill',
          gravity: 'auto',
        })
      : '';

  return (
    <div className={`relative inline-flex shrink-0 ${SIZE_CLASSES[size]} ${className}`}>
      {validSrc ? (
        <img
          src={validSrc}
          alt={name}
          width={dims.render}
          height={dims.render}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full rounded-full object-cover bg-[var(--canvas-elevated)] ring-1 ring-[var(--glass-border)]"
        />
      ) : (
        <div
          aria-label={name}
          className="flex h-full w-full items-center justify-center rounded-full border border-[var(--glass-border)] bg-[var(--accent-soft)] font-display font-semibold text-[var(--accent)]"
        >
          {getInitials(name)}
        </div>
      )}
      {showPresence && isOnline && (
        <span
          title="Online"
          aria-label="Online"
          className={`absolute bottom-0 right-0 rounded-full bg-[var(--success)] border-[var(--canvas)] ${DOT_CLASSES[size]}`}
        />
      )}
    </div>
  );
});
