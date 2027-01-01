import {
  getCommonGoalLabel,
  getConversationStyleLabel,
} from '../../constants/passportOptions.ts';
import type {
  ConnectionRecommendation,
  MatchBreakdown,
  MatchCategoryBreakdown,
  PersonalityPassportData,
  UserProfile,
} from '../../types/index.ts';

/**
 * Defined criterion weights used for transparent weighted Vibe Match calculation (total = 100):
 *   Vibe Match = (sum of matched criterion weights / sum of eligible criterion weights) × 100
 *
 * Private/sensitive fields (gender, height, appearance, lifestylePreferences, DOB, email) are strictly excluded.
 */
export const COMPATIBILITY_WEIGHTS = {
  hobbies: 25,
  musicTaste: 15,
  personality: 15,
  activities: 10,
  interests: 10,
  communication: 10,
  languages: 5,
  travel: 5,
  goals: 5,
} as const;

export const NEW_MEMBER_WINDOW_DAYS = 14;
const MS_PER_DAY = 1000 * 60 * 60 * 24;

/**
 * Returns true if the account was created within the last NEW_MEMBER_WINDOW_DAYS days.
 * Purely derived from public `createdAt`; never exposes private birth dates.
 */
export function isNewMember(createdAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!createdAt) return false;
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs) || createdMs <= 0) return false;
  const ageDays = (nowMs - createdMs) / MS_PER_DAY;
  return ageDays >= -1 && ageDays <= NEW_MEMBER_WINDOW_DAYS;
}

/**
 * Checks whether a user permits discovery and has an active account status.
 * Missing `allowDiscovery` defaults to true so existing accounts remain discoverable.
 */
export function isUserDiscoverable(user: Pick<UserProfile, 'accountStatus' | 'allowDiscovery'>): boolean {
  if (user.accountStatus && user.accountStatus !== 'active') return false;
  if (user.allowDiscovery === false) return false;
  return true;
}

function normalizeUnique(list: string[] = []): Array<{ key: string; label: string }> {
  const seen = new Set<string>();
  const out: Array<{ key: string; label: string }> = [];
  for (const raw of list) {
    const label = raw.trim();
    const key = label.toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push({ key, label });
    }
  }
  return out;
}

function intersectCaseInsensitive(a: string[] = [], b: string[] = []): string[] {
  if (a.length === 0 || b.length === 0) return [];
  const setA = new Set(a.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of b) {
    const key = item.trim().toLowerCase();
    if (key && setA.has(key) && !seen.has(key)) {
      seen.add(key);
      out.push(item.trim());
    }
  }
  return out;
}

function joinNatural(items: string[], max = 2): string {
  const sliced = items.slice(0, max);
  if (sliced.length === 0) return '';
  if (sliced.length === 1) return sliced[0];
  return `${sliced[0]} and ${sliced[1]}`;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function deriveCompatibilityLabel(params: {
  score: number;
  sharedHobbies: string[];
  sharedMusic: string[];
  sharedLanguages: string[];
  sharedActivities: string[];
  sharedGoals: string[];
  sharedInterests: string[];
  sharedTraits: string[];
  sameConversationStyle: boolean;
  overlapPercent: number | null;
}): string {
  const {
    score,
    sharedHobbies,
    sharedMusic,
    sharedLanguages,
    sharedActivities,
    sharedGoals,
    sharedInterests,
    sharedTraits,
    sameConversationStyle,
    overlapPercent,
  } = params;

  if (overlapPercent !== null && overlapPercent >= 75 && score >= 6) {
    return 'Strong shared interests';
  }
  if (score >= 10 || (overlapPercent !== null && overlapPercent >= 65)) {
    return 'Strong shared interests';
  }
  if (sharedHobbies.length + sharedInterests.length >= 2) {
    return 'Several common hobbies';
  }
  if (sharedActivities.length >= 2) {
    return 'Similar activity preferences';
  }
  if (sharedLanguages.length > 0 && sameConversationStyle) {
    return 'Shared language & chat style';
  }
  if (sharedMusic.length > 0 && (sharedHobbies.length > 0 || sharedActivities.length > 0)) {
    return 'Music & hobby overlap';
  }
  if (sharedGoals.length > 0) {
    return 'Similar connection goals';
  }
  if (sharedTraits.length > 0) {
    return 'Matching traits';
  }
  if (score > 0) {
    return 'Common starting point';
  }
  return 'In your age group';
}

/**
 * Pure, deterministic compatibility engine built strictly on real, mutually permitted user data.
 * - Uses transparent weighted formula: sum(matched criterion weights) / sum(eligible criterion weights) × 100.
 * - Uses Jaccard similarity (|A ∩ B| / |A ∪ B|) per multi-value category so identical eligible
 *   selections always produce 100%, and missing or unpermitted fields never inflate or count as matches.
 * - Never ranks by popularity, follower count, engagement, or physical appearance.
 * - Never exposes private fields or unpermitted answers in shared highlights or friendly differences.
 */
export function computeCompatibility(params: {
  viewer: UserProfile;
  viewerPassport: PersonalityPassportData | null;
  candidate: UserProfile;
  candidatePassport: PersonalityPassportData | null;
}): ConnectionRecommendation {
  const { viewer, viewerPassport, candidate, candidatePassport } = params;
  const cVis = candidatePassport?.visibility;
  const vVis = viewerPassport?.visibility;

  // Respect BOTH sides' saved Passport visibility controls.
  // Users without a legacy Passport document (new signups after the Passport UI was removed)
  // are eligible on their voluntarily provided profile hobbies and musicTaste fields;
  // users who explicitly saved visibility: false remain opted out.
  const canUseHobbies = (cVis ? cVis.hobbies !== false : true) && (vVis ? vVis.hobbies !== false : true);
  const canUseMusic = (cVis ? cVis.musicTaste === true : true) && (vVis ? vVis.musicTaste === true : true);
  const canUseTraits = (cVis ? cVis.personalityTraits !== false : false) && (vVis ? vVis.personalityTraits !== false : true);
  const canUseLanguages = (cVis ? cVis.languages !== false : false) && (vVis ? vVis.languages !== false : true);
  const canUseActivities = (cVis ? cVis.favoriteActivities !== false : false) && (vVis ? vVis.favoriteActivities !== false : true);
  const canUseTravel = (cVis ? cVis.travelInterests !== false : false) && (vVis ? vVis.travelInterests !== false : true);
  const canUseStyle = (cVis ? cVis.conversationStyle !== false : false) && (vVis ? vVis.conversationStyle !== false : true);
  const canUseGoals = (cVis ? cVis.commonGoals !== false : false) && (vVis ? vVis.commonGoals !== false : true);

  const sharedInterests = intersectCaseInsensitive(viewer.interests, candidate.interests);
  const sharedHobbies = canUseHobbies
    ? intersectCaseInsensitive(viewer.hobbies, candidate.hobbies)
    : [];
  const sharedMusic = canUseMusic
    ? intersectCaseInsensitive(viewer.musicTaste, candidate.musicTaste)
    : [];
  const sharedLanguages = canUseLanguages && viewerPassport && candidatePassport
    ? intersectCaseInsensitive(viewerPassport.languages, candidatePassport.languages)
    : [];
  const sharedTraits = canUseTraits && viewerPassport && candidatePassport
    ? intersectCaseInsensitive(viewerPassport.personalityTraits, candidatePassport.personalityTraits)
    : [];
  const sharedActivities = canUseActivities && viewerPassport && candidatePassport
    ? intersectCaseInsensitive(viewerPassport.favoriteActivities, candidatePassport.favoriteActivities)
    : [];
  const sharedTravel = canUseTravel && viewerPassport && candidatePassport
    ? intersectCaseInsensitive(viewerPassport.travelInterests, candidatePassport.travelInterests)
    : [];
  const sharedGoals = canUseGoals && viewerPassport && candidatePassport
    ? intersectCaseInsensitive(viewerPassport.commonGoals, candidatePassport.commonGoals)
    : [];

  const sameConversationStyle = Boolean(
    canUseStyle &&
      viewerPassport?.conversationStyle &&
      candidatePassport?.conversationStyle &&
      viewerPassport.conversationStyle === candidatePassport.conversationStyle
  );

  const sameCountry = Boolean(
    viewer.country &&
      candidate.country &&
      viewer.country.trim().toLowerCase() === candidate.country.trim().toLowerCase()
  );

  // Deduplicate overlapping labels across interests/hobbies for clean natural explanations
  const lowerHobbies = new Set(sharedHobbies.map((h) => h.toLowerCase()));
  const uniqueSharedInterests = sharedInterests.filter((i) => !lowerHobbies.has(i.toLowerCase()));

  const reasons: string[] = [];
  if (sharedHobbies.length > 0) {
    reasons.push(`You both enjoy ${joinNatural(sharedHobbies)}.`);
  }
  if (uniqueSharedInterests.length > 0) {
    reasons.push(`You share an interest in ${joinNatural(uniqueSharedInterests).toLowerCase()}.`);
  }
  if (sharedMusic.length > 0) {
    reasons.push(`You share similar music interests in ${joinNatural(sharedMusic)}.`);
  }
  if (sharedGoals.length > 0) {
    const labels = sharedGoals.map((g) => getCommonGoalLabel(g).toLowerCase());
    reasons.push(`You're both here for ${joinNatural(labels, 1)}.`);
  }
  if (sharedLanguages.length > 0) {
    reasons.push(`You both speak ${joinNatural(sharedLanguages)}.`);
  }
  if (sharedActivities.length > 0) {
    reasons.push(`You both like ${joinNatural(sharedActivities).toLowerCase()}.`);
  }
  if (sharedTravel.length > 0) {
    reasons.push(`You both enjoy ${joinNatural(sharedTravel).toLowerCase()} travel.`);
  }
  if (sameConversationStyle && viewerPassport?.conversationStyle) {
    reasons.push(`You both prefer ${getConversationStyleLabel(viewerPassport.conversationStyle).toLowerCase()}.`);
  }
  if (sharedTraits.length > 0) {
    reasons.push(`You share ${joinNatural(sharedTraits).toLowerCase()} traits.`);
  }
  if (sameCountry && reasons.length < 3 && candidate.country) {
    reasons.push(`You're both based in ${candidate.country}.`);
  }

  // Build transparent weighted category breakdown
  const categories: MatchCategoryBreakdown[] = [];
  const differences: string[] = [];
  let eligibleWeight = 0;
  let matchedWeightTotal = 0;
  let excludedCount = 0;

  const evalListCategory = (config: {
    key: MatchCategoryBreakdown['key'];
    label: string;
    weight: number;
    allowed: boolean;
    vRaw: string[] | undefined;
    cRaw: string[] | undefined;
    formatLabel?: (value: string) => string;
    diffVerb?: string;
  }) => {
    const vNorm = normalizeUnique(config.vRaw);
    const cNorm = normalizeUnique(config.cRaw);
    if (!config.allowed || vNorm.length === 0 || cNorm.length === 0) {
      excludedCount += 1;
      return;
    }

    const vKeys = new Set(vNorm.map((x) => x.key));
    const cKeys = new Set(cNorm.map((x) => x.key));
    const unionKeys = new Set([...vKeys, ...cKeys]);
    const shared = vNorm.filter((x) => cKeys.has(x.key));
    const format = config.formatLabel || ((s: string) => s);

    const ratio = unionKeys.size > 0 ? shared.length / unionKeys.size : 0;
    const percent = Math.round(ratio * 100);
    const matchedWeight = round1(config.weight * ratio);

    eligibleWeight += config.weight;
    matchedWeightTotal += config.weight * ratio;

    const detail =
      shared.length === unionKeys.size
        ? `All ${shared.length} selected ${config.label.toLowerCase()} match.`
        : shared.length > 0
          ? `${shared.length} of ${unionKeys.size} combined selections match.`
          : `No direct overlap across ${unionKeys.size} combined selections yet.`;

    categories.push({
      key: config.key,
      label: config.label,
      weight: config.weight,
      matchedWeight,
      percent,
      sharedItems: shared.map((x) => format(x.label)),
      detail,
    });

    // Add gentle, neutral difference note from mutually permitted data only
    if (differences.length < 4) {
      const onlyViewer = vNorm.find((x) => !cKeys.has(x.key));
      const onlyCandidate = cNorm.find((x) => !vKeys.has(x.key));
      if (onlyViewer) {
        const verb = config.diffVerb || 'enjoy';
        differences.push(`You ${verb} ${format(onlyViewer.label).toLowerCase()}; they haven't selected it.`);
      } else if (onlyCandidate) {
        differences.push(`They've selected ${format(onlyCandidate.label).toLowerCase()} — a new angle to explore.`);
      }
    }
  };

  evalListCategory({
    key: 'hobbies',
    label: 'Hobbies',
    weight: COMPATIBILITY_WEIGHTS.hobbies,
    allowed: canUseHobbies,
    vRaw: viewer.hobbies,
    cRaw: candidate.hobbies,
    diffVerb: 'enjoy',
  });
  evalListCategory({
    key: 'interests',
    label: 'Shared Interests',
    weight: COMPATIBILITY_WEIGHTS.interests,
    allowed: true,
    vRaw: viewer.interests,
    cRaw: candidate.interests,
    diffVerb: 'follow',
  });
  evalListCategory({
    key: 'musicTaste',
    label: 'Music Taste',
    weight: COMPATIBILITY_WEIGHTS.musicTaste,
    allowed: canUseMusic,
    vRaw: viewer.musicTaste,
    cRaw: candidate.musicTaste,
    diffVerb: 'listen to',
  });
  evalListCategory({
    key: 'personality',
    label: 'Personality',
    weight: COMPATIBILITY_WEIGHTS.personality,
    allowed: canUseTraits && Boolean(viewerPassport && candidatePassport),
    vRaw: viewerPassport?.personalityTraits,
    cRaw: candidatePassport?.personalityTraits,
    diffVerb: 'identify with',
  });
  evalListCategory({
    key: 'languages',
    label: 'Languages',
    weight: COMPATIBILITY_WEIGHTS.languages,
    allowed: canUseLanguages && Boolean(viewerPassport && candidatePassport),
    vRaw: viewerPassport?.languages,
    cRaw: candidatePassport?.languages,
    diffVerb: 'speak',
  });
  evalListCategory({
    key: 'activities',
    label: 'Activities',
    weight: COMPATIBILITY_WEIGHTS.activities,
    allowed: canUseActivities && Boolean(viewerPassport && candidatePassport),
    vRaw: viewerPassport?.favoriteActivities,
    cRaw: candidatePassport?.favoriteActivities,
    diffVerb: 'like',
  });
  evalListCategory({
    key: 'travel',
    label: 'Travel Interests',
    weight: COMPATIBILITY_WEIGHTS.travel,
    allowed: canUseTravel && Boolean(viewerPassport && candidatePassport),
    vRaw: viewerPassport?.travelInterests,
    cRaw: candidatePassport?.travelInterests,
    diffVerb: 'enjoy',
  });
  evalListCategory({
    key: 'goals',
    label: 'Common Goals',
    weight: COMPATIBILITY_WEIGHTS.goals,
    allowed: canUseGoals && Boolean(viewerPassport && candidatePassport),
    vRaw: viewerPassport?.commonGoals,
    cRaw: candidatePassport?.commonGoals,
    formatLabel: getCommonGoalLabel,
    diffVerb: 'prioritize',
  });

  // Single-choice communication preference category
  if (canUseStyle && viewerPassport?.conversationStyle && candidatePassport?.conversationStyle) {
    const vStyle = viewerPassport.conversationStyle;
    const cStyle = candidatePassport.conversationStyle;
    const vLabel = getConversationStyleLabel(vStyle);
    const cLabel = getConversationStyleLabel(cStyle);
    const matched = vStyle === cStyle;
    const weight = COMPATIBILITY_WEIGHTS.communication;
    eligibleWeight += weight;
    matchedWeightTotal += matched ? weight : 0;

    categories.push({
      key: 'communication',
      label: 'Communication',
      weight,
      matchedWeight: matched ? weight : 0,
      percent: matched ? 100 : 0,
      sharedItems: matched ? [vLabel] : [],
      detail: matched
        ? `Both prefer ${vLabel.toLowerCase()}.`
        : `Different chat styles — great for balance.`,
    });

    if (!matched && differences.length < 4) {
      differences.unshift(`You prefer ${vLabel.toLowerCase()}; they prefer ${cLabel.toLowerCase()}.`);
    }
  } else {
    excludedCount += 1;
  }

  const comparedDimensions = categories.length;
  const roundedMatchedWeight = round1(matchedWeightTotal);
  const overallPercent =
    eligibleWeight > 0 ? Math.round((matchedWeightTotal / eligibleWeight) * 100) : null;

  // Deduplicated list of shared highlights for the "YOU BOTH ENJOY" section
  const sharedHighlights: string[] = [];
  const seenHighlight = new Set<string>();
  for (const raw of [
    ...sharedHobbies,
    ...uniqueSharedInterests,
    ...sharedMusic,
    ...sharedActivities,
    ...sharedTravel,
    ...sharedLanguages,
    ...sharedTraits,
    ...sharedGoals.map((g) => getCommonGoalLabel(g)),
    ...(sameConversationStyle && viewerPassport?.conversationStyle
      ? [getConversationStyleLabel(viewerPassport.conversationStyle)]
      : []),
  ]) {
    const key = raw.trim().toLowerCase();
    if (key && !seenHighlight.has(key)) {
      seenHighlight.add(key);
      sharedHighlights.push(raw.trim());
    }
  }

  const explanation =
    overallPercent === null
      ? 'Not enough mutually permitted profile details are filled in yet to calculate an estimated Vibe Match. Missing or private answers never count as matches.'
      : `Estimated compatibility indicator calculated from ${comparedDimensions} mutually permitted ${comparedDimensions === 1 ? 'category' : 'categories'} using weighted overlap (matched weight ÷ eligible weight × 100). This is a helpful discovery guide, not a scientific guarantee.`;

  const breakdown: MatchBreakdown = {
    overallPercent,
    matchedWeight: roundedMatchedWeight,
    eligibleWeight,
    categories: categories.sort((a, b) => b.percent - a.percent || b.weight - a.weight),
    sharedHighlights,
    differences: differences.slice(0, 4),
    excludedCount,
    explanation,
  };

  // Internal ranking score uses the real weighted compatibility + light country tie-breaker
  // (never followers, popularity, engagement, or appearance).
  const score = round1(matchedWeightTotal / 5) + (sameCountry ? 1 : 0);

  const compatibilityLabel = deriveCompatibilityLabel({
    score,
    sharedHobbies,
    sharedMusic,
    sharedLanguages,
    sharedActivities,
    sharedGoals,
    sharedInterests: uniqueSharedInterests,
    sharedTraits,
    sameConversationStyle,
    overlapPercent: overallPercent,
  });

  return {
    user: candidate,
    score,
    reasons: reasons.slice(0, 3),
    sharedInterests: uniqueSharedInterests,
    sharedHobbies,
    sharedMusic,
    sharedLanguages,
    sharedTraits,
    sharedActivities,
    sharedTravel,
    sharedGoals,
    sameConversationStyle,
    sameCountry,
    compatibilityLabel,
    overlapPercent: overallPercent,
    comparedDimensions,
    isNewMember: isNewMember(candidate.createdAt),
    joinedAt: candidate.createdAt || '',
    breakdown,
  };
}

/**
 * Lightweight pre-score using only public profile fields (hobbies, musicTaste, interests, country)
 * plus recency, so newly joined users and high-overlap matches are prioritized into the evaluation pool
 * before hydrating Passport docs from Firestore.
 */
export function preScorePublicCandidate(viewer: UserProfile, candidate: UserProfile): number {
  const sharedH = intersectCaseInsensitive(viewer.hobbies, candidate.hobbies).length;
  const sharedI = intersectCaseInsensitive(viewer.interests, candidate.interests).length;
  const sharedM = intersectCaseInsensitive(viewer.musicTaste, candidate.musicTaste).length;
  const sameCountry =
    viewer.country &&
    candidate.country &&
    viewer.country.trim().toLowerCase() === candidate.country.trim().toLowerCase()
      ? 1
      : 0;
  const createdMs = candidate.createdAt ? Date.parse(candidate.createdAt) : 0;
  const ageDays = createdMs > 0 ? Math.max(0, (Date.now() - createdMs) / (1000 * 60 * 60 * 24)) : 999;
  const freshnessBoost = ageDays <= 7 ? 2.5 : ageDays <= 30 ? 1 : 0;
  return sharedH * 3 + sharedM * 2 + sharedI * 2 + sameCountry + freshnessBoost;
}

/**
 * Deterministic shuffle tie-breaker so users can request different recommendations
 * while keeping stronger compatibility matches prioritized.
 */
export function tieBreakHash(id: string, seed: number): number {
  let hash = seed * 2654435761;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 1597334677);
  }
  return (hash >>> 0) % 10000;
}

/**
 * Ranks recommendations fairly using REAL compatibility score first while ensuring
 * eligible newly joined members get guaranteed discovery visibility alongside
 * established high-compatibility members.
 *
 * CRITICAL: Never alters or inflates `overlapPercent` or `score`.
 * Guarantees deduplication by `user.id`.
 */
export function rankRecommendationsWithNewUserPriority(
  recommendations: ConnectionRecommendation[],
  options?: { limit?: number; shuffleSeed?: number; newMemberSlots?: number }
): ConnectionRecommendation[] {
  const shuffleSeed = options?.shuffleSeed ?? 0;
  const maxItems = Math.max(1, options?.limit ?? recommendations.length);

  // Strict deduplication by user ID
  const seen = new Set<string>();
  const unique: ConnectionRecommendation[] = [];
  for (const rec of recommendations) {
    if (!rec.user?.id || seen.has(rec.user.id)) continue;
    seen.add(rec.user.id);
    unique.push(rec);
  }

  // Primary sort: real compatibility score -> percentage -> reason count -> recency / shuffle tie-break
  const sorted = unique.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aPct = a.overlapPercent ?? -1;
    const bPct = b.overlapPercent ?? -1;
    if (bPct !== aPct) return bPct - aPct;
    if (b.reasons.length !== a.reasons.length) return b.reasons.length - a.reasons.length;
    if (Boolean(b.isNewMember) !== Boolean(a.isNewMember)) {
      return b.isNewMember ? 1 : -1;
    }
    if (shuffleSeed) {
      return tieBreakHash(a.user.id, shuffleSeed) - tieBreakHash(b.user.id, shuffleSeed);
    }
    return (Date.parse(b.user.createdAt || '') || 0) - (Date.parse(a.user.createdAt || '') || 0);
  });

  const targetNewSlots =
    options?.newMemberSlots ?? Math.min(3, Math.max(1, Math.floor(maxItems * 0.35)));

  const topSlice = sorted.slice(0, maxItems);
  const topNewCount = topSlice.filter((r) => r.isNewMember).length;

  // If enough new members are already in the top slice (or none exist in the pool), return as-is.
  if (topNewCount >= targetNewSlots) {
    return topSlice;
  }

  const remainingNew = sorted.slice(maxItems).filter((r) => r.isNewMember);
  if (remainingNew.length === 0) {
    return topSlice;
  }

  // Fairly surface up to (targetNewSlots - topNewCount) eligible newly joined members
  // in lower visible positions so high-compatibility established members keep top spots!
  const result = [...topSlice];
  const slotsNeeded = Math.min(targetNewSlots - topNewCount, remainingNew.length);
  const toPromote = remainingNew.slice(0, slotsNeeded);

  for (let i = 0; i < toPromote.length; i++) {
    const replaceIdx = result.length - 1 - i;
    if (replaceIdx >= 0 && !result[replaceIdx].isNewMember) {
      result[replaceIdx] = toPromote[i];
    }
  }

  // Re-ensure no duplicates and preserve real compatibility ordering among promoted entries
  const finalSeen = new Set<string>();
  const finalOut: ConnectionRecommendation[] = [];
  for (const r of result) {
    if (!finalSeen.has(r.user.id)) {
      finalSeen.add(r.user.id);
      finalOut.push(r);
    }
  }
  return finalOut;
}
