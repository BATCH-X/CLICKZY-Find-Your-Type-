import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  arrayUnion,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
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
  FollowRequestItem,
  IceCandidateData,
  MediaItem,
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
import { normalizeChatTheme } from '../../constants/chatThemes.ts';
import {
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  normalizeGender,
  type HeightUnit,
} from '../../constants/profileOptions.ts';
import {
  calculateAgeFromDob,
  computeProfileCompletion,
  isDiscoveryAgeCompatible,
} from '../../utils/profileCompletion.ts';
import {
  computeCompatibility,
  isUserDiscoverable,
  preScorePublicCandidate,
  rankRecommendationsWithNewUserPriority,
  tieBreakHash,
} from '../discovery/compatibilityEngine.ts';
import { filterAndRankUsers } from '../discovery/discoveryService.ts';
import { emitRecommendationsChanged } from '../../utils/recommendationEvents.ts';
import { isSafeMediaUrl } from '../api.ts';
import { auth, db, handleFirestoreError, OperationType } from '../firebase.ts';
import {
  deleteMediaAssetSafe,
  extractVideoMetadata,
  logMediaDiagnostic,
  MEDIA_LIMITS,
  uploadUserMedia,
  type CloudinaryMediaCategory,
  type UploadMediaResult,
} from '../media/mediaService.ts';

async function recordMediaAssetSafe(
  ownerId: string,
  uploaded: UploadMediaResult,
  relatedId: string,
  fallbackCategory: CloudinaryMediaCategory
): Promise<void> {
  if (!ownerId || !uploaded.url || !relatedId) return;
  try {
    const assetId = makeId('med');
    const safeRelated = /^[a-zA-Z0-9_-]{1,128}$/.test(relatedId) ? relatedId : ownerId;
    const category = uploaded.cloudinaryCategory || fallbackCategory;
    const resourceType =
      uploaded.resourceType || (uploaded.mediaType === 'image' ? 'image' : 'video');
    const docData: Record<string, unknown> = {
      ownerId,
      url: safeUrlOrEmpty(uploaded.url),
      publicId: (uploaded.publicId || uploaded.storagePath || '').slice(0, 260),
      resourceType,
      mediaFormat: (uploaded.format || '').slice(0, 32),
      fileSize:
        typeof uploaded.bytes === 'number' && Number.isFinite(uploaded.bytes) && uploaded.bytes >= 0
          ? Math.round(uploaded.bytes)
          : 0,
      category,
      relatedId: safeRelated,
      provider: uploaded.provider,
      createdAt: serverTimestamp(),
    };
    if (typeof uploaded.width === 'number' && uploaded.width > 0 && uploaded.width <= 16000) {
      docData.width = Math.round(uploaded.width);
    }
    if (typeof uploaded.height === 'number' && uploaded.height > 0 && uploaded.height <= 16000) {
      docData.height = Math.round(uploaded.height);
    }
    if (
      typeof uploaded.durationSec === 'number' &&
      Number.isFinite(uploaded.durationSec) &&
      uploaded.durationSec >= 0 &&
      uploaded.durationSec <= 7200
    ) {
      docData.durationSec = Math.round(uploaded.durationSec * 10) / 10;
    }
    if (uploaded.thumbnailUrl) docData.thumbnailUrl = safeUrlOrEmpty(uploaded.thumbnailUrl);
    if (uploaded.playbackUrl) docData.playbackUrl = safeUrlOrEmpty(uploaded.playbackUrl);
    await setDoc(doc(db, 'mediaAssets', assetId), docData);
  } catch {
    // Non-fatal metadata log; primary media record is already persisted on the user/post/story/message.
  }
}
import type {
  DataServiceContract,
  DiscoverUsersFiltersPayload,
  ProfileUpdatePayload,
  UserSettingsPayload,
} from './types.ts';

// Exact blueprint validation bounds (kept synchronous with firebase-blueprint.json & firestore.rules)
const LIMITS = {
  usernameMin: 3,
  usernameMax: 24,
  displayNameMax: 48,
  bioMax: 220,
  locationMax: 60,
  countryMax: 64,
  interestsMax: 8,
  hobbiesMax: 20,
  musicTasteMax: 16,
  lifestyleMax: 16,
  captionMax: 1500,
  commentMax: 600,
  messageMax: 2000,
  previewMax: 180,
};

const USERNAME_RE = /^[a-z0-9._-]+$/;

function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function makeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${rand.slice(0, 20)}`;
}

function makeSlug(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(10);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const RECOMMENDATION_CACHE_TTL_MS = 60_000;
const PASSPORT_CACHE_TTL_MS = 120_000;

const recommendationCache = new Map<string, { at: number; items: ConnectionRecommendation[] }>();
const passportCache = new Map<string, { at: number; data: PersonalityPassportData | null }>();

export function invalidateRecommendationCache(uid?: string): void {
  if (!uid) {
    recommendationCache.clear();
    passportCache.clear();
    return;
  }
  passportCache.delete(uid);
  for (const key of Array.from(recommendationCache.keys())) {
    if (key.startsWith(`${uid}|`)) {
      recommendationCache.delete(key);
    }
  }
}

function buildViewerFingerprint(v: UserProfile): string {
  const norm = (arr?: string[]) =>
    (arr || [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .sort()
      .join(',');
  return [
    String(v.isMinor ?? ''),
    String(v.age ?? ''),
    (v.country || '').trim().toLowerCase(),
    norm(v.hobbies),
    norm(v.musicTaste),
    norm(v.interests),
  ].join('#');
}

export function sanitizeUsernameCandidate(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, LIMITS.usernameMax);
  if (cleaned.length >= LIMITS.usernameMin && USERNAME_RE.test(cleaned)) {
    return cleaned;
  }
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `user${cleaned}${suffix}`.slice(0, LIMITS.usernameMax);
}

function safeUrlOrEmpty(url: string | undefined): string {
  if (!url) return '';
  return isSafeMediaUrl(url) ? url.slice(0, 2048) : '';
}

function mapUserDoc(data: Record<string, unknown>, id: string): UserProfile {
  const country = typeof data.country === 'string' ? data.country : '';
  const hobbies = Array.isArray(data.hobbies)
    ? data.hobbies.filter((x): x is string => typeof x === 'string')
    : [];
  const musicTaste = Array.isArray(data.musicTaste)
    ? data.musicTaste.filter((x): x is string => typeof x === 'string')
    : [];
  const age = typeof data.age === 'number' && Number.isFinite(data.age) && data.age >= 13 && data.age <= 120
    ? Math.floor(data.age)
    : null;
  const isMinor = typeof data.isMinor === 'boolean' ? data.isMinor : age !== null ? age < 18 : undefined;
  const hasCountry = typeof data.hasCountry === 'boolean' ? data.hasCountry : Boolean(country.trim());
  const hasHobbies = typeof data.hasHobbies === 'boolean' ? data.hasHobbies : hobbies.length > 0;
  const hasMusicTaste = typeof data.hasMusicTaste === 'boolean' ? data.hasMusicTaste : musicTaste.length > 0;
  const hasHeight = Boolean(data.hasHeight);
  const hasLifestyle = Boolean(data.hasLifestyle);
  const hasGender = Boolean(data.hasGender);
  const completion = computeProfileCompletion({
    country,
    hobbies,
    musicTaste,
    hasCountry,
    hasHobbies,
    hasMusicTaste,
    hasHeight,
    hasLifestyle,
    hasGender,
  });

  // Note: dateOfBirth, heightCm, heightUnit, lifestylePreferences, and gender are STRICTLY omitted from public mapping.
  return {
    id,
    username: typeof data.username === 'string' ? data.username : '',
    displayName: typeof data.displayName === 'string' ? data.displayName : 'Member',
    age,
    isMinor,
    bio: typeof data.bio === 'string' ? data.bio : '',
    location: typeof data.location === 'string' ? data.location : '',
    country,
    interests: Array.isArray(data.interests) ? data.interests.filter((x): x is string => typeof x === 'string') : [],
    hobbies,
    musicTaste,
    hasCountry,
    hasHobbies,
    hasMusicTaste,
    hasHeight,
    hasLifestyle,
    hasGender,
    profileCompletion: completion.percentage,
    avatarUrl: safeUrlOrEmpty(typeof data.avatarUrl === 'string' ? data.avatarUrl : ''),
    avatarPublicId: typeof data.avatarPublicId === 'string' && data.avatarPublicId ? data.avatarPublicId : undefined,
    coverImageUrl: safeUrlOrEmpty(typeof data.coverImageUrl === 'string' ? data.coverImageUrl : ''),
    coverPublicId: typeof data.coverPublicId === 'string' && data.coverPublicId ? data.coverPublicId : undefined,
    isPrivate: Boolean(data.isPrivate),
    allowDiscovery: data.allowDiscovery !== false,
    accountStatus:
      data.accountStatus === 'suspended' || data.accountStatus === 'pending'
        ? data.accountStatus
        : 'active',
    followersCount: typeof data.followersCount === 'number' ? data.followersCount : 0,
    followingCount: typeof data.followingCount === 'number' ? data.followingCount : 0,
    postsCount: typeof data.postsCount === 'number' ? data.postsCount : 0,
    // Live presence is served exclusively by Firebase Realtime Database (with rule-enforced privacy).
    // Never trust stale Firestore `isOnline` / `lastSeen` fields as active status.
    isOnline: false,
    lastSeen: '',
    lastLoginAt: data.lastLoginAt ? toIso(data.lastLoginAt) : undefined,
    createdAt: toIso(data.createdAt),
  };
}

function attachPrivateFieldsForOwner(profile: UserProfile, priv: Record<string, unknown>): UserProfile {
  const dob = typeof priv.dateOfBirth === 'string' ? priv.dateOfBirth : '';
  const calculatedAge = dob ? calculateAgeFromDob(dob) : profile.age ?? null;
  const rawHeight = typeof priv.heightCm === 'number' && Number.isFinite(priv.heightCm) ? Math.round(priv.heightCm) : 0;
  const validHeight = rawHeight >= HEIGHT_MIN_CM && rawHeight <= HEIGHT_MAX_CM ? rawHeight : null;
  const heightUnit: HeightUnit = priv.heightUnit === 'ft_in' ? 'ft_in' : 'cm';
  const lifestylePreferences = Array.isArray(priv.lifestylePreferences)
    ? priv.lifestylePreferences.filter((x): x is string => typeof x === 'string')
    : [];
  const gender = normalizeGender(priv.gender);

  const merged: UserProfile = {
    ...profile,
    email: typeof priv.email === 'string' ? priv.email : profile.email,
    phone: typeof priv.phone === 'string' ? priv.phone : '',
    dateOfBirth: dob,
    age: calculatedAge,
    isMinor:
      calculatedAge !== null
        ? calculatedAge < 18
        : typeof priv.isMinor === 'boolean'
          ? priv.isMinor
          : profile.isMinor,
    heightCm: validHeight,
    heightUnit,
    lifestylePreferences,
    gender,
  };

  const completion = computeProfileCompletion(merged);
  merged.hasCountry = completion.fields.country;
  merged.hasHobbies = completion.fields.hobbies;
  merged.hasMusicTaste = completion.fields.musicTaste;
  merged.hasHeight = completion.fields.height;
  merged.hasLifestyle = completion.fields.lifestyle;
  merged.hasGender = completion.fields.gender;
  merged.profileCompletion = completion.percentage;
  return merged;
}

function mapPostDoc(
  data: Record<string, unknown>,
  id: string,
  opts?: { isLiked?: boolean; isReposted?: boolean; repostedBy?: UserProfile | null; repostedAt?: string | null }
): PostItem {
  const authorId = typeof data.authorId === 'string' ? data.authorId : '';
  const author: UserProfile = {
    id: authorId,
    username: typeof data.authorUsername === 'string' ? data.authorUsername : 'member',
    displayName: typeof data.authorDisplayName === 'string' ? data.authorDisplayName : 'Member',
    bio: '',
    location: '',
    interests: [],
    avatarUrl: safeUrlOrEmpty(typeof data.authorAvatarUrl === 'string' ? data.authorAvatarUrl : ''),
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    isOnline: false,
    lastSeen: toIso(data.updatedAt),
    createdAt: toIso(data.createdAt),
  };

  const rawItems = Array.isArray(data.mediaItems) ? data.mediaItems : [];
  const mediaItems: MediaItem[] = rawItems
    .map((entry): MediaItem | null => {
      if (!entry || typeof entry !== 'object') return null;
      const obj = entry as Record<string, unknown>;
      const url = safeUrlOrEmpty(typeof obj.url === 'string' ? obj.url : '');
      if (!url) return null;
      const type: 'image' | 'video' = obj.type === 'video' ? 'video' : 'image';
      const item: MediaItem = { url, type };
      const thumb = safeUrlOrEmpty(typeof obj.thumbnailUrl === 'string' ? obj.thumbnailUrl : '');
      if (thumb) item.thumbnailUrl = thumb;
      const playback = safeUrlOrEmpty(typeof obj.playbackUrl === 'string' ? obj.playbackUrl : '');
      if (playback) item.playbackUrl = playback;
      if (typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec) && obj.durationSec >= 0) {
        item.durationSec = obj.durationSec;
      }
      if (typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width > 0) item.width = obj.width;
      if (typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height > 0) item.height = obj.height;
      if (typeof obj.storagePath === 'string' && obj.storagePath) item.storagePath = obj.storagePath;
      if (typeof obj.publicId === 'string' && obj.publicId) item.publicId = obj.publicId;
      if (obj.resourceType === 'image' || obj.resourceType === 'video' || obj.resourceType === 'raw') {
        item.resourceType = obj.resourceType;
      }
      if (typeof obj.format === 'string' && obj.format) item.format = obj.format;
      if (typeof obj.bytes === 'number' && Number.isFinite(obj.bytes) && obj.bytes >= 0) item.bytes = obj.bytes;
      if (obj.provider === 'cloudinary' || obj.provider === 'firebase') item.provider = obj.provider;
      return item;
    })
    .filter((x): x is MediaItem => x !== null);

  const primaryMediaUrl = safeUrlOrEmpty(typeof data.mediaUrl === 'string' ? data.mediaUrl : '');
  const primaryMediaType: 'none' | 'image' | 'video' =
    data.mediaType === 'image' || data.mediaType === 'video' ? data.mediaType : 'none';
  const thumbnailUrl = safeUrlOrEmpty(typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : '');
  const durationSec =
    typeof data.durationSec === 'number' && Number.isFinite(data.durationSec) && data.durationSec >= 0
      ? data.durationSec
      : undefined;
  const storagePaths = Array.isArray(data.storagePaths)
    ? data.storagePaths.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : undefined;

  return {
    id,
    caption: typeof data.caption === 'string' ? data.caption : '',
    mediaUrl: primaryMediaUrl,
    mediaType: primaryMediaType,
    mediaItems: mediaItems.length > 0 ? mediaItems : undefined,
    thumbnailUrl: thumbnailUrl || undefined,
    durationSec,
    storagePaths: storagePaths && storagePaths.length > 0 ? storagePaths : undefined,
    shareSlug: typeof data.shareSlug === 'string' ? data.shareSlug : id,
    likesCount: typeof data.likesCount === 'number' ? data.likesCount : 0,
    commentsCount: typeof data.commentsCount === 'number' ? data.commentsCount : 0,
    repostsCount: typeof data.repostsCount === 'number' ? data.repostsCount : 0,
    isEdited: Boolean(data.isEdited),
    isPinned: Boolean(data.isPinned),
    pinnedAt: data.pinnedAt ? toIso(data.pinnedAt) : null,
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
    author,
    isLiked: Boolean(opts?.isLiked),
    isReposted: Boolean(opts?.isReposted),
    isSaved: false,
    savedCollectionIds: [],
    repostedBy: opts?.repostedBy ?? null,
    repostedAt: opts?.repostedAt ?? null,
  };
}

function mapNotificationDoc(data: Record<string, unknown>, id: string): NotificationItem {
  const validTypes = new Set([
    'like',
    'comment',
    'reply',
    'mention',
    'repost',
    'follow',
    'follow_request',
    'follow_accepted',
    'new_post',
    'message',
    'share',
    'missed_call',
  ]);
  const type = (validTypes.has(String(data.type)) ? data.type : 'like') as NotificationItem['type'];
  const rawPreview = typeof data.messagePreview === 'string' ? data.messagePreview : '';
  // Never expose private message contents in notification lists (even for legacy docs).
  const safePreview =
    type === 'message'
      ? 'You received a new message.'
      : type === 'share'
        ? 'Shared a post with you.'
        : rawPreview;
  return {
    id,
    type,
    actor: {
      id: typeof data.actorId === 'string' ? data.actorId : '',
      username: typeof data.actorUsername === 'string' ? data.actorUsername : 'member',
      displayName: typeof data.actorDisplayName === 'string' ? data.actorDisplayName : 'Member',
      bio: '',
      location: '',
      interests: [],
      avatarUrl: safeUrlOrEmpty(typeof data.actorAvatarUrl === 'string' ? data.actorAvatarUrl : ''),
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      isOnline: false,
      lastSeen: toIso(data.createdAt),
      createdAt: toIso(data.createdAt),
    },
    postId: typeof data.postId === 'string' && data.postId ? data.postId : undefined,
    postSlug: typeof data.postSlug === 'string' && data.postSlug ? data.postSlug : undefined,
    conversationId: typeof data.conversationId === 'string' && data.conversationId ? data.conversationId : undefined,
    messagePreview: safePreview,
    isRead: Boolean(data.isRead),
    createdAt: toIso(data.createdAt),
  };
}

function mapMessageDoc(data: Record<string, unknown>, id: string, senderMap: Map<string, UserProfile>): ChatMessage {
  const senderId = typeof data.senderId === 'string' ? data.senderId : '';
  const sharedSlug = typeof data.sharedPostSlug === 'string' ? data.sharedPostSlug : '';
  const rawMedia = data.mediaType;
  const mediaType: ChatMessage['mediaType'] =
    rawMedia === 'image' || rawMedia === 'video' || rawMedia === 'audio' ? rawMedia : 'none';
  const duration =
    typeof data.mediaDurationSec === 'number' && Number.isFinite(data.mediaDurationSec)
      ? Math.max(0, Math.min(600, Math.round(data.mediaDurationSec)))
      : undefined;
  return {
    id,
    conversationId: typeof data.conversationId === 'string' ? data.conversationId : '',
    sender: senderMap.get(senderId) || {
      id: senderId,
      username: '',
      displayName: 'Member',
      bio: '',
      location: '',
      interests: [],
      avatarUrl: '',
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      isOnline: false,
      lastSeen: toIso(data.createdAt),
      createdAt: toIso(data.createdAt),
    },
    text: typeof data.text === 'string' ? data.text : '',
    mediaUrl: safeUrlOrEmpty(typeof data.mediaUrl === 'string' ? data.mediaUrl : ''),
    mediaType,
    mediaDurationSec: duration,
    sharedPost: sharedSlug
      ? {
          id: sharedSlug,
          shareSlug: sharedSlug,
          caption: typeof data.sharedPostCaption === 'string' ? data.sharedPostCaption : '',
          mediaUrl: '',
          mediaType: 'none',
          author: {
            id: '',
            username: typeof data.sharedPostAuthorUsername === 'string' ? data.sharedPostAuthorUsername : 'member',
            displayName: typeof data.sharedPostAuthorUsername === 'string' ? data.sharedPostAuthorUsername : 'Member',
            bio: '',
            location: '',
            interests: [],
            avatarUrl: '',
            followersCount: 0,
            followingCount: 0,
            postsCount: 0,
            isOnline: false,
            lastSeen: toIso(data.createdAt),
            createdAt: toIso(data.createdAt),
          },
        }
      : null,
    readBy: Array.isArray(data.readBy) ? data.readBy.filter((x): x is string => typeof x === 'string') : [],
    createdAt: toIso(data.createdAt),
  };
}

function mapCallDoc(data: Record<string, unknown>, id: string): CallSession {
  const rawStatus = String(data.status || 'ended');
  const status: CallStatus =
    rawStatus === 'ringing' || rawStatus === 'accepted' || rawStatus === 'declined' || rawStatus === 'missed'
      ? rawStatus
      : 'ended';
  const rawType = String(data.type || 'voice');
  const type: CallType = rawType === 'video' ? 'video' : 'voice';
  const offerRaw = data.offer && typeof data.offer === 'object' ? (data.offer as Record<string, unknown>) : null;
  const answerRaw = data.answer && typeof data.answer === 'object' ? (data.answer as Record<string, unknown>) : null;
  return {
    id,
    callerId: String(data.callerId || ''),
    callerUsername: String(data.callerUsername || 'member'),
    callerDisplayName: String(data.callerDisplayName || 'Member'),
    callerAvatarUrl: safeUrlOrEmpty(typeof data.callerAvatarUrl === 'string' ? data.callerAvatarUrl : ''),
    calleeId: String(data.calleeId || ''),
    calleeUsername: String(data.calleeUsername || 'member'),
    calleeDisplayName: String(data.calleeDisplayName || 'Member'),
    calleeAvatarUrl: safeUrlOrEmpty(typeof data.calleeAvatarUrl === 'string' ? data.calleeAvatarUrl : ''),
    conversationId: String(data.conversationId || ''),
    type,
    status,
    participantIds: Array.isArray(data.participantIds) ? data.participantIds.map(String) : [],
    offer:
      offerRaw && offerRaw.type === 'offer' && typeof offerRaw.sdp === 'string'
        ? { type: 'offer', sdp: offerRaw.sdp }
        : null,
    answer:
      answerRaw && answerRaw.type === 'answer' && typeof answerRaw.sdp === 'string'
        ? { type: 'answer', sdp: answerRaw.sdp }
        : null,
    endedBy: typeof data.endedBy === 'string' ? data.endedBy : undefined,
    startedAt: toIso(data.startedAt),
    answeredAt: data.answeredAt ? toIso(data.answeredAt) : null,
    endedAt: data.endedAt ? toIso(data.endedAt) : null,
    updatedAt: toIso(data.updatedAt),
  };
}

// Media uploads are handled centrally by src/services/media/mediaService.ts
// using secure per-user paths: users/{uid}/{profile|posts|stories|chat-media}/.

function stripPublicPrivateTraits(profile: UserProfile): UserProfile {
  return {
    ...profile,
    hobbies: [],
    musicTaste: [],
    interests: [],
  };
}

async function checkBlockedPair(uidA: string, uidB: string): Promise<{ isBlockedByMe: boolean; hasBlockedMe: boolean }> {
  if (!uidA || !uidB || uidA === uidB) return { isBlockedByMe: false, hasBlockedMe: false };
  const [myBlock, theirBlock] = await Promise.all([
    getDoc(doc(db, 'blocks', `${uidA}_${uidB}`)).catch(() => null),
    getDoc(doc(db, 'blocks', `${uidB}_${uidA}`)).catch(() => null),
  ]);
  return {
    isBlockedByMe: Boolean(myBlock && myBlock.exists()),
    hasBlockedMe: Boolean(theirBlock && theirBlock.exists()),
  };
}

async function fetchPendingOutgoingRequestSet(viewerId: string): Promise<Set<string>> {
  const pending = new Set<string>();
  try {
    const snap = await getDocs(
      query(collection(db, 'followRequests'), where('fromId', '==', viewerId), limit(100))
    );
    snap.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      if (data.status === 'pending' && typeof data.toId === 'string') {
        pending.add(data.toId);
      }
    });
  } catch {
    // Non-blocking hydration
  }
  return pending;
}

/**
 * Ensures the authenticated viewer's Firestore `users/{uid}` document actually contains
 * a boolean `isMinor` field before issuing any `where('isMinor', '==', ...)` list query.
 * Firestore security rules require `users/{uid}.isMinor` to exist and match the query
 * predicate — calling `list users` before it exists triggers permission-denied.
 * Returns `null` (fail closed) if cohort cannot be verified or synced.
 */
async function ensureViewerCohortInFirestore(viewerId: string): Promise<boolean | null> {
  if (!viewerId) return null;
  try {
    const userRef = doc(db, 'users', viewerId);
    const snap = await getDoc(userRef);
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    if (typeof data.isMinor === 'boolean') {
      return data.isMinor;
    }

    // Attempt safe backfill from existing public integer age, or owner's private dateOfBirth.
    let resolvedAge: number | null =
      typeof data.age === 'number' && Number.isInteger(data.age) && data.age >= 13 && data.age <= 120
        ? data.age
        : null;

    if (resolvedAge === null) {
      try {
        const privSnap = await getDoc(doc(db, 'userPrivate', viewerId));
        if (privSnap.exists()) {
          const privData = privSnap.data() as Record<string, unknown>;
          const dob = typeof privData.dateOfBirth === 'string' ? privData.dateOfBirth : '';
          const calc = dob ? calculateAgeFromDob(dob) : null;
          if (calc !== null && Number.isInteger(calc) && calc >= 13 && calc <= 120) {
            resolvedAge = calc;
          }
        }
      } catch {
        // Non-fatal; fail closed below if age cannot be resolved.
      }
    }

    if (resolvedAge === null) return null;

    const derivedMinor = resolvedAge < 18;
    // Only write if current signed-in user owns this document (rules enforce isOwner).
    if (auth.currentUser?.uid === viewerId) {
      await updateDoc(userRef, {
        age: resolvedAge,
        isMinor: derivedMinor,
        updatedAt: serverTimestamp(),
      });
      userCache.delete(viewerId);
      return derivedMinor;
    }
    return null;
  } catch {
    return null;
  }
}

export async function provisionFirestoreUserRecords(params: {
  uid: string;
  email: string;
  phone?: string;
  displayName: string;
  preferredUsername?: string;
  strictUsername?: boolean;
  recordLogin?: boolean;
  avatarUrl?: string;
  dateOfBirth?: string;
  isMinor?: boolean;
}): Promise<UserProfile> {
  const userRef = doc(db, 'users', params.uid);
  try {
    const existingSnap = await getDoc(userRef);
    if (existingSnap.exists()) {
      const profile = mapUserDoc(existingSnap.data() as Record<string, unknown>, params.uid);
      if (params.recordLogin) {
        updateDoc(userRef, {
          lastLoginAt: serverTimestamp(),
          // Always clear any legacy stuck Firestore `isOnline: true` flag on login.
          // Real-time online/offline status is managed strictly by Firebase Realtime Database.
          isOnline: false,
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      try {
        const privSnap = await getDoc(doc(db, 'userPrivate', params.uid));
        if (privSnap.exists()) {
          const hydrated = attachPrivateFieldsForOwner(profile, privSnap.data() as Record<string, unknown>);
          const existingRaw = existingSnap.data() as Record<string, unknown> | undefined;
          const missingAge = !(existingRaw && 'age' in existingRaw);
          const missingMinorFlag = !(existingRaw && typeof existingRaw.isMinor === 'boolean');
          if (
            (missingAge || missingMinorFlag) &&
            typeof hydrated.age === 'number' &&
            Number.isInteger(hydrated.age) &&
            hydrated.age >= 13 &&
            hydrated.age <= 120
          ) {
            try {
              await updateDoc(userRef, {
                age: hydrated.age,
                isMinor: hydrated.age < 18,
                updatedAt: serverTimestamp(),
              });
              userCache.delete(params.uid);
            } catch {
              // Non-fatal during sign-in; discovery helpers re-verify before listing users.
            }
          }
          return hydrated;
        }
      } catch {
        // Private read optional during bootstrap
      }
      return profile;
    }

    // Reserve a unique username handle
    const base = sanitizeUsernameCandidate(
      params.preferredUsername || params.email.split('@')[0] || params.displayName || 'member'
    );
    let username = base;

    if (params.strictUsername && params.preferredUsername) {
      const claimSnap = await getDoc(doc(db, 'usernames', username));
      if (claimSnap.exists() && String((claimSnap.data() as Record<string, unknown>).uid || '') !== params.uid) {
        throw new Error('USERNAME_TAKEN: That username was just claimed by someone else. Please pick a different username.');
      }
    } else {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const claimSnap = await getDoc(doc(db, 'usernames', username));
        if (!claimSnap.exists()) break;
        username = `${base.slice(0, 18)}${Math.floor(100 + Math.random() * 899)}`;
      }
    }

    const displayName = (params.displayName || username).trim().slice(0, LIMITS.displayNameMax) || username;
    const avatarUrl = safeUrlOrEmpty(params.avatarUrl);
    const dob = params.dateOfBirth && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(params.dateOfBirth) ? params.dateOfBirth : '';
    const computedAge = dob ? calculateAgeFromDob(dob) : null;
    if (dob && (computedAge === null || computedAge < 13 || computedAge > 120)) {
      throw new Error('You must be at least 13 years old to join TWIBE.');
    }
    const phone = (params.phone || '').trim().slice(0, 24);
    const isMinor = computedAge !== null ? computedAge < 18 : Boolean(params.isMinor);

    const newUserDoc: Record<string, unknown> = {
      uid: params.uid,
      username,
      displayName,
      bio: '',
      location: '',
      country: '',
      interests: [],
      hobbies: [],
      musicTaste: [],
      hasCountry: false,
      hasHobbies: false,
      hasMusicTaste: false,
      hasHeight: false,
      hasLifestyle: false,
      hasGender: false,
      profileCompletion: 0,
      avatarUrl,
      coverImageUrl: '',
      isPrivate: isMinor,
      allowDiscovery: true,
      isMinor,
      accountStatus: 'active',
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      isOnline: false,
      lastSeen: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (computedAge !== null) {
      newUserDoc.age = computedAge;
    }

    const batch = writeBatch(db);
    batch.set(userRef, newUserDoc);
    batch.set(doc(db, 'userPrivate', params.uid), {
      uid: params.uid,
      email: params.email.slice(0, 160),
      phone,
      dateOfBirth: dob,
      isMinor,
      heightCm: 0,
      heightUnit: 'cm',
      lifestylePreferences: [],
      gender: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'userSettings', params.uid), {
      uid: params.uid,
      emailNotifications: true,
      messageNotifications: true,
      followNotifications: true,
      newPostNotifications: true,
      privateProfile: isMinor,
      allowDiscovery: true,
      showActivityStatus: true,
      theme: 'dark',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'usernames', username), {
      uid: params.uid,
      username,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    invalidateRecommendationCache();
    emitRecommendationsChanged('new_member_joined');

    const created = await getDoc(userRef);
    const mapped = mapUserDoc((created.data() || {}) as Record<string, unknown>, params.uid);
    return attachPrivateFieldsForOwner(mapped, {
      email: params.email,
      phone,
      dateOfBirth: dob,
      isMinor,
      heightCm: 0,
      heightUnit: 'cm',
      lifestylePreferences: [],
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('USERNAME_TAKEN:')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }
}

function extractMentionUsernames(text: string): string[] {
  const matches = text.match(/@([a-zA-Z0-9._-]{3,24})/g) || [];
  return Array.from(new Set(matches.map((m) => m.slice(1).toLowerCase()))).slice(0, 5);
}

async function notifyMentionsSafe(
  actor: UserProfile,
  text: string,
  postId: string,
  postSlug: string,
  excludeUserIds: string[] = []
): Promise<void> {
  const handles = extractMentionUsernames(text);
  if (handles.length === 0) return;
  const excluded = new Set([actor.id, ...excludeUserIds]);
  await Promise.all(
    handles.map(async (handle) => {
      try {
        const claimSnap = await getDoc(doc(db, 'usernames', handle));
        if (!claimSnap.exists()) return;
        const recipientId = String((claimSnap.data() as Record<string, unknown>).uid || '');
        if (!recipientId || excluded.has(recipientId)) return;
        await createNotificationSafe({
          recipientId,
          actor,
          type: 'mention',
          postId,
          postSlug,
          messagePreview: text.slice(0, 100),
        });
      } catch {
        // Non-blocking mention notification
      }
    })
  );
}

async function notifyFollowersOfNewPostSafe(author: UserProfile, postId: string, postSlug: string, caption: string): Promise<void> {
  try {
    const fq = query(collection(db, 'followers'), where('followingId', '==', author.id), limit(100));
    const snap = await getDocs(fq);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.forEach((d) => {
      const followerId = String((d.data() as Record<string, unknown>).followerId || '');
      if (!followerId || followerId === author.id) return;
      const notifId = makeId('ntf');
      batch.set(doc(db, 'notifications', notifId), {
        recipientId: followerId,
        actorId: author.id,
        actorUsername: sanitizeUsernameCandidate(author.username),
        actorDisplayName: (author.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        actorAvatarUrl: safeUrlOrEmpty(author.avatarUrl),
        type: 'new_post',
        postId: postId.slice(0, 128),
        postSlug: postSlug.slice(0, 32),
        conversationId: '',
        messagePreview: (caption || 'published a new post').slice(0, LIMITS.previewMax),
        isRead: false,
        createdAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (err) {
    console.warn('New-post follower notification warning:', err instanceof Error ? err.message : err);
  }
}

async function hydrateViewerPostFlags(posts: PostItem[], viewerId?: string): Promise<PostItem[]> {
  if (!viewerId || posts.length === 0) return posts;
  try {
    const [fSnap, pendingSet, checks] = await Promise.all([
      getDocs(query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(100))).catch(() => null),
      fetchPendingOutgoingRequestSet(viewerId),
      Promise.all(
        posts.map(async (p) => {
          const [likeSnap, repostSnap, savedSnap] = await Promise.all([
            getDoc(doc(db, 'posts', p.id, 'likes', viewerId)).catch(() => null),
            getDoc(doc(db, 'posts', p.id, 'reposts', viewerId)).catch(() => null),
            getDoc(doc(db, 'users', viewerId, 'savedPosts', p.id)).catch(() => null),
          ]);
          const savedData = savedSnap && savedSnap.exists() ? (savedSnap.data() as Record<string, unknown>) : null;
          const savedCollectionIds = savedData && Array.isArray(savedData.collectionIds)
            ? savedData.collectionIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
            : [];
          return {
            ...p,
            isLiked: Boolean(likeSnap && likeSnap.exists()),
            isReposted: Boolean(repostSnap && repostSnap.exists()),
            isSaved: Boolean(savedSnap && savedSnap.exists()),
            savedCollectionIds,
          };
        })
      ),
    ]);

    const followingSet = new Set<string>();
    fSnap?.forEach((d) => {
      const targetId = String((d.data() as Record<string, unknown>).followingId || '');
      if (targetId) followingSet.add(targetId);
    });

    return checks.map((p) => {
      if (!p.author || p.author.id === viewerId) return p;
      const isFollowing = followingSet.has(p.author.id);
      const followRequestStatus: 'none' | 'pending' = !isFollowing && pendingSet.has(p.author.id) ? 'pending' : 'none';
      return {
        ...p,
        author: {
          ...p.author,
          isFollowing,
          followRequestStatus,
        },
      };
    });
  } catch {
    return posts;
  }
}

function buildNotificationDocId(params: {
  recipientId: string;
  actorId: string;
  type: NotificationItem['type'];
  postId?: string;
}): string {
  // Deterministic IDs prevent duplicate notifications for toggleable/repeatable events.
  if (params.type === 'like' && params.postId) {
    return `like_${params.postId}_${params.actorId}`.slice(0, 128);
  }
  if (params.type === 'repost' && params.postId) {
    return `repost_${params.postId}_${params.actorId}`.slice(0, 128);
  }
  if (params.type === 'follow' || params.type === 'follow_request' || params.type === 'follow_accepted') {
    return `${params.type}_${params.actorId}_${params.recipientId}`.slice(0, 128);
  }
  return makeId('ntf');
}

async function deleteNotificationsByPairAndType(params: {
  actorId: string;
  recipientId: string;
  type: NotificationItem['type'];
  postId?: string;
}): Promise<void> {
  if (!params.actorId || !params.recipientId) return;
  try {
    const q = query(
      collection(db, 'notifications'),
      where('actorId', '==', params.actorId),
      where('recipientId', '==', params.recipientId),
      limit(25)
    );
    const snap = await getDocs(q);
    const matches = snap.docs.filter((d) => {
      const data = d.data() as Record<string, unknown>;
      if (data.type !== params.type) return false;
      if (params.postId && String(data.postId || '') !== params.postId) return false;
      return true;
    });
    await Promise.all(matches.map((d) => deleteDoc(d.ref).catch(() => {})));
  } catch {
    // Best-effort cleanup must never block core follow actions
  }
}

async function createNotificationSafe(params: {
  recipientId: string;
  actor: UserProfile;
  type: NotificationItem['type'];
  postId?: string;
  postSlug?: string;
  conversationId?: string;
  messagePreview: string;
}): Promise<void> {
  if (!params.recipientId || params.recipientId === params.actor.id) return;
  try {
    const blocked = await checkBlockedPair(params.actor.id, params.recipientId);
    if (blocked.isBlockedByMe || blocked.hasBlockedMe) return;

    // Deterministic IDs prevent duplicates, but re-creating after reject/unfollow requires
    // deleting any existing doc first so setDoc evaluates as `create` (not `update`).
    const isDeterministic =
      params.type === 'like' ||
      params.type === 'repost' ||
      params.type === 'follow' ||
      params.type === 'follow_request' ||
      params.type === 'follow_accepted';
    if (isDeterministic) {
      await deleteNotificationsByPairAndType({
        actorId: params.actor.id,
        recipientId: params.recipientId,
        type: params.type,
        postId: params.postId,
      });
    }

    const notifId = buildNotificationDocId({
      recipientId: params.recipientId,
      actorId: params.actor.id,
      type: params.type,
      postId: params.postId,
    });
    // Never store private chat message text inside notifications.
    const safePreview =
      params.type === 'message'
        ? 'You received a new message.'
        : params.type === 'share'
          ? 'Shared a post with you.'
          : params.messagePreview.slice(0, LIMITS.previewMax);

    await setDoc(doc(db, 'notifications', notifId), {
      recipientId: params.recipientId,
      actorId: params.actor.id,
      actorUsername: sanitizeUsernameCandidate(params.actor.username),
      actorDisplayName: (params.actor.displayName || 'Member').slice(0, LIMITS.displayNameMax),
      actorAvatarUrl: safeUrlOrEmpty(params.actor.avatarUrl),
      type: params.type,
      postId: (params.postId || '').slice(0, 128),
      postSlug: (params.postSlug || '').slice(0, 32),
      conversationId: (params.conversationId || '').slice(0, 128),
      messagePreview: safePreview,
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Non-blocking notification failure must not break core user actions
    console.warn('Notification write warning:', err instanceof Error ? err.message : err);
  }
}

const USER_CACHE_TTL_MS = 5 * 60_000;
const userCache = new Map<string, UserProfile>();
const userCacheTimes = new Map<string, number>();
const userInFlight = new Map<string, Promise<UserProfile | null>>();

const USER_SETTINGS_CACHE_TTL_MS = 2 * 60_000;
const userSettingsCache = new Map<string, { at: number; data: UserSettingsPayload }>();
const userSettingsInFlight = new Map<string, Promise<UserSettingsPayload>>();

type FollowStatePayload = { followingIds: Set<string>; pendingRequestIds: Set<string> };
interface SharedFollowHub {
  listeners: Set<(state: FollowStatePayload) => void>;
  followingIds: Set<string>;
  pendingRequestIds: Set<string>;
  hasSnapshot: boolean;
  unsubFollowing: () => void;
  unsubPending: () => void;
}
const sharedFollowHubs = new Map<string, SharedFollowHub>();

async function fetchUserById(uid: string): Promise<UserProfile | null> {
  if (!uid) return null;
  const cached = userCache.get(uid);
  const cachedAt = userCacheTimes.get(uid) || 0;
  if (cached && Date.now() - cachedAt < USER_CACHE_TTL_MS) {
    return cached;
  }
  const existingPromise = userInFlight.get(uid);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return null;
      const mapped = mapUserDoc(snap.data() as Record<string, unknown>, uid);
      userCache.set(uid, mapped);
      userCacheTimes.set(uid, Date.now());
      return mapped;
    } catch {
      return cached || null;
    } finally {
      userInFlight.delete(uid);
    }
  })();

  userInFlight.set(uid, promise);
  return promise;
}

export const firestoreAdapter: DataServiceContract = {
  provider: 'firebase',

  async isUsernameAvailable(raw) {
    const normalized = raw.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(normalized)) {
      return { available: false, normalized };
    }
    try {
      const claimSnap = await getDoc(doc(db, 'usernames', normalized));
      return { available: !claimSnap.exists(), normalized };
    } catch {
      return {
        available: false,
        normalized,
        error: 'Could not verify username availability right now. Please try again.',
      };
    }
  },

  async getCurrentUserProfile(uid) {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return null;
      let profile = mapUserDoc(snap.data() as Record<string, unknown>, uid);
      try {
        const privSnap = await getDoc(doc(db, 'userPrivate', uid));
        if (privSnap.exists()) {
          profile = attachPrivateFieldsForOwner(profile, privSnap.data() as Record<string, unknown>);
        }
      } catch {
        // Ignore private fallback
      }
      userCache.set(uid, { ...profile, dateOfBirth: undefined, heightCm: undefined, heightUnit: undefined, lifestylePreferences: undefined });
      return profile;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users/${uid}`);
    }
  },

  async getProfileByUsername(username, viewerId) {
    const normalized = username.trim().toLowerCase();
    try {
      const claimSnap = await getDoc(doc(db, 'usernames', normalized));
      let uid = '';
      if (claimSnap.exists()) {
        uid = String((claimSnap.data() as Record<string, unknown>).uid || '');
      } else {
        const q = query(collection(db, 'users'), where('username', '==', normalized), limit(1));
        const res = await getDocs(q);
        if (!res.empty) uid = res.docs[0].id;
      }

      if (!uid) {
        throw new Error('Profile not found.');
      }

      const userSnap = await getDoc(doc(db, 'users', uid));
      if (!userSnap.exists()) {
        throw new Error('Profile not found.');
      }

      const publicMapped = mapUserDoc(userSnap.data() as Record<string, unknown>, uid);
      let profile: UserProfile = publicMapped;
      const isSelf = Boolean(viewerId && viewerId === uid);
      let isFollowing = false;
      let followRequestStatus: 'none' | 'pending' = 'none';
      let isBlockedByMe = false;
      let hasBlockedMe = false;

      if (isSelf) {
        // Strictly only the owner can hydrate their private fields (dateOfBirth, heightCm, lifestylePreferences)
        try {
          const privSnap = await getDoc(doc(db, 'userPrivate', uid));
          if (privSnap.exists()) {
            profile = attachPrivateFieldsForOwner(profile, privSnap.data() as Record<string, unknown>);
          }
        } catch {
          // Non-fatal fallback
        }
      } else {
        // Remove hobbies, music taste, and interests from public profile responses.
        profile = stripPublicPrivateTraits(publicMapped);
        if (viewerId) {
          const [edge, reqSnap, myBlock, theirBlock] = await Promise.all([
            getDoc(doc(db, 'followers', `${viewerId}_${uid}`)),
            getDoc(doc(db, 'followRequests', `${viewerId}_${uid}`)),
            getDoc(doc(db, 'blocks', `${viewerId}_${uid}`)).catch(() => null),
            getDoc(doc(db, 'blocks', `${uid}_${viewerId}`)).catch(() => null),
          ]);
          isFollowing = edge.exists();
          if (!isFollowing && reqSnap.exists()) {
            const st = (reqSnap.data() as Record<string, unknown>).status;
            if (st === 'pending') followRequestStatus = 'pending';
          }
          isBlockedByMe = Boolean(myBlock && myBlock.exists());
          hasBlockedMe = Boolean(theirBlock && theirBlock.exists());
        }
      }
      profile.isFollowing = isFollowing;
      profile.followRequestStatus = followRequestStatus;
      profile.isBlockedByMe = isBlockedByMe;
      profile.hasBlockedMe = hasBlockedMe;
      // Never cache private traits in shared userCache
      userCache.set(uid, stripPublicPrivateTraits(publicMapped));
      return { user: profile, isSelf, isFollowing, followRequestStatus, isBlockedByMe, hasBlockedMe };
    } catch (error) {
      if (error instanceof Error && error.message === 'Profile not found.') throw error;
      handleFirestoreError(error, OperationType.GET, `usernames/${normalized}`);
    }
  },

  async updateProfile(uid, payload: ProfileUpdatePayload) {
    let existingUser: Record<string, unknown> = {};
    let existingPriv: Record<string, unknown> = {};
    let privExists = false;
    try {
      const userRef = doc(db, 'users', uid);
      const privRef = doc(db, 'userPrivate', uid);
      const [existingUserSnap, existingPrivSnap] = await Promise.all([
        getDoc(userRef),
        getDoc(privRef),
      ]);

      if (!existingUserSnap.exists()) {
        throw new Error('Account profile could not be found.');
      }

      existingUser = existingUserSnap.data() as Record<string, unknown>;
      privExists = existingPrivSnap.exists();
      existingPriv = (privExists ? existingPrivSnap.data() : {}) as Record<string, unknown>;

      const cleanedInterests = Array.from(
        new Set(payload.interests.map((x) => x.trim().slice(0, 28)).filter(Boolean))
      ).slice(0, LIMITS.interestsMax);

      const country =
        payload.country !== undefined
          ? payload.country.trim().slice(0, LIMITS.countryMax)
          : typeof existingUser.country === 'string'
            ? existingUser.country.trim().slice(0, LIMITS.countryMax)
            : '';

      const hobbies =
        payload.hobbies !== undefined
          ? Array.from(new Set(payload.hobbies.map((x) => x.trim().slice(0, 32)).filter(Boolean))).slice(0, LIMITS.hobbiesMax)
          : Array.isArray(existingUser.hobbies)
            ? Array.from(
                new Set(
                  existingUser.hobbies
                    .filter((x): x is string => typeof x === 'string')
                    .map((x) => x.trim().slice(0, 32))
                    .filter(Boolean)
                )
              ).slice(0, LIMITS.hobbiesMax)
            : [];

      const musicTaste =
        payload.musicTaste !== undefined
          ? Array.from(new Set(payload.musicTaste.map((x) => x.trim().slice(0, 32)).filter(Boolean))).slice(0, LIMITS.musicTasteMax)
          : Array.isArray(existingUser.musicTaste)
            ? Array.from(
                new Set(
                  existingUser.musicTaste
                    .filter((x): x is string => typeof x === 'string')
                    .map((x) => x.trim().slice(0, 32))
                    .filter(Boolean)
                )
              ).slice(0, LIMITS.musicTasteMax)
            : [];

      const existingHeightRaw = typeof existingPriv.heightCm === 'number' && Number.isFinite(existingPriv.heightCm)
        ? Math.round(existingPriv.heightCm)
        : 0;
      const heightCm =
        payload.heightCm !== undefined
          ? payload.heightCm !== null && Number.isFinite(payload.heightCm) && payload.heightCm >= HEIGHT_MIN_CM && payload.heightCm <= HEIGHT_MAX_CM
            ? Math.round(payload.heightCm)
            : 0
          : existingHeightRaw >= HEIGHT_MIN_CM && existingHeightRaw <= HEIGHT_MAX_CM
            ? existingHeightRaw
            : 0;

      const heightUnit: HeightUnit =
        payload.heightUnit === 'ft_in' || payload.heightUnit === 'cm'
          ? payload.heightUnit
          : existingPriv.heightUnit === 'ft_in'
            ? 'ft_in'
            : 'cm';

      const lifestylePreferences =
        payload.lifestylePreferences !== undefined
          ? Array.from(new Set(payload.lifestylePreferences.map((x) => x.trim().slice(0, 36)).filter(Boolean))).slice(0, LIMITS.lifestyleMax)
          : Array.isArray(existingPriv.lifestylePreferences)
            ? Array.from(
                new Set(
                  existingPriv.lifestylePreferences
                    .filter((x): x is string => typeof x === 'string')
                    .map((x) => x.trim().slice(0, 36))
                    .filter(Boolean)
                )
              ).slice(0, LIMITS.lifestyleMax)
            : [];

      const gender =
        payload.gender !== undefined
          ? normalizeGender(payload.gender)
          : normalizeGender(existingPriv.gender);

      const completion = computeProfileCompletion({
        country,
        hobbies,
        musicTaste,
        heightCm: heightCm >= HEIGHT_MIN_CM ? heightCm : null,
        lifestylePreferences,
        gender,
      });

      const batch = writeBatch(db);
      if (privExists) {
        batch.update(privRef, {
          heightCm,
          heightUnit,
          lifestylePreferences,
          gender,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(privRef, {
          uid,
          email: (auth.currentUser?.email || '').slice(0, 160),
          phone: '',
          dateOfBirth: '',
          isMinor: Boolean(existingUser.isMinor),
          heightCm,
          heightUnit,
          lifestylePreferences,
          gender,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.update(userRef, {
        displayName: payload.displayName.trim().slice(0, LIMITS.displayNameMax) || 'Member',
        bio: payload.bio.trim().slice(0, LIMITS.bioMax),
        location: (payload.location || country).trim().slice(0, LIMITS.locationMax),
        interests: cleanedInterests,
        country,
        hobbies,
        musicTaste,
        hasCountry: completion.fields.country,
        hasHobbies: completion.fields.hobbies,
        hasMusicTaste: completion.fields.musicTaste,
        hasHeight: completion.fields.height,
        hasLifestyle: completion.fields.lifestyle,
        hasGender: completion.fields.gender,
        profileCompletion: completion.percentage,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      invalidateRecommendationCache(uid);

      const updated = await getDoc(privRef);
      const updatedUserSnap = await getDoc(userRef);
      const publicMapped = mapUserDoc((updatedUserSnap.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, stripPublicPrivateTraits(publicMapped));
      if (updated.exists()) {
        return attachPrivateFieldsForOwner(publicMapped, updated.data() as Record<string, unknown>);
      }
      return publicMapped;
    } catch (error) {
      const allowedUserKeys = new Set([
        'uid', 'username', 'displayName', 'bio', 'location', 'interests',
        'age', 'isMinor', 'country', 'hobbies', 'musicTaste',
        'hasCountry', 'hasHobbies', 'hasMusicTaste', 'hasHeight', 'hasLifestyle', 'hasGender',
        'profileCompletion', 'avatarUrl', 'coverImageUrl', 'isPrivate', 'allowDiscovery', 'accountStatus',
        'followersCount', 'followingCount', 'postsCount', 'isOnline', 'lastSeen', 'lastLoginAt',
        'createdAt', 'updatedAt',
      ]);
      const requiredUserKeys = [
        'uid', 'username', 'displayName', 'bio', 'location', 'interests',
        'avatarUrl', 'followersCount', 'followingCount', 'postsCount',
        'isOnline', 'lastSeen', 'createdAt', 'updatedAt',
      ];
      const allowedPrivKeys = new Set([
        'uid', 'email', 'phone', 'dateOfBirth', 'isMinor',
        'heightCm', 'heightUnit', 'lifestylePreferences', 'gender',
        'createdAt', 'updatedAt',
      ]);
      const requiredPrivKeys = ['uid', 'email', 'dateOfBirth', 'createdAt', 'updatedAt'];

      const userExtraKeys = Object.keys(existingUser).filter((k) => !allowedUserKeys.has(k));
      const userMissingKeys = requiredUserKeys.filter((k) => !(k in existingUser));
      const userNullKeys = Object.keys(existingUser).filter((k) => existingUser[k] === null);
      const privExtraKeys = privExists ? Object.keys(existingPriv).filter((k) => !allowedPrivKeys.has(k)) : [];
      const privMissingKeys = privExists ? requiredPrivKeys.filter((k) => !(k in existingPriv)) : [];
      const privNullKeys = privExists ? Object.keys(existingPriv).filter((k) => existingPriv[k] === null) : [];

      logMediaDiagnostic({
        operation: 'updateProfile',
        errorCode:
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code: unknown }).code || 'firestore/error')
            : 'firestore/update-failed',
        errorMessage: `${error instanceof Error ? error.message : String(error)} | schema=${JSON.stringify({
          privExists,
          userExtraKeys,
          userMissingKeys,
          userNullKeys,
          privExtraKeys,
          privMissingKeys,
          privNullKeys,
        })}`,
        authReady: Boolean(auth.currentUser),
        authUid: auth.currentUser?.uid || null,
        storagePath: `users/${uid} + userPrivate/${uid}`,
        rejectedBy: 'firestore',
        timestamp: new Date().toISOString(),
      });
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  },

  async changeUsername(uid, oldUsernameRaw, newUsernameRaw) {
    const oldUsername = oldUsernameRaw.trim().toLowerCase();
    const newUsername = newUsernameRaw.trim().toLowerCase();

    if (!/^[a-z0-9_]{3,24}$/.test(newUsername)) {
      throw new Error('Username must be 3–24 characters using lowercase letters, numbers, or underscores.');
    }
    if (newUsername === oldUsername) {
      throw new Error('Please choose a different username from your current one.');
    }

    const userRef = doc(db, 'users', uid);
    const newClaimRef = doc(db, 'usernames', newUsername);
    const oldClaimRef = oldUsername && USERNAME_RE.test(oldUsername) ? doc(db, 'usernames', oldUsername) : null;

    try {
      await runTransaction(db, async (tx) => {
        const [userSnap, newClaimSnap, oldClaimSnap] = await Promise.all([
          tx.get(userRef),
          tx.get(newClaimRef),
          oldClaimRef ? tx.get(oldClaimRef) : Promise.resolve(null),
        ]);

        if (!userSnap.exists()) {
          throw new Error('Account profile could not be found.');
        }
        const currentStored = String((userSnap.data() as Record<string, unknown>).username || '').trim().toLowerCase();
        if (currentStored === newUsername) {
          throw new Error('That is already your current username.');
        }
        if (newClaimSnap.exists()) {
          throw new Error('USERNAME_TAKEN: That username is already taken. Please choose another.');
        }

        // Atomically release old claim if owned by this user
        if (oldClaimSnap && oldClaimSnap.exists() && String((oldClaimSnap.data() as Record<string, unknown>).uid || '') === uid) {
          tx.delete(oldClaimRef!);
        } else if (currentStored && currentStored !== oldUsername && USERNAME_RE.test(currentStored)) {
          const fallbackOldRef = doc(db, 'usernames', currentStored);
          const fallbackOldSnap = await tx.get(fallbackOldRef);
          if (fallbackOldSnap.exists() && String((fallbackOldSnap.data() as Record<string, unknown>).uid || '') === uid) {
            tx.delete(fallbackOldRef);
          }
        }

        tx.set(newClaimRef, {
          uid,
          username: newUsername,
          createdAt: serverTimestamp(),
        });
        tx.update(userRef, {
          username: newUsername,
          updatedAt: serverTimestamp(),
        });
      });
    } catch (error) {
      if (error instanceof Error && (error.message.includes('USERNAME_TAKEN') || error.message.includes('already'))) {
        throw new Error(error.message.replace(/^USERNAME_TAKEN:\s*/i, ''));
      }
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }

    // Cascade username updates across authored references in bounded batches
    const updatedReferences: Record<string, number> = {
      posts: 0,
      reposts: 0,
      stories: 0,
      followRequests: 0,
      notifications: 0,
      comments: 0,
    };

    const commitUpdates = async (ops: Array<{ ref: DocumentReference<DocumentData>; data: Record<string, unknown> }>) => {
      for (let i = 0; i < ops.length; i += 250) {
        const chunk = ops.slice(i, i + 250);
        const batch = writeBatch(db);
        chunk.forEach((op) => batch.update(op.ref, op.data));
        await batch.commit();
      }
    };

    try {
      const postsSnap = await getDocs(query(collection(db, 'posts'), where('authorId', '==', uid), limit(100)));
      const postOps = postsSnap.docs.map((d) => ({
        ref: d.ref,
        data: { authorUsername: newUsername, updatedAt: serverTimestamp() },
      }));
      if (postOps.length > 0) {
        await commitUpdates(postOps);
        updatedReferences.posts = postOps.length;
      }
    } catch {
      // Non-fatal cascade
    }

    try {
      const repostsSnap = await getDocs(query(collection(db, 'reposts'), where('userId', '==', uid), limit(100)));
      const repostOps: Array<{ ref: DocumentReference<DocumentData>; data: Record<string, unknown> }> = [];
      for (const d of repostsSnap.docs) {
        repostOps.push({ ref: d.ref, data: { repostedByUsername: newUsername } });
        const postId = String((d.data() as Record<string, unknown>).postId || '');
        if (postId) {
          repostOps.push({
            ref: doc(db, 'posts', postId, 'reposts', uid),
            data: { repostedByUsername: newUsername },
          });
        }
      }
      if (repostOps.length > 0) {
        await commitUpdates(repostOps).catch(() => {});
        updatedReferences.reposts = repostsSnap.docs.length;
      }
    } catch {
      // Non-fatal cascade
    }

    try {
      const storiesSnap = await getDocs(query(collection(db, 'stories'), where('authorId', '==', uid), limit(50)));
      const storyOps = storiesSnap.docs.map((d) => ({
        ref: d.ref,
        data: { authorUsername: newUsername },
      }));
      if (storyOps.length > 0) {
        await commitUpdates(storyOps);
        updatedReferences.stories = storyOps.length;
      }
    } catch {
      // Non-fatal cascade
    }

    try {
      const reqsSnap = await getDocs(query(collection(db, 'followRequests'), where('fromId', '==', uid), limit(100)));
      const reqOps = reqsSnap.docs.map((d) => ({
        ref: d.ref,
        data: { fromUsername: newUsername, updatedAt: serverTimestamp() },
      }));
      if (reqOps.length > 0) {
        await commitUpdates(reqOps);
        updatedReferences.followRequests = reqOps.length;
      }
    } catch {
      // Non-fatal cascade
    }

    try {
      const notifsSnap = await getDocs(query(collection(db, 'notifications'), where('actorId', '==', uid), limit(100)));
      const notifOps = notifsSnap.docs.map((d) => ({
        ref: d.ref,
        data: { actorUsername: newUsername },
      }));
      if (notifOps.length > 0) {
        await commitUpdates(notifOps);
        updatedReferences.notifications = notifOps.length;
      }
    } catch {
      // Non-fatal cascade
    }

    // Best-effort update of authored comments across recent posts (avoids needing collection-group index)
    try {
      const recentPosts = await getDocs(query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(40)));
      const commentOps: Array<{ ref: DocumentReference<DocumentData>; data: Record<string, unknown> }> = [];
      await Promise.all(
        recentPosts.docs.map(async (pDoc) => {
          try {
            const cSnap = await getDocs(
              query(collection(db, 'posts', pDoc.id, 'comments'), where('authorId', '==', uid), limit(50))
            );
            cSnap.forEach((cDoc) => {
              commentOps.push({ ref: cDoc.ref, data: { authorUsername: newUsername } });
            });
          } catch {
            // Skip inaccessible post comments
          }
        })
      );
      if (commentOps.length > 0) {
        await commitUpdates(commentOps);
        updatedReferences.comments = commentOps.length;
      }
    } catch {
      // Non-fatal cascade
    }

    userCache.delete(uid);
    const refreshed = await firestoreAdapter.getCurrentUserProfile(uid);
    if (!refreshed) {
      throw new Error('Username updated, please refresh your profile.');
    }
    return { user: refreshed, updatedReferences };
  },

  async uploadAvatar(uid, file, onProgress, options) {
    const uploaded = await uploadUserMedia({
      uid,
      file,
      category: 'profile',
      cloudinaryCategory: 'profile',
      relatedId: uid,
      prefix: 'avatar',
      expectedKind: 'image',
      onProgress,
      signal: options?.signal,
    });
    const uploadedUrl = safeUrlOrEmpty(uploaded.url);
    const uploadedPublicId = uploaded.publicId || '';
    try {
      const ref = doc(db, 'users', uid);
      const prevSnap = await getDoc(ref);
      const prevData = prevSnap.data() || {};
      const prevUrl = typeof prevData.avatarUrl === 'string' ? (prevData.avatarUrl as string) : '';
      const prevPublicId = typeof prevData.avatarPublicId === 'string' ? (prevData.avatarPublicId as string) : '';

      const updateData: Record<string, unknown> = {
        avatarUrl: uploadedUrl,
        avatarPublicId: uploadedPublicId,
        updatedAt: serverTimestamp(),
      };
      await updateDoc(ref, updateData);
      void recordMediaAssetSafe(uid, uploaded, uid, 'profile');

      // Only delete previous image AFTER replacement upload and Firestore update both succeed.
      if ((prevUrl && prevUrl !== uploadedUrl) || (prevPublicId && prevPublicId !== uploadedPublicId)) {
        await deleteMediaAssetSafe({
          uid,
          pathOrUrl: prevUrl,
          publicId: prevPublicId || undefined,
          resourceType: 'image',
        });
      }

      const [updated, privSnap] = await Promise.all([
        getDoc(ref),
        getDoc(doc(db, 'userPrivate', uid)).catch(() => null),
      ]);
      let mapped = mapUserDoc((updated.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, stripPublicPrivateTraits(mapped));
      if (privSnap && privSnap.exists()) {
        mapped = attachPrivateFieldsForOwner(mapped, privSnap.data() as Record<string, unknown>);
      }
      return mapped;
    } catch (error) {
      // Roll back orphaned newly-uploaded file if Firestore rejected the update.
      void deleteMediaAssetSafe({
        uid,
        pathOrUrl: uploaded.storagePath || uploadedUrl,
        publicId: uploadedPublicId || undefined,
        resourceType: 'image',
      });
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  },

  async removeAvatar(uid) {
    try {
      const ref = doc(db, 'users', uid);
      const prevSnap = await getDoc(ref);
      const prevData = prevSnap.data() || {};
      const prevUrl = typeof prevData.avatarUrl === 'string' ? (prevData.avatarUrl as string) : '';
      const prevPublicId = typeof prevData.avatarPublicId === 'string' ? (prevData.avatarPublicId as string) : '';

      await updateDoc(ref, {
        avatarUrl: '',
        avatarPublicId: '',
        updatedAt: serverTimestamp(),
      });

      if (prevUrl || prevPublicId) {
        await deleteMediaAssetSafe({
          uid,
          pathOrUrl: prevUrl,
          publicId: prevPublicId || undefined,
          resourceType: 'image',
        });
      }

      const [updated, privSnap] = await Promise.all([
        getDoc(ref),
        getDoc(doc(db, 'userPrivate', uid)).catch(() => null),
      ]);
      let mapped = mapUserDoc((updated.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, stripPublicPrivateTraits(mapped));
      if (privSnap && privSnap.exists()) {
        mapped = attachPrivateFieldsForOwner(mapped, privSnap.data() as Record<string, unknown>);
      }
      return mapped;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  },

  async uploadCoverImage(uid, file, onProgress, options) {
    const uploaded = await uploadUserMedia({
      uid,
      file,
      category: 'profile',
      cloudinaryCategory: 'cover',
      relatedId: uid,
      prefix: 'cover',
      expectedKind: 'image',
      onProgress,
      signal: options?.signal,
    });
    const uploadedUrl = safeUrlOrEmpty(uploaded.url);
    const uploadedPublicId = uploaded.publicId || '';
    try {
      const ref = doc(db, 'users', uid);
      const prevSnap = await getDoc(ref);
      const prevData = prevSnap.data() || {};
      const prevUrl = typeof prevData.coverImageUrl === 'string' ? (prevData.coverImageUrl as string) : '';
      const prevPublicId = typeof prevData.coverPublicId === 'string' ? (prevData.coverPublicId as string) : '';

      await updateDoc(ref, {
        coverImageUrl: uploadedUrl,
        coverPublicId: uploadedPublicId,
        updatedAt: serverTimestamp(),
      });
      void recordMediaAssetSafe(uid, uploaded, uid, 'cover');

      // Only delete previous cover image AFTER replacement upload and Firestore update both succeed.
      if ((prevUrl && prevUrl !== uploadedUrl) || (prevPublicId && prevPublicId !== uploadedPublicId)) {
        await deleteMediaAssetSafe({
          uid,
          pathOrUrl: prevUrl,
          publicId: prevPublicId || undefined,
          resourceType: 'image',
        });
      }

      const [updated, privSnap] = await Promise.all([
        getDoc(ref),
        getDoc(doc(db, 'userPrivate', uid)).catch(() => null),
      ]);
      let mapped = mapUserDoc((updated.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, stripPublicPrivateTraits(mapped));
      if (privSnap && privSnap.exists()) {
        mapped = attachPrivateFieldsForOwner(mapped, privSnap.data() as Record<string, unknown>);
      }
      return mapped;
    } catch (error) {
      void deleteMediaAssetSafe({
        uid,
        pathOrUrl: uploaded.storagePath || uploadedUrl,
        publicId: uploadedPublicId || undefined,
        resourceType: 'image',
      });
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  },

  async removeCoverImage(uid) {
    try {
      const ref = doc(db, 'users', uid);
      const prevSnap = await getDoc(ref);
      const prevData = prevSnap.data() || {};
      const prevUrl = typeof prevData.coverImageUrl === 'string' ? (prevData.coverImageUrl as string) : '';
      const prevPublicId = typeof prevData.coverPublicId === 'string' ? (prevData.coverPublicId as string) : '';

      await updateDoc(ref, {
        coverImageUrl: '',
        coverPublicId: '',
        updatedAt: serverTimestamp(),
      });

      if (prevUrl || prevPublicId) {
        await deleteMediaAssetSafe({
          uid,
          pathOrUrl: prevUrl,
          publicId: prevPublicId || undefined,
          resourceType: 'image',
        });
      }

      const [updated, privSnap] = await Promise.all([
        getDoc(ref),
        getDoc(doc(db, 'userPrivate', uid)).catch(() => null),
      ]);
      let mapped = mapUserDoc((updated.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, stripPublicPrivateTraits(mapped));
      if (privSnap && privSnap.exists()) {
        mapped = attachPrivateFieldsForOwner(mapped, privSnap.data() as Record<string, unknown>);
      }
      return mapped;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  },

  async toggleFollow(actor, targetId, targetIsPrivate = false) {
    if (actor.id === targetId) throw new Error('You cannot follow yourself.');
    const edgeId = `${actor.id}_${targetId}`;
    const edgeRef = doc(db, 'followers', edgeId);
    const reqRef = doc(db, 'followRequests', edgeId);
    const targetRef = doc(db, 'users', targetId);
    const selfRef = doc(db, 'users', actor.id);

    try {
      const [edgeSnap, reqSnap, targetSnap, blockState] = await Promise.all([
        getDoc(edgeRef),
        getDoc(reqRef),
        getDoc(targetRef),
        checkBlockedPair(actor.id, targetId),
      ]);
      if (!targetSnap.exists()) {
        throw new Error('This account no longer exists.');
      }

      // Unfollow if already following (also clean up any prior accepted followRequest doc so re-requesting works!)
      if (edgeSnap.exists()) {
        const batch = writeBatch(db);
        batch.delete(edgeRef);
        if (reqSnap.exists()) {
          batch.delete(reqRef);
        }
        batch.update(targetRef, { followersCount: increment(-1), updatedAt: serverTimestamp() });
        batch.update(selfRef, { followingCount: increment(-1), updatedAt: serverTimestamp() });
        await batch.commit();
        userCache.delete(actor.id);
        userCache.delete(targetId);
        void deleteNotificationsByPairAndType({
          actorId: actor.id,
          recipientId: targetId,
          type: 'follow_request',
        });
        const refreshed = await getDoc(targetRef);
        const count = Number((refreshed.data() as Record<string, unknown> | undefined)?.followersCount || 0);
        return { isFollowing: false, followersCount: Math.max(0, count), requestStatus: 'none' };
      }

      // Cancel pending follow request if one exists
      if (reqSnap.exists() && (reqSnap.data() as Record<string, unknown>).status === 'pending') {
        await deleteDoc(reqRef);
        void deleteNotificationsByPairAndType({
          actorId: actor.id,
          recipientId: targetId,
          type: 'follow_request',
        });
        const count = Number((targetSnap.data() as Record<string, unknown> | undefined)?.followersCount || 0);
        return { isFollowing: false, followersCount: Math.max(0, count), requestStatus: 'none' };
      }

      if (blockState.isBlockedByMe) {
        throw new Error('Unblock this user before following them.');
      }
      if (blockState.hasBlockedMe) {
        throw new Error('You cannot follow this user.');
      }

      const targetPrivate = Boolean(
        (targetSnap.data() as Record<string, unknown>).isPrivate ?? targetIsPrivate
      );

      // Private account: create follow request instead of direct follow
      if (targetPrivate) {
        // Delete any stale non-pending request doc so setDoc is evaluated as `create` in Firestore Rules.
        if (reqSnap.exists()) {
          await deleteDoc(reqRef);
        }
        await setDoc(reqRef, {
          fromId: actor.id,
          toId: targetId,
          fromUsername: sanitizeUsernameCandidate(actor.username),
          fromDisplayName: (actor.displayName || 'Member').slice(0, LIMITS.displayNameMax),
          fromAvatarUrl: safeUrlOrEmpty(actor.avatarUrl),
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await createNotificationSafe({
          recipientId: targetId,
          actor,
          type: 'follow_request',
          messagePreview: 'requested to follow you',
        });
        const count = Number((targetSnap.data() as Record<string, unknown> | undefined)?.followersCount || 0);
        return { isFollowing: false, followersCount: Math.max(0, count), requestStatus: 'pending' };
      }

      // Public account: direct atomic follow
      const batch = writeBatch(db);
      batch.set(edgeRef, {
        followerId: actor.id,
        followingId: targetId,
        createdAt: serverTimestamp(),
      });
      batch.update(targetRef, { followersCount: increment(1), updatedAt: serverTimestamp() });
      batch.update(selfRef, { followingCount: increment(1), updatedAt: serverTimestamp() });
      await batch.commit();
      userCache.delete(actor.id);
      userCache.delete(targetId);

      await createNotificationSafe({
        recipientId: targetId,
        actor,
        type: 'follow',
        messagePreview: 'started following you',
      });

      const refreshed = await getDoc(targetRef);
      const count = Number((refreshed.data() as Record<string, unknown> | undefined)?.followersCount || 0);
      return { isFollowing: true, followersCount: Math.max(0, count), requestStatus: 'none' };
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Unblock this user') ||
          error.message.includes('cannot follow') ||
          error.message.includes('no longer exists'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `followers/${edgeId}`);
    }
  },

  async getFollowers(userId) {
    try {
      const q = query(collection(db, 'followers'), where('followingId', '==', userId), limit(100));
      const snap = await getDocs(q);
      const ids = snap.docs.map((d) => String((d.data() as Record<string, unknown>).followerId || '')).filter(Boolean);
      const profiles = await Promise.all(ids.map((id) => fetchUserById(id)));
      return profiles.filter((p): p is UserProfile => Boolean(p));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'followers');
    }
  },

  async getFollowing(userId) {
    try {
      const q = query(collection(db, 'followers'), where('followerId', '==', userId), limit(100));
      const snap = await getDocs(q);
      const ids = snap.docs.map((d) => String((d.data() as Record<string, unknown>).followingId || '')).filter(Boolean);
      const profiles = await Promise.all(ids.map((id) => fetchUserById(id)));
      return profiles.filter((p): p is UserProfile => Boolean(p));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'followers');
    }
  },

  async getFollowRequests(userId) {
    try {
      const q = query(collection(db, 'followRequests'), where('toId', '==', userId), limit(50));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            fromId: String(data.fromId || ''),
            toId: String(data.toId || ''),
            fromUsername: String(data.fromUsername || 'member'),
            fromDisplayName: String(data.fromDisplayName || 'Member'),
            fromAvatarUrl: safeUrlOrEmpty(typeof data.fromAvatarUrl === 'string' ? data.fromAvatarUrl : ''),
            status: (['pending', 'accepted', 'rejected'].includes(String(data.status)) ? data.status : 'pending') as FollowRequestItem['status'],
            createdAt: toIso(data.createdAt),
          };
        })
        .filter((r) => r.status === 'pending')
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'followRequests');
    }
  },

  subscribeToFollowRelationship(viewerId, targetId, onChange) {
    const edgeId = `${viewerId}_${targetId}`;
    let isFollowing = false;
    let requestPending = false;
    let hasEdgeInit = false;
    let hasReqInit = false;

    const emit = () => {
      if (!hasEdgeInit && !hasReqInit) return;
      onChange({
        isFollowing,
        followRequestStatus: !isFollowing && requestPending ? 'pending' : 'none',
      });
    };

    const unsubEdge = onSnapshot(
      doc(db, 'followers', edgeId),
      (snap) => {
        hasEdgeInit = true;
        isFollowing = snap.exists();
        emit();
      },
      () => {
        hasEdgeInit = true;
        emit();
      }
    );

    const unsubReq = onSnapshot(
      doc(db, 'followRequests', edgeId),
      (snap) => {
        hasReqInit = true;
        requestPending = snap.exists() && (snap.data() as Record<string, unknown>).status === 'pending';
        emit();
      },
      () => {
        hasReqInit = true;
        emit();
      }
    );

    return () => {
      unsubEdge();
      unsubReq();
    };
  },

  subscribeToMyFollowState(viewerId, onChange) {
    if (!viewerId) return () => {};
    let hub = sharedFollowHubs.get(viewerId);

    if (!hub) {
      const createdHub: SharedFollowHub = {
        listeners: new Set(),
        followingIds: new Set<string>(),
        pendingRequestIds: new Set<string>(),
        hasSnapshot: false,
        unsubFollowing: () => {},
        unsubPending: () => {},
      };

      const emitAll = () => {
        createdHub.hasSnapshot = true;
        const followingCopy = new Set(createdHub.followingIds);
        const pendingCopy = new Set(createdHub.pendingRequestIds);
        createdHub.listeners.forEach((cb) => {
          cb({
            followingIds: new Set(followingCopy),
            pendingRequestIds: new Set(pendingCopy),
          });
        });
      };

      createdHub.unsubFollowing = onSnapshot(
        query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(200)),
        (snap) => {
          createdHub.followingIds.clear();
          snap.docs.forEach((d) => {
            const id = String((d.data() as Record<string, unknown>).followingId || '');
            if (id) createdHub.followingIds.add(id);
          });
          emitAll();
        },
        () => {
          emitAll();
        }
      );

      createdHub.unsubPending = onSnapshot(
        query(collection(db, 'followRequests'), where('fromId', '==', viewerId), limit(100)),
        (snap) => {
          createdHub.pendingRequestIds.clear();
          snap.docs.forEach((d) => {
            const data = d.data() as Record<string, unknown>;
            if (data.status === 'pending') {
              const toId = String(data.toId || '');
              if (toId) createdHub.pendingRequestIds.add(toId);
            }
          });
          emitAll();
        },
        () => {
          emitAll();
        }
      );

      hub = createdHub;
      sharedFollowHubs.set(viewerId, createdHub);
    }

    hub.listeners.add(onChange);
    if (hub.hasSnapshot) {
      onChange({
        followingIds: new Set(hub.followingIds),
        pendingRequestIds: new Set(hub.pendingRequestIds),
      });
    }

    return () => {
      const current = sharedFollowHubs.get(viewerId);
      if (!current) return;
      current.listeners.delete(onChange);
      if (current.listeners.size === 0) {
        current.unsubFollowing();
        current.unsubPending();
        sharedFollowHubs.delete(viewerId);
      }
    };
  },

  subscribeToUserProfileCounts(userId, onChange) {
    return onSnapshot(
      doc(db, 'users', userId),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, unknown>;
        onChange({
          followersCount: Math.max(0, Number(data.followersCount || 0)),
          followingCount: Math.max(0, Number(data.followingCount || 0)),
          postsCount: Math.max(0, Number(data.postsCount || 0)),
        });
      },
      () => {
        // Non-blocking live count listener
      }
    );
  },

  subscribeToFollowRequests(userId, onChange) {
    const q = query(collection(db, 'followRequests'), where('toId', '==', userId), limit(50));
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs
          .map((d) => {
            const data = d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>;
            return {
              id: d.id,
              fromId: String(data.fromId || ''),
              toId: String(data.toId || ''),
              fromUsername: String(data.fromUsername || 'member'),
              fromDisplayName: String(data.fromDisplayName || 'Member'),
              fromAvatarUrl: safeUrlOrEmpty(typeof data.fromAvatarUrl === 'string' ? data.fromAvatarUrl : ''),
              status: (['pending', 'accepted', 'rejected'].includes(String(data.status)) ? data.status : 'pending') as FollowRequestItem['status'],
              createdAt: toIso(data.createdAt),
            };
          })
          .filter((r) => r.status === 'pending')
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        onChange(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'followRequests');
      }
    );
  },

  async getOutgoingFollowRequests(userId) {
    try {
      const q = query(collection(db, 'followRequests'), where('fromId', '==', userId), limit(50));
      const snap = await getDocs(q);
      const pending = snap.docs
        .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
        .filter((row) => row.data.status === 'pending');

      const hydrated = await Promise.all(
        pending.map(async ({ id, data }) => {
          const toId = String(data.toId || '');
          const peer = toId ? await fetchUserById(toId) : null;
          return {
            id,
            fromId: String(data.fromId || ''),
            toId,
            fromUsername: String(data.fromUsername || 'member'),
            fromDisplayName: String(data.fromDisplayName || 'Member'),
            fromAvatarUrl: safeUrlOrEmpty(typeof data.fromAvatarUrl === 'string' ? data.fromAvatarUrl : ''),
            toUsername: peer?.username || 'member',
            toDisplayName: peer?.displayName || 'Member',
            toAvatarUrl: peer?.avatarUrl || '',
            status: 'pending' as const,
            createdAt: toIso(data.createdAt),
          };
        })
      );
      return hydrated.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'followRequests');
    }
  },

  subscribeToOutgoingFollowRequests(userId, onChange) {
    const q = query(collection(db, 'followRequests'), where('fromId', '==', userId), limit(50));
    let active = true;
    const unsub = onSnapshot(
      q,
      async (snap) => {
        const pending = snap.docs
          .map((d) => ({ id: d.id, data: d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown> }))
          .filter((row) => row.data.status === 'pending');

        const hydrated = await Promise.all(
          pending.map(async ({ id, data }) => {
            const toId = String(data.toId || '');
            const peer = toId ? await fetchUserById(toId) : null;
            return {
              id,
              fromId: String(data.fromId || ''),
              toId,
              fromUsername: String(data.fromUsername || 'member'),
              fromDisplayName: String(data.fromDisplayName || 'Member'),
              fromAvatarUrl: safeUrlOrEmpty(typeof data.fromAvatarUrl === 'string' ? data.fromAvatarUrl : ''),
              toUsername: peer?.username || 'member',
              toDisplayName: peer?.displayName || 'Member',
              toAvatarUrl: peer?.avatarUrl || '',
              status: 'pending' as const,
              createdAt: toIso(data.createdAt),
            };
          })
        );
        if (active) {
          onChange(hydrated.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'followRequests');
      }
    );
    return () => {
      active = false;
      unsub();
    };
  },

  async cancelFollowRequest(fromId, toId) {
    const reqId = `${fromId}_${toId}`;
    try {
      await deleteDoc(doc(db, 'followRequests', reqId));
      void deleteNotificationsByPairAndType({
        actorId: fromId,
        recipientId: toId,
        type: 'follow_request',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `followRequests/${reqId}`);
    }
  },

  async respondToFollowRequest(recipient, requesterId, action) {
    const reqId = `${requesterId}_${recipient.id}`;
    const reqRef = doc(db, 'followRequests', reqId);
    const edgeRef = doc(db, 'followers', reqId);
    const recipientRef = doc(db, 'users', recipient.id);
    const requesterRef = doc(db, 'users', requesterId);
    try {
      if (action === 'reject') {
        await runTransaction(db, async (tx) => {
          const reqSnap = await tx.get(reqRef);
          if (!reqSnap.exists()) {
            throw new Error('Follow request is no longer pending.');
          }
          const reqData = reqSnap.data() as Record<string, unknown>;
          if (reqData.toId !== recipient.id || reqData.fromId !== requesterId) {
            throw new Error('You can only reject follow requests sent to your account.');
          }
          if (String(reqData.status || '') !== 'pending') {
            throw new Error('This follow request has already been handled.');
          }
          tx.delete(reqRef);
        });
        void deleteNotificationsByPairAndType({
          actorId: requesterId,
          recipientId: recipient.id,
          type: 'follow_request',
        });
        return;
      }

      const blockState = await checkBlockedPair(recipient.id, requesterId);
      if (blockState.isBlockedByMe || blockState.hasBlockedMe) {
        await deleteDoc(reqRef).catch(() => {});
        throw new Error('Cannot accept a follow request while a block is active.');
      }

      let createdEdge = false;
      await runTransaction(db, async (tx) => {
        const [reqSnap, edgeSnap, recipientSnap, requesterSnap] = await Promise.all([
          tx.get(reqRef),
          tx.get(edgeRef),
          tx.get(recipientRef),
          tx.get(requesterRef),
        ]);
        if (!reqSnap.exists()) {
          throw new Error('Follow request is no longer pending.');
        }
        const reqData = reqSnap.data() as Record<string, unknown>;
        if (reqData.toId !== recipient.id || reqData.fromId !== requesterId) {
          throw new Error('You can only accept follow requests sent to your account.');
        }
        const status = String(reqData.status || '');
        if (status !== 'pending') {
          throw new Error('This follow request has already been handled.');
        }
        if (!recipientSnap.exists() || !requesterSnap.exists()) {
          throw new Error('One of the accounts involved no longer exists.');
        }
        // Idempotent guard: never duplicate edge or double-increment counts on rapid clicks
        if (edgeSnap.exists()) {
          tx.update(reqRef, { status: 'accepted', updatedAt: serverTimestamp() });
          return;
        }
        tx.update(reqRef, { status: 'accepted', updatedAt: serverTimestamp() });
        tx.set(edgeRef, {
          followerId: requesterId,
          followingId: recipient.id,
          createdAt: serverTimestamp(),
        });
        tx.update(recipientRef, {
          followersCount: increment(1),
          updatedAt: serverTimestamp(),
        });
        tx.update(requesterRef, {
          followingCount: increment(1),
          updatedAt: serverTimestamp(),
        });
        createdEdge = true;
      });

      userCache.delete(recipient.id);
      userCache.delete(requesterId);

      // Clean up stale incoming follow_request notification now that it is accepted
      void deleteNotificationsByPairAndType({
        actorId: requesterId,
        recipientId: recipient.id,
        type: 'follow_request',
      });

      if (createdEdge) {
        await createNotificationSafe({
          recipientId: requesterId,
          actor: recipient,
          type: 'follow_accepted',
          messagePreview: 'accepted your follow request',
        });
      }
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('no longer pending') ||
          error.message.includes('already been handled') ||
          error.message.includes('block is active') ||
          error.message.includes('only accept follow requests') ||
          error.message.includes('only reject follow requests') ||
          error.message.includes('no longer exists'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `followRequests/${reqId}`);
    }
  },

  async removeFollower(selfId, followerId) {
    const edgeId = `${followerId}_${selfId}`;
    const edgeRef = doc(db, 'followers', edgeId);
    const selfRef = doc(db, 'users', selfId);
    try {
      const batch = writeBatch(db);
      batch.delete(edgeRef);
      batch.update(selfRef, { followersCount: increment(-1), updatedAt: serverTimestamp() });
      await batch.commit();
      const refreshed = await getDoc(selfRef);
      return Math.max(0, Number((refreshed.data() as Record<string, unknown> | undefined)?.followersCount || 0));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `followers/${edgeId}`);
    }
  },

  async blockUser(blockerId, blockedId) {
    if (blockerId === blockedId) return;
    const blockId = `${blockerId}_${blockedId}`;
    try {
      await setDoc(doc(db, 'blocks', blockId), {
        blockerId,
        blockedId,
        createdAt: serverTimestamp(),
      });

      // Remove BOTH follow directions and pending follow requests in either direction.
      const myFollowRef = doc(db, 'followers', `${blockerId}_${blockedId}`);
      const theirFollowRef = doc(db, 'followers', `${blockedId}_${blockerId}`);
      const myReqRef = doc(db, 'followRequests', `${blockerId}_${blockedId}`);
      const theirReqRef = doc(db, 'followRequests', `${blockedId}_${blockerId}`);

      const [myFollowSnap, theirFollowSnap, myReqSnap, theirReqSnap] = await Promise.all([
        getDoc(myFollowRef).catch(() => null),
        getDoc(theirFollowRef).catch(() => null),
        getDoc(myReqRef).catch(() => null),
        getDoc(theirReqRef).catch(() => null),
      ]);

      const batch = writeBatch(db);
      let ops = 0;

      if (myFollowSnap && myFollowSnap.exists()) {
        batch.delete(myFollowRef);
        batch.update(doc(db, 'users', blockerId), { followingCount: increment(-1), updatedAt: serverTimestamp() });
        batch.update(doc(db, 'users', blockedId), { followersCount: increment(-1), updatedAt: serverTimestamp() });
        ops += 3;
      }

      if (theirFollowSnap && theirFollowSnap.exists()) {
        batch.delete(theirFollowRef);
        batch.update(doc(db, 'users', blockerId), { followersCount: increment(-1), updatedAt: serverTimestamp() });
        batch.update(doc(db, 'users', blockedId), { followingCount: increment(-1), updatedAt: serverTimestamp() });
        ops += 3;
      }

      if (myReqSnap && myReqSnap.exists()) {
        batch.delete(myReqRef);
        ops += 1;
      }

      if (theirReqSnap && theirReqSnap.exists()) {
        batch.delete(theirReqRef);
        ops += 1;
      }

      if (ops > 0) {
        await batch.commit();
      }
      userCache.delete(blockerId);
      userCache.delete(blockedId);
      invalidateRecommendationCache(blockerId);
      invalidateRecommendationCache(blockedId);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `blocks/${blockId}`);
    }
  },

  async unblockUser(blockerId, blockedId) {
    const blockId = `${blockerId}_${blockedId}`;
    try {
      await deleteDoc(doc(db, 'blocks', blockId));
      userCache.delete(blockerId);
      userCache.delete(blockedId);
      invalidateRecommendationCache(blockerId);
      invalidateRecommendationCache(blockedId);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `blocks/${blockId}`);
    }
  },

  async getBlockedUserIds(userId) {
    try {
      const [outgoing, incoming] = await Promise.all([
        getDocs(query(collection(db, 'blocks'), where('blockerId', '==', userId), limit(100))).catch(() => null),
        getDocs(query(collection(db, 'blocks'), where('blockedId', '==', userId), limit(100))).catch(() => null),
      ]);
      const ids = new Set<string>();
      outgoing?.forEach((d) => {
        const id = String((d.data() as Record<string, unknown>).blockedId || '');
        if (id) ids.add(id);
      });
      incoming?.forEach((d) => {
        const id = String((d.data() as Record<string, unknown>).blockerId || '');
        if (id) ids.add(id);
      });
      return Array.from(ids);
    } catch {
      return [];
    }
  },

  async isBlockedBetween(uidA, uidB) {
    return checkBlockedPair(uidA, uidB);
  },

  subscribeToBlockState(uid, peerId, onChange) {
    let isBlockedByMe = false;
    let hasBlockedMe = false;
    const emit = () => onChange({ isBlockedByMe, hasBlockedMe });
    const unsub1 = onSnapshot(
      doc(db, 'blocks', `${uid}_${peerId}`),
      (snap) => {
        isBlockedByMe = snap.exists();
        emit();
      },
      () => {}
    );
    const unsub2 = onSnapshot(
      doc(db, 'blocks', `${peerId}_${uid}`),
      (snap) => {
        hasBlockedMe = snap.exists();
        emit();
      },
      () => {}
    );
    return () => {
      unsub1();
      unsub2();
    };
  },

  async submitReport({ reporterId, targetType, targetId, reason, details = '' }) {
    const reportId = makeId('rpt');
    try {
      await setDoc(doc(db, 'reports', reportId), {
        reporterId,
        targetType,
        targetId,
        reason: reason.trim().slice(0, 80) || 'Inappropriate content',
        details: details.trim().slice(0, 500),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `reports/${reportId}`);
    }
  },

  async getStories(viewerId) {
    try {
      const q = query(collection(db, 'stories'), orderBy('createdAt', 'desc'), limit(40));
      const snap = await getDocs(q);
      const now = Date.now();
      const blockedSet = new Set<string>(viewerId ? await this.getBlockedUserIds!(viewerId) : []);

      const activeStories = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          const expiresAt = toIso(data.expiresAt);
          const authorId = typeof data.authorId === 'string' ? data.authorId : '';
          const mediaType: StoryItem['mediaType'] =
            data.mediaType === 'video' ? 'video' : data.mediaType === 'image' ? 'image' : 'none';
          const thumbnailUrl = safeUrlOrEmpty(typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : '');
          const durationSec =
            typeof data.durationSec === 'number' && Number.isFinite(data.durationSec) && data.durationSec >= 0
              ? data.durationSec
              : undefined;
          const storagePath = typeof data.storagePath === 'string' ? data.storagePath : undefined;
          return {
            id: d.id,
            author: {
              id: authorId,
              username: typeof data.authorUsername === 'string' ? data.authorUsername : 'member',
              displayName: typeof data.authorDisplayName === 'string' ? data.authorDisplayName : 'Member',
              bio: '',
              location: '',
              interests: [],
              avatarUrl: safeUrlOrEmpty(typeof data.authorAvatarUrl === 'string' ? data.authorAvatarUrl : ''),
              followersCount: 0,
              followingCount: 0,
              postsCount: 0,
              isOnline: false,
              lastSeen: toIso(data.createdAt),
              createdAt: toIso(data.createdAt),
            },
            text: typeof data.text === 'string' ? data.text : '',
            mediaUrl: safeUrlOrEmpty(typeof data.mediaUrl === 'string' ? data.mediaUrl : ''),
            mediaType,
            thumbnailUrl: thumbnailUrl || undefined,
            durationSec,
            storagePath,
            bgGradient: typeof data.bgGradient === 'string' ? data.bgGradient : 'from-[#0A84FF] to-[#5E5CE6]',
            audience: data.audience === 'close_friends' ? 'close_friends' : 'everyone',
            createdAt: toIso(data.createdAt),
            expiresAt,
          } as StoryItem;
        })
        .filter((s) => Date.parse(s.expiresAt) > now && (!s.author || !blockedSet.has(s.author.id)));

      const visibleStories: StoryItem[] = [];
      if (viewerId && activeStories.length > 0) {
        const cfCheckCache = new Map<string, boolean>();
        await Promise.all(
          activeStories.map(async (story) => {
            try {
              const authorId = story.author?.id || '';
              if (story.audience === 'close_friends' && authorId && authorId !== viewerId) {
                let isCF = cfCheckCache.get(authorId);
                if (isCF === undefined) {
                  const cfSnap = await getDoc(doc(db, 'users', authorId, 'closeFriends', viewerId)).catch(() => null);
                  isCF = Boolean(cfSnap && cfSnap.exists());
                  cfCheckCache.set(authorId, isCF);
                }
                if (!isCF) return;
              }

              if (authorId === viewerId) {
                const countSnap = await getCountFromServer(collection(db, 'stories', story.id, 'views'));
                story.viewsCount = countSnap.data().count;
                story.hasViewed = true;
              } else {
                const [viewSnap, reactSnap] = await Promise.all([
                  getDoc(doc(db, 'stories', story.id, 'views', viewerId)).catch(() => null),
                  getDoc(doc(db, 'stories', story.id, 'reactions', viewerId)).catch(() => null),
                ]);
                story.hasViewed = Boolean(viewSnap && viewSnap.exists());
                if (reactSnap && reactSnap.exists()) {
                  const rData = reactSnap.data() as Record<string, unknown>;
                  if (typeof rData.emoji === 'string') story.myReaction = rData.emoji;
                }
              }
              visibleStories.push(story);
            } catch {
              story.hasViewed = false;
              visibleStories.push(story);
            }
          })
        );
        return visibleStories.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      }

      return activeStories.filter((s) => s.audience !== 'close_friends');
    } catch {
      return [];
    }
  },

  async createStory(author, { text, bgGradient, audience = 'everyone', mediaFile, onProgress, signal }) {
    const trimmed = text.trim().slice(0, 240);
    let mediaUrl = '';
    let mediaType: 'none' | 'image' | 'video' = 'none';
    let thumbnailUrl = '';
    let durationSec: number | undefined;
    let storagePath = '';
    const uploadedTargets: Array<{ pathOrUrl?: string; publicId?: string; resourceType?: 'image' | 'video' | 'raw' }> = [];
    const uploadedRecords: UploadMediaResult[] = [];
    const storyId = makeId('sty');

    try {
      if (mediaFile) {
        const isVideo = mediaFile.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(mediaFile.name);
        if (isVideo) {
          onProgress?.(4);
          const meta = await extractVideoMetadata(mediaFile);
          durationSec = meta.durationSec > 0 ? Math.min(180, meta.durationSec) : undefined;
          const uploadedVid = await uploadUserMedia({
            uid: author.id,
            file: mediaFile,
            category: 'stories',
            cloudinaryCategory: 'story',
            relatedId: storyId,
            prefix: 'sty',
            expectedKind: 'video',
            onProgress: (p) => onProgress?.(Math.round(p * 0.85)),
            signal,
          });
          mediaUrl = safeUrlOrEmpty(uploadedVid.url);
          mediaType = 'video';
          if (uploadedVid.thumbnailUrl) thumbnailUrl = safeUrlOrEmpty(uploadedVid.thumbnailUrl);
          if (uploadedVid.durationSec && !durationSec) durationSec = Math.min(180, uploadedVid.durationSec);
          uploadedRecords.push(uploadedVid);
          if (uploadedVid.storagePath || uploadedVid.publicId) {
            storagePath = uploadedVid.storagePath || uploadedVid.publicId || '';
            uploadedTargets.push({
              pathOrUrl: uploadedVid.storagePath || uploadedVid.url,
              publicId: uploadedVid.publicId,
              resourceType: 'video',
            });
          }
          if (meta.thumbnailBlob && !thumbnailUrl) {
            try {
              const thumbRes = await uploadUserMedia({
                uid: author.id,
                file: meta.thumbnailBlob,
                fileName: 'story_thumb.jpg',
                contentType: 'image/jpeg',
                category: 'stories',
                cloudinaryCategory: 'thumbnail',
                relatedId: storyId,
                prefix: 'sty_thumb',
                expectedKind: 'image',
                optimizeImage: false,
                onProgress: (p) => onProgress?.(85 + Math.round(p * 0.14)),
                signal,
              });
              thumbnailUrl = safeUrlOrEmpty(thumbRes.url);
              uploadedRecords.push(thumbRes);
              if (thumbRes.storagePath || thumbRes.publicId) {
                uploadedTargets.push({
                  pathOrUrl: thumbRes.storagePath || thumbRes.url,
                  publicId: thumbRes.publicId,
                  resourceType: 'image',
                });
              }
            } catch {
              // Thumbnail upload is optional enhancement
            }
          }
        } else {
          const uploadedImg = await uploadUserMedia({
            uid: author.id,
            file: mediaFile,
            category: 'stories',
            cloudinaryCategory: 'story',
            relatedId: storyId,
            prefix: 'sty',
            expectedKind: 'image',
            onProgress,
            signal,
          });
          mediaUrl = safeUrlOrEmpty(uploadedImg.url);
          mediaType = 'image';
          uploadedRecords.push(uploadedImg);
          if (uploadedImg.storagePath || uploadedImg.publicId) {
            storagePath = uploadedImg.storagePath || uploadedImg.publicId || '';
            uploadedTargets.push({
              pathOrUrl: uploadedImg.storagePath || uploadedImg.url,
              publicId: uploadedImg.publicId,
              resourceType: 'image',
            });
          }
        }
      }

      if (!trimmed && !mediaUrl) {
        throw new Error('Write an update or add a photo or video.');
      }

      const expiresDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const storyDoc: Record<string, unknown> = {
        authorId: author.id,
        authorUsername: sanitizeUsernameCandidate(author.username),
        authorDisplayName: (author.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        authorAvatarUrl: safeUrlOrEmpty(author.avatarUrl),
        text: trimmed,
        mediaUrl,
        mediaType,
        bgGradient: bgGradient.slice(0, 120) || 'from-[#0A84FF] to-[#5E5CE6]',
        audience: audience === 'close_friends' ? 'close_friends' : 'everyone',
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromDate(expiresDate),
      };
      if (thumbnailUrl) storyDoc.thumbnailUrl = thumbnailUrl;
      if (durationSec !== undefined) storyDoc.durationSec = durationSec;
      if (storagePath) storyDoc.storagePath = storagePath;

      await setDoc(doc(db, 'stories', storyId), storyDoc);
      uploadedRecords.forEach((rec) => {
        void recordMediaAssetSafe(author.id, rec, storyId, 'story');
      });

      // Save persistent snapshot to owner's private archive for future Highlights
      const archiveDoc: Record<string, unknown> = {
        storyId,
        text: trimmed,
        mediaUrl,
        mediaType,
        bgGradient: bgGradient.slice(0, 120) || 'from-[#0A84FF] to-[#5E5CE6]',
        createdAt: serverTimestamp(),
      };
      if (thumbnailUrl) archiveDoc.thumbnailUrl = thumbnailUrl;
      if (durationSec !== undefined) archiveDoc.durationSec = durationSec;
      setDoc(doc(db, 'users', author.id, 'storyArchive', storyId), archiveDoc).catch(() => {});

      onProgress?.(100);
      return {
        id: storyId,
        author,
        text: trimmed,
        mediaUrl,
        mediaType,
        thumbnailUrl: thumbnailUrl || undefined,
        durationSec,
        storagePath: storagePath || undefined,
        bgGradient: bgGradient.slice(0, 120),
        audience: audience === 'close_friends' ? 'close_friends' : 'everyone',
        viewsCount: 0,
        hasViewed: true,
        createdAt: new Date().toISOString(),
        expiresAt: expiresDate.toISOString(),
      };
    } catch (error) {
      // Clean up any files uploaded before failure/cancel so no broken stories or orphans remain.
      await Promise.all(
        uploadedTargets.map((t) =>
          deleteMediaAssetSafe({
            uid: author.id,
            pathOrUrl: t.pathOrUrl,
            publicId: t.publicId,
            resourceType: t.resourceType,
          })
        )
      );
      if (error instanceof Error && (error.name === 'MediaOperationError' || error.message.includes('Write an update'))) {
        throw error;
      }
      handleFirestoreError(error, OperationType.CREATE, 'stories');
    }
  },

  async deleteStory(storyId, authorId) {
    try {
      const ref = doc(db, 'stories', storyId);
      const snap = await getDoc(ref).catch(() => null);
      const data = snap?.exists() ? (snap.data() as Record<string, unknown>) : null;
      await deleteDoc(ref);
      const ownerId = authorId || (typeof data?.authorId === 'string' ? data.authorId : '');
      if (ownerId && data) {
        const storedId = typeof data.storagePath === 'string' ? data.storagePath : '';
        await Promise.all([
          deleteMediaAssetSafe({
            uid: ownerId,
            pathOrUrl: storedId || undefined,
            publicId: storedId.startsWith('clicksy/') ? storedId : undefined,
            resourceType: data.mediaType === 'video' ? 'video' : 'image',
          }),
          deleteMediaAssetSafe({
            uid: ownerId,
            pathOrUrl: typeof data.mediaUrl === 'string' ? data.mediaUrl : undefined,
            resourceType: data.mediaType === 'video' ? 'video' : 'image',
          }),
          deleteMediaAssetSafe({
            uid: ownerId,
            pathOrUrl: typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : undefined,
            resourceType: 'image',
          }),
        ]);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `stories/${storyId}`);
    }
  },

  async recordStoryView(storyId, viewer) {
    if (!storyId || !viewer?.id) return;
    try {
      const viewRef = doc(db, 'stories', storyId, 'views', viewer.id);
      const existing = await getDoc(viewRef).catch(() => null);
      if (existing?.exists()) return;
      await setDoc(viewRef, {
        viewerId: viewer.id,
        viewerUsername: sanitizeUsernameCandidate(viewer.username),
        viewerDisplayName: (viewer.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        viewerAvatarUrl: safeUrlOrEmpty(viewer.avatarUrl),
        viewedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal: viewing a story should never break the UI (e.g. author viewing own story)
    }
  },

  async getStoryViewers(storyId) {
    try {
      const snap = await getDocs(
        query(collection(db, 'stories', storyId, 'views'), orderBy('viewedAt', 'desc'), limit(100))
      );
      return snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          viewerId: String(data.viewerId || d.id),
          viewerUsername: String(data.viewerUsername || 'member'),
          viewerDisplayName: String(data.viewerDisplayName || 'Member'),
          viewerAvatarUrl: safeUrlOrEmpty(typeof data.viewerAvatarUrl === 'string' ? data.viewerAvatarUrl : ''),
          viewedAt: toIso(data.viewedAt),
        } as StoryViewerItem;
      });
    } catch {
      return [];
    }
  },

  async reactToStory(storyId, actor, emoji) {
    if (!storyId || !actor?.id) return;
    const cleanEmoji = emoji.trim().slice(0, 12);
    if (!cleanEmoji) return;
    try {
      await setDoc(doc(db, 'stories', storyId, 'reactions', actor.id), {
        userId: actor.id,
        username: sanitizeUsernameCandidate(actor.username),
        displayName: (actor.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        avatarUrl: safeUrlOrEmpty(actor.avatarUrl),
        emoji: cleanEmoji,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `stories/${storyId}/reactions/${actor.id}`);
    }
  },

  async getStoryReactions(storyId) {
    try {
      const snap = await getDocs(
        query(collection(db, 'stories', storyId, 'reactions'), orderBy('createdAt', 'desc'), limit(100))
      );
      return snap.docs.map((d): StoryReactionItem => {
        const data = d.data() as Record<string, unknown>;
        return {
          userId: String(data.userId || d.id),
          username: String(data.username || 'member'),
          displayName: String(data.displayName || 'Member'),
          avatarUrl: safeUrlOrEmpty(typeof data.avatarUrl === 'string' ? data.avatarUrl : ''),
          emoji: typeof data.emoji === 'string' ? data.emoji : '❤️',
          createdAt: toIso(data.createdAt),
        };
      });
    } catch {
      return [];
    }
  },

  async getStoryArchive(uid) {
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'storyArchive'), orderBy('createdAt', 'desc'), limit(60))
      );
      return snap.docs.map((d): StoryArchiveItem => {
        const data = d.data() as Record<string, unknown>;
        const mediaType: StoryArchiveItem['mediaType'] =
          data.mediaType === 'video' ? 'video' : data.mediaType === 'image' ? 'image' : 'none';
        return {
          storyId: typeof data.storyId === 'string' ? data.storyId : d.id,
          text: typeof data.text === 'string' ? data.text : '',
          mediaUrl: safeUrlOrEmpty(typeof data.mediaUrl === 'string' ? data.mediaUrl : ''),
          mediaType,
          thumbnailUrl: safeUrlOrEmpty(typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : '') || undefined,
          durationSec: typeof data.durationSec === 'number' ? data.durationSec : undefined,
          bgGradient: typeof data.bgGradient === 'string' ? data.bgGradient : 'from-[#0A84FF] to-[#5E5CE6]',
          createdAt: toIso(data.createdAt),
        };
      });
    } catch {
      return [];
    }
  },

  async getHighlights(userId) {
    try {
      const snap = await getDocs(
        query(collection(db, 'users', userId, 'highlights'), orderBy('createdAt', 'desc'), limit(30))
      );
      return snap.docs.map((d): StoryHighlightItem => {
        const data = d.data() as Record<string, unknown>;
        const rawItems = Array.isArray(data.items) ? data.items : [];
        const items: StoryArchiveItem[] = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
          .slice(0, 12)
          .map((obj) => ({
            storyId: typeof obj.storyId === 'string' ? obj.storyId : '',
            text: typeof obj.text === 'string' ? obj.text : '',
            mediaUrl: safeUrlOrEmpty(typeof obj.mediaUrl === 'string' ? obj.mediaUrl : ''),
            mediaType: obj.mediaType === 'video' ? 'video' : obj.mediaType === 'image' ? 'image' : 'none',
            thumbnailUrl: safeUrlOrEmpty(typeof obj.thumbnailUrl === 'string' ? obj.thumbnailUrl : '') || undefined,
            durationSec: typeof obj.durationSec === 'number' ? obj.durationSec : undefined,
            bgGradient: typeof obj.bgGradient === 'string' ? obj.bgGradient : 'from-[#0A84FF] to-[#5E5CE6]',
            createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
          }));
        return {
          id: d.id,
          title: typeof data.title === 'string' ? data.title : 'Highlight',
          coverUrl: safeUrlOrEmpty(typeof data.coverUrl === 'string' ? data.coverUrl : ''),
          coverGradient: typeof data.coverGradient === 'string' ? data.coverGradient : 'from-[#0A84FF] to-[#5E5CE6]',
          items,
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      });
    } catch {
      return [];
    }
  },

  async createHighlight(uid, { title, coverUrl, coverGradient, items }) {
    const cleanTitle = title.trim().slice(0, 30);
    if (!cleanTitle) throw new Error('Highlight title is required.');
    const safeItems = items.slice(0, 12);
    if (safeItems.length === 0) throw new Error('Select at least one story for this highlight.');
    const highlightId = makeId('hl');
    try {
      await setDoc(doc(db, 'users', uid, 'highlights', highlightId), {
        title: cleanTitle,
        coverUrl: safeUrlOrEmpty(coverUrl),
        coverGradient: coverGradient.slice(0, 120) || 'from-[#0A84FF] to-[#5E5CE6]',
        items: safeItems.map((it) => ({
          storyId: it.storyId,
          text: it.text.slice(0, 240),
          mediaUrl: safeUrlOrEmpty(it.mediaUrl),
          mediaType: it.mediaType,
          ...(it.thumbnailUrl ? { thumbnailUrl: safeUrlOrEmpty(it.thumbnailUrl) } : {}),
          ...(it.durationSec !== undefined ? { durationSec: it.durationSec } : {}),
          bgGradient: it.bgGradient.slice(0, 120),
          createdAt: it.createdAt,
        })),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const now = new Date().toISOString();
      return {
        id: highlightId,
        title: cleanTitle,
        coverUrl: safeUrlOrEmpty(coverUrl),
        coverGradient: coverGradient.slice(0, 120),
        items: safeItems,
        createdAt: now,
        updatedAt: now,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}/highlights/${highlightId}`);
    }
  },

  async deleteHighlight(uid, highlightId) {
    try {
      await deleteDoc(doc(db, 'users', uid, 'highlights', highlightId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/highlights/${highlightId}`);
    }
  },

  async getNotes(viewerId) {
    try {
      const now = Date.now();
      const mapNote = (data: Record<string, unknown>, id: string): NoteItem => ({
        id,
        authorId: typeof data.authorId === 'string' ? data.authorId : id,
        authorUsername: typeof data.authorUsername === 'string' ? data.authorUsername : 'member',
        authorDisplayName: typeof data.authorDisplayName === 'string' ? data.authorDisplayName : 'Member',
        authorAvatarUrl: safeUrlOrEmpty(typeof data.authorAvatarUrl === 'string' ? data.authorAvatarUrl : ''),
        text: typeof data.text === 'string' ? data.text : '',
        moodEmoji: typeof data.moodEmoji === 'string' && data.moodEmoji ? data.moodEmoji : undefined,
        audience: data.audience === 'close_friends' ? 'close_friends' : 'followers',
        createdAt: toIso(data.createdAt),
        expiresAt: toIso(data.expiresAt),
      });

      const byAuthor = new Map<string, NoteItem>();
      const blockedSet = new Set<string>(viewerId ? await this.getBlockedUserIds!(viewerId) : []);

      // 1. Public-to-followers notes (rules-safe list query)
      const q = query(collection(db, 'notes'), where('audience', '==', 'followers'), limit(40));
      const snap = await getDocs(q).catch(() => null);
      snap?.forEach((d) => {
        const note = mapNote(d.data() as Record<string, unknown>, d.id);
        if (Date.parse(note.expiresAt) > now && !blockedSet.has(note.authorId)) {
          byAuthor.set(note.authorId, note);
        }
      });

      // 2. Viewer's own note (even if audience is close_friends)
      if (viewerId) {
        const mySnap = await getDoc(doc(db, 'notes', viewerId)).catch(() => null);
        if (mySnap && mySnap.exists()) {
          const mine = mapNote(mySnap.data() as Record<string, unknown>, mySnap.id);
          if (Date.parse(mine.expiresAt) > now) {
            byAuthor.set(mine.authorId, mine);
          }
        }

        // 3. Close-friends notes from people the viewer follows (rules verify closeFriends doc)
        const fq = query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(30));
        const fSnap = await getDocs(fq).catch(() => null);
        const followIds: string[] = [];
        fSnap?.forEach((d) => {
          const tid = String((d.data() as Record<string, unknown>).followingId || '');
          if (tid && !byAuthor.has(tid) && !blockedSet.has(tid)) followIds.push(tid);
        });
        await Promise.all(
          followIds.slice(0, 20).map(async (fid) => {
            const nSnap = await getDoc(doc(db, 'notes', fid)).catch(() => null);
            if (nSnap && nSnap.exists()) {
              const note = mapNote(nSnap.data() as Record<string, unknown>, nSnap.id);
              if (Date.parse(note.expiresAt) > now) byAuthor.set(note.authorId, note);
            }
          })
        );
      }

      return Array.from(byAuthor.values()).sort((a, b) => {
        if (viewerId && a.authorId === viewerId) return -1;
        if (viewerId && b.authorId === viewerId) return 1;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
    } catch {
      return [];
    }
  },

  async upsertNote(author, { text, moodEmoji = '', audience }) {
    const cleanText = text.trim().slice(0, 80);
    if (!cleanText) throw new Error('Write a short note first.');
    const cleanEmoji = moodEmoji.trim().slice(0, 12);
    const expiresDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const payload: Record<string, unknown> = {
      authorId: author.id,
      authorUsername: sanitizeUsernameCandidate(author.username),
      authorDisplayName: (author.displayName || 'Member').slice(0, LIMITS.displayNameMax),
      authorAvatarUrl: safeUrlOrEmpty(author.avatarUrl),
      text: cleanText,
      audience: audience === 'close_friends' ? 'close_friends' : 'followers',
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromDate(expiresDate),
    };
    if (cleanEmoji) payload.moodEmoji = cleanEmoji;
    try {
      await setDoc(doc(db, 'notes', author.id), payload);
      return {
        id: author.id,
        authorId: author.id,
        authorUsername: sanitizeUsernameCandidate(author.username),
        authorDisplayName: (author.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        authorAvatarUrl: safeUrlOrEmpty(author.avatarUrl),
        text: cleanText,
        moodEmoji: cleanEmoji || undefined,
        audience: audience === 'close_friends' ? 'close_friends' : 'followers',
        createdAt: new Date().toISOString(),
        expiresAt: expiresDate.toISOString(),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `notes/${author.id}`);
    }
  },

  async deleteNote(authorId) {
    try {
      await deleteDoc(doc(db, 'notes', authorId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `notes/${authorId}`);
    }
  },

  async getCloseFriends(uid) {
    try {
      const snap = await getDocs(query(collection(db, 'users', uid, 'closeFriends'), limit(100)));
      return snap.docs
        .map((d): CloseFriendItem => {
          const data = d.data() as Record<string, unknown>;
          return {
            friendId: String(data.friendId || d.id),
            username: typeof data.username === 'string' ? data.username : 'member',
            displayName: typeof data.displayName === 'string' ? data.displayName : 'Member',
            avatarUrl: safeUrlOrEmpty(typeof data.avatarUrl === 'string' ? data.avatarUrl : ''),
            addedAt: toIso(data.addedAt),
          };
        })
        .sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));
    } catch {
      return [];
    }
  },

  async addCloseFriend(uid, friend) {
    if (!friend.id || friend.id === uid) return;
    try {
      await setDoc(doc(db, 'users', uid, 'closeFriends', friend.id), {
        friendId: friend.id,
        username: (friend.username || 'member').slice(0, 32),
        displayName: (friend.displayName || 'Member').slice(0, 48),
        avatarUrl: safeUrlOrEmpty(friend.avatarUrl || ''),
        addedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}/closeFriends/${friend.id}`);
    }
  },

  async removeCloseFriend(uid, friendId) {
    try {
      await deleteDoc(doc(db, 'users', uid, 'closeFriends', friendId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/closeFriends/${friendId}`);
    }
  },

  async getReelsFeed({ viewerId, limit: maxItems = 12, cursor = null }) {
    try {
      const fetchLimit = Math.min(40, Math.max(15, maxItems * 2));
      let cursorSnap: DocumentSnapshot | null = null;
      if (cursor) {
        const snap = await getDoc(doc(db, 'posts', cursor)).catch(() => null);
        if (snap && snap.exists()) cursorSnap = snap;
      }

      const q = cursorSnap
        ? query(collection(db, 'posts'), orderBy('createdAt', 'desc'), startAfter(cursorSnap), limit(fetchLimit))
        : query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(fetchLimit));
      const snap = await getDocs(q);
      const rawDocs = snap.docs;
      const hasMore = rawDocs.length === fetchLimit;
      const nextCursor = rawDocs.length > 0 ? rawDocs[rawDocs.length - 1].id : null;

      let videos = rawDocs
        .map((d) => mapPostDoc(d.data() as Record<string, unknown>, d.id))
        .filter((p) => p.mediaType === 'video' && Boolean(p.mediaUrl));

      if (viewerId) {
        const blockedIds = this.getBlockedUserIds ? await this.getBlockedUserIds(viewerId) : [];
        const blockedSet = new Set(blockedIds);
        videos = videos.filter((p) => !p.author || !blockedSet.has(p.author.id));
      }

      const hydrated = await hydrateViewerPostFlags(videos, viewerId);
      return { posts: hydrated, nextCursor, hasMore };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'posts');
    }
  },

  async getSuggestions(viewerId) {
    if (!viewerId) return [];
    try {
      const viewer = await this.getCurrentUserProfile(viewerId);
      if (!viewer || !this.discoverConnections) return [];
      const recs = await this.discoverConnections(viewer, {
        limit: 8,
        excludeFollowing: true,
        shuffleSeed: 0,
      });
      return recs.map((r) => stripPublicPrivateTraits(r.user));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  },

  async searchUsers(searchQuery, viewerId) {
    if (!viewerId) return [];
    try {
      const term = searchQuery.trim().toLowerCase();
      const [fSnap, bIds, reqSet, viewerIsMinor] = await Promise.all([
        getDocs(query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(100))).catch(() => null),
        this.getBlockedUserIds ? this.getBlockedUserIds(viewerId).catch(() => []) : Promise.resolve([]),
        fetchPendingOutgoingRequestSet(viewerId),
        ensureViewerCohortInFirestore(viewerId),
      ]);

      if (typeof viewerIsMinor !== 'boolean') {
        return [];
      }

      const followingSet = new Set<string>();
      const blockedSet = new Set<string>();
      fSnap?.forEach((d) => followingSet.add(String((d.data() as Record<string, unknown>).followingId || '')));
      bIds.forEach((id) => blockedSet.add(id));

      const q = query(collection(db, 'users'), where('isMinor', '==', viewerIsMinor), limit(50));
      const snap = await getDocs(q);

      return snap.docs
        .map((d) => {
          const u = mapUserDoc(d.data() as Record<string, unknown>, d.id);
          u.isFollowing = followingSet.has(u.id);
          u.followRequestStatus = reqSet.has(u.id) ? 'pending' : 'none';
          u.isSelf = u.id === viewerId;
          return u;
        })
        .filter((u) => {
          if (blockedSet.has(u.id)) return false;
          if (!u.isSelf && !isDiscoveryAgeCompatible(viewerIsMinor, u.age, u.isMinor)) return false;
          if (!term) return true;
          return (
            u.username.toLowerCase().includes(term) ||
            u.displayName.toLowerCase().includes(term) ||
            (u.country || '').toLowerCase().includes(term) ||
            (u.hobbies || []).some((h) => h.toLowerCase().includes(term)) ||
            (u.musicTaste || []).some((m) => m.toLowerCase().includes(term)) ||
            u.interests.some((i) => i.toLowerCase().includes(term))
          );
        })
        .sort((a, b) => b.followersCount - a.followersCount)
        .slice(0, 24);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  },

  async discoverUsers(viewer: UserProfile, filters: DiscoverUsersFiltersPayload) {
    // Re-read viewer's saved public + private records to verify actual 100% profile completion
    const freshViewer = await this.getCurrentUserProfile(viewer.id);
    if (!freshViewer) {
      throw new Error('Could not verify your profile completion status.');
    }
    const completion = computeProfileCompletion(freshViewer);
    if (!completion.isComplete) {
      throw new Error('Complete your profile to 100% to unlock TWIBE Filters.');
    }

    const viewerIsMinor = await ensureViewerCohortInFirestore(viewer.id);
    if (viewerIsMinor === null) {
      return { results: [], lifestyleServerFiltered: false, heightServerFiltered: false };
    }

    try {
      const q = query(collection(db, 'users'), where('isMinor', '==', viewerIsMinor), limit(100));
      const [snap, fSnap, bIds, pendingSet] = await Promise.all([
        getDocs(q),
        getDocs(query(collection(db, 'followers'), where('followerId', '==', viewer.id), limit(100))).catch(() => null),
        this.getBlockedUserIds ? this.getBlockedUserIds(viewer.id) : Promise.resolve([]),
        fetchPendingOutgoingRequestSet(viewer.id),
      ]);

      const followingSet = new Set<string>();
      fSnap?.forEach((d) => followingSet.add(String((d.data() as Record<string, unknown>).followingId || '')));
      const blockedSet = new Set<string>(bIds);

      const candidates = snap.docs.map((d) => {
        const u = mapUserDoc(d.data() as Record<string, unknown>, d.id);
        u.isFollowing = followingSet.has(u.id);
        u.followRequestStatus = pendingSet.has(u.id) ? 'pending' : 'none';
        u.isSelf = u.id === viewer.id;
        return u;
      });

      const ranked = filterAndRankUsers({
        candidates,
        viewer: freshViewer,
        filters: {
          countries: filters.countries,
          ageMin: filters.ageMin,
          ageMax: filters.ageMax,
          heightMinCm: filters.heightMinCm ?? null,
          heightMaxCm: filters.heightMaxCm ?? null,
          hobbies: filters.hobbies,
          musicTaste: filters.musicTaste,
          lifestylePreferences: filters.lifestylePreferences,
        },
        blockedIds: blockedSet,
        searchQuery: filters.searchQuery || '',
      });

      // Privacy guarantee on Firebase Starter Tier:
      // Other users' `heightCm` and `lifestylePreferences` remain strictly inside owner-only `userPrivate/{uid}`
      // and are never readable by clients. Server-side private height & lifestyle matching runs in backend mode.
      return {
        results: ranked,
        lifestyleServerFiltered: false,
        heightServerFiltered: false,
      };
    } catch (error) {
      if (error instanceof Error && error.message.includes('PROFILE_INCOMPLETE')) {
        throw new Error('Complete your profile to 100% to unlock TWIBE Filters.');
      }
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  },

  async getUserSettings(uid) {
    const cached = userSettingsCache.get(uid);
    if (cached && Date.now() - cached.at < USER_SETTINGS_CACHE_TTL_MS) {
      return cached.data;
    }
    const existing = userSettingsInFlight.get(uid);
    if (existing) return existing;

    const promise = (async (): Promise<UserSettingsPayload> => {
      try {
        const snap = await getDoc(doc(db, 'userSettings', uid));
        const result: UserSettingsPayload = !snap.exists()
          ? {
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
            }
          : (() => {
              const d = snap.data() as Record<string, unknown>;
              const savedTheme =
                d.theme === 'light' || d.theme === 'dark' || d.theme === 'system' ? d.theme : 'system';
              return {
                emailNotifications: d.emailNotifications !== false,
                messageNotifications: d.messageNotifications !== false,
                followNotifications: d.followNotifications !== false,
                newPostNotifications: d.newPostNotifications !== false,
                callNotifications: d.callNotifications !== false,
                privateProfile: Boolean(d.privateProfile),
                allowDiscovery: d.allowDiscovery !== false,
                showActivityStatus: d.showActivityStatus !== false,
                theme: savedTheme,
                preferredLanguage:
                  typeof d.preferredLanguage === 'string' && d.preferredLanguage.trim()
                    ? d.preferredLanguage.trim().slice(0, 32)
                    : 'English',
                conversationChemistryEnabled: d.conversationChemistryEnabled !== false,
                autoTranslateEnabled: Boolean(d.autoTranslateEnabled),
              };
            })();
        userSettingsCache.set(uid, { at: Date.now(), data: result });
        return result;
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `userSettings/${uid}`);
      } finally {
        userSettingsInFlight.delete(uid);
      }
    })();

    userSettingsInFlight.set(uid, promise);
    return promise;
  },

  async updateUserSettings(uid, payload: UserSettingsPayload) {
    try {
      const normalizedTheme: 'light' | 'dark' | 'system' =
        payload.theme === 'light' || payload.theme === 'dark' || payload.theme === 'system'
          ? payload.theme
          : 'system';
      const preferredLanguage = (payload.preferredLanguage || 'English').trim().slice(0, 32) || 'English';
      const conversationChemistryEnabled = payload.conversationChemistryEnabled !== false;
      const autoTranslateEnabled = Boolean(payload.autoTranslateEnabled);
      const showActivityStatus = payload.showActivityStatus !== false;
      const allowDiscovery = payload.allowDiscovery !== false;
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'userSettings', uid),
        {
          uid,
          emailNotifications: Boolean(payload.emailNotifications),
          messageNotifications: Boolean(payload.messageNotifications),
          followNotifications: payload.followNotifications !== false,
          newPostNotifications: payload.newPostNotifications !== false,
          callNotifications: payload.callNotifications !== false,
          privateProfile: Boolean(payload.privateProfile),
          allowDiscovery,
          showActivityStatus,
          theme: normalizedTheme,
          preferredLanguage,
          conversationChemistryEnabled,
          autoTranslateEnabled,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      batch.update(doc(db, 'users', uid), {
        isPrivate: Boolean(payload.privateProfile),
        allowDiscovery,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      userCache.delete(uid);
      userCacheTimes.delete(uid);
      invalidateRecommendationCache(uid);
      emitRecommendationsChanged('discovery_visibility_changed');
      const saved: UserSettingsPayload = {
        ...payload,
        allowDiscovery,
        showActivityStatus,
        theme: normalizedTheme,
        preferredLanguage,
        conversationChemistryEnabled,
        autoTranslateEnabled,
      };
      userSettingsCache.set(uid, { at: Date.now(), data: saved });
      return saved;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `userSettings/${uid}`);
    }
  },

  subscribeToUserSettings(uid, onChange) {
    const ref = doc(db, 'userSettings', uid);
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          onChange({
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
          return;
        }
        const d = snap.data() as Record<string, unknown>;
        const savedTheme = d.theme === 'light' || d.theme === 'dark' || d.theme === 'system' ? d.theme : 'system';
        onChange({
          emailNotifications: d.emailNotifications !== false,
          messageNotifications: d.messageNotifications !== false,
          followNotifications: d.followNotifications !== false,
          newPostNotifications: d.newPostNotifications !== false,
          callNotifications: d.callNotifications !== false,
          privateProfile: Boolean(d.privateProfile),
          allowDiscovery: d.allowDiscovery !== false,
          showActivityStatus: d.showActivityStatus !== false,
          theme: savedTheme,
          preferredLanguage:
            typeof d.preferredLanguage === 'string' && d.preferredLanguage.trim()
              ? d.preferredLanguage.trim().slice(0, 32)
              : 'English',
          conversationChemistryEnabled: d.conversationChemistryEnabled !== false,
          autoTranslateEnabled: Boolean(d.autoTranslateEnabled),
        });
      },
      () => {
        // Non-blocking settings subscription error
      }
    );
  },

  async setPresence(uid, _isOnline) {
    // Live online/offline presence is managed strictly via Firebase Realtime Database.
    // Keep Firestore `isOnline` cleared to `false` so no stale always-online status persists.
    try {
      await updateDoc(doc(db, 'users', uid), {
        isOnline: false,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking presence cleanup
    }
  },

  async deleteAccount(uid, options) {
    const MAX_BATCH_OPS = 350;
    const PAGE_SIZE = 100;
    const MAX_POST_SCAN_PAGES = 20;
    const MAX_CONVERSATION_PEER_MESSAGES = 340;
    const report = (label: string) => options?.onProgress?.(label);

    const commitDeletes = async (refs: DocumentReference<DocumentData>[]) => {
      for (let i = 0; i < refs.length; i += MAX_BATCH_OPS) {
        const chunk = refs.slice(i, i + MAX_BATCH_OPS);
        const batch = writeBatch(db);
        chunk.forEach((ref) => batch.delete(ref));
        await batch.commit();
      }
    };

    const deleteQueryAll = async (buildQuery: () => Query<DocumentData>) => {
      // Re-run query until empty so we never hit offset/pagination drift after deletions
      while (true) {
        const snap = await getDocs(buildQuery());
        if (snap.empty) break;
        await commitDeletes(snap.docs.map((d) => d.ref));
        if (snap.docs.length < PAGE_SIZE) break;
      }
    };

    try {
      // 1. Delete authored posts and their subcollections (comments, likes, reposts)
      report('Removing your posts and comments...');
      while (true) {
        const postsSnap = await getDocs(
          query(collection(db, 'posts'), where('authorId', '==', uid), limit(PAGE_SIZE))
        );
        if (postsSnap.empty) break;

        for (const postDoc of postsSnap.docs) {
          const postId = postDoc.id;
          await deleteQueryAll(() => query(collection(db, 'posts', postId, 'comments'), limit(PAGE_SIZE)));
          await deleteQueryAll(() => query(collection(db, 'posts', postId, 'likes'), limit(PAGE_SIZE)));

          await deleteQueryAll(() => query(collection(db, 'posts', postId, 'reposts'), limit(PAGE_SIZE)));

          await deleteQueryAll(() =>
            query(collection(db, 'reposts'), where('postId', '==', postId), limit(PAGE_SIZE))
          );

          await deleteDoc(postDoc.ref);
        }

        if (postsSnap.docs.length < PAGE_SIZE) break;
      }

      // 2. Delete user's own reposts on other users' posts and decrement counters atomically
      report('Removing your likes and reposts...');
      while (true) {
        const repostsSnap = await getDocs(
          query(collection(db, 'reposts'), where('userId', '==', uid), limit(PAGE_SIZE))
        );
        if (repostsSnap.empty) break;

        for (const repostDoc of repostsSnap.docs) {
          const postId = String((repostDoc.data() as Record<string, unknown>).postId || '');
          const batch = writeBatch(db);
          batch.delete(repostDoc.ref);
          if (postId) {
            const postRef = doc(db, 'posts', postId);
            const postSnap = await getDoc(postRef);
            const edgeRef = doc(db, 'posts', postId, 'reposts', uid);
            const edgeSnap = await getDoc(edgeRef);
            if (edgeSnap.exists()) {
              batch.delete(edgeRef);
              if (postSnap.exists()) {
                const currentCount = Number((postSnap.data() as Record<string, unknown>).repostsCount || 0);
                if (currentCount > 0) {
                  batch.update(postRef, { repostsCount: increment(-1) });
                }
              }
            }
          }
          await batch.commit();
        }

        if (repostsSnap.docs.length < PAGE_SIZE) break;
      }

      // 3. Remove user's own likes and comments on other users' posts (bounded scan)
      let lastPostDoc: QueryDocumentSnapshot<DocumentData> | null = null;
      for (let page = 0; page < MAX_POST_SCAN_PAGES; page += 1) {
        const postsQuery: Query<DocumentData> = lastPostDoc
          ? query(collection(db, 'posts'), orderBy('createdAt', 'desc'), startAfter(lastPostDoc), limit(PAGE_SIZE))
          : query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(PAGE_SIZE));
        const pageSnap = await getDocs(postsQuery);
        if (pageSnap.empty) break;

        for (const postDoc of pageSnap.docs) {
          const postData = postDoc.data() as Record<string, unknown>;
          if (String(postData.authorId || '') === uid) continue;

          const postId = postDoc.id;
          const likeRef = doc(db, 'posts', postId, 'likes', uid);
          const likeSnap = await getDoc(likeRef);
          if (likeSnap.exists()) {
            const batch = writeBatch(db);
            batch.delete(likeRef);
            const currentLikes = Number(postData.likesCount || 0);
            if (currentLikes > 0) {
              batch.update(postDoc.ref, { likesCount: increment(-1) });
            }
            await batch.commit();
          }

          let currentComments = Number(postData.commentsCount || 0);
          while (true) {
            const myCommentsSnap = await getDocs(
              query(collection(db, 'posts', postId, 'comments'), where('authorId', '==', uid), limit(PAGE_SIZE))
            );
            if (myCommentsSnap.empty) break;
            for (const cDoc of myCommentsSnap.docs) {
              const batch = writeBatch(db);
              batch.delete(cDoc.ref);
              if (currentComments > 0) {
                batch.update(postDoc.ref, { commentsCount: increment(-1) });
                currentComments -= 1;
              }
              await batch.commit();
            }
            if (myCommentsSnap.docs.length < PAGE_SIZE) break;
          }
        }

        lastPostDoc = pageSnap.docs[pageSnap.docs.length - 1];
        if (pageSnap.docs.length < PAGE_SIZE) break;
      }

      // 4. Delete authored stories
      await deleteQueryAll(() =>
        query(collection(db, 'stories'), where('authorId', '==', uid), limit(PAGE_SIZE))
      );

      // 5. Delete follow relationships & adjust counterpart counters atomically
      report('Removing followers and connections...');
      while (true) {
        const outgoingSnap = await getDocs(
          query(collection(db, 'followers'), where('followerId', '==', uid), limit(PAGE_SIZE))
        );
        if (outgoingSnap.empty) break;
        for (const edgeDoc of outgoingSnap.docs) {
          const targetId = String((edgeDoc.data() as Record<string, unknown>).followingId || '');
          const batch = writeBatch(db);
          batch.delete(edgeDoc.ref);
          if (targetId && targetId !== uid) {
            const targetRef = doc(db, 'users', targetId);
            const targetSnap = await getDoc(targetRef);
            if (targetSnap.exists()) {
              const count = Number((targetSnap.data() as Record<string, unknown>).followersCount || 0);
              if (count > 0) {
                batch.update(targetRef, { followersCount: increment(-1), updatedAt: serverTimestamp() });
              }
            }
          }
          await batch.commit();
        }
        if (outgoingSnap.docs.length < PAGE_SIZE) break;
      }

      while (true) {
        const incomingSnap = await getDocs(
          query(collection(db, 'followers'), where('followingId', '==', uid), limit(PAGE_SIZE))
        );
        if (incomingSnap.empty) break;
        for (const edgeDoc of incomingSnap.docs) {
          const followerId = String((edgeDoc.data() as Record<string, unknown>).followerId || '');
          const batch = writeBatch(db);
          batch.delete(edgeDoc.ref);
          if (followerId && followerId !== uid) {
            const followerRef = doc(db, 'users', followerId);
            const followerSnap = await getDoc(followerRef);
            if (followerSnap.exists()) {
              const count = Number((followerSnap.data() as Record<string, unknown>).followingCount || 0);
              if (count > 0) {
                batch.update(followerRef, { followingCount: increment(-1), updatedAt: serverTimestamp() });
              }
            }
          }
          await batch.commit();
        }
        if (incomingSnap.docs.length < PAGE_SIZE) break;
      }

      // 6. Delete follow requests and outgoing blocks
      await deleteQueryAll(() =>
        query(collection(db, 'followRequests'), where('fromId', '==', uid), limit(PAGE_SIZE))
      );
      await deleteQueryAll(() =>
        query(collection(db, 'followRequests'), where('toId', '==', uid), limit(PAGE_SIZE))
      );
      await deleteQueryAll(() =>
        query(collection(db, 'blocks'), where('blockerId', '==', uid), limit(PAGE_SIZE))
      );

      // 7. Delete notifications received or sent by this user
      report('Clearing notifications and messages...');
      await deleteQueryAll(() =>
        query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(PAGE_SIZE))
      );
      await deleteQueryAll(() =>
        query(collection(db, 'notifications'), where('actorId', '==', uid), limit(PAGE_SIZE))
      );

      // 8. Delete conversations & messages involving this user
      while (true) {
        const convsSnap = await getDocs(
          query(collection(db, 'conversations'), where('participantIds', 'array-contains', uid), limit(PAGE_SIZE))
        );
        if (convsSnap.empty) break;

        for (const convDoc of convsSnap.docs) {
          const convId = convDoc.id;
          const convData = convDoc.data() as Record<string, unknown>;
          const participants = Array.isArray(convData.participantIds)
            ? convData.participantIds.map(String).filter(Boolean)
            : [uid];

          // Delete all messages sent by this user first (allowed in any batch size)
          await deleteQueryAll(() =>
            query(collection(db, 'conversations', convId, 'messages'), where('senderId', '==', uid), limit(PAGE_SIZE))
          );

          // Atomically delete remaining peer messages, member docs, and conversation doc
          const remainingSnap = await getDocs(
            query(collection(db, 'conversations', convId, 'messages'), limit(MAX_CONVERSATION_PEER_MESSAGES + 1))
          );
          if (remainingSnap.docs.length > MAX_CONVERSATION_PEER_MESSAGES) {
            throw new Error(
              'A conversation contains too many messages to remove automatically in one step. Please try again later or contact support.'
            );
          }

          const batch = writeBatch(db);
          remainingSnap.docs.forEach((m) => batch.delete(m.ref));
          participants.forEach((memberId) => {
            batch.delete(doc(db, 'conversations', convId, 'members', memberId));
          });
          batch.delete(convDoc.ref);
          await batch.commit();
        }

        if (convsSnap.docs.length < PAGE_SIZE) break;
      }

      // 9. Delete recommendation cache, dismissed suggestions, profile, private info, settings, and release username claim last
      report('Deleting your profile...');
      await deleteQueryAll(() =>
        query(collection(db, 'users', uid, 'recommendations'), limit(50))
      ).catch(() => {});
      await deleteQueryAll(() =>
        query(collection(db, 'users', uid, 'dismissedSuggestions'), limit(PAGE_SIZE))
      ).catch(() => {});
      let username = (options?.username || '').trim().toLowerCase();
      if (!username) {
        const userSnap = await getDoc(doc(db, 'users', uid));
        if (userSnap.exists()) {
          username = String((userSnap.data() as Record<string, unknown>).username || '').trim().toLowerCase();
        }
      }

      const finalBatch = writeBatch(db);
      if (username && USERNAME_RE.test(username)) {
        const claimRef = doc(db, 'usernames', username);
        const claimSnap = await getDoc(claimRef);
        if (claimSnap.exists() && String((claimSnap.data() as Record<string, unknown>).uid || '') === uid) {
          finalBatch.delete(claimRef);
        }
      }
      finalBatch.delete(doc(db, 'userSettings', uid));
      finalBatch.delete(doc(db, 'userPrivate', uid));
      finalBatch.delete(doc(db, 'users', uid));
      await finalBatch.commit();

      userCache.delete(uid);
    } catch (error) {
      if (error instanceof Error && error.message.includes('too many messages')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
    }
  },

  async getFeed({ mode, query: searchQuery = '', viewerId, limit: maxItems = 25 }) {
    try {
      const bounded = Math.min(40, Math.max(1, maxItems));
      const q = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(bounded));
      const snap = await getDocs(q);
      let posts = snap.docs.map((d) => mapPostDoc(d.data() as Record<string, unknown>, d.id));

      if (viewerId) {
        const blockedIds = this.getBlockedUserIds ? await this.getBlockedUserIds(viewerId) : [];
        if (blockedIds.length > 0) {
          const blockedSet = new Set(blockedIds);
          posts = posts.filter((p) => !p.author || !blockedSet.has(p.author.id));
        }
      }

      if (mode === 'following' && viewerId) {
        const fq = query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(100));
        const fSnap = await getDocs(fq).catch(() => null);
        const allowed = new Set<string>([viewerId]);
        fSnap?.forEach((d) => allowed.add(String((d.data() as Record<string, unknown>).followingId || '')));
        posts = posts.filter((p) => p.author && allowed.has(p.author.id));
      }

      const term = searchQuery.trim().toLowerCase();
      if (term) {
        posts = posts.filter((p) => p.caption.toLowerCase().includes(term));
      }

      return hydrateViewerPostFlags(posts, viewerId);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'posts');
    }
  },

  async getFeedPage({
    mode,
    query: searchQuery = '',
    viewerId,
    limit: maxItems = 12,
    cursor = null,
    hiddenPostIds,
    mutedUserIds,
  }) {
    try {
      const targetSize = Math.min(30, Math.max(5, maxItems));
      // Over-fetch slightly so filtered items (blocked/hidden/muted/following) still yield a useful page
      const fetchLimit = mode === 'following' ? 60 : Math.min(40, targetSize + 10);

      let cursorSnap: DocumentSnapshot | null = null;
      if (cursor) {
        const snap = await getDoc(doc(db, 'posts', cursor)).catch(() => null);
        if (snap && snap.exists()) cursorSnap = snap;
      }

      const q = cursorSnap
        ? query(collection(db, 'posts'), orderBy('createdAt', 'desc'), startAfter(cursorSnap), limit(fetchLimit))
        : query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(fetchLimit));

      const snap = await getDocs(q);
      const rawDocs = snap.docs;
      const hasMore = rawDocs.length === fetchLimit;
      const nextCursor = rawDocs.length > 0 ? rawDocs[rawDocs.length - 1].id : null;

      let posts = rawDocs.map((d) => mapPostDoc(d.data() as Record<string, unknown>, d.id));

      if (viewerId) {
        const blockedIds = this.getBlockedUserIds ? await this.getBlockedUserIds(viewerId) : [];
        const blockedSet = new Set(blockedIds);
        posts = posts.filter((p) => {
          if (hiddenPostIds?.has(p.id)) return false;
          if (p.author && blockedSet.has(p.author.id)) return false;
          if (p.author && mutedUserIds?.has(p.author.id)) return false;
          return true;
        });
      }

      if (mode === 'following' && viewerId) {
        const fq = query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(100));
        const fSnap = await getDocs(fq).catch(() => null);
        const allowed = new Set<string>([viewerId]);
        fSnap?.forEach((d) => allowed.add(String((d.data() as Record<string, unknown>).followingId || '')));
        posts = posts.filter((p) => p.author && allowed.has(p.author.id));
      }

      const term = searchQuery.trim().toLowerCase();
      if (term) {
        posts = posts.filter((p) => p.caption.toLowerCase().includes(term));
      }

      const hydrated = await hydrateViewerPostFlags(posts, viewerId);

      // Pure chronological for 'latest' and 'following'; real recency+engagement blend for 'global'
      if (mode === 'global') {
        const now = Date.now();
        hydrated.sort((a, b) => {
          const ageHoursA = Math.max(0.5, (now - Date.parse(a.createdAt)) / 3_600_000);
          const ageHoursB = Math.max(0.5, (now - Date.parse(b.createdAt)) / 3_600_000);
          const engA = a.likesCount * 2 + a.commentsCount * 3 + a.repostsCount * 4 + (a.author?.isFollowing ? 6 : 0);
          const engB = b.likesCount * 2 + b.commentsCount * 3 + b.repostsCount * 4 + (b.author?.isFollowing ? 6 : 0);
          const scoreA = (engA + 1) / Math.pow(ageHoursA + 2, 0.85);
          const scoreB = (engB + 1) / Math.pow(ageHoursB + 2, 0.85);
          return scoreB - scoreA;
        });
      }

      return {
        posts: hydrated,
        nextCursor,
        hasMore,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'posts');
    }
  },

  async getUserPosts(username, tab, viewerId) {
    try {
      const { user } = await this.getProfileByUsername(username, viewerId);

      if (tab === 'reposts') {
        const rq = query(collection(db, 'reposts'), where('userId', '==', user.id), limit(40));
        const rSnap = await getDocs(rq);
        const repostDocs = rSnap.docs
          .map((d) => ({ data: d.data() as Record<string, unknown>, id: d.id }))
          .sort((a, b) => Date.parse(toIso(b.data.createdAt)) - Date.parse(toIso(a.data.createdAt)));

        const hydrated: PostItem[] = [];
        for (const r of repostDocs) {
          const postId = String(r.data.postId || '');
          if (!postId) continue;
          const postSnap = await getDoc(doc(db, 'posts', postId)).catch(() => null);
          if (postSnap && postSnap.exists()) {
            hydrated.push(
              mapPostDoc(postSnap.data() as Record<string, unknown>, postSnap.id, {
                repostedBy: user,
                repostedAt: toIso(r.data.createdAt),
              })
            );
          }
        }
        return hydrateViewerPostFlags(hydrated, viewerId);
      }

      const pq = query(collection(db, 'posts'), where('authorId', '==', user.id), limit(40));
      const snap = await getDocs(pq);
      const posts = snap.docs
        .map((d) => mapPostDoc(d.data() as Record<string, unknown>, d.id))
        .sort((a, b) => {
          if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
          if (a.isPinned && b.isPinned) {
            return Date.parse(b.pinnedAt || b.createdAt) - Date.parse(a.pinnedAt || a.createdAt);
          }
          return Date.parse(b.createdAt) - Date.parse(a.createdAt);
        });

      return hydrateViewerPostFlags(posts, viewerId);
    } catch (error) {
      if (error instanceof Error && error.message === 'Profile not found.') throw error;
      handleFirestoreError(error, OperationType.LIST, 'posts');
    }
  },

  async getPostBySlugOrId(slugOrId, viewerId) {
    const cleaned = slugOrId.trim();
    try {
      const direct = await getDoc(doc(db, 'posts', cleaned)).catch(() => null);
      if (direct && direct.exists()) {
        const [hydrated] = await hydrateViewerPostFlags(
          [mapPostDoc(direct.data() as Record<string, unknown>, direct.id)],
          viewerId
        );
        return hydrated;
      }

      const q = query(collection(db, 'posts'), where('shareSlug', '==', cleaned), limit(1));
      const snap = await getDocs(q);
      if (snap.empty) throw new Error('Post not found.');
      const [hydrated] = await hydrateViewerPostFlags(
        [mapPostDoc(snap.docs[0].data() as Record<string, unknown>, snap.docs[0].id)],
        viewerId
      );
      return hydrated;
    } catch (error) {
      if (error instanceof Error && error.message === 'Post not found.') throw error;
      handleFirestoreError(error, OperationType.GET, `posts/${cleaned}`);
    }
  },

  async createPost(author, caption, mediaInput, options) {
    const trimmed = caption.trim().slice(0, LIMITS.captionMax);
    const files: File[] = Array.isArray(mediaInput)
      ? mediaInput.slice(0, MEDIA_LIMITS.maxPostPhotos)
      : mediaInput
        ? [mediaInput]
        : [];

    if (!trimmed && files.length === 0) {
      throw new Error('Write a caption or attach a photo or video.');
    }

    const uploadedItems: MediaItem[] = [];
    const uploadedPaths: string[] = [];
    const uploadedTargets: Array<{ pathOrUrl?: string; publicId?: string; resourceType?: 'image' | 'video' | 'raw' }> = [];
    const uploadedRecords: UploadMediaResult[] = [];
    const postId = makeId('pst');
    let primaryThumbnailUrl = '';
    let primaryDurationSec: number | undefined;

    try {
      for (let idx = 0; idx < files.length; idx += 1) {
        if (options?.signal?.aborted) {
          throw new Error('Upload canceled.');
        }
        const file = files[idx];
        const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
        const sliceStart = Math.round((idx / files.length) * 90);
        const sliceSpan = Math.max(1, Math.round(90 / files.length));

        if (isVideo) {
          options?.onStatus?.(files.length > 1 ? `Preparing video ${idx + 1} of ${files.length}...` : 'Preparing video...');
          const meta = await extractVideoMetadata(file);
          if (idx === 0 && meta.durationSec > 0) primaryDurationSec = meta.durationSec;

          options?.onStatus?.(files.length > 1 ? `Uploading video ${idx + 1} of ${files.length}...` : 'Uploading video...');
          const uploadedVid = await uploadUserMedia({
            uid: author.id,
            file,
            category: 'posts',
            cloudinaryCategory: 'post_video',
            relatedId: postId,
            prefix: 'post_vid',
            expectedKind: 'video',
            onProgress: (p) => options?.onProgress?.(sliceStart + Math.round((p / 100) * sliceSpan * 0.85)),
            signal: options?.signal,
          });
          uploadedRecords.push(uploadedVid);
          if (uploadedVid.storagePath) uploadedPaths.push(uploadedVid.storagePath);
          if (uploadedVid.publicId) uploadedPaths.push(uploadedVid.publicId);
          uploadedTargets.push({
            pathOrUrl: uploadedVid.storagePath || uploadedVid.url,
            publicId: uploadedVid.publicId,
            resourceType: 'video',
          });

          let thumbUrl = uploadedVid.thumbnailUrl ? safeUrlOrEmpty(uploadedVid.thumbnailUrl) : '';
          if (idx === 0 && thumbUrl) primaryThumbnailUrl = thumbUrl;
          if (idx === 0 && !primaryDurationSec && uploadedVid.durationSec) {
            primaryDurationSec = uploadedVid.durationSec;
          }

          if (meta.thumbnailBlob && !thumbUrl) {
            try {
              const thumbRes = await uploadUserMedia({
                uid: author.id,
                file: meta.thumbnailBlob,
                fileName: 'thumb.jpg',
                contentType: 'image/jpeg',
                category: 'posts',
                cloudinaryCategory: 'thumbnail',
                relatedId: postId,
                prefix: 'post_thumb',
                expectedKind: 'image',
                optimizeImage: false,
                onProgress: (p) => options?.onProgress?.(sliceStart + Math.round(sliceSpan * 0.85 + (p / 100) * sliceSpan * 0.15)),
                signal: options?.signal,
              });
              thumbUrl = safeUrlOrEmpty(thumbRes.url);
              uploadedRecords.push(thumbRes);
              if (thumbRes.storagePath) uploadedPaths.push(thumbRes.storagePath);
              if (thumbRes.publicId) uploadedPaths.push(thumbRes.publicId);
              uploadedTargets.push({
                pathOrUrl: thumbRes.storagePath || thumbRes.url,
                publicId: thumbRes.publicId,
                resourceType: 'image',
              });
              if (idx === 0 && thumbUrl) primaryThumbnailUrl = thumbUrl;
            } catch {
              // Thumbnail upload is non-blocking
            }
          }

          const item: MediaItem = {
            url: safeUrlOrEmpty(uploadedVid.url),
            type: 'video',
            provider: uploadedVid.provider,
          };
          if (thumbUrl) item.thumbnailUrl = thumbUrl;
          if (uploadedVid.playbackUrl) item.playbackUrl = safeUrlOrEmpty(uploadedVid.playbackUrl);
          if (meta.durationSec > 0) item.durationSec = meta.durationSec;
          else if (uploadedVid.durationSec) item.durationSec = uploadedVid.durationSec;
          if (meta.width > 0) item.width = meta.width;
          else if (uploadedVid.width) item.width = uploadedVid.width;
          if (meta.height > 0) item.height = meta.height;
          else if (uploadedVid.height) item.height = uploadedVid.height;
          if (uploadedVid.storagePath) item.storagePath = uploadedVid.storagePath;
          if (uploadedVid.publicId) item.publicId = uploadedVid.publicId;
          if (uploadedVid.resourceType) item.resourceType = uploadedVid.resourceType;
          if (uploadedVid.format) item.format = uploadedVid.format;
          if (typeof uploadedVid.bytes === 'number') item.bytes = uploadedVid.bytes;
          uploadedItems.push(item);
        } else {
          options?.onStatus?.(files.length > 1 ? `Uploading photo ${idx + 1} of ${files.length}...` : 'Uploading photo...');
          const uploadedImg = await uploadUserMedia({
            uid: author.id,
            file,
            category: 'posts',
            cloudinaryCategory: 'post_photo',
            relatedId: postId,
            prefix: 'post_img',
            expectedKind: 'image',
            onProgress: (p) => options?.onProgress?.(sliceStart + Math.round((p / 100) * sliceSpan)),
            signal: options?.signal,
          });
          uploadedRecords.push(uploadedImg);
          if (uploadedImg.storagePath) uploadedPaths.push(uploadedImg.storagePath);
          if (uploadedImg.publicId) uploadedPaths.push(uploadedImg.publicId);
          uploadedTargets.push({
            pathOrUrl: uploadedImg.storagePath || uploadedImg.url,
            publicId: uploadedImg.publicId,
            resourceType: 'image',
          });

          const item: MediaItem = {
            url: safeUrlOrEmpty(uploadedImg.url),
            type: 'image',
            provider: uploadedImg.provider,
          };
          if (uploadedImg.width) item.width = uploadedImg.width;
          if (uploadedImg.height) item.height = uploadedImg.height;
          if (uploadedImg.storagePath) item.storagePath = uploadedImg.storagePath;
          if (uploadedImg.publicId) item.publicId = uploadedImg.publicId;
          if (uploadedImg.resourceType) item.resourceType = uploadedImg.resourceType;
          if (uploadedImg.format) item.format = uploadedImg.format;
          if (typeof uploadedImg.bytes === 'number') item.bytes = uploadedImg.bytes;
          uploadedItems.push(item);
        }
      }

      const primary = uploadedItems[0];
      const mediaUrl = primary ? primary.url : '';
      const mediaType: 'none' | 'image' | 'video' = primary ? primary.type : 'none';

      if (!trimmed && !mediaUrl) {
        throw new Error('Could not verify uploaded media. Post was not published.');
      }

      options?.onStatus?.('Publishing post...');
      options?.onProgress?.(94);

      const shareSlug = makeSlug();
      const postDoc: Record<string, unknown> = {
        authorId: author.id,
        authorUsername: sanitizeUsernameCandidate(author.username),
        authorDisplayName: (author.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        authorAvatarUrl: safeUrlOrEmpty(author.avatarUrl),
        caption: trimmed,
        mediaUrl,
        mediaType,
        shareSlug,
        likesCount: 0,
        commentsCount: 0,
        repostsCount: 0,
        isEdited: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (uploadedItems.length > 0) postDoc.mediaItems = uploadedItems;
      if (primaryThumbnailUrl) postDoc.thumbnailUrl = primaryThumbnailUrl;
      if (primaryDurationSec !== undefined) postDoc.durationSec = primaryDurationSec;
      if (uploadedPaths.length > 0) postDoc.storagePaths = uploadedPaths.slice(0, 12);

      const batch = writeBatch(db);
      batch.set(doc(db, 'posts', postId), postDoc);
      batch.update(doc(db, 'users', author.id), {
        postsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      uploadedRecords.forEach((rec) => {
        void recordMediaAssetSafe(author.id, rec, postId, rec.mediaType === 'video' ? 'post_video' : 'post_photo');
      });

      options?.onProgress?.(100);

      // Notify followers & mentioned users (non-blocking)
      notifyFollowersOfNewPostSafe(author, postId, shareSlug, trimmed).catch(() => {});
      notifyMentionsSafe(author, trimmed, postId, shareSlug).catch(() => {});

      const snap = await getDoc(doc(db, 'posts', postId));
      return mapPostDoc((snap.data() || {}) as Record<string, unknown>, postId);
    } catch (error) {
      // Never leave orphaned Storage/Cloudinary files or create broken posts when an upload or publish fails.
      await Promise.all(
        uploadedTargets.map((t) =>
          deleteMediaAssetSafe({
            uid: author.id,
            pathOrUrl: t.pathOrUrl,
            publicId: t.publicId,
            resourceType: t.resourceType,
          })
        )
      );
      if (
        error instanceof Error &&
        (error.name === 'MediaOperationError' ||
          error.message.includes('Write a caption') ||
          error.message.includes('Upload canceled') ||
          error.message.includes('Could not verify'))
      ) {
        throw error;
      }
      logMediaDiagnostic({
        operation: 'createPost',
        errorCode:
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code: unknown }).code || 'firestore/create-failed')
            : 'firestore/create-failed',
        errorMessage: error instanceof Error ? error.message : String(error),
        authReady: Boolean(auth.currentUser),
        authUid: auth.currentUser?.uid || null,
        rejectedBy: 'firestore',
        timestamp: new Date().toISOString(),
      });
      handleFirestoreError(error, OperationType.CREATE, 'posts');
    }
  },

  async updatePost(postId, caption) {
    const trimmed = caption.trim().slice(0, LIMITS.captionMax);
    try {
      const ref = doc(db, 'posts', postId);
      await updateDoc(ref, {
        caption: trimmed,
        isEdited: true,
        updatedAt: serverTimestamp(),
      });
      const updated = await getDoc(ref);
      return mapPostDoc((updated.data() || {}) as Record<string, unknown>, postId);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `posts/${postId}`);
    }
  },

  async deletePost(postId, authorId) {
    try {
      const postRef = doc(db, 'posts', postId);
      const snap = await getDoc(postRef).catch(() => null);
      const data = snap?.exists() ? (snap.data() as Record<string, unknown>) : null;

      const batch = writeBatch(db);
      batch.delete(postRef);
      batch.update(doc(db, 'users', authorId), {
        postsCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      if (data) {
        const targets = new Map<string, { pathOrUrl?: string; publicId?: string; resourceType?: 'image' | 'video' | 'raw' }>();
        const addTarget = (pathOrUrl?: string, publicId?: string, resourceType?: 'image' | 'video' | 'raw') => {
          const key = publicId || pathOrUrl || '';
          if (!key) return;
          targets.set(key, { pathOrUrl, publicId, resourceType });
        };
        if (Array.isArray(data.storagePaths)) {
          data.storagePaths.forEach((p) => {
            if (typeof p === 'string' && p) {
              addTarget(p, p.startsWith('clicksy/') ? p : undefined);
            }
          });
        }
        if (typeof data.mediaUrl === 'string' && data.mediaUrl) {
          addTarget(data.mediaUrl, undefined, data.mediaType === 'video' ? 'video' : 'image');
        }
        if (typeof data.thumbnailUrl === 'string' && data.thumbnailUrl) {
          addTarget(data.thumbnailUrl, undefined, 'image');
        }
        if (Array.isArray(data.mediaItems)) {
          data.mediaItems.forEach((item) => {
            if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              const resType: 'image' | 'video' = obj.type === 'video' ? 'video' : 'image';
              if (typeof obj.publicId === 'string' && obj.publicId) {
                addTarget(typeof obj.url === 'string' ? obj.url : undefined, obj.publicId, resType);
              } else if (typeof obj.storagePath === 'string' && obj.storagePath) {
                addTarget(obj.storagePath, undefined, resType);
              }
              if (typeof obj.url === 'string' && obj.url) addTarget(obj.url, undefined, resType);
              if (typeof obj.thumbnailUrl === 'string' && obj.thumbnailUrl) addTarget(obj.thumbnailUrl, undefined, 'image');
            }
          });
        }
        await Promise.all(
          Array.from(targets.values()).map((t) =>
            deleteMediaAssetSafe({
              uid: authorId,
              pathOrUrl: t.pathOrUrl,
              publicId: t.publicId,
              resourceType: t.resourceType,
            })
          )
        );
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `posts/${postId}`);
    }
  },

  async toggleLike(actor, post) {
    const likeRef = doc(db, 'posts', post.id, 'likes', actor.id);
    const postRef = doc(db, 'posts', post.id);
    try {
      const snap = await getDoc(likeRef);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.delete(likeRef);
        batch.update(postRef, { likesCount: increment(-1) });
        await batch.commit();
        return { isLiked: false, likesCount: Math.max(0, post.likesCount - 1) };
      }

      if (post.author?.id && post.author.id !== actor.id) {
        const blockState = await checkBlockedPair(actor.id, post.author.id);
        if (blockState.isBlockedByMe || blockState.hasBlockedMe) {
          throw new Error('Interaction unavailable due to block settings.');
        }
      }

      batch.set(likeRef, {
        postId: post.id,
        userId: actor.id,
        createdAt: serverTimestamp(),
      });
      batch.update(postRef, { likesCount: increment(1) });
      await batch.commit();

      if (post.author?.id) {
        await createNotificationSafe({
          recipientId: post.author.id,
          actor,
          type: 'like',
          postId: post.id,
          postSlug: post.shareSlug,
          messagePreview: 'liked your post',
        });
      }
      return { isLiked: true, likesCount: post.likesCount + 1 };
    } catch (error) {
      if (error instanceof Error && error.message.includes('block settings')) throw error;
      handleFirestoreError(error, OperationType.WRITE, `posts/${post.id}/likes/${actor.id}`);
    }
  },

  async toggleRepost(actor, post) {
    const edgeRef = doc(db, 'posts', post.id, 'reposts', actor.id);
    const indexRef = doc(db, 'reposts', `${post.id}_${actor.id}`);
    const postRef = doc(db, 'posts', post.id);
    try {
      const snap = await getDoc(edgeRef);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.delete(edgeRef);
        batch.delete(indexRef);
        batch.update(postRef, { repostsCount: increment(-1) });
        await batch.commit();
        return { isReposted: false, repostsCount: Math.max(0, post.repostsCount - 1) };
      }

      if (post.author?.id && post.author.id !== actor.id) {
        const blockState = await checkBlockedPair(actor.id, post.author.id);
        if (blockState.isBlockedByMe || blockState.hasBlockedMe) {
          throw new Error('Interaction unavailable due to block settings.');
        }
      }

      const payload = {
        postId: post.id,
        userId: actor.id,
        repostedByUsername: sanitizeUsernameCandidate(actor.username),
        repostedByDisplayName: (actor.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        createdAt: serverTimestamp(),
      };
      batch.set(edgeRef, payload);
      batch.set(indexRef, payload);
      batch.update(postRef, { repostsCount: increment(1) });
      await batch.commit();

      if (post.author?.id) {
        await createNotificationSafe({
          recipientId: post.author.id,
          actor,
          type: 'repost',
          postId: post.id,
          postSlug: post.shareSlug,
          messagePreview: 'reposted your post',
        });
      }
      return { isReposted: true, repostsCount: post.repostsCount + 1 };
    } catch (error) {
      if (error instanceof Error && error.message.includes('block settings')) throw error;
      handleFirestoreError(error, OperationType.WRITE, `posts/${post.id}/reposts/${actor.id}`);
    }
  },

  async togglePinPost(postId, _authorId, pinned) {
    try {
      const ref = doc(db, 'posts', postId);
      await updateDoc(ref, {
        isPinned: pinned,
        pinnedAt: pinned ? serverTimestamp() : null,
        updatedAt: serverTimestamp(),
      });
      return {
        isPinned: pinned,
        pinnedAt: pinned ? new Date().toISOString() : null,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `posts/${postId}`);
    }
  },

  async toggleSavePost(uid, postId) {
    const saveRef = doc(db, 'users', uid, 'savedPosts', postId);
    try {
      const snap = await getDoc(saveRef);
      if (snap.exists()) {
        await deleteDoc(saveRef);
        return { isSaved: false, savedCollectionIds: [] };
      }
      await setDoc(saveRef, {
        postId,
        collectionIds: [],
        savedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { isSaved: true, savedCollectionIds: [] };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/savedPosts/${postId}`);
    }
  },

  async setPostSavedCollections(uid, postId, collectionIds) {
    const clean = Array.from(new Set(collectionIds.map((c) => c.trim()).filter(Boolean))).slice(0, 20);
    const saveRef = doc(db, 'users', uid, 'savedPosts', postId);
    try {
      const snap = await getDoc(saveRef);
      if (snap.exists()) {
        await updateDoc(saveRef, {
          collectionIds: clean,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(saveRef, {
          postId,
          collectionIds: clean,
          savedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      return { isSaved: true, savedCollectionIds: clean };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/savedPosts/${postId}`);
    }
  },

  async getSavedPosts(uid, collectionId) {
    try {
      const q = query(collection(db, 'users', uid, 'savedPosts'), orderBy('savedAt', 'desc'), limit(100));
      const snap = await getDocs(q);
      const entries = snap.docs
        .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
        .filter((entry) => {
          if (!collectionId) return true;
          const cols = Array.isArray(entry.data.collectionIds) ? entry.data.collectionIds.map(String) : [];
          return cols.includes(collectionId);
        });

      const posts: PostItem[] = [];
      for (const entry of entries) {
        const postId = String(entry.data.postId || entry.id);
        const postSnap = await getDoc(doc(db, 'posts', postId)).catch(() => null);
        if (postSnap && postSnap.exists()) {
          const cols = Array.isArray(entry.data.collectionIds)
            ? entry.data.collectionIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
            : [];
          const mapped = mapPostDoc(postSnap.data() as Record<string, unknown>, postSnap.id);
          posts.push({ ...mapped, isSaved: true, savedCollectionIds: cols });
        }
      }
      return hydrateViewerPostFlags(posts, uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `users/${uid}/savedPosts`);
    }
  },

  async getSavedCollections(uid) {
    try {
      const [colSnap, savedSnap] = await Promise.all([
        getDocs(query(collection(db, 'users', uid, 'savedCollections'), orderBy('createdAt', 'asc'), limit(50))),
        getDocs(query(collection(db, 'users', uid, 'savedPosts'), limit(100))).catch(() => null),
      ]);
      const counts = new Map<string, number>();
      savedSnap?.forEach((d) => {
        const cols = (d.data() as Record<string, unknown>).collectionIds;
        if (Array.isArray(cols)) {
          cols.forEach((cid) => {
            if (typeof cid === 'string' && cid) {
              counts.set(cid, (counts.get(cid) || 0) + 1);
            }
          });
        }
      });
      return colSnap.docs.map((d): SavedCollectionItem => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          name: typeof data.name === 'string' ? data.name : 'Collection',
          postCount: counts.get(d.id) || 0,
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `users/${uid}/savedCollections`);
    }
  },

  async createSavedCollection(uid, name) {
    const clean = name.trim().slice(0, 40);
    if (!clean) throw new Error('Collection name is required.');
    const colId = makeId('col');
    try {
      await setDoc(doc(db, 'users', uid, 'savedCollections', colId), {
        name: clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const now = new Date().toISOString();
      return { id: colId, name: clean, postCount: 0, createdAt: now, updatedAt: now };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}/savedCollections/${colId}`);
    }
  },

  async deleteSavedCollection(uid, collectionId) {
    try {
      const savedSnap = await getDocs(query(collection(db, 'users', uid, 'savedPosts'), limit(100))).catch(() => null);
      const batch = writeBatch(db);
      savedSnap?.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const cols = Array.isArray(data.collectionIds)
          ? data.collectionIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
          : [];
        if (cols.includes(collectionId)) {
          batch.update(d.ref, {
            collectionIds: cols.filter((c) => c !== collectionId),
            updatedAt: serverTimestamp(),
          });
        }
      });
      batch.delete(doc(db, 'users', uid, 'savedCollections', collectionId));
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/savedCollections/${collectionId}`);
    }
  },

  async hidePost(uid, postId) {
    try {
      await setDoc(doc(db, 'users', uid, 'hiddenPosts', postId), {
        postId,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}/hiddenPosts/${postId}`);
    }
  },

  async unhidePost(uid, postId) {
    try {
      await deleteDoc(doc(db, 'users', uid, 'hiddenPosts', postId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/hiddenPosts/${postId}`);
    }
  },

  async getHiddenPostIds(uid) {
    try {
      const snap = await getDocs(query(collection(db, 'users', uid, 'hiddenPosts'), limit(200)));
      return snap.docs.map((d) => d.id);
    } catch {
      return [];
    }
  },

  async muteUser(uid, target) {
    if (!target.id || target.id === uid) return;
    try {
      await setDoc(doc(db, 'users', uid, 'mutedUsers', target.id), {
        targetId: target.id,
        username: (target.username || 'member').slice(0, 32),
        displayName: (target.displayName || 'Member').slice(0, 48),
        avatarUrl: safeUrlOrEmpty(target.avatarUrl || ''),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}/mutedUsers/${target.id}`);
    }
  },

  async unmuteUser(uid, targetId) {
    try {
      await deleteDoc(doc(db, 'users', uid, 'mutedUsers', targetId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/mutedUsers/${targetId}`);
    }
  },

  async getMutedUsers(uid) {
    try {
      const snap = await getDocs(query(collection(db, 'users', uid, 'mutedUsers'), limit(100)));
      return snap.docs
        .map((d): MutedUserItem => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            username: typeof data.username === 'string' ? data.username : 'member',
            displayName: typeof data.displayName === 'string' ? data.displayName : 'Member',
            avatarUrl: safeUrlOrEmpty(typeof data.avatarUrl === 'string' ? data.avatarUrl : ''),
            createdAt: toIso(data.createdAt),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } catch {
      return [];
    }
  },

  async getComments(postId, viewerId) {
    try {
      const q = query(collection(db, 'posts', postId, 'comments'), orderBy('createdAt', 'asc'), limit(80));
      const snap = await getDocs(q);
      const base = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          postId,
          content: typeof data.content === 'string' ? data.content : '',
          author: {
            id: typeof data.authorId === 'string' ? data.authorId : '',
            username: typeof data.authorUsername === 'string' ? data.authorUsername : 'member',
            displayName: typeof data.authorDisplayName === 'string' ? data.authorDisplayName : 'Member',
            bio: '',
            location: '',
            interests: [],
            avatarUrl: safeUrlOrEmpty(typeof data.authorAvatarUrl === 'string' ? data.authorAvatarUrl : ''),
            followersCount: 0,
            followingCount: 0,
            postsCount: 0,
            isOnline: false,
            lastSeen: toIso(data.createdAt),
            createdAt: toIso(data.createdAt),
          },
          parentCommentId: typeof data.parentCommentId === 'string' && data.parentCommentId ? data.parentCommentId : undefined,
          replyToUsername: typeof data.replyToUsername === 'string' && data.replyToUsername ? data.replyToUsername : undefined,
          likesCount: typeof data.likesCount === 'number' && data.likesCount >= 0 ? data.likesCount : 0,
          isLiked: false,
          createdAt: toIso(data.createdAt),
        };
      });

      if (!viewerId || base.length === 0) return base;
      const hydrated = await Promise.all(
        base.map(async (cmt) => {
          const likeSnap = await getDoc(doc(db, 'posts', postId, 'comments', cmt.id, 'likes', viewerId)).catch(() => null);
          return { ...cmt, isLiked: Boolean(likeSnap && likeSnap.exists()) };
        })
      );
      return hydrated;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `posts/${postId}/comments`);
    }
  },

  async toggleCommentLike(actor, postId, commentId, currentLikesCount) {
    const likeRef = doc(db, 'posts', postId, 'comments', commentId, 'likes', actor.id);
    const commentRef = doc(db, 'posts', postId, 'comments', commentId);
    try {
      const snap = await getDoc(likeRef);
      const batch = writeBatch(db);
      if (snap.exists()) {
        batch.delete(likeRef);
        batch.update(commentRef, { likesCount: increment(-1) });
        await batch.commit();
        return { isLiked: false, likesCount: Math.max(0, currentLikesCount - 1) };
      }
      batch.set(likeRef, {
        postId,
        commentId,
        userId: actor.id,
        createdAt: serverTimestamp(),
      });
      batch.update(commentRef, { likesCount: increment(1) });
      await batch.commit();
      return { isLiked: true, likesCount: currentLikesCount + 1 };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `posts/${postId}/comments/${commentId}/likes/${actor.id}`);
    }
  },

  async addComment(actor, post, content, replyTo) {
    const trimmed = content.trim().slice(0, LIMITS.commentMax);
    if (!trimmed) throw new Error('Write a comment first.');
    const commentId = makeId('cmt');
    const commentRef = doc(db, 'posts', post.id, 'comments', commentId);
    const postRef = doc(db, 'posts', post.id);
    try {
      if (post.author?.id && post.author.id !== actor.id) {
        const blockState = await checkBlockedPair(actor.id, post.author.id);
        if (blockState.isBlockedByMe || blockState.hasBlockedMe) {
          throw new Error('You cannot comment on this post.');
        }
      }

      const payload: Record<string, unknown> = {
        postId: post.id,
        authorId: actor.id,
        authorUsername: sanitizeUsernameCandidate(actor.username),
        authorDisplayName: (actor.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        authorAvatarUrl: safeUrlOrEmpty(actor.avatarUrl),
        content: trimmed,
        likesCount: 0,
        createdAt: serverTimestamp(),
      };
      if (replyTo?.parentCommentId) {
        payload.parentCommentId = replyTo.parentCommentId.slice(0, 128);
        payload.replyToUsername = sanitizeUsernameCandidate(replyTo.replyToUsername);
      }

      const batch = writeBatch(db);
      batch.set(commentRef, payload);
      batch.update(postRef, { commentsCount: increment(1) });
      await batch.commit();

      const notifiedIds: string[] = [];
      if (replyTo?.replyToAuthorId && replyTo.replyToAuthorId !== actor.id) {
        notifiedIds.push(replyTo.replyToAuthorId);
        await createNotificationSafe({
          recipientId: replyTo.replyToAuthorId,
          actor,
          type: 'reply',
          postId: post.id,
          postSlug: post.shareSlug,
          messagePreview: 'replied to your comment',
        });
      }
      if (post.author?.id && post.author.id !== actor.id && !notifiedIds.includes(post.author.id)) {
        notifiedIds.push(post.author.id);
        await createNotificationSafe({
          recipientId: post.author.id,
          actor,
          type: 'comment',
          postId: post.id,
          postSlug: post.shareSlug,
          messagePreview: 'commented on your post',
        });
      }
      notifyMentionsSafe(actor, trimmed, post.id, post.shareSlug, notifiedIds).catch(() => {});

      return {
        comment: {
          id: commentId,
          postId: post.id,
          content: trimmed,
          author: actor,
          parentCommentId: replyTo?.parentCommentId,
          replyToUsername: replyTo?.replyToUsername,
          likesCount: 0,
          isLiked: false,
          createdAt: new Date().toISOString(),
        },
        commentsCount: post.commentsCount + 1,
      };
    } catch (error) {
      if (error instanceof Error && error.message.includes('cannot comment')) throw error;
      handleFirestoreError(error, OperationType.CREATE, `posts/${post.id}/comments/${commentId}`);
    }
  },

  async deleteComment(postId, commentId) {
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'posts', postId, 'comments', commentId));
      batch.update(doc(db, 'posts', postId), { commentsCount: increment(-1) });
      await batch.commit();
      const postSnap = await getDoc(doc(db, 'posts', postId));
      const count = Number((postSnap.data() as Record<string, unknown> | undefined)?.commentsCount || 0);
      return { commentsCount: Math.max(0, count) };
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `posts/${postId}/comments/${commentId}`);
    }
  },

  async sharePostToUser(actor, post, recipientId, note) {
    const blockState = await checkBlockedPair(actor.id, recipientId);
    if (blockState.isBlockedByMe || blockState.hasBlockedMe) {
      throw new Error('Messaging is unavailable for this user.');
    }
    const conv = await this.getOrCreateConversation(actor.id, recipientId);
    const msgId = makeId('msg');
    const cleanNote = (note.trim() || 'Shared a post with you').slice(0, LIMITS.messageMax);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', conv.id, 'messages', msgId), {
        conversationId: conv.id,
        senderId: actor.id,
        text: cleanNote,
        mediaUrl: '',
        mediaType: 'none',
        sharedPostSlug: post.shareSlug.slice(0, 32),
        sharedPostCaption: post.caption.slice(0, 200),
        sharedPostAuthorUsername: sanitizeUsernameCandidate(post.author?.username || 'member'),
        readBy: [actor.id],
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'conversations', conv.id), {
        lastMessageText: cleanNote.slice(0, 200),
        lastMessageMediaType: 'none',
        lastMessageSenderId: actor.id,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'conversations', conv.id, 'members', recipientId), {
        unreadCount: increment(1),
      });
      await batch.commit();

      await createNotificationSafe({
        recipientId,
        actor,
        type: 'share',
        postId: post.id,
        postSlug: post.shareSlug,
        conversationId: conv.id,
        messagePreview: 'Shared a post with you.',
      });
      return { conversationId: conv.id };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `conversations/${conv.id}/messages/${msgId}`);
    }
  },

  async getConversations(uid) {
    try {
      const q = query(
        collection(db, 'conversations'),
        where('participantIds', 'array-contains', uid),
        limit(40)
      );
      const snap = await getDocs(q);
      const items = await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data() as Record<string, unknown>;
          const participants = Array.isArray(data.participantIds) ? data.participantIds.map(String) : [];
          const peerId = participants.find((id) => id !== uid) || '';
          const [peer, memberSnap, peerMemberSnap] = await Promise.all([
            fetchUserById(peerId),
            getDoc(doc(db, 'conversations', d.id, 'members', uid)).catch(() => null),
            peerId ? getDoc(doc(db, 'conversations', d.id, 'members', peerId)).catch(() => null) : Promise.resolve(null),
          ]);
          const memberData = memberSnap?.exists()
            ? (memberSnap.data() as Record<string, unknown>)
            : null;
          const peerMemberData = peerMemberSnap?.exists()
            ? (peerMemberSnap.data() as Record<string, unknown>)
            : null;
          const unreadCount = memberData ? Number(memberData.unreadCount || 0) : 0;
          const chatTheme = normalizeChatTheme(memberData?.chatTheme);
          const isMuted = Boolean(memberData?.isMuted);
          const clearedAt = memberData?.clearedAt ? toIso(memberData.clearedAt) : null;
          const peerLastReadAt = peerMemberData?.lastReadAt ? toIso(peerMemberData.lastReadAt) : null;
          const lastText = typeof data.lastMessageText === 'string' ? data.lastMessageText : '';
          const rawLastMedia = data.lastMessageMediaType;
          const lastMedia: ChatMessage['mediaType'] =
            rawLastMedia === 'image' || rawLastMedia === 'video' || rawLastMedia === 'audio'
              ? rawLastMedia
              : 'none';
          const lastAt = toIso(data.lastMessageAt);
          const clearedMs = clearedAt ? Date.parse(clearedAt) : 0;
          const isLastHiddenByClear = Boolean(clearedMs && Date.parse(lastAt) <= clearedMs);
          return {
            id: d.id,
            peer,
            lastMessage: !isLastHiddenByClear && (lastText || lastMedia !== 'none')
              ? {
                  id: `${d.id}_last`,
                  conversationId: d.id,
                  sender: null,
                  text: lastText,
                  mediaUrl: '',
                  mediaType: lastMedia,
                  sharedPost: null,
                  readBy: [],
                  createdAt: lastAt,
                }
              : null,
            lastMessageAt: lastAt,
            unreadCount,
            chatTheme,
            isMuted,
            clearedAt,
            peerLastReadAt,
          } satisfies ConversationItem;
        })
      );
      return items.sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'conversations');
    }
  },

  async getOrCreateConversation(uid, peerId) {
    if (uid === peerId) throw new Error('You cannot message yourself.');
    const sorted = [uid, peerId].sort();
    const convId = `${sorted[0]}_${sorted[1]}`;
    const convRef = doc(db, 'conversations', convId);

    try {
      const existingSnap = await getDoc(convRef).catch(() => null);
      if (!existingSnap || !existingSnap.exists()) {
        const blockState = await checkBlockedPair(uid, peerId);
        if (blockState.isBlockedByMe) {
          throw new Error('Unblock this user before sending them a message.');
        }
        if (blockState.hasBlockedMe) {
          throw new Error('Messaging is unavailable for this user.');
        }

        const batch = writeBatch(db);
        batch.set(convRef, {
          participantIds: sorted,
          participantKey: `${sorted[0]}:${sorted[1]}`,
          lastMessageText: '',
          lastMessageMediaType: 'none',
          lastMessageSenderId: '',
          lastMessageAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'conversations', convId, 'members', sorted[0]), {
          userId: sorted[0],
          unreadCount: 0,
          lastReadAt: serverTimestamp(),
          joinedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'conversations', convId, 'members', sorted[1]), {
          userId: sorted[1],
          unreadCount: 0,
          lastReadAt: serverTimestamp(),
          joinedAt: serverTimestamp(),
        });
        await batch.commit();
      }

      const [peer, memberSnap, peerMemberSnap] = await Promise.all([
        fetchUserById(peerId),
        getDoc(doc(db, 'conversations', convId, 'members', uid)).catch(() => null),
        getDoc(doc(db, 'conversations', convId, 'members', peerId)).catch(() => null),
      ]);
      const memberData = memberSnap?.exists() ? (memberSnap.data() as Record<string, unknown>) : null;
      const peerMemberData = peerMemberSnap?.exists() ? (peerMemberSnap.data() as Record<string, unknown>) : null;
      const chatTheme = normalizeChatTheme(memberData?.chatTheme);
      return {
        id: convId,
        peer,
        lastMessage: null,
        lastMessageAt: new Date().toISOString(),
        unreadCount: 0,
        chatTheme,
        isMuted: Boolean(memberData?.isMuted),
        clearedAt: memberData?.clearedAt ? toIso(memberData.clearedAt) : null,
        peerLastReadAt: peerMemberData?.lastReadAt ? toIso(peerMemberData.lastReadAt) : null,
      };
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Unblock this user') || error.message.includes('Messaging is unavailable'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `conversations/${convId}`);
    }
  },

  async getMessages(conversationId, uid) {
    try {
      const convSnap = await getDoc(doc(db, 'conversations', conversationId));
      const participants = convSnap.exists()
        ? ((convSnap.data() as Record<string, unknown>).participantIds as string[]) || []
        : [];
      const senderMap = new Map<string, UserProfile>();
      await Promise.all(
        participants.map(async (id) => {
          const u = await fetchUserById(id);
          if (u) senderMap.set(id, u);
        })
      );

      const q = query(
        collection(db, 'conversations', conversationId, 'messages'),
        orderBy('createdAt', 'asc'),
        limit(120)
      );
      const snap = await getDocs(q);
      const msgs = snap.docs.map((d) => mapMessageDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id, senderMap));

      await this.markConversationRead(conversationId, uid);
      return msgs;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `conversations/${conversationId}/messages`);
    }
  },

  async sendMessage(sender, conversation, text, mediaFile, options) {
    const peerId = conversation.peer?.id || '';
    if (peerId) {
      const blockState = await checkBlockedPair(sender.id, peerId);
      if (blockState.isBlockedByMe) {
        throw new Error('Unblock this user to send messages.');
      }
      if (blockState.hasBlockedMe) {
        throw new Error('Messaging is unavailable for this conversation.');
      }
    }

    const trimmed = text.trim().slice(0, LIMITS.messageMax);
    let mediaUrl = '';
    let mediaType: ChatMessage['mediaType'] = 'none';
    let uploadedStoragePath = '';
    let uploadedMedia: UploadMediaResult | null = null;
    const durationSec =
      typeof options?.durationSec === 'number' && Number.isFinite(options.durationSec)
        ? Math.max(0, Math.min(600, Math.round(options.durationSec)))
        : undefined;

    if (options?.mediaUrl) {
      const safeExternal = safeUrlOrEmpty(options.mediaUrl);
      if (!safeExternal) throw new Error('Invalid media URL.');
      mediaUrl = safeExternal;
      mediaType = options.mediaType === 'audio' ? 'audio' : 'image';
    } else if (mediaFile) {
      const isAudio = options?.mediaType === 'audio' || mediaFile.type.startsWith('audio/');
      const uploaded = await uploadUserMedia({
        uid: sender.id,
        file: mediaFile,
        category: 'chat-media',
        conversationId: conversation.id,
        relatedId: conversation.id,
        prefix: isAudio ? 'vm' : 'dm',
        expectedKind: isAudio ? 'audio' : undefined,
        onProgress: options?.onProgress,
        signal: options?.signal,
      });
      uploadedMedia = uploaded;
      uploadedStoragePath = uploaded.storagePath || '';
      mediaUrl = safeUrlOrEmpty(uploaded.url);
      mediaType = isAudio ? 'audio' : uploaded.mediaType === 'video' ? 'video' : uploaded.mediaType === 'audio' ? 'audio' : 'image';
    }

    if (!trimmed && !mediaUrl) throw new Error('Write a message or attach media.');

    const msgId = makeId('msg');
    try {
      const messageDoc: Record<string, unknown> = {
        conversationId: conversation.id,
        senderId: sender.id,
        text: trimmed,
        mediaUrl,
        mediaType,
        sharedPostSlug: '',
        sharedPostCaption: '',
        sharedPostAuthorUsername: '',
        readBy: [sender.id],
        createdAt: serverTimestamp(),
      };
      if (mediaType === 'audio' && durationSec !== undefined) {
        messageDoc.mediaDurationSec = durationSec;
      }

      const lastSummary =
        trimmed ||
        options?.mediaSummary ||
        (mediaType === 'audio'
          ? 'Sent a voice message'
          : mediaType === 'video'
            ? 'Sent a video'
            : 'Sent an image');

      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), messageDoc);
      batch.update(doc(db, 'conversations', conversation.id), {
        lastMessageText: lastSummary.slice(0, 200),
        lastMessageMediaType: mediaType,
        lastMessageSenderId: sender.id,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (peerId) {
        batch.update(doc(db, 'conversations', conversation.id, 'members', peerId), {
          unreadCount: increment(1),
        });
      }
      await batch.commit();
      if (uploadedMedia) {
        void recordMediaAssetSafe(
          sender.id,
          uploadedMedia,
          conversation.id,
          mediaType === 'audio' ? 'message_audio' : mediaType === 'video' ? 'message_video' : 'message_photo'
        );
      }

      if (peerId) {
        // Respect recipient's per-conversation mute setting without blocking message delivery.
        const peerMemberSnap = await getDoc(doc(db, 'conversations', conversation.id, 'members', peerId)).catch(() => null);
        const peerMuted = Boolean(
          peerMemberSnap?.exists() && (peerMemberSnap.data() as Record<string, unknown>).isMuted
        );
        if (!peerMuted) {
          // Never expose private message text inside notifications.
          await createNotificationSafe({
            recipientId: peerId,
            actor: sender,
            type: 'message',
            conversationId: conversation.id,
            messagePreview: 'You received a new message.',
          });
        }
      }

      return {
        id: msgId,
        conversationId: conversation.id,
        sender,
        text: trimmed,
        mediaUrl,
        mediaType,
        mediaDurationSec: mediaType === 'audio' ? durationSec : undefined,
        mediaThumbnailUrl: uploadedMedia?.thumbnailUrl,
        mediaPublicId: uploadedMedia?.publicId,
        sharedPost: null,
        readBy: [sender.id],
        createdAt: new Date().toISOString(),
      };
    } catch (error) {
      if (uploadedMedia) {
        void deleteMediaAssetSafe({
          uid: sender.id,
          pathOrUrl: uploadedStoragePath || mediaUrl,
          publicId: uploadedMedia.publicId,
          resourceType: mediaType === 'image' ? 'image' : 'video',
        });
      }
      handleFirestoreError(error, OperationType.CREATE, `conversations/${conversation.id}/messages/${msgId}`);
    }
  },

  async markConversationRead(conversationId, uid) {
    try {
      const memberRef = doc(db, 'conversations', conversationId, 'members', uid);
      await updateDoc(memberRef, {
        unreadCount: 0,
        lastReadAt: serverTimestamp(),
      });
      const q = query(collection(db, 'conversations', conversationId, 'messages'), orderBy('createdAt', 'desc'), limit(25));
      const snap = await getDocs(q);
      const batch = writeBatch(db);
      let updates = 0;
      snap.forEach((d) => {
        const readBy = Array.isArray(d.data().readBy) ? (d.data().readBy as string[]) : [];
        if (!readBy.includes(uid) && readBy.length < 2) {
          batch.update(d.ref, { readBy: arrayUnion(uid) });
          updates += 1;
        }
      });
      if (updates > 0) await batch.commit();

      // Also mark message-type notifications for this conversation as read.
      const notifQ = query(
        collection(db, 'notifications'),
        where('recipientId', '==', uid),
        where('conversationId', '==', conversationId),
        where('isRead', '==', false),
        limit(50)
      );
      const notifSnap = await getDocs(notifQ).catch(() => null);
      if (notifSnap && !notifSnap.empty) {
        const nBatch = writeBatch(db);
        let nCount = 0;
        notifSnap.forEach((d) => {
          if ((d.data() as Record<string, unknown>).type === 'message') {
            nBatch.update(d.ref, { isRead: true });
            nCount += 1;
          }
        });
        if (nCount > 0) await nBatch.commit().catch(() => {});
      }
    } catch {
      // Non-blocking read receipt sync
    }
  },

  async updateConversationTheme(conversationId, uid, theme) {
    const safeTheme = normalizeChatTheme(theme);
    try {
      const memberRef = doc(db, 'conversations', conversationId, 'members', uid);
      await updateDoc(memberRef, { chatTheme: safeTheme });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
    }
  },

  async updateConversationMuted(conversationId, uid, isMuted) {
    try {
      const memberRef = doc(db, 'conversations', conversationId, 'members', uid);
      await updateDoc(memberRef, { isMuted: Boolean(isMuted) });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
    }
  },

  async clearConversationForUser(conversationId, uid) {
    try {
      const memberRef = doc(db, 'conversations', conversationId, 'members', uid);
      await updateDoc(memberRef, { clearedAt: serverTimestamp() });
      const snap = await getDoc(memberRef);
      const data = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      return data?.clearedAt ? toIso(data.clearedAt) : new Date().toISOString();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversationId}/members/${uid}`);
    }
  },

  subscribeToConversationTheme(conversationId, uid, onChange) {
    const memberRef = doc(db, 'conversations', conversationId, 'members', uid);
    return onSnapshot(
      memberRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, unknown>;
        onChange(normalizeChatTheme(data.chatTheme));
      },
      () => {
        // Non-blocking theme sync listener
      }
    );
  },

  subscribeToConversationMemberState(conversationId, uid, onChange) {
    const memberRef = doc(db, 'conversations', conversationId, 'members', uid);
    return onSnapshot(
      memberRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, unknown>;
        onChange({
          chatTheme: normalizeChatTheme(data.chatTheme),
          isMuted: Boolean(data.isMuted),
          clearedAt: data.clearedAt ? toIso(data.clearedAt) : null,
        });
      },
      () => {
        // Non-blocking member preference sync listener
      }
    );
  },

  subscribeToPeerReadReceipt(conversationId, peerId, onChange) {
    const peerRef = doc(db, 'conversations', conversationId, 'members', peerId);
    return onSnapshot(
      peerRef,
      (snap) => {
        if (!snap.exists()) {
          onChange(null);
          return;
        }
        const data = snap.data() as Record<string, unknown>;
        onChange(data.lastReadAt ? toIso(data.lastReadAt) : null);
      },
      () => {
        // Non-blocking read-receipt sync listener
      }
    );
  },

  subscribeToConversations(uid, onChange) {
    const q = query(collection(db, 'conversations'), where('participantIds', 'array-contains', uid), limit(40));
    return onSnapshot(
      q,
      async () => {
        try {
          const refreshed = await firestoreAdapter.getConversations(uid);
          onChange(refreshed);
        } catch {
          // Handled inside getConversations
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'conversations');
      }
    );
  },

  subscribeToMessages(conversationId, onChange) {
    // Load the 60 most recent messages (descending) and reverse for chronological display.
    // Prevents long conversations from cutting off recent messages and halves initial read count.
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    return onSnapshot(
      q,
      async (snap) => {
        const senderMap = new Map<string, UserProfile>();
        const uniqueSenders = Array.from(new Set(snap.docs.map((d) => String(d.data().senderId || '')).filter(Boolean)));
        await Promise.all(
          uniqueSenders.map(async (id) => {
            const u = await fetchUserById(id);
            if (u) senderMap.set(id, u);
          })
        );
        const items = snap.docs
          .slice()
          .reverse()
          .map((d) =>
            mapMessageDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id, senderMap)
          );
        onChange(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `conversations/${conversationId}/messages`);
      }
    );
  },

  // ---------------------------------------------------------
  // WebRTC Voice & Video Call Signaling
  // ---------------------------------------------------------
  async createCall({ caller, callee, conversationId, type, offer }) {
    const blockState = await checkBlockedPair(caller.id, callee.id);
    if (blockState.isBlockedByMe) {
      throw new Error('Unblock this user before placing a call.');
    }
    if (blockState.hasBlockedMe) {
      throw new Error('You cannot call this user.');
    }
    const callId = makeId('call');
    try {
      await setDoc(doc(db, 'calls', callId), {
        callerId: caller.id,
        callerUsername: sanitizeUsernameCandidate(caller.username),
        callerDisplayName: (caller.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        callerAvatarUrl: safeUrlOrEmpty(caller.avatarUrl),
        calleeId: callee.id,
        calleeUsername: sanitizeUsernameCandidate(callee.username),
        calleeDisplayName: (callee.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        calleeAvatarUrl: safeUrlOrEmpty(callee.avatarUrl),
        conversationId: (conversationId || '').slice(0, 128),
        type,
        status: 'ringing',
        participantIds: [caller.id, callee.id],
        offer,
        startedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const snap = await getDoc(doc(db, 'calls', callId));
      return mapCallDoc((snap.data({ serverTimestamps: 'estimate' }) || {}) as Record<string, unknown>, callId);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `calls/${callId}`);
    }
  },

  async updateCall(callId, patch) {
    try {
      const payload: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (patch.status) payload.status = patch.status;
      if (patch.answer) payload.answer = patch.answer;
      if (patch.status === 'accepted') payload.answeredAt = serverTimestamp();
      if (patch.status === 'declined' || patch.status === 'ended' || patch.status === 'missed') {
        payload.endedAt = serverTimestamp();
      }
      if (patch.endedBy) payload.endedBy = patch.endedBy.slice(0, 128);
      await updateDoc(doc(db, 'calls', callId), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `calls/${callId}`);
    }
  },

  async addCallIceCandidate(callId, role, candidate) {
    const subcol = role === 'caller' ? 'callerCandidates' : 'calleeCandidates';
    const candId = makeId('ice');
    try {
      await setDoc(doc(db, 'calls', callId, subcol, candId), {
        candidate: String(candidate.candidate || '').slice(0, 4096),
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: typeof candidate.sdpMLineIndex === 'number' ? Math.trunc(candidate.sdpMLineIndex) : null,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal candidate drop
    }
  },

  subscribeToIncomingCalls(uid, onCall) {
    const q = query(
      collection(db, 'calls'),
      where('participantIds', 'array-contains', uid),
      limit(10)
    );
    return onSnapshot(
      q,
      (snap) => {
        const incoming = snap.docs
          .map((d) => mapCallDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id))
          .filter((c) => c.calleeId === uid && c.status === 'ringing')
          .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
        onCall(incoming);
      },
      () => {
        // Non-blocking listener error while unauthenticated/transitioning
      }
    );
  },

  subscribeToCall(callId, onChange) {
    return onSnapshot(
      doc(db, 'calls', callId),
      (snap) => {
        if (!snap.exists()) {
          onChange(null);
          return;
        }
        onChange(mapCallDoc(snap.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, snap.id));
      },
      () => {
        onChange(null);
      }
    );
  },

  subscribeToIceCandidates(callId, role, onCandidate) {
    const subcol = role === 'caller' ? 'callerCandidates' : 'calleeCandidates';
    const q = query(collection(db, 'calls', callId, subcol), limit(100));
    return onSnapshot(
      q,
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type === 'added') {
            const d = change.doc.data() as Record<string, unknown>;
            if (typeof d.candidate === 'string' && d.candidate) {
              onCandidate({
                candidate: d.candidate,
                sdpMid: typeof d.sdpMid === 'string' ? d.sdpMid : null,
                sdpMLineIndex: typeof d.sdpMLineIndex === 'number' ? d.sdpMLineIndex : null,
              });
            }
          }
        });
      },
      () => {}
    );
  },

  async createMissedCallNotification(caller, calleeId, conversationId, callType) {
    await createNotificationSafe({
      recipientId: calleeId,
      actor: caller,
      type: 'missed_call',
      conversationId,
      messagePreview: callType === 'video' ? 'Missed video call' : 'Missed voice call',
    });
  },

  async getNotifications(uid) {
    try {
      const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(80));
      const snap = await getDocs(q);
      // Keep general notifications strictly separated from direct message alerts.
      const notifications = snap.docs
        .map((d) => mapNotificationDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id))
        .filter((n) => n.type !== 'message')
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      const unreadCount = notifications.filter((n) => !n.isRead).length;
      return { notifications, unreadCount };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'notifications');
    }
  },

  async getUnreadNotificationCount(uid) {
    try {
      const q = query(
        collection(db, 'notifications'),
        where('recipientId', '==', uid),
        where('isRead', '==', false),
        limit(100)
      );
      const snap = await getDocs(q);
      return snap.docs.filter((d) => (d.data() as Record<string, unknown>).type !== 'message').length;
    } catch {
      return 0;
    }
  },

  async markNotificationRead(notificationId) {
    try {
      await updateDoc(doc(db, 'notifications', notificationId), { isRead: true });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
    }
  },

  async markAllNotificationsRead(uid) {
    try {
      // Loop in batches so accounts with >100 unread notifications are all marked read reliably.
      while (true) {
        const q = query(
          collection(db, 'notifications'),
          where('recipientId', '==', uid),
          where('isRead', '==', false),
          limit(300)
        );
        const snap = await getDocs(q);
        if (snap.empty) break;
        const batch = writeBatch(db);
        snap.forEach((d) => batch.update(d.ref, { isRead: true }));
        await batch.commit();
        if (snap.size < 300) break;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'notifications');
    }
  },

  subscribeToNotifications(uid, onChange) {
    const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(80));
    return onSnapshot(
      q,
      (snap) => {
        const notifications = snap.docs
          .map((d) => mapNotificationDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id))
          .filter((n) => n.type !== 'message')
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        const unreadCount = notifications.filter((n) => !n.isRead).length;
        onChange(notifications, unreadCount);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'notifications');
      }
    );
  },

  async getUserPassport(uid) {
    try {
      const snap = await getDoc(doc(db, 'passports', uid));
      if (!snap.exists()) return null;
      const d = snap.data() as Record<string, unknown>;
      const visRaw = (d.visibility && typeof d.visibility === 'object' ? d.visibility : {}) as Record<string, unknown>;
      const styleVal = String(d.conversationStyle || '');
      const validStyles = ['deep_talks', 'playful_banter', 'voice_notes', 'listener', 'balanced'];
      return {
        uid: String(d.uid || uid),
        personalityTraits: Array.isArray(d.personalityTraits) ? d.personalityTraits.map(String).slice(0, 6) : [],
        languages: Array.isArray(d.languages) ? d.languages.map(String).slice(0, 8) : [],
        favoriteActivities: Array.isArray(d.favoriteActivities) ? d.favoriteActivities.map(String).slice(0, 10) : [],
        travelInterests: Array.isArray(d.travelInterests) ? d.travelInterests.map(String).slice(0, 8) : [],
        conversationStyle: (validStyles.includes(styleVal) ? styleVal : '') as PersonalityPassportData['conversationStyle'],
        commonGoals: Array.isArray(d.commonGoals) ? d.commonGoals.map(String).slice(0, 6) : [],
        visibility: {
          personalityTraits: visRaw.personalityTraits !== false,
          languages: visRaw.languages !== false,
          favoriteActivities: visRaw.favoriteActivities !== false,
          travelInterests: visRaw.travelInterests !== false,
          conversationStyle: visRaw.conversationStyle !== false,
          commonGoals: visRaw.commonGoals !== false,
          hobbies: visRaw.hobbies !== false,
          musicTaste: visRaw.musicTaste === true,
        },
        updatedAt: toIso(d.updatedAt),
      };
    } catch {
      // Cross-age cohort, blocked, or missing passport fails closed without breaking profile load.
      return null;
    }
  },

  async upsertUserPassport(uid, payload) {
    try {
      const cleanList = (arr: string[], max: number) =>
        Array.from(new Set(arr.map((s) => s.trim()).filter(Boolean))).slice(0, max);
      const validStyles = ['deep_talks', 'playful_banter', 'voice_notes', 'listener', 'balanced'];
      const conversationStyle = (validStyles.includes(payload.conversationStyle)
        ? payload.conversationStyle
        : '') as PersonalityPassportData['conversationStyle'];
      const dataToWrite = {
        uid,
        personalityTraits: cleanList(payload.personalityTraits, 6),
        languages: cleanList(payload.languages, 8),
        favoriteActivities: cleanList(payload.favoriteActivities, 10),
        travelInterests: cleanList(payload.travelInterests, 8),
        conversationStyle,
        commonGoals: cleanList(payload.commonGoals, 6),
        visibility: {
          personalityTraits: Boolean(payload.visibility.personalityTraits),
          languages: Boolean(payload.visibility.languages),
          favoriteActivities: Boolean(payload.visibility.favoriteActivities),
          travelInterests: Boolean(payload.visibility.travelInterests),
          conversationStyle: Boolean(payload.visibility.conversationStyle),
          commonGoals: Boolean(payload.visibility.commonGoals),
          hobbies: Boolean(payload.visibility.hobbies),
          musicTaste: Boolean(payload.visibility.musicTaste),
        },
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'passports', uid), dataToWrite);
      invalidateRecommendationCache(uid);
      return {
        uid,
        personalityTraits: dataToWrite.personalityTraits,
        languages: dataToWrite.languages,
        favoriteActivities: dataToWrite.favoriteActivities,
        travelInterests: dataToWrite.travelInterests,
        conversationStyle: dataToWrite.conversationStyle,
        commonGoals: dataToWrite.commonGoals,
        visibility: dataToWrite.visibility,
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `passports/${uid}`);
    }
  },

  async getDismissedSuggestionIds(uid) {
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'dismissedSuggestions'), limit(200))
      );
      return snap.docs.map((d) => d.id);
    } catch {
      return [];
    }
  },

  async dismissSuggestion(uid, targetId) {
    if (!uid || !targetId || uid === targetId) return;
    try {
      await setDoc(doc(db, 'users', uid, 'dismissedSuggestions', targetId), {
        targetId,
        createdAt: serverTimestamp(),
      });
      // Remove from persisted recommendation cache in the background (non-blocking)
      deleteDoc(doc(db, 'users', uid, 'recommendations', targetId)).catch(() => {});
      invalidateRecommendationCache(uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/dismissedSuggestions/${targetId}`);
    }
  },

  async clearDismissedSuggestions(uid) {
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'dismissedSuggestions'), limit(200))
      );
      if (snap.empty) return;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      invalidateRecommendationCache(uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/dismissedSuggestions`);
    }
  },

  subscribeToNewCohortMembers(viewerId, viewerIsMinor, onNewMember) {
    if (!viewerId || typeof viewerIsMinor !== 'boolean') {
      return () => {};
    }
    let initialized = false;
    const seenIds = new Set<string>();
    try {
      const q = query(
        collection(db, 'users'),
        where('isMinor', '==', viewerIsMinor),
        orderBy('createdAt', 'desc'),
        limit(10)
      );
      return onSnapshot(
        q,
        (snap) => {
          if (!initialized) {
            snap.docs.forEach((d) => seenIds.add(d.id));
            initialized = true;
            return;
          }
          let foundNew = false;
          for (const change of snap.docChanges()) {
            if (change.type !== 'added') continue;
            const id = change.doc.id;
            if (!id || id === viewerId || seenIds.has(id)) continue;
            seenIds.add(id);
            const data = change.doc.data() as Record<string, unknown>;
            if (data.accountStatus && data.accountStatus !== 'active') continue;
            if (data.allowDiscovery === false) continue;
            foundNew = true;
            invalidateRecommendationCache(viewerId);
            emitRecommendationsChanged('new_member_joined');
            onNewMember(id);
          }
          if (!foundNew) {
            snap.docs.forEach((d) => seenIds.add(d.id));
          }
        },
        () => {
          // Graceful no-op if composite index users(isMinor, createdAt desc) is still building
        }
      );
    } catch {
      return () => {};
    }
  },

  async discoverConnections(viewer, options) {
    // Always verify & sync the cohort flag actually stored on `users/{viewer.id}` in Firestore
    // before running `where('isMinor', '==', viewerIsMinor)` so legacy/missing-flag accounts
    // never trigger a rule permission-denied error.
    const viewerIsMinor = await ensureViewerCohortInFirestore(viewer.id);

    if (viewerIsMinor === null) {
      // Fail closed when viewer age cohort is unknown so minors and adults stay strictly separated
      return [];
    }

    const maxItems = Math.min(24, Math.max(1, options?.limit ?? 20));
    const term = (options?.searchQuery || '').trim().toLowerCase();
    const extraExclude = new Set<string>(options?.excludeIds || []);
    const excludeFollowing = Boolean(options?.excludeFollowing);
    const shuffleSeed = options?.shuffleSeed ?? 0;

    // Serve cached recommendations briefly when navigating between Home & Discover without manual refresh
    const canUseCache = !term && shuffleSeed === 0 && extraExclude.size === 0;
    const cacheKey = `${viewer.id}|${excludeFollowing ? 'nofol' : 'all'}|${buildViewerFingerprint(viewer)}`;
    if (canUseCache) {
      const hit = recommendationCache.get(cacheKey);
      if (hit && Date.now() - hit.at < RECOMMENDATION_CACHE_TTL_MS) {
        return hit.items.slice(0, maxItems);
      }
    }

    const getCachedPassport = async (uid: string): Promise<PersonalityPassportData | null> => {
      const hit = passportCache.get(uid);
      if (hit && Date.now() - hit.at < PASSPORT_CACHE_TTL_MS) {
        return hit.data;
      }
      const fetched = this.getUserPassport ? await this.getUserPassport(uid).catch(() => null) : null;
      passportCache.set(uid, { at: Date.now(), data: fetched });
      return fetched;
    };

    try {
      // Dual bounded queries ensure newly registered users are NEVER missed once the cohort exceeds 100 docs,
      // while also keeping established older members discoverable. Falls back cleanly if the composite index
      // (isMinor ASC, createdAt DESC) has not been created in Firestore yet.
      const newestPromise = getDocs(
        query(collection(db, 'users'), where('isMinor', '==', viewerIsMinor), orderBy('createdAt', 'desc'), limit(40))
      ).catch(() => null);
      const establishedPromise = getDocs(
        query(collection(db, 'users'), where('isMinor', '==', viewerIsMinor), limit(60))
      ).catch(() => null);

      const [newestSnap, establishedSnap, fSnap, bIds, dIds, pendingSet, viewerPassport] = await Promise.all([
        newestPromise,
        establishedPromise,
        getDocs(query(collection(db, 'followers'), where('followerId', '==', viewer.id), limit(100))).catch(() => null),
        this.getBlockedUserIds ? this.getBlockedUserIds(viewer.id).catch(() => []) : Promise.resolve([]),
        this.getDismissedSuggestionIds ? this.getDismissedSuggestionIds(viewer.id).catch(() => []) : Promise.resolve([]),
        fetchPendingOutgoingRequestSet(viewer.id).catch(() => new Set<string>()),
        getCachedPassport(viewer.id),
      ]);

      const rawDocMap = new Map<string, Record<string, unknown>>();
      if (newestSnap) {
        newestSnap.docs.forEach((d) => rawDocMap.set(d.id, d.data() as Record<string, unknown>));
      }
      if (establishedSnap) {
        establishedSnap.docs.forEach((d) => {
          if (!rawDocMap.has(d.id)) {
            rawDocMap.set(d.id, d.data() as Record<string, unknown>);
          }
        });
      }
      if (rawDocMap.size === 0 && !newestSnap && !establishedSnap) {
        const fallbackSnap = await getDocs(
          query(collection(db, 'users'), where('isMinor', '==', viewerIsMinor), limit(100))
        );
        fallbackSnap.docs.forEach((d) => rawDocMap.set(d.id, d.data() as Record<string, unknown>));
      }

      const followingSet = new Set<string>();
      fSnap?.forEach((d) => followingSet.add(String((d.data() as Record<string, unknown>).followingId || '')));
      const blockedSet = new Set<string>(bIds);
      const dismissedSet = new Set<string>(dIds);
      const seenIds = new Set<string>();

      // Strict age-cohort, discovery privacy opt-in, account status, block, dismiss, pending, and deduplication gates
      const eligible = Array.from(rawDocMap.entries())
        .map(([docId, rawData]) => {
          const u = mapUserDoc(rawData, docId);
          u.isFollowing = followingSet.has(u.id);
          u.followRequestStatus = pendingSet.has(u.id) ? 'pending' : 'none';
          return u;
        })
        .filter((u) => {
          if (!u.id || seenIds.has(u.id)) return false;
          seenIds.add(u.id);
          if (u.id === viewer.id || blockedSet.has(u.id) || dismissedSet.has(u.id) || extraExclude.has(u.id)) {
            return false;
          }
          if (!isUserDiscoverable(u)) {
            return false;
          }
          if (excludeFollowing && (followingSet.has(u.id) || pendingSet.has(u.id))) {
            return false;
          }
          if (!isDiscoveryAgeCompatible(viewerIsMinor, u.age, u.isMinor)) return false;
          if (term) {
            const matched =
              u.username.toLowerCase().includes(term) ||
              u.displayName.toLowerCase().includes(term) ||
              (u.country || '').toLowerCase().includes(term) ||
              (u.hobbies || []).some((h) => h.toLowerCase().includes(term)) ||
              (u.musicTaste || []).some((m) => m.toLowerCase().includes(term)) ||
              (u.interests || []).some((i) => i.toLowerCase().includes(term));
            if (!matched) return false;
          }
          return true;
        });

      // Pre-rank using public profile overlap + recency, and always reserve hydration slots
      // for the newest eligible members so newly registered users are evaluated fairly.
      const preScored = eligible.map((u) => ({
        user: u,
        preScore: preScorePublicCandidate(viewer, u),
        joinedMs: Date.parse(u.createdAt || '') || 0,
      }));
      preScored.sort((a, b) => {
        if (b.preScore !== a.preScore) return b.preScore - a.preScore;
        if (shuffleSeed) return tieBreakHash(a.user.id, shuffleSeed) - tieBreakHash(b.user.id, shuffleSeed);
        return b.joinedMs - a.joinedMs;
      });

      const newestEligible = [...preScored]
        .sort((a, b) => b.joinedMs - a.joinedMs)
        .slice(0, 6);

      const candidateMap = new Map<string, UserProfile>();
      const primaryPoolCap = Math.min(24, Math.max(maxItems * 2, 16));
      for (const entry of preScored.slice(0, primaryPoolCap)) {
        candidateMap.set(entry.user.id, entry.user);
      }
      for (const entry of newestEligible) {
        if (candidateMap.size >= 28) break;
        candidateMap.set(entry.user.id, entry.user);
      }
      const cohortCandidates = Array.from(candidateMap.values());

      // Hydrate passports strictly via rules-protected single-doc get (respects isSameAgeCohort & blocked)
      const passportMap = new Map<string, PersonalityPassportData | null>();
      await Promise.all(
        cohortCandidates.map(async (c) => {
          const p = await getCachedPassport(c.id);
          passportMap.set(c.id, p);
        })
      );

      const recommendations: ConnectionRecommendation[] = cohortCandidates.map((candidate) => {
        const candPassport = passportMap.get(candidate.id) || null;
        // Pass real candidate traits so computeCompatibility respects BOTH sides' visibility controls,
        // then strip raw unshared arrays before returning the recommendation card.
        const rec = computeCompatibility({
          viewer,
          viewerPassport,
          candidate,
          candidatePassport: candPassport,
        });
        return {
          ...rec,
          user: stripPublicPrivateTraits(rec.user),
        };
      });

      // Rank with fair priority slots for genuine newly joined members WITHOUT altering any % Match
      const ranked = rankRecommendationsWithNewUserPriority(recommendations, {
        limit: Math.max(maxItems, 24),
        shuffleSeed,
      });

      if (canUseCache) {
        recommendationCache.set(cacheKey, { at: Date.now(), items: ranked });
        // Persist top recommendation metadata into owner-only subcollection asynchronously (non-blocking)
        if (ranked.length > 0) {
          const topToCache = ranked.slice(0, 20);
          const batch = writeBatch(db);
          topToCache.forEach((rec) => {
            const safeScore = Math.max(0, Math.min(100, Number.isFinite(rec.score) ? rec.score : 0));
            const payload: Record<string, unknown> = {
              targetId: rec.user.id,
              score: safeScore,
              reasons: (rec.reasons || []).slice(0, 3).map((r) => String(r).slice(0, 120)),
              isNewMember: Boolean(rec.isNewMember),
              sourceUpdatedAt: String(rec.user.createdAt || '').slice(0, 64),
              computedAt: serverTimestamp(),
            };
            if (typeof rec.overlapPercent === 'number' && Number.isFinite(rec.overlapPercent)) {
              payload.overlapPercent = Math.max(0, Math.min(100, rec.overlapPercent));
            }
            if (rec.compatibilityLabel) {
              payload.compatibilityLabel = String(rec.compatibilityLabel).slice(0, 80);
            }
            batch.set(doc(db, 'users', viewer.id, 'recommendations', rec.user.id), payload);
          });
          batch.commit().catch(() => {
            // Non-blocking background cache write
          });
        }
      }
      return ranked.slice(0, maxItems);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  },

  async getSuggestedConnections(viewer, options) {
    return this.discoverConnections!(viewer, {
      limit: options?.limit ?? 10,
      excludeIds: options?.excludeIds,
      excludeFollowing: true,
      shuffleSeed: options?.shuffleSeed,
    });
  },

  async getUserDatingProfile(uid) {
    try {
      const snap = await getDoc(doc(db, 'datingProfiles', uid));
      if (!snap.exists()) return null;
      const d = snap.data() as Record<string, unknown>;
      const validIntents: DatingIntent[] = ['long_term', 'casual_dating', 'open_to_both', 'getting_to_know'];
      const rawIntent = String(d.intent || 'getting_to_know');
      return {
        uid: String(d.uid || uid),
        intent: (validIntents.includes(rawIntent as DatingIntent) ? rawIntent : 'getting_to_know') as DatingIntent,
        prompt: String(d.prompt || ''),
        isActive: d.isActive !== false,
        showCountry: d.showCountry !== false,
        createdAt: toIso(d.createdAt),
        updatedAt: toIso(d.updatedAt),
      };
    } catch {
      // Blocked or non-adult accounts fail closed quietly.
      return null;
    }
  },

  async upsertUserDatingProfile(uid, payload) {
    try {
      const ref = doc(db, 'datingProfiles', uid);
      const existingSnap = await getDoc(ref).catch(() => null);
      const validIntents: DatingIntent[] = ['long_term', 'casual_dating', 'open_to_both', 'getting_to_know'];
      const intent: DatingIntent = validIntents.includes(payload.intent) ? payload.intent : 'getting_to_know';
      const prompt = payload.prompt.trim().slice(0, 240);
      const dataToWrite = {
        uid,
        intent,
        prompt,
        isActive: Boolean(payload.isActive),
        showCountry: Boolean(payload.showCountry),
        createdAt: existingSnap?.exists()
          ? (existingSnap.data() as Record<string, unknown>).createdAt || serverTimestamp()
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, dataToWrite);
      const nowIso = new Date().toISOString();
      return {
        uid,
        intent,
        prompt,
        isActive: dataToWrite.isActive,
        showCountry: dataToWrite.showCountry,
        createdAt: existingSnap?.exists()
          ? toIso((existingSnap.data() as Record<string, unknown>).createdAt)
          : nowIso,
        updatedAt: nowIso,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `datingProfiles/${uid}`);
    }
  },

  async deleteUserDatingProfile(uid) {
    try {
      await deleteDoc(doc(db, 'datingProfiles', uid));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `datingProfiles/${uid}`);
    }
  },

  async discoverDatingProfiles(viewer) {
    if (viewer.isMinor || typeof viewer.age !== 'number' || viewer.age < 18) {
      throw new Error('Adult dating discovery is strictly limited to verified 18+ accounts.');
    }
    try {
      const [datingSnap, bIds, dIds, viewerPassport] = await Promise.all([
        getDocs(query(collection(db, 'datingProfiles'), where('isActive', '==', true), limit(30))),
        this.getBlockedUserIds ? this.getBlockedUserIds(viewer.id) : Promise.resolve([]),
        this.getDismissedSuggestionIds ? this.getDismissedSuggestionIds(viewer.id).catch(() => []) : Promise.resolve([]),
        this.getUserPassport ? this.getUserPassport(viewer.id).catch(() => null) : Promise.resolve(null),
      ]);
      const blockedSet = new Set<string>(bIds);
      const dismissedSet = new Set<string>(dIds);
      const validIntents: DatingIntent[] = ['long_term', 'casual_dating', 'open_to_both', 'getting_to_know'];

      const entries: Array<{ dp: AdultDatingProfile; user: UserProfile; passport: PersonalityPassportData | null }> = [];
      await Promise.all(
        datingSnap.docs.map(async (d) => {
          const targetId = d.id;
          if (targetId === viewer.id || blockedSet.has(targetId) || dismissedSet.has(targetId)) return;
          const userSnap = await getDoc(doc(db, 'users', targetId)).catch(() => null);
          if (!userSnap?.exists()) return;
          const candidate = mapUserDoc(userSnap.data() as Record<string, unknown>, targetId);
          // Double-verify adult status before rendering
          if (candidate.isMinor || typeof candidate.age !== 'number' || candidate.age < 18) return;
          const passport = this.getUserPassport ? await this.getUserPassport(targetId).catch(() => null) : null;
          const raw = d.data() as Record<string, unknown>;
          const rawIntent = String(raw.intent || 'getting_to_know');
          const dp: AdultDatingProfile = {
            uid: targetId,
            intent: (validIntents.includes(rawIntent as DatingIntent) ? rawIntent : 'getting_to_know') as DatingIntent,
            prompt: String(raw.prompt || ''),
            isActive: raw.isActive !== false,
            showCountry: raw.showCountry !== false,
            createdAt: toIso(raw.createdAt),
            updatedAt: toIso(raw.updatedAt),
          };
          if (!dp.showCountry) {
            candidate.country = '';
          }
          entries.push({ dp, user: candidate, passport });
        })
      );

      return entries
        .map(({ dp, user: candidate, passport }) => {
          const rec = computeCompatibility({
            viewer,
            viewerPassport,
            candidate,
            candidatePassport: passport,
          });
          return {
            ...rec,
            user: stripPublicPrivateTraits(rec.user),
            datingProfile: dp,
          };
        })
        .sort((a, b) => b.score - a.score);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'datingProfiles');
    }
  },
};
