# CampusChat — Android Release & Mobile Readiness Report

**Workspace:** `apps/mobile` (`@mca/mobile`)  
**Package Identity:** `com.campuschat.mobile` (`scheme: "campuschat"`, `version: "2.0.0"`, `versionCode: 1`)  
**Current Verification Status:** Bundler, TypeScript, Vitest, and Expo Doctor **PASS**; EAS project linked (`33beb129-7d1f-45dd-b7b4-1851b16648a0`), Firebase `google-services.json` (`campuschat-mobile`) attached via EAS Secret File (`GOOGLE_SERVICES_JSON`), `preview` `.apk` cloud build **IN PROGRESS** ([`0ccab514-a0c6-4497-bbcd-0ab27423fa97`](https://expo.dev/accounts/dharan0433s-team/projects/campuschat/builds/0ccab514-a0c6-4497-bbcd-0ab27423fa97)), and physical Android device testing remains `NOT TESTED`.

---

## 1. Configuration & Hardening Completed

1. **Removed Release `10.0.2.2` Fallback (`apps/mobile/app.json`, `apps/mobile/src/lib/api.ts`):**
   - Removed `"extra.apiUrl": "http://10.0.2.2:4000"` from `app.json` and gated emulator localhost fallback inside `api.ts` to non-production builds (`NODE_ENV !== 'production'`), preventing physical phones from pointing to Android emulator loopback.
2. **Fixed Cloudflare R2 Upload Authentication (`apps/mobile/src/lib/api.ts`):**
   - `uploadMobileFile` now attaches `Authorization: Bearer <token>` strictly when `presigned.driver === 'local'`, preventing S3/R2 `400 Bad Request` rejections and Bearer token leakage to third-party storage, and calls `POST /api/v1/uploads/:id/finalize` for R2 signature verification & SHA-256 hashing.
3. **Android Permissions & Versioning (`apps/mobile/app.json`):**
   - Added explicit `android.versionCode: 1` and declared `android.permissions`: `android.permission.READ_CONTACTS` and `android.permission.POST_NOTIFICATIONS`.
4. **Offline Account Cache Isolation (`apps/mobile/app/_layout.tsx`, `src/lib/offlineDb.ts`):**
   - Invoked `ensureAccountCacheIsolation(res.user.id)` on cold session restoration inside `BootstrapShell` in addition to `login`, `register`, and `verify-email`.
5. **Verified Pending-Email Correction Flow (`apps/mobile/app/(auth)/register.tsx`, `login.tsx`, `verify-email.tsx`):**
   - Passed signed `pendingToken` through router params so pending email corrections require proof of registration ownership.

---

## 2. Mobile Verification Status

| Check | Result | Notes |
| :--- | :---: | :--- |
| `@mca/mobile` `tsc --noEmit` | **PASS** | Zero TypeScript errors |
| `@mca/mobile` `vitest run` (`src/lib/mobileClient.test.ts`) | **PASS (`3/3`)** | Tests token rotation, offline file verification, & state cleanup |
| `npx --prefix apps/mobile expo-doctor` | **PASS (`20/20`)** | React 19 / TypeScript / Expo SDK dependencies valid |
| `npm run build:mobile` (`expo export --platform android`) | **PASS** | Bundles `1452` modules (`4 MB` Hermes `.hbc` + `45` assets) |
| **EAS APK Preview Build (`eas build -p android --profile preview`)** | **IN PROGRESS** | Queued on Expo EAS (`buildId: 0ccab514-a0c6-4497-bbcd-0ab27423fa97`), `EXPO_PUBLIC_API_URL=https://campuschat-app.onrender.com`, Keystore generated |
| **Push Notifications (`FCM V1`)** | **BLOCKED (Org Policy)** | `google-services.json` downloaded & uploaded to EAS (`GOOGLE_SERVICES_JSON`), FCM V1 API enabled on `campuschat-mobile`; Admin SDK private key creation blocked by GCP org policy `iam.disableServiceAccountKeyCreation` on `dharanidharan0433-org` |
| **Physical Android Device / Emulator Execution** | **NOT TESTED** | Awaiting APK download completion + physical Android phone / `adb` |

---

## 3. Exact Commands Once External Accounts Are Authenticated

```bash
cd apps/mobile
npx eas login
npx eas init
npx eas env:create --name EXPO_PUBLIC_API_URL --value https://<your-production-domain> --environment preview
npx eas credentials --platform android   # Upload FCM V1 key + verify keystore backup
npx eas build --platform android --profile preview
```

> Install the resulting `.apk` on at least one physical Android phone and verify login/OTP persistence, Web <-> Android real-time messaging, R2 attachment upload/download, airplane-mode offline PDF viewing, contact discovery permissions, and FCM background push notifications before public beta distribution.
