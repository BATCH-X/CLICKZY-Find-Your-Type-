import { formatDistanceToNow } from 'date-fns';
import {
  ArrowRight,
  Check,
  Compass,
  Copy,
  HeartHandshake,
  Loader2,
  MessageCircle,
  MessageSquareQuote,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCommonGoalLabel, getDailyPrompt } from '../constants/passportOptions.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useSocket } from '../context/SocketContext.tsx';
import { dataService } from '../services/data/index.ts';
import type {
  ConnectionRecommendation,
  FollowRequestItem,
  NotificationItem,
  PersonalityPassportData,
  UserProfile,
} from '../types/index.ts';
import { formatFriendlyError } from '../utils/formatError.ts';
import { isDiscoveryAgeCompatible } from '../utils/profileCompletion.ts';
import { emitRecommendationsChanged, subscribeRecommendationsChanged } from '../utils/recommendationEvents.ts';
import { Avatar } from './Avatar.tsx';
import { CompatibilitySuggestionCard } from './CompatibilitySuggestionCard.tsx';
import { useToast } from './Toast.tsx';

function formatConnectionEvent(item: NotificationItem): string {
  switch (item.type) {
    case 'follow':
      return 'started following you';
    case 'follow_request':
      return 'requested to connect';
    case 'follow_accepted':
      return 'accepted your request';
    case 'reply':
      return 'replied to your comment';
    case 'mention':
      return 'mentioned you';
    case 'share':
      return 'shared a post with you';
    case 'comment':
      return 'commented on your post';
    default:
      return 'interacted with you';
  }
}

interface YourSpacePanelSectionProps {
  onClosePanel: () => void;
}

export function YourSpacePanelSection({ onClosePanel }: YourSpacePanelSectionProps) {
  const { user } = useAuth();
  const { onlineUsers } = useSocket();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [suggestions, setSuggestions] = useState<ConnectionRecommendation[]>([]);
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const [refreshingSug, setRefreshingSug] = useState(false);
  const [dismissBusy, setDismissBusy] = useState<Record<string, boolean>>({});
  const [followBusy, setFollowBusy] = useState<Record<string, boolean>>({});
  const [requests, setRequests] = useState<FollowRequestItem[]>([]);
  const [reqBusy, setReqBusy] = useState<Record<string, 'accept' | 'reject' | undefined>>({});
  const [updates, setUpdates] = useState<NotificationItem[]>([]);
  const [passport, setPassport] = useState<PersonalityPassportData | null>(null);
  const [promptCopied, setPromptCopied] = useState(false);

  const dailyPrompt = useMemo(() => getDailyPrompt(), []);
  const isVerifiedAdult = Boolean(
    user && !user.isMinor && typeof user.age === 'number' && user.age >= 18
  );

  const loadSpaceData = useCallback(async (seed = 0) => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [sugList, reqList, notifRes, passportData] = await Promise.all([
        dataService.getSuggestedConnections
          ? dataService.getSuggestedConnections(user, { limit: 4, shuffleSeed: seed }).catch(() => [])
          : dataService.getSuggestions(user.id).then((list) =>
              list.slice(0, 4).map((u) => ({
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
              }))
            ).catch(() => []),
        dataService.getFollowRequests ? dataService.getFollowRequests(user.id).catch(() => []) : Promise.resolve([]),
        dataService.getNotifications(user.id).catch(() => ({ notifications: [], unreadCount: 0 })),
        dataService.getUserPassport ? dataService.getUserPassport(user.id).catch(() => null) : Promise.resolve(null),
      ]);

      setSuggestions(
        sugList.filter((rec) => isDiscoveryAgeCompatible(user.isMinor, rec.user.age, rec.user.isMinor))
      );
      setRequests(reqList.slice(0, 4));
      setUpdates(notifRes.notifications.filter((n) => n.type !== 'message').slice(0, 4));
      setPassport(passportData);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadSpaceData(0);
  }, [loadSpaceData]);

  useEffect(() => {
    if (!user?.id) return;
    return subscribeRecommendationsChanged(() => {
      void loadSpaceData(shuffleSeed);
    });
  }, [user?.id, shuffleSeed, loadSpaceData]);

  // Real-time follow state sync for suggested cards inside Your Space
  useEffect(() => {
    if (!user?.id || !dataService.subscribeToMyFollowState) return;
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
  }, [user?.id]);

  const handleRefreshSuggestions = async () => {
    if (!user || refreshingSug || !dataService.getSuggestedConnections) return;
    setRefreshingSug(true);
    try {
      const nextSeed = shuffleSeed + 1;
      setShuffleSeed(nextSeed);
      const recs = await dataService.getSuggestedConnections(user, {
        limit: 4,
        excludeIds: suggestions.map((r) => r.user.id),
        shuffleSeed: nextSeed,
      });
      setSuggestions(
        recs.filter((rec) => isDiscoveryAgeCompatible(user.isMinor, rec.user.age, rec.user.isMinor))
      );
    } catch {
      showToast('Unable to refresh recommendations.', 'error');
    } finally {
      setRefreshingSug(false);
    }
  };

  const handleDismiss = async (target: UserProfile) => {
    if (!user || dismissBusy[target.id]) return;
    setDismissBusy((prev) => ({ ...prev, [target.id]: true }));
    setSuggestions((prev) => prev.filter((r) => r.user.id !== target.id));
    try {
      await dataService.dismissSuggestion?.(user.id, target.id);
      emitRecommendationsChanged('suggestion_dismissed');
      showToast(`Hidden @${target.username} from recommendations`, 'info');
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to dismiss suggestion.'), 'error');
    } finally {
      setDismissBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const handleFollow = async (target: UserProfile) => {
    if (!user || followBusy[target.id]) return;
    setFollowBusy((prev) => ({ ...prev, [target.id]: true }));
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
      setFollowBusy((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  const handleRespondRequest = async (req: FollowRequestItem, action: 'accept' | 'reject') => {
    if (!user || !dataService.respondToFollowRequest || reqBusy[req.id]) return;
    setReqBusy((prev) => ({ ...prev, [req.id]: action }));
    try {
      await dataService.respondToFollowRequest(user, req.fromId, action);
      setRequests((prev) => prev.filter((r) => r.id !== req.id));
      showToast(
        action === 'accept' ? `Accepted @${req.fromUsername}` : `Declined @${req.fromUsername}`,
        'success'
      );
    } catch (err) {
      showToast(formatFriendlyError(err, 'Unable to respond to request.'), 'error');
    } finally {
      setReqBusy((prev) => ({ ...prev, [req.id]: undefined }));
    }
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(dailyPrompt);
      setPromptCopied(true);
      showToast('Prompt copied — paste it into any chat!', 'success');
      window.setTimeout(() => setPromptCopied(false), 2000);
    } catch {
      showToast('Could not copy prompt.', 'error');
    }
  };

  const interestTags = useMemo(() => {
    if (!user) return [];
    const list: string[] = [
      ...(user.hobbies || []),
      ...(user.interests || []),
      ...(passport?.languages || []),
      ...(passport?.favoriteActivities || []),
      ...(passport?.travelInterests || []),
      ...(passport?.personalityTraits || []),
      ...(passport?.commonGoals || []).map((g) => getCommonGoalLabel(g)),
    ];
    return list
      .filter((item, idx, arr) => item && arr.findIndex((x) => x.toLowerCase() === item.toLowerCase()) === idx)
      .slice(0, 10);
  }, [user, passport]);

  if (!user) return null;

  return (
    <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
      {/* Cohort banner */}
      <div className="liquid-inset flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-[11px] text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          {user.isMinor ? 'Friendship Space · 13–17 peers only' : 'Connection Space · 18+ adults only'}
        </span>
        <Link
          to={`/profile/${user.username}`}
          onClick={onClosePanel}
          className="shrink-0 font-semibold text-[var(--accent)] hover:opacity-80"
        >
          Controls
        </Link>
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-[var(--text-muted)]">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
          <span>Loading your recommendations…</span>
        </div>
      ) : (
        <>
          {/* 1. Connection recommendations / Suggested people */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  Suggested people
                </h3>
              </div>
              <div className="flex items-center gap-2.5">
                {dataService.getSuggestedConnections && (
                  <button
                    type="button"
                    onClick={() => void handleRefreshSuggestions()}
                    disabled={refreshingSug}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:opacity-80 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshingSug ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                )}
                <Link
                  to="/explore?tab=connections"
                  onClick={onClosePanel}
                  className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  See all
                </Link>
              </div>
            </div>

            {suggestions.length === 0 ? (
              <div className="liquid-inset rounded-2xl p-4 text-center">
                <p className="text-xs text-[var(--text-secondary)]">
                  No matching people in your age group right now.
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Update your hobbies or Personality Passport to surface stronger shared-interest matches.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {suggestions.map((rec) => (
                  <CompatibilitySuggestionCard
                    key={rec.user.id}
                    recommendation={rec}
                    compact
                    isOnline={onlineUsers.has(rec.user.id)}
                    busy={Boolean(followBusy[rec.user.id])}
                    dismissBusy={Boolean(dismissBusy[rec.user.id])}
                    onFollow={(person) => void handleFollow(person)}
                    onDismiss={(person) => void handleDismiss(person)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 2. Your shared interests */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Your shared interests
              </h3>
              <Link
                to={`/profile/${user.username}`}
                onClick={onClosePanel}
                className="text-[11px] font-medium text-[var(--accent)] hover:opacity-80"
              >
                Edit
              </Link>
            </div>
            {interestTags.length === 0 ? (
              <div className="liquid-inset rounded-2xl p-3.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                Add hobbies, languages, or Personality Passport details so recommendations explain what you genuinely share with others.
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {interestTags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] ring-1 ring-[var(--divider)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            <p className="text-[10.5px] leading-relaxed text-[var(--text-muted)]">
              Only mutually permitted fields participate in recommendations. You control visibility in your Personality Passport.
            </p>
          </section>

          {/* 3. Pending connection requests (if any) */}
          {requests.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <UserPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Connection requests
                </h3>
                <Link
                  to="/notifications"
                  onClick={onClosePanel}
                  className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  View all
                </Link>
              </div>
              <div className="space-y-2">
                {requests.map((req) => (
                  <div
                    key={req.id}
                    className="liquid-inset flex items-center justify-between gap-2 rounded-2xl p-2.5"
                  >
                    <Link
                      to={`/profile/${req.fromUsername}`}
                      onClick={onClosePanel}
                      className="flex min-w-0 flex-1 items-center gap-2.5"
                    >
                      <Avatar src={req.fromAvatarUrl} name={req.fromDisplayName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {req.fromDisplayName}
                        </p>
                        <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                          @{req.fromUsername}
                        </p>
                      </div>
                    </Link>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={Boolean(reqBusy[req.id])}
                        onClick={() => void handleRespondRequest(req, 'accept')}
                        aria-label={`Accept @${req.fromUsername}`}
                        className="liquid-btn-contrast inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(reqBusy[req.id])}
                        onClick={() => void handleRespondRequest(req, 'reject')}
                        aria-label={`Decline @${req.fromUsername}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 4. Relevant activities */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">
              Relevant activities
            </h3>
            <div className="liquid-inset space-y-2.5 rounded-2xl p-3.5">
              <div className="flex items-start gap-2">
                <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <div className="min-w-0 flex-1">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Daily starter prompt
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-primary)]">
                    {dailyPrompt}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className="liquid-btn-secondary inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold"
              >
                {promptCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {promptCopied ? 'Copied' : 'Copy prompt'}
              </button>
            </div>

            {updates.length > 0 && (
              <div className="space-y-1.5">
                {updates.map((item) => (
                  <Link
                    key={item.id}
                    to={item.actor?.username ? `/profile/${item.actor.username}` : '/notifications'}
                    onClick={onClosePanel}
                    className="flex items-center gap-2.5 rounded-2xl px-2.5 py-2 text-xs transition-colors hover:bg-[var(--hover-bg)]"
                  >
                    <Avatar src={item.actor?.avatarUrl} name={item.actor?.displayName || 'Member'} size="xs" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[var(--text-primary)]">
                        <span className="font-semibold">{item.actor?.displayName || 'Member'}</span>{' '}
                        <span className="text-[var(--text-secondary)]">{formatConnectionEvent(item)}</span>
                      </p>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* 5. Community recommendations */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">
              Community recommendations
            </h3>
            <div className="space-y-2">
              <Link
                to="/explore?tab=connections"
                onClick={onClosePanel}
                className="liquid-inset flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 transition-colors hover:bg-[var(--hover-bg)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Compass className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      Explore connections
                    </p>
                    <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                      Full compatibility list in your age group
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              </Link>

              <Link
                to="/messages"
                onClick={onClosePanel}
                className="liquid-inset flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 transition-colors hover:bg-[var(--hover-bg)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <MessageCircle className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      Start a conversation
                    </p>
                    <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                      Use Conversation Chemistry &amp; live translation
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              </Link>

              {isVerifiedAdult && (
                <Link
                  to="/explore?tab=dating"
                  onClick={onClosePanel}
                  className="liquid-inset flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 transition-colors hover:bg-[var(--hover-bg)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <HeartHandshake className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        Adult Dating 18+
                      </p>
                      <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                        Opt-in space strictly for verified adults
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                </Link>
              )}

              <Link
                to="/settings"
                onClick={onClosePanel}
                className="liquid-inset flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 transition-colors hover:bg-[var(--hover-bg)]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <UserCheck className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      Recommendation preferences
                    </p>
                    <p className="truncate text-[10.5px] text-[var(--text-muted)]">
                      Manage dismissed people &amp; language settings
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              </Link>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
