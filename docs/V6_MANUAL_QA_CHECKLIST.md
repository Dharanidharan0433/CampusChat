# CampusChat V6 — Manual QA Checklist (Web + Android Physical Device / Expo Go)

Execute this smoke checklist against a staging/dev deployment (`REQUIRE_EMAIL_VERIFICATION=true` with SMTP/Resend credentials configured) and an Android device running Expo Go (`cd apps/mobile && npx expo start --lan`) or the EAS Preview APK (`eas build --platform android --profile preview`).

## 1. Consumer Onboarding & Email OTP Verification
- [ ] Open `/` — confirm `"Chat together. Study better."` headline, zero developer jargon (`JWT`, `bcrypt`, `CSRF`, `RBAC`), readable spacing, and working Light/Dark toggle.
- [ ] Open `/register` (Web & Android) — confirm a single unified signup form (`Full Name`, `Email Address`, `Phone Number` + country code, `Password`, `Confirm Password`, Terms checkbox) with no split tabs, no forced academic fields, and no username input.
- [ ] Submit valid details -> verify masked Email OTP screen opens (`60s` resend countdown, 6-digit code box, `Change email` action).
- [ ] Test fixing a typo via `Change email` -> confirm new code arrives at corrected email and old email is no longer pending.
- [ ] Confirm entering an incorrect code 5 times triggers lockout; entering valid 6-digit code activates session and enters `/chats`.
- [ ] Log out and verify Sign In with Email + Password (Show/Hide password toggle, Forgot Password, Back to Home).

## 2. Private Contacts & Scoped Messaging
- [ ] Open `Contacts` (Web `/contacts` header icon; Android Contacts tab/screen) — confirm zero global stranger directory leak when search is empty.
- [ ] On Android, tap `Sync Device Contacts` -> verify pre-permission explanation appears before native Contacts permission dialog; test both `Allow` (matched discoverable friends vs invite prompts) and `Deny` (graceful manual add fallback).
- [ ] Create a personal invite link and redeem from a second account; confirm mutual contact creation.
- [ ] Open `+ New Chat` -> test creating both a 1:1 chat and a Group chat (`participantIds`) on Web & Android.

## 3. Chats, Polls & Single-Action Attachment Lifecycle (`V6-DEF-01`)
- [ ] Test `All`, `Unread`, `Groups`, and `Archived` views in Chats plus `Saved Messages`.
- [ ] Send messages, verify `<time>` timestamp on every bubble, `Sent`/`Delivered`/`Read` ticks, live Polls, Reply, Edit, React, Delete for Me vs Delete for Everyone, Clear Chat, and Android offline Retry button.
- [ ] Upload a PDF in chat and download on recipient client:
  - [ ] Confirm transition: `Download` -> `% progress + Cancel` -> **`Open` + `Remove Download` ONLY** (never simultaneous `Open` and `Download`).
  - [ ] Navigate across `Subjects`, `DetailsDrawer`, `Library`, and reload browser / reopen Android screen -> verify downloaded state remains synced.
  - [ ] Click `Remove Download` -> confirm button reverts cleanly to `Download`.

## 4. Simplified Subjects (4 Tabs) & Reactive Doubts
- [ ] Click `Create Subject` -> enter Subject Name + optional description and submit in 1 step -> verify single `#general` channel and **Chat / Materials / Updates / Doubts** tabs.
- [ ] Open `Subject Info` -> verify Invite Code copy, member role controls, Join Approval toggle (`{ status: 'ACTIVE' | 'REMOVED' }` on Android), Transfer Ownership, Leave, and Delete.
- [ ] Publish an Update with category (`Assignment`/`Exam`/`Reminder`) + deadline -> test `Add to Calendar` reminder notification.
- [ ] Open a PDF in Materials -> tap `Ask Doubt on Page X` multiple times across different pages -> verify `Doubts` composer updates each time cleanly.

## 5. Standalone Personal Library
- [ ] Create a parent folder and subfolder in `Library`, upload a private PDF directly inside Library, rename it, and move it between folders.
- [ ] Create a personal note, check off a Revision Checklist item, complete a Flashcard review (`Easy`/`Repeat`), and manage `Downloads`.

## 6. 9-Category Settings Hub, Linked Devices & Account Switch (`V6-DEF-02`)
- [ ] Open `Profile / Settings` -> verify all 9 categories (`Edit Profile`, `Account`, `Privacy`, `Notifications`, `Chats`, `Storage & Data`, `Linked Devices`, `Appearance`, `Help & Support`).
- [ ] Open `Linked Devices` -> verify human-readable browser/device names, `Current Device`, `Active Now`, valid formatted dates (zero `Invalid Date`), and `Sign out` session revocation.
- [ ] Open `Storage & Data` -> verify separate Cloud Quota vs Offline Device Downloads cleanup.
- [ ] Open `Privacy` -> toggle `Who can add me to groups` (`Everyone` / `Contacts Only` / `Nobody`) and `Discoverable by Phone Number`.
- [ ] Test switching accounts in same-browser tabs -> verify zero stale sender/identity leaks.
