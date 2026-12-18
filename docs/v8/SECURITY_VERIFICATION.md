# CampusChat V8 — Security & Privacy Verification

## 1. Access Control & Session Integrity
- **Auth Cache Consistency (`apps/api/src/routes/auth.ts`, `middleware/auth.ts`):** Closed session cache invalidation gaps across `/phone/link`, `/phone/recover`, `/refresh` reuse/rotation, `/email/verify-otp`, `/credentials/set`, and `/verify-email` (`invalidateAuthCacheForUser` / `invalidateAuthCacheForSession`).
- **Mandatory Email OTP:** Preserved strict `requireVerifiedEmail` middleware on all authenticated REST routes and Socket.IO handshake (`REQUIRE_EMAIL_VERIFICATION=true` in production).
- **Private Media Authorization (`uploads.ts`, `storage.ts`):**
  - Avatar, group photo, voice note, video, and document files remain in private Supabase S3 storage (`cache-control: private, no-store`, `X-Content-Type-Options: nosniff`).
  - Media streaming validates Bearer JWT / HTTP-only session cookie OR short-lived HMAC signed query parameters (`?sig=&uid=&exp=`) AND conversation/subject membership.
  - Added magic-byte signature validation for new audio/video formats (`MP3`, `OGG`, `WAV`, `AAC`, `M4A`, `MP4`, `MOV`, `WEBM`) alongside images/documents (`INVALID_FILE_SIGNATURE` rejection verified in `v8-features.test.ts`).
  - Added `mediaSrc: ["'self'", 'blob:', 'data:', 'https:']` to Helmet CSP (`app.ts`) so `<audio>`/`<video>` playback works strictly without relaxing script/object CSP.
  - Sanitized `Content-Disposition` filenames against header injection.
- **Socket Room Isolation (`communities.ts`, `safety.ts`, `conversations.ts`):**
  - Active members newly joining subjects via code or enrollment approval join `conv:<id>` rooms live; removed/blocked members leave rooms immediately; unblocking rejoins `conv:<dmId>`.
  - Group permissions (`postingPolicy: 'ADMINS_ONLY'`, `membersCanInvite`) enforced server-side on REST & Socket message/invite routes (`403 ANNOUNCEMENT_ONLY` / `403`).
- **Account Isolation & Confirmations:**
  - Android SQLite caches enforce `ensureAccountCacheIsolation(userId)` and wipe cached files/conversations on account switch or logout.
  - Android & Web enforce explicit confirmation dialogs before destructive Clear Chat, Delete Chat, Remove Member (mobile), Leave Group, Delete Group, Block User, Remove Downloads, and Delete Account operations.

---

## 2. Production Dependency Audit (`npm audit --omit=dev`)
Executed cleanly after V8 package updates (`expo-audio`, `expo-video`, `expo-image-picker`, `expo-clipboard`, `expo-splash-screen`):
- Reported **9 advisories (3 moderate, 6 high)** in production dependency tree resolution:
  - `prisma` -> `@prisma/config` -> `deepmerge-ts` (`GHSA-ggr8-5vv4-36mx`, High) & `effect` (`GHSA-7589-6fvf-x4pw`, High): Prisma CLI config dependencies, not imported in Express API request handlers at runtime.
  - `expo` -> `@expo/fingerprint` -> `minimatch` (`GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`, Moderate): Expo CLI fingerprinting tooling, not bundled into the Android Hermes binary (`expo export`). Fixing requires breaking downgrade (`expo@52`), deliberately avoided per policy.
  - `engine.io-client` -> `ws` (`GHSA-37g9-w4hg-h9qr`, High): Client-side transport dependency (`ws`), whereas the Express backend hosts Socket.IO server (`socket.io` -> `engine.io`). Note: socket payload size limits (`maxHttpBufferSize` / rate limits) mitigate large frame abuse on server side.
- Zero `npm audit fix --force` downgrades applied.

---

## 3. External Infrastructure Honest Constraints
- **Push Notification Delivery:** Expo Push HTTP dispatch in production includes `AbortSignal.timeout(8000)` and automatic `DeviceNotRegistered` token pruning. Full native Android FCM remote delivery remains **BLOCKED** externally by GCP organization policy `iam.disableServiceAccountKeyCreation` (preventing Firebase service account JSON key upload to EAS) and **NOT TESTED** without physical Android runtime.
