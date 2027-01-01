/**
 * Maps Gemini API SDK/HTTP errors into safe, plain-English messages without exposing any API key.
 */
export function classifyGeminiError(
  err: unknown,
  fallbackMessage: string
): { status: number; code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthenticated') ||
    lower.includes('401') ||
    lower.includes('403')
  ) {
    return {
      status: 503,
      code: 'AI_INVALID_KEY',
      message: 'The server Gemini API key was rejected. Check GEMINI_API_KEY in AI Studio Secrets.',
    };
  }

  if (lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      status: 429,
      code: 'AI_RATE_LIMITED',
      message: 'AI quota or rate limit reached right now. Please try again in a moment.',
    };
  }

  if (lower.includes('timeout') || lower.includes('enotfound') || lower.includes('econn') || lower.includes('fetch failed')) {
    return {
      status: 502,
      code: 'AI_NETWORK_ERROR',
      message: 'Could not reach the AI service right now. Please try again shortly.',
    };
  }

  return {
    status: 502,
    code: 'AI_UNAVAILABLE',
    message: fallbackMessage,
  };
}
