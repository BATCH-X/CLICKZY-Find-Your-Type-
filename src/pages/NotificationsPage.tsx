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
  Repeat2,
  Share2,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar.tsx';
import { SetupNotice } from '../components/SetupNotice.tsx';
import { useToast } from '../components/Toast.tsx';
import { useAuth } from '../context/AuthContext.tsx';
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
    case 'new_post':
      return 'published a new post';
    case 'message':
      return 'sent you a message';
    case 'share':
      return 'shared a post with you';
    default:
      return 'interacted with you';
  }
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
    case 'new_post':
      return <Sparkles className="h-4 w-4 text-[var(--warning)]" />;
    case 'message':
      return <MessageCircle className="h-4 w-4 text-[var(--accent)]" />;
    case 'share':
      return <Share2 className="h-4 w-4 text-indigo-400 dark:text-[#a8a8a8]" />;
  }
}

export function NotificationsPage() {
  const { user, health } = useAuth();
  const { setUnreadNotifications, decrementUnreadNotifications, latestNotification } = useSocket();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [followRequests, setFollowRequests] = useState<FollowRequestItem[]>([]);
  const [loading, setLoading] = useState(false);

  const loadNotifications = useCallback(async () => {
    if (!user) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const res = await dataService.getNotifications(user.id);
      setItems(res.notifications);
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
      return;
    }
    dataService.getFollowRequests?.(user.id).then(setFollowRequests).catch(() => {});

    if (dataService.subscribeToNotifications) {
      setLoading(true);
      const unsub = dataService.subscribeToNotifications(user.id, (list, unread) => {
        setItems(list);
        setUnreadNotifications(unread);
        setLoading(false);
      });
      return unsub;
    }
    loadNotifications();
  }, [user, loadNotifications, setUnreadNotifications]);

  useEffect(() => {
    if (!latestNotification) return;
    setItems((prev) => (prev.some((n) => n.id === latestNotification.id) ? prev : [latestNotification, ...prev]));
  }, [latestNotification]);

  const handleMarkAllRead = async () => {
    if (!user) return;
    try {
      await dataService.markAllNotificationsRead(user.id);
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadNotifications(0);
      showToast('All notifications marked read', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update notifications.', 'error');
    }
  };

  const handleRespondRequest = async (req: FollowRequestItem, action: 'accept' | 'reject') => {
    if (!user || !dataService.respondToFollowRequest) return;
    try {
      await dataService.respondToFollowRequest(user, req.fromId, action);
      setFollowRequests((prev) => prev.filter((r) => r.id !== req.id));
      showToast(
        action === 'accept' ? `Accepted @${req.fromUsername}` : `Declined @${req.fromUsername}`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to respond to request.', 'error');
    }
  };

  const handleOpen = async (item: NotificationItem) => {
    if (!item.isRead) {
      try {
        await dataService.markNotificationRead(item.id);
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
        decrementUnreadNotifications();
      } catch {
        // Proceed to destination
      }
    }

    if (item.type === 'message' || (item.type === 'share' && item.conversationId)) {
      navigate(`/messages?conversation=${item.conversationId}`);
    } else if (item.postSlug || item.postId) {
      navigate(`/post/${item.postSlug || item.postId}`);
    } else if (item.actor?.username) {
      navigate(`/profile/${item.actor.username}`);
    }
  };

  return (
    <AppLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Notifications
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Follow requests, likes, replies, mentions, new posts, and chats.
            </p>
          </div>
          {items.some((n) => !n.isRead) && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="liquid-btn-secondary inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-medium whitespace-nowrap"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </button>
          )}
        </div>

        <SetupNotice />

        {/* Pending Follow Requests */}
        {followRequests.length > 0 && (
          <section className="liquid-surface space-y-3 rounded-3xl p-4 sm:p-5">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Pending follow requests ({followRequests.length})
            </h2>
            <div className="divide-y divide-[var(--divider)]">
              {followRequests.map((req) => (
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
                      onClick={() => handleRespondRequest(req, 'accept')}
                      className="liquid-btn-contrast inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespondRequest(req, 'reject')}
                      aria-label="Decline request"
                      className="liquid-btn-secondary flex h-8 w-8 items-center justify-center rounded-full hover:text-[var(--danger)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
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
              When people follow you, publish posts, interact with your content, or message you, updates appear here.
            </p>
          </div>
        ) : (
          <div className="liquid-surface divide-y divide-[var(--divider)] overflow-hidden rounded-3xl">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleOpen(item)}
                className={`flex w-full items-start gap-3.5 px-4 py-4 text-left transition-colors hover:bg-[var(--hover-bg)] sm:px-5 ${
                  item.isRead ? 'opacity-80' : 'bg-[var(--accent-soft)]'
                }`}
              >
                <div className="mt-0.5 shrink-0">
                  <Avatar src={item.actor?.avatarUrl} name={item.actor?.displayName || 'Member'} size="sm" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      {item.actor?.displayName || 'Member'}
                    </span>
                    <span className="text-[var(--text-secondary)]">{getNotificationCopy(item.type)}</span>
                  </div>
                  {item.messagePreview && (
                    <p className="mt-1 truncate text-xs text-[var(--text-muted)]">{item.messagePreview}</p>
                  )}
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                  </p>
                </div>
                <div className="mt-1 shrink-0">
                  <NotificationIcon type={item.type} />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
