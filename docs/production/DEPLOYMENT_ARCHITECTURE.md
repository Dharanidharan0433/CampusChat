# CampusChat V7 — Deployment Architecture & Provider Compatibility

**Preserved Stack:** React + TypeScript + Vite (`@mca/web`), React Native + Expo (`@mca/mobile`), Node.js + Express + Socket.IO (`@mca/api`), PostgreSQL + Prisma (`@mca/api`), Zod shared contracts (`@mca/shared`), JWT + rotating refresh sessions + bcryptjs + mandatory Email OTP.

---

## 1. Recommended Target Topology (Beta & Early Production)

CampusChat uses a **single-origin unified web + API deployment** on Render (`SERVE_WEB_DIST=true` at `apps/api/src/app.ts:110-121`), eliminating cross-origin third-party cookie rejections (`SameSite=lax`) in mobile Safari, Chrome Incognito, and institutional browsers.

```mermaid
flowchart LR
  WebUser["Web Browser (Desktop & Mobile)"] -->|HTTPS + Cookies + WSS| Render
  AndroidApp["Android App (Expo / Bearer JWT)"] -->|HTTPS + Bearer + WSS| Render
  Render["Render Web Service\n(@mca/api + served @mca/web/dist\nSingle Instance)"]
  Render -->|"PgBouncer Pooled SQL (:5432)"| Neon["Neon PostgreSQL\n(Transaction Pooler)"]
  Render -->|"SigV4 S3 API (HTTPS)"| R2["Cloudflare R2\n(Private Bucket)"]
  WebUser -.->|"Direct SigV4 Presigned PUT\n(Needs R2 CORS Policy)"| R2
  AndroidApp -.->|"Direct SigV4 Presigned PUT\n(Fix mobile Auth header first)"| R2
  Render -->|"HTTPS API :443 (Resend)"| Email["Resend Transactional Email\n(Verified Domain SPF/DKIM)"]
  Render -->|"HTTPS Push API"| ExpoPush["Expo Push Service -> FCM V1"]
  ExpoPush -->|Push Notification| AndroidApp
```

---

## 2. Component-by-Component Architecture & Compatibility Analysis

### 2.1 Render (`render.yaml`) — API, Socket.IO & Static Web (`@mca/web/dist`)
- **Current `render.yaml` Alignment:**
  - `NODE_VERSION: "24.12.0"` matches `.node-version` and `package.json:38-40` engines.
  - `buildCommand: npm ci --include=optional && npm run prisma:generate && npm run build` builds `@mca/shared`, `@mca/api`, and `@mca/web` with optional Rollup Linux native deps cleanly.
  - `startCommand: npm run prisma:deploy --workspace=@mca/api && npm run start --workspace=@mca/api` applies version-controlled Prisma migrations before booting Express (`server.ts`).
  - `healthCheckPath: /health` probes PostgreSQL (`SELECT 1` in `apps/api/src/app.ts:81-88`).
- **Identified Gaps & Limitations:**
  1. **SMTP Ports Blocked on Render Free Tier:** Render blocks outbound ports `25`, `465`, and `587` on Free web services. **Gmail SMTP (`EMAIL_DRIVER=smtp`, port `465`/`587`) WILL NOT WORK on Render Free.** Either use `EMAIL_DRIVER=resend` over HTTPS (`443`) with a verified domain, or upgrade Render to **Starter (`$7/mo`)** (ports `465`/`587` unlocked; `25` still blocked globally).
  2. **Free Tier Idle Sleep (`15 minutes`):** Render Free spins down after 15 minutes with no inbound traffic, dropping all live Socket.IO connections and clearing in-memory rate limits / `activeSocketsByUser` map; wake-up takes ~45–60s. Clients must reconnect (`reconnectionAttempts: 10` on Web in `apps/web/src/lib/socket.ts:28`). Render Starter (`$7/mo`) keeps sockets alive continuously.
  3. **Graceful Shutdown & Web `Cache-Control` (`server.ts:15-22`, `app.ts:112-120`):**
     - `server.ts` lacks a forced shutdown fallback timer (if HTTP keep-alive sockets linger past Render's `SIGTERM` window, Render sends `SIGKILL`). Add a 10s `setTimeout(...).unref()` fallback after `server.close()`.
     - `express.static(webDistDir)` sets no `Cache-Control` differentiation (`no-store` for `index.html`, immutable long max-age for Vite hashed `/assets/*`), risking stale `index.html` serving broken chunk hashes immediately after deploys.
  4. **Single-Instance Scaling Ceiling (`512 MB RAM`):** Both Free and Starter allocate `512 MB RAM`. In-memory Socket.IO, rate limiters, and file download streaming (`/files/:storageKey`) share one Node heap. Adding a second Render instance **breaks** WebSocket room delivery and rate limiting until Redis (`@socket.io/redis-adapter`) is introduced.

---

### 2.2 Neon PostgreSQL (`prisma/schema.prisma`)
- **Database Migrations:** 7 version-controlled SQL migrations exist in `apps/api/prisma/migrations/` covering V1 through V6 (`20261206210530_init` through `20261208140000_v6_contacts_groups_invites_reconcile`). `schema.prisma` contains rich `@@index` and `@@unique` constraints across `OtpChallenge`, `Session`, `Contact`, `ConversationParticipant`, `Message`, `CommunityMember`, and `StudyResource`.
- **PgBouncer & Pooling Compatibility Gap (`schema.prisma:5-8`, `lib/prisma.ts:8-12`):**
  - Neon exposes two connection strings: **Pooled (`-pooler`)** running PgBouncer in `transaction` mode (up to `10,000` connections), and **Direct** (session mode).
  - `schema.prisma:5-8` defines only `url = env("DATABASE_URL")` without `directUrl = env("DIRECT_URL")`.
  - **Risk:** `prisma migrate deploy` acquires session-level PostgreSQL advisory locks which can hang or fail through transaction-mode PgBouncer; conversely, putting a direct non-pooled URI into `DATABASE_URL` risks exhausting Neon backend connection limits during traffic spikes.
  - **Fix:** Add `directUrl = env("DIRECT_URL")` in `schema.prisma` before production rollout (set `DATABASE_URL` to Neon `-pooler` URI with `?sslmode=require&pgbouncer=true`, and `DIRECT_URL` to the non-pooler Neon endpoint).
- **Neon Auto-Suspend (`5 min` idle on Free):** First request after 5 min idle adds ~0.5–2s DB wake delay on `/health` or login. Ensure Prisma connection pool handles transient cold wake retries gracefully.

---

### 2.3 Cloudflare R2 Private Object Storage (`services/storage.ts`, `routes/uploads.ts`)
- **Private Access Model:** `createPresignedUpload` (`storage.ts:46`) always stores `/api/v1/uploads/files/<key>` as `Attachment.url` rather than exposing `S3_PUBLIC_BASE_URL`. Even when a short-lived (`300s`) HMAC `?sig=` URL is issued (`/signed-url/:attachmentId`), `uploads.ts:329-330` re-verifies membership and blocks in PostgreSQL.
- **Compatibility Blockers Found:**
  1. **`uploadMobileFile` R2 Rejection (`apps/mobile/src/lib/api.ts:170`):** Sends `Authorization: Bearer <jwt>` on presigned R2 `PUT` -> R2 returns `400 Bad Request`. (**P0 Beta Blocker**)
  2. **R2 CORS Configuration Missing / Undocumented:** Direct browser presigned `PUT` from `APP_ORIGIN` will be rejected by R2 unless Bucket CORS permits `PUT` from exact `APP_ORIGIN` with headers `Content-Type`.
  3. **Bypassed File Validation & Missing Orphan Cleanup (`uploads.ts:261`, `users.ts:316`, `resources.ts:565`):** Direct R2 `PUT` bypasses `validateFileSignature` and `sha256Hash`; `DELETE /me` and `DELETE /resources/:id` never invoke R2 `DeleteObjectCommand`.
  4. **`cloneStoredFile` Key Encoding (`storage.ts:169`):** `CopySource` omits `encodeURIComponent(sourceKey)`.

---

### 2.4 Transactional Email (`lib/email.ts`) — Resend vs Gmail SMTP
- **Resend (`EMAIL_DRIVER=resend`):** Uses HTTPS `fetch('https://api.resend.com/emails')` with an `8s` timeout (`AbortSignal.timeout(8000)`). Compatible with Render Free (port `443`).
  - **Mandatory Requirement:** Verify a purchased custom domain (`DNS TXT/MX/CNAME` SPF+DKIM) in Resend and set `EMAIL_FROM` to that domain. Resend's default sandbox sender cannot email external beta testers.
  - **Failure Behavior:** `register` cleanly rolls back unverified `User` if OTP email dispatch fails (`auth.ts:365-369`), preventing stranded half-created accounts. Wait-free synchronous send has no background retry queue (`RESEND_DAILY_CAP = 100/day`).
- **Gmail SMTP (`EMAIL_DRIVER=smtp`):** Blocked on Render Free (`465`/`587`). Even on paid Render Starter (`$7/mo`), Gmail personal accounts enforce strict daily recipient throttling (~500/day), risk reputation lockouts on automated OTP traffic, and require Google App Passwords. **Recommendation: Use Resend (`resend`) over Gmail SMTP.**

---

### 2.5 Expo EAS & Mobile Push (`apps/mobile/`, `services/notifications.ts`)
- Built Android Hermes bundle exports cleanly (`build:mobile`).
- **Push Blockers:**
  1. Remote Expo Push runs only when `NODE_ENV=production` (`notifications.ts:141`), never chunks `>100` recipients (Expo API batch limit = 100), ignores `DeviceNotRegistered` receipt cleanup, and swallows errors silently.
  2. Mobile requires `android.googleServicesFile` (`google-services.json` from Firebase), FCM V1 Service Account JSON uploaded via `eas credentials`, `android.permissions`, and `extra.eas.projectId` in `apps/mobile/app.json` before push notifications operate on physical Android APKs.

---

### 2.6 Recommended Deployment Order
1. **Provision External Accounts & Domain:** Register domain + Cloudflare R2 bucket (configure R2 CORS for `APP_ORIGIN`, disable public `r2.dev`), Neon PostgreSQL project (isolated `prod` database), Resend account (verify domain DNS), Firebase project (for Android FCM V1), Expo EAS account.
2. **Apply P0 Pre-Beta Code Fixes** (env fail-fast checks, mobile S3 `Bearer` header fix, `/email/change-pending` lock, `acceptedTerms` + LegalPages update, `DIRECT_URL`, S3 post-upload/delete fixes).
3. **Create Separate `staging` / `beta` Neon DB & Run Migrations (`prisma migrate deploy`).**
4. **Deploy Render Web Service (`SERVE_WEB_DIST=true`, `STORAGE_DRIVER=s3`, `EMAIL_DRIVER=resend`, `COOKIE_SECURE=true`, temporary `PLATFORM_ADMIN_BOOTSTRAP_TOKEN`).**
5. **Bootstrap First `PLATFORM_ADMIN`, Verify `/health`, Immediately Delete `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` from Render Env.**
6. **Run Staging Smoke Tests (Web OTP registration, R2 PDF upload/download, cross-account messaging, WebSocket reconnect).**
7. **Configure `EXPO_PUBLIC_API_URL` + `google-services.json` and Build Android Preview APK via `eas build -p android --profile preview`.**
8. **Execute Physical Android Device Verification Before Inviting Students.**

---

## 3. Alternative Providers (If Constraints Block Proposed Stack)

| Bottleneck | Alternative | Trade-off |
| :--- | :--- | :--- |
| Render Free 15-min WebSocket sleep + SMTP port block | **Railway (`$5/mo` Hobby credit)** or **Fly.io** | Railway allows persistent WebSockets without 15-min idle sleep and supports outbound HTTPS email (`Resend`); ~$5/mo usage credit covers small beta cleanly. |
| Resend `100/day` hard cap | **Brevo Free (`300 emails/day`)** or **AWS SES** | AWS SES costs `$0.10 / 1,000 emails` (cheap, higher setup/sandbox exit review); requires minor adapter or SMTP on paid host. |
| Custom domain cost for Resend | *(None recommended for production auth)* | Free sandbox senders cannot deliver external student OTPs reliably in any serious provider. Domain (`~$10/yr`) is non-negotiable for real Beta OTP. |
