# CampusChat

**Connect. Collaborate. Learn.**  
CampusChat is a consumer-grade, mobile-first real-time messaging and academic collaboration platform built for college students, study groups, faculty, and peer learning communities.

---

## Live Production & Downloads

| Artifact / Environment | Link / Details |
| :--- | :--- |
| **Live Web App & API** | https://campuschat-app.onrender.com |
| **API Health Check** | https://campuschat-app.onrender.com/health |
| **Android APK (v2.2.3, versionCode 7)** | [Download Verified Preview APK](https://expo.dev/artifacts/eas/l1aj0j3iSlDbv6FqwV1bsBhKWf2HsqBXcr0XfIsdGso.apk) |
| **Expo EAS Build Record** | [Build `78697a96-4d8f-453a-8ce8-c62e9badfa27`](https://expo.dev/accounts/dharan0433s-team/projects/campuschat/builds/78697a96-4d8f-453a-8ce8-c62e9badfa27) |
| **Final Project Closure Report** | [docs/release/FINAL_PROJECT_CLOSURE_REPORT.md](docs/release/FINAL_PROJECT_CLOSURE_REPORT.md) |

---

## Key Features

- **Unified Authentication & Mandatory Email OTP**:
  - Single-form registration (full name, email, country-coded phone number, password `>= 8` characters with breached-password screening) and email-and-password sign-in.
  - CSPRNG 6-digit email OTP verification enforced across both REST APIs and Socket.IO handshakes, password recovery, HTTP-only cookies on Web with Double-Submit CSRF + Origin validation, and `expo-secure-store` Bearer JWT + rotating refresh sessions with reuse detection on Android.
- **Consumer-Grade Personal & Group Messaging**:
  - Real-time 1:1 and group chats over Socket.IO with REST idempotency (`clientMessageId`), `Sent ✓`, `Delivered ✓✓`, and `Read` receipts, live typing indicators (across active chats and chat list with automatic TTL expiry), scoped online/last-seen presence, reply quotes, forwarding, emoji reactions, polls, voice messages, edit/delete (for me / for everyone), pin/mute/archive/mark-unread, offline message queue, and shareable/revocable group invite links.
  - Optional Saved Contacts with E.164 normalization, direct exact phone/email lookup in **New Chat** without mandatory contact saving, blocking, and moderation reporting.
- **Streamlined Navigation & Subject Workspaces**:
  - Four primary navigation tabs across Web and Android: **Chats**, **Subjects**, **Updates**, and **Settings**.
  - Inside each Subject: **Chat** (direct embedded conversation), **Materials** (nested folders, authorized study material uploads with SHA-256 deduplication, in-app PDF viewing, and offline caching), and **Updates** (announcements synced directly into the user's unified **Updates** feed).
- **Reliable Native Android & Web Attachments**:
  - Native Android binary streaming uploads (`expo-file-system/legacy` `createUploadTask` with `UploadType.BINARY_CONTENT`), `content://` URI resolution, direct signed S3 PUT with bounded retries and `/finalize` verification, inline progress/cancel/retry cards, and SQLite-persisted offline document state.
  - Role-aware document cards (`Open` for sender with remote recovery if uncached; `Download → % → Open` for receiver) plus interactive image zoom lightbox.

---

## Architecture Overview

```
┌───────────────────────────┐       ┌──────────────────────────────────┐
│  Android App (Expo SDK 58)│       │  Web SPA (React 19 + Vite)       │
│  apps/mobile              │       │  apps/web (served same-origin)   │
│  SecureStore · SQLite     │       └────────────────┬─────────────────┘
│  Native Binary Stream PUT │                        │ HTTPS / WSS
└──────────────┬────────────┘                        │
               │ Bearer JWT                          │ HTTP-only Cookie + CSRF
               └───────────────────┬─────────────────┘
                                   ▼
                 ┌───────────────────────────────────┐
                 │  API + Socket.IO (Render Free)    │
                 │  apps/api (Express + Prisma)      │
                 │  Auth · RBAC · Rate Limits · Proxy │
                 └──────┬──────────────────┬─────────┘
                        │                  │
        ┌───────────────▼──┐            ┌──▼──────────────────────┐
        │ Neon PostgreSQL  │            │ Supabase Storage (S3)   │
        │ Prisma Schema    │            │ Private Bucket (RBAC)   │
        └──────────────────┘            └─────────────────────────┘
                                        ┌─────────────────────────┐
                                        │ Brevo HTTPS Email API   │
                                        │ Mandatory 6-digit OTP   │
                                        └─────────────────────────┘
```

### Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Web (`apps/web`)** | React 19, TypeScript, Vite 7, Tailwind CSS, React Router, TanStack Query, Zustand, Socket.IO Client, Lucide Icons |
| **Android (`apps/mobile`)** | React Native `0.88`, Expo SDK `58`, Expo Router, TypeScript, TanStack Query, Zustand, Socket.IO Client, `expo-secure-store`, `expo-sqlite`, `expo-file-system`, `expo-notifications`, `expo-audio`, `expo-video` |
| **Backend (`apps/api`)** | Node.js `24.12.0`, Express, Socket.IO, Prisma ORM, PostgreSQL, JWT + `bcryptjs`, Helmet, Express Rate Limit, Double-Submit CSRF, `@aws-sdk/client-s3` |
| **Shared (`packages/shared`)** | Zod validation schemas, TypeScript DTOs, phone/file normalization utilities, Socket.IO typed events |
| **Testing & CI** | Vitest, Supertest (PostgreSQL integration), React Testing Library, Playwright E2E, Expo Doctor, GitHub Actions |

---

## Screenshots

| New Chat Direct Discovery | Chats (Light Theme) | Chats (Dark Theme) |
| :---: | :---: | :---: |
| ![New Chat Lookup](docs/screenshots/v11/v11-new-chat-lookup.png) | ![Chats Light](docs/screenshots/v11/v11-chats-light.png) | ![Chats Dark](docs/screenshots/v11/v11-chats-dark.png) |

| Subject Direct Chat | Unified Updates Feed |
| :---: | :---: |
| ![Subject Chat](docs/screenshots/v11/v11-subject-chat.png) | ![Updates Feed](docs/screenshots/v11/v11-updates.png) |

---

## Local Development Installation

### Prerequisites

- **Node.js `24.12.0`** and **npm `11.6.2`**
- **PostgreSQL 16+** running locally (e.g. `localhost:5432`)

### Setup Steps

```bash
# 1. Clone and install dependencies (including platform optional binaries)
git clone https://github.com/Dharanidharan0433/CampusChat.git
cd CampusChat
npm ci --include=optional

# 2. Configure environment variables (never commit .env)
cp .env.example .env

# 3. Create PostgreSQL databases in psql / pgAdmin:
# CREATE DATABASE modern_chat_v2;
# CREATE DATABASE modern_chat_test;

# 4. Generate Prisma client and apply migrations
npm run prisma:generate
npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma
npm run prisma:seed

# 5. Start API (port 4000) and Web (port 5173)
npm run dev
```

### Android Mobile Development

```bash
# From repository root or apps/mobile
cd apps/mobile
npx expo start
```

Set `EXPO_PUBLIC_API_URL` in `apps/mobile/eas.json` or environment variables when targeting staging/production (`https://campuschat-app.onrender.com`).

### Verification Commands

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

---

## Release & Operations Documentation

- [Final Project Closure Report](docs/release/FINAL_PROJECT_CLOSURE_REPORT.md)
- [Production Deployment Guide](docs/release/DEPLOYMENT_GUIDE.md)
- [Known Limitations & Scalability Roadmap](docs/release/KNOWN_LIMITATIONS.md)
- [Security Audit](docs/production/SECURITY_AUDIT.md)
- [V8 Web & Android Parity Matrix](docs/v8/WEB_ANDROID_PARITY_MATRIX.md)
