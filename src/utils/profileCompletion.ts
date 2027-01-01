import {
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  normalizeGender,
  PROFILE_COMPLETION_FIELDS,
  type ProfileCompletionFieldKey,
} from '../constants/profileOptions.ts';

export interface ProfileCompletionInput {
  country?: string | null;
  hobbies?: string[] | null;
  musicTaste?: string[] | null;
  heightCm?: number | null;
  lifestylePreferences?: string[] | null;
  gender?: string | null;
  hasCountry?: boolean;
  hasHobbies?: boolean;
  hasMusicTaste?: boolean;
  hasHeight?: boolean;
  hasLifestyle?: boolean;
  hasGender?: boolean;
}

const SIX_FIELD_PERCENTAGES = [0, 17, 33, 50, 67, 83, 100] as const;

export interface ProfileCompletionStatus {
  percentage: number;
  completedCount: number;
  totalCount: number;
  isComplete: boolean;
  fields: Record<ProfileCompletionFieldKey, boolean>;
  missingFields: Array<{ key: ProfileCompletionFieldKey; label: string }>;
}

/**
 * Calculates exact calendar age in years from an ISO YYYY-MM-DD date of birth string.
 * Returns null when the input is missing or invalid.
 */
export function calculateAgeFromDob(dateOfBirth: string | null | undefined): number | null {
  if (!dateOfBirth || typeof dateOfBirth !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }

  const today = new Date();
  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() - (month - 1);
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
    age -= 1;
  }

  if (age < 0 || age > 125) return null;
  return age;
}

export function isEligibleRegistrationAge(dateOfBirth: string | null | undefined): boolean {
  const age = calculateAgeFromDob(dateOfBirth);
  return age !== null && age >= 13 && age <= 120;
}

/**
 * Computes profile completion strictly from the 6 equally weighted optional fields (~16.67% each = exact 100%).
 * Date of Birth is mandatory at signup and deliberately excluded from completion %.
 */
export function computeProfileCompletion(input: ProfileCompletionInput | null | undefined): ProfileCompletionStatus {
  const safe = input || {};
  const country = Boolean(
    (typeof safe.country === 'string' && safe.country.trim().length > 0) || safe.hasCountry === true
  );
  const hobbies = Boolean(
    (Array.isArray(safe.hobbies) && safe.hobbies.filter((h) => typeof h === 'string' && h.trim()).length > 0) ||
      safe.hasHobbies === true
  );
  const musicTaste = Boolean(
    (Array.isArray(safe.musicTaste) && safe.musicTaste.filter((m) => typeof m === 'string' && m.trim()).length > 0) ||
      safe.hasMusicTaste === true
  );
  const height = Boolean(
    (typeof safe.heightCm === 'number' &&
      Number.isFinite(safe.heightCm) &&
      safe.heightCm >= HEIGHT_MIN_CM &&
      safe.heightCm <= HEIGHT_MAX_CM) ||
      safe.hasHeight === true
  );
  const lifestyle = Boolean(
    (Array.isArray(safe.lifestylePreferences) &&
      safe.lifestylePreferences.filter((l) => typeof l === 'string' && l.trim()).length > 0) ||
      safe.hasLifestyle === true
  );
  const gender = Boolean(normalizeGender(safe.gender) !== '' || safe.hasGender === true);

  const fields: Record<ProfileCompletionFieldKey, boolean> = {
    country,
    hobbies,
    musicTaste,
    height,
    lifestyle,
    gender,
  };

  const completedCount = PROFILE_COMPLETION_FIELDS.reduce(
    (acc, item) => acc + (fields[item.key] ? 1 : 0),
    0
  );
  const percentage = SIX_FIELD_PERCENTAGES[Math.min(completedCount, 6)] ?? 0;
  const missingFields = PROFILE_COMPLETION_FIELDS.filter((item) => !fields[item.key]).map((item) => ({
    key: item.key,
    label: item.label,
  }));

  return {
    percentage,
    completedCount,
    totalCount: PROFILE_COMPLETION_FIELDS.length,
    isComplete: percentage === 100,
    fields,
    missingFields,
  };
}

/**
 * Enforces safe age-group discovery separation:
 * - Minors (13–17) only discover/match within the minor cohort (13–17).
 * - Adults (18+) only discover/match within the adult cohort (18+).
 * - Accounts without a verified age are excluded from age-restricted adult/minor cross-discovery.
 */
export function isDiscoveryAgeCompatible(
  viewerIsMinor: boolean | undefined,
  targetAge: number | null | undefined,
  targetIsMinor: boolean | undefined
): boolean {
  if (typeof viewerIsMinor !== 'boolean') {
    // Unknown viewer cohort fails closed to prevent accidental cross-cohort discovery.
    return false;
  }
  const inferredTargetMinor =
    typeof targetIsMinor === 'boolean'
      ? targetIsMinor
      : typeof targetAge === 'number'
        ? targetAge < 18
        : null;

  if (inferredTargetMinor === null) {
    // Unknown-age accounts are excluded from both minor and adult discovery.
    return false;
  }

  return viewerIsMinor === inferredTargetMinor;
}

export function getAllowedAgeBounds(isMinor: boolean | undefined): { min: number; max: number } {
  if (isMinor) {
    return { min: 13, max: 17 };
  }
  return { min: 18, max: 100 };
}
