export const RECOMMENDATIONS_CHANGED_EVENT = 'clicksy:recommendations-changed';

export type RecommendationChangeReason =
  | 'passport_updated'
  | 'profile_updated'
  | 'suggestion_dismissed'
  | 'dismissed_cleared'
  | 'new_member_joined'
  | 'discovery_visibility_changed';

export function emitRecommendationsChanged(reason: RecommendationChangeReason): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(RECOMMENDATIONS_CHANGED_EVENT, { detail: { reason } }));
}

export function subscribeRecommendationsChanged(handler: (reason?: RecommendationChangeReason) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event) => {
    const custom = event as CustomEvent<{ reason?: RecommendationChangeReason }>;
    handler(custom.detail?.reason);
  };
  window.addEventListener(RECOMMENDATIONS_CHANGED_EVENT, listener);
  return () => window.removeEventListener(RECOMMENDATIONS_CHANGED_EVENT, listener);
}
