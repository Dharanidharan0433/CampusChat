# CampusChat — Workspace & Multi-Tenant Permission Matrix

Benchmarked against WhatsApp Groups, Telegram Groups, Discord Communities, Microsoft Teams, and Google Classroom.

---

## 1. Consumer-First Workspace Creation Principle

Any authenticated user can create a **Personal Study Workspace** (solo revision/notes/files) or **Collaborative Subject Workspace** (shared study group, course community, club, or project) **with zero institutional admin approval**.

- **`PEER_STUDY` / Consumer Workspaces**: Created by any user. Scoped roles (`OWNER`, `ADMIN`, `MODERATOR`, `MEMBER`) belong strictly to that workspace. Faculty members can be invited and promoted to workspace `ADMIN`/`MODERATOR` directly without institutional sign-off — clearly labeled `Workspace Admin`, **never** falsely labeled `Institutionally Verified Faculty` unless they earned an approved `InstitutionMembership` verification.
- **`OFFICIAL` Institutional Workspaces**: Optional higher-trust tier reserved for Verified Faculty / Institution Admins inside an organization (`Institution`).

---

## 2. Scoped Workspace Role Matrix

| Action / Capability | Owner | Admin | Moderator | Member | Non-Member |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Read Public Workspace Overview / Join Code Metadata | ✅ | ✅ | ✅ | ✅ | ✅ (if `PUBLIC`) |
| Read Subject Chats, Channels, Announcements, Materials, Doubts | ✅ | ✅ | ✅ | ✅ (`ACTIVE`) | ❌ (`403`) |
| Configure Workspace Policy (`postingPolicy`, `allowStudentResources`, `requireResourceApproval`, `requiresApprovalToJoin`) | ✅ | ✅ | ❌ (`403`) | ❌ (`403`) | ❌ (`403`) |
| Create / Edit / Delete Channels & Syllabus Units | ✅ | ✅ | ❌ (Units ✅) | ❌ (`403`) | ❌ (`403`) |
| Create / Revoke / Configure Invite Links (Expiry & Max Uses) + QR | ✅ | ✅ | ❌ (`403`) | ⚙️ Optional (`membersCanInvite`) | ❌ (`403`) |
| View & Approve / Reject Pending Join Requests (`PENDING -> ACTIVE`) | ✅ | ✅ | ❌ (`403`) | ❌ (`403`) | ❌ (`403`) |
| Promote / Demote `ADMIN` <-> `MODERATOR` <-> `MEMBER` | ✅ | ⚙️ (`Mod <-> Member`) | ❌ (`403`) | ❌ (`403`) | ❌ (`403`) |
| Transfer Workspace Ownership (`OWNER` -> `ADMIN/MEMBER`) | ✅ (Owner only) | ❌ (`403`) | ❌ (`403`) | ❌ (`403`) | ❌ (`403`) |
| Delete Entire Workspace | ✅ (Owner only) | ❌ (`403`) | ❌ (`403`) | ❌ (`403`) | ❌ (`403`) |
| Leave Workspace | ⚠️ Must transfer ownership first (or delete if sole member) | ✅ | ✅ | ✅ | N/A |
| Moderate / Delete Any Message or Mute Member (`60m`–`24h`) | ✅ | ✅ | ✅ | ❌ (`403`) | ❌ (`403`) |
| Moderate Pending Resources (`Approve` / `Reject`) | ✅ | ✅ | ✅ | ❌ (`403`) | ❌ (`403`) |
| Upload Study Materials | ✅ | ✅ | ✅ | ⚙️ When `allowStudentResources=true` (auto `PENDING` if `requireResourceApproval=true`) | ❌ (`403`) |
| Publish Official Announcements (`Updates` tab) | ✅ | ✅ | ❌ (`403`) | ❌ (Reply if allowed) | ❌ (`403`) |
| Accept Doubt Answers / Promote Verified Solution | ✅ | ✅ | ✅ | ⚙️ Author of Question (`Accept` own question) | ❌ (`403`) |

---

## 3. Private Group Chat Roles (`Conversation.type === 'GROUP'`)

| Action | Group Admin | Group Member | Non-Participant |
| :--- | :---: | :---: | :---: |
| Send / Reply / React / Poll / Star / Copy / Forward | ✅ | ✅ | ❌ (`403`) |
| Pin / Unpin Message in Group | ✅ | ✅ | ❌ (`403`) |
| Edit / Delete Group Title & Description (`PATCH /conversations/:id`) | ✅ | ❌ (`403`) | ❌ (`403`) |
| Add / Remove Group Participants | ✅ | ❌ (`403`) | ❌ (`403`) |
| Promote / Demote Group `ADMIN` (`PATCH /conversations/:id/participants/:userId`) | ✅ | ❌ (`403`) | ❌ (`403`) |
| Delete Others' Messages for Moderation (`scope=everyone`) | ✅ | ❌ (`403`) | ❌ (`403`) |
| Leave Group / Local Clear Chat / Local Delete Chat | ✅ | ✅ | ❌ (`403`) |
