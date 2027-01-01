/**
 * Formats a user's last-active timestamp into a concise relative label.
 * Only call this when the user's Activity Status is visible and the user is offline.
 */
export function formatLastActive(
  lastSeen: number | string | null | undefined,
  nowMs: number = Date.now()
): string | null {
  if (lastSeen === null || lastSeen === undefined || lastSeen === '') return null;
  const ts = typeof lastSeen === 'number' ? lastSeen : Date.parse(lastSeen);
  if (!Number.isFinite(ts) || ts <= 0) return null;

  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Active just now';

  const mins = Math.floor(diffSec / 60);
  if (mins < 60) {
    return mins === 1 ? 'Active 1 minute ago' : `Active ${mins} minutes ago`;
  }

  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return hours === 1 ? 'Active 1 hour ago' : `Active ${hours} hours ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return days === 1 ? 'Active 1 day ago' : `Active ${days} days ago`;
  }

  const date = new Date(ts);
  const formatted = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `Active ${formatted}`;
}
