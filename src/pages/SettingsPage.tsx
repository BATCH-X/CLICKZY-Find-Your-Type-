import { Bookmark, Languages, Loader2, LogOut, Monitor, Moon, RotateCcw, Shield, Sparkles, Sun, Trash2, VolumeX } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { BrandMark } from '../components/BrandLogo.tsx';
import { DeleteAccountModal } from '../components/DeleteAccountModal.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { LANGUAGE_OPTIONS } from '../constants/passportOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useCaptcha } from '../context/CaptchaContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { useTheme, type ThemeMode } from '../context/ThemeContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { apiRequest } from '../services/api.ts';
import { ACTIVE_DATA_PROVIDER, dataService, type UserSettingsPayload } from '../services/data/index.ts';
import type { MutedUserItem } from '../types/index.ts';
import { emitRecommendationsChanged } from '../utils/recommendationEvents.ts';

export function SettingsPage() {
  const { user, logout, changePassword } = useAuth();
  const { verifyAuthAction } = useCaptcha();
  const { showActivityStatus, setShowActivityStatus, isRtdbConfigured, ownPresenceConnected } = useSocket();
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
    callNotifications: true,
    privateProfile: false,
    allowDiscovery: true,
    showActivityStatus: true,
    theme: 'system',
    preferredLanguage: 'English',
    conversationChemistryEnabled: true,
    autoTranslateEnabled: false,
  });
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [mutedUsers, setMutedUsers] = useState<MutedUserItem[]>([]);
  const [unmutingId, setUnmutingId] = useState<string | null>(null);
  const [dismissedCount, setDismissedCount] = useState(0);
  const [resettingDismissed, setResettingDismissed] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    dataService
      .getUserSettings(user.id)
      .then((res) => {
        if (active) {
          setSettings({
            ...res,
            callNotifications: res.callNotifications ?? true,
            allowDiscovery: res.allowDiscovery !== false,
            showActivityStatus: res.showActivityStatus !== false,
            preferredLanguage: res.preferredLanguage || 'English',
            conversationChemistryEnabled: res.conversationChemistryEnabled !== false,
            autoTranslateEnabled: Boolean(res.autoTranslateEnabled),
          });
        }
      })
      .catch(() => {});
    if (dataService.getDismissedSuggestionIds) {
      dataService
        .getDismissedSuggestionIds(user.id)
        .then((ids) => {
          if (active) setDismissedCount(ids.length);
        })
        .catch(() => {});
    }
    if (dataService.getMutedUsers) {
      dataService
        .getMutedUsers(user.id)
        .then((list) => {
          if (active) setMutedUsers(list);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [user]);

  const handleUnmute = async (target: MutedUserItem) => {
    if (!user || !dataService.unmuteUser) return;
    setUnmutingId(target.id);
    try {
      await dataService.unmuteUser(user.id, target.id);
      setMutedUsers((prev) => prev.filter((u) => u.id !== target.id));
      showToast(`Unmuted @${target.username}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to unmute account.', 'error');
    } finally {
      setUnmutingId(null);
    }
  };

  const handleToggleSetting = async (
    key: keyof Pick<
      UserSettingsPayload,
      | 'emailNotifications'
      | 'messageNotifications'
      | 'followNotifications'
      | 'newPostNotifications'
      | 'callNotifications'
      | 'privateProfile'
      | 'allowDiscovery'
      | 'showActivityStatus'
      | 'conversationChemistryEnabled'
      | 'autoTranslateEnabled'
    >
  ) => {
    if (!user) return;
    const prevValue =
      key === 'showActivityStatus'
        ? showActivityStatus
        : key === 'allowDiscovery'
          ? settings.allowDiscovery !== false
          : Boolean(settings[key]);
    const nextValue = !prevValue;
    const next: UserSettingsPayload = { ...settings, [key]: nextValue };
    setSettings(next);
    if (key === 'showActivityStatus') {
      setShowActivityStatus(nextValue);
    }
    setSavingPrefs(true);
    try {
      await dataService.updateUserSettings(user.id, next);
      showToast(
        key === 'showActivityStatus'
          ? nextValue
            ? 'Activity status is now visible'
            : 'Activity status is now hidden'
          : key === 'allowDiscovery'
            ? nextValue
              ? 'Your profile can now appear in discovery suggestions'
              : 'Your profile is now hidden from discovery suggestions'
            : 'Preferences saved',
        'success'
      );
    } catch (err) {
      setSettings(settings);
      if (key === 'showActivityStatus') {
        setShowActivityStatus(prevValue);
      }
      showToast(err instanceof Error ? err.message : 'Unable to save preferences.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleLanguageChange = async (lang: string) => {
    if (!user) return;
    const prev = settings;
    const next: UserSettingsPayload = { ...settings, preferredLanguage: lang };
    setSettings(next);
    setSavingPrefs(true);
    try {
      await dataService.updateUserSettings(user.id, next);
      showToast(`Preferred language set to ${lang}`, 'success');
    } catch (err) {
      setSettings(prev);
      showToast(err instanceof Error ? err.message : 'Unable to save language preference.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleResetDismissed = async () => {
    if (!user || !dataService.clearDismissedSuggestions || resettingDismissed) return;
    setResettingDismissed(true);
    try {
      await dataService.clearDismissedSuggestions(user.id);
      setDismissedCount(0);
      emitRecommendationsChanged('dismissed_cleared');
      showToast('Dismissed suggestions cleared', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to clear dismissed accounts.', 'error');
    } finally {
      setResettingDismissed(false);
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
        const captcha = await verifyAuthAction('password_change');
        await apiRequest('/api/auth/password', {
          method: 'PUT',
          body: JSON.stringify({
            currentPassword,
            newPassword,
            confirmNewPassword,
            ...(captcha.token ? { captchaToken: captcha.token, captchaTokenType: captcha.tokenType } : {}),
          }),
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

        {user && (
          <section className="liquid-surface space-y-4 rounded-3xl p-5 sm:p-6">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Privacy
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Control who can follow your account and see your activity status.
              </p>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-[var(--divider)] pt-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)]">Private account</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Approve every new follower request before they can see your posts.
                </p>
              </div>
              <button
                type="button"
                disabled={savingPrefs}
                aria-pressed={settings.privateProfile}
                onClick={() => handleToggleSetting('privateProfile')}
                className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                  settings.privateProfile ? 'bg-[var(--accent)]' : 'bg-[var(--hover-bg)] ring-1 ring-[var(--glass-border)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                    settings.privateProfile ? 'translate-x-5 bg-[var(--text-on-accent)]' : 'translate-x-0 bg-white dark:bg-[#a8a8a8]'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-[var(--divider)] pt-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Appear in discovery &amp; suggestions
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Let people in your age group discover your profile through compatibility recommendations.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.allowDiscovery !== false}
                aria-label="Appear in discovery and suggestions"
                disabled={savingPrefs}
                onClick={() => handleToggleSetting('allowDiscovery')}
                className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                  settings.allowDiscovery !== false
                    ? 'bg-[var(--accent)]'
                    : 'bg-[var(--hover-bg)] ring-1 ring-[var(--glass-border)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                    settings.allowDiscovery !== false
                      ? 'translate-x-5 bg-[var(--text-on-accent)]'
                      : 'translate-x-0 bg-white dark:bg-[#a8a8a8]'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2.5 border-t border-[var(--divider)] pt-3">
              <p className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                Activity Status
              </p>
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text-primary)]">Show Activity Status</p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Allow other users to see when you&apos;re online or recently active.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showActivityStatus}
                  aria-label="Show Activity Status"
                  disabled={savingPrefs}
                  onClick={() => handleToggleSetting('showActivityStatus')}
                  className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                    showActivityStatus ? 'bg-[var(--accent)]' : 'bg-[var(--hover-bg)] ring-1 ring-[var(--glass-border)]'
                  }`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                      showActivityStatus ? 'translate-x-5 bg-[var(--text-on-accent)]' : 'translate-x-0 bg-white dark:bg-[#a8a8a8]'
                    }`}
                  />
                </button>
              </div>
              {isRtdbConfigured ? (
                <p className="text-[11px] text-[var(--text-muted)]">
                  {ownPresenceConnected
                    ? showActivityStatus
                      ? 'Your connection is live and visible to other members.'
                      : 'Your connection is live, and hidden from other members.'
                    : 'Not connected to the live presence service right now.'}
                </p>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Your preference is saved. Live online indicators stay hidden until Firebase Realtime Database is enabled for this project.
                </p>
              )}
            </div>
          </section>
        )}

        {user && (
          <section className="liquid-surface space-y-3 rounded-3xl p-5 sm:p-6">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Notifications
            </h2>
            {[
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
                key: 'callNotifications' as const,
                label: 'Voice & video calls',
                desc: 'Show incoming call alerts when someone calls you.',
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

        {user && (
          <section className="liquid-surface space-y-4 rounded-3xl p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Recommendations, Language &amp; Chat Assist
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Control compatibility matching, AI conversation suggestions, and message translation.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--divider)] pt-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Conversation Chemistry suggestions
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Optional AI-assisted icebreakers, daily questions, and trivia in chats. Never auto-sends.
                </p>
              </div>
              <button
                type="button"
                disabled={savingPrefs}
                aria-pressed={settings.conversationChemistryEnabled !== false}
                onClick={() => handleToggleSetting('conversationChemistryEnabled')}
                className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                  settings.conversationChemistryEnabled !== false
                    ? 'bg-[var(--accent)]'
                    : 'bg-[var(--hover-bg)] ring-1 ring-[var(--glass-border)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                    settings.conversationChemistryEnabled !== false
                      ? 'translate-x-5 bg-[var(--text-on-accent)]'
                      : 'translate-x-0 bg-white dark:bg-[#a8a8a8]'
                  }`}
                />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--divider)] pt-3">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                  <Languages className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Preferred translation language
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Target language for the Live Language Bridge in direct messages.
                </p>
              </div>
              <select
                value={settings.preferredLanguage || 'English'}
                disabled={savingPrefs}
                onChange={(e) => void handleLanguageChange(e.target.value)}
                aria-label="Preferred translation language"
                className="liquid-input h-9 rounded-full px-3.5 text-xs font-medium text-[var(--text-primary)]"
              >
                {LANGUAGE_OPTIONS.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-[var(--divider)] pt-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Auto-translate incoming messages
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Automatically request translation when viewing messages. Original text is always preserved.
                </p>
              </div>
              <button
                type="button"
                disabled={savingPrefs}
                aria-pressed={Boolean(settings.autoTranslateEnabled)}
                onClick={() => handleToggleSetting('autoTranslateEnabled')}
                className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                  settings.autoTranslateEnabled
                    ? 'bg-[var(--accent)]'
                    : 'bg-[var(--hover-bg)] ring-1 ring-[var(--glass-border)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                    settings.autoTranslateEnabled
                      ? 'translate-x-5 bg-[var(--text-on-accent)]'
                      : 'translate-x-0 bg-white dark:bg-[#a8a8a8]'
                  }`}
                />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--divider)] pt-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Dismissed suggestions ({dismissedCount})
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Accounts you dismissed stay hidden from recommendations unless you reset them.
                </p>
              </div>
              <button
                type="button"
                disabled={dismissedCount === 0 || resettingDismissed}
                onClick={() => void handleResetDismissed()}
                className="liquid-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-45"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${resettingDismissed ? 'animate-spin' : ''}`} />
                Reset dismissed
              </button>
            </div>
          </section>
        )}

        {user && (
          <section className="liquid-surface space-y-4 rounded-3xl p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bookmark className="h-4 w-4 text-[var(--accent)]" />
                <div>
                  <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    Saved Posts &amp; Collections
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    View posts you bookmarked and organize them into custom collections.
                  </p>
                </div>
              </div>
              <Link
                to={`/profile/${user.username}?tab=saved`}
                className="liquid-btn-secondary inline-flex h-9 items-center rounded-full px-4 text-xs font-semibold"
              >
                Open Saved
              </Link>
            </div>

            <div className="border-t border-[var(--divider)] pt-4">
              <div className="flex items-center gap-2">
                <VolumeX className="h-4 w-4 text-[var(--text-secondary)]" />
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">Muted Accounts</h3>
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Posts from muted accounts are hidden from your home feed.
              </p>
              {mutedUsers.length === 0 ? (
                <p className="mt-3 text-xs text-[var(--text-muted)]">You haven&apos;t muted any accounts.</p>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {mutedUsers.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-subtle)] px-3.5 py-2.5"
                    >
                      <Link to={`/profile/${m.username}`} className="flex min-w-0 items-center gap-2.5">
                        <Avatar src={m.avatarUrl} name={m.displayName} size="xs" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{m.displayName}</p>
                          <p className="truncate text-[11px] text-[var(--text-muted)]">@{m.username}</p>
                        </div>
                      </Link>
                      <button
                        type="button"
                        disabled={unmutingId === m.id}
                        onClick={() => void handleUnmute(m)}
                        className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center rounded-full px-3 text-[11px] font-semibold disabled:opacity-50"
                      >
                        {unmutingId === m.id ? 'Unmuting...' : 'Unmute'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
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
                Manage your session or permanently remove your account and associated data.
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

        {/* TWIBE Brand Identity */}
        <section className="liquid-surface rounded-3xl p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <BrandMark size={30} variant="app-icon" />
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  TWIBE Brand Assets
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Download official logos, app icons, and color palette swatches.
                </p>
              </div>
            </div>
            <Link
              to="/logos"
              className="liquid-btn-secondary inline-flex h-10 w-fit shrink-0 items-center justify-center rounded-full px-5 text-xs font-semibold whitespace-nowrap"
            >
              View Logos
            </Link>
          </div>
        </section>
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
