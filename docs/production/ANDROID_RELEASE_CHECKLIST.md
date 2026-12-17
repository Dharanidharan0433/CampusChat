# CampusChat V7 — Android Release & Physical Device Verification Checklist

**Workspace:** `apps/mobile` (`@mca/mobile`)  
**Stack:** React Native, Expo SDK (`58.x`), Expo Router, TypeScript, Socket.IO client, `expo-secure-store`, `expo-sqlite`, `expo-notifications`, `expo-file-system`, `react-native-webview`.  
**Current Verification Baseline:** `expo-doctor` (`20/20`), `@mca/mobile` TypeScript check, Vitest unit suite (`3/3`), and `expo export --platform android` JS/Hermes bundle (`4 MB`) succeed locally. **Native Android runtime on a physical device or emulator has NOT yet been executed in this V7 cycle.**

---

## 1. Audited Android Blockers & Configuration Gaps

| ID | Severity | File & Line | Evidence & Impact | Required Action |
| :--- | :--- | :--- | :--- | :--- |
| `AND-01` (`SEC-02`) | **P0 Critical** | `apps/mobile/src/lib/api.ts:170` | `uploadMobileFile` unconditionally sets `Authorization: Bearer <token>` on presigned `PUT` requests. Cloudflare R2 rejects presigned URLs that also include a `Bearer` header (`400 Bad Request`), breaking all Android file/image uploads in production. | Check `presigned.driver === 'local'` before setting `Authorization` header (matching `apps/web/src/lib/api.ts:139`). |
| `AND-02` | **P0 Critical** | `apps/mobile/app.json:31-33`; `src/lib/api.ts:10-13` | `app.json` sets `"extra": { "apiUrl": "http://10.0.2.2:4000" }`. If `EXPO_PUBLIC_API_URL` is omitted from `eas.json` / EAS secrets during an APK build, the Android app points to emulator localhost (`http://10.0.2.2:4000`) and fails completely on physical student phones! | Remove hardcoded emulator fallback from production builds and configure `EXPO_PUBLIC_API_URL=https://<your-prod-domain>` explicitly inside `eas.json` (`preview` & `production` profiles) or EAS Environment Variables. |
| `AND-03` | **P1 High** | `apps/mobile/app.json:14-30`; `src/lib/notifications.ts:35-38` | `app.json` omits `android.permissions`, `android.versionCode`, `android.googleServicesFile`, and `extra.eas.projectId`. Standalone Android APKs **cannot register FCM push tokens** without Firebase `google-services.json` and EAS `projectId`, and Android 13+ requires explicit `POST_NOTIFICATIONS` / `READ_CONTACTS` manifest alignment. | Run `eas init` (sets `extra.eas.projectId`), add Firebase `google-services.json` (`android.googleServicesFile`), upload FCM V1 Service Account JSON via `eas credentials`, configure `android.versionCode`, and declare `READ_CONTACTS` + `POST_NOTIFICATIONS` permissions with `expo-contacts` config plugin if needed. |
| `AND-04` (`SEC-06`) | **P1 High** | `apps/mobile/src/lib/offlineDb.ts:556-569` | `ensureAccountCacheIsolation(userId)` is defined and exported in `offlineDb.ts`, **but never called anywhere** across `apps/mobile/`. Switching accounts after session expiry leaves prior user's drafts, outbound queue, and offline PDFs exposed in SQLite/FileSystem. | Call `await ensureAccountCacheIsolation(user.id)` on auth bootstrap, login, and OTP verify; clear offline storage on logout / `SESSION_REVOKED`. |
| `AND-05` | **P1 High** | `apps/mobile/eas.json:1-29` | `preview` (`apk`) and `production` (`app-bundle`) profiles lack `env.EXPO_PUBLIC_API_URL` and Play Store auto-increment / keystore backup verification notes. | Pin `EXPO_PUBLIC_API_URL` per EAS build profile and back up Android keystore after first EAS build. |
| `AND-06` | **P2 Medium** | `apps/mobile/app/_layout.tsx` / in-app PDF viewer | Evaluate physical-device PDF rendering behavior (`WebView` vs native PDF viewer) on budget Android devices (WebView on Android may trigger external download prompts or fail rendering large PDFs unless streamed cleanly via local `FileSystem` URI or Google/Chromium PDF rendering limits). **Must be tested on real hardware!** | Verify inline PDF preview + page-number doubt flow on a physical Android 11–14 device (low-RAM device recommended). |

---

## 2. Release Signing & Build Checklist

- [ ] **Package Identity Verified:** `app.json` defines `android.package: "com.campuschat.mobile"` (`app.json:15`) and URL scheme `"campuschat"` (`app.json:5`). Confirm this unique reverse-DNS package ID before uploading to Google Play Console (cannot be changed after first Play release!).
- [ ] **Version Increment Strategy:** Add explicit numeric `"versionCode": 1` in `app.json` (`android` block) alongside `"version": "2.0.0"`, incrementing `"versionCode"` on every APK/AAB release.
- [ ] **Firebase & FCM V1 Provisioning (Push Notifications):**
  - [ ] Create Firebase project -> Register Android app with exact package `com.campuschat.mobile`.
  - [ ] Download `google-services.json`, store securely via EAS Secret File (`GOOGLE_SERVICES_JSON`), and reference in `app.json` (`android.googleServicesFile`).
  - [ ] Generate Firebase Service Account Private Key JSON -> Upload to Expo (`eas credentials --platform android` -> Push Notifications FCM V1).
- [ ] **EAS Project & Preview APK Generation:**
  - [ ] Authenticate CLI: `npx eas login`
  - [ ] Link project (writes `extra.eas.projectId`): `cd apps/mobile && npx eas init`
  - [ ] Set production/staging URL in EAS Env: `npx eas env:create --name EXPO_PUBLIC_API_URL --value https://campuschat.yourdomain.com --environment preview`
  - [ ] Build installable Android APK: `npx eas build --platform android --profile preview`
  - [ ] Back up Android upload keystore immediately after first build: `npx eas credentials --platform android` (export & store offline in password manager).
- [ ] **Google Play Production Track (Future Public Release):**
  - [ ] Switch `--profile production` (`buildType: "app-bundle"` `.aab`, already configured in `eas.json:20-24`).
  - [ ] Complete Google Play Data Safety form (declare email, phone number, contacts permission opt-in, attachments, notification tokens, crash/error logs).
  - [ ] Include privacy policy HTTPS URL (`https://yourdomain.com/privacy`) and in-app/web account deletion link (`DELETE /api/v1/users/me`).

---

## 3. Mandatory Physical-Device Verification Protocol (Before Inviting Beta Students)

Install the EAS `preview` `.apk` onto **at least two physical Android devices** (ideally one modern Android 13/14 and one budget Android 10–12 phone with `2–4 GB RAM`), pointed at the live Render staging URL:

1. **Cold Boot & API Connectivity:** Confirm app does NOT attempt `10.0.2.2:4000`; Verify HTTPS login, registration, and OTP verification against real Resend inbox.
2. **SecureStore Persistence:** Sign in -> Force-close app from Android Recents -> Reopen -> Confirm authenticated session restores without re-login (`authStorage.ts` + `/auth/refresh` rotation).
3. **Android-to-Web & Android-to-Android Messaging:** Send messages, replies, reactions, edits, deletes across Android Device A <-> Web Desktop <-> Android Device B -> Confirm real-time delivery, timestamps, online status, and unread badge updates.
4. **Cloudflare R2 Upload & Download Lifecycle (`AND-01` Verification):**
   - Upload an image and a PDF from Android (`DocumentPicker` / `ImagePicker`) -> Verify HTTP 200 to R2 and renderable on Web!
   - Download study PDF -> Turn **Airplane Mode ON** -> Reopen PDF -> Confirm it opens offline and shows `Open` (not `Download`).
   - Delete local download -> Confirm `Download` button returns while server copy stays intact.
5. **Contacts Permission Flow:** Tap New Chat -> Trigger contact discovery -> Confirm runtime rationale prompt + Android system permission dialog -> Verify graceful fallback if user taps **Deny**.
6. **Account Switching Isolation (`AND-04` Verification):** Switch from User A to User B -> Verify User A's offline PDFs, drafts, and queued messages are completely inaccessible in User B's Library/Chats.
7. **Background Push Notifications (`AND-03` Verification):** Put Android Device B in background / screen-off -> Send DM and subject announcement from Device A -> Confirm FCM push banner arrives on lock screen (test with `notificationPreviews = false` privacy toggle enabled too!).
8. **Keyboard & Navigation Ergonomics:** Check Android soft keyboard does not obscure chat composer (`KeyboardAvoidingView`), back gesture/hardware back button does not exit unexpected screens, and touch targets are >= 48dp.
