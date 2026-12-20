# CampusChat — Final Project Closure Report (v2.2.3)

**Product Name:** CampusChat (`Connect. Collaborate. Learn.`)  
**Repository:** https://github.com/Dharanidharan0433/CampusChat  
**Release Tag:** `v2.2.3` (`Android 2.2.3`, `versionCode: 7`)  
**Primary Production Commit:** `5bbc72d3daa05fc3ba04ceebb7b9e19d6677ca3c` (plus final release/closure documentation commit on `enhancement/chat-v2` merged into `main` via PR)  
**Live Website & API:** https://campuschat-app.onrender.com (Health: https://campuschat-app.onrender.com/health)  
**Verified Android Preview APK:** https://expo.dev/artifacts/eas/l1aj0j3iSlDbv6FqwV1bsBhKWf2HsqBXcr0XfIsdGso.apk  
**EAS Build Tracking:** https://expo.dev/accounts/dharan0433s-team/projects/campuschat/builds/78697a96-4d8f-453a-8ce8-c62e9badfa27  
**Closure Date:** 2026-12-20  
**Infrastructure Budget:** `₹0 / $0` (Zero paid plans, zero custom domain purchase, zero billing charges)

---

## 1. Executive Release Decision

**FINAL DECISION: APPROVED & CLOSED FOR BETA / PORTFOLIO RELEASE (`v2.2.3`)**

CampusChat V12 (`Android 2.2.3`, `versionCode: 7`, web/API `5bbc72d`) received product owner approval following physical Android device verification. All core messaging, contact discovery, authentication/OTP, subject collaboration (`Chat | Materials | Updates`), native binary attachment streaming, offline caching, and privacy/security controls are verified and operational on live production infrastructure.

---

## 2. Verification of Baseline State, Git Integrity & Live Production

| Check Item | Verified Result | Evidence |
| :--- | :---: | :--- |
| **Latest Functional Code Commit** | `PASS` | `5bbc72d3daa05fc3ba04ceebb7b9e19d6677ca3c` on `enhancement/chat-v2` (17 commits ahead of prior `origin/main`) |
| **GitHub Actions CI (#19 on `5bbc72d`)** | `PASS` | Run [`50643873075`](https://github.com/Dharanidharan0433/CampusChat/actions/runs/50643873075) — `completed` / `success` (`ubuntu-latest`, PostgreSQL 16 service, lint, typecheck, build, Vitest + Supertest integration) |
| **Local Pre-Push Regression (`5bbc72d`)** | `PASS` | `prisma validate` OK; `eslint` `0` errors; `typecheck` PASS (all 4 workspaces); `npm test` **53/53 passed** (`@mca/shared` 6/6, `@mca/api` 32/32, `@mca/web` 7/7, `@mca/mobile` 8/8); Playwright E2E **9/9 passed** (`3.0m`); `build:mobile` Android Hermes bundle exported (`4.8 MB`) |
| **Live Production Deployment (`Render`)** | `PASS` | `https://campuschat-app.onrender.com` serves V12 assets (`assets/index-CBE4O5Qu.js`, `assets/index-DrcsnRF3.css`), `/health` `200` (`849 ms`), `/` `200` (`304 ms`), `/chats` `200` (`262 ms`), unauthenticated `/api/v1/uploads/presign` & `/files/...` `401` |
| **EAS Android Preview APK (`2.2.3`)** | `PASS` | Build [`78697a96-4d8f-453a-8ce8-c62e9badfa27`](https://expo.dev/accounts/dharan0433s-team/projects/campuschat/builds/78697a96-4d8f-453a-8ce8-c62e9badfa27) — `FINISHED`, signed with Expo keystore `VqnTI2TRIt`, `EXPO_PUBLIC_API_URL=https://campuschat-app.onrender.com`, approved after physical Android testing |
| **Secrets & PII Hygiene Scan** | `PASS` | `.gitignore` excludes `.env*`, `apps/api/uploads/`, `uploads/`. `git ls-files` and full `git log --all --name-only` confirmed **zero** `.env`, `.jks`, `.keystore`, `google-services.json`, `.pem`, `.key`, or `.db` files tracked or committed. Secret pattern scan across `apps/`, `packages/`, `.github/`, `docs/`, `e2e/` returned `0` matches. `docs/screenshots/v11/` contains only synthetic E2E accounts. |

---

## 3. Dependency Security Advisories & Expo Compatibility Review

### 3.1 Production Dependency Audit (`npm audit --omit=dev` -> 9 advisories: 3 moderate, 6 high)

All production advisories were audited against actual runtime execution paths via `npm ls ws engine.io engine.io-client prisma @prisma/client --omit=dev` and `npm audit fix --dry-run`:

| Package & Advisory | Severity | Installed Path | Runtime Risk & Resolution Decision |
| :--- | :---: | :--- | :--- |
| **`ws@8.21.3`** (`GHSA-37g9-w4hg-h9qr`) | High | `@mca/mobile -> socket.io-client@4.8.4 -> engine.io-client@6.6.8 -> ws@8.21.3` | **Not exploitable at runtime.** Verified Express/Socket.IO server (`@mca/api -> socket.io@4.8.4 -> engine.io@6.6.13`) already runs patched **`ws@8.23.1`**. Client browsers and React Native Hermes use native `WebSocket`, never Node `ws`. Patching via `npm audit fix` alters `expo`/`metro` lockfile entries and is deferred to preserve the exact verified `v2.2.3` APK dependency tree without unnecessary rebuild. |
| **`deepmerge-ts`** (`GHSA-ggr8-5vv4-36mx`) & **`effect`** (`GHSA-7589-6fvf-x4pw`) | High | `@mca/api -> @prisma/client@6.19.3 -> prisma@6.19.3 -> @prisma/config` | **Not exposed to untrusted runtime traffic.** Used strictly by Prisma CLI tooling (`prisma generate` / `prisma migrate deploy`) during build/boot, never invoked in HTTP or Socket.IO request handlers. |
| **`minimatch`** (`GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`) | Moderate | `@mca/mobile -> expo@58.1.1 -> @expo/fingerprint` | **Build/CLI-only.** Used during EAS project fingerprinting, never shipped into Android Hermes JS or web runtime. Remediating requires `npm audit fix --force` downgrading `expo@58 -> expo@52` (breaking change), which was intentionally rejected. |

### 3.2 Full Workspace Audit (`npm audit` -> 12 advisories: 4 moderate, 6 high, 2 critical)

The additional `3` advisories (`@vitest/mocker` Moderate, `tinypool` Critical) belong strictly to dev/test runner `vitest@3.2.7`, never installed in production containers (`--omit=dev`) or shipped in web/Android bundles.

### 3.3 Expo Doctor Compatibility (`19/20` checks)

- `npx expo-doctor` passes **19 of 20 checks**.
- The single warning flags `9` upstream SDK 58 patch/minor updates (`expo 58.1.1 vs ~58.1.4`, `expo-router 58.0.34 vs ~58.1.1`, `expo-file-system 58.0.16 vs ~58.0.18`, `expo-notifications 58.1.11 vs ~58.1.12`, `expo-secure-store 58.0.3 vs ~58.0.4`, `expo-sqlite 58.0.18 vs ~58.0.19`, `expo-status-bar 58.0.5 vs ~58.0.6`, `react-native 0.88.1 vs 0.88.2`, `react-native-screens 4.30.1 vs ~4.31.0`).
- **Release decision:** Retained exact versions matching the physically verified `v2.2.3` (`versionCode: 7`) APK rather than altering native dependencies post-approval. Schedule `npx expo install --check` for the next planned `v2.2.4` maintenance cycle.

---

## 4. Infrastructure Architecture, Limitations & Free-Tier Behavior

| Component | Provider / Tier | Resource Limits & Operational Behavior |
| :--- | :--- | :--- |
| **Web, REST API & Socket.IO** | **Render Free** (`campuschat-app`) | `512 MB` RAM, shared CPU, `5 GB/mo` outbound bandwidth, **sleeps after ~15 minutes of inactivity**. First request after sleep incurs a **~40–60 s cold wake-up delay**. Both Web and Android clients implement automatic bounded retries on `502`/`503`/`504` (`GET` and idempotent upload `/presign` + `/finalize` steps). |
| **Database** | **Neon Free** (`campuschat-prod`) | PostgreSQL 17 with PgBouncer pooling (`DATABASE_URL`), free-tier `1 GB` storage and monthly compute-hour cap. Cold compute wake takes ~1–2 s. Direct unpooled URL is used only for out-of-band Prisma schema migrations if needed (`scripts/prisma-deploy.mjs`). |
| **Private Object Storage** | **Supabase Storage Free** (`campuschat-storage`) | Bucket `campuschat-private` (`Public = OFF`), `1 GB` storage, S3-compatible endpoint with `S3_FORCE_PATH_STYLE=true`. Clients upload directly to presigned S3 PUT URLs (with bounded retry and `/relay` firewall fallback); downloads proxy through `/api/v1/uploads/files/:key` to enforce live RBAC/block checks. |
| **Transactional Email OTP** | **Brevo Free** (`EMAIL_DRIVER=brevo`) | HTTPS API over port `443` (`300` emails/day cap). Single-sender verified email without a purchased custom domain may occasionally route OTPs to Gmail Promotions/Spam under strict DMARC rules. |
| **Android Builds & Push** | **Expo EAS Free** + **Firebase Spark** | `15` Android builds/month free allowance. `google-services.json` is wired via EAS Secret File (`GOOGLE_SERVICES_JSON`), while remote FCM Admin SDK push dispatch remains blocked by GCP org policy `iam.disableServiceAccountKeyCreation` on `dharanidharan0433-org` (in-app Socket.IO + local notifications remain active). |
| **Phone SMS OTP** | `SMS_DRIVER=disabled` | Deliberately disabled under the `₹0` constraint; email OTP is never treated as proof of phone ownership (`phoneVerifiedAt` remains `null` unless SMS-verified). |

---

## 5. Backup & Recovery Procedures

### 5.1 PostgreSQL Database (`Neon`)
- **Automated Point-in-Time / Branch Snapshots:** Neon retains branch history within the free tier window; always snapshot/branch in Neon Console before running destructive schema changes.
- **Manual Logical Backup (`pg_dump`):**
  ```bash
  # Using the Direct (non-pooler) Neon connection string from your secure vault
  pg_dump "$DIRECT_DATABASE_URL" --format=custom --no-owner --no-privileges -f campuschat_backup_$(date +%Y%m%d).dump
  ```
- **Restore Procedure:**
  ```bash
  pg_restore --clean --if-exists --no-owner --no-privileges -d "$TARGET_DIRECT_DATABASE_URL" campuschat_backup_YYYYMMDD.dump
  npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma
  ```

### 5.2 Private Object Storage (`Supabase Storage`)
- Attachments metadata (`storageKey`, `sha256Hash`, `mimeType`, `sizeBytes`, `uploaderId`) lives in PostgreSQL `Attachment` rows, while binary objects live in Supabase private bucket `campuschat-private`.
- For off-cloud backup, sync `s3://campuschat-private` periodically using any S3-compatible CLI (`rclone` / `aws s3 sync --endpoint-url ...` with read credentials) into encrypted cold storage. Never flip `Public bucket` to `ON`.

### 5.3 Secrets, Keystore & Environment Recovery
- Render environment variables (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `S3_*`, `BREVO_API_KEY`, `APP_ORIGIN`) must remain backed up in an offline password manager (never in Git).
- **Android Keystore (`VqnTI2TRIt`):** Stored securely on Expo EAS Build Credentials. Back up via `npx --prefix apps/mobile eas credentials --platform android` (`Download keystore`) so future APK/AAB updates keep the same app signature (`com.campuschat.mobile`).

---

## 6. Maintenance & Release Operations Runbook

1. **Routine Dependency & Security Maintenance**:
   - Run `npm audit --omit=dev` and `npx --prefix apps/mobile expo-doctor` monthly.
   - Apply non-breaking patch updates in a short branch, run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`, and `npm run build:mobile` before merging to `main`.
2. **Rotating Secrets (`JWT` / `Brevo` / `S3`)**:
   - Rotating `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` in Render immediately logs out active sessions cleanly without data loss.
   - Rotating `BREVO_API_KEY` or `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` requires updating Render env vars and triggering a service restart (no rebuild required).
3. **Deploying Code Changes**:
   - Merge tested PRs into `main` -> GitHub Actions `CI` runs against PostgreSQL -> Render auto-deploys `main` (`render.yaml` `buildCommand` + `startCommand` runs `prisma migrate deploy` automatically).
4. **Shipping Future Android Updates (`> 2.2.3`)**:
   - Increment `expo.version` and `expo.android.versionCode` in `apps/mobile/app.json`.
   - Ensure `EXPO_PUBLIC_API_URL=https://campuschat-app.onrender.com` in `apps/mobile/eas.json`.
   - Run `npx --prefix apps/mobile eas build -p android --profile preview` (APK) or `--profile production` (Play Store AAB).

---

## 7. Future Scalability Roadmap (Post-Free-Tier)

1. **Horizontal Scaling & WebSocket State**: Replace in-memory Socket.IO adapter, `activeSocketsByUser` presence map, and process-local `express-rate-limit` stores with **Redis** (`@socket.io/redis-adapter`, `rate-limit-redis`) before running `> 1` API instance.
2. **Object Download Egress Offload**: Replace Express proxy streaming (`/api/v1/uploads/files/:key`) with short-lived (`60 s`) presigned S3 `GetObjectCommand` redirects after DB RBAC verification to remove Render bandwidth bottlenecks.
3. **Email & Push Deliverability**: Purchase a custom domain with SPF/DKIM/DMARC records for Brevo transactional emails, and clear GCP `iam.disableServiceAccountKeyCreation` on `campuschat-mobile` to enable FCM V1 background push notifications.
4. **Always-On Compute & Bundle Splitting**: Upgrade Render from Free to Starter/Standard (`0 s` cold starts) and split large Web vendor chunks (`index-*.js` > 500 kB minified) via Vite `manualChunks` / dynamic route imports.
5. **SMS Verification**: Integrate a paid SMS OTP provider (e.g., Twilio/MSG91/Firebase Auth) when enabling verified phone-number onboarding (`SMS_DRIVER`).

---

## 8. Final Closure Transition Record (`enhancement/chat-v2` → `main` & Release `v2.2.3`)

- **Pre-Merge CI (`enhancement/chat-v2`):** CI Run [#20](https://github.com/Dharanidharan0433/CampusChat/actions/runs/50647315968) on commit `e1eef4b` (`README.md` + initial closure report) passed (`2m 36s`), and PR #1 check [`50649364816`](https://github.com/Dharanidharan0433/CampusChat/actions/runs/50649364816/job/156287206727?pr=1) passed (`1m`).
- **Pull Request Merge (`enhancement/chat-v2` → `main`):** [PR #1](https://github.com/Dharanidharan0433/CampusChat/pull/1) (`release: CampusChat v2.2.3 (V12)`) merged via **Create a merge commit** at `587ec895b21e88b4e4ecf9a3c6854eb47df7187d` (`587ec89`), preserving full commit history and keeping `enhancement/chat-v2` intact.
- **`main` Branch CI Verification:** CI Run [#22](https://github.com/Dharanidharan0433/CampusChat/actions/runs/50649694730) on `main` (`587ec89`) passed (`2m 19s`, job `verify` `1m 57s`).
- **GitHub Release (`v2.2.3`):** Published [`v2.2.3`](https://github.com/Dharanidharan0433/CampusChat/releases/tag/v2.2.3) targeting `main` (`587ec89`) with release notes, EAS build ID `78697a96-4d8f-453a-8ce8-c62e9badfa27`, and direct verified APK link (`https://expo.dev/artifacts/eas/l1aj0j3iSlDbv6FqwV1bsBhKWf2HsqBXcr0XfIsdGso.apk`). Note: local Chrome MCP `upload_file` workspace restriction prevented direct browser attachment of `campuschat-v2.2.3.apk` (`107,479,303` bytes) as a GitHub Release binary asset; the release edit tab supports manual drag-and-drop or `gh release upload` if an extra GitHub-hosted mirror asset is desired.
- **Render Production Branch Transition:** Blueprint `campuschat-prod` (`exs-dchv09jl550s73er6dqg`) and service `campuschat-app` (`srv-dchvb2s0916s73emdpag`) switched from `enhancement/chat-v2` to **`main`** with **Auto-Deploy** set to **`After CI Checks Pass`**. Live deploy [`dep-dck03hmgekts739hlcl0`](https://dashboard.render.com/web/srv-dchvb2s0916s73emdpag/deploys/dep-dck03hmgekts739hlcl0) succeeded (`2m 10s`) on `587ec89`, preserving all environment variables, Neon PostgreSQL data, and Supabase Storage.
- **Post-Transition Production Verification (`https://campuschat-app.onrender.com`):** Verified `/health` (`200`, `modern-chat-api`), SPA routes (`/`, `/chats`, `/subjects`, `/updates`, `/settings` -> `200`), built assets (`assets/index-CBE4O5Qu.js`, `assets/index-DrcsnRF3.css` -> `200`), Engine.IO v4 WebSocket upgrade handshake (`/socket.io/?EIO=4&transport=polling` -> `200`), and unauthorized rejection (`401`) on `/api/v1/conversations`, `/api/v1/subjects`, and `/api/v1/uploads/files/test.pdf`. Clean isolated Chrome verification confirmed `/`, `/login`, and `/chats` (redirects to `/login`) render cleanly with `/api/v1/auth/csrf` (`200`) and zero UI or JavaScript errors.
