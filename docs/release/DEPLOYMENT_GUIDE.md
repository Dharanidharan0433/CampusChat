# CampusChat — ₹0 Production Deployment Guide & Consolidated Authorization Checklist

**Target Budget:** `₹0` (No paid hosting, no domain purchase, no credit-card-required billing gates).  
**Verified Browser Session Check (Dec 17, 2026):** Chrome has an active Google account (`dharanidharan0433@gmail.com`) and authenticated GitHub (`Dharanidharan0433/CampusChat`), while Render, Neon, Expo, Cloudflare, Brevo, and Supabase dashboards are not yet signed in. Firebase MCP has `sekardesi0433@gmail.com` signed in (separate `obms-d42fd` project — do not reuse).

---

## 1. Selected ₹0 Architecture (Zero-Domain, Zero-Card)

| Layer | Selected Free Service | Key Technical Reason |
| :--- | :--- | :--- |
| **Web + API + Socket.IO** | **Render Free** (`plan: free` in `render.yaml`) | Same-origin deployment (`SERVE_WEB_DIST=true`) preserves `SameSite=lax` HTTP-only cookies and persistent WebSockets (`Socket.IO`); Vercel Serverless cannot hold long-lived Socket.IO connections cleanly. |
| **PostgreSQL Database** | **Neon Free** (`1 GB` storage, `100 CU-hrs/mo`) | Native PostgreSQL 16/18 + PgBouncer pooling, zero credit card required. |
| **Private File Storage** | **Supabase Storage S3** (`1 GB`, `50 MB`/upload, **no card**) *(or Cloudflare R2 `10 GB` if card acceptable)* | `@aws-sdk/client-s3` works natively using **`S3_FORCE_PATH_STYLE=true`** (`https://<ref>.storage.supabase.co/storage/v1/s3`). Server proxy `/api/v1/uploads/files/:key` keeps private buckets locked behind DB RBAC. |
| **Email OTP (HTTPS `:443`)** | **Brevo Free** (`EMAIL_DRIVER=brevo`, `300/day`) | Render Free blocks SMTP (`25`/`465`/`587`) and Resend requires purchasing a custom domain. Brevo sends over HTTPS `:443` with single-sender email verification (**no domain purchase, no card**). |
| **Android APK + Push** | **Expo EAS Free** (`15` Android builds/mo) + **Firebase Spark (FCM V1)** | Zero-cost `.apk` builds (`preview` profile) + unlimited FCM push notifications. |

> **Deliverability Caveat (`₹0` No-Domain Mode):** Because Gmail/Yahoo enforce strict DMARC alignment on `@gmail.com` From addresses routed via third-party APIs, single-sender OTP emails from a free `@gmail.com` sender on Brevo may occasionally route to Spam/Promotions—advise beta testers to check Spam on first OTP, or configure a custom domain later for primary-inbox SPF/DKIM alignment.

---

## 2. One-Shot External Authorization & Provisioning Checklist (Operator Required)

Sign into these websites using your preferred Google/GitHub login (`dharanidharan0433@gmail.com`), create the free resources, and enter values **only into Render / EAS Secret Managers** (never paste secrets in chat or commit to Git):

### Step A — Neon PostgreSQL (`https://console.neon.tech`)
1. Sign in via **Continue with GitHub** or **Google**.
2. Create Project **`campuschat-prod`** -> PostgreSQL 16/17 -> **no card required**.
3. Copy the **Pooled** connection string (`...?sslmode=require`) for Render `DATABASE_URL`. Keep the **Direct** (non-pooler) URI handy if running `prisma migrate deploy` outside pooling.

### Step B — Supabase Private S3 Bucket (`https://supabase.com/dashboard`)
1. Sign in via **Continue with GitHub** -> **New Project** **`campuschat-storage`** (Free tier, **no card required**).
2. Go to **Storage -> Create bucket**: name **`campuschat-private`**, set **Public bucket = OFF**.
3. Go to **Project Settings -> Storage -> S3 Access Keys -> New Access Key** -> record `Access Key ID`, `Secret Access Key`, Project Region (e.g. `ap-south-1`), and Endpoint (`https://<PROJECT_REF>.storage.supabase.co/storage/v1/s3`).
   *(Alternative if adding a credit card is acceptable: Cloudflare R2 (`10 GB` free) at `https://dash.cloudflare.com` -> R2 -> Create private bucket + CORS `PUT` from your Render `.onrender.com` origin + R2 API Token, with `S3_FORCE_PATH_STYLE=false`.)*

### Step C — Brevo Free Transactional Email (`https://app.brevo.com`)
1. Sign up/in via **Google (`dharanidharan0433@gmail.com`)** -> Free plan (`300 emails/day`, **no domain, no card**).
2. Go to **Senders, Domains & IPs -> Senders -> Add a sender** -> enter your real sender email -> click the confirmation link sent to that inbox.
3. Go to **SMTP & API -> API Keys -> Generate a new API key** -> copy the **`xkeysib-...`** key (`BREVO_API_KEY`).

### Step D — Render Free Web Service (`https://dashboard.render.com`)
1. Sign in via **GitHub** (`Dharanidharan0433`).
2. Click **New -> Blueprint** -> choose `Dharanidharan0433/CampusChat`, branch **`enhancement/chat-v2`** (reads `render.yaml` on **`plan: free`**).
3. Enter these `sync: false` environment variables in Render Dashboard:
   - `DATABASE_URL` = *(Neon Pooled URI from Step A)*
   - `APP_ORIGIN` = *(Your assigned `https://campuschat-app.onrender.com` URL — exact, no trailing slash)*
   - `S3_BUCKET` = `campuschat-private`
   - `S3_REGION` = *(Supabase project region or `auto` for R2)*
   - `S3_ENDPOINT` = `https://<PROJECT_REF>.storage.supabase.co/storage/v1/s3`
   - `S3_FORCE_PATH_STYLE` = `true`
   - `S3_ACCESS_KEY_ID` = *(from Step B)*
   - `S3_SECRET_ACCESS_KEY` = *(from Step B)*
   - `EMAIL_DRIVER` = `brevo`
   - `EMAIL_FROM` = `CampusChat <your-verified-brevo-sender>`
   - `BREVO_API_KEY` = *(from Step C)*
   - `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` = *(generate 32+ random chars locally; **delete immediately after bootstrapping admin**)*
4. Trigger deploy -> wait for `GET https://<your-app>.onrender.com/health` (`200 ok`) -> register + verify your admin email -> `POST /api/v1/governance/bootstrap-platform-admin` -> **remove `PLATFORM_ADMIN_BOOTSTRAP_TOKEN` from Render Env**.

### Step E — Expo EAS APK & Firebase FCM (`https://expo.dev` & `https://console.firebase.google.com`)
1. Open terminal in `apps/mobile`:
   ```bash
   npx eas login
   npx eas init
   ```
2. *(Optional for Push Notifications)* In Firebase Console (`sekardesi0433@gmail.com` or `dharanidharan0433@gmail.com`), create Spark (free) project **`campuschat-mobile`** -> Add Android app `com.campuschat.mobile` -> download `google-services.json`, add as EAS Secret File (`GOOGLE_SERVICES_JSON`), and upload FCM V1 Service Account JSON via `npx eas credentials --platform android`.
3. Set API URL & build APK:
   ```bash
   npx eas env:create --name EXPO_PUBLIC_API_URL --value https://<your-app>.onrender.com --environment preview
   npx eas build --platform android --profile preview
   ```
4. Install the `.apk` download link onto a physical Android phone and verify login, real-time messaging, files, and notifications.
