import type { HeightUnit } from '../../constants/profileOptions.ts';
import { HEIGHT_MAX_CM, HEIGHT_MIN_CM } from '../../constants/profileOptions.ts';
import type { UserProfile } from '../../types/index.ts';
import {
  computeProfileCompletion,
  getAllowedAgeBounds,
  isDiscoveryAgeCompatible,
} from '../../utils/profileCompletion.ts';

export interface DiscoveryFilters {
  countries: string[];
  ageMin: number | null;
  ageMax: number | null;
  heightMinCm: number | null;
  heightMaxCm: number | null;
  heightUnit?: HeightUnit;
  hobbies: string[];
  musicTaste: string[];
  lifestylePreferences: string[];
}

export interface DiscoveryMatchResult {
  user: UserProfile;
  matchScore: number;
  matchedCountry: boolean;
  matchedHobbies: string[];
  matchedMusicTaste: string[];
  matchedLifestyleCount: number;
}

export const EMPTY_DISCOVERY_FILTERS: DiscoveryFilters = {
  countries: [],
  ageMin: null,
  ageMax: null,
  heightMinCm: null,
  heightMaxCm: null,
  heightUnit: 'cm',
  hobbies: [],
  musicTaste: [],
  lifestylePreferences: [],
};

export function hasActiveDiscoveryFilters(filters: DiscoveryFilters): boolean {
  return (
    filters.countries.length > 0 ||
    filters.ageMin !== null ||
    filters.ageMax !== null ||
    filters.heightMinCm !== null ||
    filters.heightMaxCm !== null ||
    filters.hobbies.length > 0 ||
    filters.musicTaste.length > 0 ||
    filters.lifestylePreferences.length > 0
  );
}

export function countActiveFilterGroups(filters: DiscoveryFilters): number {
  let count = 0;
  if (filters.countries.length > 0) count += 1;
  if (filters.ageMin !== null || filters.ageMax !== null) count += 1;
  if (filters.heightMinCm !== null || filters.heightMaxCm !== null) count += 1;
  if (filters.hobbies.length > 0) count += 1;
  if (filters.musicTaste.length > 0) count += 1;
  if (filters.lifestylePreferences.length > 0) count += 1;
  return count;
}

export function clampHeightCm(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  return Math.max(HEIGHT_MIN_CM, Math.min(HEIGHT_MAX_CM, Math.round(val)));
}

export function clampFiltersToViewerAge(filters: DiscoveryFilters, viewerIsMinor: boolean | undefined): DiscoveryFilters {
  const bounds = getAllowedAgeBounds(viewerIsMinor);
  const clamp = (val: number | null) => {
    if (val === null || !Number.isFinite(val)) return null;
    return Math.max(bounds.min, Math.min(bounds.max, Math.round(val)));
  };

  let ageMin = clamp(filters.ageMin);
  let ageMax = clamp(filters.ageMax);

  if (ageMin !== null && ageMax !== null && ageMin > ageMax) {
    const tmp = ageMin;
    ageMin = ageMax;
    ageMax = tmp;
  }

  // Minor privacy protection: height filters are disabled for users under 18
  let heightMinCm: number | null = viewerIsMinor ? null : clampHeightCm(filters.heightMinCm);
  let heightMaxCm: number | null = viewerIsMinor ? null : clampHeightCm(filters.heightMaxCm);
  if (heightMinCm !== null && heightMaxCm !== null && heightMinCm > heightMaxCm) {
    const tmp = heightMinCm;
    heightMinCm = heightMaxCm;
    heightMaxCm = tmp;
  }

  return {
    ...filters,
    ageMin,
    ageMax,
    heightMinCm,
    heightMaxCm,
  };
}

/**
 * Modular manual discovery matching & ranking engine.
 * Designed so a future AI matching scorer can plug into the ranking phase
 * without modifying UI components or filter contracts.
 *
 * NOTE: Never reads or exposes private fields (dateOfBirth, heightCm, lifestylePreferences)
 * onto public result cards. When private lifestyle filtering is available server-side
 * (e.g., MongoDB/Express backend mode), `matchedLifestyleCount` is computed server-side
 * and returned solely as an aggregate match count.
 */
export function filterAndRankUsers(params: {
  candidates: UserProfile[];
  viewer: UserProfile;
  filters: DiscoveryFilters;
  blockedIds?: Set<string>;
  searchQuery?: string;
}): DiscoveryMatchResult[] {
  const { candidates, viewer, blockedIds = new Set<string>(), searchQuery = '' } = params;
  const viewerCompletion = computeProfileCompletion(viewer);
  if (!viewerCompletion.isComplete) {
    throw new Error('PROFILE_INCOMPLETE: Complete your profile to 100% to unlock Clikzy Filters.');
  }

  const safeFilters = clampFiltersToViewerAge(params.filters, viewer.isMinor);
  const countrySet = new Set(safeFilters.countries.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const hobbySet = new Set(safeFilters.hobbies.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const musicSet = new Set(safeFilters.musicTaste.map((m) => m.trim().toLowerCase()).filter(Boolean));
  const term = searchQuery.trim().toLowerCase();

  const results: DiscoveryMatchResult[] = [];

  for (const candidate of candidates) {
    if (candidate.id === viewer.id) continue;
    if (blockedIds.has(candidate.id)) continue;

    // Enforce age-group protection (minors 13-17 stay separated from adults 18+)
    if (!isDiscoveryAgeCompatible(viewer.isMinor, candidate.age, candidate.isMinor)) {
      continue;
    }

    // Optional text search refinement
    if (term) {
      const matchesText =
        candidate.username.toLowerCase().includes(term) ||
        candidate.displayName.toLowerCase().includes(term) ||
        (candidate.country || '').toLowerCase().includes(term) ||
        (candidate.hobbies || []).some((h) => h.toLowerCase().includes(term)) ||
        (candidate.musicTaste || []).some((m) => m.toLowerCase().includes(term)) ||
        (candidate.interests || []).some((i) => i.toLowerCase().includes(term));
      if (!matchesText) continue;
    }

    // Hard filter: Country (when selected)
    const candidateCountry = (candidate.country || '').trim();
    const matchedCountry = countrySet.size > 0 && countrySet.has(candidateCountry.toLowerCase());
    if (countrySet.size > 0 && !matchedCountry) {
      continue;
    }

    // Hard filter: Age Range (when selected)
    if (safeFilters.ageMin !== null || safeFilters.ageMax !== null) {
      if (typeof candidate.age !== 'number') continue;
      if (safeFilters.ageMin !== null && candidate.age < safeFilters.ageMin) continue;
      if (safeFilters.ageMax !== null && candidate.age > safeFilters.ageMax) continue;
    }

    // Soft/ranked matches: Hobbies & Music Taste (rank by overlap count rather than requiring ALL)
    const matchedHobbies =
      hobbySet.size > 0
        ? (candidate.hobbies || []).filter((h) => hobbySet.has(h.trim().toLowerCase()))
        : [];
    const matchedMusicTaste =
      musicSet.size > 0
        ? (candidate.musicTaste || []).filter((m) => musicSet.has(m.trim().toLowerCase()))
        : [];

    const hasInterestFilters = hobbySet.size > 0 || musicSet.size > 0;
    if (hasInterestFilters && matchedHobbies.length === 0 && matchedMusicTaste.length === 0) {
      // Skip candidates with zero overlap when user explicitly filtered by hobbies or music taste
      continue;
    }

    const matchScore =
      (matchedCountry ? 1 : 0) +
      matchedHobbies.length +
      matchedMusicTaste.length +
      (candidate.matchedLifestyleCount || 0);

    results.push({
      user: candidate,
      matchScore,
      matchedCountry,
      matchedHobbies,
      matchedMusicTaste,
      matchedLifestyleCount: candidate.matchedLifestyleCount || 0,
    });
  }

  return results.sort((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    if (b.matchedHobbies.length + b.matchedMusicTaste.length !== a.matchedHobbies.length + a.matchedMusicTaste.length) {
      return b.matchedHobbies.length + b.matchedMusicTaste.length - (a.matchedHobbies.length + a.matchedMusicTaste.length);
    }
    return b.user.followersCount - a.user.followersCount;
  });
}
