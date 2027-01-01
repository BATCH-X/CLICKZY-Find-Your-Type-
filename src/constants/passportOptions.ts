export const PERSONALITY_TRAIT_OPTIONS = [
  'Curious',
  'Calm',
  'Thoughtful',
  'Playful',
  'Creative',
  'Analytical',
  'Empathetic',
  'Spontaneous',
  'Organized',
  'Optimistic',
  'Introverted',
  'Extroverted',
  'Ambivert',
  'Adventurous',
  'Patient',
  'Witty',
] as const;

export const LANGUAGE_OPTIONS = [
  'English',
  'Hindi',
  'Spanish',
  'French',
  'German',
  'Mandarin',
  'Japanese',
  'Korean',
  'Arabic',
  'Portuguese',
  'Italian',
  'Russian',
  'Marathi',
  'Tamil',
  'Telugu',
  'Bengali',
  'Urdu',
  'Turkish',
  'Dutch',
  'Indonesian',
] as const;

export const FAVORITE_ACTIVITY_OPTIONS = [
  'Coffee chats',
  'Late-night walks',
  'Board games',
  'Video games',
  'Concerts & live music',
  'Museums & galleries',
  'Cooking together',
  'Hiking & trails',
  'Movie nights',
  'Book clubs',
  'Coding & building',
  'Sports & fitness',
  'Photography walks',
  'Road trips',
  'Language practice',
  'Volunteering',
] as const;

export const TRAVEL_INTEREST_OPTIONS = [
  'City breaks',
  'Mountains',
  'Beaches',
  'Cultural heritage',
  'Food tourism',
  'Backpacking',
  'Solo travel',
  'Road trips',
  'Nature retreats',
  'Photography trips',
  'Train journeys',
  'Local hidden gems',
] as const;

export const CONVERSATION_STYLE_OPTIONS = [
  { value: 'deep_talks', label: 'Deep talks & big ideas' },
  { value: 'playful_banter', label: 'Playful banter & humor' },
  { value: 'voice_notes', label: 'Voice notes & storytelling' },
  { value: 'listener', label: 'Thoughtful listener' },
  { value: 'balanced', label: 'Balanced mix of chill & curious' },
] as const;

export type ConversationStyleValue = '' | (typeof CONVERSATION_STYLE_OPTIONS)[number]['value'];

export const COMMON_GOAL_OPTIONS = [
  { value: 'making_friends', label: 'Making genuine friends' },
  { value: 'learning_languages', label: 'Learning new languages' },
  { value: 'creative_projects', label: 'Creative collaborations' },
  { value: 'study_focus', label: 'Study & learning buddies' },
  { value: 'fitness_buddies', label: 'Active & fitness buddies' },
  { value: 'travel_buddies', label: 'Travel stories & tips' },
  { value: 'music_gaming', label: 'Music & gaming nights' },
  { value: 'career_growth', label: 'Ideas & entrepreneurship' },
] as const;

export const DAILY_CONVERSATION_PROMPTS = [
  "What's a small habit that genuinely made your days calmer or happier?",
  'If you could master one creative skill overnight, what would you pick and why?',
  "What's a song or album that instantly takes you back to a favorite memory?",
  'What is a topic you could happily talk about for an hour without notes?',
  "What's the best recommendation (book, film, game, or cafe) you received this year?",
  'When you recharge after a busy week, do you prefer quiet space or good company?',
  "What's one place you've never visited yet that keeps drawing your curiosity?",
  'If we had two free hours on a Saturday afternoon, what activity would you suggest?',
  "What's a word or phrase from another language that you wish existed in English?",
  'What project, hobby, or goal are you most excited to explore next?',
] as const;

export function getDailyPrompt(date = new Date()): string {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - start.getTime();
  const dayOfYear = Math.floor(diff / 86400000);
  return DAILY_CONVERSATION_PROMPTS[dayOfYear % DAILY_CONVERSATION_PROMPTS.length];
}

export function getConversationStyleLabel(value: string | undefined): string {
  return CONVERSATION_STYLE_OPTIONS.find((o) => o.value === value)?.label || '';
}

export function getCommonGoalLabel(value: string): string {
  return COMMON_GOAL_OPTIONS.find((o) => o.value === value)?.label || value;
}

export interface PassportVisibilitySettings {
  personalityTraits: boolean;
  languages: boolean;
  favoriteActivities: boolean;
  travelInterests: boolean;
  conversationStyle: boolean;
  commonGoals: boolean;
  hobbies: boolean;
  musicTaste: boolean;
}

export const DEFAULT_PASSPORT_VISIBILITY: PassportVisibilitySettings = {
  personalityTraits: true,
  languages: true,
  favoriteActivities: true,
  travelInterests: true,
  conversationStyle: true,
  commonGoals: true,
  hobbies: true,
  musicTaste: false,
};
