# CampusChat — Known Limitations & Deferred Scope

## 1. Runtime & External Service Gaps (Not Verified Live Without Cloud Credentials)
- **Live Render + Neon + Cloudflare R2 Production Runtime:** Backend & R2 upload/finalize logic (`apps/api/src/routes/uploads.ts`, `apps/api/src/services/storage.ts`), PgBouncer pooling, and Render cold starts have not yet been exercised against live Render/Neon/R2 endpoints because cloud accounts/credentials are not yet provisioned.
- **Production Email OTP Delivery:** Operator's local `.env` Gmail SMTP passed live `nodemailer.verify()` (`smtp.gmail.com:587`), **but** Render Free blocks ports `25`/`465`/`587`, and Resend (`EMAIL_DRIVER=resend`) requires a verified custom domain before live student inboxes can receive production OTPs.
- **Native Android Execution & FCM V1 Push:** `@mca/mobile` passed `expo-doctor` (`20/20`), TypeScript, Vitest (`3/3`), and Android Hermes export (`4 MB`). Physical Android hardware execution, `WebView` PDF memory behavior on budget devices, Android `READ_CONTACTS` runtime dialogs, and real FCM V1 push delivery remain `NOT TESTED` / `BLOCKED` until EAS login, Firebase Android setup (`google-services.json`), and a physical Android phone or emulator (`adb`) are available.

## 2. Architectural & Scaling Trade-offs
- **Single-Instance In-Memory State (`apps/api/src/app.ts`, `socket/index.ts`, `presence.ts`):** Rate limiters, Socket.IO room adapters, and `activeSocketsByUser` use process-local memory. Works safely on single-instance deployments (`plan: free` or `starter`), **but horizontal scaling (`>1` instance) requires Redis** (`@socket.io/redis-adapter`, `rate-limit-redis`, Redis presence map).
- **Render Bandwidth on File Downloads (`uploads.ts:323`):** Serving R2 attachments via Express `/api/v1/uploads/files/:storageKey` protects private membership authorization cleanly, at the expense of routing file egress bytes through Render (`5 GB/mo` Free hobby limit). Pre-public optimization: replace direct proxy streaming with authorized `60s` presigned R2 `GetObjectCommand` redirects.
- **Large Web Initial JS Chunk (`833.53 kB` minified):** Vite builds cleanly with zero errors, emitting one bundle exceeding `500 kB` (`216.60 kB` gzip). Route-level `React.lazy` splitting is recommended post-beta for low-end mobile browsers.

## 3. Dependency Advisories Deferred Intentionally
- **`zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5` High):** Upstream patch requires breaking major `zod@4.6.7`. Partially mitigated via `express.json({ limit: '1mb' })` and schema array length bounds.
- **`vitest@3.2.7` / `tinypool@1.1.1` / `@vitest/mocker` (Critical/Moderate):** Dev/test tooling only (`npm audit --omit=dev` confirms zero runtime exposure); patch requires breaking `vitest@5.1.2`.
- **`minimatch@10.2.6` via `expo@58.1.1` (Moderate):** Bundler CLI time only (`npm audit fix --force` proposes a breaking downgrade to `expo@52.0.49`, intentionally avoided).
- **`prisma@6.19.3` (`deepmerge-ts` / `effect` High) & nested `ws@8.21.3` (`engine.io-client` High):** Prisma CLI runs only at build/migration time; server `ws` (`socket.io`) is already patched (`8.23.1`), while `ws@8.21.3` is nested inside client-side `engine.io-client`.

## 4. Intentionally Excluded / Non-Core Items
- AI tutors, automated quiz generation, RAG chatbots, institutional LMS grading systems, SMS OTP gateways (`SMS_DRIVER=disabled` until an approved SMS provider is provisioned), and Google Play Console commercial publishing remain outside current scope.
