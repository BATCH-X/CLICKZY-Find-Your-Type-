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
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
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
import { HEIGHT_MAX_CM, HEIGHT_MIN_CM, type HeightUnit } from '../../constants/profileOptions.ts';
import { calculateAgeFromDob, computeProfileCompletion } from '../../utils/profileCompletion.ts';
import { filterAndRankUsers } from '../discovery/discoveryService.ts';
import { apiRequest, isSafeMediaUrl } from '../api.ts';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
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
  return isSafeMediaUrl(url) ? url.slice(0, 600) : '';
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
  const completion = computeProfileCompletion({
    country,
    hobbies,
    musicTaste,
    hasCountry,
    hasHobbies,
    hasMusicTaste,
    hasHeight,
    hasLifestyle,
  });

  // Note: dateOfBirth, heightCm, heightUnit, and lifestylePreferences are STRICTLY omitted from public mapping.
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
    profileCompletion: completion.percentage,
    avatarUrl: safeUrlOrEmpty(typeof data.avatarUrl === 'string' ? data.avatarUrl : ''),
    coverImageUrl: safeUrlOrEmpty(typeof data.coverImageUrl === 'string' ? data.coverImageUrl : ''),
    isPrivate: Boolean(data.isPrivate),
    accountStatus:
      data.accountStatus === 'suspended' || data.accountStatus === 'pending'
        ? data.accountStatus
        : 'active',
    followersCount: typeof data.followersCount === 'number' ? data.followersCount : 0,
    followingCount: typeof data.followingCount === 'number' ? data.followingCount : 0,
    postsCount: typeof data.postsCount === 'number' ? data.postsCount : 0,
    isOnline: Boolean(data.isOnline),
    lastSeen: toIso(data.lastSeen),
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

  const merged: UserProfile = {
    ...profile,
    email: typeof priv.email === 'string' ? priv.email : profile.email,
    phone: typeof priv.phone === 'string' ? priv.phone : '',
    dateOfBirth: dob,
    age: calculatedAge,
    isMinor: calculatedAge !== null ? calculatedAge < 18 : Boolean(priv.isMinor),
    heightCm: validHeight,
    heightUnit,
    lifestylePreferences,
  };

  const completion = computeProfileCompletion(merged);
  merged.hasCountry = completion.fields.country;
  merged.hasHobbies = completion.fields.hobbies;
  merged.hasMusicTaste = completion.fields.musicTaste;
  merged.hasHeight = completion.fields.height;
  merged.hasLifestyle = completion.fields.lifestyle;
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

  return {
    id,
    caption: typeof data.caption === 'string' ? data.caption : '',
    mediaUrl: safeUrlOrEmpty(typeof data.mediaUrl === 'string' ? data.mediaUrl : ''),
    mediaType: data.mediaType === 'image' || data.mediaType === 'video' ? data.mediaType : 'none',
    shareSlug: typeof data.shareSlug === 'string' ? data.shareSlug : id,
    likesCount: typeof data.likesCount === 'number' ? data.likesCount : 0,
    commentsCount: typeof data.commentsCount === 'number' ? data.commentsCount : 0,
    repostsCount: typeof data.repostsCount === 'number' ? data.repostsCount : 0,
    isEdited: Boolean(data.isEdited),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
    author,
    isLiked: Boolean(opts?.isLiked),
    isReposted: Boolean(opts?.isReposted),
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
    'new_post',
    'message',
    'share',
  ]);
  return {
    id,
    type: (validTypes.has(String(data.type)) ? data.type : 'like') as NotificationItem['type'],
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
    messagePreview: typeof data.messagePreview === 'string' ? data.messagePreview : '',
    isRead: Boolean(data.isRead),
    createdAt: toIso(data.createdAt),
  };
}

function mapMessageDoc(data: Record<string, unknown>, id: string, senderMap: Map<string, UserProfile>): ChatMessage {
  const senderId = typeof data.senderId === 'string' ? data.senderId : '';
  const sharedSlug = typeof data.sharedPostSlug === 'string' ? data.sharedPostSlug : '';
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
    mediaType: data.mediaType === 'image' || data.mediaType === 'video' ? data.mediaType : 'none',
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

async function uploadMediaViaServer(file: File, folder: 'posts' | 'avatars' | 'messages'): Promise<{
  url: string;
  mediaType: 'image' | 'video';
}> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('folder', folder);
  const res = await apiRequest<{ url: string; mediaType: 'image' | 'video' }>('/api/storage/upload', {
    method: 'POST',
    body: formData,
    isFormData: true,
  });
  return res;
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
          isOnline: true,
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      try {
        const privSnap = await getDoc(doc(db, 'userPrivate', params.uid));
        if (privSnap.exists()) {
          const hydrated = attachPrivateFieldsForOwner(profile, privSnap.data() as Record<string, unknown>);
          // One-time sync for legacy accounts missing public calculated age
          if (
            !(existingSnap.data() && 'age' in (existingSnap.data() as Record<string, unknown>)) &&
            typeof hydrated.age === 'number' &&
            hydrated.age >= 13 &&
            hydrated.age <= 120
          ) {
            updateDoc(userRef, {
              age: hydrated.age,
              isMinor: hydrated.age < 18,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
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
      throw new Error('You must be at least 13 years old to join CLICKSY.');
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
      profileCompletion: 0,
      avatarUrl,
      coverImageUrl: '',
      isPrivate: isMinor,
      isMinor,
      accountStatus: 'active',
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      isOnline: true,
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
      theme: 'dark',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'usernames', username), {
      uid: params.uid,
      username,
      createdAt: serverTimestamp(),
    });

    await batch.commit();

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
    const checks = await Promise.all(
      posts.map(async (p) => {
        const [likeSnap, repostSnap] = await Promise.all([
          getDoc(doc(db, 'posts', p.id, 'likes', viewerId)).catch(() => null),
          getDoc(doc(db, 'posts', p.id, 'reposts', viewerId)).catch(() => null),
        ]);
        return {
          ...p,
          isLiked: Boolean(likeSnap && likeSnap.exists()),
          isReposted: Boolean(repostSnap && repostSnap.exists()),
        };
      })
    );
    return checks;
  } catch {
    return posts;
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
    const notifId = makeId('ntf');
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
      messagePreview: params.messagePreview.slice(0, LIMITS.previewMax),
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Non-blocking notification failure must not break core user actions
    console.warn('Notification write warning:', err instanceof Error ? err.message : err);
  }
}

const userCache = new Map<string, UserProfile>();

async function fetchUserById(uid: string): Promise<UserProfile | null> {
  if (!uid) return null;
  const cached = userCache.get(uid);
  if (cached) return cached;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const mapped = mapUserDoc(snap.data() as Record<string, unknown>, uid);
    userCache.set(uid, mapped);
    return mapped;
  } catch {
    return null;
  }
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

      let profile = mapUserDoc(userSnap.data() as Record<string, unknown>, uid);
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
      } else if (viewerId) {
        const [edge, reqSnap, myBlock, theirBlock] = await Promise.all([
          getDoc(doc(db, 'followers', `${viewerId}_${uid}`)).catch(() => null),
          getDoc(doc(db, 'followRequests', `${viewerId}_${uid}`)).catch(() => null),
          getDoc(doc(db, 'blocks', `${viewerId}_${uid}`)).catch(() => null),
          getDoc(doc(db, 'blocks', `${uid}_${viewerId}`)).catch(() => null),
        ]);
        isFollowing = Boolean(edge && edge.exists());
        if (!isFollowing && reqSnap && reqSnap.exists()) {
          const st = (reqSnap.data() as Record<string, unknown>).status;
          if (st === 'pending') followRequestStatus = 'pending';
        }
        isBlockedByMe = Boolean(myBlock && myBlock.exists());
        hasBlockedMe = Boolean(theirBlock && theirBlock.exists());
      }
      profile.isFollowing = isFollowing;
      profile.followRequestStatus = followRequestStatus;
      profile.isBlockedByMe = isBlockedByMe;
      profile.hasBlockedMe = hasBlockedMe;
      // Never cache private fields in shared userCache
      userCache.set(uid, mapUserDoc(userSnap.data() as Record<string, unknown>, uid));
      return { user: profile, isSelf, isFollowing, followRequestStatus, isBlockedByMe, hasBlockedMe };
    } catch (error) {
      if (error instanceof Error && error.message === 'Profile not found.') throw error;
      handleFirestoreError(error, OperationType.GET, `usernames/${normalized}`);
    }
  },

  async updateProfile(uid, payload: ProfileUpdatePayload) {
    try {
      const userRef = doc(db, 'users', uid);
      const privRef = doc(db, 'userPrivate', uid);
      const [existingUserSnap, existingPrivSnap] = await Promise.all([
        getDoc(userRef),
        getDoc(privRef).catch(() => null),
      ]);

      const existingUser = (existingUserSnap.data() || {}) as Record<string, unknown>;
      const existingPriv = (existingPrivSnap && existingPrivSnap.exists() ? existingPrivSnap.data() : {}) as Record<string, unknown>;

      const cleanedInterests = Array.from(
        new Set(payload.interests.map((x) => x.trim().slice(0, 28)).filter(Boolean))
      ).slice(0, LIMITS.interestsMax);

      const country =
        payload.country !== undefined
          ? payload.country.trim().slice(0, LIMITS.countryMax)
          : typeof existingUser.country === 'string'
            ? existingUser.country
            : '';

      const hobbies =
        payload.hobbies !== undefined
          ? Array.from(new Set(payload.hobbies.map((x) => x.trim().slice(0, 32)).filter(Boolean))).slice(0, LIMITS.hobbiesMax)
          : Array.isArray(existingUser.hobbies)
            ? existingUser.hobbies.filter((x): x is string => typeof x === 'string')
            : [];

      const musicTaste =
        payload.musicTaste !== undefined
          ? Array.from(new Set(payload.musicTaste.map((x) => x.trim().slice(0, 32)).filter(Boolean))).slice(0, LIMITS.musicTasteMax)
          : Array.isArray(existingUser.musicTaste)
            ? existingUser.musicTaste.filter((x): x is string => typeof x === 'string')
            : [];

      const existingHeightRaw = typeof existingPriv.heightCm === 'number' ? Math.round(existingPriv.heightCm) : 0;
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
            ? existingPriv.lifestylePreferences.filter((x): x is string => typeof x === 'string')
            : [];

      const completion = computeProfileCompletion({
        country,
        hobbies,
        musicTaste,
        heightCm: heightCm >= HEIGHT_MIN_CM ? heightCm : null,
        lifestylePreferences,
      });

      const batch = writeBatch(db);
      if (existingPrivSnap && existingPrivSnap.exists()) {
        batch.update(privRef, {
          heightCm,
          heightUnit,
          lifestylePreferences,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(privRef, {
          uid,
          email: '',
          phone: '',
          dateOfBirth: '',
          isMinor: Boolean(existingUser.isMinor),
          heightCm,
          heightUnit,
          lifestylePreferences,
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
        profileCompletion: completion.percentage,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      const [updatedUserSnap, updatedPrivSnap] = await Promise.all([getDoc(userRef), getDoc(privRef)]);
      const publicMapped = mapUserDoc((updatedUserSnap.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, publicMapped);
      if (updatedPrivSnap.exists()) {
        return attachPrivateFieldsForOwner(publicMapped, updatedPrivSnap.data() as Record<string, unknown>);
      }
      return publicMapped;
    } catch (error) {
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

  async uploadAvatar(uid, file) {
    const uploaded = await uploadMediaViaServer(file, 'avatars');
    try {
      const ref = doc(db, 'users', uid);
      await updateDoc(ref, {
        avatarUrl: safeUrlOrEmpty(uploaded.url),
        updatedAt: serverTimestamp(),
      });
      const updated = await getDoc(ref);
      const mapped = mapUserDoc((updated.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, mapped);
      return mapped;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  },

  async uploadCoverImage(uid, file) {
    const uploaded = await uploadMediaViaServer(file, 'avatars');
    try {
      const ref = doc(db, 'users', uid);
      await updateDoc(ref, {
        coverImageUrl: safeUrlOrEmpty(uploaded.url),
        updatedAt: serverTimestamp(),
      });
      const updated = await getDoc(ref);
      const mapped = mapUserDoc((updated.data() || {}) as Record<string, unknown>, uid);
      userCache.set(uid, mapped);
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
      const [edgeSnap, reqSnap, targetSnap] = await Promise.all([
        getDoc(edgeRef),
        getDoc(reqRef).catch(() => null),
        getDoc(targetRef),
      ]);
      const targetPrivate = Boolean(
        targetIsPrivate || (targetSnap.exists() && (targetSnap.data() as Record<string, unknown>).isPrivate)
      );

      // Unfollow if already following
      if (edgeSnap.exists()) {
        const batch = writeBatch(db);
        batch.delete(edgeRef);
        batch.update(targetRef, { followersCount: increment(-1), updatedAt: serverTimestamp() });
        batch.update(selfRef, { followingCount: increment(-1), updatedAt: serverTimestamp() });
        await batch.commit();
        const refreshed = await getDoc(targetRef);
        const count = Number((refreshed.data() as Record<string, unknown> | undefined)?.followersCount || 0);
        return { isFollowing: false, followersCount: Math.max(0, count), requestStatus: 'none' };
      }

      // Cancel pending follow request if one exists
      if (reqSnap && reqSnap.exists() && (reqSnap.data() as Record<string, unknown>).status === 'pending') {
        await deleteDoc(reqRef);
        const count = Number((targetSnap.data() as Record<string, unknown> | undefined)?.followersCount || 0);
        return { isFollowing: false, followersCount: Math.max(0, count), requestStatus: 'none' };
      }

      // Private account: create follow request instead of direct follow
      if (targetPrivate) {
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

  async respondToFollowRequest(recipient, requesterId, action) {
    const reqId = `${requesterId}_${recipient.id}`;
    const reqRef = doc(db, 'followRequests', reqId);
    try {
      if (action === 'reject') {
        await deleteDoc(reqRef);
        return;
      }
      const batch = writeBatch(db);
      batch.update(reqRef, { status: 'accepted', updatedAt: serverTimestamp() });
      batch.set(doc(db, 'followers', reqId), {
        followerId: requesterId,
        followingId: recipient.id,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', recipient.id), {
        followersCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', requesterId), {
        followingCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      await createNotificationSafe({
        recipientId: requesterId,
        actor: recipient,
        type: 'follow',
        messagePreview: 'accepted your follow request',
      });
    } catch (error) {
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
      // Remove any follow edge if present
      const myFollow = doc(db, 'followers', `${blockerId}_${blockedId}`);
      const snap = await getDoc(myFollow).catch(() => null);
      if (snap && snap.exists()) {
        const batch = writeBatch(db);
        batch.delete(myFollow);
        batch.update(doc(db, 'users', blockerId), { followingCount: increment(-1), updatedAt: serverTimestamp() });
        batch.update(doc(db, 'users', blockedId), { followersCount: increment(-1), updatedAt: serverTimestamp() });
        await batch.commit().catch(() => {});
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `blocks/${blockId}`);
    }
  },

  async unblockUser(blockerId, blockedId) {
    const blockId = `${blockerId}_${blockedId}`;
    try {
      await deleteDoc(doc(db, 'blocks', blockId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `blocks/${blockId}`);
    }
  },

  async getBlockedUserIds(userId) {
    try {
      const q = query(collection(db, 'blocks'), where('blockerId', '==', userId), limit(100));
      const snap = await getDocs(q);
      return snap.docs.map((d) => String((d.data() as Record<string, unknown>).blockedId || '')).filter(Boolean);
    } catch {
      return [];
    }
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
      return snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          const expiresAt = toIso(data.expiresAt);
          return {
            id: d.id,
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
            text: typeof data.text === 'string' ? data.text : '',
            mediaUrl: safeUrlOrEmpty(typeof data.mediaUrl === 'string' ? data.mediaUrl : ''),
            mediaType: data.mediaType === 'image' ? 'image' : 'none',
            bgGradient: typeof data.bgGradient === 'string' ? data.bgGradient : 'from-[#6C5CE7] to-[#4F7DF9]',
            createdAt: toIso(data.createdAt),
            expiresAt,
          } as StoryItem;
        })
        .filter((s) => Date.parse(s.expiresAt) > now && (!s.author || !blockedSet.has(s.author.id)));
    } catch {
      return [];
    }
  },

  async createStory(author, { text, bgGradient, mediaFile }) {
    const trimmed = text.trim().slice(0, 240);
    let mediaUrl = '';
    let mediaType: 'none' | 'image' = 'none';
    if (mediaFile) {
      const uploaded = await uploadMediaViaServer(mediaFile, 'posts');
      if (uploaded.mediaType === 'image') {
        mediaUrl = safeUrlOrEmpty(uploaded.url);
        mediaType = 'image';
      }
    }
    if (!trimmed && !mediaUrl) {
      throw new Error('Write an update or add a photo.');
    }
    const storyId = makeId('sty');
    const expiresDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    try {
      await setDoc(doc(db, 'stories', storyId), {
        authorId: author.id,
        authorUsername: sanitizeUsernameCandidate(author.username),
        authorDisplayName: (author.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        authorAvatarUrl: safeUrlOrEmpty(author.avatarUrl),
        text: trimmed,
        mediaUrl,
        mediaType,
        bgGradient: bgGradient.slice(0, 120) || 'from-[#6C5CE7] to-[#4F7DF9]',
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromDate(expiresDate),
      });
      return {
        id: storyId,
        author,
        text: trimmed,
        mediaUrl,
        mediaType,
        bgGradient: bgGradient.slice(0, 120),
        createdAt: new Date().toISOString(),
        expiresAt: expiresDate.toISOString(),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `stories/${storyId}`);
    }
  },

  async deleteStory(storyId) {
    try {
      await deleteDoc(doc(db, 'stories', storyId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `stories/${storyId}`);
    }
  },

  async getSuggestions(viewerId) {
    try {
      const q = query(collection(db, 'users'), limit(12));
      const snap = await getDocs(q);
      const followingSet = new Set<string>();
      const blockedSet = new Set<string>();

      if (viewerId) {
        const [fSnap, bIds] = await Promise.all([
          getDocs(query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(100))).catch(() => null),
          this.getBlockedUserIds ? this.getBlockedUserIds(viewerId) : Promise.resolve([]),
        ]);
        fSnap?.forEach((d) => followingSet.add(String((d.data() as Record<string, unknown>).followingId || '')));
        bIds.forEach((id) => blockedSet.add(id));
      }

      const items = snap.docs
        .map((d) => {
          const u = mapUserDoc(d.data() as Record<string, unknown>, d.id);
          u.isFollowing = followingSet.has(u.id);
          return u;
        })
        .filter((u) => u.id !== viewerId && !followingSet.has(u.id) && !blockedSet.has(u.id))
        .sort((a, b) => b.followersCount - a.followersCount)
        .slice(0, 6);

      return items;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  },

  async searchUsers(searchQuery, viewerId) {
    try {
      const q = query(collection(db, 'users'), limit(40));
      const snap = await getDocs(q);
      const term = searchQuery.trim().toLowerCase();

      const followingSet = new Set<string>();
      const blockedSet = new Set<string>();
      if (viewerId) {
        const [fSnap, bIds] = await Promise.all([
          getDocs(query(collection(db, 'followers'), where('followerId', '==', viewerId), limit(100))).catch(() => null),
          this.getBlockedUserIds ? this.getBlockedUserIds(viewerId) : Promise.resolve([]),
        ]);
        fSnap?.forEach((d) => followingSet.add(String((d.data() as Record<string, unknown>).followingId || '')));
        bIds.forEach((id) => blockedSet.add(id));
      }

      return snap.docs
        .map((d) => {
          const u = mapUserDoc(d.data() as Record<string, unknown>, d.id);
          u.isFollowing = followingSet.has(u.id);
          u.isSelf = viewerId ? u.id === viewerId : false;
          return u;
        })
        .filter((u) => {
          if (blockedSet.has(u.id)) return false;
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
      throw new Error('Complete your profile to 100% to unlock Clikzy Filters.');
    }

    try {
      const q = query(collection(db, 'users'), limit(100));
      const [snap, fSnap, bIds] = await Promise.all([
        getDocs(q),
        getDocs(query(collection(db, 'followers'), where('followerId', '==', viewer.id), limit(100))).catch(() => null),
        this.getBlockedUserIds ? this.getBlockedUserIds(viewer.id) : Promise.resolve([]),
      ]);

      const followingSet = new Set<string>();
      fSnap?.forEach((d) => followingSet.add(String((d.data() as Record<string, unknown>).followingId || '')));
      const blockedSet = new Set<string>(bIds);

      const candidates = snap.docs.map((d) => {
        const u = mapUserDoc(d.data() as Record<string, unknown>, d.id);
        u.isFollowing = followingSet.has(u.id);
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
        throw new Error('Complete your profile to 100% to unlock Clikzy Filters.');
      }
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  },

  async getUserSettings(uid) {
    try {
      const snap = await getDoc(doc(db, 'userSettings', uid));
      if (!snap.exists()) {
        return {
          emailNotifications: true,
          messageNotifications: true,
          followNotifications: true,
          newPostNotifications: true,
          privateProfile: false,
          theme: 'system',
        };
      }
      const d = snap.data() as Record<string, unknown>;
      const savedTheme = d.theme === 'light' || d.theme === 'dark' || d.theme === 'system' ? d.theme : 'system';
      return {
        emailNotifications: d.emailNotifications !== false,
        messageNotifications: d.messageNotifications !== false,
        followNotifications: d.followNotifications !== false,
        newPostNotifications: d.newPostNotifications !== false,
        privateProfile: Boolean(d.privateProfile),
        theme: savedTheme,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `userSettings/${uid}`);
    }
  },

  async updateUserSettings(uid, payload: UserSettingsPayload) {
    try {
      const normalizedTheme: 'light' | 'dark' | 'system' =
        payload.theme === 'light' || payload.theme === 'dark' || payload.theme === 'system'
          ? payload.theme
          : 'system';
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'userSettings', uid),
        {
          uid,
          emailNotifications: Boolean(payload.emailNotifications),
          messageNotifications: Boolean(payload.messageNotifications),
          followNotifications: payload.followNotifications !== false,
          newPostNotifications: payload.newPostNotifications !== false,
          privateProfile: Boolean(payload.privateProfile),
          theme: normalizedTheme,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      batch.update(doc(db, 'users', uid), {
        isPrivate: Boolean(payload.privateProfile),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      userCache.delete(uid);
      return { ...payload, theme: normalizedTheme };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `userSettings/${uid}`);
    }
  },

  async setPresence(uid, isOnline) {
    try {
      await updateDoc(doc(db, 'users', uid), {
        isOnline,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking presence update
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

      // 9. Delete profile, private info, settings, and release username claim last
      report('Deleting your profile...');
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
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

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

  async createPost(author, caption, mediaFile) {
    const trimmed = caption.trim().slice(0, LIMITS.captionMax);
    let mediaUrl = '';
    let mediaType: 'none' | 'image' | 'video' = 'none';

    if (mediaFile) {
      const uploaded = await uploadMediaViaServer(mediaFile, 'posts');
      mediaUrl = safeUrlOrEmpty(uploaded.url);
      mediaType = uploaded.mediaType;
    }

    if (!trimmed && !mediaUrl) {
      throw new Error('Write a caption or attach a photo or video.');
    }

    const postId = makeId('pst');
    const shareSlug = makeSlug();
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'posts', postId), {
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
      });
      batch.update(doc(db, 'users', author.id), {
        postsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      // Notify followers & mentioned users (non-blocking)
      notifyFollowersOfNewPostSafe(author, postId, shareSlug, trimmed).catch(() => {});
      notifyMentionsSafe(author, trimmed, postId, shareSlug).catch(() => {});

      const snap = await getDoc(doc(db, 'posts', postId));
      return mapPostDoc((snap.data() || {}) as Record<string, unknown>, postId);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `posts/${postId}`);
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
      const batch = writeBatch(db);
      batch.delete(doc(db, 'posts', postId));
      batch.update(doc(db, 'users', authorId), {
        postsCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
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
          messagePreview: (post.caption || 'liked your post').slice(0, 80),
        });
      }
      return { isLiked: true, likesCount: post.likesCount + 1 };
    } catch (error) {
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
          messagePreview: (post.caption || 'reposted your post').slice(0, 80),
        });
      }
      return { isReposted: true, repostsCount: post.repostsCount + 1 };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `posts/${post.id}/reposts/${actor.id}`);
    }
  },

  async getComments(postId) {
    try {
      const q = query(collection(db, 'posts', postId, 'comments'), orderBy('createdAt', 'asc'), limit(80));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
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
          createdAt: toIso(data.createdAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `posts/${postId}/comments`);
    }
  },

  async addComment(actor, post, content, replyTo) {
    const trimmed = content.trim().slice(0, LIMITS.commentMax);
    if (!trimmed) throw new Error('Write a comment first.');
    const commentId = makeId('cmt');
    const commentRef = doc(db, 'posts', post.id, 'comments', commentId);
    const postRef = doc(db, 'posts', post.id);
    try {
      const payload: Record<string, unknown> = {
        postId: post.id,
        authorId: actor.id,
        authorUsername: sanitizeUsernameCandidate(actor.username),
        authorDisplayName: (actor.displayName || 'Member').slice(0, LIMITS.displayNameMax),
        authorAvatarUrl: safeUrlOrEmpty(actor.avatarUrl),
        content: trimmed,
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
          messagePreview: trimmed.slice(0, 100),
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
          messagePreview: trimmed.slice(0, 100),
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
          createdAt: new Date().toISOString(),
        },
        commentsCount: post.commentsCount + 1,
      };
    } catch (error) {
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
        messagePreview: cleanNote.slice(0, 100),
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
          const [peer, memberSnap] = await Promise.all([
            fetchUserById(peerId),
            getDoc(doc(db, 'conversations', d.id, 'members', uid)).catch(() => null),
          ]);
          const unreadCount = memberSnap?.exists()
            ? Number((memberSnap.data() as Record<string, unknown>).unreadCount || 0)
            : 0;
          const lastText = typeof data.lastMessageText === 'string' ? data.lastMessageText : '';
          const lastMedia =
            data.lastMessageMediaType === 'image' || data.lastMessageMediaType === 'video'
              ? data.lastMessageMediaType
              : 'none';
          const lastAt = toIso(data.lastMessageAt);
          return {
            id: d.id,
            peer,
            lastMessage: lastText || lastMedia !== 'none'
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

      const peer = await fetchUserById(peerId);
      return {
        id: convId,
        peer,
        lastMessage: null,
        lastMessageAt: new Date().toISOString(),
        unreadCount: 0,
      };
    } catch (error) {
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

  async sendMessage(sender, conversation, text, mediaFile) {
    const trimmed = text.trim().slice(0, LIMITS.messageMax);
    let mediaUrl = '';
    let mediaType: 'none' | 'image' | 'video' = 'none';

    if (mediaFile) {
      const uploaded = await uploadMediaViaServer(mediaFile, 'messages');
      mediaUrl = safeUrlOrEmpty(uploaded.url);
      mediaType = uploaded.mediaType;
    }

    if (!trimmed && !mediaUrl) throw new Error('Write a message or attach media.');

    const msgId = makeId('msg');
    const peerId = conversation.peer?.id || '';
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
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
      });
      batch.update(doc(db, 'conversations', conversation.id), {
        lastMessageText: (trimmed || (mediaType === 'video' ? 'Sent a video' : 'Sent an image')).slice(0, 200),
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

      if (peerId) {
        await createNotificationSafe({
          recipientId: peerId,
          actor: sender,
          type: 'message',
          conversationId: conversation.id,
          messagePreview: (trimmed || (mediaType === 'video' ? 'Sent a video' : 'Sent an image')).slice(0, 120),
        });
      }

      return {
        id: msgId,
        conversationId: conversation.id,
        sender,
        text: trimmed,
        mediaUrl,
        mediaType,
        sharedPost: null,
        readBy: [sender.id],
        createdAt: new Date().toISOString(),
      };
    } catch (error) {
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
    } catch {
      // Non-blocking read receipt sync
    }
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
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(120)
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
        const items = snap.docs.map((d) =>
          mapMessageDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id, senderMap)
        );
        onChange(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `conversations/${conversationId}/messages`);
      }
    );
  },

  async getNotifications(uid) {
    try {
      const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(60));
      const snap = await getDocs(q);
      const notifications = snap.docs
        .map((d) => mapNotificationDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id))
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
        where('isRead', '==', false)
      );
      const agg = await getCountFromServer(q);
      return agg.data().count;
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
      const q = query(
        collection(db, 'notifications'),
        where('recipientId', '==', uid),
        where('isRead', '==', false),
        limit(100)
      );
      const snap = await getDocs(q);
      if (snap.empty) return;
      const batch = writeBatch(db);
      snap.forEach((d) => batch.update(d.ref, { isRead: true }));
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'notifications');
    }
  },

  subscribeToNotifications(uid, onChange) {
    const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(60));
    return onSnapshot(
      q,
      (snap) => {
        const notifications = snap.docs
          .map((d) => mapNotificationDoc(d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>, d.id))
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        const unreadCount = notifications.filter((n) => !n.isRead).length;
        onChange(notifications, unreadCount);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'notifications');
      }
    );
  },
};
