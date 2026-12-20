# CampusChat — Security Verification Report

**Repository:** `Dharanidharan0433/CampusChat` (`enhancement/chat-v2`)  
**Scope:** Application security audit, release-hardening fixes implemented, regression tests verified, and dependency advisory disposition.

---

## 1. Security Hardening Applied in This Release Cycle

| ID | Vulnerability / Gap Addressed | Exact Fix Applied | File(s) Modified | Status |
| :--- | :--- | :--- | :--- | :--- |
| **`SEC-01`** | `COOKIE_SECURE` defaulted `false`; prod startup skipped `APP_ORIGIN`, Resend/SMTP, and S3 env validation | Added fail-fast assertions in `NODE_ENV=production` requiring `COOKIE_SECURE=true`, non-localhost `https://` `APP_ORIGIN`, verified non-`.example`/`@resend.dev` `EMAIL_FROM` + `RESEND_API_KEY`, SMTP host/user/pass, and S3 bucket/keys | `apps/api/src/config/env.ts` | **PASS** *(code verified; awaiting prod deploy)* |
| **`SEC-02`** | `uploadMobileFile` sent `Authorization: Bearer` header onto Cloudflare R2 presigned `PUT` URLs (`400 Bad Request` & JWT leak) | Conditionally send `Authorization: Bearer` strictly when `presigned.driver === 'local'`, plus post-upload S3 finalization call | `apps/mobile/src/lib/api.ts` | **PASS** *(unit & typecheck; real R2 PUT blocked pending creds)* |
| **`SEC-03`** | `STORAGE_DRIVER=s3` bypassed magic-byte inspection, byte-length check, and SHA-256 hashing; `cloneStoredFile` omitted URI encoding | Added `POST /api/v1/uploads/:id/finalize` + `verifyAndHashS3Object` (`HeadObject` size + magic bytes + SHA-256, deleting invalid objects); URI-encoded `CopySource` | `apps/api/src/services/storage.ts`, `apps/api/src/routes/uploads.ts`, `apps/web/src/lib/api.ts`, `apps/mobile/src/lib/api.ts` | **PASS** *(local parity + build; live R2 pending)* |
| **`SEC-04`** | `POST /api/v1/auth/email/change-pending` required zero ownership proof and used `authLimiter` without 60s cooldown | Added HMAC `pendingToken` issued on `/register` & unverified `/login`, enforced `pendingToken` or `password` proof + `otpLimiter` + 60s DB cooldown | `packages/shared/src/index.ts`, `apps/api/src/routes/auth.ts`, `apps/web/src/pages/AuthPage.tsx`, `apps/mobile/app/(auth)/*` | **PASS** *(PostgreSQL regression test added -> 401 verified)* |
| **`SEC-05`** | `/bootstrap-platform-admin` omitted `requireVerifiedEmail`; `/resend-verification` issued link token instead of 6-digit OTP | Added `requireVerifiedEmail` middleware on `/bootstrap-platform-admin`; unified `/resend-verification` onto `issueEmailOtpChallenge` with 60s cooldown | `apps/api/src/routes/governance.ts`, `apps/api/src/routes/auth.ts` | **PASS** *(integration suite verified)* |
| **`SEC-06`** | Mobile SQLite offline cache isolation omitted during session restore in `BootstrapShell` | Added `ensureAccountCacheIsolation(res.user.id)` on app startup session restore in addition to login/register/verify handlers | `apps/mobile/app/_layout.tsx` | **PASS** *(TS/mobile suite; real device `NOT TESTED`)* |
| **`SEC-07`** | `DELETE /users/me` ignored S3 objects; `DELETE /resources/:id` orphaned `Attachment` rows & stored files | Implemented unified `deleteStoredObject(storageKey)` (S3 `DeleteObjectCommand` + local `unlink`) and garbage-collected unreferenced attachments on resource delete | `apps/api/src/services/storage.ts`, `apps/api/src/routes/users.ts`, `apps/api/src/routes/resources.ts` | **PASS** *(local delete verified; R2 pending)* |
| **`SEC-08`** | Non-community safety/copyright reports (`communityId === null`) rejected all moderation including `PLATFORM_ADMIN` | Enabled `PLATFORM_ADMIN` read/resolve over non-community safety reports with `AuditLog` persistence | `apps/api/src/routes/safety.ts` | **PASS** *(API compiled & typed)* |
| **`SEC-09`** | Subject doubts skipped ownership check when referencing a private (`communityId === null`) `StudyResource` ID | Enforced `resource.communityId !== input.communityId` check on doubt creation | `apps/api/src/routes/doubts.ts` | **PASS** *(PostgreSQL regression test -> 403 verified)* |
| **`SEC-10`** | Socket.IO lacked per-user event throttling; `typing:stop` missed access check | Added per-user sliding-window limits on `message:send`, `typing`, & receipts; verified `assertConversationAccess` on `typing:stop` | `apps/api/src/socket/index.ts` | **PASS** *(Socket.IO integration suite passed)* |
| **`SEC-12`** | Local upload containment omitted `path.sep`; text validation comment missed `<script`/`<svg` check | Tightened `isInsideUploadDir` trailing separator guard and blocked `<script`/`<svg` markers in text uploads | `apps/api/src/services/storage.ts` | **PASS** |
| **`SEC-13`** | Outdated Privacy Policy & Terms omitted phone numbers, push tokens, storage providers, and copyright reporting | Rewrote `PrivacyPolicyPage` & `TermsOfServicePage` to reflect V6 registration, security storage, and moderation | `apps/web/src/pages/LegalPages.tsx` | **PASS** |
| **`OPS-02`** | `shutdown()` could hang indefinitely; unhandled errors printed raw exception objects in production logs | Added 10s `.unref()` force-exit timeout in `server.ts` and sanitized `errorHandler` production logging | `apps/api/src/server.ts`, `apps/api/src/middleware/errorHandler.ts` | **PASS** |

---

## 2. Core Security Controls Verification Matrix

| Security Domain | Verification Evidence | Status |
| :--- | :--- | :---: |
| **Password Hashing & Policy** | `bcryptjs` hash/verify (`security.test.ts`), `BCRYPT_COST=12`, min length `8` with optional uppercase/symbols, leaked-password HIBP k-Anonymity check | **PASS** |
| **JWT, Refresh Rotation & Reuse Revocation** | Separate access (15m) & refresh (14d) secrets; family replay detection revokes all family sessions (`integration/api.test.ts`) | **PASS** |
| **Mandatory Email OTP & Enumeration Defense** | CSPRNG 6-digit OTP, HMAC-SHA256 hashed, 10m TTL, 5 max attempts, constant-time compare, dummy bcrypt on unknown user login | **PASS** |
| **CSRF, CORS & Production Headers** | Helmet CSP, origin allowlist, `double-submit` `mca_csrf` + `Origin` verification; native Bearer exemptions only without browser cookies | **PASS** |
| **Private File & Attachment Access** | Authorized `/api/v1/uploads/files/:key` proxy checks membership/blocklist even on 300s `?sig=` tokens; `S3_PUBLIC_BASE_URL` never exposed (`integration/api.test.ts`) | **PASS** *(local)* / **BLOCKED** *(live R2 creds)* |
| **Cross-Tenant & Personal Library Privacy** | Multi-user negative API tests (`governance.test.ts`, `release-candidate.test.ts`, `v6-mandatory.spec.ts`) confirm 403/empty isolation across institutions, subjects, notes, & notifications | **PASS** |
| **SMTP / HTTPS Email Transport** | Verified live Gmail TLS + auth (`nodemailer.verify()` -> `SMTP_VERIFY=OK`) and mocked Brevo HTTPS v3 payload unit test (`security.test.ts`); Render Free blocks SMTP ports `25/465/587` so **`EMAIL_DRIVER=brevo`** (`300/day` HTTPS `:443`, ₹0 no-domain) is configured in `render.yaml` | **PASS** *(local + unit test)* / **BLOCKED** *(live Brevo API key pending)* |

---

## 3. Dependency Audit Summary (`npm audit` / `npm audit --omit=dev`)

- **`npm audit --omit=dev` (Production Graph): `10` vulnerabilities (`0` Critical, `7` High, `3` Moderate)**
  - `zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5`, High) — Runtime exposed on request JSON validation; mitigated partially by `express.json({ limit: '1mb' })` & schema array limits; patch requires breaking `zod@4.6.7`.
  - `ws@8.21.3` nested inside `engine.io-client@6.6.8` (`GHSA-37g9-w4hg-h9qr`, High) — Not executed in Node server (`socket.io` server `ws` is already `8.23.1`) or browser/RN WebSocket runtime.
  - `prisma@6.19.3` -> `deepmerge-ts@7.1.5` & `effect@3.21.0` (High) — Build/migration CLI time only; not executed in Express request handlers.
  - `expo@58.1.1` -> `@expo/fingerprint` -> `minimatch@10.2.6` (`GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`, Moderate) — Local Metro/CLI bundler only (`npm audit fix --force` avoided because it tries breaking downgrade to `expo@52.0.49`).
- **`npm audit` (Full Workspace): `13` vulnerabilities (`2` Critical, `7` High, `4` Moderate)** — Remaining `3` advisories (`vitest`, `@vitest/mocker`, `tinypool`) exist solely in local dev/test runners (`devDependencies`), with zero production exposure.
