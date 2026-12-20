# CampusChat — Known Limitations & Deferred Scope

## 1. Remaining Operational & Mobile Gaps
- **Physical Android Hardware Runtime (`NOT TESTED`):** `@mca/mobile` passed `expo-doctor` (`20/20`), TypeScript, Vitest (`3/3`), and Android Hermes export (`4 MB`), and EAS cloud preview APK build [`0ccab514-a0c6-4497-bbcd-0ab27423fa97`](https://expo.dev/accounts/dharan0433s-team/projects/campuschat/builds/0ccab514-a0c6-4497-bbcd-0ab27423fa97) is configured against `https://campuschat-app.onrender.com`. Real physical-device runtime (PDF viewer WebView behavior, `READ_CONTACTS` permissions, offline downloads, and keyboard ergonomics) remains untested until the APK finishes building and is installed on Android hardware.
- **FCM V1 Server Push Credentials (`BLOCKED` by GCP Org Policy):** `google-services.json` from Firebase Spark project `campuschat-mobile` (`com.campuschat.mobile`) is attached via EAS Secret File (`GOOGLE_SERVICES_JSON`), **but** generating an Admin SDK private key for Expo's push servers failed with GCP org policy error `iam.disableServiceAccountKeyCreation` on `dharanidharan0433-org`. Disable/override that org policy in Google Cloud Console (`IAM & Admin -> Organization Policies`) before uploading the Service Account JSON via `npx eas credentials --platform android`.
- **Render Free Idle Sleep & Brevo Single-Sender Cap:** Render Free (`512 MB RAM`, `5 GB/mo` egress) sleeps after 15 minutes of inactivity (~45–60s cold wake), and Brevo Free allows 300 emails/day without custom domain SPF/DKIM alignment.

## 2. Architectural & Scaling Trade-offs
- **Single-Instance In-Memory State (`apps/api/src/app.ts`, `socket/index.ts`, `presence.ts`):** Rate limiters, Socket.IO room adapters, and `activeSocketsByUser` use process-local memory. Works safely on single-instance Render Free, **but horizontal scaling (`>1` instance) requires Redis** (`@socket.io/redis-adapter`, `rate-limit-redis`, Redis presence map).
- **Render Bandwidth on File Downloads (`uploads.ts:323`):** Serving Supabase S3 files via Express `/api/v1/uploads/files/:storageKey` enforces dynamic DB RBAC cleanly, while counting file egress toward Render Free's `5 GB/mo` quota. Pre-public optimization: replace proxy streaming with authorized `60s` presigned S3 `GetObjectCommand` redirects.
- **Large Web Initial JS Chunk (`835.21 kB` minified):** Vite builds cleanly with zero errors, emitting one chunk exceeding `500 kB` (`217.24 kB` gzip). Route-level `React.lazy` splitting is recommended post-beta for low-end mobile browsers.

## 3. Dependency Advisories Deferred Intentionally
- **`zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5` High — Runtime Mitigated):** Upstream fix requires breaking major upgrade `zod@4.6.7`. Mitigated at runtime by `express.json({ limit: '1mb' })` (`apps/api/src/app.ts:78`), strict `.max()` array caps across Zod schemas, and REST/Socket rate limiters.
- **`ws@8.21.3` (`GHSA-37g9-w4hg-h9qr` High — Not Exploitable in Prod):** Verified via `npm ls ws engine.io-client --omit=dev` that Node Express/Socket.IO server ALREADY runs patched **`ws@8.23.1`**; `8.21.3` sits only inside client-side `engine.io-client` (`@mca/mobile`), where React Native/browsers use native `WebSocket`.
- **`vitest@3.2.7` / `tinypool` / `@vitest/mocker` (Critical/Moderate), `prisma` CLI `deepmerge-ts`/`effect` (High), & `expo@58` `minimatch` (Moderate):** Dev/CLI/bundler-only dependencies; never executed by Express or Hermes at runtime (`npm audit fix --force` avoided to prevent breaking `expo@52` downgrade).

## 4. Intentionally Excluded Scope
- AI tutors, automated quiz generation, RAG assistants, institutional LMS grading systems, SMS OTP gateways (`SMS_DRIVER=disabled`), and Google Play Store commercial publishing remain outside current release scope.
