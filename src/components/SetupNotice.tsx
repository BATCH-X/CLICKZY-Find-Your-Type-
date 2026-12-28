import { Cloud, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { ACTIVE_DATA_PROVIDER } from '../services/data/index.ts';

export function SetupNotice() {
  const { health, refreshHealth } = useAuth();
  const [checking, setChecking] = useState(false);

  const dbReady = health?.database === 'connected' || health?.database === 'firebase-active';
  const cloudinaryReady = Boolean(health?.cloudinary);

  if (ACTIVE_DATA_PROVIDER === 'firebase' && dbReady) {
    return null;
  }

  if (dbReady && cloudinaryReady) {
    return null;
  }

  const handleRecheck = async () => {
    setChecking(true);
    await refreshHealth();
    setChecking(false);
  };

  return (
    <div className="liquid-surface mb-5 rounded-2xl px-4 py-3.5 text-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div className="min-w-0 space-y-1">
            <p className="font-medium text-[var(--text-primary)]">
              {!dbReady ? 'Database connection pending' : 'Cloudinary media uploads not yet configured'}
            </p>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {!dbReady
                ? health?.databaseMessage || 'Checking cloud database connection...'
                : 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to enable image and video uploads.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleRecheck}
          disabled={checking}
          className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-medium whitespace-nowrap disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
          Recheck
        </button>
      </div>
    </div>
  );
}
