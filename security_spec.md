# CLICKSY Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: `email` and `dateOfBirth` live exclusively in `/userPrivate/{userId}` and are readable/writable ONLY when `request.auth.uid == userId`. Public `/users/{userId}` contains zero PII.
2. **Identity Integrity**: Every document carrying `uid`, `authorId`, `senderId`, `userId`, `followerId`, or `actorId` must equal `request.auth.uid` on creation.
3. **Immutable Ownership & Timestamps**: `createdAt`, `uid`, `authorId`, `postId`, `conversationId`, `senderId`, `recipientId`, and `participantIds` cannot change after creation. Server time (`request.time`) is strictly required on `createdAt` / `updatedAt`.
4. **Master Gate for Conversations**: Reading or writing `/conversations/{conversationId}/messages/{messageId}` requires membership in `/conversations/{conversationId}/members/{request.auth.uid}`.
5. **Bounded Arrays & Strict Keys**: Every `create` verifies `keys().hasAll(...)` and `keys().hasOnly(...)`; every `update` verifies `isValid[Entity](incoming())` AND `affectedKeys().hasOnly(...)`. Arrays (`interests`, `participantIds`, `readBy`) are strictly size-bounded.
6. **Path ID Poisoning Guard**: Every single-document `get`, `create`, `update`, and `delete` validates the document ID format (`^[a-zA-Z0-9_\\-]+$`, length `<= 128`).
7. **Secure List Queries**: Private collections (`conversations`, `notifications`, `userPrivate`, `userSettings`) enforce `request.auth.uid` directly inside `allow list` rules.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Ghost Field Shadow Update on User Profile**: `{ "displayName": "Alex", "isAdmin": true, "updatedAt": "<serverTime>" }` → Blocked by `hasOnly(...)`.
2. **Cross-User PII Read**: Authenticated user B reads `/userPrivate/{userA}` → Blocked by `isOwner(userId)`.
3. **Forged Post Author**: User A creates `/posts/p1` with `authorId: userB` → Blocked by `data.authorId == request.auth.uid`.
4. **Unverified Email Write**: User with `email_verified == false` creates `/posts/p1` → Blocked by `isVerifiedUser()`.
5. **Client-Spoofed Timestamp**: User creates `/posts/p1` with `createdAt: "2020-01-01T00:00:00Z"` → Blocked by `incoming().createdAt == request.time`.
6. **Poisoned Document ID**: User creates `/posts/` + 200-char random string with spaces/symbols → Blocked by `isValidId(postId)`.
7. **Unbounded Interests Array**: User updates `/users/{uid}` with 25 interests → Blocked by `interests.size() <= 8`.
8. **Unauthorized Conversation Message Snooping**: User C (not in `members`) reads `/conversations/{convAB}/messages/{m1}` → Blocked by Master Gate `exists(.../members/$(request.auth.uid))`.
9. **Spoofed Message Sender**: User A writes message inside `convAB` with `senderId: userB` → Blocked by `incoming().senderId == request.auth.uid`.
10. **Cross-User Notification Read**: User A lists `/notifications` without `where('recipientId', '==', userA)` → Blocked by `resource.data.recipientId == request.auth.uid`.
11. **Self-Follow Edge**: User A creates `/followers/{userA}_{userA}` with `followerId == followingId` → Blocked by `incoming().followerId != incoming().followingId`.
12. **Comment Value Poisoning**: User A creates `/posts/p1/comments/c1` with a 5,000-character `content` string → Blocked by `content.size() <= 600`.
