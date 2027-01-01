import { Cloud, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { ACTIVE_DATA_PROVIDER } from '../services/data/index.ts';
import { getStorageStatus, resetStorageStatusCache, type StorageStatusInfo } from '../services/media/mediaService.ts';

export function SetupNotice() {
  const { health, refreshHealth } = useAuth();
  const [checking, setChecking] = useState(false);
  const [storageStatus, setStorageStatus] = useState<StorageStatusInfo | null>(null);

  const dbReady = health?.database === 'connected' || health?.database === 'firebase-active';
  const cloudinaryInvalidCreds = storageStatus?.cloudinaryAuthStatus === 'invalid_credentials';
  const cloudinaryReady =
    !cloudinaryInvalidCreds && Boolean(health?.cloudinary || storageStatus?.cloudinaryConfigured);
  const firebaseStorageMissing =
    ACTIVE_DATA_PROVIDER === 'firebase' &&
    storageStatus !== null &&
    !storageStatus.cloudinaryConfigured &&
    storageStatus.firebaseStorageBucketReady === false;

  useEffect(() => {
    if (ACTIVE_DATA_PROVIDER !== 'firebase') return;
    let active = true;
    getStorageStatus()
      .then((info) => {
        if (active) setStorageStatus(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (ACTIVE_DATA_PROVIDER === 'firebase' && dbReady && !firebaseStorageMissing && !cloudinaryInvalidCreds) {
    return null;
  }

  if (ACTIVE_DATA_PROVIDER !== 'firebase' && dbReady && cloudinaryReady) {
    return null;
  }

  const handleRecheck = async () => {
    setChecking(true);
    resetStorageStatusCache();
    const [, nextStorage] = await Promise.all([
      refreshHealth(),
      ACTIVE_DATA_PROVIDER === 'firebase' ? getStorageStatus(true).catch(() => null) : Promise.resolve(null),
    ]);
    if (nextStorage) setStorageStatus(nextStorage);
    setChecking(false);
  };

  return (
    <div className="liquid-surface mb-5 rounded-2xl px-4 py-3.5 text-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div className="min-w-0 space-y-1">
            <p className="font-medium text-[var(--text-primary)]">
              {!dbReady
                ? 'Database connection pending'
                : cloudinaryInvalidCreds
                  ? 'Cloudinary credentials need updating'
                  : firebaseStorageMissing
                    ? 'Media storage needs to be enabled'
                    : 'Cloudinary media uploads not yet configured'}
            </p>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {!dbReady
                ? health?.databaseMessage || 'Checking cloud database connection...'
                : cloudinaryInvalidCreds
                  ? `Cloudinary rejected the saved API secret (${storageStatus?.cloudinaryReason || 'api_secret mismatch'}). Re-copy CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET from the same Cloudinary account into AI Studio Secrets, then click Recheck.`
                  : firebaseStorageMissing
                    ? 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server for signed Cloudinary uploads, or enable Firebase Storage in Firebase Console.'
                    : 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server to enable image and video uploads.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleRecheck()}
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
