import type { DiscoveryFilters } from './discoveryService.ts';

export interface AiInterpretResult {
  filters: DiscoveryFilters;
  summary: string;
  notes: string[];
}

export class AiNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiNotConfiguredError';
  }
}

/**
 * Modular client wrapper for server-side natural-language filter interpretation.
 * Keeps AI logic decoupled from manual discoveryService.ts and ensures the Gemini
 * API key never enters the browser bundle.
 */
export async function interpretDescriptionToFilters(params: {
  description: string;
  isMinor?: boolean;
  profileCompletion: number;
}): Promise<AiInterpretResult> {
  const response = await fetch('/api/discovery/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      description: params.description.trim(),
      isMinor: Boolean(params.isMinor),
      profileCompletion: params.profileCompletion,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    filters?: {
      countries?: string[];
      ageMin?: number | null;
      ageMax?: number | null;
      heightMinCm?: number | null;
      heightMaxCm?: number | null;
      hobbies?: string[];
      musicTaste?: string[];
      lifestylePreferences?: string[];
      summary?: string;
      notes?: string[];
    };
  };

  if (!response.ok) {
    if (response.status === 503 && data.code === 'AI_NOT_CONFIGURED') {
      throw new AiNotConfiguredError(
        data.error ||
          'AI Filters require a configured Gemini API key on the server. Manual Filters remain available.'
      );
    }
    throw new Error(data.error || 'Unable to generate filters right now.');
  }

  const f = data.filters || {};
  return {
    filters: {
      countries: Array.isArray(f.countries) ? f.countries : [],
      ageMin: typeof f.ageMin === 'number' ? f.ageMin : null,
      ageMax: typeof f.ageMax === 'number' ? f.ageMax : null,
      heightMinCm: params.isMinor ? null : typeof f.heightMinCm === 'number' ? f.heightMinCm : null,
      heightMaxCm: params.isMinor ? null : typeof f.heightMaxCm === 'number' ? f.heightMaxCm : null,
      heightUnit: 'cm',
      hobbies: Array.isArray(f.hobbies) ? f.hobbies : [],
      musicTaste: Array.isArray(f.musicTaste) ? f.musicTaste : [],
      lifestylePreferences: Array.isArray(f.lifestylePreferences) ? f.lifestylePreferences : [],
    },
    summary: typeof f.summary === 'string' ? f.summary : 'Structured filters generated from your description.',
    notes: Array.isArray(f.notes) ? f.notes : [],
  };
}
