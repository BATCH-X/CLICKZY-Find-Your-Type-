import type { ChatThemeId } from '../../constants/chatThemes.ts';
import type { GenderValue } from '../../constants/profileOptions.ts';
import type {
  AdultDatingProfile,
  CallSession,
  CallStatus,
  CallType,
  ChatMessage,
  CloseFriendItem,
  CommentItem,
  ConnectionRecommendation,
  ConversationItem,
  DatingIntent,
  FeedPageResult,
  FollowRequestItem,
  IceCandidateData,
  MutedUserItem,
  NoteItem,
  NotificationItem,
  PersonalityPassportData,
  PostItem,
  SavedCollectionItem,
  StoryArchiveItem,
  StoryHighlightItem,
  StoryItem,
  StoryReactionItem,
  StoryViewerItem,
  UserProfile,
} from '../../types/index.ts';

export type ActiveDataProvider = 'firebase' | 'mongodb';

export interface SignupPayload {
  username: string;
  email: string;
  phone?: string;
  password: string;
  confirmPassword: string;
  dateOfBirth: string;
  displayName?: string;
}

export interface LoginPayload {
  identifier: string;
  password: string;
}

export interface ProfileUpdatePayload {
  displayName: string;
  bio: string;
  location: string;
  interests: string[];
  country?: string;
  hobbies?: string[];
  musicTaste?: string[];
  heightCm?: number | null;
  heightUnit?: 'cm' | 'ft_in';
  lifestylePreferences?: string[];
  gender?: GenderValue;
}

export interface DiscoverUsersFiltersPayload {
  countries: string[];
  ageMin: number | null;
  ageMax: number | null;
  heightMinCm?: number | null;
  heightMaxCm?: number | null;
  hobbies: string[];
  musicTaste: string[];
  lifestylePreferences: string[];
  searchQuery?: string;
}

export interface DiscoverUsersResponse {
  results: Array<{
    user: UserProfile;
    matchScore: number;
    matchedCountry: boolean;
    matchedHobbies: string[];
    matchedMusicTaste: string[];
    matchedLifestyleCount: number;
  }>;
  lifestyleServerFiltered: boolean;
  heightServerFiltered: boolean;
}

export interface UserSettingsPayload {
  emailNotifications: boolean;
  messageNotifications: boolean;
  followNotifications?: boolean;
  newPostNotifications?: boolean;
  callNotifications?: boolean;
  privateProfile: boolean;
  allowDiscovery?: boolean;
  showActivityStatus?: boolean;
  theme: 'light' | 'dark' | 'system';
  preferredLanguage?: string;
  conversationChemistryEnabled?: boolean;
  autoTranslateEnabled?: boolean;
}

export interface FollowActionResult {
  isFollowing: boolean;
  followersCount: number;
  requestStatus?: 'none' | 'pending';
}

export interface DataServiceContract {
  provider: ActiveDataProvider;

  // Users & Profiles
  isUsernameAvailable?: (username: string) => Promise<{ available: boolean; normalized: string; error?: string }>;
  getCurrentUserProfile: (uid: string) => Promise<UserProfile | null>;
  getProfileByUsername: (username: string, viewerId?: string) => Promise<{
    user: UserProfile;
    isSelf: boolean;
    isFollowing: boolean;
    followRequestStatus?: 'none' | 'pending';
    isBlockedByMe?: boolean;
    hasBlockedMe?: boolean;
  }>;
  updateProfile: (uid: string, payload: ProfileUpdatePayload) => Promise<UserProfile>;
  changeUsername?: (
    uid: string,
    oldUsername: string,
    newUsername: string
  ) => Promise<{ user: UserProfile; updatedReferences: Record<string, number> }>;
  uploadAvatar: (
    uid: string,
    file: File,
    onProgress?: (pct: number) => void,
    options?: { signal?: AbortSignal }
  ) => Promise<UserProfile>;
  removeAvatar?: (uid: string) => Promise<UserProfile>;
  uploadCoverImage?: (
    uid: string,
    file: File,
    onProgress?: (pct: number) => void,
    options?: { signal?: AbortSignal }
  ) => Promise<UserProfile>;
  removeCoverImage?: (uid: string) => Promise<UserProfile>;
  toggleFollow: (actor: UserProfile, targetId: string, targetIsPrivate?: boolean) => Promise<FollowActionResult>;
  subscribeToFollowRelationship?: (
    viewerId: string,
    targetId: string,
    onChange: (state: { isFollowing: boolean; followRequestStatus: 'none' | 'pending' }) => void
  ) => () => void;
  subscribeToMyFollowState?: (
    viewerId: string,
    onChange: (state: { followingIds: Set<string>; pendingRequestIds: Set<string> }) => void
  ) => () => void;
  subscribeToUserProfileCounts?: (
    userId: string,
    onChange: (counts: { followersCount: number; followingCount: number; postsCount: number }) => void
  ) => () => void;
  getFollowers?: (userId: string) => Promise<UserProfile[]>;
  getFollowing?: (userId: string) => Promise<UserProfile[]>;
  getFollowRequests?: (userId: string) => Promise<FollowRequestItem[]>;
  subscribeToFollowRequests?: (
    userId: string,
    onChange: (items: FollowRequestItem[]) => void
  ) => () => void;
  getOutgoingFollowRequests?: (userId: string) => Promise<FollowRequestItem[]>;
  subscribeToOutgoingFollowRequests?: (
    userId: string,
    onChange: (items: FollowRequestItem[]) => void
  ) => () => void;
  cancelFollowRequest?: (fromId: string, toId: string) => Promise<void>;
  respondToFollowRequest?: (
    recipient: UserProfile,
    requesterId: string,
    action: 'accept' | 'reject'
  ) => Promise<void>;
  removeFollower?: (selfId: string, followerId: string) => Promise<number>;
  getSuggestions: (viewerId?: string) => Promise<UserProfile[]>;
  searchUsers: (query: string, viewerId?: string) => Promise<UserProfile[]>;
  discoverUsers?: (viewer: UserProfile, filters: DiscoverUsersFiltersPayload) => Promise<DiscoverUsersResponse>;
  getUserSettings: (uid: string) => Promise<UserSettingsPayload>;
  updateUserSettings: (uid: string, payload: UserSettingsPayload) => Promise<UserSettingsPayload>;
  subscribeToUserSettings?: (uid: string, onChange: (settings: UserSettingsPayload) => void) => () => void;
  setPresence: (uid: string, isOnline: boolean) => Promise<void>;
  deleteAccount: (
    uid: string,
    options?: {
      username?: string;
      password?: string;
      onProgress?: (label: string) => void;
    }
  ) => Promise<void>;

  // Personality Passport
  getUserPassport?: (uid: string) => Promise<PersonalityPassportData | null>;
  upsertUserPassport?: (
    uid: string,
    payload: Omit<PersonalityPassportData, 'uid' | 'updatedAt'>
  ) => Promise<PersonalityPassportData>;

  // Connection Discovery, Compatibility Suggestions & Adult (18+) Dating Discovery
  discoverConnections?: (
    viewer: UserProfile,
    options?: {
      searchQuery?: string;
      limit?: number;
      excludeIds?: string[];
      excludeFollowing?: boolean;
      shuffleSeed?: number;
    }
  ) => Promise<ConnectionRecommendation[]>;
  getSuggestedConnections?: (
    viewer: UserProfile,
    options?: { limit?: number; excludeIds?: string[]; shuffleSeed?: number }
  ) => Promise<ConnectionRecommendation[]>;
  dismissSuggestion?: (uid: string, targetId: string) => Promise<void>;
  getDismissedSuggestionIds?: (uid: string) => Promise<string[]>;
  clearDismissedSuggestions?: (uid: string) => Promise<void>;
  subscribeToNewCohortMembers?: (
    viewerId: string,
    viewerIsMinor: boolean | undefined,
    onNewMember: (newUserId: string) => void
  ) => () => void;
  getUserDatingProfile?: (uid: string) => Promise<AdultDatingProfile | null>;
  upsertUserDatingProfile?: (
    uid: string,
    payload: { intent: DatingIntent; prompt: string; isActive: boolean; showCountry: boolean }
  ) => Promise<AdultDatingProfile>;
  deleteUserDatingProfile?: (uid: string) => Promise<void>;
  discoverDatingProfiles?: (viewer: UserProfile) => Promise<ConnectionRecommendation[]>;

  // Blocking & Reporting
  blockUser?: (blockerId: string, blockedId: string) => Promise<void>;
  unblockUser?: (blockerId: string, blockedId: string) => Promise<void>;
  getBlockedUserIds?: (userId: string) => Promise<string[]>;
  isBlockedBetween?: (uidA: string, uidB: string) => Promise<{ isBlockedByMe: boolean; hasBlockedMe: boolean }>;
  subscribeToBlockState?: (
    uid: string,
    peerId: string,
    onChange: (state: { isBlockedByMe: boolean; hasBlockedMe: boolean }) => void
  ) => () => void;
  submitReport?: (params: {
    reporterId: string;
    targetType: 'user' | 'post' | 'message';
    targetId: string;
    reason: string;
    details?: string;
  }) => Promise<void>;

  // Stories (24h updates)
  getStories?: (viewerId?: string) => Promise<StoryItem[]>;
  createStory?: (
    author: UserProfile,
    payload: {
      text: string;
      bgGradient: string;
      audience?: 'everyone' | 'close_friends';
      mediaFile?: File | null;
      onProgress?: (pct: number) => void;
      signal?: AbortSignal;
    }
  ) => Promise<StoryItem>;
  deleteStory?: (storyId: string, authorId?: string) => Promise<void>;
  recordStoryView?: (storyId: string, viewer: UserProfile) => Promise<void>;
  getStoryViewers?: (storyId: string) => Promise<StoryViewerItem[]>;
  reactToStory?: (storyId: string, actor: UserProfile, emoji: string) => Promise<void>;
  getStoryReactions?: (storyId: string) => Promise<StoryReactionItem[]>;
  getStoryArchive?: (uid: string) => Promise<StoryArchiveItem[]>;
  getHighlights?: (userId: string) => Promise<StoryHighlightItem[]>;
  createHighlight?: (
    uid: string,
    payload: { title: string; coverUrl: string; coverGradient: string; items: StoryArchiveItem[] }
  ) => Promise<StoryHighlightItem>;
  deleteHighlight?: (uid: string, highlightId: string) => Promise<void>;

  // Notes (24h short updates)
  getNotes?: (viewerId?: string) => Promise<NoteItem[]>;
  upsertNote?: (
    author: UserProfile,
    payload: { text: string; moodEmoji?: string; audience: 'followers' | 'close_friends' }
  ) => Promise<NoteItem>;
  deleteNote?: (authorId: string) => Promise<void>;

  // Close Friends
  getCloseFriends?: (uid: string) => Promise<CloseFriendItem[]>;
  addCloseFriend?: (
    uid: string,
    friend: Pick<UserProfile, 'id' | 'username' | 'displayName' | 'avatarUrl'>
  ) => Promise<void>;
  removeCloseFriend?: (uid: string, friendId: string) => Promise<void>;

  // Reels (vertical video posts)
  getReelsFeed?: (options: { viewerId?: string; limit?: number; cursor?: string | null }) => Promise<FeedPageResult>;

  // Posts & Interactions
  getFeed: (options: { mode: 'global' | 'following'; query?: string; viewerId?: string; limit?: number }) => Promise<PostItem[]>;
  getFeedPage?: (options: {
    mode: 'global' | 'following' | 'latest';
    query?: string;
    viewerId?: string;
    limit?: number;
    cursor?: string | null;
    hiddenPostIds?: Set<string>;
    mutedUserIds?: Set<string>;
  }) => Promise<FeedPageResult>;
  getUserPosts: (username: string, tab: 'posts' | 'reposts', viewerId?: string) => Promise<PostItem[]>;
  getPostBySlugOrId: (slugOrId: string, viewerId?: string) => Promise<PostItem>;
  createPost: (
    author: UserProfile,
    caption: string,
    mediaFile: File | File[] | null,
    options?: {
      onProgress?: (pct: number) => void;
      onStatus?: (label: string) => void;
      signal?: AbortSignal;
    }
  ) => Promise<PostItem>;
  updatePost: (postId: string, caption: string) => Promise<PostItem>;
  deletePost: (postId: string, authorId: string) => Promise<void>;
  togglePinPost?: (postId: string, authorId: string, pinned: boolean) => Promise<{ isPinned: boolean; pinnedAt: string | null }>;
  toggleLike: (actor: UserProfile, post: PostItem) => Promise<{ isLiked: boolean; likesCount: number }>;
  toggleRepost: (actor: UserProfile, post: PostItem) => Promise<{ isReposted: boolean; repostsCount: number }>;
  toggleSavePost?: (uid: string, postId: string) => Promise<{ isSaved: boolean; savedCollectionIds: string[] }>;
  setPostSavedCollections?: (
    uid: string,
    postId: string,
    collectionIds: string[]
  ) => Promise<{ isSaved: boolean; savedCollectionIds: string[] }>;
  getSavedPosts?: (uid: string, collectionId?: string) => Promise<PostItem[]>;
  getSavedCollections?: (uid: string) => Promise<SavedCollectionItem[]>;
  createSavedCollection?: (uid: string, name: string) => Promise<SavedCollectionItem>;
  deleteSavedCollection?: (uid: string, collectionId: string) => Promise<void>;
  hidePost?: (uid: string, postId: string) => Promise<void>;
  unhidePost?: (uid: string, postId: string) => Promise<void>;
  getHiddenPostIds?: (uid: string) => Promise<string[]>;
  muteUser?: (
    uid: string,
    target: Pick<UserProfile, 'id' | 'username' | 'displayName' | 'avatarUrl'>
  ) => Promise<void>;
  unmuteUser?: (uid: string, targetId: string) => Promise<void>;
  getMutedUsers?: (uid: string) => Promise<MutedUserItem[]>;
  getComments: (postId: string, viewerId?: string) => Promise<CommentItem[]>;
  toggleCommentLike?: (
    actor: UserProfile,
    postId: string,
    commentId: string,
    currentLikesCount: number
  ) => Promise<{ isLiked: boolean; likesCount: number }>;
  addComment: (
    actor: UserProfile,
    post: PostItem,
    content: string,
    replyTo?: { parentCommentId: string; replyToUsername: string; replyToAuthorId: string }
  ) => Promise<{ comment: CommentItem; commentsCount: number }>;
  deleteComment: (postId: string, commentId: string) => Promise<{ commentsCount: number }>;
  sharePostToUser: (actor: UserProfile, post: PostItem, recipientId: string, note: string) => Promise<{ conversationId: string }>;

  // Messaging & Real-Time Subscriptions
  getConversations: (uid: string) => Promise<ConversationItem[]>;
  getOrCreateConversation: (uid: string, peerId: string) => Promise<ConversationItem>;
  getMessages: (conversationId: string, uid: string) => Promise<ChatMessage[]>;
  sendMessage: (
    sender: UserProfile,
    conversation: ConversationItem,
    text: string,
    mediaFile: File | null,
    options?: {
      mediaType?: 'audio' | 'image';
      mediaUrl?: string;
      mediaSummary?: string;
      durationSec?: number;
      onProgress?: (pct: number) => void;
      signal?: AbortSignal;
    }
  ) => Promise<ChatMessage>;
  markConversationRead: (conversationId: string, uid: string) => Promise<void>;
  updateConversationTheme?: (conversationId: string, uid: string, theme: ChatThemeId) => Promise<void>;
  updateConversationMuted?: (conversationId: string, uid: string, isMuted: boolean) => Promise<void>;
  clearConversationForUser?: (conversationId: string, uid: string) => Promise<string>;
  subscribeToConversationTheme?: (
    conversationId: string,
    uid: string,
    onChange: (theme: ChatThemeId) => void
  ) => () => void;
  subscribeToConversationMemberState?: (
    conversationId: string,
    uid: string,
    onChange: (state: { chatTheme: ChatThemeId; isMuted: boolean; clearedAt: string | null }) => void
  ) => () => void;
  subscribeToPeerReadReceipt?: (
    conversationId: string,
    peerId: string,
    onChange: (lastReadAt: string | null) => void
  ) => () => void;
  subscribeToConversations?: (uid: string, onChange: (items: ConversationItem[]) => void) => () => void;
  subscribeToMessages?: (conversationId: string, onChange: (items: ChatMessage[]) => void) => () => void;

  // WebRTC Call Signaling
  createCall?: (params: {
    caller: UserProfile;
    callee: UserProfile;
    conversationId: string;
    type: CallType;
    offer: { type: 'offer'; sdp: string };
  }) => Promise<CallSession>;
  updateCall?: (
    callId: string,
    patch: {
      status?: CallStatus;
      answer?: { type: 'answer'; sdp: string };
      endedBy?: string;
    }
  ) => Promise<void>;
  addCallIceCandidate?: (
    callId: string,
    role: 'caller' | 'callee',
    candidate: IceCandidateData
  ) => Promise<void>;
  subscribeToIncomingCalls?: (uid: string, onCall: (calls: CallSession[]) => void) => () => void;
  subscribeToCall?: (callId: string, onChange: (call: CallSession | null) => void) => () => void;
  subscribeToIceCandidates?: (
    callId: string,
    role: 'caller' | 'callee',
    onCandidate: (candidate: IceCandidateData) => void
  ) => () => void;
  createMissedCallNotification?: (caller: UserProfile, calleeId: string, conversationId: string, callType: CallType) => Promise<void>;

  // Notifications
  getNotifications: (uid: string) => Promise<{ notifications: NotificationItem[]; unreadCount: number }>;
  getUnreadNotificationCount: (uid: string) => Promise<number>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: (uid: string) => Promise<void>;
  subscribeToNotifications?: (
    uid: string,
    onChange: (items: NotificationItem[], unreadCount: number) => void
  ) => () => void;
}
