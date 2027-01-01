import { formatDistanceToNow } from 'date-fns';
import {
  Bell,
  Compass,
  Hash,
  Home,
  Lock,
  LogOut,
  MessageCircle,
  PlusSquare,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  User as UserIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { CompatibilitySuggestionCard } from '../components/CompatibilitySuggestionCard.tsx';
import { DiscoveryFilterPanel } from '../components/DiscoveryFilterPanel.tsx';
import { useToast } from '../components/Toast.tsx';
import { UnlockFiltersModal } from '../components/UnlockFiltersModal.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useFilters } from '../context/FilterContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { dataService } from '../services/data/index.ts';
import type { ConnectionRecommendation, NotificationItem, UserProfile } from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';
import { emitRecommendationsChanged, subscribeRecommendationsChanged } from '../utils/recommendationEvents.ts';

interface AppLayoutProps {
  children: ReactNode;
  hideRightSidebar?: boolean;
  hideMobileDock?: boolean;
  hideMobileHeader?: boolean;
  fullViewport?: boolean;
}

function getActivityLabel(item: NotificationItem): string {
  switch (item.type) {
    case 'like':
      return 'liked your post';
    case 'comment':
      return 'commented on your post';
    case 'reply':
      return 'replied to your comment';
    case 'mention':
      return 'mentioned you';
    case 'repost':
      return 'reposted your post';
    case 'follow':
      return 'started following you';
    case 'follow_request':
      return 'requested to follow you';
    case 'follow_accepted':
      return 'accepted your follow request';
    case 'new_post':
      return 'published a new post';
    case 'message':
      return 'sent you a message';
    case 'share':
      return 'shared a post with you';
    case 'missed_call':
      return item.messagePreview?.toLowerCase().includes('video')
        ? 'missed a video call'
        : 'missed a voice call';
    default:
      return 'interacted with you';
  }
}

const SIDEBAR_CACHE_TTL_MS = 60_000;
const sidebarCache = new Map<
  string,
  {
    at: number;
    suggestions: ConnectionRecommendation[];
    trending: { tag: string; count: number }[];
    recentActivity: NotificationItem[];
  }
>();

function useIsDesktopSidebarVisible(): boolean {
  const [visible, setVisible] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1280px)').matches : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1280px)');
    const onChange = () => setVisible(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return visible;
}

export function AppLayout({
  children,
  hideRightSidebar = false,
  hideMobileDock = false,
  hideMobileHeader = false,
  fullViewport = false,
}: AppLayoutProps) {
  const { user, health, logout } = useAuth();
  const {
    completion,
    isFilterUnlocked,
    activeGroupCount,
    openFilterTrigger,
  } = useFilters();
  const { unreadMessages, unreadNotifications, onlineUsers, ownPresenceConnected, watchPresence } = useSocket();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const isDesktopSidebar = useIsDesktopSidebarVisible();
  const sidebarActive = !hideRightSidebar && isDesktopSidebar;

  const [suggestions, setSuggestions] = useState<ConnectionRecommendation[]>([]);
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [refreshingSug, setRefreshingSug] = useState(false);
  const [dismissBusy, setDismissBusy] = useState<Record<string, boolean>>({});
  const [trending, setTrending] = useState<{ tag: string; count: number }[]>([]);
  const [recentActivity, setRecentActivity] = useState<NotificationItem[]>([]);
  const [followingBusy, setFollowingBusy] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!sidebarActive || suggestions.length === 0) return;
    const unsubs = suggestions.map((rec) => watchPresence(rec.user.id));
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [sidebarActive, suggestions, watchPresence]);

  const loadSuggestions = useCallback(
    async (seed: number, excludeIds: string[] = []) => {
      if (!user) return [];
      if (dataService.getSuggestedConnections) {
        const recs = await dataService.getSuggestedConnections(user, {
          limit: 4,
          excludeIds,
          shuffleSeed: seed,
        });
        setSuggestions(recs);
        return recs;
      }
      const list = await dataService.getSuggestions(user.id);
      const mapped = list.slice(0, 4).map((u) => ({
        user: u,
        score: 0,
        reasons: [],
        sharedInterests: [],
        sharedHobbies: [],
        sharedMusic: [],
        sharedLanguages: [],
        sharedTraits: [],
        sharedActivities: [],
        sharedTravel: [],
        sharedGoals: [],
        sameConversationStyle: false,
        sameCountry: false,
        compatibilityLabel: 'In your age group',
        overlapPercent: null,
        comparedDimensions: 0,
      }));
      setSuggestions(mapped);
      return mapped;
    },
    [user]
  );

  useEffect(() => {
    let active = true;
    const dbReady = health?.database === 'connected' || health?.database === 'firebase-active';
    if (!sidebarActive || !dbReady || !user) {
      if (!sidebarActive) return;
      setSuggestions([]);
      setTrending([]);
      setRecentActivity([]);
      return;
    }

    const cached = sidebarCache.get(user.id);
    if (cached && Date.now() - cached.at < SIDEBAR_CACHE_TTL_MS) {
      setSuggestions(cached.suggestions);
      setTrending(cached.trending);
      setRecentActivity(cached.recentActivity);
      return;
    }

    const nextCache = {
      at: Date.now(),
      suggestions: [] as ConnectionRecommendation[],
      trending: [] as { tag: string; count: number }[],
      recentActivity: [] as NotificationItem[],
    };

    const pSug = loadSuggestions(0)
      .then((recs) => {
        nextCache.suggestions = recs;
      })
      .catch(() => {
        if (active) setSuggestions([]);
      });

    const pTrend = dataService
      .getFeed({ mode: 'global', viewerId: user.id, limit: 20 })
      .then((posts) => {
        if (!active) return;
        const counts = new Map<string, number>();
        for (const p of posts) {
          const tags = p.caption.match(/#[a-zA-Z0-9_]{2,28}/g) || [];
          for (const t of tags) {
            const key = t.toLowerCase();
            counts.set(key, (counts.get(key) || 0) + 1);
          }
        }
        const sorted = Array.from(counts.entries())
          .map(([tag, count]) => ({ tag, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5);
        nextCache.trending = sorted;
        setTrending(sorted);
      })
      .catch(() => {
        if (active) setTrending([]);
      });

    const pNotif = dataService
      .getNotifications(user.id)
      .then((res) => {
        if (!active) return;
        const top = res.notifications.slice(0, 4);
        nextCache.recentActivity = top;
        setRecentActivity(top);
      })
      .catch(() => {
        if (active) setRecentActivity([]);
      });

    void Promise.allSettled([pSug, pTrend, pNotif]).then(() => {
      if (active) {
        sidebarCache.set(user.id, { ...nextCache, at: Date.now() });
      }
    });

    return () => {
      active = false;
    };
  }, [sidebarActive, health?.database, user?.id, loadSuggestions]);

  // Real-time viewer follow-state sync for Suggested Users
  useEffect(() => {
    if (hideRightSidebar || !user?.id || !dataService.subscribeToMyFollowState) return;
    return dataService.subscribeToMyFollowState(user.id, ({ followingIds, pendingRequestIds }) => {
      setSuggestions((prev) =>
        prev.map((rec) => {
          const isFollowing = followingIds.has(rec.user.id);
          const followRequestStatus: 'none' | 'pending' =
            !isFollowing && pendingRequestIds.has(rec.user.id) ? 'pending' : 'none';
          if (rec.user.isFollowing === isFollowing && rec.user.followRequestStatus === followRequestStatus) {
            return rec;
          }
          return { ...rec, user: { ...rec.user, isFollowing, followRequestStatus } };
        })
      );
    });
  }, [hideRightSidebar, user?.id]);

  // Refresh sidebar recommendations whenever profile interests, passport visibility, or dismissals change
  useEffect(() => {
    if (hideRightSidebar || !user?.id) return;
    return subscribeRecommendationsChanged(() => {
      loadSuggestions(shuffleSeed).catch(() => {});
    });
  }, [hideRightSidebar, user?.id, shuffleSeed, loadSuggestions]);

  const handleRefreshSuggestions = async () => {
    if (!user || refreshingSug) return;
    setRefreshingSug(true);
    try {
      const nextSeed = shuffleSeed + 1;
      setShuffleSeed(nextSeed);
      await loadSuggestions(nextSeed, suggestions.map((r) => r.user.id));
    } catch {
      showToast('Could not refresh suggestions right now.', 'error');
    } finally {
      setRefreshingSug(false);
    }
  };

  const handleDismissSuggestion = async (target: UserProfile) => {
    if (!user || dismissBusy[target.id]) return;
    setDismissBusy((prev) => ({ ...prev, [target.id]: true }));
    setSuggestions((prev) => prev.filter((r) => r.user.id !== target.id));
    try {
      await dataService.dismissSuggestion?.(user.id, target.id);
      emitRecommendationsChanged('suggestion_dismissed');
      showToast(`Hidden @${target.username} from suggestions`, 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Could not dismiss suggestion.'), 'error');
    } finally {
      setDismissBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const handleFollowSuggestion = async (target: UserProfile) => {
    if (!user) {
      navigate('/welcome');
      return;
    }
    setFollowingBusy((prev) => ({ ...prev, [target.id]: true }));
    try {
      const res = await dataService.toggleFollow(user, target.id, target.isPrivate);
      setSuggestions((prev) =>
        prev.map((rec) =>
          rec.user.id === target.id
            ? {
                ...rec,
                user: {
                  ...rec.user,
                  isFollowing: res.isFollowing,
                  followRequestStatus: res.requestStatus || 'none',
                },
              }
            : rec
        )
      );
      showToast(
        res.requestStatus === 'pending'
          ? `Request sent to @${target.username}`
          : res.isFollowing
            ? `Following @${target.username}`
            : `Unfollowed @${target.username}`,
        'success'
      );
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to update follow state.'), 'error');
    } finally {
      setFollowingBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const handleLogout = async () => {
    await logout();
    showToast('Signed out', 'info');
    navigate('/welcome', { replace: true });
  };

  const profilePath = user ? `/profile/${user.username}` : '/welcome';
  const isHome = location.pathname === '/';

  const navItems = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/explore', label: 'Discover', icon: Compass },
    { to: '/create', label: 'Create Post', icon: PlusSquare },
    { to: '/messages', label: 'Messages', icon: MessageCircle, badge: unreadMessages },
    { to: '/notifications', label: 'Notifications', icon: Bell, badge: unreadNotifications },
    { to: profilePath, label: 'Profile', icon: UserIcon },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div
      className={`ambient-backdrop text-[var(--text-primary)] ${
        fullViewport ? 'flex min-h-screen h-[100dvh] flex-col overflow-hidden' : 'min-h-[100dvh]'
      }`}
    >
      {/* Minimal Frosted Liquid Glass Top Bar */}
      <header className={`liquid-nav sticky top-0 z-30 shrink-0 border-b pt-safe ${hideMobileHeader ? 'hidden md:block' : ''}`}>
        <div
          className={`mx-auto flex h-12 items-center justify-between gap-2 px-3 sm:px-5 lg:px-6 ${
            fullViewport ? 'w-full max-w-none' : 'max-w-[1360px]'
          }`}
        >
          <Link to="/" aria-label="TWIBE home" className="shrink-0 focus-visible:outline-none">
            <BrandLogo compact />
          </Link>

          <div className="flex items-center gap-1.5">
          {/* 1. Filters */}
          {user && (
            <button
              type="button"
              onClick={openFilterTrigger}
              aria-label={
                isFilterUnlocked
                  ? 'Open discovery filters'
                  : `Filters locked (${completion.percentage}% profile complete)`
              }
              title={
                isFilterUnlocked
                  ? 'Filters'
                  : `Complete profile to 100% to unlock Filters (${completion.percentage}%)`
              }
              className={`relative flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full transition-colors ${
                isFilterUnlocked
                  ? activeGroupCount > 0
                    ? 'bg-[var(--active-bg)] px-2.5 text-[var(--text-primary)] ring-1 ring-[var(--border)]'
                    : 'w-9 text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                  : 'w-9 text-[var(--text-muted)] opacity-75 hover:bg-[var(--hover-bg)] hover:opacity-100'
              }`}
            >
              <SlidersHorizontal className="h-[18px] w-[18px]" />
              {!isFilterUnlocked ? (
                <span
                  aria-hidden="true"
                  className="absolute right-0.5 top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-solid)] text-[var(--text-secondary)]"
                >
                  <Lock className="h-2 w-2" />
                </span>
              ) : activeGroupCount > 0 ? (
                <span className="text-[11px] font-semibold tabular-nums">{activeGroupCount}</span>
              ) : null}
            </button>
          )}

          {/* 2. Notifications */}
          <Link
            to="/notifications"
            aria-label="Notifications"
            title="Notifications"
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <Bell className="h-[18px] w-[18px]" />
            {unreadNotifications > 0 && (
              <span className="absolute right-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-[var(--text-on-accent)] tabular-nums">
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </Link>
          </div>
        </div>
      </header>

      <div
        className={`flex w-full ${
          fullViewport
            ? 'min-h-0 flex-1 overflow-hidden gap-0 px-0 max-w-none'
            : 'mx-auto max-w-[1360px] justify-center gap-6 px-0 sm:px-4 lg:px-6'
        }`}
      >
        {/* Desktop Left Navigation Sidebar */}
        <aside
          className={`hidden shrink-0 flex-col justify-between border-r border-[var(--divider)] py-5 lg:flex ${
            fullViewport
              ? 'h-full w-[224px] overflow-y-auto px-3 xl:w-[244px]'
              : 'sticky top-[48px] h-[calc(100dvh-48px)] w-[236px] pr-5 xl:w-[252px]'
          }`}
        >
          <nav aria-label="Primary navigation" className="flex flex-col gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.label}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `group flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-[14.5px] font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--active-bg)] text-[var(--text-primary)] shadow-[inset_0_1px_0_var(--glass-highlight)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span className="flex items-center gap-3">
                        <Icon
                          className={`h-[19px] w-[19px] shrink-0 transition-colors ${
                            isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                          }`}
                          strokeWidth={isActive ? 2.1 : 1.8}
                        />
                        <span>{item.label}</span>
                      </span>
                      {item.badge && item.badge > 0 ? (
                        <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--accent)] px-1.5 text-[10.5px] font-semibold text-[var(--text-on-accent)] tabular-nums">
                          {item.badge > 99 ? '99+' : item.badge}
                        </span>
                      ) : null}
                    </>
                  )}
                </NavLink>
              );
            })}

            {user && (
              <button
                type="button"
                onClick={handleLogout}
                className="mt-2 flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[14.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] whitespace-nowrap"
              >
                <LogOut className="h-[19px] w-[19px] shrink-0 text-[var(--text-muted)]" strokeWidth={1.8} />
                <span>Sign out</span>
              </button>
            )}
          </nav>

          {user && (
            <Link
              to={profilePath}
              className="liquid-inset flex items-center gap-3 rounded-2xl p-3 transition-colors hover:bg-[var(--hover-bg)]"
            >
              <Avatar
                src={user.avatarUrl}
                name={user.displayName}
                size="sm"
                isOnline={ownPresenceConnected}
                showPresence
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">{user.displayName}</p>
                <p className="truncate text-[11.5px] text-[var(--text-muted)]">@{user.username}</p>
              </div>
            </Link>
          )}
        </aside>

        {/* Central Content Column */}
        <main
          className={
            fullViewport
              ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-0 max-w-none'
              : `w-full min-w-0 ${
                  hideMobileHeader ? 'min-h-[100dvh] pt-0 md:min-h-[calc(100dvh-48px)] md:pt-6' : 'min-h-[calc(100dvh-48px)] pt-4 sm:pt-6'
                } ${
                  hideMobileDock
                    ? 'pb-0 lg:pb-12'
                    : 'pb-[calc(6.25rem+env(safe-area-inset-bottom,0px))] lg:pb-12'
                } ${
                  hideRightSidebar
                    ? hideMobileHeader
                      ? 'max-w-[960px] px-0 md:px-2'
                      : 'max-w-[960px] px-3 sm:px-2'
                    : 'max-w-[650px] px-3 sm:px-2'
                }`
          }
        >
          {children}
        </main>

        {/* Desktop Right Contextual Panel */}
        {!hideRightSidebar && (
          <aside className="sticky top-[48px] hidden h-[calc(100dvh-48px)] w-[300px] shrink-0 flex-col gap-4 overflow-y-auto py-5 xl:flex">
            {/* Suggested Accounts (hidden on Home where the inline carousel lives) */}
            {!isHome && (
              <div className="liquid-surface rounded-3xl p-4">
                <div className="flex items-center justify-between gap-2 px-1">
                  <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                    Suggested people
                  </h2>
                  <div className="flex items-center gap-2">
                    {user && (
                      <button
                        type="button"
                        disabled={refreshingSug}
                        onClick={() => void handleRefreshSuggestions()}
                        aria-label="Refresh suggested people"
                        title="Show different recommendations"
                        className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${refreshingSug ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                    <Link
                      to="/explore"
                      className="text-xs font-medium text-[var(--accent)] transition-opacity hover:opacity-80 whitespace-nowrap"
                    >
                      See all
                    </Link>
                  </div>
                </div>

                {suggestions.length === 0 ? (
                  <div className="mt-3 px-1">
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                      {health?.database === 'connected' || health?.database === 'firebase-active'
                        ? 'No new compatible suggestions right now.'
                        : 'Unable to load member suggestions right now.'}
                    </p>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-col gap-2.5">
                    {suggestions.map((rec) => (
                      <CompatibilitySuggestionCard
                        key={rec.user.id}
                        recommendation={rec}
                        isOnline={onlineUsers.has(rec.user.id)}
                        busy={Boolean(followingBusy[rec.user.id])}
                        dismissBusy={Boolean(dismissBusy[rec.user.id])}
                        compact
                        onFollow={(p) => void handleFollowSuggestion(p)}
                        onDismiss={(p) => void handleDismissSuggestion(p)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Trending Topics */}
            <div className="liquid-surface rounded-3xl p-5">
              <div className="flex items-center gap-2">
                <Hash className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                  Trending topics
                </h2>
              </div>
              {trending.length === 0 ? (
                <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                  Use #hashtags in your posts to start community topics.
                </p>
              ) : (
                <div className="mt-3 space-y-1">
                  {trending.map((item) => (
                    <Link
                      key={item.tag}
                      to={`/explore?q=${encodeURIComponent(item.tag)}`}
                      className="flex items-center justify-between rounded-xl px-2.5 py-2 text-xs transition-colors hover:bg-[var(--hover-bg)]"
                    >
                      <span className="font-medium text-[var(--text-primary)]">{item.tag}</span>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums">{item.count}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Activity */}
            <div className="liquid-surface rounded-3xl p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                  Recent activity
                </h2>
                <Link
                  to="/notifications"
                  className="text-xs font-medium text-[var(--accent)] transition-opacity hover:opacity-80 whitespace-nowrap"
                >
                  View all
                </Link>
              </div>
              {recentActivity.length === 0 ? (
                <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                  New follows, likes, comments, and replies will appear here.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {recentActivity.map((item) => (
                    <Link
                      key={item.id}
                      to={
                        item.type === 'message' && item.conversationId
                          ? `/messages?conversation=${item.conversationId}`
                          : item.postSlug || item.postId
                            ? `/post/${item.postSlug || item.postId}`
                            : '/notifications'
                      }
                      className="flex items-start gap-2.5 text-xs transition-opacity hover:opacity-85"
                    >
                      <Avatar src={item.actor?.avatarUrl} name={item.actor?.displayName || 'Member'} size="xs" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[var(--text-primary)]">
                          <span className="font-semibold">{item.actor?.displayName || 'Member'}</span>{' '}
                          <span className="text-[var(--text-secondary)]">{getActivityLabel(item)}</span>
                        </p>
                        <p className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                          {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                        </p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>

          </aside>
        )}
      </div>

      {/* Mobile Floating Translucent Liquid Glass Pill Navigation */}
      {!hideMobileDock && (
        <nav
          aria-label="Mobile navigation"
          className="liquid-dock fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] left-1/2 z-40 grid w-[min(calc(100vw-1.5rem),420px)] -translate-x-1/2 grid-cols-5 items-center gap-0.5 rounded-full p-1.5 lg:hidden"
        >
          {[
            { to: '/', label: 'Home', icon: Home },
            { to: '/explore', label: 'Discover', icon: Search },
            { to: '/create', label: 'Post', icon: PlusSquare },
            { to: '/messages', label: 'Messages', icon: MessageCircle, badge: unreadMessages },
            { to: profilePath, label: 'Profile', icon: UserIcon },
          ].map((item) => {
            const Icon = item.icon;
            const active =
              item.to === '/'
                ? location.pathname === '/'
                : location.pathname.startsWith(item.to.split('/').slice(0, 2).join('/'));
            return (
              <Link
                key={item.label}
                to={item.to}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`relative flex h-12 min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-full transition-all duration-200 active:scale-95 ${
                  active
                    ? 'bg-[var(--active-bg)] text-[var(--text-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
                }`}
              >
                <div className="relative flex items-center justify-center">
                  <Icon className="h-[20px] w-[20px]" strokeWidth={active ? 2.25 : 1.75} />
                  {item.badge && item.badge > 0 ? (
                    <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[9px] font-bold text-[var(--text-on-accent)] tabular-nums">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  ) : null}
                </div>
                <span className={`text-[9.5px] leading-none whitespace-nowrap ${active ? 'font-semibold' : 'font-medium'}`}>
                  {item.label}
                </span>
              </Link>
            );
          })}
        </nav>
      )}

      <UnlockFiltersModal />
      <DiscoveryFilterPanel />
    </div>
  );
}
