import { ApiError, apiRequest } from '../api.ts';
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
  let data: {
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

  try {
    data = await apiRequest('/api/discovery/interpret', {
      method: 'POST',
      body: JSON.stringify({
        description: params.description.trim(),
        isMinor: Boolean(params.isMinor),
        profileCompletion: params.profileCompletion,
      }),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 503 && err.code === 'AI_NOT_CONFIGURED') {
      throw new AiNotConfiguredError(
        err.message ||
          'AI Filters require a configured Gemini API key on the server. Manual Filters remain available.'
      );
    }
    throw new Error(err instanceof Error ? err.message : 'Unable to generate filters right now.');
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
