import crypto from 'crypto';
import type { IUser } from '../models/index.ts';

export function generateShareSlug(): string {
  return crypto.randomBytes(6).toString('base64url');
}

export function buildParticipantKey(userA: string, userB: string): string {
  return [userA, userB].sort().join(':');
}

export function isValidSafeUrl(value: string): boolean {
  if (!value) return true;
  if (value.startsWith('/')) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface SerializedUser {
  id: string;
  username: string;
  email?: string;
  displayName: string;
  dateOfBirth?: string;
  age: number | null;
  isMinor: boolean;
  bio: string;
  location: string;
  country: string;
  interests: string[];
  hobbies: string[];
  musicTaste: string[];
  heightCm?: number | null;
  heightUnit?: 'cm' | 'ft_in';
  lifestylePreferences?: string[];
  hasCountry: boolean;
  hasHobbies: boolean;
  hasMusicTaste: boolean;
  hasHeight: boolean;
  hasLifestyle: boolean;
  profileCompletion: number;
  avatarUrl: string;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isOnline: boolean;
  lastSeen: string;
  createdAt: string;
}

export function calculateAge(dateOfBirth: Date): number {
  const today = new Date();
  let age = today.getFullYear() - dateOfBirth.getFullYear();
  const monthDiff = today.getMonth() - dateOfBirth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dateOfBirth.getDate())) {
    age -= 1;
  }
  return age;
}

export function computeServerCompletion(user: Partial<IUser>) {
  const hasCountry = Boolean(typeof user.country === 'string' && user.country.trim().length > 0);
  const hasHobbies = Boolean(Array.isArray(user.hobbies) && user.hobbies.filter(Boolean).length > 0);
  const hasMusicTaste = Boolean(Array.isArray(user.musicTaste) && user.musicTaste.filter(Boolean).length > 0);
  const hasHeight = Boolean(typeof user.heightCm === 'number' && user.heightCm >= 90 && user.heightCm <= 250);
  const hasLifestyle = Boolean(
    Array.isArray(user.lifestylePreferences) && user.lifestylePreferences.filter(Boolean).length > 0
  );
  const profileCompletion =
    (hasCountry ? 20 : 0) +
    (hasHobbies ? 20 : 0) +
    (hasMusicTaste ? 20 : 0) +
    (hasHeight ? 20 : 0) +
    (hasLifestyle ? 20 : 0);

  return { hasCountry, hasHobbies, hasMusicTaste, hasHeight, hasLifestyle, profileCompletion };
}

export function serializeUser(user: Partial<IUser> & { _id?: unknown }, includePrivate = false): SerializedUser {
  const dob = user.dateOfBirth ? new Date(user.dateOfBirth) : null;
  const age = dob && !Number.isNaN(dob.getTime()) ? calculateAge(dob) : null;
  const completion = computeServerCompletion(user);

  const base: SerializedUser = {
    id: String(user._id || ''),
    username: user.username || '',
    displayName: user.displayName || user.username || 'Member',
    age,
    isMinor: age !== null ? age < 18 : false,
    bio: user.bio || '',
    location: user.location || '',
    country: user.country || '',
    interests: Array.isArray(user.interests) ? user.interests : [],
    hobbies: Array.isArray(user.hobbies) ? user.hobbies : [],
    musicTaste: Array.isArray(user.musicTaste) ? user.musicTaste : [],
    hasCountry: completion.hasCountry,
    hasHobbies: completion.hasHobbies,
    hasMusicTaste: completion.hasMusicTaste,
    hasHeight: completion.hasHeight,
    hasLifestyle: completion.hasLifestyle,
    profileCompletion: completion.profileCompletion,
    avatarUrl: user.avatarUrl && isValidSafeUrl(user.avatarUrl) ? user.avatarUrl : '',
    followersCount: typeof user.followersCount === 'number' ? user.followersCount : 0,
    followingCount: typeof user.followingCount === 'number' ? user.followingCount : 0,
    postsCount: typeof user.postsCount === 'number' ? user.postsCount : 0,
    isOnline: Boolean(user.isOnline),
    lastSeen: user.lastSeen ? new Date(user.lastSeen).toISOString() : new Date().toISOString(),
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : new Date().toISOString(),
  };

  if (includePrivate) {
    base.email = user.email || '';
    base.dateOfBirth = dob && !Number.isNaN(dob.getTime()) ? dob.toISOString().slice(0, 10) : '';
    base.heightCm = typeof user.heightCm === 'number' ? user.heightCm : null;
    base.heightUnit = user.heightUnit === 'ft_in' ? 'ft_in' : 'cm';
    base.lifestylePreferences = Array.isArray(user.lifestylePreferences) ? user.lifestylePreferences : [];
  }

  return base;
}
