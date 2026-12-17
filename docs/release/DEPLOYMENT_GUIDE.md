# CampusChat — Production Deployment Guide & External Setup Checklist

This guide documents the verified single-origin production deployment topology (`render.yaml`) and exact consolidated setup steps for all external cloud services.

> **Security Rule:** Enter secrets only inside Render Environment Variables, Expo EAS Secrets, or local git-ignored `.env`. Never commit live passwords, API keys, database URIs, or keystores to Git.

---

## 1. Architecture Summary

- **Web & API (`@mca/api` + `@mca/web/dist`):** Render Web Service (`SERVE_WEB_DIST=true`, Node `24.12.0`). Serving both React static assets and Express/Socket.IO from one origin preserves `SameSite=lax` HTTP-only cookies across Safari, Chrome, and mobile browsers.
- **Database:** Neon PostgreSQL (`DATABASE_URL` pooled `-pooler` URI for Express traffic; direct non-pooler URI recommended when running `prisma migrate deploy`).
- **Private Storage:** Cloudflare R2 private bucket (`STORAGE_DRIVER=s3`, public `r2.dev` subdomain disabled). Direct presigned `PUT` uploads followed by server-side `POST /api/v1/uploads/:id/finalize` magic-byte & SHA-256 verification; authorized reads streamed via `/api/v1/uploads/files/:key`.
- **Transactional Email (OTP / Reset):**
  - **Render Free Tier:** Blocked on SMTP ports `25`, `465`, and `587`. Use **`EMAIL_DRIVER=resend`** (`HTTPS :443`) with a **verified custom domain** (`EMAIL_FROM=noreply@yourdomain.com`).
  - **Render Starter (`$7/mo`) or Paid:** Supports always-on WebSockets and outbound SMTP `465`/`587` (`EMAIL_DRIVER=smtp`, e.g., Gmail SMTP verified in `.env`), though verified-domain transactional APIs (Resend) remain strongly recommended for deliverability.
- **Mobile Builds & Push:** Expo EAS (`preview` `.apk`, `production` `.aab`) + Firebase Cloud Messaging V1 (`google-services.json` + Google Service Account JSON via `eas credentials`).

---

## 2. Consolidated External Action Checklist (Operator Required)

All remaining deployment steps below require your external account sign-ins / approvals and cannot be completed offline from the local workspace:

1. **Domain & Transactional Email (`Resend` vs Paid `Render Starter + Gmail SMTP`)**
   - **If staying Free (`EMAIL_DRIVER=resend`):** Register/use a custom domain -> Open **Resend Dashboard -> Domains -> Add Domain** -> add DNS `TXT`/`MX`/`CNAME` SPF & DKIM records -> Create Sending API Key (`RESEND_API_KEY`) -> Set `EMAIL_FROM=CampusChat <noreply@yourdomain.com>`. *(Resend's `onboarding@resend.dev` cannot send OTPs to arbitrary external student emails.)*
   - **Or if using your existing verified `.env` Gmail SMTP (`SMTP_VERIFY=OK` locally):** Choose Render **Starter (`$7/mo`)** (Render Free blocks port `587`/`465`) and set `EMAIL_DRIVER=smtp`, `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` in Render.

2. **Neon PostgreSQL (`https://console.neon.tech`)**
   - Create isolated project `campuschat-prod` (do NOT share local dev/test databases).
   - Enable backups/retention policy in Project Settings.
   - Copy **Pooled** connection string (`...?sslmode=require`) for Render `DATABASE_URL`. Keep the **Direct** (non-pooler) string ready when manually running migrations (`DATABASE_URL="<DIRECT_URI>" npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma`).

3. **Cloudflare R2 (`https://dash.cloudflare.com` -> R2 Object Storage)**
   - Create private bucket `campuschat-private-prod` (**keep public `r2.dev` access disabled**).
   - Under **Settings -> CORS Policy**, allow `PUT` from exact `https://<your-production-domain>` with allowed header `Content-Type`.
   - Under **Manage R2 API Tokens**, create an **Object Read & Write** token scoped strictly to `campuschat-private-prod` -> record `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and your account `S3_ENDPOINT` (`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`). Leave `S3_PUBLIC_BASE_URL` blank.

4. **Render Web Service (`https://dashboard.render.com`)**
   - **New -> Blueprint** (connect `Dharanidharan0433/CampusChat`, branch `main` or `enhancement/chat-v2`, auto-reads `render.yaml`).
   - Enter all `sync: false` secrets in Render Environment (`DATABASE_URL`, `APP_ORIGIN=https://<your-domain>`, `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `RESEND_API_KEY`, `EMAIL_FROM`).
   - Confirm `NODE_ENV=production`, `COOKIE_SECURE=true`, `SERVE_WEB_DIST=true`, `REQUIRE_EMAIL_VERIFICATION=true`, `SMS_DRIVER=disabled`.
   - Temporarily set `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` (32+ random chars) and `PLATFORM_ADMIN_BOOTSTRAP_EXPIRES_AT` (+2 hours ISO).
   - Deploy, verify `GET https://<your-domain>/health` returns `200 ok`, register/verify your admin email, call `POST /api/v1/governance/bootstrap-platform-admin` with header `X-Bootstrap-Token`, then **immediately delete** `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` from Render Env.

5. **Expo EAS & Firebase Android Push (`apps/mobile`)**
   - Sign in locally: `npx eas login` -> `cd apps/mobile && npx eas init` (links `extra.eas.projectId`).
   - Open Firebase Console (`sekardesi0433@gmail.com`) -> Create a dedicated **CampusChat** project (separate from `obms-d42fd`) -> Register Android app `com.campuschat.mobile` -> Download `google-services.json` -> Add EAS Secret File (`GOOGLE_SERVICES_JSON`) and link `android.googleServicesFile` in `app.json`, plus upload FCM V1 Service Account JSON via `npx eas credentials --platform android`.
   - Set production API URL in EAS: `npx eas env:create --name EXPO_PUBLIC_API_URL --value https://<your-domain> --environment preview` (and `production`).
   - Trigger preview APK build: `npx eas build --platform android --profile preview`. Back up Android keystore via `npx eas credentials`.

---

## 3. Database Migration & Backup Procedure

- **Migrations:** Applied via `npm run prisma:deploy --workspace=@mca/api` (`prisma migrate deploy`, never `migrate reset` or `db push`).
- **Backups:** Verify Neon automated snapshot / branch restore window before onboarding users. Test restoring a snapshot to a temporary Neon branch before schema upgrades.
- **No Production Mock Seeds:** Never run `npm run prisma:seed` against production `DATABASE_URL`.
