# CampusChat V7 — Production Environment Matrix

> **Security Rule:** Never store real credentials, private keys, or live tokens in Git, documentation, client bundles, or logs. All `SECRET` / `TOKEN` / `KEY` / `PASS` values below must be injected via Render Dashboard, GitHub Actions Encrypted Secrets, or EAS Secrets (`eas secret:create`).

---

## 1. Environment Variable Reference Matrix

### 1.1 Backend (`@mca/api` — Node.js / Express / Socket.IO)

| Variable | Local Dev | CI (`ci.yml`) | Beta / Production (Render) | Required? | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | `development` | `test` | `production` | **Yes** | Controls strict secret guards, error masking, `SERVE_WEB_DIST`, and blocks `console` OTP drivers |
| `NODE_VERSION` | `24.12.0` | `.node-version` (`24.12.0`) | `24.12.0` | **Yes** | Configured in `render.yaml:11-12` and `.node-version` for native Rollup/Prisma binary parity |
| `PORT` | `4000` | `4000` | `4000` (or Render `$PORT`) | **Yes** | Render dynamically injects `PORT`; Express binds `env.PORT` (`app.ts` / `server.ts`) |
| `APP_ORIGIN` | `http://localhost:5173` | `http://localhost:5173` | `https://campuschat.yourdomain.com` | **Yes** | Comma-separated allowed CORS & CSRF origins. **Must be exact HTTPS URL in prod (no trailing slash)** |
| `SERVE_WEB_DIST` | `false` | `false` | `true` | Yes (Single-Origin) | Serves built `apps/web/dist` directly from Express so auth cookies remain **same-origin (`SameSite=lax`)** |
| `COOKIE_DOMAIN` | *(empty)* | *(empty)* | *(empty for single-origin)* | Optional | Leave empty when `SERVE_WEB_DIST=true` (host-only cookie). Set only for split `api.` / `app.` subdomains |
| `COOKIE_SECURE` | `false` | `false` | **`true`** | **Yes (Prod)** | **`env.ts:17` currently defaults `false`!** Must explicitly set `"true"` in HTTPS production |
| `COOKIE_SAME_SITE` | `lax` | `lax` | `lax` (or `none` if split domain) | **Yes** | Keep `lax` for single-origin Render deployment |
| `REQUIRE_EMAIL_VERIFICATION` | `true` | `true` | **`true`** | **Yes** | Mandatory V6 OTP enforcement on API & Socket.IO |
| `DATABASE_URL` | `postgresql://.../modern_chat_v2` | `postgresql://.../modern_chat_test` | Neon **pooled** URI (`...-pooler.../neondb?sslmode=require&pgbouncer=true`) | **Yes** | Runtime application traffic. Add `DIRECT_URL` split in Prisma (`schema.prisma:7`) before production migrations |
| `DIRECT_URL` *(Recommended Addition)* | Same as `DATABASE_URL` | Same as `DATABASE_URL` | Neon **direct** non-pooler URI (`...?sslmode=require`) | **Recommended** | Required by Prisma Migrate (`prisma migrate deploy`) to acquire session-level advisory locks cleanly |
| `JWT_ACCESS_SECRET` | `32+` dev string | CI secret (`>=32`) | CSPRNG `>=64` hex/base64 chars | **Yes** | Rotate separately from refresh secret; `render.yaml` `generateValue: true` |
| `JWT_REFRESH_SECRET` | `32+` dev string | CI secret (`>=32`) | CSPRNG `>=64` hex/base64 chars | **Yes** | Separate from `JWT_ACCESS_SECRET` |
| `JWT_ACCESS_TTL` | `15m` | `15m` | `15m` | Default `15m` | Short-lived access token lifetime |
| `JWT_REFRESH_TTL_DAYS` | `14` | `14` | `14` | Default `14` | Rotating refresh session TTL |
| `BCRYPT_COST` | `12` | `10` or `12` | `12` | Default `12` | `cost=12` takes ~`250–350ms` on Render `0.1–0.5 vCPU` — monitor login latency under load |
| `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` | *(empty)* | *(empty)* | Temporary `>=32` char secret -> **REMOVE AFTER USE** | Initial setup only | Set once to promote initial `PLATFORM_ADMIN`, call `/api/v1/governance/bootstrap-platform-admin`, then **delete from Render env vars** |
| `PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT` | *(empty)* | *(empty)* | Short ISO timestamp (`+2h` from deploy) | Initial setup only | Prevents stale token validity (`governance.ts:59-68`) |
| `STORAGE_DRIVER` | `local` | `local` | **`s3`** | **Yes (Prod)** | Render filesystem is ephemeral; **`s3` (Cloudflare R2) is mandatory** |
| `UPLOAD_MAX_BYTES` | `15728640` | `15728640` | `15728640` (`15 MB`) | Default `15 MB` | Matched by Express raw upload parser `limit: '16mb'` (`uploads.ts:265`) |
| `S3_BUCKET` | *(empty)* | *(empty)* | `campuschat-private-prod` | **Yes (`s3`)** | Private R2 bucket (disable public `r2.dev` subdomain) |
| `S3_REGION` | `auto` | `auto` | `auto` | **Yes (`s3`)** | Cloudflare R2 uses `auto` |
| `S3_ENDPOINT` | *(empty)* | *(empty)* | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` | **Yes (`s3`)** | Jurisdiction-specific R2 S3 API endpoint |
| `S3_ACCESS_KEY_ID` | *(empty)* | *(empty)* | R2 Object Read & Write API Token Access Key | **Yes (`s3`)** | Scope token strictly to the single `campuschat-private-*` bucket |
| `S3_SECRET_ACCESS_KEY` | *(empty)* | *(empty)* | R2 Secret Access Key | **Yes (`s3`)** | Server-side only; never sent to clients |
| `S3_PUBLIC_BASE_URL` | *(empty)* | *(empty)* | **MUST REMAIN EMPTY / UNUSED** | **Leave Empty** | Public bucket URLs must never bypass API membership checks |
| `EMAIL_DRIVER` | `console` | `console` | **`resend`** (or `smtp` on Paid Starter+) | **Yes (Prod)** | **`console` throws startup error in prod.** Render Free blocks SMTP (`25/465/587`), requiring `resend` (HTTPS `443`) |
| `EMAIL_FROM` | `noreply@campuschat.example` | `noreply@campuschat.example` | `CampusChat <noreply@yourdomain.com>` | **Yes (Prod)** | Must match a DNS-verified domain in Resend (cannot use `onboarding@resend.dev` for external beta users) |
| `RESEND_API_KEY` | *(empty)* | *(empty)* | `re_...` | **Yes (`resend`)** | Scoped Resend Sending Access API Key |
| `SMTP_HOST` / `PORT` / `USER` / `PASS` | *(empty)* | *(empty)* | `smtp.gmail.com` / `465` or `587` *(Paid plans only)* | Only if `smtp` | Blocked on Render Free tier |
| `SMS_DRIVER` | `console` | `console` | **`disabled`** *(until SMS gateway approved)* | **Yes (Prod)** | `console` throws in prod (`env.ts:92`). Set `disabled` unless `msg91` / `twilio` / `firebase` is provisioned |
| `HIBP_RANGE_API_URL` / `PASSWORD_BREACH_CHECK_ONLINE` | `false` | `false` | `false` (or `true` if enabling live k-Anonymity check) | Optional | Built-in offline compromised list still runs when `false` (`apps/api/src/lib/password.ts`) |

---

### 1.2 Web Frontend (`@mca/web` — Build-Time Vite Variables)

| Variable | Single-Origin Render (`SERVE_WEB_DIST=true`) | Split Hosting (e.g. Cloudflare Pages + Render API) | Notes |
| :--- | :--- | :--- | :--- |
| `VITE_API_URL` | *(empty)* (`''` relative origin) | `https://api.yourdomain.com` | Read at **Vite build time** (`apps/web/src/lib/api.ts:3`). Keeping empty in single-origin eliminates third-party cookie issues in Safari/iOS/Firefox |
| `VITE_WS_URL` | *(empty)* (`undefined` -> `window.location`) | `https://api.yourdomain.com` | Read at **Vite build time** (`apps/web/src/lib/socket.ts:4`) |

---

### 1.3 Mobile Client (`@mca/mobile` — EAS Build Environment / `.env` / `eas.json`)

| Variable / Secret | Local Emulator | Preview APK (Physical Device Test) | Production AAB | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `EXPO_PUBLIC_API_URL` | `http://10.0.2.2:4000` | `https://campuschat.yourdomain.com` | `https://campuschat.yourdomain.com` | **CRITICAL:** `apps/mobile/src/lib/api.ts:13` falls back to `http://10.0.2.2:4000` if omitted during `eas build`. Must be injected cleanly via `eas.json` `env` or EAS Project Environment Variables! |
| `GOOGLE_SERVICES_JSON` *(Secret File in EAS)* | *(optional)* | Firebase project `google-services.json` | Firebase project `google-services.json` | Required by `expo-notifications` + FCM V1 for push notifications in standalone APKs (`android.googleServicesFile` in `app.json`) |
| `EXPO_PUBLIC_EAS_PROJECT_ID` *(or `extra.eas.projectId` in `app.json`)* | Auto via `eas init` | EAS UUID from `expo.dev` | EAS UUID from `expo.dev` | `Constants.expoConfig?.extra?.eas?.projectId` (`apps/mobile/src/lib/notifications.ts:35`) requires EAS project registration |
| Android Keystore | Debug | EAS Managed Keystore | EAS Managed Keystore (**Back up via `eas credentials`**) | Losing upload/signing key blocks Play Store app updates permanently |

---

## 2. Secret Generation & Hygiene Commands (Reference Only)

Generate strong cryptographic secrets locally via Node.js (never commit output):

```bash
node -e "console.log('JWT_ACCESS_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('JWT_REFRESH_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('PLATFORM_ADMIN_BOOTSTRAP_TOKEN=' + require('crypto').randomBytes(32).toString('base64url'))"
```

1. **Separate Databases:** Strictly forbid pointing `CI`, `Staging`, or `Local` `.env` files at the Production Neon `DATABASE_URL` (`modern_chat_prod` / `neondb`). Use separate Neon projects or isolated branches/roles.
2. **Secret Rotation Cadence:** Rotate `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `RESEND_API_KEY`, and R2 keys immediately if ever pasted in CI logs or compromised; wipe `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` right after creating the initial `PLATFORM_ADMIN`.
