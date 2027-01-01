import { GoogleGenAI } from '@google/genai';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { env, isGeminiConfigured } from '../config/env.ts';
import { classifyGeminiError } from '../utils/geminiError.ts';
import {
  COUNTRIES,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  HOBBY_OPTIONS,
  LIFESTYLE_OPTIONS,
  MUSIC_GENRE_OPTIONS,
} from '../../src/constants/profileOptions.ts';

const interpretRequestSchema = z.object({
  description: z
    .string()
    .trim()
    .min(3, 'Please describe the kind of people you would like to discover.')
    .max(500, 'Please keep your description under 500 characters.'),
  isMinor: z.boolean().optional().default(false),
  profileCompletion: z.number().min(0).max(100).optional(),
});

export interface InterpretedDiscoveryFilters {
  countries: string[];
  ageMin: number | null;
  ageMax: number | null;
  heightMinCm: number | null;
  heightMaxCm: number | null;
  hobbies: string[];
  musicTaste: string[];
  lifestylePreferences: string[];
  summary: string;
  notes: string[];
}

const COUNTRY_BY_LOWER = new Map(COUNTRIES.map((c) => [c.toLowerCase(), c]));
const HOBBY_BY_LOWER = new Map(HOBBY_OPTIONS.map((h) => [h.toLowerCase(), h]));
const MUSIC_BY_LOWER = new Map(MUSIC_GENRE_OPTIONS.map((m) => [m.toLowerCase(), m]));
const LIFESTYLE_BY_LOWER = new Map(LIFESTYLE_OPTIONS.map((l) => [l.toLowerCase(), l]));

function hasGeminiKey(): boolean {
  return isGeminiConfigured;
}

function pickAllowed(input: unknown, allowlist: Map<string, string>, maxItems: number): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const match = allowlist.get(item.trim().toLowerCase());
    if (match && !seen.has(match)) {
      seen.add(match);
      out.push(match);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function clampAge(val: unknown, isMinor: boolean): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const min = isMinor ? 13 : 18;
  const max = isMinor ? 17 : 100;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function clampHeight(val: unknown, isMinor: boolean): number | null {
  if (isMinor) return null;
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return Math.max(HEIGHT_MIN_CM, Math.min(HEIGHT_MAX_CM, Math.round(val)));
}

export function sanitizeInterpretedFilters(
  raw: Record<string, unknown>,
  isMinor: boolean
): InterpretedDiscoveryFilters {
  const countries = pickAllowed(raw.countries, COUNTRY_BY_LOWER, 10);
  const hobbies = pickAllowed(raw.hobbies, HOBBY_BY_LOWER, 10);
  const musicTaste = pickAllowed(raw.musicTaste, MUSIC_BY_LOWER, 8);
  const lifestylePreferences = pickAllowed(raw.lifestylePreferences, LIFESTYLE_BY_LOWER, 8);

  let ageMin = clampAge(raw.ageMin, isMinor);
  let ageMax = clampAge(raw.ageMax, isMinor);
  if (ageMin !== null && ageMax !== null && ageMin > ageMax) {
    [ageMin, ageMax] = [ageMax, ageMin];
  }

  let heightMinCm = clampHeight(raw.heightMinCm, isMinor);
  let heightMaxCm = clampHeight(raw.heightMaxCm, isMinor);
  if (heightMinCm !== null && heightMaxCm !== null && heightMinCm > heightMaxCm) {
    [heightMinCm, heightMaxCm] = [heightMaxCm, heightMinCm];
  }

  const notes: string[] = [];
  if (isMinor && (raw.heightMinCm != null || raw.heightMaxCm != null)) {
    notes.push('Height filters are disabled for accounts under 18.');
  }
  if (Array.isArray(raw.notes)) {
    for (const n of raw.notes) {
      if (typeof n === 'string' && n.trim()) {
        notes.push(n.trim().slice(0, 140));
        if (notes.length >= 3) break;
      }
    }
  }

  const rawSummary = typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 200) : '';

  return {
    countries,
    ageMin,
    ageMax,
    heightMinCm,
    heightMaxCm,
    hobbies,
    musicTaste,
    lifestylePreferences,
    summary: rawSummary || 'Structured filters generated from your description.',
    notes,
  };
}

const INTERPRETER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    countries: {
      type: 'array',
      items: { type: 'string' },
      description: 'Country names matching the provided allowlist.',
    },
    ageMin: {
      type: ['number', 'null'],
      description: 'Minimum age requested, or null if unspecified.',
    },
    ageMax: {
      type: ['number', 'null'],
      description: 'Maximum age requested, or null if unspecified.',
    },
    heightMinCm: {
      type: ['number', 'null'],
      description: 'Minimum height in cm ONLY if explicitly requested by an adult user; otherwise null.',
    },
    heightMaxCm: {
      type: ['number', 'null'],
      description: 'Maximum height in cm ONLY if explicitly requested by an adult user; otherwise null.',
    },
    hobbies: {
      type: 'array',
      items: { type: 'string' },
      description: 'Hobbies selected strictly from the provided HOBBY_OPTIONS allowlist.',
    },
    musicTaste: {
      type: 'array',
      items: { type: 'string' },
      description: 'Music genres selected strictly from the provided MUSIC_GENRE_OPTIONS allowlist.',
    },
    lifestylePreferences: {
      type: 'array',
      items: { type: 'string' },
      description: 'Lifestyle preferences selected strictly from the provided LIFESTYLE_OPTIONS allowlist.',
    },
    summary: {
      type: 'string',
      description: 'One short neutral sentence summarizing the interpreted filters.',
    },
    notes: {
      type: 'array',
      items: { type: 'string' },
      description: 'Optional brief clarifications (e.g., if a request was unsupported or outside allowed age bounds).',
    },
  },
  required: [
    'countries',
    'ageMin',
    'ageMax',
    'heightMinCm',
    'heightMaxCm',
    'hobbies',
    'musicTaste',
    'lifestylePreferences',
    'summary',
    'notes',
  ],
  additionalProperties: false,
};

export async function interpretDiscoveryFilters(
  req: Request,
  res: Response,
  _next: NextFunction
): Promise<void> {
  const parsed = interpretRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid discovery description.' });
    return;
  }

  if (parsed.data.profileCompletion !== undefined && parsed.data.profileCompletion < 100) {
    res.status(403).json({
      error: 'Complete your profile to 100% to unlock AI Discovery Filters.',
      code: 'PROFILE_INCOMPLETE',
    });
    return;
  }

  if (!hasGeminiKey()) {
    res.status(503).json({
      error:
        'AI Filters require a configured Gemini API key on the server (Settings → Secrets → GEMINI_API_KEY). Manual Filters remain fully available.',
      code: 'AI_NOT_CONFIGURED',
    });
    return;
  }

  const { description, isMinor } = parsed.data;
  const ageBounds = isMinor ? '13 to 17 (minor safety mode — NEVER return ages 18+ or any height filter)' : '18 to 100 (adults only)';

  const systemPrompt = [
    'You translate natural-language people discovery descriptions into structured filter JSON for TWIBE.',
    'STRICT RULES:',
    '- NEVER invent users, profiles, names, photos, or private facts.',
    '- NEVER recommend users based on height, appearance, or attractiveness.',
    '- Return values ONLY from the exact allowlists below. Omit anything not clearly requested.',
    `- Allowed age range for this viewer: ${ageBounds}.`,
    isMinor ? '- Set heightMinCm and heightMaxCm strictly to null for this minor viewer.' : '- Only set heightMinCm/heightMaxCm (90-250 cm) if the user explicitly mentions a height range.',
    `- COUNTRIES: ${COUNTRIES.join(', ')}`,
    `- HOBBY_OPTIONS: ${HOBBY_OPTIONS.join(', ')}`,
    `- MUSIC_GENRE_OPTIONS: ${MUSIC_GENRE_OPTIONS.join(', ')}`,
    `- LIFESTYLE_OPTIONS: ${LIFESTYLE_OPTIONS.join(', ')}`,
    'Map closely related words carefully (e.g. "cafes" -> "Coffee & Cafes", "travelling" -> "Traveling", "nature" -> "Nature" or "Hiking", "football" -> "Football", "tech" -> "Technology", "indie music" -> "Indie").',
    'Never include explanations outside the JSON schema.',
  ].join('\n');

  try {
    const ai = new GoogleGenAI({
      apiKey: env.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `${systemPrompt}\n\nUser description: ${description}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: INTERPRETER_JSON_SCHEMA,
      },
    });

    const rawText = (interaction.output_text || '').trim();

    if (!rawText) {
      res.status(502).json({ error: 'AI did not return filter criteria. Please try rephrasing your description.' });
      return;
    }

    let json: Record<string, unknown>;
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      res.status(502).json({ error: 'AI response could not be parsed. Please try rephrasing your description.' });
      return;
    }

    const filters = sanitizeInterpretedFilters(json, isMinor);
    res.json({ filters });
  } catch (err) {
    console.error('[TWIBE] AI discovery interpret error:', err instanceof Error ? err.message : err);
    const classified = classifyGeminiError(
      err,
      'AI interpretation is temporarily unavailable. Please try again or use Manual Filters.'
    );
    res.status(classified.status).json({
      error: classified.message,
      code: classified.code,
    });
  }
}
