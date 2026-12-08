# CampusChat — Messaging Feature & Deletion Semantics Matrix

Benchmark standard derived from WhatsApp, Telegram, Signal, and Google Drive. Every cell defines required backend persistence, Socket.IO propagation, authorization, and Web + Android parity target.

---

## 1. Conversation Management & Organization

| Feature | Competitor Pattern | Backend Persistence (`Conversation` / `ConversationParticipant`) | Authorization & Semantics |
| :--- | :--- | :--- | :--- |
| **Message Yourself ("Saved Messages")** | Telegram Saved Messages / Signal Note to Self | `Conversation.type = 'SELF'`, `directKey = "self:<userId>"` | Strictly single-participant private personal cloud thread; searchable & pin-ready. |
| **Pin / Unpin Chat** | WhatsApp (max 3) / Telegram | `ConversationParticipant.pinnedAt DateTime?` | Per-user only; max 5 pinned chats sorted above regular timeline. |
| **Archive / Unarchive Chat** | WhatsApp / Telegram | `ConversationParticipant.archivedAt DateTime?` | Per-user; hidden from `All` view, visible under `Archived` tab. |
| **Mute / Unmute Notifications** | WhatsApp timed mute | `ConversationParticipant.notificationsMuted Boolean` + `mutedUntil DateTime?` | Suppresses push & live unread badge alerts for muted duration (`8h`, `7d`, `Always`) without blocking message storage. |
| **Mark Read / Unread** | WhatsApp / Telegram | `ConversationParticipant.markedUnread Boolean` + `lastReadAt` / `lastReadMessageId` | Marking unread sets local visual badge without altering server read receipts; opening chat clears `markedUnread` + emits `READ` if enabled. |
| **Clear Chat History** | WhatsApp Clear Chat | `ConversationParticipant.clearedAt DateTime?` | Sets user-scoped `clearedAt = now()`. Only messages strictly newer than `clearedAt` are returned to that user; other participants untouched. |
| **Delete Chat (Local Hide)** | WhatsApp Delete Chat | `ConversationParticipant.deletedAt DateTime?` (+ sets `clearedAt`) | Hides conversation & prior messages for acting user only. Other members keep full history. Any newly arriving message clears `deletedAt` while still honoring `clearedAt`! |
| **Draft Persistence** | Telegram Cloud Drafts | Local storage + `ConversationParticipant.draftBody` / `draftUpdatedAt` | Switching conversations or refreshing preserves draft cleanly across tabs. |
| **Offline Queue & Auto-Flush** | WhatsApp / Signal | Local persisted queue (`localStorage` Web / SQLite Mobile) + `clientMessageId` idempotency | Messages queued offline display `Pending` state cleanly, auto-flush sequentially when socket reconnects, and retain `Retry` on server failure. |

---

## 2. Message-Level Actions

| Action | Backend Model / Endpoint | Authorization & Side Effects | UI Availability |
| :--- | :--- | :--- | :--- |
| **Reply (Quote) + Interactive Thread** | `Message.replyToId`, `GET /messages/:id/thread` + composer reply binding | Active conversation writer; reply snippet clickable to jump to quoted message; Thread drawer accepts live replies directly. | Web + Mobile |
| **Forward (Text + Attachments + Attribution)** | `POST /messages/:id/forward` (`targetConversationIds[]`) | Copies body AND authorized attachment references (cloning `Attachment` pointer metadata securely without leaking deleted messages or private raw keys), preserving `forwardedFromId`. | Web + Mobile |
| **Copy Text** | Client clipboard API (`navigator.clipboard` Web / `Clipboard` / native copy Mobile) | Available on non-deleted text messages (`Copy`). | Web + Mobile |
| **Edit Message** | `PATCH /messages/:id` (`editedAt`, `editedBadge`) | Sender only; blocked once deleted; emits `message:updated`. | Web + Mobile |
| **Delete for Me** | `MessageDeletion (messageId, userId)` via `DELETE /messages/:id?scope=me` | Any participant; hides message strictly for acting user (`message:hidden` for own user sessions only). | Web + Mobile |
| **Delete for Everyone** | `DELETE /messages/:id?scope=everyone` (`deletedAt`, `deletedById`) | Sender OR Group `ADMIN` OR Subject `OWNER/ADMIN/MODERATOR`; clears body & attachment display with `"This message was deleted"` tombstone; emits `message:deleted`. | Web + Mobile |
| **Reactions** | `POST /messages/:id/reactions` (`MessageReaction`) | Active conversation participant; quick emoji bar + full tap toggle. | Web + Mobile |
| **Multi-Message Selection** | Batch Delete for Me / Forward / Save to Library | Toolbar appears in header when `selectedMessageIds.length > 0`; honors permission per message on bulk ops. | Web + Mobile |
| **Star / Bookmark Message** | `POST /bookmarks/:messageId` | Any participant; surfaces in `Library -> Bookmarks`. | Web + Mobile |
| **Message Info (Receipt Details)** | `GET /messages/:id/info` | Sender or Admin; returns exact per-participant `deliveredAt` and `readAt` timestamps respecting recipient `readReceiptsEnabled` for DMs (group accountability always preserved). | Web + Mobile |
| **In-Chat Polls** | `Poll`, `PollOption`, `PollVote`, `Message.type = 'POLL'` | Writers in DM/Group/Subject channels; single or multiple-choice toggle, live vote bar update via Socket.IO `poll:updated`. | Web + Mobile |
| **Shared Media, Files & Links Drawer** | `GET /conversations/:id/shared-media` (`tab=media\|files\|links`) | Active participants only; shows photos, PDFs/docs (with live download state!), and extracted HTTP URLs without scrolling history. | Web + Mobile |
| **Voice Messages** | **Deferred for Native Audio** (`AUDIO` playback fallback if supported; native mic recording deferred) | `expo-av` / `expo-audio` is absent in current Expo 58 manifest & unverified on Android hardware; audio attachments can download/open natively, while native mic capture is cleanly deferred to post-hardware-verification rather than shipping untested Web-only capture. | Justification in `PRODUCT_REQUIREMENTS.md` |
