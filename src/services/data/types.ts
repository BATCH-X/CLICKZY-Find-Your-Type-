import type {
  ChatMessage,
  CommentItem,
  ConversationItem,
  FollowRequestItem,
  NotificationItem,
  PostItem,
  StoryItem,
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
  privateProfile: boolean;
  theme: 'light' | 'dark' | 'system';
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
  uploadAvatar: (uid: string, file: File) => Promise<UserProfile>;
  uploadCoverImage?: (uid: string, file: File) => Promise<UserProfile>;
  toggleFollow: (actor: UserProfile, targetId: string, targetIsPrivate?: boolean) => Promise<FollowActionResult>;
  getFollowers?: (userId: string) => Promise<UserProfile[]>;
  getFollowing?: (userId: string) => Promise<UserProfile[]>;
  getFollowRequests?: (userId: string) => Promise<FollowRequestItem[]>;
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
  setPresence: (uid: string, isOnline: boolean) => Promise<void>;
  deleteAccount: (
    uid: string,
    options?: {
      username?: string;
      password?: string;
      onProgress?: (label: string) => void;
    }
  ) => Promise<void>;

  // Blocking & Reporting
  blockUser?: (blockerId: string, blockedId: string) => Promise<void>;
  unblockUser?: (blockerId: string, blockedId: string) => Promise<void>;
  getBlockedUserIds?: (userId: string) => Promise<string[]>;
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
    payload: { text: string; bgGradient: string; mediaFile?: File | null }
  ) => Promise<StoryItem>;
  deleteStory?: (storyId: string) => Promise<void>;

  // Posts & Interactions
  getFeed: (options: { mode: 'global' | 'following'; query?: string; viewerId?: string; limit?: number }) => Promise<PostItem[]>;
  getUserPosts: (username: string, tab: 'posts' | 'reposts', viewerId?: string) => Promise<PostItem[]>;
  getPostBySlugOrId: (slugOrId: string, viewerId?: string) => Promise<PostItem>;
  createPost: (author: UserProfile, caption: string, mediaFile: File | null) => Promise<PostItem>;
  updatePost: (postId: string, caption: string) => Promise<PostItem>;
  deletePost: (postId: string, authorId: string) => Promise<void>;
  toggleLike: (actor: UserProfile, post: PostItem) => Promise<{ isLiked: boolean; likesCount: number }>;
  toggleRepost: (actor: UserProfile, post: PostItem) => Promise<{ isReposted: boolean; repostsCount: number }>;
  getComments: (postId: string) => Promise<CommentItem[]>;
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
    mediaFile: File | null
  ) => Promise<ChatMessage>;
  markConversationRead: (conversationId: string, uid: string) => Promise<void>;
  subscribeToConversations?: (uid: string, onChange: (items: ConversationItem[]) => void) => () => void;
  subscribeToMessages?: (conversationId: string, onChange: (items: ChatMessage[]) => void) => () => void;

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
