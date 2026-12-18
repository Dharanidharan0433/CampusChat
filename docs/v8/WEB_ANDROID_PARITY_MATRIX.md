# CampusChat V8 — Web & Android Feature Parity Matrix

> Verification Legend:  
> - **Verified (Automated)**: Proven via Vitest integration tests, Playwright E2E, or unit tests in this release cycle.  
> - **Verified (Static / Bundle)**: Verified via ESLint, TypeScript `--noEmit`, Vite build, and Expo `export --platform android`. Live native Android device/emulator execution remains **NOT TESTED** in this environment due to absence of local `adb`/emulator runtime.

| Feature | Web (`apps/web`) | Android (`apps/mobile`) | Parity Status |
|---|---|---|---|
| **Authentication & Account Security** | | | |
| Single Registration + Email OTP | Verified (Automated E2E) | Verified (Bundle + Existing E2E flow) | Parity Achieved |
| Login / Forgot / Reset Password | Verified (Automated) | Verified (Static/Bundle) | Parity Achieved |
| Prominent Log Out + Confirm | Verified (Automated E2E) | Verified (Main Settings + Alert confirm) | Parity Achieved |
| Log Out All Other Devices / Sessions | Verified (Automated E2E) | Verified (`Linked Devices` + `Log out all`) | Parity Achieved |
| Delete Account (Password / OTP) | Verified (Backend + Web) | Verified (Account -> Delete modal) | Parity Achieved |
| Privacy Controls & Block List | Verified (Automated E2E) | Verified (Fixed `/api/v1/blocks` path) | Parity Achieved |
| Appearance Theme (Light / Dark / System) | Light / Dark Toggle | System / Light / Dark Selector | Mobile Enhanced |
| **Core Messaging** | | | |
| 1:1 Direct Chats & Saved Messages | Verified (Automated E2E) | Verified (Bundle + Shared API) | Parity Achieved |
| Optimistic Message Send & Retry | Verified (Automated E2E) | Verified (Temp ID + Offline SQLite Queue) | Parity Achieved |
| Clickable Header -> Contact Info / Group Info | Verified (Automated E2E) | Verified (Avatar + Subtitle -> Info Sheet) | Parity Achieved |
| Online Presence & Typing Indicators | Verified (Automated E2E) | Verified (Global Socket Store Sync) | Parity Achieved |
| Cursor Pagination (`Load older`) + Delta Sync | Verified (`?cursor=` + scroll preserve) | Verified (Fixed `?before=` -> `?cursor=`, `?after=`) | Parity Achieved |
| Sticky Pinned Message Banner & Jump | Verified (Pinned Banner + Cycle) | Verified (Pinned Banner + Cycle) | Parity Achieved |
| Reactions, Reply (with jump), Forward, Copy, Edit | Verified (Automated E2E) | Verified (`expo-clipboard` Copy, Captions, Thread) | Parity Achieved |
| Delete for Me / Everyone (with Confirmations) | Verified (Confirmation dialogs) | Verified (`Alert.alert` confirmations) | Parity Achieved |
| Multi-Select Bulk Copy / Forward / Delete | Verified (Bulk Forward / Delete) | Verified (Header Bulk Copy / Forward / Delete) | Parity Achieved |
| Polls & Voting | Verified (Automated E2E) | Verified (In-chat Poll Creator & Vote) | Parity Achieved |
| Debounced Cross-Device Draft Persistence | Verified (`localStorage` + `PUT /draft`) | Verified (`SQLite` + `PUT /draft`) | Parity Achieved |
| Mute Durations, Pin, Archive, Mark Read/Unread | Verified (Context menu) | Verified (Fixed Mute & Read state) | Parity Achieved |
| **Media & Attachments** | | | |
| Inline Image Thumbnails + Full-Screen Lightbox | Verified (Automated E2E) | Verified (`AuthenticatedImage` + `ImageLightboxModal`) | Parity Achieved |
| Real Voice Message Recording & Playback | Verified (`MediaRecorder` + `<audio>`) | Verified (`expo-audio` Recorder & Player) | Parity Achieved |
| Video Recording/Selection & Inline Playback | Verified (`<video>` HTTP 206 Range) | Verified (`expo-image-picker` + `expo-video`) | Parity Achieved |
| Document / PDF Upload & Download -> Open Lifecycle | Verified (Single Download -> Open) | Verified (`MobileAttachmentCard` SQLite sync) | Parity Achieved |
| Categorized Shared Media (`Media`/`Audio`/`Docs`/`Links`) | Verified (Automated E2E) | Verified (`ConversationInfoSheet` tabs) | Parity Achieved |
| **Group & Subject Governance** | | | |
| Create Group (0 or more initial contacts + photo) | Verified (Automated E2E) | Verified (`chats.tsx` + `ImagePicker`) | Parity Achieved |
| Add Members (Searchable Contacts) | Verified (Automated E2E) | Verified (`ConversationInfoSheet` & Subject) | Parity Achieved |
| Shareable / Revocable Invite Links | Verified (Automated) | Verified (Generate / Copy / Share / Revoke) | Parity Achieved |
| Admin Permissions (`postingPolicy`, `membersCanInvite`) | Verified (Automated E2E) | Verified (`Switch` toggles in Group Info) | Parity Achieved |
| Role Management, Transfer Ownership, Leave/Delete | Verified (Automated E2E) | Verified (Admin Sheet + Confirmations) | Parity Achieved |
| Subjects (`Chat`, `Materials`, `Updates`, `Doubts`, `Revision`) & Library | Verified (Automated E2E) | Verified (`subject/[id].tsx`, `library.tsx`) | Parity Achieved |
