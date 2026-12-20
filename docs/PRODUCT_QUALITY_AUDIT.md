# CampusChat — Product Quality, Defect Remediation & Release Audit

- **Branch**: `enhancement/chat-v2`
- **Design System Preserved**: Neutral Charcoal (`#18181B`), Restrained Blue Accent (`#2563EB`), Muted Grey (`#71717A`), Crisp Borders (`#E4E4E7`), Light Canvas (`#F8F9FB`) / Surface (`#FFFFFF`), Dark Background (`#181A1F`).

---

## 1. Reported Defect Root Causes, Fixes & Verification Results

### 1.1 Incorrect sender identity when switching between accounts
- **Root Cause**: `apps/web/src/lib/socket.ts` cached a module-level `socketInstance` without tracking the authenticated `userId`. When a user logged out/logged in as a different account on `/login` or `/register`, `AuthPage.tsx` updated Zustand `user` via `setUser(res.user)` without calling `disconnectSocket()`, clearing TanStack Query cache, or keying `<AppShell>` per user — leaving Socket.IO authenticated on the previous user's cookie/session.
- **Affected Files**: `apps/web/src/lib/socket.ts`, `apps/web/src/pages/AuthPage.tsx`, `apps/web/src/pages/ProfilePage.tsx`, `apps/web/src/stores/useAppStore.ts`, `apps/web/src/components/AppShell.tsx`, `apps/web/src/App.tsx`.
- **Fix Implemented**: Added `userId`-aware socket reset in `connectSocket(userId)` (`socket.ts`), added `resetSessionState()` in `useAppStore.ts`, cleared Socket.IO (`disconnectSocket()`) + QueryClient + Zustand session state on login/register/logout/delete, and keyed `<AppShell key={user.id}>` in `App.tsx` so switching accounts cleanly tears down and re-initializes the active socket and workspace state.
- **Regression Test & Result**: `e2e/release-candidate.spec.ts` ("Same-Browser Cross-Tab Cookie Account Switch Verification") — verified Student Beta logged in and sent `"Sent after cross-tab switch"` cleanly with Student Beta identity (**Passed**).

### 1.2 Shared browser cookie & stale authentication state across tabs
- **Root Cause**: Browsers share HTTP-only cookies across same-origin tabs, but open background tabs had no cross-tab synchronization mechanism (`BroadcastChannel` / `storage` events / focus revalidation) and continued rendering stale Zustand/Query state from the prior cookie holder.
- **Affected Files**: `apps/web/src/lib/authSync.ts` (new), `apps/web/src/App.tsx`, `apps/web/src/pages/AuthPage.tsx`, `apps/web/src/pages/ProfilePage.tsx`.
- **Fix Implemented**: Created `authSync.ts` combining `BroadcastChannel('campuschat_auth_sync')` with `window.localStorage` (`mca_auth_sync_event`) fallback; subscribed in `App.tsx` alongside `focus` and `visibilitychange` handlers (`syncSessionFromCookie()`) calling `GET /api/v1/auth/me` and tearing down stale Socket/Query/Zustand state whenever cookie user ID changes.
- **Regression Test & Result**: `e2e/release-candidate.spec.ts` — Tab 1 logged in as Student Alpha automatically synced to Student Beta after Tab 2 logged out and signed in as Beta without page reload (**Passed**).

### 1.3 Inconsistent sent, delivered, and read receipts
- **Root Cause**:
  1. `apps/mobile/src/lib/socket.ts` and `apps/mobile/app/chat/[id].tsx` subscribed to the wrong Socket.IO event name (`'receipt:updated'` instead of `'receipt:update'`) and omitted `'message:delivered'` acknowledgements on live incoming messages.
  2. In `apps/api/src/routes/conversations.ts`, `GET /:id/messages` did not record `deliveredAt` when recipients fetched missed messages sent while offline, leaving receipts stuck on single-tick `Sent`, and `POST /:id/read` + Socket `message:read` unconditionally overwrote `deliveredAt` on update.
- **Affected Files**: `apps/api/src/routes/conversations.ts`, `apps/api/src/socket/index.ts`, `apps/mobile/src/lib/socket.ts`, `apps/mobile/app/chat/[id].tsx`, `apps/web/src/components/AppShell.tsx`.
- **Fix Implemented**: Standardized mobile event name/payload to `'receipt:update'` matching `@mca/shared` + emitted `'message:delivered'` on incoming mobile `message:new`; updated `GET /api/v1/conversations/:id/messages` to create genuine `deliveredAt` `MessageReceipt` rows for undelivered messages fetched by the recipient and emit `'receipt:update'` (`DELIVERED`); preserved earlier `deliveredAt` timestamps during `read` updates and added `invalidateQueries` fallback in `AppShell.tsx` when cache isn't initialized yet.
- **Regression Test & Result**: `apps/api/tests/integration/release-candidate.test.ts` (offline message -> REST fetch -> `'receipt:update'` `DELIVERED`) + `e2e/release-candidate.spec.ts` (live DM `Read` receipt & offline/reconnect recovery) (**Passed**).

### 1.4 Missing recipient message notifications
- **Root Cause**:
  1. `POST /api/v1/conversations/direct`, `POST /api/v1/conversations/group`, and `POST /api/v1/conversations/:id/participants` did not join connected recipient sockets into the new `conv:<id>` room (`io.in('user:' + uid).socketsJoin('conv:' + id)`), preventing real-time delivery into newly created/updated conversations until reconnect.
  2. `POST /api/v1/conversations/group` and `POST /:id/participants` did not persist or emit `GROUP_MESSAGE` notifications to added members.
  3. `apps/api/src/socket/index.ts` queried `communityMember.findMany` without `status: 'ACTIVE'`, permitting non-active community memberships during room join.
  4. `WorkspaceUtilityPages.tsx` (`NotificationsPage`) did not mark unread notifications read when opening links.
- **Affected Files**: `apps/api/src/routes/conversations.ts`, `apps/api/src/socket/index.ts`, `apps/web/src/components/AppShell.tsx`, `apps/web/src/pages/WorkspaceUtilityPages.tsx`.
- **Fix Implemented**: Added `socketsJoin('conv:' + id)` on DM creation, Group creation, and Add Participant flows; dispatched persisted + real-time `GROUP_MESSAGE` notifications on group creation and participant addition; filtered Socket.IO community joins to `status: 'ACTIVE'`; refreshed notifications on Socket `connect` and incoming messages; marked clicked notifications read in `NotificationsPage`.
- **Regression Test & Result**: `release-candidate.test.ts` (`notification:new` & persisted notification verification for offline DM and group add) + `e2e/release-candidate.spec.ts` (live notification badge increment on Student B) (**Passed**).

### 1.5 Incorrect online presence
- **Root Cause**:
  1. `apps/api/src/socket/index.ts` only emitted `presence:update` when a user connected/disconnected *after* another socket was already listening — newly connecting sockets did not receive an initial snapshot of already-online users.
  2. Toggling `showOnlineStatus` in `PATCH /api/v1/users/me` updated the DB without broadcasting a live `presence:update` event.
  3. Mobile `apps/mobile/app/_layout.tsx` destructured `{ userId, isOnline }` instead of `@mca/shared` `{ userId, status }` (`status === 'ONLINE'`).
- **Affected Files**: `apps/api/src/services/presence.ts`, `apps/api/src/socket/index.ts`, `apps/api/src/routes/users.ts`, `apps/mobile/app/_layout.tsx`.
- **Fix Implemented**: Added `getOnlineUserIds()` to `presence.ts`; emitted initial `ONLINE` snapshot on Socket connection for online users with `showOnlineStatus: true`; broadcast live `ONLINE`/`OFFLINE` `presence:update` when `PATCH /users/me` toggles `showOnlineStatus`; aligned mobile listener to `status === 'ONLINE'`.
- **Regression Test & Result**: `release-candidate.test.ts` (snapshot on second socket connect + `OFFLINE` emission on `showOnlineStatus: false`) + `e2e/release-candidate.spec.ts` (`Online now` status visible in DM header) (**Passed**).

### 1.6 Inability to add members to existing groups
- **Root Cause**:
  1. `apps/web/src/components/DetailsDrawer.tsx` disabled the user search query until `addSearch.trim().length >= 1`, rendered blank lists when matches were already participants, lacked loading/empty/error UI feedback, and only invalidated `['conversations']`.
  2. `POST /api/v1/conversations/:id/participants` did not validate non-suspended target users, did not enforce `isBlockedBetween`, did not join active recipient sockets to `conv:<id>`, and did not notify added members.
- **Affected Files**: `apps/api/src/routes/conversations.ts`, `apps/web/src/components/DetailsDrawer.tsx`.
- **Fix Implemented**: Enabled default candidate discovery when `DetailsDrawer` opens on a group, added loading/empty/error feedback, added block + suspended-user validation, joined added users' sockets to `conv:<id>`, notified added members, and emitted `conversation:updated` to all participants.
- **Regression Test & Result**: `release-candidate.test.ts` (add + live message + non-admin 403 + removal 403) + `e2e/release-candidate.spec.ts` (`Members (2)` -> `+ Add` Student Gamma -> `Members (3)` -> live group message -> `Members (2)`) (**Passed**).

### 1.7 Missing individual message timestamps
- **Root Cause**: `apps/web/src/components/MessageArea.tsx` rendered timestamps exclusively inside the `!groupedWithPrev` sender header, hiding timestamps on all consecutive messages sent within 5 minutes of the previous message by the same author.
- **Affected Files**: `apps/web/src/components/MessageArea.tsx`.
- **Fix Implemented**: Added a `<time dateTime={msg.createdAt}>` `HH:MM` timestamp directly inside every message bubble footer while preserving clean visual grouping for sender names.
- **Regression Test & Result**: `e2e/release-candidate.spec.ts` sent two consecutive messages within seconds and asserted `pageA.getByRole('main').locator('time')` count equals `2` (**Passed**).

### 1.8 Email ownership verification & actual email delivery
- **Root Cause**: `ProfilePage.tsx` omitted email verification status (`emailVerifiedAt`), resend verification controls (`POST /api/v1/auth/resend-verification`), and verification route link (`/verify-email`), leaving users unable to trigger or verify email ownership from their profile. Additionally, actual `nodemailer` SMTP wire delivery had not been exercised in automated tests, and `REQUIRE_EMAIL_VERIFICATION` middleware enforcement needed end-to-end verification.
- **Affected Files**: `apps/web/src/pages/ProfilePage.tsx`, `apps/web/src/pages/AuthPage.tsx`, `apps/api/tests/integration/release-candidate.test.ts`.
- **Fix Implemented**: Added `Email Verified` / `Email Unverified` badge, `Resend verification email` action, and `/verify-email` navigation link in `ProfilePage.tsx`, updated `/verify-email` to sync active session state via `authSync`, and added integration coverage proving both strict `401 EMAIL_NOT_VERIFIED` gating (`REQUIRE_EMAIL_VERIFICATION=true`) and actual `nodemailer` TCP SMTP protocol transmission against an ephemeral local SMTP server.
- **Regression Test & Result**: `release-candidate.test.ts` ("enforces email ownership verification gating and delivers via nodemailer SMTP over TCP") + `e2e/release-candidate.spec.ts` UI check (**Passed**).

### 1.9 Searchable academic profile selections
- **Root Cause**: `AuthPage.tsx` relied on native `<datalist>` (inconsistent search UX across browsers) and plain department `<input>`, while `ProfilePage.tsx` used plain `<input>` fields for both Institution and Department.
- **Affected Files**: `apps/web/src/components/SearchableSelect.tsx` (new), `apps/web/src/pages/AuthPage.tsx`, `apps/web/src/pages/ProfilePage.tsx`.
- **Fix Implemented**: Built accessible combobox `SearchableSelect` (`role="combobox"` + `role="listbox"` + clear/toggle buttons + custom fallback + `ACADEMIC_DEPARTMENT_OPTIONS`) and integrated it across both `/register` (`AuthPage.tsx`) and `/profile` (`ProfilePage.tsx`), backed by `/api/v1/governance/public-institutions`.
- **Regression Test & Result**: `apps/web/src/App.test.tsx` (`filters searchable academic options interactively`) + `e2e/release-candidate.spec.ts` registration & profile selection (**Passed**).

---

## 2. Additional Defects Discovered & Fixed During Full Audit

1. **Cross-Tenant Query Bypass in `GET /api/v1/governance/faculty-requests?institutionId=...`** (`apps/api/src/routes/governance.ts`):
   - **Defect**: Passing another institution's `institutionId` returned `200 OK` (falling back to caller's own requests) instead of rejecting `403 ForbiddenError`.
   - **Fix**: Explicitly enforced `INSTITUTION_ADMIN` / `PLATFORM_ADMIN` check when `?institutionId=` is supplied, throwing `403` for unauthorized tenants.
2. **Institution Pagination Cutoff (`take: 40` Alphabetical Truncation)** (`apps/api/src/routes/governance.ts`):
   - **Defect**: `GET /api/v1/governance/institutions` returned only the first 40 alphabetical institutions globally, dropping a Verified Faculty member's own institution when >40 institutions existed in PostgreSQL (blocking Official Subject creation in the UI).
   - **Fix**: Prioritized and merged all institutions from `myMemberships` first alongside recent institutions (`take: 50` / `take: 100` for public onboarding).
3. **Private S3 Proxy Enforcement & Signed URL Revocation (`services/storage.ts`, `routes/uploads.ts`)**:
   - **Defect**: In `STORAGE_DRIVER=s3` mode, `createPresignedUpload` constructed `Attachment.url` from `S3_PUBLIC_BASE_URL` (or raw S3 path), which could bypass API membership checks if pointed at a public bucket/CDN. Signed URL resolution also lacked an explicit suspension check on the target `uid`.
   - **Fix**: `createPresignedUpload` now always persists `/api/v1/uploads/files/:storageKey` regardless of driver; `GET /api/v1/uploads/files/:storageKey(*)` streams private objects via `GetObjectCommand` (`readS3ObjectStream`) in `s3` mode after checking `resolveViewerUserId` (including `!user.isSuspended`), active conversation access, active subject enrollment, and moderation status. Revoking membership or suspending a user immediately blocks unexpired signed URLs (`403` / `401`).
4. **Platform Admin Bootstrap Hardening (`config/env.ts`, `routes/governance.ts`)**:
   - Added `bootstrapLimiter` rate-limiting, `PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT` expiry enforcement (`403 BOOTSTRAP_EXPIRED`), 24+ char production minimum length, constant-time `crypto.timingSafeEqual`, atomic `$transaction` single-admin check, and automatic in-memory clearing of `env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN` upon successful promotion to block replays.
5. **Cross-Tenant Search & Presence Isolation (`routes/notes.ts`, `routes/knowledge.ts`, `routes/resources.ts`, `services/presence.ts`, `socket/index.ts`, `routes/users.ts`)**:
   - **Critical Prisma `OR:` Overwrite Fix**: `notes.ts` (`/library`), `knowledge.ts` (`/`), and `resources.ts` (`/`) previously placed a search `OR:` key on the same object literal as the ownership/membership `OR:` key when `q` was provided. Fixed with explicit `AND: [ accessFilter, searchFilter ]`, plus active-membership filtering for `bookmarkedResources` and `recentResources` in `/library`.
   - **Scoped Presence & Blocked Profile Guard**: Replaced global `io.emit('presence:update', ...)` with `getVisiblePresencePeers` / `emitScopedPresence` (only peers sharing a conversation, active community, or active institution, excluding blocked users), and added `!user.isSuspended` + `isBlockedBetween` checks to `GET /api/v1/users/:id`.
6. **Real ESLint Toolchain & Searchable Academic Onboarding (`eslint.config.mjs`, `apps/mobile/app/(auth)/register.tsx`)**:
   - Replaced typecheck-only `lint` script with ESLint 9 (`0` errors across all workspaces) and upgraded mobile onboarding with searchable Institution/Department modals, all 4 academic roles, graduation year, and faculty verification submission (`requestFacultyVerification`).

---

## 3. Production Dependency Security Audit, Resolution & Compensating Controls

Pre-production audit via `npm audit --omit=dev --json` originally flagged **12 advisories** (9 high, 3 moderate). Upgrades were evaluated individually without running `npm audit fix --force` or downgrading critical packages:

| Package & Installed Version | Advisory IDs & Severity | Execution Path & Impact | Action Taken | Compensating Controls & Residual Risk |
| :--- | :--- | :--- | :--- | :--- |
| **`nodemailer`** (`^6.10.0` → **`^10.6.4`**) | 22 High advisories (`GHSA-mm7p-fcc7-pg87`, `GHSA-c7w3-x93f-qmm8`, `GHSA-vvjj-xcjg-gr5g`, `GHSA-6vj9-mwq6-2f5v`, `GHSA-p6gq-j5cr-w38f`, etc.) | API transactional email (`apps/api/src/lib/email.ts`) | **Resolved** — upgraded `apps/api` to `nodemailer@^10.6.4` + `@types/nodemailer@^7.0.11`; verified with TCP SMTP integration test. | **Residual Risk**: None (eliminated from `npm audit`). |
| **`ws`** (`8.21.3`) via `engine.io-client@6.6.8` ← `socket.io-client@4.8.4` | `GHSA-37g9-w4hg-h9qr` (High — unbounded pong DoS) | Client-side Socket.IO package (`apps/web`, `apps/mobile`). Server `socket.io@4.8.4` already uses patched `ws@8.23.1`. | Kept `socket.io-client@4.8.4` (did **not** downgrade to `4.2.0`). | Browser (`@mca/web`) and React Native (`@mca/mobile`) use native `WebSocket` APIs rather than Node's `ws` module; server `ws` is already `8.23.1`. **Residual Risk**: Negligible. |
| **`zod`** (`3.25.76`) | `GHSA-mrhx-c7xc-m3w5` (High — memory exhaustion on oversized constrained collections; patched in `4.6.6+`) | Shared schema validation (`@mca/shared`, `@mca/api`, `@mca/web`) | Evaluated v4 breaking rewrite (alters `error.flatten()`, schema contracts, and `eslint-plugin-react-hooks` peer `zod-validation-error`); kept `3.25.76` cleanly. | Express enforces `express.json({ limit: '1mb' })` globally and every `z.array(...)` / string field in `packages/shared/src/index.ts` enforces strict `.max(5..50)` bounds. **Residual Risk**: Low. |
| **`@prisma/config` / `deepmerge-ts` / `effect`** ← `prisma@6.19.3` | `GHSA-ggr8-5vv4-36mx` (High), `GHSA-7589-6fvf-x4pw` (High) | Prisma CLI tooling (`prisma migrate` / `prisma generate`) only — not bundled or executed by `@prisma/client` runtime | Evaluated Prisma v7/v8 major upgrade and deferred to avoid breaking schema/client changes prior to release. | CLI runs only in developer/CI deploy shells with trusted `schema.prisma`; Express runtime executes `@prisma/client`. **Residual Risk**: None at API runtime. |
| **`minimatch`** (`10.2.6`) via `@expo/fingerprint` ← `expo@58.1.1` | `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` (Moderate — ReDoS in glob matching) | Expo CLI/EAS fingerprinting only; never runs in Android Hermes bundle or Node API runtime | Did **not** downgrade to `expo@52.0.49`. | Not reachable at mobile or backend runtime; developer/CI CLI only. **Residual Risk**: None at runtime. |

- **External Credentials Required for Public Production Deployment** (see [.env.example](file:///d:/Modern-Chat-Application/.env.example)):
  1. **Transactional Email (`EMAIL_DRIVER=resend` or `smtp`)**: Production `env.ts` blocks `EMAIL_DRIVER=console`. Requires `RESEND_API_KEY` + verified domain `EMAIL_FROM`, or valid `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`.
  2. **Private Object Media Storage (`STORAGE_DRIVER=s3`)**: Requires `S3_BUCKET` (private ACL), `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. Even if `S3_PUBLIC_BASE_URL` is configured in environment variables, API attachment reads always enforce auth through `/api/v1/uploads/files/:key`.
  3. **Android Push Notifications**: Real push delivery beyond in-app/Socket.IO notifications requires configuring Expo Push / Firebase Cloud Messaging credentials (`FCM` server key / EAS project credentials) in production.
  4. **Secrets & Bootstrap Window**: Provision strong 32+ char `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`, time-bounded `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` + `PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT`, and managed PostgreSQL `DATABASE_URL` (remove bootstrap env vars after initial promotion).

---

## 4. Expo Compatibility, EAS Preview APK Config & Physical Device Instructions

- **Compatibility & Doctor Status**:
  - Unified `react@19.3.0` and `react-dom@19.3.0` across `@mca/web` and `@mca/mobile` via npm `overrides` (zero duplicate React copies) and upgraded `typescript` to `~6.0.3` across all 4 workspaces (`@mca/shared`, `@mca/api`, `@mca/web`, `@mca/mobile`).
  - `npx expo-doctor`: **20 / 20 checks pass (`EXPO_DOCTOR:0`)**.
  - `npm run build:mobile` (`expo export --platform android`): compiles **1440 modules** cleanly into Hermes Android bundle `_expo/static/js/android/entry-*.hbc`.
  - **Local Host Limitation**: Windows host has OpenJDK 21 without Android SDK, `adb`, or AVD emulator; native Android APK execution on hardware was **not** run locally.
- **EAS Build Configuration**: Added [apps/mobile/eas.json](file:///d:/Modern-Chat-Application/apps/mobile/eas.json) configuring `development` (`developmentClient: true`, `apk`), `preview` (`distribution: "internal"`, `android.buildType: "apk"`), and `production` (`app-bundle`).
- **Physical Android Phone Testing & APK Build Commands**:
  1. Run the API bound to LAN/HTTPS (`APP_ORIGIN` allowing device origin) and set `EXPO_PUBLIC_API_URL=http://<YOUR_LAN_IP>:4000` (or update `extra.apiUrl` in `apps/mobile/app.json`).
  2. **Expo Go (LAN Development Testing)**:
     ```powershell
     cd apps/mobile
     npx expo start --lan
     # Scan QR code in Expo Go on Android (same Wi-Fi network)
     ```
  3. **Cloud Preview APK via EAS (No Local Android SDK Required)**:
     ```powershell
     npm install -g eas-cli
     eas login
     cd apps/mobile
     eas build --platform android --profile preview
     # Download generated .apk from EAS dashboard onto physical Android phone
     ```
  4. **Local Native Build (Requires Android Studio + SDK + `adb`)**:
     ```powershell
     cd apps/mobile
     npx expo prebuild --platform android
     npx expo run:android --device
     ```

---

## 5. Competitive Benchmarking & Consumer V5 Quality Upgrades (`enhancement/chat-v2`)

### 5.1 Competitive Feature & UX Benchmarks Implemented
- **Phone-First + SMS OTP & Account Recovery** (`apps/api/src/lib/sms.ts`, `apps/api/src/routes/auth.ts`, `apps/api/src/routes/users.ts`, `apps/web/src/pages/AuthPage.tsx`, `apps/web/src/pages/ProfilePage.tsx`, `apps/mobile/app/(auth)/*`, `apps/mobile/app/(tabs)/profile.tsx`):
  - E.164 normalization, cryptographically random 6-digit OTPs, HMAC-SHA256 DB storage (`OtpChallenge`) with 5-attempt lockout, resend cooldowns, and multi-driver dispatch (`msg91`, `twilio`, HMAC-signed `webhook`, `firebase` RS256 ID-token verifier, and `console` strictly blocked when `NODE_ENV=production`).
  - Passwordless phone signup/login, phone account linking (`LINK`), password recovery (`RECOVERY`), `phoneDiscoverable` privacy guard on directory search, and OTP-confirmed account deletion for passwordless accounts.
- **Consumer Messaging & Deletion Semantics** (`apps/api/src/routes/conversations.ts`, `apps/api/src/services/messaging.ts`, `apps/web/src/components/MessageArea.tsx`, `apps/web/src/pages/MessagesWorkspace.tsx`, `apps/mobile/app/(tabs)/chats.tsx`, `apps/mobile/app/chat/[id].tsx`):
  - **Saved Messages** (`ConversationType.SELF` via `POST /api/v1/conversations/self`).
  - **Per-User Chat Controls**: Pin (`pinnedAt`), Timed Mute (`mutedUntil`), Mark Unread (`markedUnread`), Archive (`archivedAt`), Persistent Server + Local Drafts (`draftBody`, `localStorage`, SQLite `kv_cache`), **Clear Chat History** (`POST /:id/clear` setting per-user `clearedAt`), and **Delete Chat Locally** (`DELETE /:id` hiding thread for caller only and reopening cleanly on new peer replies).
  - **Delete for Me vs Delete for Everyone**: Added `MessageDeletion` join model; resolved case-insensitivity defect in `DELETE /api/v1/conversations/messages/:messageId?scope=me` so `"ME"` / `"me"` consistently hides messages per user without altering the peer's thread.
  - **Polls, Multi-Select, Forwarding & Delivery Info**: Real-time Polls (`POST /:id/polls`, `POST /conversations/polls/:pollId/vote`), Attachment-preserving Message Forwarding, Bulk Delete/Forward, and reciprocal `readReceiptsEnabled` Message Info receipts (`GET /conversations/messages/:id/info`).
- **Verified Attachment Upload/Download Lifecycle**:
  - **Web** (`apps/web/src/lib/offlineFiles.ts`, `apps/web/src/lib/api.ts`, `PdfViewerModal.tsx`, `ResourcesPage.tsx`, `SubjectsPage.tsx`, `LibraryPage.tsx`): XHR upload progress + `AbortController` cancel, streaming chunk download progress with 401 refresh retry, HTTP status checks, per-user Cache Storage verification, and Offline Cached Files manager in Library.
  - **Mobile** (`apps/mobile/src/lib/offlineDb.ts`, `apps/mobile/src/lib/api.ts`, `chat/[id].tsx`, `subject/[id].tsx`, `library.tsx`): Verified disk existence (`FileSystem.getInfoAsync`), HTTP `2xx` enforcement & 401 token-refresh retry (`createDownloadResumable`), live `%` upload/download progress, signed-URL PDF reader fallback (`Open Externally`), and `useFocusEffect` cache sync.
- **Consumer Study Workspaces & Mobile Quality Fixes**:
  - Zero mandatory institutional approval (`PERSONAL` Study Desk, `PEER_STUDY` Study Group, `OFFICIAL` Course Subject), expirable/revocable/max-use `CommunityInvite` links, Ownership Transfer (`POST /:id/transfer-ownership`), `postingPolicy`, Spaced-Repetition Flashcard Ratings (`FlashcardProgress`), and removal of the 3x duplicate `Focus & Notification Privacy` card in Mobile `profile.tsx`.
  - Wrapped Mobile auth/tab/detail routes in `SafeAreaView` + `KeyboardAvoidingView`, enforced `>= 44px–48dp` interactive hit targets and `>= 12px` mobile tab/caption typography, and captured fresh desktop/after screenshots (`docs/screenshots/after/after-*.png`).

---

## 6. V6 Final Functional Correctness & Remediation Summary

All 12 audited V6 defects (**V6-DEF-01** through **V6-DEF-12**) and 13 core feature tracks (**V6-FN-01** through **V6-FN-13**) are implemented and verified cleanly on `enhancement/chat-v2`:

- **Complete Defect Register**: [V6_DEFECT_REGISTER.md](file:///d:/Modern-Chat-Application/docs/V6_DEFECT_REGISTER.md)
- **Feature Verification Matrix**: [V6_FUNCTIONAL_VERIFICATION_MATRIX.md](file:///d:/Modern-Chat-Application/docs/V6_FUNCTIONAL_VERIFICATION_MATRIX.md)
- **Regression & Test Evidence**: [V6_REGRESSION_TEST_REPORT.md](file:///d:/Modern-Chat-Application/docs/V6_REGRESSION_TEST_REPORT.md)
- **Manual QA Smoke Script**: [V6_MANUAL_QA_CHECKLIST.md](file:///d:/Modern-Chat-Application/docs/V6_MANUAL_QA_CHECKLIST.md)

Key V6 additions include: unified 7-state `attachment.id` download lifecycle (`AttachmentCard` & `MobileAttachmentCard` preventing duplicate `Open + Download` buttons), valid `Session.lastUsedAt` Linked Devices (`formatSessionLastActive`), single-form consumer signup + masked 6-digit Email OTP activation + `401 EMAIL_NOT_VERIFIED` login enforcement, privacy-scoped `Contact`/`ContactRequest`/`ContactInvite` with `expo-contacts` sync, simplified 1-step Subject creation with single default `#general` channel and 4 tabs, `PersonalFolder` + `RevisionChecklist` + direct uploads in standalone Library, 9-category Settings Hub, and Mobile Notification Center & bug fixes (`participantIds`, `{ status: 'ACTIVE' | 'REMOVED' }`, `recipients` Message Info, `DELETE /pin`, `POST/DELETE /bookmarks`).
