import { AlertTriangle, CheckCircle2, Eye, EyeOff, Loader2, ShieldAlert, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { ACTIVE_DATA_PROVIDER } from '../services/data/index.ts';

interface DeleteAccountModalProps {
  open: boolean;
  onClose: () => void;
  onDeleted: () => void;
}

const DELETED_ITEMS = [
  'Your login credentials and account access',
  'Your profile, private details, preferences, and @username',
  'All posts, stories, comments, likes, and reposts you created',
  'Your follower and following relationships, requests, and blocks',
  'Direct message conversations and notifications tied to your account',
];

export function DeleteAccountModal({ open, onClose, onDeleted }: DeleteAccountModalProps) {
  const { user, getAuthProviderIds, reauthenticateUser, deleteCurrentAccount } = useAuth();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [reauthVerified, setReauthVerified] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState('');

  const providerIds = open ? getAuthProviderIds() : [];
  const usesPassword =
    ACTIVE_DATA_PROVIDER !== 'firebase' || providerIds.includes('password');
  const usesGoogle =
    ACTIVE_DATA_PROVIDER === 'firebase' && providerIds.includes('google.com') && !usesPassword;

  useEffect(() => {
    if (!open) {
      setStep(1);
      setPassword('');
      setShowPassword(false);
      setReauthVerified(false);
      setAcknowledged(false);
      setConfirmText('');
      setBusy(false);
      setProgressLabel('');
      setError('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open || !user) return null;

  const handleClose = () => {
    if (busy) return;
    onClose();
  };

  const handleVerifyIdentity = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setError('');
    if (usesPassword && !password) {
      setError('Enter your current password to verify your identity.');
      return;
    }

    setBusy(true);
    setProgressLabel(usesPassword ? 'Verifying your password...' : 'Verifying with Google...');
    try {
      await reauthenticateUser(usesPassword ? { password } : undefined);
      setReauthVerified(true);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify your identity.');
    } finally {
      setBusy(false);
      setProgressLabel('');
    }
  };

  const handleConfirmDelete = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');

    if (!reauthVerified) {
      setStep(2);
      setError('Please verify your identity before deleting your account.');
      return;
    }
    if (!acknowledged) {
      setError('Confirm that you understand account deletion is permanent.');
      return;
    }
    if (confirmText.trim().toUpperCase() !== 'DELETE') {
      setError('Type DELETE to confirm permanent account deletion.');
      return;
    }

    setBusy(true);
    setProgressLabel('Starting permanent deletion...');
    try {
      await deleteCurrentAccount({
        password: usesPassword ? password : undefined,
        onProgress: (label) => setProgressLabel(label),
      });
      onDeleted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Account deletion could not be completed.';
      if (msg.toLowerCase().includes('re-authenticate') || msg.toLowerCase().includes('recent-login')) {
        setReauthVerified(false);
        setStep(2);
      }
      setError(msg);
      setBusy(false);
      setProgressLabel('');
    }
  };

  const canSubmitFinal =
    !busy && acknowledged && confirmText.trim().toUpperCase() === 'DELETE';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
      onClick={handleClose}
    >
      <div
        className="liquid-modal relative w-full max-w-lg rounded-t-[28px] p-5 pb-safe sm:rounded-[28px] sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]">
              {step === 2 ? <ShieldAlert className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
            </div>
            <div>
              <h2
                id="delete-account-title"
                className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
              >
                {step === 1
                  ? 'Delete your account?'
                  : step === 2
                    ? 'Verify your identity'
                    : 'Final confirmation'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Step {step} of 3 · @{user.username}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            aria-label="Close dialog"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="mt-4 grid grid-cols-3 gap-1.5" aria-hidden="true">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`h-1 rounded-full transition-colors ${
                idx <= step ? 'bg-[var(--danger)]' : 'bg-[var(--hover-bg)]'
              }`}
            />
          ))}
        </div>

        {/* Step 1: Warning & Scope */}
        {step === 1 && (
          <div className="mt-5 space-y-4">
            <div className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-3 text-xs leading-relaxed text-[var(--text-primary)]">
              This action is <strong className="font-semibold text-[var(--danger)]">permanent and irreversible</strong>. Once completed, your Clikzy account cannot be recovered and you will be signed out immediately.
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
                What will be permanently deleted
              </p>
              <ul className="mt-2.5 space-y-2">
                {DELETED_ITEMS.map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--text-primary)]"
                  >
                    <Trash2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="liquid-btn-secondary inline-flex h-11 items-center justify-center rounded-full px-5 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep(2);
                }}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#dc2626] px-5 text-xs font-semibold text-white transition-opacity hover:bg-[#b91c1c]"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Re-authentication */}
        {step === 2 && (
          <form onSubmit={handleVerifyIdentity} className="mt-5 space-y-4">
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              For your security, confirm it&apos;s really you before permanently removing{' '}
              <span className="font-semibold text-[var(--text-primary)]">@{user.username}</span>.
            </p>

            {usesPassword ? (
              <div>
                <label
                  htmlFor="delete-reauth-password"
                  className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Current password
                </label>
                <div className="relative">
                  <input
                    id="delete-reauth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoFocus
                    required
                    disabled={busy}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="liquid-input h-11 w-full rounded-2xl px-4 pr-11 text-sm"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            ) : usesGoogle ? (
              <div className="liquid-inset rounded-2xl p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                Your account uses Google Sign-In. Click <strong className="text-[var(--text-primary)]">Verify with Google</strong> to confirm your identity in the sign-in window.
              </div>
            ) : (
              <div className="liquid-inset rounded-2xl p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                Click below to re-authenticate your session before continuing.
              </div>
            )}

            {error && (
              <p className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                {error}
              </p>
            )}

            {busy && progressLabel && (
              <p className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--danger)]" />
                {progressLabel}
              </p>
            )}

            <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-between">
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleClose}
                  className="liquid-btn-secondary inline-flex h-11 items-center justify-center rounded-full px-5 text-xs font-semibold disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    setStep(1);
                  }}
                  className="inline-flex h-11 items-center justify-center rounded-full px-4 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  Back
                </button>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#dc2626] px-5 text-xs font-semibold text-white transition-opacity hover:bg-[#b91c1c] disabled:opacity-50"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {usesPassword ? 'Verify & Continue' : 'Verify with Google'}
              </button>
            </div>
          </form>
        )}

        {/* Step 3: Final Confirmation */}
        {step === 3 && (
          <form onSubmit={handleConfirmDelete} className="mt-5 space-y-4">
            <div className="flex items-center gap-2 rounded-2xl border border-[var(--glass-border)] bg-[var(--hover-bg)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" />
              <span>Identity verified. Complete the final step below to delete your account.</span>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[var(--text-primary)]">
              <input
                type="checkbox"
                disabled={busy}
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--danger)]"
              />
              <span>
                I understand that deleting my Clikzy account is permanent and cannot be undone.
              </span>
            </label>

            <div>
              <label
                htmlFor="delete-confirm-phrase"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Type <span className="font-semibold text-[var(--text-primary)]">DELETE</span> to confirm
              </label>
              <input
                id="delete-confirm-phrase"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                disabled={busy}
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="DELETE"
                className="liquid-input h-11 w-full rounded-2xl px-4 text-sm tracking-[0.04em]"
              />
            </div>

            {error && (
              <p className="rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                {error}
              </p>
            )}

            {busy && progressLabel && (
              <div className="liquid-inset flex items-center gap-2.5 rounded-2xl px-4 py-3 text-xs text-[var(--text-primary)]">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--danger)]" />
                <span>{progressLabel}</span>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={handleClose}
                className="liquid-btn-secondary inline-flex h-11 items-center justify-center rounded-full px-5 text-xs font-semibold disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmitFinal}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#dc2626] px-5 text-xs font-semibold text-white transition-opacity hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                {busy ? 'Deleting account...' : 'Permanently Delete Account'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
