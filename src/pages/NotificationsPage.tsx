import { formatDistanceToNow } from 'date-fns';
import {
  AtSign,
  Bell,
  Check,
  CheckCheck,
  CornerDownRight,
  Heart,
  Loader2,
  MessageCircle,
  MessageSquare,
  PhoneMissed,
  Repeat2,
  Share2,
  Sparkles,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { formatFriendlyError } from '../utils/formatError.ts';
import { useSocket } from '../context/SocketContext.tsx';
import { AppLayout } from '../layouts/AppLayout.tsx';
import { dataService } from '../services/data/index.ts';
import type { FollowRequestItem, NotificationItem } from '../types/index.ts';

function getNotificationCopy(type: NotificationItem['type']): string {
  switch (type) {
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
      return 'missed a call';
    default:
      return 'interacted with you';
  }
}

function getSafePreview(item: NotificationItem): string | null {
  if (item.type === 'message') return 'You received a new message.';
  if (item.type === 'share') return 'Shared a post with you.';
  if (item.type === 'missed_call') {
    return item.messagePreview?.toLowerCase().includes('video')
      ? 'Missed video call'
      : 'Missed voice call';
  }
  return item.messagePreview || null;
}

function NotificationIcon({ type }: { type: NotificationItem['type'] }) {
  switch (type) {
    case 'like':
      return <Heart className="h-4 w-4 text-rose-500" fill="currentColor" />;
    case 'comment':
      return <MessageSquare className="h-4 w-4 text-[var(--accent)]" />;
    case 'reply':
      return <CornerDownRight className="h-4 w-4 text-[var(--accent)]" />;
    case 'mention':
      return <AtSign className="h-4 w-4 text-cyan-500 dark:text-[#a8a8a8]" />;
    case 'repost':
      return <Repeat2 className="h-4 w-4 text-indigo-400 dark:text-[#a8a8a8]" />;
    case 'follow':
    case 'follow_request':
      return <UserPlus className="h-4 w-4 text-[var(--success)]" />;
    case 'follow_accepted':
      return <UserCheck className="h-4 w-4 text-[var(--success)]" />;
    case 'new_post':
      return <Sparkles className="h-4 w-4 text-[var(--warning)]" />;
    case 'message':
      return <MessageCircle className="h-4 w-4 text-[var(--accent)]" />;
    case 'share':
      return <Share2 className="h-4 w-4 text-indigo-400 dark:text-[#a8a8a8]" />;
    case 'missed_call':
      return <PhoneMissed className="h-4 w-4 text-[var(--danger)]" />;
  }
}

export function NotificationsPage() {
  const { user, health } = useAuth();
  const { setUnreadNotifications, decrementUnreadNotifications, latestNotification } = useSocket();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [followRequests, setFollowRequests] = useState<FollowRequestItem[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FollowRequestItem[]>([]);
  const [requestTab, setRequestTab] = useState<'incoming' | 'sent'>('incoming');
  const [loading, setLoading] = useState(false);
  const [reqBusy, setReqBusy] = useState<Record<string, 'accept' | 'reject' | 'cancel' | undefined>>({});
  const [markingBusy, setMarkingBusy] = useState<Record<string, boolean>>({});
  const [markingAll, setMarkingAll] = useState(false);

  const loadNotifications = useCallback(async () => {
    if (!user) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const res = await dataService.getNotifications(user.id);
      const filtered = res.notifications.filter((n) => n.type !== 'message');
      setItems(filtered);
      setUnreadNotifications(res.unreadCount);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [user, setUnreadNotifications]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      setFollowRequests([]);
      setOutgoingRequests([]);
      return;
    }

    const unsubReqs = dataService.subscribeToFollowRequests
      ? dataService.subscribeToFollowRequests(user.id, setFollowRequests)
      : (() => {
          dataService.getFollowRequests?.(user.id).then(setFollowRequests).catch(() => {});
          return () => {};
        })();

    const unsubOutReqs = dataService.subscribeToOutgoingFollowRequests
      ? dataService.subscribeToOutgoingFollowRequests(user.id, setOutgoingRequests)
      : (() => {
          dataService.getOutgoingFollowRequests?.(user.id).then(setOutgoingRequests).catch(() => {});
          return () => {};
        })();

    let unsubNotifs: (() => void) | undefined;
    if (dataService.subscribeToNotifications) {
      setLoading(true);
      unsubNotifs = dataService.subscribeToNotifications(user.id, (list, unread) => {
        setItems(list.filter((n) => n.type !== 'message'));
        setUnreadNotifications(unread);
        setLoading(false);
      });
    } else {
      loadNotifications();
    }

    return () => {
      unsubReqs();
      unsubOutReqs();
      unsubNotifs?.();
    };
  }, [user, loadNotifications, setUnreadNotifications]);

  useEffect(() => {
    if (!latestNotification || latestNotification.type === 'message') return;
    setItems((prev) =>
      prev.some((n) => n.id === latestNotification.id) ? prev : [latestNotification, ...prev]
    );
  }, [latestNotification]);

  const handleMarkAllRead = async () => {
    if (!user || markingAll) return;
    setMarkingAll(true);
    try {
      await dataService.markAllNotificationsRead(user.id);
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadNotifications(0);
      showToast('All notifications marked read', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to mark notifications read.', 'error');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleMarkOneRead = async (e: MouseEvent, item: NotificationItem) => {
    e.stopPropagation();
    if (item.isRead || markingBusy[item.id]) return;
    setMarkingBusy((prev) => ({ ...prev, [item.id]: true }));
    try {
      await dataService.markNotificationRead(item.id);
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
      decrementUnreadNotifications();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to mark notification read.', 'error');
    } finally {
      setMarkingBusy((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleRespondRequest = async (req: FollowRequestItem, action: 'accept' | 'reject') => {
    if (!user || !dataService.respondToFollowRequest || reqBusy[req.id]) return;
    setReqBusy((prev) => ({ ...prev, [req.id]: action }));
    try {
      await dataService.respondToFollowRequest(user, req.fromId, action);
      setFollowRequests((prev) => prev.filter((r) => r.id !== req.id));
      showToast(
        action === 'accept' ? `Accepted @${req.fromUsername}` : `Rejected @${req.fromUsername}`,
        'success'
      );
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to respond to request.'), 'error');
    } finally {
      setReqBusy((prev) => ({ ...prev, [req.id]: undefined }));
    }
  };

  const handleCancelOutgoing = async (req: FollowRequestItem) => {
    if (!user || !dataService.cancelFollowRequest || reqBusy[req.id]) return;
    setReqBusy((prev) => ({ ...prev, [req.id]: 'cancel' }));
    try {
      await dataService.cancelFollowRequest(user.id, req.toId);
      setOutgoingRequests((prev) => prev.filter((r) => r.id !== req.id));
      showToast(`Canceled request to @${req.toUsername || 'user'}`, 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to cancel request.'), 'error');
    } finally {
      setReqBusy((prev) => ({ ...prev, [req.id]: undefined }));
    }
  };

  const handleOpen = async (item: NotificationItem) => {
    if (!item.isRead) {
      if (markingBusy[item.id]) return;
      setMarkingBusy((prev) => ({ ...prev, [item.id]: true }));
      try {
        await dataService.markNotificationRead(item.id);
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
        decrementUnreadNotifications();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to mark notification read.', 'error');
        setMarkingBusy((prev) => ({ ...prev, [item.id]: false }));
        return;
      } finally {
        setMarkingBusy((prev) => ({ ...prev, [item.id]: false }));
      }
    }

    if (item.type === 'message' || (item.type === 'share' && item.conversationId)) {
      navigate(`/messages?conversation=${item.conversationId}`);
    } else if (item.type === 'missed_call' && item.actor?.id) {
      navigate(`/messages?peer=${item.actor.id}`);
    } else if (item.postSlug || item.postId) {
      navigate(`/post/${item.postSlug || item.postId}`);
    } else if (item.actor?.username) {
      navigate(`/profile/${item.actor.username}`);
    }
  };

  const unreadCount = items.filter((n) => !n.isRead).length;

  return (
    <AppLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Notifications
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Follow requests, likes, replies, mentions, new posts, and call alerts.
            </p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={markingAll}
              onClick={handleMarkAllRead}
              className="liquid-btn-secondary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-medium whitespace-nowrap disabled:opacity-50"
            >
              {markingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
              {markingAll ? 'Updating...' : 'Mark all read'}
            </button>
          )}
        </div>

        <SetupNotice />

        {/* Follow Requests (Incoming & Outgoing) */}
        {(followRequests.length > 0 || outgoingRequests.length > 0) && (
          <section className="liquid-surface space-y-3 rounded-3xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Follow requests
              </h2>
              <div className="liquid-segmented flex items-center gap-1 rounded-full p-0.5">
                <button
                  type="button"
                  onClick={() => setRequestTab('incoming')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all whitespace-nowrap ${
                    requestTab === 'incoming'
                      ? 'liquid-segmented-active'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Incoming{followRequests.length > 0 ? ` (${followRequests.length})` : ''}
                </button>
                <button
                  type="button"
                  onClick={() => setRequestTab('sent')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all whitespace-nowrap ${
                    requestTab === 'sent'
                      ? 'liquid-segmented-active'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Sent{outgoingRequests.length > 0 ? ` (${outgoingRequests.length})` : ''}
                </button>
              </div>
            </div>

            {requestTab === 'incoming' ? (
              followRequests.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--text-muted)]">No incoming follow requests.</p>
              ) : (
                <div className="divide-y divide-[var(--divider)]">
                  {followRequests.map((req) => {
                    const busyAction = reqBusy[req.id];
                    const isBusy = Boolean(busyAction);
                    return (
                      <div key={req.id} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                        <button
                          type="button"
                          onClick={() => navigate(`/profile/${req.fromUsername}`)}
                          className="flex min-w-0 items-center gap-3 text-left"
                        >
                          <Avatar src={req.fromAvatarUrl} name={req.fromDisplayName} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                              {req.fromDisplayName}
                            </p>
                            <p className="truncate text-xs text-[var(--text-muted)]">@{req.fromUsername}</p>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRespondRequest(req, 'accept')}
                            className="liquid-btn-contrast inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                          >
                            {busyAction === 'accept' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRespondRequest(req, 'reject')}
                            className="liquid-btn-secondary inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold whitespace-nowrap hover:text-[var(--danger)] disabled:opacity-50"
                          >
                            {busyAction === 'reject' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <X className="h-3.5 w-3.5" />
                            )}
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : outgoingRequests.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--text-muted)]">No pending sent requests.</p>
            ) : (
              <div className="divide-y divide-[var(--divider)]">
                {outgoingRequests.map((req) => {
                  const isBusy = Boolean(reqBusy[req.id]);
                  const targetName = req.toDisplayName || 'Member';
                  const targetUser = req.toUsername || 'member';
                  return (
                    <div key={req.id} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                      <button
                        type="button"
                        onClick={() => navigate(`/profile/${targetUser}`)}
                        className="flex min-w-0 items-center gap-3 text-left"
                      >
                        <Avatar src={req.toAvatarUrl} name={targetName} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{targetName}</p>
                          <p className="truncate text-xs text-[var(--text-muted)]">@{targetUser} · Requested</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleCancelOutgoing(req)}
                        className="liquid-btn-secondary inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium hover:text-[var(--danger)] disabled:opacity-50"
                      >
                        {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                        Cancel
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
          </div>
        ) : items.length === 0 ? (
          <div className="liquid-surface rounded-3xl px-6 py-14 text-center">
            <Bell className="mx-auto h-7 w-7 text-[var(--accent)]" />
            <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">
              {health?.database !== 'connected' && health?.database !== 'firebase-active'
                ? 'Database is currently unavailable.'
                : 'No notifications yet'}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              When people follow you, publish posts, interact with your content, or call you, updates appear here.
            </p>
          </div>
        ) : (
          <div className="liquid-surface divide-y divide-[var(--divider)] overflow-hidden rounded-3xl">
            {items.map((item) => {
              const preview = getSafePreview(item);
              const isMarking = Boolean(markingBusy[item.id]);
              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpen(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpen(item);
                    }
                  }}
                  className={`flex w-full cursor-pointer items-start gap-3.5 px-4 py-4 text-left transition-colors hover:bg-[var(--hover-bg)] sm:px-5 ${
                    item.isRead ? 'opacity-80' : 'bg-[var(--accent-soft)]'
                  }`}
                >
                  <div className="relative mt-0.5 shrink-0">
                    <Avatar src={item.actor?.avatarUrl} name={item.actor?.displayName || 'Member'} size="sm" />
                    {!item.isRead && (
                      <span
                        aria-label="Unread"
                        className="absolute -left-1 -top-1 h-2.5 w-2.5 rounded-full bg-[var(--accent)] ring-2 ring-[var(--canvas)]"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                      <span className="truncate font-semibold text-[var(--text-primary)]">
                        {item.actor?.displayName || 'Member'}
                      </span>
                      <span className="text-[var(--text-secondary)]">{getNotificationCopy(item.type)}</span>
                    </div>
                    {preview && <p className="mt-1 truncate text-xs text-[var(--text-muted)]">{preview}</p>}
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                  <div className="mt-0.5 flex shrink-0 items-center gap-2">
                    {!item.isRead && (
                      <button
                        type="button"
                        disabled={isMarking}
                        onClick={(e) => handleMarkOneRead(e, item)}
                        aria-label="Mark as read"
                        title="Mark as read"
                        className="liquid-btn-secondary inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-50"
                      >
                        {isMarking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                        <span className="hidden sm:inline">Mark read</span>
                      </button>
                    )}
                    <NotificationIcon type={item.type} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
