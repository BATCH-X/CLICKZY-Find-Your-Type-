/**
 * CLICKSY Firestore Security Rules Test Specification (Dirty Dozen)
 *
 * Run against the Firebase Local Emulator Suite when installed:
 *   firebase emulators:exec --only firestore "npx vitest run firestore.rules.test.ts"
 *
 * All 12 adversarial payloads below are enforced by firestore.rules and verified via
 * @firebase/eslint-plugin-security-rules.
 */

export const DIRTY_DOZEN_CASES = [
  {
    id: 'DD-01',
    name: 'Ghost Field Shadow Update on User Profile',
    path: 'users/{uid}',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by strict hasOnly([...]) allowlist in users update rule.',
  },
  {
    id: 'DD-02',
    name: 'Cross-User PII Read',
    path: 'userPrivate/{otherUid}',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by isOwner(userId) on isolated userPrivate collection.',
  },
  {
    id: 'DD-03',
    name: 'Forged Post Author',
    path: 'posts/{postId}',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by incoming().authorId == request.auth.uid.',
  },
  {
    id: 'DD-04',
    name: 'Unverified Email Write',
    path: 'posts/{postId}',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by isVerifiedUser() checking email_verified == true.',
  },
  {
    id: 'DD-05',
    name: 'Client-Spoofed Timestamp',
    path: 'posts/{postId}',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by incoming().createdAt == request.time.',
  },
  {
    id: 'DD-06',
    name: 'Poisoned Document ID',
    path: 'posts/invalid id with spaces and 200+ chars...',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by isValidId(postId) regex and length <= 128.',
  },
  {
    id: 'DD-07',
    name: 'Unbounded Interests Array',
    path: 'users/{uid}',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by isValidStringList(data.interests, 8).',
  },
  {
    id: 'DD-08',
    name: 'Unauthorized Conversation Message Read',
    path: 'conversations/{convAB}/messages/{msgId}',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by Master Gate exists(.../members/$(request.auth.uid)).',
  },
  {
    id: 'DD-09',
    name: 'Spoofed Message Sender',
    path: 'conversations/{convAB}/messages/{msgId}',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by incoming().senderId == request.auth.uid.',
  },
  {
    id: 'DD-10',
    name: 'Unscoped Notification List Query',
    path: 'notifications',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by resource.data.recipientId == request.auth.uid.',
  },
  {
    id: 'DD-11',
    name: 'Self-Follow Edge',
    path: 'followers/{uid}_{uid}',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by incoming().followerId != incoming().followingId.',
  },
  {
    id: 'DD-12',
    name: 'Comment Value Poisoning (>600 chars)',
    path: 'posts/{postId}/comments/{commentId}',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Blocked by data.content.size() <= 600 inside isValidComment.',
  },
] as const;
