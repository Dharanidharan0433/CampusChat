# CampusChat V7 — Production Readiness Audit & Master Release Report

**Project:** CampusChat (`Modern-Chat-Application`)  
**Repository:** `Dharanidharan0433/CampusChat` (`enhancement/chat-v2`)  
**Audit Date:** December 17, 2026  
**Methodology:** Static source inspection across `@mca/shared`, `@mca/api`, `@mca/web`, and `@mca/mobile`, PostgreSQL/Prisma schema & migration review, live execution of automated verification suites, dependency advisory analysis, and official cloud provider compatibility verification (Render, Neon, Cloudflare R2, Resend, Expo EAS / Firebase FCM V1, GitHub Actions). **Zero application features, UI components, or database records were altered during this audit.**

---

## 1. Executive Release Decisions

| Release Target | Decision | Condition / Summary |
| :--- | :--- | :--- |
| **Private Student Beta (5–10 Students)** | **NO-GO (Conditional GO after P0/Beta Fixes)** | Core messaging, multi-tenant authorization, email OTP enforcement, and web/mobile builds work cleanly in local/CI test environments. However, **three `P0` blockers** (`env.ts` missing production credential/cookie assertions, `uploadMobileFile` breaking Cloudflare R2 presigned `PUT`s with `Authorization: Bearer`, and `app.json` falling back to `http://10.0.2.2:4000`) plus **Beta-gate `P1` items** (`/email/change-pending` unauthenticated hijack risk, outdated `LegalPages.tsx`, unused Android SQLite `ensureAccountCacheIsolation`, Neon `DIRECT_URL` split, and missing verified custom domain for Resend) **must be resolved and live-verified on physical Android hardware before inviting real students**. |
| **Public Production Release** | **NO-GO** | Requires resolving all Private Beta blockers plus **Public-gate infrastructure, safety, & scaling work**: R2 object deletion (`DELETE /me` & `DELETE /resources/:id`), `PLATFORM_ADMIN` moderation for DM/resource reports, private-resource IDOR fix on doubts, Socket.IO rate limiting, Redis scaling adapter (`socket.io` + rate limits + presence), Vite bundle code-splitting (`833.53 kB`), R2 signed-GET redirect egress offloading, Expo push batching/token pruning, and Play Store `.aab` compliance. |

---

## 2. Readiness Scorecard (70 / 100)

Scoring rubric weighted across eight production engineering domains (verified evidence only; unverified external runtimes and P0 blockers penalized explicitly):

| Domain | Weight | Score | Key Evidence & Deductions |
| :--- | :---: | :---: | :--- |
| **1. Core Messaging & Academic Functionality** | `15` | **`13`** | Complete messaging, V6 single signup/email OTP, Contacts, 4-tab Subjects, Personal Library, and real-time sync pass 35 automated tests & 4 Playwright E2E workflows (`-2` minor doubt private-resource IDOR `SEC-09` & single `833.53 kB` chunk). |
| **2. Authentication & Session Security** | `15` | **`12`** | bcryptjs (`cost=12`), HIBP check, 15m JWT + 14d rotating refresh family reuse detection, HMAC CSPRNG 6-digit email OTP, CSRF double-submit + Origin validation (`-3` for `env.ts` missing `COOKIE_SECURE=true` guard `SEC-01`, `/email/change-pending` unauth gap `SEC-04`, `/resend-verification` mismatch `SEC-05`). |
| **3. Authorization, Multi-Tenancy & Safety** | `15` | **`12`** | Strict REST + Socket.IO checks, privacy-preserving contact matching, scoped presence, audited governance logs (`-3` for unresolvable DM/resource reports `SEC-08`, `/bootstrap-platform-admin` missing `requireVerifiedEmail` `SEC-05`, doubt resource IDOR `SEC-09`, `typing:stop` unchecked `SEC-10`). |
| **4. File Storage & Cloudflare R2 Readiness** | `10` | **`4`** | Private proxy URLs + dynamic RBAC on `?sig=` reads (`-6` for `SEC-02` mobile Bearer header breaking R2 `PUT`, `SEC-03` R2 bypassing magic-byte validation & SHA-256, `SEC-07` zero R2 cleanup on account/resource deletion). |
| **5. Database & Production Operations** | `10` | **`7`** | 7 non-destructive Prisma migrations, rich indexes & cascades, `/health` SQL probe (`-3` for missing `DIRECT_URL` PgBouncer split `DB-01`, in-memory Socket/rate limits `SEC-11`, unredacted `console.error` & missing force-exit timeout `OPS-02`, web `index.html` missing `no-store` `WEB-01`). |
| **6. Web Application Readiness** | `10` | **`7`** | Responsive V6 design, cookie auth isolation, offline Web CacheStorage keyed per `userId`, E2E green (`-3` for `833.53 kB` monolithic JS bundle `PERF-01`, incomplete Privacy/Terms copy & optional `acceptedTerms` schema `SEC-13`, purple gradient SVG favicon mismatch `UI-01`). |
| **7. Android Mobile Readiness** | `15` | **`7`** | `expo-doctor` `20/20`, `4 MB` Android Hermes export succeeds, SecureStore + SQLite offline support implemented (`-8` for `AND-01` R2 upload break, `AND-02` `10.0.2.2` URL fallback, `AND-03` missing FCM `google-services.json`/EAS `projectId`/permissions, `AND-04` unused `ensureAccountCacheIsolation`, **0 physical-device runtime evidence**). |
| **8. CI, Verification & Dependencies** | `10` | **`8`** | Cross-platform CI (`npm ci --include=optional`), ESLint, TypeScript, Unit/Postgres Integration (`35/35`), Playwright E2E (`4/4`) all green (`-2` for `10` prod advisories incl. runtime `zod@3.25.76` `GHSA-mrhx-c7xc-m3w5` + nested `ws@8.21.3`, unverified live Resend/R2/FCM). |
| **TOTAL** | **`100`** | **`70`** | **Not ready for unguarded release; strong engineering core needing targeted cloud & mobile hardening.** |

---

## 3. Master Issue Register (Prioritized by Severity)

Detailed security write-ups live in [`SECURITY_AUDIT.md`](./SECURITY_AUDIT.md); Android specifics live in [`ANDROID_RELEASE_CHECKLIST.md`](./ANDROID_RELEASE_CHECKLIST.md).

| Issue ID | Severity | Affected File & Line | Evidence & Root Cause | User Impact | Recommended Correction | Effort | Release Gate |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `SEC-01` | **P0 Critical** | `apps/api/src/config/env.ts:14-18, 82-95` | `COOKIE_SECURE` defaults `false`; `NODE_ENV=production` skips validation of `COOKIE_SECURE=true`, non-localhost `APP_ORIGIN`, `RESEND_API_KEY`, non-`.example` `EMAIL_FROM`, and `S3_*` credentials. | Misconfigured prod boot serves insecure cookies or fails OTP/uploads silently at runtime. | Fail startup fast in `env.ts` when prod flags/driver secrets are absent or placeholder. | 1–2h | **Beta & Public** |
| `SEC-02` (`AND-01`) | **P0 Critical** | `apps/mobile/src/lib/api.ts:166-173` | `uploadMobileFile` unconditionally sets `Authorization: Bearer` header on every `PUT` (unlike Web `api.ts:139` which checks `driver === 'local'`). | Every Android R2 upload returns HTTP `400 Bad Request` & leaks Bearer token to R2. | Attach `Authorization: Bearer` only when `presigned.driver === 'local'`. | 30m | **Beta & Public** |
| `AND-02` | **P0 Critical** | `apps/mobile/app.json:31-33`; `apps/mobile/src/lib/api.ts:10-13` | `extra.apiUrl` hardcodes `"http://10.0.2.2:4000"`. Missing `EXPO_PUBLIC_API_URL` in `eas.json` points physical phones to emulator localhost. | APK fails every network request on physical student devices unless EAS env is injected. | Remove emulator URL from `app.json` prod path; enforce `EXPO_PUBLIC_API_URL` in `eas.json`. | 1h | **Beta & Public** |
| `SEC-03` | **P0 Critical** | `apps/api/src/routes/uploads.ts:207-301`; `services/storage.ts:39-65, 169` | Direct R2 `PUT` skips `/local/:storageKey(*)`, bypassing `validateFileSignature`, actual size verification, and `sha256Hash`; `cloneStoredFile` skips `encodeURIComponent(sourceKey)`. | Spoofed executables/HTML disguised as PDFs/images enter R2; orphaned DB rows; duplicate hash breaks. | Add `POST /uploads/:id/finalize` checking R2 `HeadObject` + range magic-bytes + SHA-256; encode `CopySource`. | 4–6h | **Beta (if uploads enabled) & Public** |
| `SEC-04` | **P1 High** | `apps/api/src/routes/auth.ts:1007-1052` | `/email/change-pending` uses `authLimiter` (`25/15m`), skips 60s cooldown, and takes `currentEmail` + `newEmail` with **zero auth/password/token proof**. | Anyone guessing a newly registered unverified email can swap email & hijack pending account. | Require password or signed `pendingToken` from `/register`; apply `otpLimiter` + 60s cooldown. | 2h | **Beta & Public** |
| `SEC-05` | **P1 High** | `apps/api/src/routes/governance.ts:49`; `routes/auth.ts:1174-1203` | `/bootstrap-platform-admin` skips `requireVerifiedEmail`; `env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN` reset is process-memory only; `/resend-verification` issues URL token instead of 6-digit OTP. | Bootstrap surface broader than needed; `/resend-verification` breaks 6-digit OTP UX. | Add `requireVerifiedEmail` to bootstrap route; delegate `/resend-verification` to OTP helper. | 1h | **Beta & Public** |
| `SEC-06` (`AND-04`) | **P1 High** | `apps/mobile/src/lib/offlineDb.ts:556-569` | `ensureAccountCacheIsolation(userId)` is defined and exported, but **0 callers exist** across `apps/mobile/`. | User B logging in after User A's session expires sees User A's offline PDFs, drafts & queue. | Invoke `ensureAccountCacheIsolation(user.id)` on auth restore/login and clear on logout. | 1h | **Beta (multi-user) & Public** |
| `AND-03` | **P1 High** | `apps/mobile/app.json:14-30`; `src/lib/notifications.ts:35` | Missing `googleServicesFile`, FCM V1 EAS credentials, `extra.eas.projectId`, `versionCode`, and `READ_CONTACTS` / `POST_NOTIFICATIONS` declarations. | Push notifications fail silently on standalone APKs; contacts/push manifest lacks production setup. | Link `eas init`, configure Firebase `google-services.json`, add `versionCode` & permissions. | 2–3h | **Beta (if push enabled) & Public** |
| `SEC-13` | **P1 High** | `apps/web/src/pages/LegalPages.tsx:31-79`; `packages/shared/src/index.ts:495`; `routes/auth.ts:265` | `RegisterSchema` leaves `acceptedTerms` optional; `User` stores no `acceptedTermsAt`; `LegalPages` misses phones, push tokens, R2/Resend/Render sub-processors, DMCA flow. | Inaccurate legal disclosures & un-auditable Terms acceptance for API registrations. | Require `acceptedTerms: z.literal(true)`, add `acceptedTermsAt` column, update `LegalPages`. | 2h | **Beta & Public** |
| `DB-01` | **P1 High** | `apps/api/prisma/schema.prisma:5-8` | Only `url = env("DATABASE_URL")` is configured without `directUrl = env("DIRECT_URL")`. | `prisma migrate deploy` locks can fail against Neon PgBouncer `-pooler` transaction mode. | Add `directUrl = env("DIRECT_URL")`; point runtime to `-pooler` & migrations to direct URI. | 30m | **Beta & Public** |
| `SEC-07` | **P1 High** | `apps/api/src/routes/users.ts:311-321`; `routes/resources.ts:549-567` | `DELETE /me` skips R2 `DeleteObjectCommand` cleanup; `DELETE /resources/:id` deletes row only, leaving `Attachment` + file orphaned. | Deleted users' private files remain in R2 permanently; quota never reclaims on delete. | Add S3 `DeleteObjectCommand` helper in `storage.ts`; clean attachments on account & resource delete. | 2–3h | **Public Release** |
| `SEC-08` | **P1 High** | `apps/api/src/routes/safety.ts:66-86, 120-157` | `PATCH /reports/:id` returns `403` when `communityId === null`, preventing even `PLATFORM_ADMIN` from resolving DM (`USER`) or `RESOURCE` copyright reports. | Harassment/DMCA reports outside subjects cannot be resolved or audited via API. | Allow `PLATFORM_ADMIN` moderation over non-community reports with `AuditLog` tracking. | 3–4h | **Public Release** |
| `SEC-09` | **P2 Medium** | `apps/api/src/routes/doubts.ts:90-96` | `if (resource.communityId && ...)` skips ownership check when `resource.communityId === null`. | Subject members can link someone else's private `StudyResource.id` and read its title. | Reject unless `resource.communityId === input.communityId`. | 30m | **Public Release** |
| `SEC-10` | **P2 Medium** | `apps/api/src/socket/index.ts:148-292` | Zero per-user Socket.IO rate limiting on `message:send`/`typing:start`/`read`; `typing:stop` (`199-203`) omits `assertConversationAccess`. | Authenticated client can flood WebSocket events bypassing REST rate limiters. | Add per-user token-bucket throttle on socket handlers and verify membership on `typing:stop`. | 2h | **Public Release** |
| `SEC-11` | **P2 Medium** | `apps/api/src/app.ts:69-75`; `socket/index.ts`; `presence.ts:3,53` | In-memory rate limits, in-memory Socket.IO, and local `activeSocketsByUser` `Map` (`presence.ts` also queries deleted conv participants). | Prevents multi-instance horizontal scaling; cold-starts reset OTP/API rate counters. | Add Redis (`@socket.io/redis-adapter`, `rate-limit-redis`, Redis presence) before scaling `>1` node. | 6–8h | **Public Release** |
| `WEB-01` | **P2 Medium** | `apps/api/src/app.ts:112-120` | `express.static` serves `index.html` and hashed Vite assets without `Cache-Control` differentiation. | Browser caching `index.html` requests old deleted chunk hashes right after a Render deploy. | Set `Cache-Control: no-store` on `index.html` and `public, max-age=31536000, immutable` on `/assets/`. | 30m | **Beta Polish / Public** |
| `PERF-01` | **P2 Medium** | `apps/web/src/App.tsx`; Vite build output | Vite emits single `833.53 kB` (`216.60 kB` gzip) client JS chunk without route-level `React.lazy` code-splitting. | Slower cold parse/load on budget Android mobile browsers on 3G networks. | Split non-landing routes (`MessagesWorkspace`, `SubjectsPage`, `LibraryPage`, `AdminPage`) with `React.lazy`. | 2–3h | **Public Release** |
| `PERF-02` | **P2 Medium** | `apps/api/src/routes/uploads.ts:323-370` | Express proxies every R2 file download byte-for-byte through Render `512 MB RAM` & `5 GB–100 GB` egress quota. | PDF downloads saturate Render bandwidth quota despite R2 `$0` egress. | Redirect `/signed-url` authorized reads to `60s` presigned R2 `GetObjectCommand` (`$0` egress). | 3–4h | **Public Release** |
| `OPS-01` | **P2 Medium** | `apps/api/src/services/notifications.ts:128-148` | Unbatched Expo Push `fetch` (`>100` limit fail), no `DeviceNotRegistered` token cleanup, silent `.catch()`. | Large classes (>100 devices) silently drop all push notifications; stale tokens accumulate. | Chunk push payloads by `100`, parse Expo receipts, and delete unregistered tokens. | 2–3h | **Public Release** |
| `OPS-02` | **P2 Medium** | `apps/api/src/server.ts:15-22`; `middleware/errorHandler.ts:78` | `shutdown()` has no force-exit timeout if keep-alive sockets linger; `errorHandler` logs raw error objects (`console.error('Unhandled API Error:', err)`). | Deploys can hit `SIGKILL`; raw errors risk noisy/sensitive stack fields in log drains. | Add 10s `.unref()` shutdown timer and structured sanitized error logging (`requestId`, error code). | 1–2h | **Public Release** |
| `DEP-01` | **P2 Medium** | `package-lock.json`; `packages/shared`, `apps/api`, `apps/web` | `npm audit --omit=dev` flags `10` advisories (`0` crit, `7` high, `3` mod), notably runtime `zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5`) & nested `ws@8.21.3` (`GHSA-37g9-w4hg-h9qr`). | Constrained collection allocation risk in Zod on malformed JSON (`1mb` JSON limit partially mitigates). | Clear nested `ws@8.21.3` non-breakingly now; plan major `zod@4.6+` migration post-Beta. | 1h / 4–8h | **Pre-Beta (`ws`) / Public (`zod`)** |
| `AND-06` | **P2 Medium** | `apps/mobile/` PDF viewer | In-app PDF viewer UX & memory footprint verified only via JS bundle export, never on real Android WebView/device hardware. | Budget Android phones (`2 GB RAM`) may prompt external download or stutter on multi-MB PDFs. | Verify PDF preview & page-linked doubts on two physical Android devices before Beta rollout. | 2h test | **Beta (Mobile)** |
| `SEC-12` | **P3 Low** | `apps/api/src/services/storage.ts:130-134, 141-153` | Local dir check omits `+ path.sep`; text validation skips `<script`/`<svg` check promised in comment (mitigated by `nosniff` + `attachment` header). | Defense-in-depth polish only (`buildStorageKey` guarantees UUID path prefix). | Use `path.relative` guard and basic active-markup scan for text uploads. | 30m | **Post-Beta** |
| `UI-01` | **P3 Low** | `apps/web/index.html:10` | Inline SVG favicon uses `#4F46E5`–`#7C3AED` (indigo/purple gradient) instead of V6 charcoal/blue `#18181B`/`#2563EB`. | Minor brand inconsistency in browser tab icon. | Update inline SVG favicon colors to `#18181B` / `#2563EB`. | 10m | **Post-Beta** |

---

## 4. Verification Results Observed (December 17, 2026)

All non-destructive checks below were executed directly against unmodified application source on `enhancement/chat-v2`:

| Check Command | Scope | Result | Exact Observed Metrics / Output |
| :--- | :--- | :---: | :--- |
| `npm run lint` | Root + all 4 workspaces | **PASS** | `eslint .` exited `0` with 0 errors |
| `npm run typecheck` | `@mca/shared`, `@mca/api`, `@mca/web`, `@mca/mobile` | **PASS** | `tsc --noEmit` exited `0` across all 4 packages |
| `npm run build` | `@mca/shared`, `@mca/api`, `@mca/web` | **PASS** | `dist/index.html` (`0.99 kB`), CSS (`37.57 kB`), JS (`833.53 kB` / `216.60 kB` gzip; chunk >500 kB warning) |
| `npm run build:mobile` | `@mca/mobile` Android bundle | **PASS** | `expo export --platform android` exported `1452` modules, `4 MB` Hermes `.hbc` + `45` assets |
| `npm test` | Vitest Unit + PostgreSQL Supertest Integration | **PASS (`35 / 35`)** | `@mca/shared`: `5/5`; `@mca/api`: `20/20` (`app`, `v5_v6`, `integration/api`, `governance`, `security`); `@mca/web`: `7/7`; `@mca/mobile`: `3/3` |
| `npm run test:e2e` | Playwright Chromium E2E (`apps/web`) | **PASS (`4 / 4`)** | `v6-mandatory.spec.ts` (`28.8s`), `app.spec.ts` (`33.7s`), `release-candidate.spec.ts` (`41.8s`, `7.2s`) in `1.1m` |
| `npx --prefix apps/mobile expo-doctor` | Expo SDK & dependency compatibility | **PASS (`20 / 20`)** | 20/20 checks passed; zero React/TS version advisories |
| `npm audit --omit=dev` | Production dependency graph | **10 Advisories** | `0` Critical, `7` High (`zod`, nested `ws`, CLI `deepmerge-ts`/`effect`), `3` Moderate (CLI `minimatch`) |
| `npm audit` | Full workspace (incl. `devDependencies`) | **13 Advisories** | Adds `vitest` / `@vitest/mocker` / `tinypool` (`2` Critical, `1` Moderate — dev/test only) |

### Explicitly Unverified Runtimes (External Blockers — Require Cloud Provisioning / Physical Devices)
- **Live Render + Neon + Cloudflare R2 integration** (S3 upload/stream, PgBouncer pooler, cold-wake latency)
- **Real external Email OTP inbox delivery** (Resend verified domain DNS + Gmail/campus inbox spam checks)
- **Native Android `.apk` runtime on physical hardware** (keyboard handling, PDF viewer memory, contacts permission, FCM V1 push delivery, offline airplane-mode persistence across restarts)

---

## 5. Prioritized Remediation Roadmap

### Sprint 1 — Pre-Beta Clearance (~1.5–2 Days Engineering + Provisioning)
1. **Env & Config Hardening (`SEC-01`, `DB-01`, `WEB-01`):** Enforce fail-fast prod assertions (`COOKIE_SECURE`, `APP_ORIGIN`, Resend/R2 secrets) in `env.ts`; add `DIRECT_URL` to `schema.prisma`; add `index.html` `no-store` cache header.
2. **Mobile S3 & Account Isolation (`SEC-02`/`AND-01`, `AND-02`, `SEC-06`/`AND-04`):** Fix conditional `Bearer` header on R2 `PUT`; remove prod `10.0.2.2` reliance via EAS env; wire `ensureAccountCacheIsolation`.
3. **Auth & Compliance Tightening (`SEC-04`, `SEC-05`, `SEC-13`):** Lock down `/email/change-pending`; make `acceptedTerms` mandatory (`literal(true)`) + persist `acceptedTermsAt`; align `/resend-verification` & `/bootstrap-platform-admin`; rewrite `LegalPages.tsx`.
4. **R2 Upload Verification (`SEC-03`):** Implement `/uploads/:id/finalize` checking R2 `HeadObject` + header magic-bytes + SHA-256 and fix `CopySource` encoding.
5. **Provision Cloud & Build APK (`AND-03`):** Buy domain -> verify Resend -> configure Neon + private R2 + Render -> link Firebase `google-services.json` -> build EAS `preview` APK -> execute [`ANDROID_RELEASE_CHECKLIST.md`](./ANDROID_RELEASE_CHECKLIST.md) & [`BETA_RELEASE_CHECKLIST.md`](./BETA_RELEASE_CHECKLIST.md) on real hardware.

### Sprint 2 — Post-Beta Public Release Hardening (~1–2 Weeks)
1. **R2 Deletion & Signed-GET Redirect (`SEC-07`, `PERF-02`):** Implement `DeleteObjectCommand` on `DELETE /me` & `DELETE /resources/:id`; offload read traffic from Render via 60s presigned R2 `GetObject` redirects.
2. **Safety, Socket & Horizontal Scaling (`SEC-08`, `SEC-09`, `SEC-10`, `SEC-11`):** Build `PLATFORM_ADMIN` non-community safety resolution UI/API; fix doubt private-resource IDOR; add Socket.IO throttling + `typing:stop` auth; introduce Redis adapter & distributed rate limiters.
3. **Performance, Push & Dependencies (`PERF-01`, `OPS-01`, `OPS-02`, `DEP-01`):** Route-split web bundle; batch Expo Push + prune dead tokens; add graceful shutdown timeout + structured sanitized logs + alerting; upgrade `ws` & evaluate `zod@4`.

---

## 6. Consolidated Deliverables Index

1. [`PRODUCTION_READINESS_AUDIT.md`](./PRODUCTION_READINESS_AUDIT.md) — Executive score (`70/100`), prioritized register, verification results, roadmap, and GO/NO-GO gates.
2. [`SECURITY_AUDIT.md`](./SECURITY_AUDIT.md) — Full `10`/`13` dependency advisory breakdown, `SEC-01`..`SEC-13` security findings, and auth/RBAC/storage controls.
3. [`DEPLOYMENT_ARCHITECTURE.md`](./DEPLOYMENT_ARCHITECTURE.md) — Render, Neon, Cloudflare R2, Resend vs Gmail SMTP, Expo EAS & Firebase FCM architecture, deployment sequence, and alternatives.
4. [`INFRASTRUCTURE_COST_ESTIMATE.md`](./INFRASTRUCTURE_COST_ESTIMATE.md) — Verified Dec 2026 free-tier limits, file-proxy egress math, 5–10 Beta / 100–250 Pilot / 1,000+ Public budgets.
5. [`PRODUCTION_ENVIRONMENT_MATRIX.md`](./PRODUCTION_ENVIRONMENT_MATRIX.md) — Variable-by-variable reference across Local, CI, Beta/Prod, Web, and Mobile.
6. [`ANDROID_RELEASE_CHECKLIST.md`](./ANDROID_RELEASE_CHECKLIST.md) — Package identity, FCM V1, EAS preview vs Play `.aab`, keystore hygiene, and 8-point physical device verification protocol.
7. [`BETA_RELEASE_CHECKLIST.md`](./BETA_RELEASE_CHECKLIST.md) — Gate-by-gate pre-beta fixes, cloud provisioning sequence, smoke tests, and public release backlog.
