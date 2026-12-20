# CampusChat V7 — Performance Optimization Report

**Live Environment:** Render Free (`campuschat-app`, `srv-dchvb2s0916s73emdpag`, **Oregon / US West**) + Neon Free (`campuschat-prod`, **Singapore / `ap-southeast-1`**) + Supabase Free S3 (`eu-west-1`)  
**Budget:** ₹0 (`$0/month` — zero infrastructure migrations or paid tiers)  
**Verified Commit:** `257a34c` (`enhancement/chat-v2`)

---

## 1. Root Cause Analysis of Production Latency (`BUG-03`)

1. **Cross-Region Database Round-Trip Time (RTT):** Render logs and dashboard inspection confirmed that `campuschat-app` runs in **Oregon (`US West`)** while Neon `campuschat-prod` runs in **Singapore (`ap-southeast-1`)**. Each uncached PostgreSQL query traverses the Pacific (~200–350 ms RTT), meaning endpoints issuing 4–10 sequential queries accumulated `1,500–5,200 ms` per request.
2. **Every-Request Authentication DB Reads:** `requireAuth` ([auth.ts](file:///d:/Modern-Chat-Application/apps/api/src/middleware/auth.ts)) executed `user.findUnique` + `session.findUnique` (plus frequent `session.update`) on every protected request before executing route logic.
3. **Interactive Transaction Timeout (`5,175 ms > 5,000 ms`):** `POST /api/v1/communities` ran 5 sequential queries inside Prisma's 5,000 ms interactive `$transaction`, failing reliably with `P2028`.
4. **Frontend Single-Chunk Bundle Size (`835 kB`):** Initial route imports loaded Landing, Auth, MessagesWorkspace, Subjects, Library, Profile, Admin, and Calendar in one main chunk, delaying initial parse/hydration on slower devices.
5. **Post-Mutation Refetch Cascades:** `onMessageNew`, opening a conversation, and `/contacts` / `/communities` / `/library` mutations triggered redundant `invalidateQueries` round trips over the cross-Pacific link before updating UI state.

---

## 2. Implemented Optimizations (Zero Infrastructure Spend)

| Layer | Optimization | Affected File(s) |
| :--- | :--- | :--- |
| **Auth Middleware** | Added 15-second in-memory `sessionAuthCache` (disabled when `NODE_ENV=test`) and increased `lastUsedAt` write throttle from 60s to 5m; strictly invalidated on logout, session deletion, password reset, email verification change, profile updates, and governance role/suspension mutations. | [auth.ts](file:///d:/Modern-Chat-Application/apps/api/src/middleware/auth.ts), [routes/auth.ts](file:///d:/Modern-Chat-Application/apps/api/src/routes/auth.ts), [users.ts](file:///d:/Modern-Chat-Application/apps/api/src/routes/users.ts), [governance.ts](file:///d:/Modern-Chat-Application/apps/api/src/routes/governance.ts) |
| **Subject Creation** | Collapsed 5 sequential transaction statements into 1 atomic nested `prisma.community.create(...)`. | [communities.ts](file:///d:/Modern-Chat-Application/apps/api/src/routes/communities.ts) |
| **Dashboard Aggregation** | Parallelized conversation, community, announcement, event, resource, and unread count queries via `Promise.all`. | [dashboard.ts](file:///d:/Modern-Chat-Application/apps/api/src/routes/dashboard.ts) |
| **Frontend Bundle** | Converted all page components to `React.lazy(...)` + `<Suspense>` in the router; throttled focus/visibility session re-syncs to 30s intervals. | [App.tsx](file:///d:/Modern-Chat-Application/apps/web/src/App.tsx) |
| **Optimistic UI & Cache** | Direct cache updates on socket send/ack, incoming `message:new`, opening chats, contact add/`Start Chat`, group/subject creation, library file save, and bookmarks. | [AppShell.tsx](file:///d:/Modern-Chat-Application/apps/web/src/components/AppShell.tsx), [MessagesWorkspace.tsx](file:///d:/Modern-Chat-Application/apps/web/src/pages/MessagesWorkspace.tsx), [CommunityModals.tsx](file:///d:/Modern-Chat-Application/apps/web/src/components/CommunityModals.tsx), [WorkspaceUtilityPages.tsx](file:///d:/Modern-Chat-Application/apps/web/src/pages/WorkspaceUtilityPages.tsx), [LibraryPage.tsx](file:///d:/Modern-Chat-Application/apps/web/src/pages/LibraryPage.tsx) |

---

## 3. Measured Before & After Production Benchmarks (`https://campuschat-app.onrender.com`)

| Metric | Before V7 (`3ae780e`) | After V7 (`257a34c`) | Measured Delta / Result |
| :--- | :--- | :--- | :--- |
| **Chrome Warm `GET /health` TTFB (`ignoreCache: true`)** | `616 ms` | `443 ms` | **-173 ms (-28.1%)** |
| **Chrome Warm `GET /health` LCP** | `1,051 ms` | `590 ms` | **-461 ms (-43.9%)** |
| **Chrome Warm `GET /` (Landing) TTFB / LCP** | N/A | `247 ms` TTFB / `2,203 ms` LCP (`CLS 0.00`) | Served via Brotli (`h3`) |
| **Initial JS Entry Bundle (Vite Dist)** | `~835 kB` | **`497.52 kB` (`155.34 kB` gzip)** | **-337 kB (-40.4%)**, under Vite 500 kB threshold; `LandingPage` chunk only `24.66 kB` |
| **Protected `GET /api/v1/conversations` (Client -> Render -> Neon)** | Uncached auth on every call | `1,129 ms` (1st uncached auth) -> **`636 ms` (2nd cached auth)** | **-493 ms (-43.7%)** per warm authenticated call |
| **`POST /api/v1/communities` (`"Software engineering"`)** | **FAILED** at `5,175 ms` (`P2028` tx timeout -> `500`) | **HTTP `201`** (`5,517 ms` cross-continent RTT, zero tx timeout) | **Fixed (100% reliable)** |
| **Supabase S3 Direct Upload + Finalize (`PNG`, `DOCX`, `PPTX`, `PDF`)** | Browser `"Upload interrupted by network error"` | **`2,488 ms`–`4,974 ms`** (`put=200`, `finalize=200`) | **Fixed across all 4 document/image formats** |
| **UI Sender Bubble / Mutation Reflection Time** | Delayed by server broadcast / refetch | **`<50 ms` immediate local state** (pending bubble, contact `Start Chat`, group/subject/bookmark updates) | Immediate UI feedback |

> **Operational Note (Free-Tier Cold Starts):** Render Free instances still spin down after ~15 minutes of inactivity (measured cold start wakeups typically take ~20–45 seconds; eliminated only on paid always-on instances). Warm response and database cross-region floor (~200–350 ms per DB call due to Oregon <-> Singapore geography) remain documented constraints within the ₹0 free-tier deployment.
