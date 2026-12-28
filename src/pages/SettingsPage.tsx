import { Cloud, Database, Loader2, LogOut, Monitor, Moon, Shield, Sun, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { DeleteAccountModal } from '../components/DeleteAccountModal.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme, type ThemeMode } from '../context/ThemeContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { apiRequest } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService, type UserSettingsPayload } from '../services/data/index.ts';

export function SettingsPage() {
  const { user, health, logout, changePassword } = useAuth();
  const { theme, setTheme } = useTheme();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState<UserSettingsPayload>({
    emailNotifications: true,
    messageNotifications: true,
    followNotifications: true,
    newPostNotifications: true,
    privateProfile: false,
    theme: 'system',
  });
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    dataService
      .getUserSettings(user.id)
      .then((res) => {
        if (active) setSettings(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const handleToggleSetting = async (
    key: keyof Pick<
      UserSettingsPayload,
      'emailNotifications' | 'messageNotifications' | 'followNotifications' | 'newPostNotifications' | 'privateProfile'
    >
  ) => {
    if (!user) return;
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    setSavingPrefs(true);
    try {
      await dataService.updateUserSettings(user.id, next);
      showToast('Preferences saved', 'success');
    } catch (err) {
      setSettings(settings);
      showToast(err instanceof Error ? err.message : 'Unable to save preferences.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleThemeChange = async (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    if (!user) return;
    const prev = settings;
    const next: UserSettingsPayload = { ...settings, theme: nextTheme };
    setSettings(next);
    setSavingPrefs(true);
    try {
      await dataService.updateUserSettings(user.id, next);
      showToast(
        nextTheme === 'system'
          ? 'Theme set to System Default'
          : nextTheme === 'dark'
            ? 'Dark Mode enabled'
            : 'Light Mode enabled',
        'success'
      );
    } catch {
      setSettings(prev);
      showToast('Applied locally — could not sync theme to your account right now.', 'info');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmNewPassword) {
      setError('New passwords do not match.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    setSaving(true);
    try {
      if (ACTIVE_DATA_PROVIDER === 'firebase') {
        await changePassword(newPassword);
      } else {
        await apiRequest('/api/auth/password', {
          method: 'PUT',
          body: JSON.stringify({ currentPassword, newPassword, confirmNewPassword }),
        });
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      showToast('Password updated', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/welcome', { replace: true });
  };

  return (
    <AppLayout>
      <div className="space-y-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Settings
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Manage your appearance, privacy preferences, account security, and integrations.
          </p>
        </div>

        <SetupNotice />

        {/* Appearance (Light / Dark / System Default) */}
        <section className="liquid-surface rounded-3xl p-5 sm:p-6">
          <div className="flex flex-col gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Appearance</h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Choose Light Mode, Dark Mode, or automatically match your device setting.
              </p>
            </div>
            <div
              role="radiogroup"
              aria-label="Theme preference"
              className="liquid-segmented grid w-full grid-cols-1 gap-1 rounded-2xl p-1 sm:w-fit sm:grid-cols-3 sm:rounded-full"
            >
              {(
                [
                  { id: 'light' as const, label: 'Light Mode', icon: Sun },
                  { id: 'dark' as const, label: 'Dark Mode', icon: Moon },
                  { id: 'system' as const, label: 'System Default', icon: Monitor },
                ]
              ).map((option) => {
                const Icon = option.icon;
                const active = theme === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={savingPrefs}
                    onClick={() => handleThemeChange(option.id)}
                    className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-all whitespace-nowrap disabled:opacity-60 sm:rounded-full ${
                      active
                        ? 'liquid-segmented-active'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Cloud Configuration Summary */}
        <section className="liquid-surface space-y-4 rounded-3xl p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            Deployment connections
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="liquid-inset rounded-2xl p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <Database className="h-4 w-4 text-[var(--accent)]" />
                {ACTIVE_DATA_PROVIDER === 'firebase' ? 'Google Cloud Firestore' : 'MongoDB Atlas'}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {ACTIVE_DATA_PROVIDER === 'firebase'
                  ? health?.database === 'connected' || health?.database === 'firebase-active'
                    ? 'Active cloud database storing users, profiles, posts, comments, likes, follows, chats, notifications, and settings. Architecture is ready for future MongoDB Atlas migration.'
                    : health?.databaseMessage || 'Checking Firebase Firestore connection.'
                  : health?.database === 'connected'
                    ? 'Connected to MongoDB Atlas.'
                    : 'Waiting for MONGODB_URI environment variable.'}
              </p>
            </div>
            <div className="liquid-inset rounded-2xl p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <Cloud className="h-4 w-4 text-[var(--accent)]" />
                Cloudinary Media
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {health?.cloudinary
                  ? 'Configured for image, video, and profile avatar uploads.'
                  : 'Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server to enable media uploads.'}
              </p>
            </div>
          </div>
        </section>

        {user && (
          <section className="liquid-surface space-y-3 rounded-3xl p-5 sm:p-6">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Privacy &amp; Notifications
            </h2>
            {[
              {
                key: 'privateProfile' as const,
                label: 'Private account',
                desc: 'Approve every new follower request before they can see your posts.',
              },
              {
                key: 'followNotifications' as const,
                label: 'Follow & request alerts',
                desc: 'Get notified for new followers and follow requests.',
              },
              {
                key: 'newPostNotifications' as const,
                label: 'New post alerts',
                desc: 'Receive alerts when accounts you follow publish a post.',
              },
              {
                key: 'messageNotifications' as const,
                label: 'Message notifications',
                desc: 'Show alerts for incoming direct messages.',
              },
              {
                key: 'emailNotifications' as const,
                label: 'Email notifications',
                desc: 'Receive important account and activity updates.',
              },
            ].map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-4 border-t border-[var(--divider)] pt-3 first:border-t-0 first:pt-0"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-primary)]">{item.label}</p>
                  <p className="text-xs text-[var(--text-secondary)]">{item.desc}</p>
                </div>
                <button
                  type="button"
                  disabled={savingPrefs}
                  aria-pressed={settings[item.key]}
                  onClick={() => handleToggleSetting(item.key)}
                  className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                    settings[item.key] ? 'bg-[var(--accent)]' : 'bg-[var(--hover-bg)] ring-1 ring-[var(--glass-border)]'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                      settings[item.key] ? 'translate-x-5 bg-[var(--text-on-accent)]' : 'translate-x-0 bg-white dark:bg-[#a8a8a8]'
                    }`}
                  />
                </button>
              </div>
            ))}
          </section>
        )}

        {/* Account Security */}
        {user && (
          <section className="liquid-surface rounded-3xl p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Account &amp; Password
              </h2>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
              <span>@{user.username}</span>
              {user.email && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{user.email}</span>
                </>
              )}
            </div>

            <form onSubmit={handlePasswordChange} className="mt-5 max-w-md space-y-3.5">
              {ACTIVE_DATA_PROVIDER !== 'firebase' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                    Current password
                  </label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                  />
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  New password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Confirm new password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="liquid-input h-11 w-full rounded-2xl px-4 text-sm"
                />
              </div>

              {error && <p className="text-xs text-[var(--danger)]">{error}</p>}

              <button
                type="submit"
                disabled={saving}
                className="liquid-btn-primary inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Update password
              </button>
            </form>
          </section>
        )}

        {user && (
          <section className="liquid-surface space-y-4 rounded-3xl p-5 sm:p-6">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Account
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Manage your session or permanently remove your Clikzy account and associated data.
              </p>
            </div>

            <div className="flex flex-col gap-3 border-t border-[var(--divider)] pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">Sign out</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  End your active session on this browser.
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="liquid-btn-secondary inline-flex h-10 w-fit items-center gap-2 rounded-full px-5 text-xs font-semibold whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" />
                Logout
              </button>
            </div>

            <div className="flex flex-col gap-3 border-t border-[var(--divider)] pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--danger)]">Delete Account</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Permanently delete your account, profile, posts, messages, and connections. This cannot be undone.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(true)}
                className="inline-flex h-11 w-full shrink-0 items-center justify-center gap-2 rounded-full border border-[var(--danger-border)] bg-[var(--danger-soft)] px-5 text-xs font-semibold text-[var(--danger)] transition-opacity hover:opacity-85 whitespace-nowrap sm:h-10 sm:w-auto"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Account
              </button>
            </div>
          </section>
        )}
      </div>

      <DeleteAccountModal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        onDeleted={() => {
          setDeleteModalOpen(false);
          navigate('/welcome', { replace: true });
        }}
      />
    </AppLayout>
  );
}
