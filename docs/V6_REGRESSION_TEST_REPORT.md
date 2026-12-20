# CampusChat V6 — Regression & Verification Test Report

- **Repository**: `d:\Modern-Chat-Application`
- **Branch**: `enhancement/chat-v2`
- **Databases (Strictly Isolated)**:
  - Development database (`DATABASE_URL`): `modern_chat_v2` (migrations `20261208111500_v6_contacts_email_otp_library_settings` & `20261208140000_v6_contacts_groups_invites_reconcile` deployed cleanly; user accounts preserved and duplicate contact rows deduplicated safely).
  - Automated test database (`TEST_DATABASE_URL`): `modern_chat_test` (all Prisma migrations applied via `prisma migrate deploy`).

---

## 1. Automated Verification Summary

| Check | Command | Scope & Coverage | Result |
| :--- | :--- | :--- | :---: |
| **ESLint** | `npm run lint` | Workspace-wide ESLint 9 across `@mca/shared`, `@mca/api`, `@mca/web`, `@mca/mobile`, and `e2e/` | ✅ Pass (0 errors, 0 warnings) |
| **TypeScript** | `npm run typecheck` | `tsc --noEmit` across `@mca/shared`, `@mca/api`, `@mca/web`, `@mca/mobile` | ✅ Pass (0 errors) |
| **Web & API Builds** | `npm run build` | `@mca/shared` build, `@mca/api` build, `@mca/web` Vite build (1727 modules) | ✅ Pass |
| **Android Hermes Bundle** | `npm run build:mobile` | `expo export --platform android` (1452 modules) | ✅ Pass |
| **Shared Unit Tests** | `npm test --workspace=@mca/shared` | Schema, group/invite/ownership contracts & simplified password policy (`src/index.test.ts`: **5 / 5**) | ✅ Pass |
| **API Integration & Unit Tests** | `npm test --workspace=@mca/api` | `api.test.ts` (5), `release-candidate.test.ts` (10), `governance.test.ts` (1), `security.test.ts` (4) — **20 / 20** | ✅ Pass |
| **Web Component Tests** | `npm test --workspace=@mca/web` | `src/App.test.tsx`: Landing, Auth signup & simplified password policy (`V6-DEF-13`), SearchableSelect, MessageArea, `AttachmentCard` 7-state lifecycle (`V6-DEF-01`), `formatSessionLastActive` (`V6-DEF-02`) — **7 / 7** | ✅ Pass |
| **Mobile Unit Tests** | `npm test --workspace=@mca/mobile` | `src/lib/mobileClient.test.ts`: Bearer/refresh flow, socket typing state, `V6-DEF-01` offline `attachment.id` storage — **3 / 3** | ✅ Pass |
| **Playwright Chromium E2E** | `npm run test:e2e` | `e2e/v6-mandatory.spec.ts` (3-session mandatory OTP, contacts reconciliation/dedup, 0-member group + invite/transfer/leave/delete, clean Subject header + Add Members, avatar upload/auth, Library isolation) + `e2e/app.spec.ts` (1) + `e2e/release-candidate.spec.ts` (2) under `REQUIRE_EMAIL_VERIFICATION=true` — **4 / 4** (`27.8s`) | ✅ Pass |
| **Expo Doctor** | `npx --prefix apps/mobile expo-doctor` | SDK, React (`19.3.0`), TypeScript (`~6.0.3`), dependency & config checks | ✅ Pass (20 / 20) |
| **Prod Dependency Audit** | `npm audit --omit=dev` | Production dependency graph check without destructive force downgrades | ⚠️ 11 Advisories (3 moderate, 8 high; see Section 3) |

---

## 2. Mandatory Defect Fixes Verified in Final Regression Run

1. **Mandatory Email OTP & Fail-Closed Delivery (`apps/api/src/config/env.ts`, `lib/email.ts`, `middleware/auth.ts`, `routes/auth.ts`)**: `REQUIRE_EMAIL_VERIFICATION` now defaults to `true`; `EMAIL_DRIVER=console` is refused outside `NODE_ENV=test` with `503 EMAIL_PROVIDER_UNAVAILABLE` and rollback of unverified registrations; `/login`, `/refresh`, `/me`, REST routes, Socket.IO, Web `ProtectedRoute`, and Mobile layouts block unverified accounts cleanly while preserving active unexpired OTPs across login retries.
2. **Contact Discovery, Duplicate Prevention & Auto-Reconciliation (`services/contactsReconcile.ts`, `routes/contacts.ts`, `routes/users.ts`, migration `20261208140000`)**: Eliminated the `else if` skip when phone lookup failed; decoupled phone discovery (`phoneVerifiedAt != null && phoneDiscoverable`) from email verification; deduplicated legacy contact rows and enforced `@@unique([ownerId, phoneNumber])` + `@@unique([ownerId, email])`; added live reconciliation + `contacts:updated` socket invalidation + `"Not available"` UI wording.
3. **Simplified 8-Char Password Policy (`V6-DEF-13`)**: Minimum 8 chars without forced uppercase/digits/symbols, local + k-Anonymity compromised-password validation, strength meter, independent visibility toggles, and field-level Zod errors across all forms.
4. **0-Member Groups, Group Invites, Ownership Transfer & Clean Subject Headers**: Supports creating groups with 0+ members and optional photo uploads, shareable/revocable `GroupInvite` codes, owner protection/transfer/leave/delete, removal of redundant single-channel Subject sidebars, visible header **Add Members** contact picker, Subject member promotion isolated from global `isVerifiedFaculty`, and real image uploads for Profile/Group/Subject photos.

---

## 3. Dependency Audit & Scope Boundaries

- **`npm audit --omit=dev` (11 Advisories — 3 Moderate, 8 High)**:
  - `deepmerge-ts <8.0.0` (`GHSA-ggr8-5vv4-36mx`) and `effect <=3.22.0` (`GHSA-7589-6fvf-x4pw`) via `@prisma/config` ← `prisma` (Prisma CLI tooling only; not executed in Express request handlers).
  - `minimatch` (`GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`) via `@expo/fingerprint` ← `expo` (`npm audit fix --force` proposes downgrading to `expo@52.0.49` which breaks SDK compatibility).
  - `ws 8.0.0–8.22.2` (`GHSA-37g9-w4hg-h9qr`) via `engine.io-client` ← `socket.io-client` (`--force` proposes breaking downgrade to `socket.io-client@4.2.0`; Web/Mobile use browser/native WebSocket transport and server `socket.io` uses patched `ws`).
  - `zod <4.6.6` (`GHSA-mrhx-c7xc-m3w5`, mitigated by 1MB JSON body limit and strict `.max(...)` collection/string bounds on shared Zod schemas).
- **Native Android Execution Scope**: Host OS lacks Android Studio / Android SDK / `adb` / AVD emulator. Live runtime verification on physical Android hardware / emulator (`npx expo start` or EAS preview APK) remains deferred to a target Android device/emulator.

---

## 4. Captured Visual Artifacts (`docs/screenshots/after/`)

- [v6-contacts-reconciled.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/v6-contacts-reconciled.png)
- [v6-group-managed.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/v6-group-managed.png)
- [v6-subject-header-clean.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/v6-subject-header-clean.png)
- [v6-profile-photo-upload.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/v6-profile-photo-upload.png)
- [after-landing.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-landing.png)
- [after-login.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-login.png)
- [after-register.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-register.png)
- [after-chats.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-chats.png)
- [after-contacts.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-contacts.png)
- [after-subjects.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-subjects.png)
- [after-library.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-library.png)
- [after-profile.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-profile.png)
