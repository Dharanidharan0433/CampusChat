# CampusChat — 8-Role Permission & Tenant Isolation Matrix

Verified against PostgreSQL (`modern_chat_test`) in `apps/api/tests/integration/governance.test.ts`, `apps/api/tests/integration/release-candidate.test.ts`, and `e2e/release-candidate.spec.ts`.

| Workflow / Endpoint | Platform Admin | Inst Admin (Own Inst) | Verified Faculty (Own Inst) | Student A (Enrolled) | Student B (Peer Group) | Unenrolled Student (Same Inst) | Student (Other Inst) | Unverified Faculty Applicant |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Provision Institution & Assign Inst Admins (`/governance/institutions`) | ✅ | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) |
| Manage Own Institution Depts/Terms (`/governance/institutions/:id/*`) | ✅ | ✅ | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) |
| View & Approve Own Inst Faculty Requests (`/governance/faculty-requests?institutionId=`) | ✅ | ✅ | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) |
| View Another Institution's Faculty Requests / Audit Logs | ✅ | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) |
| Create `OFFICIAL` Subject Workspace (`POST /communities`) | ✅ | ✅ | ✅ | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) |
| Create Student `PEER_STUDY` Hub (`POST /communities`) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Discover Public `OFFICIAL` Subject Metadata (Own Inst Only) | ✅ | ✅ | ✅ | ✅ | ✅ | Metadata Only (`channels: []`) | ❌ Hidden (403 join) | ✅ |
| Read Subject Chat / Materials / Announcements (`GET /conversations`, `/resources`, `/announcements`) | Subject Member Only | Subject Member Only | ✅ (Subject Owner) | ✅ (`ACTIVE` Member) | ✅ (`PEER_STUDY` Member) | ❌ (403) | ❌ (403) | ❌ (403 until enrolled) |
| Approve / Suspend Subject Enrollments (`PATCH /communities/:id/members/:userId/enrollment`) | Subject Scope | Subject Admin | ✅ (Subject Owner) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) |
| Publish Official Announcements & Resource Versions (`POST /announcements/subjects/:id`, `/resources/:id/versions`) | Subject Admin | Subject Admin | ✅ | ❌ (403; Reply Only) | ❌ | ❌ (403) | ❌ (403) | ❌ (403) |
| Add/Remove Group Participants (`POST/DELETE /conversations/:id/participants`) | Group Admin Only | Group Admin Only | Group Admin Only | ✅ (if Group Admin) | ❌ (403 if Member) | ❌ (403) | ❌ (403) | ❌ (403) |
| Read Private 1:1 DMs, Personal Notes, Library Items | Participant / Owner Only | ❌ (403) | ❌ (403) | Own Only | Own Only | ❌ (403) | ❌ (403) | ❌ (403) |
| Self-Escalate Role via Register or `PATCH /users/me` | N/A | Ignored / Blocked | Ignored / Blocked | Blocked | Blocked | Blocked | Blocked | Blocked (`STUDENT` until Admin approves) |
| View Security & Governance Audit Logs (`GET /governance/audit-logs`) | ✅ | ✅ (Own Inst) | Subject Admin | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) | ❌ (403) |
