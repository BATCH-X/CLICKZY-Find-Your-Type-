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
  Search,
  Settings,
  SlidersHorizontal,
  User as UserIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { DiscoveryFilterPanel } from '../components/DiscoveryFilterPanel.tsx';
import { useToast } from '../components/Toast.tsx';
import { UnlockFiltersModal } from '../components/UnlockFiltersModal.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useFilters } from '../context/FilterContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { dataService } from '../services/data/index.ts';
import type { NotificationItem, UserProfile } from '../types/index.ts';

interface AppLayoutProps {
  children: ReactNode;
  hideRightSidebar?: boolean;
}

export function AppLayout({ children, hideRightSidebar = false }: AppLayoutProps) {
  const { user, health, logout } = useAuth();
  const {
    completion,
    isFilterUnlocked,
    activeGroupCount,
    openFilterTrigger,
  } = useFilters();
  const { unreadMessages, unreadNotifications, onlineUsers } = useSocket();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [suggestions, setSuggestions] = useState<UserProfile[]>([]);
  const [trending, setTrending] = useState<{ tag: string; count: number }[]>([]);
  const [recentActivity, setRecentActivity] = useState<NotificationItem[]>([]);
  const [followingBusy, setFollowingBusy] = useState<Record<string, boolean>>({});
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [topSearch, setTopSearch] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  const handleTopSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = topSearch.trim();
    navigate(q ? `/explore?q=${encodeURIComponent(q)}` : '/explore');
  };

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    let active = true;
    const dbReady = health?.database === 'connected' || health?.database === 'firebase-active';
    if (hideRightSidebar || !dbReady || !user) {
      setSuggestions([]);
      setTrending([]);
      setRecentActivity([]);
      return;
    }

    dataService
      .getSuggestions(user.id)
      .then((list) => {
        if (active) setSuggestions(list);
      })
      .catch(() => {
        if (active) setSuggestions([]);
      });

    dataService
      .getFeed({ mode: 'global', viewerId: user.id, limit: 30 })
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
        setTrending(sorted);
      })
      .catch(() => {
        if (active) setTrending([]);
      });

    dataService
      .getNotifications(user.id)
      .then((res) => {
        if (active) setRecentActivity(res.notifications.slice(0, 4));
      })
      .catch(() => {
        if (active) setRecentActivity([]);
      });

    return () => {
      active = false;
    };
  }, [hideRightSidebar, health?.database, user?.id]);

  const handleFollowSuggestion = async (target: UserProfile) => {
    if (!user) {
      navigate('/welcome');
      return;
    }
    setFollowingBusy((prev) => ({ ...prev, [target.id]: true }));
    try {
      const res = await dataService.toggleFollow(user, target.id, target.isPrivate);
      setSuggestions((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? { ...u, isFollowing: res.isFollowing, followRequestStatus: res.requestStatus || 'none' }
            : u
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
      showToast(err instanceof Error ? err.message : 'Unable to update follow state.', 'error');
    } finally {
      setFollowingBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const handleLogout = async () => {
    setAccountMenuOpen(false);
    await logout();
    showToast('Signed out of CLICKSY', 'info');
    navigate('/welcome', { replace: true });
  };

  const profilePath = user ? `/profile/${user.username}` : '/welcome';

  const navItems = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/explore', label: 'Explore', icon: Compass },
    { to: '/create', label: 'Create Post', icon: PlusSquare },
    { to: '/messages', label: 'Messages', icon: MessageCircle, badge: unreadMessages },
    { to: '/notifications', label: 'Notifications', icon: Bell, badge: unreadNotifications },
    { to: profilePath, label: 'Profile', icon: UserIcon },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="min-h-[100dvh] ambient-backdrop text-[var(--text-primary)]">
      {/* Compact Frosted Liquid Glass Top Bar */}
      <header className="liquid-nav sticky top-0 z-30 border-b pt-safe">
        <div className="mx-auto flex h-14 max-w-[1360px] items-center justify-between gap-2 px-3 sm:px-5 lg:px-6">
          <div className="flex shrink-0 items-center gap-3">
            <Link to="/" className="rounded-xl focus-visible:outline-none">
              <BrandLogo compact />
            </Link>
          </div>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-1 sm:gap-1.5">
            {/* 1. Search Bar */}
            <form
              onSubmit={handleTopSearchSubmit}
              className="liquid-inset hidden h-9 w-full max-w-[260px] items-center gap-2 rounded-full px-3 md:flex"
              role="search"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={topSearch}
                onChange={(e) => setTopSearch(e.target.value)}
                placeholder="Search CLICKSY"
                aria-label="Search CLICKSY"
                className="w-full min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </form>
            <Link
              to="/explore"
              aria-label="Search CLICKSY"
              title="Search"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] md:hidden sm:h-9 sm:w-9"
            >
              <Search className="h-[18px] w-[18px]" />
            </Link>

            {/* 2. Filter Button (strictly immediately before Notifications) */}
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
                    ? 'Discovery filters'
                    : `Complete profile to 100% to unlock Filters (${completion.percentage}%)`
                }
                className={`relative flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full transition-colors sm:h-9 ${
                  isFilterUnlocked
                    ? activeGroupCount > 0
                      ? 'bg-[var(--active-bg)] px-2.5 text-[var(--text-primary)] ring-1 ring-[var(--border)]'
                      : 'w-10 text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] sm:w-9'
                    : 'w-10 text-[var(--text-muted)] opacity-75 hover:bg-[var(--hover-bg)] hover:opacity-100 sm:w-9'
                }`}
              >
                <SlidersHorizontal className="h-[18px] w-[18px]" />
                {!isFilterUnlocked ? (
                  <span
                    aria-hidden="true"
                    className="absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-solid)] text-[var(--text-secondary)]"
                  >
                    <Lock className="h-2 w-2" />
                  </span>
                ) : activeGroupCount > 0 ? (
                  <span className="text-[11px] font-semibold tabular-nums">{activeGroupCount}</span>
                ) : null}
              </button>
            )}

            {/* 3. Notifications */}
            <Link
              to="/notifications"
              aria-label="Notifications"
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] sm:h-9 sm:w-9"
            >
              <Bell className="h-[18px] w-[18px]" />
              {unreadNotifications > 0 && (
                <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold text-[var(--text-on-accent)] tabular-nums">
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </span>
              )}
            </Link>

            <Link
              to="/settings"
              aria-label="Settings"
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] sm:flex"
            >
              <Settings className="h-[18px] w-[18px]" />
            </Link>

            {user && (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((o) => !o)}
                  aria-label="Account menu"
                  aria-expanded={accountMenuOpen}
                  className="liquid-inset flex h-10 items-center gap-2 rounded-full p-1 pr-2.5 transition-colors hover:bg-[var(--hover-bg)] sm:h-9"
                >
                  <Avatar src={user.avatarUrl} name={user.displayName} size="xs" isOnline showPresence />
                  <span className="hidden max-w-[96px] truncate text-xs font-medium text-[var(--text-primary)] sm:inline">
                    {user.displayName.split(' ')[0]}
                  </span>
                </button>
                {accountMenuOpen && (
                  <div className="liquid-menu animate-glass-in absolute right-0 top-12 z-40 w-52 rounded-2xl p-1.5">
                    <div className="border-b border-[var(--divider)] px-3 py-2.5">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{user.displayName}</p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">@{user.username}</p>
                    </div>
                    <Link
                      to={profilePath}
                      onClick={() => setAccountMenuOpen(false)}
                      className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                    >
                      <UserIcon className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                      Profile
                    </Link>
                    <Link
                      to="/settings"
                      onClick={() => setAccountMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--hover-bg)]"
                    >
                      <Settings className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                      Settings
                    </Link>
                    <div className="my-1 border-t border-[var(--divider)]" />
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1360px] justify-center gap-6 px-0 sm:px-4 lg:px-6">
        {/* Desktop Left Navigation Sidebar */}
        <aside className="sticky top-[56px] hidden h-[calc(100dvh-56px)] w-[236px] shrink-0 flex-col justify-between border-r border-[var(--divider)] py-5 pr-5 lg:flex xl:w-[252px]">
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
              <Avatar src={user.avatarUrl} name={user.displayName} size="sm" isOnline showPresence />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">{user.displayName}</p>
                <p className="truncate text-[11.5px] text-[var(--text-muted)]">@{user.username}</p>
              </div>
            </Link>
          )}
        </aside>

        {/* Central Content Column */}
        <main
          className={`min-h-[calc(100dvh-56px)] w-full min-w-0 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] pt-4 sm:pt-6 lg:pb-12 ${
            hideRightSidebar ? 'max-w-[960px] px-3 sm:px-2' : 'max-w-[650px] px-3 sm:px-2'
          }`}
        >
          {children}
        </main>

        {/* Desktop Right Contextual Panel */}
        {!hideRightSidebar && (
          <aside className="sticky top-[56px] hidden h-[calc(100dvh-56px)] w-[300px] shrink-0 flex-col gap-4 overflow-y-auto py-5 xl:flex">
            {/* Suggested Accounts */}
            <div className="liquid-surface rounded-3xl p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                  Suggested accounts
                </h2>
                <Link
                  to="/explore"
                  className="text-xs font-medium text-[var(--accent)] transition-opacity hover:opacity-80 whitespace-nowrap"
                >
                  See all
                </Link>
              </div>

              {suggestions.length === 0 ? (
                <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">
                  {health?.database === 'connected' || health?.database === 'firebase-active'
                    ? 'New members who join CLICKSY will appear here as the community grows.'
                    : 'Unable to load member suggestions right now.'}
                </p>
              ) : (
                <div className="mt-4 flex flex-col gap-3">
                  {suggestions.map((person) => {
                    const liveOnline = onlineUsers.has(person.id) || person.isOnline;
                    const label =
                      person.followRequestStatus === 'pending'
                        ? 'Requested'
                        : person.isFollowing
                          ? 'Following'
                          : 'Follow';
                    return (
                      <div key={person.id} className="flex items-center justify-between gap-3">
                        <Link to={`/profile/${person.username}`} className="group flex min-w-0 items-center gap-2.5">
                          <Avatar
                            src={person.avatarUrl}
                            name={person.displayName}
                            size="sm"
                            isOnline={liveOnline}
                            showPresence
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                              {person.displayName}
                            </p>
                            <p className="truncate text-[11px] text-[var(--text-muted)]">@{person.username}</p>
                          </div>
                        </Link>
                        <button
                          type="button"
                          disabled={Boolean(followingBusy[person.id])}
                          onClick={() => handleFollowSuggestion(person)}
                          className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                            person.isFollowing || person.followRequestStatus === 'pending'
                              ? 'liquid-btn-secondary'
                              : 'liquid-btn-contrast'
                          }`}
                        >
                          {label}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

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
                          <span className="text-[var(--text-secondary)]">{item.messagePreview || item.type}</span>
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

            <p className="px-2 text-[11px] text-[var(--text-muted)]">© {new Date().getFullYear()} CLICKSY</p>
          </aside>
        )}
      </div>

      {/* Mobile Fixed Frosted Liquid Glass Bottom Dock */}
      <nav
        aria-label="Mobile navigation"
        className="liquid-nav fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 items-center border-t px-1 pb-safe lg:hidden"
      >
        {[
          { to: '/', label: 'Home', icon: Home },
          { to: '/explore', label: 'Explore', icon: Compass },
          { to: '/create', label: 'Post', icon: PlusSquare },
          { to: '/messages', label: 'Chats', icon: MessageCircle, badge: unreadMessages },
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
              className={`relative flex h-16 min-h-[44px] flex-col items-center justify-center gap-1 rounded-2xl transition-colors ${
                active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <div className="relative">
                <Icon className="h-[21px] w-[21px]" strokeWidth={active ? 2.2 : 1.75} />
                {item.badge && item.badge > 0 ? (
                  <span className="absolute -right-2 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[9px] font-bold text-[var(--text-on-accent)] tabular-nums">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </div>
              <span className="text-[10.5px] font-medium whitespace-nowrap">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <UnlockFiltersModal />
      <DiscoveryFilterPanel />
    </div>
  );
}
