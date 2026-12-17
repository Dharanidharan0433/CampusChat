# CampusChat V7 — Security Audit Report

**Repository:** `Dharanidharan0433/CampusChat` (`Modern-Chat-Application`)  
**Branch:** `enhancement/chat-v2`  
**Audit Date:** December 17, 2026  
**Scope:** Production dependency graph, authentication & session lifecycle, RBAC & privacy (REST & Socket.IO), file & object storage (Cloudflare R2 compatibility), and user safety / legal compliance.

---

## 1. Dependency Security Audit

Verification commands executed against the current workspace on `enhancement/chat-v2`:
- `npm audit --omit=dev` (production dependency graph): **10 vulnerabilities** (`0` Critical, `7` High, `3` Moderate)
- `npm audit` (full workspace including dev/test tooling): **13 vulnerabilities** (`2` Critical, `7` High, `4` Moderate)

### 1.1 Production Runtime vs Build/CLI Advisory Breakdown (`npm audit --omit=dev`)

| Advisory ID | Package | Installed | Patched / Fix Path | Severity | Dependency Chain | Runtime Exposure & Compensating Controls |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GHSA-mrhx-c7xc-m3w5` | `zod` | `3.25.76` | `>=4.6.6` (`4.6.7`, **major/breaking**) | **High** | Direct dep of `@mca/shared`, `@mca/api`, `@mca/web` | **RUNTIME EXPOSED.** Memory exhaustion / unbounded allocation when validating oversized constrained collections (`z.array()`). Partially mitigated in Express by `express.json({ limit: '1mb' })` (`apps/api/src/app.ts:78`) and explicit `.max()` array bounds on schemas, though nested structures still carry DoS risk. Evaluate Zod v4 migration carefully across shared schemas (`packages/shared/src/index.ts`). |
| `GHSA-37g9-w4hg-h9qr` | `ws` (nested) | `8.21.3` | `>=8.22.3` (`fix=true`, **non-breaking**) | **High** | `socket.io-client@4.8.4` -> `engine.io-client@6.6.8` -> `ws@8.21.3` | **NOT EXPOSED IN SERVER OR MOBILE RUNTIME.** Top-level server `ws` used by `socket.io@4.8.4` is already `8.23.1` (patched). `ws@8.21.3` only sits inside client-side `engine.io-client`, whereas browsers and React Native use native WebSocket implementations. Can still be cleared cleanly via lockfile resolution / `npm audit fix` (without `--force`) or NPM `overrides`. |
| `GHSA-ggr8-5vv4-36mx` | `deepmerge-ts` | `7.1.5` | `>=8.0.0` (fixable via CLI/override) | **High** | `prisma@6.19.3` -> `@prisma/config@6.19.3` | **CLI / BUILD-TIME ONLY.** Triggered by stack exhaustion on crafted deep-merge inputs; not loaded in Express request handlers. Moving `prisma` CLI from `dependencies` to `devDependencies` (while keeping `@prisma/client` in `dependencies` and running `prisma migrate deploy` in build/release phase) also reduces runtime attack surface. |
| `GHSA-7589-6fvf-x4pw` | `effect` | `3.21.0` | `>3.22.0` (`fix=true`) | **High** | `prisma@6.19.3` -> `@prisma/config@6.19.3` -> `effect` | **CLI / BUILD-TIME ONLY.** ReDoS in `Schema.TemplateLiteral`; unused in Express runtime. |
| `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` | `minimatch` | `10.2.6` | `>=10.2.7` / `>=11.0.8` (do **not** let `npm audit fix` downgrade Expo!) | **Moderate** | `expo@58.1.1` -> `@expo/fingerprint` -> `minimatch` | **CLI / BUNDLER-TIME ONLY.** ReDoS / escape mismatch inside local Metro/Expo fingerprinting tooling. Never packaged into Hermes mobile bundles. **Warning:** `npm audit fix --force` proposes a destructive downgrade to `expo@52.0.49`, which would break SDK 58 / React Native compatibility (`20/20` Expo Doctor currently passes). |

### 1.2 Development-Only Tooling Advisories (`npm audit` full)

| Advisory ID | Package | Installed | Severity | Dependency Chain | Production Impact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` | `vitest`, `@vitest/mocker` | `3.2.7` | **Critical** / **Moderate** | Root & workspace `devDependencies` | **ZERO PROD EXPOSURE.** Arbitrary file read / code injection via `@vitest/mocker` only when Vitest dev/test server runs locally. Patch requires major `vitest@5.x` upgrade. |
| `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr` | `tinypool` | `1.1.1` | **Critical** | `vitest@3.2.7` -> `tinypool` | **ZERO PROD EXPOSURE.** Prototype pollution gadget in Vitest worker pool options. |

**Remediation Decision:** Do **not** execute `npm audit fix --force`. Keep `expo@58.x` untouched; resolve nested `ws@8.21.3` via targeted lockfile update/override before beta; schedule `zod@4.x` and `vitest@5.x` major upgrades cleanly post-beta with full regression suite verification.

---

## 2. Detailed Security Findings Register

### `SEC-01` — Production Startup Accepts Missing S3/R2, Resend, `APP_ORIGIN`, & `COOKIE_SECURE=false`
- **Severity:** `P0 Critical`
- **Affected File & Line:** `apps/api/src/config/env.ts:14-18, 82-95`
- **Evidence:** `COOKIE_SECURE` transforms missing env var to `false` (`line 17`). The `NODE_ENV === 'production'` guard (`lines 82-95`) validates JWT secret lengths and forbids `console` email/SMS drivers, but does **not** verify: `COOKIE_SECURE === true`, non-localhost `APP_ORIGIN`, `RESEND_API_KEY` + non-`.example` `EMAIL_FROM` when `EMAIL_DRIVER === 'resend'`, SMTP credentials when `EMAIL_DRIVER === 'smtp'`, or `S3_BUCKET` / `S3_ENDPOINT` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` when `STORAGE_DRIVER === 's3'`.
- **Root Cause:** Incomplete fail-fast schema refinement for external service credentials and HTTPS cookie flags in production.
- **User Impact:** Misconfigured Render deploy starts serving traffic with non-`Secure` auth cookies (HTTP downgrade exposure), broken OTP registration (`503`/timeout), or broken file uploads discovered only at runtime.
- **Recommended Correction:** Add fail-fast assertions inside `apps/api/src/config/env.ts` when `NODE_ENV === 'production'` requiring `COOKIE_SECURE === true`, valid HTTPS `APP_ORIGIN`, non-placeholder `EMAIL_FROM`, and non-empty driver credentials matching `EMAIL_DRIVER` and `STORAGE_DRIVER`.
- **Estimated Effort:** 1–2 hours.
- **Release Gate:** **Blocks Private Beta & Public Release.**

---

### `SEC-02` — Mobile S3/R2 Uploads Break Due to Unconditional `Authorization: Bearer` Header
- **Severity:** `P0 Critical` (Cross-Boundary Auth & R2 Protocol Defect)
- **Affected File & Line:** `apps/mobile/src/lib/api.ts:166-173` (compare Web `apps/web/src/lib/api.ts:139`)
- **Evidence:** `uploadMobileFile` calls `xhr.setRequestHeader('Authorization', 'Bearer ' + token)` unconditionally on line `170` regardless of whether `/api/v1/uploads/presign` returned `driver: 's3'` or `driver: 'local'`.
- **Root Cause:** Web upload client inspects `presigned.driver === 'local'` before attaching credentials, whereas mobile attaches `Bearer` to every presigned `PUT` target.
- **User Impact:** Every mobile file/avatar upload fails with HTTP `400 Bad Request` (`InvalidArgument: Only one auth mechanism allowed`) against Cloudflare R2 presigned URLs, AND leaks the user's CampusChat JWT `accessToken` to the third-party object storage endpoint.
- **Recommended Correction:** Read `driver` from `/api/v1/uploads/presign` response in `apps/mobile/src/lib/api.ts` and send `Authorization: Bearer` ONLY when `driver === 'local'`.
- **Estimated Effort:** 30 minutes.
- **Release Gate:** **Blocks Private Beta & Public Release.**

---

### `SEC-03` — `STORAGE_DRIVER=s3` Bypasses Magic-Byte Validation, SHA-256 Hashing, & Size Enforcement
- **Severity:** `P0 Critical`
- **Affected File & Line:** `apps/api/src/routes/uploads.ts:207-258, 261-301`; `apps/api/src/services/storage.ts:39-65, 89-138`
- **Evidence:** `PUT /local/:storageKey(*)` validates actual uploaded byte length, calls `validateFileSignature(attachment.mimeType, body)` (`uploads.ts:287`), and persists `sha256Hash` (`line 292-296`). When `STORAGE_DRIVER=s3`, clients `PUT` directly to R2 presigned URLs (`storage.ts:48-57`) and never hit `/local/:storageKey(*)`. No post-upload verification (`POST /uploads/:id/complete` / `HeadObject` + range read) runs.
- **Root Cause:** S3 presigned `PUT` architecture skipped the post-upload verification callback implemented for local uploads.
- **User Impact:** Attackers can upload spoofed executables, HTML/SVG payloads, or oversized objects disguised under allowed MIME types (`application/pdf` / `image/png`) directly into R2, `Attachment` DB rows remain orphaned if upload aborts, and duplicate-file SHA-256 detection fails in production. Additionally, `cloneStoredFile` (`storage.ts:169`) omits `encodeURIComponent` on `CopySource` (`${bucket}/${encodeURIComponent(sourceKey)}`), risking S3 copy failure on special characters.
- **Recommended Correction:** Add `POST /api/v1/uploads/:id/finalize` (or stream-check first bytes via S3 `Range: bytes=0-64` on finalize + full `HeadObject` size check + mark `Attachment.verifiedAt` / compute hash or enforce signed `Content-Length` + verify magic bytes before allowing attachment reuse). Encode `CopySource` in `cloneStoredFile`.
- **Estimated Effort:** 4–6 hours.
- **Release Gate:** **Blocks Public Release** (strongly recommended **before Beta** if student attachments are enabled on R2; mandatory if PDF/file sharing is enabled in Beta).

---

### `SEC-04` — Unauthenticated Pending-Email Takeover & Missing Rate Limits on `/email/change-pending`
- **Severity:** `P1 High`
- **Affected File & Line:** `apps/api/src/routes/auth.ts:1007-1052`
- **Evidence:** `POST /api/v1/auth/email/change-pending` uses `authLimiter` (`25/15m`) instead of `otpLimiter`, implements **no 60-second DB cooldown** (unlike `/email/request-otp` at line `950-964`), and requires **zero authentication, password, or session token** — only `currentEmail` and `newEmail`.
- **Root Cause:** Convenient unverified-email correction route implemented purely by knowing `currentEmail`.
- **User Impact:** Anyone knowing or guessing a victim's newly registered unverified email can overwrite `User.email` to an attacker-controlled address before the victim verifies, verify the OTP, and hijack the pending account (including its phone number / profile). It also allows spamming verification emails to arbitrary addresses faster than `otpLimiter`.
- **Recommended Correction:** Require password verification (`currentPassword`) or a short-lived signed `pendingVerificationToken` returned strictly to the original `/register` HTTP response, apply `otpLimiter` + 60s cooldown, or revoke the pending row on email change unless verified.
- **Estimated Effort:** 2 hours.
- **Release Gate:** **Blocks Private Beta & Public Release.**

---

### `SEC-05` — Unverified Email Users Could Still Trigger Bootstrap or Partial Edge Cases; `/resend-verification` Mismatch
- **Severity:** `P1 High`
- **Affected File & Line:** `apps/api/src/routes/governance.ts:49`; `apps/api/src/routes/auth.ts:1174-1203`
- **Evidence:**
  1. `POST /api/v1/governance/bootstrap-platform-admin` (`governance.ts:49`) uses `requireAuth` without `requireVerifiedEmail`. While gated by `PLATFORM_ADMIN_BOOTSTRAP_TOKEN`, any unverified session could hit it if a token leaked. Also line `97` clears `env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN` in-memory only; if the operator leaves the env var configured in Render, a server restart reloads it (mitigated because lines `82-88` reject a second `PLATFORM_ADMIN` row in PostgreSQL).
  2. `POST /api/v1/auth/resend-verification` (`auth.ts:1174-1203`) creates only a URL-link `AuthToken`, whereas the V6 OTP flow relies on `/email/request-otp` (`auth.ts:948`) for 6-digit codes; if any older client/UI calls `/resend-verification`, the user receives a link rather than a 6-digit code.
- **Root Cause:** Legacy link-based endpoint left alongside V6 OTP endpoint; bootstrap route placed before `governanceRouter.use(requireAuth, requireVerifiedEmail)` at `line 132`.
- **User Impact:** Minor privilege hygiene gap on bootstrap + confusing verification UX if `/resend-verification` is invoked.
- **Recommended Correction:** Add `requireVerifiedEmail` to `/bootstrap-platform-admin`, unset bootstrap env var in Render immediately after first bootstrap, and delegate `/resend-verification` to `issueEmailOtpChallenge`.
- **Estimated Effort:** 1 hour.
- **Release Gate:** **Blocks Public Release** (fix pre-beta alongside bootstrap operational runbook).

---

### `SEC-06` — Android SQLite Account Cache Isolation Helper Defined (`ensureAccountCacheIsolation`) But Never Invoked
- **Severity:** `P1 High`
- **Affected File & Line:** `apps/mobile/src/lib/offlineDb.ts:556-569` (grep across `apps/mobile/` confirms `0` call sites)
- **Evidence:** `offlineDb.ts` exports `ensureAccountCacheIsolation(userId)` to wipe `kv_cache` (drafts, outbound queue), `offline_resources`, and `getOfflineDir()` when `active_user_id !== userId`. It is **never imported or invoked** in auth initialization, login, or logout handlers.
- **Root Cause:** Function written in offline storage layer during V6, omitted from auth state transitions in mobile app layout/login flows.
- **User Impact:** On shared Android phones (or after session expiry/force-quit without hitting the Logout button), if User B signs in after User A, User A's locally cached PDFs/study downloads, message drafts, and outbound queue in SQLite remain accessible to User B.
- **Recommended Correction:** Invoke `await ensureAccountCacheIsolation(user.id)` immediately upon session bootstrap and sign-in, and wipe offline cache on logout / `SESSION_REVOKED`.
- **Estimated Effort:** 1 hour.
- **Release Gate:** **Blocks Public Beta** (and recommended before multi-user Android Beta if devices are shared).

---

### `SEC-07` — Missing Cleanup for S3/R2 Objects on Account Deletion & Resource Deletion
- **Severity:** `P1 High`
- **Affected File & Line:** `apps/api/src/routes/users.ts:311-321`; `apps/api/src/routes/resources.ts:549-567`
- **Evidence:**
  1. `DELETE /api/v1/users/me` (`users.ts:316-321`) loops through uploader attachments and ONLY calls `readLocalUploadPath(att.storageKey)` + `fs.unlink`. When `STORAGE_DRIVER=s3`, R2 objects are **never deleted**, leaking deleted user data inside Cloudflare R2 indefinitely (GDPR / DPDP retention violation) and incurring permanent storage cost.
  2. `DELETE /api/v1/resources/:id` (`resources.ts:565`) deletes `StudyResource` only, leaving its `Attachment` row and stored file orphaned in both DB (blocking user storage quota recovery) and storage.
- **Root Cause:** Cleanup logic written for local disk only, ignoring S3 `DeleteObjectCommand` and attachment reference counting.
- **User Impact:** Deleted accounts leave private user attachments sitting in R2 forever; deleted study resources never free user quota or storage bytes.
- **Recommended Correction:** Implement `deleteStoredObject(storageKey)` supporting both local `fs.unlink` and `DeleteObjectCommand`, call it inside `DELETE /me`, and decrement/gc unreferenced `Attachment` rows on `DELETE /resources/:id`.
- **Estimated Effort:** 2–3 hours.
- **Release Gate:** **Blocks Public Release** (compliance & storage cost blocker).

---

### `SEC-08` — Non-Community Abuse & Copyright Reports Have No Moderation Resolution Path
- **Severity:** `P1 High`
- **Affected File & Line:** `apps/api/src/routes/safety.ts:66-86, 120-157`
- **Evidence:**
  1. `POST /api/v1/safety/reports` (`lines 66-86`) accepts any `targetUserId`, `targetMessageId`, `targetCommunityId`, or `targetResourceId` without checking that the reporter can access that target entity.
  2. `PATCH /api/v1/safety/reports/:id` (`lines 128-132`) computes `communityId = report.targetCommunityId ?? report.targetMessage?.conversation.communityId ?? null` and unconditionally throws `403 Only community moderators can resolve community-scoped reports` whenever `communityId` is `null` — blocking even `PLATFORM_ADMIN` from resolving DM abuse reports (`USER`), personal group reports, or standalone `RESOURCE` copyright takedowns!
- **Root Cause:** Safety moderation relies solely on `CommunityMember` roles and omits `PLATFORM_ADMIN` escalation.
- **User Impact:** DM harassment reports and copyrighted material reports outside communities remain permanently unresolvable, creating a severe trust, safety, and legal takedown gap.
- **Recommended Correction:** Allow `PLATFORM_ADMIN` to list/resolve all reports (including non-community `USER`, `DM`, and `RESOURCE` reports) with mandatory audit logging (`recordAuditLog`), and verify reporter visibility/membership on report submission.
- **Estimated Effort:** 3–4 hours.
- **Release Gate:** **Blocks Public Release** (recommended before wide Beta).

---

### `SEC-09` — IDOR Metadata Leak When Linking Private `StudyResource` to a Subject Doubt
- **Severity:** `P2 Medium`
- **Affected File & Line:** `apps/api/src/routes/doubts.ts:18-29, 90-96`
- **Evidence:** `POST /api/v1/doubts` (`lines 90-96`) checks `if (resource.communityId && resource.communityId !== input.communityId)`. If `resource.communityId` is `null` (a private personal Library resource uploaded by another student), the condition skips authorization! Because `questionInclude` returns `resource: { select: { id: true, title: true } }`, an attacker knowing or guessing a `StudyResource.id` can disclose private file titles (file download itself remains blocked by `authorizeAttachmentRead`).
- **Root Cause:** Conditional skipped validation when `resource.communityId === null`.
- **User Impact:** Cross-account title disclosure of private library resources via crafted API requests.
- **Recommended Correction:** Reject `resource.communityId !== input.communityId` (unless `resource.communityId === null && resource.uploaderId === userId` is explicitly intended for a personal copy, though subject doubts should only reference that subject's own `communityId`).
- **Estimated Effort:** 30 minutes.
- **Release Gate:** Pre-Public Release (easy fix before Beta).

---

### `SEC-10` — Socket.IO Missing Per-Event Rate Limiting & `typing:stop` Unchecked Membership
- **Severity:** `P2 Medium`
- **Affected File & Line:** `apps/api/src/socket/index.ts:148-292` (especially `line 199-203`)
- **Evidence:** Express REST routes use `rateLimit`, but Socket.IO event listeners (`message:send`, `typing:start`, `typing:stop`, `message:delivered`, `message:read`) have zero per-socket or per-user throttling/flood protection. Additionally, `typing:stop` (`lines 199-203`) skips `assertConversationAccess` before broadcasting to `conv:${conversationId}`.
- **Root Cause:** Socket event handlers relied solely on handshake auth and initial room-join guards.
- **User Impact:** An authenticated malicious client can flood `message:send` or typing events without hitting REST rate limits, degrading latency or memory on `512 MB` Render instances. `typing:stop` could emit spurious stop events to unjoined conversation rooms (harmless content, poor hygiene).
- **Recommended Correction:** Add sliding-window token-bucket rate limiting per `socket.data.userId` on socket message/typing/receipt events and add `assertConversationAccess` check (or verified room membership check `socket.rooms.has('conv:' + conversationId)`) on `typing:stop`.
- **Estimated Effort:** 2 hours.
- **Release Gate:** Pre-Public Release.

---

### `SEC-11` — In-Memory Rate Limiters, Presence Map, & Socket.IO Adapter Prevent Multi-Instance Scaling
- **Severity:** `P2 Medium`
- **Affected File & Line:** `apps/api/src/app.ts:69-76`; `apps/api/src/routes/auth.ts:46-60`; `apps/api/src/socket/index.ts:1-345`; `apps/api/src/services/presence.ts:3`
- **Evidence:** `rateLimit()` uses default memory store, `activeSocketsByUser` (`presence.ts:3`) is a process-local `Map`, and Socket.IO uses the default in-memory adapter. Note: `presence.ts:53-55` also queries `conversationParticipant` without `deletedAt: null`, broadcasting presence to users who deleted a conversation locally.
- **Root Cause:** Designed for single-process deployment (`render.yaml:1` single web service).
- **User Impact:** Safe on single-instance Starter/Beta, but horizontal scaling (>1 Render replica) splits OTP/auth rate limit budgets, drops cross-instance WebSocket broadcasts, and causes split-brain presence. Furthermore, Render Free restarts/cold-starts wipe in-memory rate-limit counters.
- **Recommended Correction:** Keep single-instance during 5–10 user Beta (`instanceCount: 1`); introduce managed Redis (`@socket.io/redis-adapter`, `rate-limit-redis`, Redis presence set) before scaling horizontally or public launch.
- **Estimated Effort:** 6–8 hours (with Redis setup).
- **Release Gate:** **Blocks Public Release (horizontal scaling)**; Acceptable for single-instance Private Beta.

---

### `SEC-12` — Local Path-Prefix Check Edge Case & Misaligned Text-File Content-Sniffing Comment
- **Severity:** `P3 Low`
- **Affected File & Line:** `apps/api/src/services/storage.ts:130-134, 141-143, 151-153, 181`
- **Evidence:** `resolved.startsWith(LOCAL_UPLOAD_DIR)` omits trailing `path.sep` (`LOCAL_UPLOAD_DIR + path.sep`), though `buildStorageKey` mitigates directory escape via UUID prefix and `sanitizeFilename`. Also line `132` comments `Disallow NUL bytes (binary disguise) and active HTML/SVG tags in text files` while only checking `buffer.includes(0x00)` (mitigated at read time by `Content-Type`, `nosniff`, and `Content-Disposition: attachment` at `uploads.ts:346-352`).
- **Recommended Correction:** Append `path.sep` in path prefix containment checks (`path.relative` check) and reject `<script` / `<svg` markers in `text/plain` / `text/csv` validation.
- **Estimated Effort:** 30 minutes.
- **Release Gate:** Post-Beta polish.

---

### `SEC-13` — Incomplete Privacy Policy, Terms of Service, & Missing DB Terms Consent Timestamp
- **Severity:** `P1 High` (Compliance)
- **Affected File & Line:** `apps/web/src/pages/LegalPages.tsx:31-79`; `apps/api/src/routes/auth.ts:265-269, 311-325`; `packages/shared/src/index.ts:495`; `apps/api/prisma/schema.prisma`
- **Evidence:**
  1. `RegisterSchema` sets `acceptedTerms: z.boolean().optional()` (`packages/shared/src/index.ts:495`), and `auth.ts:265` checks `if (input.acceptedTerms === false)` — meaning omitting `acceptedTerms` in direct API requests bypasses consent! Furthermore, `User` stores **no** `acceptedTermsAt` or `termsVersion` timestamp.
  2. `LegalPages.tsx:31-54` still mentions "academic role, optional institution, department, and graduation year" (from V4) while omitting **phone numbers** (collected in V6 registration/contacts), **device push tokens**, **IP/User-Agent session logs**, **HIBP breach-range check** behavior, and **sub-processors** (Render, Neon, Cloudflare R2, Resend, Expo/FCM). `TermsOfServicePage` lacks DMCA/copyright takedown contact procedure and account termination rules.
- **Root Cause:** Legal copy and DB audit field not updated in step with V6 registration & cloud sub-processors.
- **User Impact:** Misleading user privacy disclosures under Indian DPDP Act / GDPR norms and un-auditable Terms acceptance for API registrations.
- **Recommended Correction:** Make `acceptedTerms: z.literal(true)` mandatory in `RegisterSchema`, add `acceptedTermsAt` column via non-destructive migration, and rewrite `LegalPages.tsx` accurately before opening Beta to real students.
- **Estimated Effort:** 2 hours.
- **Release Gate:** **Blocks Private Beta** (Privacy/Terms accuracy) & **Public Release**.

---

## 3. Authentication & Authorization Verification Summary

| Security Control | Status | Verified Implementation Evidence |
| :--- | :--- | :--- |
| **Password Hashing** | Verified | `bcryptjs` with configurable `BCRYPT_COST` (default `12`, `env.ts:37`), min length 8 + HIBP k-Anonymity check (`auth.ts:300`) |
| **JWT & Refresh Rotation** | Verified | Separate HS256 `JWT_ACCESS_SECRET` (15m) & `JWT_REFRESH_SECRET` (14d), `familyId` reuse detection revokes entire family on replay (`auth.ts:759-768`), revoked sessions reject socket handshakes & REST requests (`auth.ts` / `middleware/auth.ts`) |
| **Email OTP Enforcement** | Verified (with `SEC-04` exception) | 6-digit CSPRNG OTP (`crypto.randomInt`), HMAC-SHA256 hashed (`auth.ts:102`), 10m TTL, 5 max attempts, constant-time `timingSafeEqual` (`auth.ts:156`), 60s resend cooldown (`/email/request-otp:951`), enforced across REST `requireVerifiedEmail` & Socket.IO middleware. Fix `SEC-04` (`/email/change-pending`) before Beta! |
| **CSRF & Cookie Security** | Conditional | Double-submit cookie (`mca_csrf`) + strict Origin header validation (`app.ts` + `middleware/csrf.ts`), skipped cleanly only for native `X-Auth-Mode: bearer` without browser cookies. Requires `COOKIE_SECURE=true` fail-fast fix (`SEC-01`). |
| **Private File Authorization** | Conditional | Private files always served through `/api/v1/uploads/files/:storageKey(*)` (`storage.ts:46`), re-verifying membership/block status even when `?sig=` is presented (`uploads.ts:329-330`). Requires S3 post-upload validation (`SEC-03`), mobile `Bearer` header fix (`SEC-02`), and R2 `DeleteObject` cleanup (`SEC-07`). |
| **Presence & Contact Privacy** | Verified | `users/search` omits global directory when `q` is empty (`users.ts:63-81`), respects `UserBlock` and `phoneDiscoverable`, presence scoped via `getVisiblePresencePeers` (`presence.ts:51`). |
