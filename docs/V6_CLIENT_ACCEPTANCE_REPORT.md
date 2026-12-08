# CampusChat V6 — Client Acceptance Report

- **Repository**: `d:\Modern-Chat-Application`
- **Branch**: `enhancement/chat-v2`
- **Databases**: Development DB `modern_chat_v2` (non-destructive migration `20261208140000_v6_contacts_groups_invites_reconcile` applied; existing accounts preserved; Lokesh's duplicate `appu` contact rows deduplicated cleanly) and isolated Test DB `modern_chat_test`.

---

## 1. Root Causes Diagnosed in Client Environment (`modern_chat_v2` & `.env`)

1. **Unverified Users Entering App Without Email OTP (e.g. `Appu` / `dharanidharan0433@gmail.com`)**:
   - `.env` had `NODE_ENV=development`, `EMAIL_DRIVER=console`, empty `RESEND_API_KEY` / `SMTP_*`, and `REQUIRE_EMAIL_VERIFICATION` unset.
   - `env.ts` defaulted `REQUIRE_EMAIL_VERIFICATION` to `env.NODE_ENV === 'production'`, silently turning OFF email verification in local development and issuing sessions to unverified registrations (`emailVerifiedAt = null`), while `email.ts` logged to console in non-test environments without reporting delivery failure.
   - **Resolution**: `REQUIRE_EMAIL_VERIFICATION` now defaults to `true` across dev/prod; non-test `EMAIL_DRIVER=console` or missing/failing provider throws `503 EMAIL_PROVIDER_UNAVAILABLE` / `EMAIL_DELIVERY_FAILED` and rolls back newly created unverified rows; `/login`, `/refresh`, `/me`, protected REST endpoints, Socket.IO, and Web/Mobile route guards enforce `isUserVerificationSatisfied(user)`; `/login` preserves existing valid unexpired OTPs.
2. **Saved Contacts Not Matching & Duplicate Contact Creation (e.g. `Lokesh` -> `appu`)**:
   - `modern_chat_v2` held 2 identical `Contact` rows for `Lokesh` (`displayName = 'appu'`, `phoneNumber = '+919025285956'`, `email = 'dharanidharan0433@gmail.com'`, `contactUserId = null`).
   - Root causes: (a) `routes/contacts.ts` used `if (phone) ... else if (email)`, skipping email lookup whenever `phoneVerifiedAt === null` or `phoneDiscoverable === false`; (b) PostgreSQL `@@unique([ownerId, contactUserId])` permitted multiple `NULL` rows; (c) no automatic reconciliation ran when targets verified email/phone or toggled phone discovery.
   - **Resolution**: Added [contactsReconcile.ts](file:///d:/Modern-Chat-Application/apps/api/src/services/contactsReconcile.ts), migration `20261208140000_v6_contacts_groups_invites_reconcile` (safe deduplication + `@@unique([ownerId, phoneNumber])` & `@@unique([ownerId, email])`), duplicate `409 CONTACT_DUPLICATE` API check, `"Not available"` UI copy, and live `contacts:updated` socket refresh + focus invalidation.
3. **Simplified Password Policy (`V6-DEF-13`)**:
   - Uniform 8–128 char minimum across `@mca/shared`, API, Web, and Mobile with optional uppercase/lowercase/digits/symbols, privacy-preserving local SHA-256 + optional 5-char SHA-1 k-Anonymity compromised check, field-level validation messages (zero generic `"Validation failed"`), strength indicator, and independent password/confirmation Show/Hide toggles.
4. **0-Member Group Creation, Invites, Ownership Transfer & Clean Subject Headers**:
   - Groups allow `0+` saved contacts, optional group photo uploads, shareable/revocable `GroupInvite` codes (`/join-by-code`), owner protection & transfer (`/transfer-ownership`), `/leave`, and `/destroy` on Web & Mobile.
   - Single-channel Subjects hide the redundant `#general` / `Filter subjects...` / `+ Channel` sidebar and surface visible header **Add Members** (searchable contact picker + isolated per-subject role selector without leaking `isVerifiedFaculty`), **Invite Link**, and **Subject Info**.
5. **Real Image Uploads for Profile / Group / Subject Photos**:
   - Replaced primary `Photo URL` inputs with image file upload/preview/remove controls (`<= 5 MB` JPG/PNG/WebP/GIF via `/api/v1/uploads/presign`), fixed `Avatar` URL resolution (`resolveFileUrl`), and updated `authorizeAttachmentRead` cleanly for active non-blocked avatars/icons (`401` unauthenticated).

---

## 2. Final Verification Results (Observed After Final Edit)

- **`npm run lint`**: ✅ Pass (`0` errors, `0` warnings)
- **`npm run typecheck`**: ✅ Pass (`@mca/shared`, `@mca/api`, `@mca/web`, `@mca/mobile` — `0` errors)
- **`npm run build`**: ✅ Pass (`@mca/shared`, `@mca/api`, `@mca/web` Vite build — `1727` modules)
- **`npm run build:mobile`**: ✅ Pass (`expo export --platform android` — `1452` modules)
- **`npm test`**: ✅ Pass (**35 / 35**: shared `5/5`, API `20/20`, web `7/7`, mobile `3/3`)
- **`npm run test:e2e`**: ✅ Pass (**4 / 4** Chromium E2E specs including 3-session `e2e/v6-mandatory.spec.ts` under `REQUIRE_EMAIL_VERIFICATION=true`, `27.8s`)
- **`npx --prefix apps/mobile expo-doctor`**: ✅ Pass (**20 / 20** checks)
- **`npm audit --omit=dev`**: ⚠️ `11` advisories (`3` moderate, `8` high in transitive tooling/client graph; documented in [V6_REGRESSION_TEST_REPORT.md](file:///d:/Modern-Chat-Application/docs/V6_REGRESSION_TEST_REPORT.md))

---

## 3. Environment Configuration Required for Live Manual Testing

Because non-test runtime now refuses `EMAIL_DRIVER=console` by design (never faking OTP delivery), set real mail provider credentials in `.env` before manually registering new accounts in local development:

- **Option A — Resend**:
  - `EMAIL_DRIVER=resend`
  - `RESEND_API_KEY=<your-resend-key>`
  - `EMAIL_FROM=<verified-sender@domain>`
- **Option B — SMTP (Gmail App Password / Mailtrap / institutional SMTP)**:
  - `EMAIL_DRIVER=smtp`
  - `SMTP_HOST=<smtp-host>`
  - `SMTP_PORT=587`
  - `SMTP_USER=<smtp-user>`
  - `SMTP_PASS=<smtp-password>`
  - `EMAIL_FROM=<sender-address>`

*(Note: Live Android device/emulator execution remains deferred until tested on an environment with Android Studio / SDK / `adb` or physical hardware running Expo Go / EAS build.)*
