# CampusChat (Modern Chat Application V2)

An academic communication and real-time collaboration platform designed for college and university students, faculty members, project teams, and campus clubs.

## Architecture & Tech Stack

- **Frontend (`apps/web`)**: React 19, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, Zustand, Socket.IO Client, Lucide Icons
- **Backend (`apps/api`)**: Node.js, Express, Socket.IO, Prisma ORM, PostgreSQL, JWT (short-lived access + rotating refresh sessions in HTTP-only cookies), `bcryptjs`, Double-Submit CSRF + Origin protection, Helmet, Rate Limiting, S3/R2 presigned uploads (with local disk fallback)
- **Shared (`packages/shared`)**: Zod validation schemas, TypeScript DTOs, and Socket.IO event contracts
- **Testing & CI**: Vitest, Supertest, React Testing Library, Playwright, GitHub Actions

## Core Features

- **Secure Auth & Account Recovery**: Register, login, email verification, forgot/reset password, HTTP-only JWT cookies (no tokens in `localStorage`), refresh token rotation with reuse-attack revocation, active session management, and CSRF protection.
- **Academic Profiles & Directory**: Student, Faculty, Staff, and Alumni roles, institution, department, graduation year, bio, and user search.
- **Real-Time Messaging**: 1:1 direct messages, group chats, typing indicators, online presence, delivery & read receipts, reply quotes, edit/delete, and cursor-paginated persistent history.
- **Academic Communities & Channels**: Public/private hubs (Courses, Clubs, Project Teams, Departments), invite codes, public/private/announcement-only channels, and RBAC (`OWNER`, `ADMIN`, `MODERATOR`, `MEMBER`).
- **Study Material Sharing**: Presigned uploads for PDFs, slides, docs, spreadsheets, archives, and images with MIME allowlists and safe download headers.
- **Safety, Search & Themes**: User blocking, content/user reporting, community mute/kick, message search, in-app notifications, responsive mobile/desktop UI, and dark/light themes.

## Local Setup (No Docker Required)

Prerequisites: Node.js 20+, npm 10+, and local PostgreSQL (e.g., PostgreSQL 18 running on `localhost:5432`).

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template and set your PostgreSQL password
cp .env.example .env

# 3. Create PostgreSQL databases (example using psql)
# CREATE DATABASE modern_chat_v2;
# CREATE DATABASE modern_chat_test;

# 4. Generate Prisma client, apply version-controlled migrations, and seed sample academic data (dev only)
npm run prisma:generate
npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma
npm run prisma:seed

# 5. Start API (port 4000) + Web (port 5173)
npm run dev
```

## Production Single-Origin Serving

In production (`render.yaml`), the Express server builds and serves the compiled React app (`apps/web/dist`), REST API (`/api/v1/*`), and Socket.IO (`/socket.io`) from a single origin (`SERVE_WEB_DIST=true`, `REQUIRE_EMAIL_VERIFICATION=true`).

## Verification Commands

```bash
npm run lint
npm run typecheck
npm run build
npm test
npm run test:e2e
```
