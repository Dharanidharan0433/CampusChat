# CampusChat V8 — Architecture & Performance Engineering

## 1. System Topology (₹0 Budget Architecture)
- **Single-Origin Web & API:** Render Free (`campuschat-app.onrender.com`, US-West Oregon) running Node.js `24.12.0` Express + Socket.IO serving compiled Vite React SPA (`SERVE_WEB_DIST=true`).
- **Database:** Neon Free PostgreSQL (`ap-southeast-1`) accessed via pooled runtime `DATABASE_URL` and direct non-pooler `scripts/prisma-deploy.mjs` during migrations.
- **Object Storage:** Private Supabase Storage S3 bucket (`STORAGE_DRIVER=s3`, `S3_FORCE_PATH_STYLE=true`) streamed strictly via authenticated proxy `/api/v1/uploads/files/*` with HTTP `Range` (`206 Partial Content`) support.
- **Transactional Email:** Brevo HTTPS API (`EMAIL_DRIVER=brevo`, 300 free emails/day, bypassing Render Free SMTP port blocks).
- **Android Build:** Expo EAS Preview APK (`com.campuschat.mobile`, `version: 2.1.0`, `versionCode: 3`).

---

## 2. Additive V8 Database Migration (`20261218000000_v8_messaging_media_perf`)
- `Conversation`: added `postingPolicy` (`TEXT DEFAULT 'ALL_MEMBERS'`) and `membersCanInvite` (`BOOLEAN DEFAULT true`).
- `Attachment`: added `durationMs` (`INTEGER`) and `isVoiceNote` (`BOOLEAN DEFAULT false`).
- Composite performance indexes:
  - `ConversationParticipant_userId_deletedAt_idx`
  - `Message_conversationId_createdAt_id_idx`
  - `Message_senderId_createdAt_idx`
  - `Contact_ownerId_contactUserId_idx`

---

## 3. Root Causes Resolved for Latency & Responsiveness

### Backend N+1 Elimination
- **`GET /api/v1/conversations`:** Replaced sequential `2N+2` unread/latest queries per conversation with parallel `$queryRaw` batch aggregations.
- **`POST /api/v1/conversations/:id/read` & Socket Receipts:** Replaced per-message Prisma `upsert` loops with batched `createMany({ skipDuplicates: true })` + `updateMany`.
- **`dispatchNotifications`:** Batched recipient preference queries, deduplication lookups, and `prisma.notification.createManyAndReturn(...)`; added `AbortSignal.timeout(8000)` to Expo Push HTTP dispatch and pruned `DeviceNotRegistered` tokens.
- **`GET /api/v1/uploads/files/*`:** Switched `resolveViewerUserId` from uncached `prisma.session.findUnique` on every media asset request to shared `resolveAuthenticatedAccessToken` (`sessionAuthCache`, 15s TTL).
- **`GET /api/v1/contacts`:** Batched `reconcileContactsForOwner` user & block lookups instead of N queries per unlinked row.
- **`GET /api/v1/library` & `GET /api/v1/bookmarks`:** Replaced per-item `assertConversationAccess` loops with a single `getAccessibleConversationIds` batch authorization query.

### Android Cold Wake & UI Thread Speedups
- **In-Memory Token Cache (`authStorage.ts`):** Eliminated repeated `SecureStore.getItemAsync` bridge calls per API request and image load via `cachedAccessToken` & `getCachedAccessTokenSync()`.
- **Instant SQLite Hydration (`_layout.tsx` & `useMobileStore.ts`):** `hydrate()` reads `loadCachedUser()` from `expo-sqlite` immediately so authenticated users reach `Chats` before network `/users/me` resolves (critical during Render Free cold starts).
- **Scoped Attachment Listeners (`offlineDb.ts`):** Introduced `subscribeAttachmentState(id, cb)` so download percentage updates re-render ONLY the active card rather than querying SQLite across all visible attachments.
- **Lazy Screen Queries & Delta Sync:** Removed eager `/communities` and `/conversations` fetches from `chat/[id].tsx` mount; added `?after=` delta sync and optimistic `<50ms` message rendering with `clientTempId` reconciliation.
- **Socket Reconnect Auth:** Switched Socket.IO `auth` to a dynamic callback reading the latest rotated Bearer token + reconnecting cleanly on `AppState` foreground resume + emitting `conversation:leave` on room exit.

### Honest Regional Latency Note
Because Render Free (`us-west`) communicates across regions with Neon Free (`ap-southeast-1`), cross-ocean database round-trips add ~150–250ms per sequential SQL query. Batching N+1 loops directly removes multiple cross-ocean round-trips per endpoint, cutting multi-item request overhead significantly within ₹0 hosting constraints.
