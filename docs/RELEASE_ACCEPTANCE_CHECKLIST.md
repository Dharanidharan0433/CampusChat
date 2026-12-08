# CampusChat V6 — Release Acceptance Checklist

- **Target Release**: CampusChat V6 Final Consumer, Contacts & Study Library Release (`enhancement/chat-v2`)
- **Database Target Isolation**: Development (`modern_chat_v2`) and Automated Testing (`modern_chat_test`) strictly separated.

| Category | Check Item | Status | Evidence / Verification Source |
| :--- | :--- | :---: | :--- |
| **V6 Consumer Onboarding & Email OTP** | Unified 1-form signup (`Full Name`, `Email`, `Phone`, `Password`, `Confirm Password`, Terms) without developer jargon | ✅ Pass | `LandingPage.tsx`, `AuthPage.tsx`, `mobile/(auth)/register.tsx`, `App.test.tsx`, `e2e/app.spec.ts` |
| | 6-digit HMAC Email OTP verification, 5-attempt lockout, pending email change, unverified `/login` block (`401 EMAIL_NOT_VERIFIED`) | ✅ Pass | `auth.ts`, `AuthPage.tsx`, `mobile/(auth)/verify-email.tsx`, `api.test.ts`, `release-candidate.test.ts` |
| | Legacy passwordless Phone OTP upgrade + `SMS_DRIVER=console` production block | ✅ Pass | `auth.ts`, `sms.ts`, `release-candidate.test.ts` |
| **Private Contacts & Group Privacy** | Privacy-scoped `/users/search`, `Contact`, `ContactRequest`, `ContactInvite`, `groupInvitePolicy`, block checks | ✅ Pass | `contacts.ts`, `users.ts`, `conversations.ts`, `WorkspaceUtilityPages.tsx`, `mobile/app/contacts.tsx`, `release-candidate.test.ts` |
| **Messaging & Offline Interactions** | `Chats` (`All / Unread / Groups` + `Archived`), `Saved Messages`, Polls, Timestamps, Receipts, `Delete for Me/Everyone`, Clear/Delete Chat | ✅ Pass | `MessagesWorkspace.tsx`, `MessageArea.tsx`, `mobile/(tabs)/chats.tsx`, `chat/[id].tsx`, `e2e/release-candidate.spec.ts` |
| | Persistent drafts, offline queue auto-flush, Mobile failed Retry, `Message Info` `recipients`, `DELETE /pin`, `POST /bookmarks/:id` | ✅ Pass | `useAppStore.ts`, `offlineDb.ts`, `mobile/app/chat/[id].tsx`, `release-candidate.test.ts` |
| **Unified 7-State Attachments** | Strict `Download` -> `% + Cancel` -> `Open + Remove Download` (never simultaneous `Open + Download`), `attachment.id` sync across reload | ✅ Pass | `offlineFiles.ts`, `AttachmentCard.tsx`, `offlineDb.ts`, `MobileAttachmentCard.tsx`, `App.test.tsx`, `mobileClient.test.ts`, `e2e/app.spec.ts` |
| **Subjects & Personal Library** | 1-step Create Subject, single `#general` channel, 4 tabs (`Chat/Materials/Updates/Doubts`), `Subject Info`, `Updates` deadlines/Calendar sync | ✅ Pass | `communities.ts`, `announcements.ts`, `events.ts`, `SubjectsPage.tsx`, `mobile/app/subject/[id].tsx`, `e2e/app.spec.ts` |
| | Standalone Library (`PersonalFolder` cycle guard, Direct Upload, `PATCH /resources/:id` rename/move, `RevisionChecklist`, Flashcards) | ✅ Pass | `notes.ts`, `resources.ts`, `LibraryPage.tsx`, `mobile/(tabs)/library.tsx`, `release-candidate.test.ts`, `e2e/release-candidate.spec.ts` |
| **Settings Hub & Linked Devices** | 9-category Settings Hub, separate Cloud vs Device Downloads, `Session.lastUsedAt` + human device names (zero `Invalid Date`) | ✅ Pass | `sessionFormat.ts`, `ProfilePage.tsx`, `mobile/(tabs)/profile.tsx`, `App.test.tsx`, `release-candidate.test.ts`, `e2e/app.spec.ts` |
| **Security & Tenant Isolation** | 8-role governance matrix, private S3 download proxy, bootstrap expiry/replay protection, scoped search/library/presence | ✅ Pass | `api.test.ts`, `governance.test.ts`, `release-candidate.test.ts` |
| **Verification Gates** | Real ESLint execution (`npm run lint`) | ✅ Pass | `eslint.config.mjs` — `0` errors across all workspaces |
| | TypeScript 6.0.3 typecheck (`npm run typecheck`) | ✅ Pass | `@mca/shared`, `@mca/api`, `@mca/web`, `@mca/mobile` — exit `0` |
| | Production Web + API build (`npm run build`) | ✅ Pass | `tsc` + Vite bundle — exit `0` |
| | Android Hermes bundle export & EAS config (`npm run build:mobile`, `eas.json`) | ✅ Pass | `expo export --platform android` (**1440 modules**) + `apps/mobile/eas.json` |
| | Full Vitest unit & integration suite (`npm test`) | ✅ Pass | **31 / 31** tests (`shared` 5, `api` 17, `web` 6, `mobile` 3) |
| | Playwright Chromium E2E (`npm run test:e2e`) | ✅ Pass | **3 / 3** suites (`app.spec.ts` [1] + `release-candidate.spec.ts` [2]) |
| | Expo Doctor (`npx expo-doctor`) | ✅ Pass | **20 / 20** checks passed (`react@19.3.0` + `typescript@~6.0.3`) |
| | Production dependency audit (`npm audit --omit=dev`) | ⚠️ 11 Advisories | Transitive/CLI/Zod/`ws` items evaluated with compensating controls in `PRODUCT_QUALITY_AUDIT.md` |
| **External Prod Config Required** | SMS (`MSG91_*`/`TWILIO_*`), Email (`RESEND_*`/`SMTP_*`), private `S3_*`, FCM/Expo Push, `JWT_*` secrets | ⏳ Env Config | Real code paths & production console blocks verified; paid vendor keys not provisioned locally |
| **Native Android Hardware Runtime** | Emulator / physical Android device execution | ⏳ Deferred Host | Windows build host lacks Android SDK / `adb` / AVD |

## Verified Screenshots (V6 After-Change Captures)

- **Landing / Login / Register**: [after-landing.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-landing.png), [after-login.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-login.png), [after-register.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-register.png)
- **Chats, Polls & Contacts**: [after-chats.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-chats.png), [after-contacts.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-contacts.png)
- **Subjects & Personal Library**: [after-subjects.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-subjects.png), [after-library.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-library.png)
- **9-Category Settings & Linked Devices**: [after-profile.png](file:///d:/Modern-Chat-Application/docs/screenshots/after/after-profile.png)
- **Responsive Mobile & Multi-Role Captures**: [13-mobile-chats.png](file:///d:/Modern-Chat-Application/docs/screenshots/13-mobile-chats.png), [rc-admin-governance.png](file:///d:/Modern-Chat-Application/docs/screenshots/rc-admin-governance.png), [rc-faculty-subject.png](file:///d:/Modern-Chat-Application/docs/screenshots/rc-faculty-subject.png), [rc-student-workspace.png](file:///d:/Modern-Chat-Application/docs/screenshots/rc-student-workspace.png)
