# CampusChat (Modern Chat Application)

**Connect. Collaborate. Learn.**  
CampusChat is a consumer-grade, mobile-first academic communication and collaborative learning platform built for college and university students, faculty members, study groups, and independent learners.

---

## Architecture & Tech Stack

- **Web App (`apps/web`)**: React 19, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, Zustand, Socket.IO Client, Lucide Icons
- **Android Mobile App (`apps/mobile`)**: React Native, Expo Router, TypeScript, TanStack Query, Zustand, Socket.IO Client, `expo-secure-store`, `expo-sqlite`, `expo-notifications`, `expo-file-system`
- **Backend API (`apps/api`)**: Node.js, Express, Socket.IO, Prisma ORM, PostgreSQL, JWT (15m access + 14d rotating refresh sessions with reuse-attack family revocation), `bcryptjs`, Double-Submit CSRF + Origin validation, Helmet, Rate Limiting, Private S3/Cloudflare R2 presigned uploads + post-upload validation (with local disk dev fallback)
- **Shared Contracts (`packages/shared`)**: Zod validation schemas, TypeScript DTOs, and Socket.IO event contracts
- **Testing & CI**: Vitest, Supertest (PostgreSQL integration), React Testing Library, Playwright E2E, Expo Doctor, GitHub Actions

---

## Core Features

- **Unified Registration & Mandatory Email OTP**: Single registration form (name, email, country-coded phone number, password `>= 8` chars with breached-password screening), CSPRNG 6-digit email OTP verification enforced across REST & Socket.IO, password recovery, HTTP-only cookies (Web), SecureStore Bearer sessions (Android), and multi-device session revocation.
- **Personal & Group Messaging**: Real-time 1:1 and group chats, typing indicators, privacy-scoped online/last-seen presence, genuine sent/delivered/read receipts, reply quotes, forwarding, reactions, edit/delete (for me / for everyone), pin/mute/archive/mark-unread, polls, offline queuing/reconnection, and Shareable/Revocable Group Invites.
- **Private Contacts & Safety**: E.164 phone normalization, privacy-respecting registered contact matching (`phoneDiscoverable`), contact requests, invite links, blocking/unblocking, and audited moderation reporting.
- **Simplified Subject Workspaces & Study Collaboration**: Four-tab subject workspaces (`Chat`, `Materials`, `Updates`, `Doubts`), unit-wise file sharing with SHA-256 duplicate detection, PDF page-linked doubts with accepted answers, Chat-to-Knowledge conversion, and private Personal Library (folders, notes, bookmarks, flashcards, revision checklists, and offline downloads).

---

## Local Development Setup (No Docker Required)

Prerequisites: **Node.js `24.12.0`**, **npm `11.6.2`**, and local **PostgreSQL** (e.g. PostgreSQL 18 on `localhost:5432`).

```bash
# 1. Install dependencies (including platform optional binaries)
npm ci --include=optional

# 2. Copy environment template and configure PostgreSQL & optional SMTP/R2 settings
cp .env.example .env

# 3. Create PostgreSQL databases
# CREATE DATABASE modern_chat_v2;
# CREATE DATABASE modern_chat_test;

# 4. Generate Prisma client, apply migrations, and optionally seed dev data
npm run prisma:generate
npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma
npm run prisma:seed

# 5. Start API (port 4000) + Web (port 5173)
npm run dev
```

---

## Production Single-Origin Serving & Live Deployment

- **Live Web & API (`Render Free`):** `https://campuschat-app.onrender.com` (Health: `https://campuschat-app.onrender.com/health`)
- **Android Preview APK v2.1.0 (`Expo EAS`, `versionCode: 3`):** [`d33fea51-0399-45bf-9eef-f7b4f683a37f`](https://expo.dev/accounts/dharan0433s-team/projects/campuschat/builds/d33fea51-0399-45bf-9eef-f7b4f683a37f)

In production (`render.yaml`), `@mca/api` builds and serves the compiled React app (`apps/web/dist`), REST API (`/api/v1/*`), and Socket.IO (`/socket.io`) from a single origin (`SERVE_WEB_DIST=true`, `COOKIE_SECURE=true`, `REQUIRE_EMAIL_VERIFICATION=true`), backed by **Neon PostgreSQL**, private **Supabase Storage S3** (`STORAGE_DRIVER=s3`, `S3_FORCE_PATH_STYLE=true`), and **Brevo HTTPS transactional email** (`EMAIL_DRIVER=brevo`, `300/day` free).

See [`docs/v8/FINAL_RELEASE_REPORT.md`](docs/v8/FINAL_RELEASE_REPORT.md), [`docs/v8/WEB_ANDROID_PARITY_MATRIX.md`](docs/v8/WEB_ANDROID_PARITY_MATRIX.md), and [`docs/release/DEPLOYMENT_GUIDE.md`](docs/release/DEPLOYMENT_GUIDE.md) for V8 architecture details, parity matrices, and provisioning steps.

---

## Verification Commands

```bash
npm run lint
npm run typecheck
npm run build
npm run build:mobile
npm test
npm run test:e2e
npx --prefix apps/mobile expo-doctor
npm audit --omit=dev
```
