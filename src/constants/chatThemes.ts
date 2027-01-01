export type ChatThemeId =
  | 'default'
  | 'midnight'
  | 'arctic'
  | 'sunset'
  | 'lavender'
  | 'emerald'
  | 'light'
  | 'aurora';

export const ALLOWED_CHAT_THEMES: readonly ChatThemeId[] = [
  'default',
  'midnight',
  'arctic',
  'sunset',
  'lavender',
  'emerald',
  'light',
  'aurora',
] as const;

export interface ChatThemeMeta {
  id: ChatThemeId;
  label: string;
  description: string;
  swatchBackdrop: string;
  swatchOutgoing: string;
  swatchIncoming: string;
}

export const CHAT_THEMES: readonly ChatThemeMeta[] = [
  {
    id: 'default',
    label: 'Default Liquid Glass',
    description: 'Signature frosted glass',
    swatchBackdrop: 'linear-gradient(145deg, #000000 0%, #141416 60%, #1c1c1f 100%)',
    swatchOutgoing: 'linear-gradient(135deg, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.18) 100%)',
    swatchIncoming: 'rgba(255,255,255,0.16)',
  },
  {
    id: 'midnight',
    label: 'Midnight Black',
    description: 'Deep AMOLED obsidian',
    swatchBackdrop: 'linear-gradient(145deg, #000000 0%, #0d0d12 55%, #16161d 100%)',
    swatchOutgoing: 'linear-gradient(135deg, #32323e 0%, #1f1f27 100%)',
    swatchIncoming: 'rgba(255,255,255,0.14)',
  },
  {
    id: 'arctic',
    label: 'Arctic Glass',
    description: 'Crisp glacier & sky blue',
    swatchBackdrop: 'linear-gradient(145deg, #0b2438 0%, #104e75 55%, #0c3552 100%)',
    swatchOutgoing: 'linear-gradient(135deg, #0ea5e9 0%, #38bdf8 100%)',
    swatchIncoming: 'rgba(224,242,254,0.22)',
  },
  {
    id: 'sunset',
    label: 'Sunset Glow',
    description: 'Warm coral & amber dusk',
    swatchBackdrop: 'linear-gradient(145deg, #3b1224 0%, #7c2d3a 52%, #b45309 100%)',
    swatchOutgoing: 'linear-gradient(135deg, #f97316 0%, #fb7185 100%)',
    swatchIncoming: 'rgba(255,237,213,0.22)',
  },
  {
    id: 'lavender',
    label: 'Lavender Mist',
    description: 'Soft violet glass veil',
    swatchBackdrop: 'linear-gradient(145deg, #21153a 0%, #4c2a85 56%, #2e1d4f 100%)',
    swatchOutgoing: 'linear-gradient(135deg, #8b5cf6 0%, #c084fc 100%)',
    swatchIncoming: 'rgba(243,232,255,0.22)',
  },
  {
    id: 'emerald',
    label: 'Emerald Glass',
    description: 'Refined jade & forest tint',
    swatchBackdrop: 'linear-gradient(145deg, #062822 0%, #065f46 58%, #0c3b31 100%)',
    swatchOutgoing: 'linear-gradient(135deg, #10b981 0%, #34d399 100%)',
    swatchIncoming: 'rgba(209,250,229,0.22)',
  },
  {
    id: 'light',
    label: 'Minimal Light',
    description: 'Clean airy porcelain glass',
    swatchBackdrop: 'linear-gradient(145deg, #f8fafc 0%, #e2e8f0 100%)',
    swatchOutgoing: 'linear-gradient(135deg, #0f172a 0%, #334155 100%)',
    swatchIncoming: 'rgba(255,255,255,0.9)',
  },
  {
    id: 'aurora',
    label: 'Aurora',
    description: 'Teal, indigo & rose glow',
    swatchBackdrop: 'linear-gradient(145deg, #09203f 0%, #0f766e 45%, #5b21b6 100%)',
    swatchOutgoing: 'linear-gradient(135deg, #06b6d4 0%, #8b5cf6 100%)',
    swatchIncoming: 'rgba(236,254,255,0.2)',
  },
] as const;

export function normalizeChatTheme(value: unknown): ChatThemeId {
  if (typeof value === 'string' && (ALLOWED_CHAT_THEMES as readonly string[]).includes(value)) {
    return value as ChatThemeId;
  }
  return 'default';
}

export function getChatThemeMeta(id: ChatThemeId): ChatThemeMeta {
  return CHAT_THEMES.find((t) => t.id === id) || CHAT_THEMES[0];
}
