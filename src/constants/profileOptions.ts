export const HOBBY_OPTIONS = [
  'Gaming',
  'Music',
  'Travelling',
  'Photography',
  'Reading',
  'Writing',
  'Football',
  'Basketball',
  'Tennis',
  'Badminton',
  'Art',
  'Cooking',
  'Technology',
  'Coding',
  'Movies',
  'Anime',
  'Business',
  'Cars',
  'Nature',
] as const;

export const MUSIC_GENRE_OPTIONS = [
  'Pop',
  'Hip-hop',
  'Rap',
  'R&B',
  'Rock',
  'Indie',
  'EDM',
  'Classical',
  'Jazz',
  'Lo-fi',
  'Bollywood',
  'Punjabi',
  'K-pop',
  'Instrumental',
] as const;

export const LIFESTYLE_OPTIONS = [
  'Cafes',
  'Nature',
  'Beaches',
  'Mountains',
  'Travelling',
  'Shopping',
  'Movies',
  'Concerts',
  'Adventure',
  'Indoor activities',
  'Outdoor activities',
  'Exploring new places',
] as const;

export const COUNTRIES = [
  'Afghanistan',
  'Albania',
  'Algeria',
  'Andorra',
  'Angola',
  'Argentina',
  'Armenia',
  'Australia',
  'Austria',
  'Azerbaijan',
  'Bahamas',
  'Bahrain',
  'Bangladesh',
  'Barbados',
  'Belarus',
  'Belgium',
  'Belize',
  'Benin',
  'Bhutan',
  'Bolivia',
  'Bosnia and Herzegovina',
  'Botswana',
  'Brazil',
  'Brunei',
  'Bulgaria',
  'Cambodia',
  'Cameroon',
  'Canada',
  'Chile',
  'China',
  'Colombia',
  'Costa Rica',
  'Croatia',
  'Cuba',
  'Cyprus',
  'Czech Republic',
  'Denmark',
  'Dominican Republic',
  'Ecuador',
  'Egypt',
  'El Salvador',
  'Estonia',
  'Ethiopia',
  'Fiji',
  'Finland',
  'France',
  'Georgia',
  'Germany',
  'Ghana',
  'Greece',
  'Guatemala',
  'Honduras',
  'Hong Kong',
  'Hungary',
  'Iceland',
  'India',
  'Indonesia',
  'Iran',
  'Iraq',
  'Ireland',
  'Israel',
  'Italy',
  'Jamaica',
  'Japan',
  'Jordan',
  'Kazakhstan',
  'Kenya',
  'Kuwait',
  'Latvia',
  'Lebanon',
  'Lithuania',
  'Luxembourg',
  'Malaysia',
  'Maldives',
  'Malta',
  'Mauritius',
  'Mexico',
  'Moldova',
  'Monaco',
  'Mongolia',
  'Montenegro',
  'Morocco',
  'Myanmar',
  'Namibia',
  'Nepal',
  'Netherlands',
  'New Zealand',
  'Nicaragua',
  'Nigeria',
  'North Macedonia',
  'Norway',
  'Oman',
  'Pakistan',
  'Palestine',
  'Panama',
  'Paraguay',
  'Peru',
  'Philippines',
  'Poland',
  'Portugal',
  'Qatar',
  'Romania',
  'Russia',
  'Rwanda',
  'Saudi Arabia',
  'Senegal',
  'Serbia',
  'Singapore',
  'Slovakia',
  'Slovenia',
  'South Africa',
  'South Korea',
  'Spain',
  'Sri Lanka',
  'Sweden',
  'Switzerland',
  'Taiwan',
  'Tanzania',
  'Thailand',
  'Trinidad and Tobago',
  'Tunisia',
  'Turkey',
  'Uganda',
  'Ukraine',
  'United Arab Emirates',
  'United Kingdom',
  'United States',
  'Uruguay',
  'Uzbekistan',
  'Venezuela',
  'Vietnam',
  'Zambia',
  'Zimbabwe',
] as const;

export const GENDER_OPTIONS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'non_binary', label: 'Non-binary' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
] as const;

export type GenderValue = '' | (typeof GENDER_OPTIONS)[number]['value'];

export const ALLOWED_GENDER_VALUES = GENDER_OPTIONS.map((g) => g.value) as readonly Exclude<GenderValue, ''>[];

export function normalizeGender(value: unknown): GenderValue {
  if (typeof value === 'string' && (ALLOWED_GENDER_VALUES as readonly string[]).includes(value)) {
    return value as GenderValue;
  }
  return '';
}

export const HEIGHT_MIN_CM = 90;
export const HEIGHT_MAX_CM = 250;

export const PROFILE_COMPLETION_FIELDS = [
  { key: 'country', label: 'Country' },
  { key: 'hobbies', label: 'Hobbies' },
  { key: 'musicTaste', label: 'Music Taste' },
  { key: 'height', label: 'Height' },
  { key: 'lifestyle', label: 'Lifestyle Preferences' },
  { key: 'gender', label: 'Gender' },
] as const;

export type ProfileCompletionFieldKey = (typeof PROFILE_COMPLETION_FIELDS)[number]['key'];

export const COMPLETION_FIELD_WEIGHT_LABEL = '~17%';

export type HeightUnit = 'cm' | 'ft_in';

export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const safeCm = Number.isFinite(cm) ? Math.max(HEIGHT_MIN_CM, Math.min(HEIGHT_MAX_CM, cm)) : 170;
  const totalInches = Math.round(safeCm / 2.54);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return { feet, inches };
}

export function feetInchesToCm(feet: number, inches: number): number {
  const totalInches = Math.max(0, Math.round(feet)) * 12 + Math.max(0, Math.min(11, Math.round(inches)));
  return Math.max(HEIGHT_MIN_CM, Math.min(HEIGHT_MAX_CM, Math.round(totalInches * 2.54)));
}

export function formatPrivateHeight(heightCm: number | null | undefined, unit: HeightUnit = 'cm'): string {
  if (!heightCm || heightCm < HEIGHT_MIN_CM || heightCm > HEIGHT_MAX_CM) return '';
  if (unit === 'ft_in') {
    const { feet, inches } = cmToFeetInches(heightCm);
    return `${feet}'${inches}"`;
  }
  return `${Math.round(heightCm)} cm`;
}
