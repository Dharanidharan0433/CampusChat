# CampusChat V7 — Regression Verification Report

**Commit Verified:** `257a34c` (`enhancement/chat-v2`)  
**CI Workflow:** GitHub Actions Linux CI (`Run #9` — `https://github.com/Dharanidharan0433/CampusChat/actions/runs/50108145125`) — **PASS (`2m 3s`)**  
**Date:** December 17, 2026

---

## 1. Automated Verification Results (`257a34c`)

| Check | Command | Scope & Results | Outcome |
| :--- | :--- | :--- | :---: |
| **Prisma Schema Validation** | `npx --workspace=@mca/api prisma validate` | Validated `apps/api/prisma/schema.prisma` cleanly | **PASS** |
| **ESLint** | `npm run lint` | Entire workspace (`eslint .`) — `0` errors, `0` warnings | **PASS** |
| **TypeScript Typecheck** | `npm run typecheck` | `@mca/shared`, `@mca/api`, `@mca/web`, `@mca/mobile` (`tsc --noEmit` with Zod `4.6.7`) | **PASS** |
| **Production Web & API Build** | `npm run build` | `packages/shared`, `apps/api`, `apps/web` (`vite build`: main chunk `497.52 kB`, 1813 modules) | **PASS** |
| **Mobile Android Bundle Export** | `npm run build:mobile` | `expo export --platform android` (1537 modules, `4.5 MB` Hermes `.hbc` bundle) | **PASS** |
| **Vitest Unit & Integration Suite** | `npm test` | **37/37 passed**: `@mca/shared` (`5/5`), `@mca/api` (`22/22` incl. BUG-01 & BUG-02 relay regression), `@mca/web` (`7/7`), `@mca/mobile` (`3/3`) | **PASS** |
| **Playwright End-to-End Suite** | `npx playwright test --workers=1` | **5/5 passed**: `app.spec.ts` (`16.0s`), `release-candidate.spec.ts` (`29.3s` & `6.3s`), `v6-mandatory.spec.ts` (`15.3s`), `v7-regression.spec.ts` (`8.1s` — BUG-01 `"Software engineering"`, BUG-02 PDF Library upload, image chat upload, right-click floating Context Menu + `Escape`, compact bubbles) | **PASS** |
| **GitHub Actions Linux CI** | Auto-run on `257a34c` | `https://github.com/Dharanidharan0433/CampusChat/actions/runs/50108145125` (`verify`: `1m 52s`, total `2m 3s`) | **PASS** |
| **Expo Doctor** | `npx --workspace=@mca/mobile expo-doctor` | **19/20 checks passed** (non-blocking warning: upstream SDK 58 patch releases available, e.g., `expo ~58.1.4` vs installed `58.1.1`) | **PASS (With Patch Note)** |
| **Production Dependency Audit** | `npm audit --omit=dev` | `9` advisories (`0` Critical, `6` High, `3` Moderate) — **Zod `GHSA-mrhx-c7xc-m3w5` resolved (`zod@4.6.7`)**. Remaining `ws@8.x` resides only inside client-side `engine.io-client`; `deepmerge-ts`/`effect`/`minimatch` are CLI/build-time tools (`prisma`/`@expo/fingerprint`), not runtime Express/API paths. | **PASS (Zero Runtime High Exposure)** |

---

## 2. Live Production Smoke Tests (`https://campuschat-app.onrender.com`, Commit `257a34c`)

Executed with 3 isolated Gmail-alias accounts (`+v7a179016`, `+v7b179016`, `+v7c179016`) verified via live Brevo OTP emails and deleted cleanly afterward via `DELETE /api/v1/users/me` (`200 OK` on A, B, C):

| Workflow Tested Live | Evidence / HTTP & Timing Outcome | Status |
| :--- | :--- | :---: |
| **Health Endpoint** | `GET /health` -> `200 OK` (`443 ms` warm Chrome TTFB; `1,229 ms` cold Node request from India) | **PASS** |
| **Brevo Transactional Email OTP** | Real 6-digit OTPs (`447254`, `114746`, `736838`) delivered to Gmail inbox & verified (`200 OK`) across 3 accounts | **PASS** |
| **Login & Cached Auth Latency** | `LOGIN` `200` (`3,407 ms` with bcrypt); `GET /conversations` `#1` `1,129 ms` -> `#2` **`636 ms`** (`43.7%` faster via auth cache) | **PASS** |
| **BUG-01: Subject `"Software engineering"`** | `POST /api/v1/communities` with `{ name: "Software engineering" }` and empty optional fields -> `201 Created` (`5,517 ms`) | **PASS** |
| **BUG-02: Live Supabase S3 Uploads (`PDF`, `PNG`, `DOCX`, `PPTX`)** | Presign -> direct S3 `PUT` (`Origin: https://campuschat-app.onrender.com`) -> `/finalize` SHA-256 verification: `notes.pdf` (`4,974 ms`), `diagram.png` (`2,488 ms`), `lab-report.docx` (`2,529 ms`), `slides.pptx` (`3,173 ms`) — all `put=200 fin=200` | **PASS** |
| **Unsupported File Rejection** | `.exe` presign (`application/x-msdownload`) rejected with `400` | **PASS** |
| **Private File Authorization** | Personal Library `StudyResource` created (`201`): owner `GET` -> **`200`**, Account B -> **`403`**, unauthenticated -> **`401`** | **PASS** |
| **Contacts & Direct Chat** | Private contact added (`201`, `isRegistered=true`), DM created (`201`) | **PASS** |
| **Real-Time Socket.IO Delivery** | Dual authenticated WebSocket clients (`wss://campuschat-app.onrender.com`), `message:send` -> `ackOk=true`, recipient `message:new` received | **PASS** |
| **Group Creation & Add Member** | 0-member group `POST /group` (`201`), add member (`200`) | **PASS** |
| **Message Context Menu UI (Live Chrome)** | Verified on `/chats`: hover action bar removed, floating `role="menu"` opens via `Message actions` button with React/Reply/Copy/Select/Thread/Forward/Save to Library/Bookmark/Pin/Report/Delete, closes on `Escape`; `0` console errors across `/chats`, `/subjects`, `/library` | **PASS** |
| **Block Route Check Note** | Automated Vitest integration test (`api.test.ts`) verifies `POST /api/v1/blocks/:targetUserId` and `DELETE /api/v1/blocks/:targetUserId`. Live ad-hoc script tested `DELETE /api/v1/blocks/:id` (`200 OK`) and called wrong path `/api/v1/blocks` (`404`) on `POST` — route requires `/:targetUserId` (`safety.ts:30`). | **PASS (Via Vitest Integration)** |
