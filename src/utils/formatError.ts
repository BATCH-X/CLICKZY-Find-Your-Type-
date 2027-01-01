/**
 * Converts thrown errors (including JSON-encoded FirestoreErrorInfo payloads)
 * into clean, user-friendly toast messages while keeping diagnostics in console logs.
 */
export function formatFriendlyError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const raw = err.message?.trim();
  if (!raw) return fallback;

  // Unwrap JSON-serialized FirestoreErrorInfo thrown by handleFirestoreError
  if (raw.startsWith('{') && raw.includes('"error"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        const inner = parsed.error.trim();
        if (/missing or insufficient permissions/i.test(inner)) {
          return 'You do not have permission to complete this action. Please refresh and try again.';
        }
        if (/unavailable|offline|network/i.test(inner)) {
          return 'Network issue while updating. Check your connection and try again.';
        }
        if (/quota exceeded/i.test(inner)) {
          return 'Service quota temporarily exceeded. Please try again later.';
        }
        return inner.length > 140 ? fallback : inner;
      }
    } catch {
      return fallback;
    }
  }

  if (/missing or insufficient permissions/i.test(raw)) {
    return 'You do not have permission to complete this action. Please refresh and try again.';
  }

  return raw.length > 160 ? fallback : raw;
}
