# CLICKSY — Find Your Kind of Weird.

CLICKSY is a global, friendship-first social networking platform built with React, Vite, Express, **Google Cloud Firestore & Firebase Authentication** (active), and a pluggable repository layer engineered for seamless future migration to **MongoDB Atlas** without rebuilding the frontend.

## Architecture Overview (Layered)

1. **Frontend (`src/pages/`, `src/components/`, `src/layouts/`)**
   - Unchanged glassmorphic UI with desktop 3-column layout and mobile bottom navigation.
   - Communicates exclusively through the backend-agnostic `dataService` layer and Auth/Socket contexts — zero raw database queries inside UI components.
2. **Swappable Data / Repository Layer (`src/services/data/`)**
   - `types.ts` — Shared `DataServiceContract` and normalized payload interfaces.
   - `firestoreAdapter.ts` — Active adapter backed by Google Cloud Firestore + real-time `onSnapshot` listeners + `serverTimestamp()` + atomic `writeBatch` operations + `getCountFromServer` unread counts.
   - `restApiAdapter.ts` — Inactive REST/Socket.IO adapter targeting the Express + Mongoose backend in `/server/` (ready for MongoDB Atlas cutover).
   - `index.ts` — Selects the active provider using `VITE_DATA_PROVIDER` (`'firebase'` default, `'mongodb'` for Atlas cutover).
3. **Authentication (`src/context/AuthContext.tsx`, `src/services/firebase.ts`)**
   - Active provider: **Firebase Authentication** with Google Sign-In enabled out of the box.
   - Email/password sign-up/sign-in is wired end-to-end; enable the **Email/Password** sign-in method in Firebase Console (`Authentication → Sign-in method`) to turn it on in production.
4. **Database (`firebase-blueprint.json`, `firestore.rules`)**
   - Active cloud database: Google Cloud Firestore (`ai-studio-clicksy-edd47275-1a55-4105-b520-71c9a9b66e8b`).
   - Organized collections:
     - `users` (public profile) + `userPrivate` (PII email/DOB split) + `userSettings` (privacy & notification preferences) + `usernames` (unique lowercase handle claims)
     - `posts`, `comments`, `likes`, `reposts`, `followers`
     - `conversations` + `conversations/{id}/members` + `conversations/{id}/messages`
     - `notifications`
   - Secured by default-deny `firestore.rules` (linted with `@firebase/eslint-plugin-security-rules` and deployed). Always review and further harden rules before broad public launch.
5. **Backend / API & File Storage (`server.ts`, `server/routes/`)**
   - `GET /api/health` — Reports active `dataProvider` (`firebase` or `mongodb`), database state, Cloudinary state, and migration readiness.
   - `GET /api/storage/status` — Reports media storage configuration status.
   - `POST /api/storage/upload` — Rate-limited Cloudinary upload proxy (validates MIME type & folder; returns honest `503` when `CLOUDINARY_*` env vars are unset).
   - `GET /api/migration/schema` — Read-only 1:1 Firestore → MongoDB Atlas collection and field mapping contract.
   - Legacy Express + Mongoose + Socket.IO routes remain intact under `/server/` for future Atlas activation.

## Environment Variables

See `.env.example`:

- **Active Firebase Mode (default)**:
  - `DATA_PROVIDER=firebase`
  - `VITE_DATA_PROVIDER=firebase`
  - Firebase client config is loaded from `firebase-applet-config.json`.
- **Optional Media Storage (Cloudinary)**:
  - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- **Future MongoDB Atlas Cutover (not required yet)**:
  - `DATA_PROVIDER=mongodb`, `VITE_DATA_PROVIDER=mongodb`
  - `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL`
  - `VITE_API_URL`, `VITE_SOCKET_URL` (only when frontend and backend are hosted on separate domains)

## Future MongoDB Atlas Migration Strategy

Because all frontend screens talk to `dataService` (`src/services/data/types.ts`) and Express retains the full Mongoose stack in `/server/`, migrating to MongoDB Atlas requires **no frontend redesign or rewrite**:

1. **Provision MongoDB Atlas** cluster (M0+ tier), create a database user, configure IP access, and copy `MONGODB_URI`.
2. **Export Firestore Data**: Use Firestore export (`gcloud firestore export` or a one-time Node script with service account credentials) to dump all collections listed in `GET /api/migration/schema`.
3. **Transform & Import**: Map documents 1:1 using `/api/migration/schema`:
   - Merge `users/{uid}`, `userPrivate/{uid}`, and `userSettings/{uid}` into the Mongoose `User` collection.
   - Preserve original UIDs in a `legacyFirebaseUid` field or deterministic ID map so foreign keys across `posts`, `comments`, `likes`, `reposts`, `follows`, `conversations`, `messages`, and `notifications` stay intact.
   - Trigger password-reset emails or retain federated Google Sign-In verification for migrated accounts.
4. **Configure & Deploy `/server/`**: Set `DATA_PROVIDER=mongodb`, `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL`, and `CLOUDINARY_*` on your Node host (e.g., Render / Cloud Run).
5. **Switch Frontend**: Set `VITE_DATA_PROVIDER=mongodb` (plus `VITE_API_URL` and `VITE_SOCKET_URL` if hosted separately) and redeploy.
6. **Verify & Retire**: Run end-to-end smoke checks on auth, posts, likes, comments, follows, real-time messaging, and notifications, then sunset the Firestore database once verified.
