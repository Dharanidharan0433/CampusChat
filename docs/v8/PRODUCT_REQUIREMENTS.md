# CampusChat V8 — Product Requirements

**Product:** CampusChat (`Connect. Collaborate. Learn.`)  
**Repository:** `Dharanidharan0433/CampusChat` (`enhancement/chat-v8`, deployed via `enhancement/chat-v2`)  
**Platforms:** Android Mobile Application (`apps/mobile`, primary consumer experience) & Responsive Web Application (`apps/web`)  
**Version Target:** Web + API V8 / Android `2.1.0` (`versionCode: 3`)  
**Infrastructure Budget:** ₹0 / $0 (Render Free, Neon Free PostgreSQL, Supabase Private S3 Storage, Brevo Free HTTPS Email API, Expo EAS Free)

---

## 1. Product Positioning & Priority Hierarchy

CampusChat is a consumer-first communication and collaborative learning platform. Any verified user can communicate privately, manage group chats, share voice notes/media/documents, and collaborate in study spaces without institutional adoption or administrative approval.

Development priorities established for V8:
1. Reliability, security, and low-latency responsiveness.
2. Complete consumer messaging functionality (WhatsApp/Telegram-grade expectations).
3. Native-quality Android UX and authentic CampusChat branding.
4. Web and Android feature parity.
5. Collaborative Subject Workspaces & Personal Library.

---

## 2. Core Navigation & Information Architecture

Both platforms expose four primary destinations:
1. **Chats** — 1:1 direct messages, group chats, Saved Messages, pinned/archived filters, search across conversations & messages, and quick New Chat / New Group creation.
2. **Subjects** — Solo Study workspaces, Peer Study groups, and Course/Club workspaces with `Chat`, `Materials`, `Updates`, `Doubts`, and `Revision`.
3. **Library** — Personal PDFs, folders, notes, bookmarks, flashcards, revision checklists, and offline downloads.
4. **Settings** (Mobile 4th tab renamed from Profile; Web Profile/Settings) — Grouped native settings (Account, Privacy & Safety, Notifications, Appearance Light/Dark/System, Storage & Offline Data, Linked Devices, Help/Legal) with prominent, confirmation-protected Log Out.

---

## 3. V8 Mandatory Capabilities

### 3.1 Authentication & Account Lifecycle
- Single registration form (Full Name, Email, Country-Coded Phone Number, Password `>= 8` chars, Terms acceptance).
- Mandatory 6-digit email OTP verification enforced across REST APIs (`requireVerifiedEmail`) and Socket.IO handshake.
- Email/password sign-in, forgot/reset password, OTP resend countdown & rate limits, Bearer JWT (`15m`) + rotating refresh tokens (`14d`) with family revocation, SecureStore persistence on Android, HTTP-only cookies + CSRF on Web.
- Confirmation-protected **Log Out**, **Log Out All Other Devices**, and **Delete Account** (password or OTP verified).

### 3.2 Native Messaging, Media & Groups
- Clickable chat/group headers opening dedicated **Contact Info** or **Group Info**.
- **Contact Info**: Avatar, online/last seen (respecting `showOnlineStatus`), Bio, privacy-safe phone/email, mute durations (`1h`, `8h`, `7d`, `Always`), in-chat search, Add/Remove Contact, Block/Unblock, Clear/Delete chat.
- **Group Info**: Group icon upload (`expo-image-picker`), inline edit name/description, prominent **Add Members** saved-contact picker, shareable & revocable Invite Links, Admin-only permissions (`postingPolicy: 'ALL_MEMBERS' | 'ADMINS_ONLY'`, `membersCanInvite`), member role management (`Promote`, `Dismiss`, `Remove`, `Transfer Ownership`), Exit Group & Owner Delete Group.
- **Media & Voice**:
  - Image thumbnails opening full-screen **Image Lightbox** (pinch/inspect + share).
  - Real **Voice Message recording & inline playback** (`expo-audio` on Android, `MediaRecorder` + `<audio>` on Web, HTTP `206 Range` + `inline` Content-Disposition proxy).
  - Inline **Video playback** (`expo-video` on Android, `<video>` on Web).
  - Single-button Download -> Open lifecycle for PDFs & documents.
  - Categorized **Shared Media (`Media`, `Audio`, `Docs`, `Links`)** across both platforms.
- **Message Actions**: Emoji reactions, Reply + quoted jump, Multi-message select (bulk Copy / Forward / Delete), real Copy (`expo-clipboard`), Edit, Delete for Me / Everyone with confirmations, Pin/Unpin + sticky Pinned banner, Bookmark toggle, Thread view, Message Info receipts, Report, and contextual Save to Study Library.

### 3.3 Latency & Offline Requirements
- Synchronous in-memory Bearer token cache (`authStorage.ts`) avoiding SecureStore bridge overhead per HTTP/Image request.
- Instant SQLite cached user & conversation hydration on cold wake (`loadCachedUser`, `loadCachedConversations`).
- Optimistic outbound message bubbles with temporary ID reconciliation (`clientTempId`) and offline queue retry.
- Per-attachment SQLite download progress listeners (`subscribeAttachmentState`) so progress updates never re-render unrelated cards.
- Backend query elimination of N+1 patterns on conversation list unread counts, delivery/read receipt loops, notifications dispatch, contact reconciliation, and library bookmark access checks.
