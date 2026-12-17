# CampusChat — Functional Verification Matrix

Verification executed on branch `enhancement/chat-v2` against isolated PostgreSQL (`modern_chat_test`), Vitest + Supertest (`35` tests), and Playwright Chromium (`4` multi-context/multi-session E2E suites) plus live `.env` SMTP verification.

**Status Legend:** `PASS` | `FAIL` | `NOT TESTED` | `BLOCKED` | `IN PROGRESS`

---

## 1. Feature & Workflow Verification Table

| Domain | Feature / Workflow | Web / API Status | Mobile Android Status | Verification Evidence |
| :--- | :--- | :---: | :---: | :--- |
| **Auth & Accounts** | Unified single-form registration & min-8 password policy | **PASS** | **PASS** *(code + TS; runtime `NOT TESTED`)* | `v5_v6.test.ts`, `App.test.tsx`, `e2e/app.spec.ts` |
| **Auth & Accounts** | Mandatory 6-digit email OTP verification gate (REST + Socket.IO) | **PASS** | **NOT TESTED** *(native runtime)* | `e2e/v6-mandatory.spec.ts`, `release-candidate.test.ts` (`EMAIL_NOT_VERIFIED` 401/403) |
| **Auth & Accounts** | Pending-email update + anti-hijack ownership check (`SEC-04`) | **PASS** | **NOT TESTED** *(native runtime)* | `release-candidate.test.ts` (`401` unauth blocked, `200` with `pendingToken`) |
| **Auth & Accounts** | Live transactional email delivery (`Brevo HTTPS :443` `EMAIL_DRIVER=brevo`) | **PASS** | **IN PROGRESS** *(same live API)* | Brevo Free (`dharanidharan0433@gmail.com` Verified); 3 live signup OTPs delivered to Gmail Primary Inbox in ~10–20s (`smokea`, `smokeb`, `s3live`) |
| **Auth & Accounts** | Login, logout, 15m JWT + rotating refresh & reuse revocation | **PASS** | **PASS** *(unit mock `mobileClient.test.ts`)* | `integration/api.test.ts`, `e2e/release-candidate.spec.ts` |
| **Auth & Accounts** | Multi-device sessions, session revocation & valid timestamps | **PASS** | **NOT TESTED** *(native runtime)* | `e2e/release-candidate.spec.ts`, `integration/api.test.ts` |
| **Auth & Accounts** | Password reset, profile editing, avatar upload, account deletion | **PASS** *(local storage)* | **NOT TESTED** *(native runtime)* | `integration/api.test.ts`, `e2e/v6-mandatory.spec.ts` |
| **Messaging** | Private New Chat from contacts, 1:1 messaging, real-time WS delivery | **PASS** | **NOT TESTED** *(native runtime)* | `e2e/app.spec.ts`, `e2e/release-candidate.spec.ts` |
| **Messaging** | Sent / delivered / read receipts, typing, presence, timestamps, unread counts | **PASS** | **NOT TESTED** *(native runtime)* | `e2e/release-candidate.spec.ts`, `integration/api.test.ts` |
| **Messaging** | Reply, forward, copy, edit, delete for me / everyone, search | **PASS** | **NOT TESTED** *(native runtime)* | `v5_v6.test.ts`, `e2e/app.spec.ts` |
| **Messaging** | Pin, mute, archive, mark unread, saved messages, polls, reconnect | **PASS** | **NOT TESTED** *(native runtime)* | `e2e/release-candidate.spec.ts`, `v5_v6.test.ts` |
| **Group Chats** | Create 0-member/multi-member group, add/remove, invite links, roles, ownership transfer, leave/delete | **PASS** | **NOT TESTED** *(native runtime)* | `e2e/v6-mandatory.spec.ts`, `e2e/release-candidate.spec.ts` |
| **Files & Media** | Presigned upload, magic-byte validation, download/open single state, storage quota | **PASS** *(Supabase S3)* | **IN PROGRESS** *(APK built, untested)* | Live `s3live`: `presign` `201` -> direct S3 `PUT` `200` -> `/finalize` SHA-256 match -> download `200` -> unauth `401` -> delete cleanup |
| **Contacts & Privacy** | E.164 normalization, deduplication, contact matching/reconciliation, blocklist, DM privacy | **PASS** | **NOT TESTED** *(Android contacts permission)* | `e2e/v6-mandatory.spec.ts`, `v5_v6.test.ts` |
| **Academic Collab** | User-created 4-tab Subjects (`Chat`/`Materials`/`Updates`/`Doubts`), units, announcements, knowledge cards, Personal Library | **PASS** | **NOT TESTED** *(native runtime)* | `e2e/app.spec.ts`, `e2e/v6-mandatory.spec.ts`, `governance.test.ts` |
| **Notifications** | In-app notifications, Socket push, unread counts, mute rules, isolated across account switch | **PASS** | **BLOCKED** *(FCM V1 key)* | Live & E2E in-app/Socket PASS; `google-services.json` attached to EAS APK `0ccab514`, server Admin SDK key blocked by GCP org policy `iam.disableServiceAccountKeyCreation` |
| **Public Cloud Ops** | Public HTTPS deployment (`Render Free` + `Neon Free` + `Supabase Free S3`) | **PASS** | **IN PROGRESS** *(APK build)* | `https://campuschat-app.onrender.com/health` `200 OK`; `7` Neon migrations applied; EAS APK [`0ccab514`](https://expo.dev/accounts/dharan0433s-team/projects/campuschat/builds/0ccab514-a0c6-4497-bbcd-0ab27423fa97) building |

---

## 2. Playwright E2E Multi-Account Scenarios Executed (`e2e/*.spec.ts`)

1. **`e2e/app.spec.ts`**: Consumer landing page (zero dev jargon), invalid login error check, single V6 signup (optional char classes, independent visibility toggles, field-level errors), Email OTP flow, Private Contacts, Saved Messages, Groups filter, unified single-state attachment lifecycle (`Download` -> `Open` -> `Remove Download`), 4-tab Subject (`Chat`/`Materials`/`Updates`/`Doubts`), standalone Personal Library, 9-category Settings without `Invalid Date`, and mobile responsive viewport check.
2. **`e2e/v6-mandatory.spec.ts`** *(3 isolated Chromium browser contexts)*: Enforces email OTP block across routes/API, contact matching (`Not available` vs `Start Chat`), duplicate prevention & auto-reconciliation, 0-member group creation, Subject header `Add Members`, student -> faculty role isolation, avatar upload authorization, and Personal Library isolation.
3. **`e2e/release-candidate.spec.ts`** *(2 scenarios, Admin / Faculty / Student multi-context)*: Live bidirectional messaging, individual timestamps, notifications, offline reconnect queue, same-browser cross-tab account switching isolation, group member add/remove, valid Linked Devices timestamps, Admin -> Faculty -> Student governance, Polls, Library folders, and Settings.
