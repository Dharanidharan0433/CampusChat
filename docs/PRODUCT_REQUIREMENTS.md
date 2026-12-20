# CampusChat — Consumer-First Product Requirements & Architecture Specification (V6)

**Tagline**: Connect. Collaborate. Learn.  
**Product Direction**: Consumer-first personal messaging, privacy-scoped contact discovery, collaborative subject workspaces, unified single-action attachment management, and a standalone Personal Library — built for Android and Web without institutional barriers or developer jargon.

---

## 1. Core Architectural Principles

1. **Zero Institutional Gatekeeping**: Any registered user can add contacts privately, start 1:1/group chats, create Solo or Collaborative Subject hubs, invite classmates, upload study materials, publish updates, resolve doubts, and organize their Personal Library without waiting for administrator approval. Optional institutions and Verified Faculty badges remain distinct higher-trust credentials.
2. **Simple Consumer Signup & Verified Email OTP Ownership (`/api/v1/auth/*`)**:
   - **Unified Single Signup Form**: `Full Name`, `Email Address`, `Phone Number` + country code, `Password`, `Confirm Password`, and legal consent. Auto-generates unique handles behind the scenes without exposing username inputs or developer copy (`JWT`, `bcrypt`, `CSRF`, `RBAC`).
   - **6-Digit Email OTP Activation**: Stores HMAC-SHA256 hashed 6-digit OTP challenges in `OtpChallenge` (`CHANNEL='EMAIL'`), enforces 5-attempt lockout, resend cooldown (`60s`), masked-email display, pending typo email correction (`/auth/email/change-pending`), unverified login blocking (`401 EMAIL_NOT_VERIFIED` when `REQUIRE_EMAIL_VERIFICATION=true`), and seamless Email+Password login (with legacy phone-only upgrade support via `/auth/credentials/set`).
3. **Privacy-Scoped Contacts & Invites (`Contact`, `ContactRequest`, `ContactInvite`)**:
   - Replaces unrestricted global directory search (`PeoplePage`) with private contacts management, phone-discoverable privacy controls (`phoneDiscoverable`), `groupInvitePolicy` (`EVERYONE` / `CONTACTS_ONLY` / `NOBODY`), mutual invitation codes/links, permission-explained Android contact sync (`expo-contacts`), and block checks across both DMs and Groups.
4. **Unified 7-State Attachment Lifecycle (`attachment.id` Keyed)**:
   - Deterministic state machine across Chats, Subject Materials, Details Drawer, PDF Reader, and Library (`AttachmentCard` on Web, `MobileAttachmentCard` on Android): `Remote (Download)` → `Downloading (% + Cancel)` → `Downloaded (Open + Remove Download only)` → `Failed (Retry)` → `Removed`. Never renders duplicate `Open` + `Download` buttons simultaneously.
   - Zero public object-storage bypass: every file download flows through `/api/v1/uploads/files/:storageKey` (streaming private S3 objects or local storage) or time-limited HMAC signed URLs verifying session validity, non-suspension, and active membership.
5. **Truthful Deletion & Privacy Semantics**:
   - `Clear Chat` (`clearedAt`), `Delete Chat` (`deletedAt` + auto-reopen on peer reply), `Delete for Me` (`MessageDeletion`), and `Delete for Everyone` (`deletedAt`/`deletedById` with sender/admin rules).
6. **Simplified 4-Tab Subjects & Standalone Personal Library**:
   - Creating a Subject starts with 1 primary `#general` conversation (legacy channels collapsed if present) and 4 clean tabs (`Chat`, `Materials`, `Updates`, `Doubts`) plus `Subject Info`.
   - Personal Library (`PersonalFolder`, `StudyResource`, `PersonalNote`, `KnowledgeCard`, `Flashcard`, `RevisionChecklist`) supports nested folders, direct uploads, rename/move, offline downloads, and spaced-repetition flashcards independently of any subject.
7. **9-Category Settings Hub & Valid Device History**:
   - Categories (`Edit Profile`, `Account`, `Privacy`, `Notifications`, `Chats`, `Storage & Data`, `Linked Devices`, `Appearance`, `Help & Support`), separated Cloud Storage Quota vs Offline Device Cache controls, and `Session.lastUsedAt` timestamps formatted cleanly without `Invalid Date`.

---

## 2. External Service Prerequisites & Excluded Scope

- **Transactional Email & SMS Providers**: Production environments block console drivers (`EMAIL_DRIVER=console`, `SMS_DRIVER=console`) and require `RESEND_API_KEY` / `SMTP_*` and optionally `MSG91_*` / `TWILIO_*` / `SMS_WEBHOOK_URL` / Firebase Auth config.
- **Native Android Hardware Runtime**: The current Windows workspace validates Android via TypeScript (`tsc --noEmit`), Vitest (`mobileClient.test.ts`), `npx expo-doctor` (`20/20`), and Hermes production bundle export (`expo export --platform android`, `1440` modules). Runtime smoke testing on physical Android hardware / AVD requires Android SDK or EAS preview APK (`apps/mobile/eas.json`).
- **Voice Messages**: Native microphone capture is deferred from this release because native audio recording packages are absent from the Expo SDK 58 manifest and cannot be verified on physical Android hardware in this environment; standard audio file uploads/attachments remain supported through the unified attachment lifecycle.
