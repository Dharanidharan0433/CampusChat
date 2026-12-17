# CampusChat V7 — Beta & Public Release Gate Checklist

Use this checklist as the strict release gate prior to onboarding **5–10 student beta testers** (Phase A) and again before **public launch** (Phase B).

---

## Phase A: Private Student Beta Gate (5–10 Students)

### 1. Mandatory Pre-Beta Code & Config Fixes (`P0` + Beta-Blocking `P1`)
- [ ] **`SEC-01` (`apps/api/src/config/env.ts`):** Fail startup in `NODE_ENV=production` if `COOKIE_SECURE !== true`, `APP_ORIGIN` is localhost, `EMAIL_DRIVER=resend` lacks `RESEND_API_KEY` or uses `.example` `EMAIL_FROM`, or `STORAGE_DRIVER=s3` lacks bucket/endpoint/keys.
- [ ] **`SEC-02` / `AND-01` (`apps/mobile/src/lib/api.ts:170`):** Send `Authorization: Bearer` during `uploadMobileFile` ONLY when `driver === 'local'`, never on Cloudflare R2 (`driver === 's3'`) presigned `PUT` requests.
- [ ] **`SEC-03` / `REL-01` (`apps/api/src/routes/uploads.ts`, `services/storage.ts`):** Add post-upload R2 verification (`HeadObject` size + header magic-byte check + SHA-256 or completion guard) so spoiled/spoofed files cannot remain valid R2 attachments, and URI-encode `CopySource` in `cloneStoredFile`. *(Strongly recommended before opening R2 file uploads to beta users.)*
- [ ] **`SEC-04` (`apps/api/src/routes/auth.ts:1007-1052`):** Protect `POST /auth/email/change-pending` with `otpLimiter`, 60-second cooldown, and either password verification or a short-lived signed pending token returned at registration.
- [ ] **`SEC-05` (`apps/api/src/routes/governance.ts:49`, `auth.ts:1174`):** Require `requireVerifiedEmail` on `/bootstrap-platform-admin`; make `/resend-verification` issue a 6-digit OTP challenge consistently.
- [ ] **`SEC-06` / `AND-04` (`apps/mobile/src/lib/offlineDb.ts:556`):** Wire `ensureAccountCacheIsolation(userId)` into mobile login/session restore/logout handlers.
- [ ] **`SEC-13` (`packages/shared/src/index.ts`, `apps/api/src/routes/auth.ts`, `apps/web/src/pages/LegalPages.tsx`):** Require `acceptedTerms: z.literal(true)`, store `acceptedTermsAt` timestamp on `User`, and update Privacy Policy & Terms of Service to reflect phone numbers, push tokens, sub-processors (Render, Neon, Cloudflare R2, Resend, Expo/FCM), and DMCA/copyright removal procedure.
- [ ] **`AND-02` / `AND-03` (`apps/mobile/app.json`, `eas.json`):** Configure production `EXPO_PUBLIC_API_URL`, add `android.versionCode`, `extra.eas.projectId`, Android permissions (`READ_CONTACTS`, `POST_NOTIFICATIONS`), and Firebase `google-services.json` if mobile push notifications are part of beta testing.
- [ ] **`DB-01` (`apps/api/prisma/schema.prisma:5-8`):** Add `directUrl = env("DIRECT_URL")` so Neon PgBouncer (`-pooler`) handles pooled runtime traffic cleanly while `prisma migrate deploy` uses the direct session endpoint.
- [ ] **`WEB-01` (`apps/api/src/app.ts:112-120`):** Set `Cache-Control: no-store` on served `index.html` and immutable caching on Vite hashed `/assets/*` so web users never load broken chunk URLs after deploy.

### 2. Cloud Infrastructure Provisioning Order
- [ ] Purchase custom domain (~`$10–$15/yr`) and configure DNS (`CNAME`/Apex to Render; SPF/DKIM/DMARC records for Resend).
- [ ] Provision **Neon PostgreSQL** project (`campuschat-beta`, separate from any dev/test DB) -> enable point-in-time / snapshot backups -> copy both **Pooled** (`DATABASE_URL`) and **Direct** (`DIRECT_URL`) connection strings.
- [ ] Provision **Cloudflare R2** bucket (`campuschat-beta-private`): disable public `r2.dev` domain, add Bucket CORS rule allowing `PUT` + `Content-Type` from exact `APP_ORIGIN`, generate scoped Read/Write API token (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`). Leave `S3_PUBLIC_BASE_URL` blank.
- [ ] Provision **Resend** domain verification -> test real email OTP delivery to an external Gmail address (`onboarding@resend.dev` will NOT suffice).
- [ ] Provision **Render** service via `render.yaml` (Starter `$7/mo` recommended for always-on Socket.IO; or Free `$0` if 15-min idle cold starts are accepted by testers). Inject all production env vars cleanly.
- [ ] Deploy & monitor build logs (`npm ci --include=optional`, `prisma migrate deploy`, `/health` returns `200 OK`).
- [ ] **Initial Admin Bootstrap:** Sign up + verify your founder email -> `POST /api/v1/governance/bootstrap-platform-admin` with `X-Bootstrap-Token` -> **immediately remove `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` & `EXPIRES_AT` from Render Environment**.

### 3. Live Staging Smoke Verification Before Inviting Beta Users
- [ ] Two real accounts register from scratch with independent Gmail addresses -> verify real 6-digit OTPs arrive in inbox and unverified access stays `403`.
- [ ] Web (`Chrome` + mobile browser viewport) <-> Android `.apk` on physical phone exchange messages, replies, reactions, edits, deletes, and read receipts.
- [ ] Upload PDF via **both** Web and Android `.apk` -> confirm stored in R2 (NOT local disk) -> verify unauthorized third user gets `403 Forbidden` even with direct `?sig=` URL guessing.
- [ ] Delete local download -> confirm re-download works -> delete server resource -> verify cleanup.
- [ ] Verify Resend DMARC/SPF inbox placement (does not hit spam folder).

---

## Phase B: Public Release Gate (Additional Hardening Required Beyond Beta)

- [ ] **`SEC-07`:** Implement `DeleteObjectCommand` cleanup in R2 on `DELETE /api/v1/users/me` and unreferenced `DELETE /api/v1/resources/:id` so user deletion satisfies retention/DPDP/GDPR obligations and frees storage quota.
- [ ] **`SEC-08` (`apps/api/src/routes/safety.ts`):** Build `PLATFORM_ADMIN` safety queue + user suspension/takedown handling for DM (`USER`) and `RESOURCE` copyright reports where `communityId === null`.
- [ ] **`SEC-09` (`apps/api/src/routes/doubts.ts:90-96`):** Fix private `StudyResource` IDOR title disclosure in doubt creation.
- [ ] **`SEC-10` (`apps/api/src/socket/index.ts`):** Add per-user Socket.IO event rate limiting and verify conversation access on `typing:stop`.
- [ ] **`SEC-11` (`apps/api/src/app.ts`, `socket/index.ts`, `presence.ts`):** Introduce Redis (`rate-limit-redis`, `@socket.io/redis-adapter`, shared presence state) to support horizontal scaling & survive restarts without resetting OTP/auth lockouts.
- [ ] **`PERF-01` (`apps/web/src/App.tsx`):** Route-level `React.lazy` code-splitting to shrink the `833.53 kB` single Vite JS bundle (`216.60 kB` gzip) for budget Android mobile browsers.
- [ ] **`PERF-02` (`apps/api/src/routes/uploads.ts`):** Offload R2 read bandwidth from Render (`5 GB–100 GB`) using short-lived (`60–120s`) presigned `GetObjectCommand` redirects after PostgreSQL authorization check.
- [ ] **`OPS-01` (`apps/api/src/services/notifications.ts`):** Batch Expo Push API sends into chunks of `<= 100`, prune `DeviceNotRegistered` stale push tokens, and log failed push receipts.
- [ ] **`OPS-02` (`apps/api/src/server.ts`, `middleware/errorHandler.ts`):** Add shutdown force-exit timeout (`10s`) and redact stack/request metadata from structured JSON production logs (`pino` or sanitized logger) + uptime/error alerting (e.g., Sentry / BetterStack).
- [ ] **`DEP-01`:** Resolve nested `ws@8.21.3` (`GHSA-37g9-w4hg-h9qr`) via lockfile/override update and plan clean major upgrade evaluation for `zod@4.x` (`GHSA-mrhx-c7xc-m3w5`) and `vitest@5.x`.
- [ ] **Android Play Store Release:** Switch EAS to `--profile production` (`.aab`), complete Play Console Data Safety declaration, and run tested upgrade path (`versionCode` bump).
