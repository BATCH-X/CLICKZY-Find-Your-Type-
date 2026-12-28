export interface UserProfile {
  id: string;
  username: string;
  email?: string;
  phone?: string;
  displayName: string;
  dateOfBirth?: string;
  age?: number | null;
  isMinor?: boolean;
  bio: string;
  location: string;
  country?: string;
  interests: string[];
  hobbies?: string[];
  musicTaste?: string[];
  // Strictly owner-only private fields (never returned on other users' public profiles)
  heightCm?: number | null;
  heightUnit?: 'cm' | 'ft_in';
  lifestylePreferences?: string[];
  // Verified completion flags (no private values exposed)
  hasCountry?: boolean;
  hasHobbies?: boolean;
  hasMusicTaste?: boolean;
  hasHeight?: boolean;
  hasLifestyle?: boolean;
  profileCompletion?: number;
  // Server-computed aggregate match count for discovery ranking (never exposes raw lifestyle values)
  matchedLifestyleCount?: number;
  avatarUrl: string;
  coverImageUrl?: string;
  isPrivate?: boolean;
  accountStatus?: 'active' | 'suspended' | 'pending';
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isOnline: boolean;
  lastSeen: string;
  lastLoginAt?: string;
  createdAt: string;
  isFollowing?: boolean;
  followRequestStatus?: 'none' | 'pending';
  isBlockedByMe?: boolean;
  hasBlockedMe?: boolean;
  isSelf?: boolean;
}

export interface PostItem {
  id: string;
  caption: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  shareSlug: string;
  likesCount: number;
  commentsCount: number;
  repostsCount: number;
  isEdited: boolean;
  createdAt: string;
  updatedAt: string;
  author: UserProfile | null;
  isLiked: boolean;
  isReposted: boolean;
  repostedBy?: UserProfile | null;
  repostedAt?: string | null;
}

export interface CommentItem {
  id: string;
  postId: string;
  content: string;
  author: UserProfile | null;
  parentCommentId?: string;
  replyToUsername?: string;
  createdAt: string;
}

export interface StoryItem {
  id: string;
  author: UserProfile | null;
  text: string;
  mediaUrl: string;
  mediaType: 'none' | 'image';
  bgGradient: string;
  createdAt: string;
  expiresAt: string;
}

export interface FollowRequestItem {
  id: string;
  fromId: string;
  toId: string;
  fromUsername: string;
  fromDisplayName: string;
  fromAvatarUrl: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
}

export interface SharedPostSummary {
  id: string;
  shareSlug: string;
  caption: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  author: UserProfile | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  sender: UserProfile | null;
  text: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  sharedPost: SharedPostSummary | null;
  readBy: string[];
  createdAt: string;
  clientTempId?: string;
}

export interface ConversationItem {
  id: string;
  peer: UserProfile | null;
  lastMessage: ChatMessage | null;
  lastMessageAt: string;
  unreadCount: number;
}

export interface NotificationItem {
  id: string;
  type:
    | 'like'
    | 'comment'
    | 'reply'
    | 'mention'
    | 'repost'
    | 'follow'
    | 'follow_request'
    | 'new_post'
    | 'message'
    | 'share';
  actor: UserProfile | null;
  postId?: string;
  postSlug?: string;
  conversationId?: string;
  messagePreview: string;
  isRead: boolean;
  createdAt: string;
}

export interface HealthStatus {
  status: string;
  service: string;
  dataProvider?: 'firebase' | 'mongodb';
  database: 'connected' | 'firebase-active' | 'connecting' | 'unconfigured' | 'error';
  databaseMessage: string;
  cloudinary: boolean;
  mongoMigrationReady?: boolean;
  environment: string;
}
