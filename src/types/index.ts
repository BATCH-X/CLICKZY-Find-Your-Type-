import type { ChatThemeId } from '../constants/chatThemes.ts';
import type { GenderValue } from '../constants/profileOptions.ts';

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
  gender?: GenderValue;
  // Verified completion flags (no private values exposed)
  hasCountry?: boolean;
  hasHobbies?: boolean;
  hasMusicTaste?: boolean;
  hasHeight?: boolean;
  hasLifestyle?: boolean;
  hasGender?: boolean;
  profileCompletion?: number;
  // Server-computed aggregate match count for discovery ranking (never exposes raw lifestyle values)
  matchedLifestyleCount?: number;
  avatarUrl: string;
  avatarPublicId?: string;
  coverImageUrl?: string;
  coverPublicId?: string;
  isPrivate?: boolean;
  allowDiscovery?: boolean;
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

export interface PersonalityPassportVisibility {
  personalityTraits: boolean;
  languages: boolean;
  favoriteActivities: boolean;
  travelInterests: boolean;
  conversationStyle: boolean;
  commonGoals: boolean;
  hobbies: boolean;
  musicTaste: boolean;
}

export interface PersonalityPassportData {
  uid: string;
  personalityTraits: string[];
  languages: string[];
  favoriteActivities: string[];
  travelInterests: string[];
  conversationStyle: '' | 'deep_talks' | 'playful_banter' | 'voice_notes' | 'listener' | 'balanced';
  commonGoals: string[];
  visibility: PersonalityPassportVisibility;
  updatedAt: string;
}

export type DatingIntent = 'long_term' | 'casual_dating' | 'open_to_both' | 'getting_to_know';

export interface AdultDatingProfile {
  uid: string;
  intent: DatingIntent;
  prompt: string;
  isActive: boolean;
  showCountry: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MatchCategoryBreakdown {
  key:
    | 'hobbies'
    | 'interests'
    | 'musicTaste'
    | 'personality'
    | 'languages'
    | 'activities'
    | 'travel'
    | 'communication'
    | 'goals';
  label: string;
  weight: number;
  matchedWeight: number;
  percent: number;
  sharedItems: string[];
  detail: string;
}

export interface MatchBreakdown {
  overallPercent: number | null;
  matchedWeight: number;
  eligibleWeight: number;
  categories: MatchCategoryBreakdown[];
  sharedHighlights: string[];
  differences: string[];
  excludedCount: number;
  explanation: string;
}

export interface ConnectionRecommendation {
  user: UserProfile;
  score: number;
  reasons: string[];
  sharedInterests: string[];
  sharedHobbies: string[];
  sharedMusic: string[];
  sharedLanguages: string[];
  sharedTraits: string[];
  sharedActivities: string[];
  sharedTravel: string[];
  sharedGoals: string[];
  sameConversationStyle: boolean;
  sameCountry: boolean;
  compatibilityLabel: string;
  overlapPercent: number | null;
  comparedDimensions: number;
  isNewMember?: boolean;
  joinedAt?: string;
  breakdown?: MatchBreakdown;
  datingProfile?: AdultDatingProfile;
}

export interface MediaItem {
  url: string;
  type: 'image' | 'video';
  thumbnailUrl?: string;
  playbackUrl?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  storagePath?: string;
  publicId?: string;
  resourceType?: 'image' | 'video' | 'raw';
  format?: string;
  bytes?: number;
  provider?: 'cloudinary' | 'firebase';
}

export interface MediaAssetRecord {
  id: string;
  ownerId: string;
  url: string;
  publicId: string;
  resourceType: 'image' | 'video' | 'raw';
  mediaFormat: string;
  fileSize: number;
  width?: number;
  height?: number;
  durationSec?: number;
  thumbnailUrl?: string;
  playbackUrl?: string;
  category:
    | 'profile'
    | 'cover'
    | 'post_photo'
    | 'post_video'
    | 'thumbnail'
    | 'story'
    | 'message_photo'
    | 'message_video'
    | 'message_audio';
  relatedId: string;
  provider: 'cloudinary' | 'firebase';
  createdAt: string;
}

export interface SavedCollectionItem {
  id: string;
  name: string;
  postCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MutedUserItem {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  createdAt: string;
}

export interface FeedPageResult {
  posts: PostItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PostItem {
  id: string;
  caption: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  mediaItems?: MediaItem[];
  thumbnailUrl?: string;
  durationSec?: number;
  storagePaths?: string[];
  shareSlug: string;
  likesCount: number;
  commentsCount: number;
  repostsCount: number;
  isEdited: boolean;
  isPinned?: boolean;
  pinnedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  author: UserProfile | null;
  isLiked: boolean;
  isReposted: boolean;
  isSaved?: boolean;
  savedCollectionIds?: string[];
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
  likesCount?: number;
  isLiked?: boolean;
  createdAt: string;
}

export interface StoryViewerItem {
  viewerId: string;
  viewerUsername: string;
  viewerDisplayName: string;
  viewerAvatarUrl: string;
  viewedAt: string;
}

export interface StoryReactionItem {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  emoji: string;
  createdAt: string;
}

export interface NoteItem {
  id: string;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUrl: string;
  text: string;
  moodEmoji?: string;
  audience: 'followers' | 'close_friends';
  createdAt: string;
  expiresAt: string;
}

export interface CloseFriendItem {
  friendId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  addedAt: string;
}

export interface StoryArchiveItem {
  storyId: string;
  text: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  thumbnailUrl?: string;
  durationSec?: number;
  bgGradient: string;
  createdAt: string;
}

export interface StoryHighlightItem {
  id: string;
  title: string;
  coverUrl: string;
  coverGradient: string;
  items: StoryArchiveItem[];
  createdAt: string;
  updatedAt: string;
}

export interface StoryItem {
  id: string;
  author: UserProfile | null;
  text: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  thumbnailUrl?: string;
  playbackUrl?: string;
  durationSec?: number;
  storagePath?: string;
  publicId?: string;
  bgGradient: string;
  audience?: 'everyone' | 'close_friends';
  viewsCount?: number;
  hasViewed?: boolean;
  myReaction?: string;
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
  toUsername?: string;
  toDisplayName?: string;
  toAvatarUrl?: string;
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
  mediaType: 'none' | 'image' | 'video' | 'audio';
  mediaDurationSec?: number;
  mediaThumbnailUrl?: string;
  mediaPublicId?: string;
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
  chatTheme?: ChatThemeId;
  isMuted?: boolean;
  clearedAt?: string | null;
  peerLastReadAt?: string | null;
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
    | 'follow_accepted'
    | 'new_post'
    | 'message'
    | 'share'
    | 'missed_call';
  actor: UserProfile | null;
  postId?: string;
  postSlug?: string;
  conversationId?: string;
  messagePreview: string;
  isRead: boolean;
  createdAt: string;
}

export type CallType = 'voice' | 'video';
export type CallStatus = 'ringing' | 'accepted' | 'declined' | 'ended' | 'missed';

export interface CallSession {
  id: string;
  callerId: string;
  callerUsername: string;
  callerDisplayName: string;
  callerAvatarUrl: string;
  calleeId: string;
  calleeUsername: string;
  calleeDisplayName: string;
  calleeAvatarUrl: string;
  conversationId: string;
  type: CallType;
  status: CallStatus;
  participantIds: string[];
  offer?: { type: 'offer'; sdp: string } | null;
  answer?: { type: 'answer'; sdp: string } | null;
  endedBy?: string;
  startedAt: string;
  answeredAt?: string | null;
  endedAt?: string | null;
  updatedAt: string;
}

export interface IceCandidateData {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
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
