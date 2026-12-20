# CampusChat V7 — Infrastructure Cost Estimate & Capacity Analysis

**Objective:** Evaluate real-world free-tier limits, capacity ceilings, and paid upgrade thresholds across the proposed production stack for:
1. **Stage 1 — Closed Private Student Beta** (5–10 active students, low daily traffic)
2. **Stage 2 — Campus Pilot** (~100–250 active students across multiple classes)
3. **Stage 3 — Public Launch** (1,000+ active students)

> **Verification Note:** Provider limits and pricing below reflect official platform documentation verified in December 2026 (`render.com/pricing`, `neon.tech/docs/introduction/plans`, `developers.cloudflare.com/r2/pricing`, `resend.com/pricing`, `expo.dev/pricing`). Limits can change at vendor discretion; always re-verify in provider billing dashboards prior to provisioning.

---

## 1. Verified Free-Tier Quotas & Hard Constraints (December 2026)

| Component | Provider | Free Tier Allowance | Hard Operational Constraints | Paid Entry Tier |
| :--- | :--- | :--- | :--- | :--- |
| **Backend + Web Hosting** | **Render** (Hobby) | **750 free instance hours/workspace/mo**; `512 MB RAM`, `0.1 CPU`; **5 GB/mo** outbound bandwidth | **Sleeps after 15 min** of zero inbound HTTP/WebSocket traffic (`~1 min` cold start); **ephemeral filesystem wiped** on every spin-down/deploy; **outbound SMTP ports `25`, `465`, `587` are BLOCKED on all Free web services** | **Starter: $7/mo** (`512 MB RAM`, `0.5 CPU`, always-on, unlocks SMTP ports `465`/`587`). Bandwidth overage: `$0.15/GB` |
| **PostgreSQL Database** | **Neon** (Free) | Up to `100` projects; **`1 GB` storage/project**; `100 CU-hours/mo` compute (autoscales up to `2 CU` ≈ `8 GB RAM`); `5 GB/project` egress; `10` branches | **Auto-suspends after 5 minutes** of inactivity (first query after idle incurs `~0.5–2s` cold-wake latency); pooled endpoint uses PgBouncer **transaction mode** (`10,000` connections max) | **Launch (usage-based)**: **$15/mo** minimum or per-usage compute/storage (`$0.106/CU-hr` + `$0.35/GB-mo` depending on active plan) |
| **Private Object Storage** | **Cloudflare R2** (Free Forever) | **`10 GB-month`** Standard storage; **`1,000,000` Class A ops/mo** (PUT/List/Delete); **`10,000,000` Class B ops/mo** (GET/Head); **$0 egress bandwidth** | Requires credit card/account verification on Cloudflare dashboard to enable R2; browser uploads require bucket **CORS** configuration; all egress still passes through Render if using Express file-proxy URLs (`/api/v1/uploads/files/...`)! | Standard Storage overage: **`$0.015/GB-mo`** beyond 10 GB; Class A: `$4.50/M`; Class B: `$0.36/M` |
| **Transactional Email (OTP / Reset)** | **Resend** (Free) | **`3,000` emails/mo**, hard capped at **`100` emails/day** | `onboarding@resend.dev` **cannot send OTPs to arbitrary external student emails** — a **verified custom domain** with DNS SPF/DKIM/DMARC (`~$10–$15/yr`) is mandatory. Daily cap resets midnight UTC (requests >100/day fail `429`) | **Pro: $20/mo** (`50,000` emails/mo, removes `100/day` hard limit) |
| **Android APK Builds & Push** | **Expo EAS + Firebase FCM V1** | **15 Android builds + 15 iOS builds/mo** (low-priority queue); Firebase FCM V1 push delivery is **free/unlimited** | Push requires Firebase project (`google-services.json`) + Google Service Account JSON uploaded to EAS credentials; low-priority queue waits behind paid builds | **Starter / Production EAS: $19/mo+** (`100+` prioritized builds/mo) |
| **CI/CD** | **GitHub Actions** | **Unlimited** Ubuntu runner minutes on Public repositories; **2,000 mins/mo** included on GitHub Free Private repositories | macOS runners consume `10x` minutes (not needed since Android CI builds run on Ubuntu/EAS) | Private overage `$0.008/min` |
| **Custom Domain** *(Required for Resend)* | Registrar (Cloudflare Registrar / Namecheap / Porkbun) | None (`0` free custom domains) | Required so `EMAIL_FROM` matches verified SPF/DKIM domain and delivers reliably to Gmail/campus inboxes without spam rejection | **~$10–$15/year** (`.com` / `.app` / `.in` at cost) |

---

## 2. Critical Cost & Bandwidth Architectural Trap (File Proxy Egress)

In `apps/api/src/services/storage.ts:46` and `apps/api/src/routes/uploads.ts:323-370`, CampusChat intentionally streams all files through Express (`/api/v1/uploads/files/:storageKey`) so membership authorization cannot be bypassed via `S3_PUBLIC_BASE_URL`.
- **Cloudflare R2 egress is `$0`**, **HOWEVER**, streaming every PDF/image through Render's Express server counts against **Render's `5 GB/mo` (Hobby Free)** or **`100 GB/mo` (Starter/Pro workspace)** outbound bandwidth quota!
- **Beta Impact (5–10 students):** ~100 PDFs/images viewed 20 times at ~1 MB avg = ~2 GB/mo -> fits comfortably under Render Free's `5 GB/mo` limit (if offline caching / `expo-file-system` / web `CacheStorage` works properly and avoids redundant re-downloads).
- **Public Launch Impact (1,000 students):** Streaming large PDFs through Express will quickly saturate Render's `512 MB RAM` (single Node.js process) and outbound bandwidth allowance. **Post-Beta optimization:** Have `GET /api/v1/uploads/signed-url/:id` check authorization in PostgreSQL/Express and then issue a **short-lived (`60–120s`) presigned R2 `GetObjectCommand` redirect (`302`)** directly to R2's private endpoint (`$0` egress), keeping R2 buckets private while offloading 100% of file bytes from Render RAM & bandwidth!

---

## 3. Scenario Modeling

### Scenario A: Private Student Beta (5–10 Students, 2 Weeks – 1 Month)
- **Expected Workload:**
  - ~10–30 signups/OTP emails total (`<= 15/day`) -> well under Resend `100/day` / `3,000/mo`.
  - ~200–500 messages/day, `2–10` concurrent Socket.IO connections -> `<120 MB` Node RAM, ~5–15 Neon CU-hrs/mo (`<1 GB` DB storage -> ~50 MB).
  - ~50–150 study PDFs/attachments (`<500 MB` R2 storage), ~`1–2 GB/mo` bandwidth.
  - ~2–4 EAS Android Preview APK builds/mo -> under `15/mo` EAS Free limit.
- **Minimum Monthly Infrastructure Spend:**
  - **Option 1 (True `$0/mo` infra + `~$12/yr` Domain):** Render **Free** (`$0`) + Neon **Free** (`$0`) + Cloudflare R2 **Free** (`$0`) + Resend **Free** (`$0`) + Expo EAS **Free** (`$0`). **Caveat:** Expect `~45–60s` cold wake when all 10 students are inactive for 15+ minutes (`Render Free`), and emails **MUST** use `EMAIL_DRIVER=resend` (not Gmail SMTP, since ports 465/587 are blocked on Render Free).
  - **Option 2 (Recommended Smooth Beta — `$7/mo` + `~$12/yr` Domain):** Upgrade Render Web Service ONLY to **Starter (`$7/mo`)** so real-time WebSocket chat stays instant (zero 15-min cold sleep), AND optionally unlock Gmail SMTP port `465`/`587` if not using Resend (though Resend + custom domain remains much more reliable than Gmail app passwords).

### Scenario B: Campus Pilot (100–250 Active Students)
- **Bottlenecks Triggered:**
  - **Render Free** fails usability due to `15-min` sleep & `5 GB/mo` bandwidth cap -> **Must use Render Starter (`$7/mo`) or Standard (`$25/mo`, `2 GB RAM`, `1 CPU`)**.
  - **Neon Free (`100 CU-hrs/mo`)**: Always-on Express health/keepalive + active chat queries over `~10–12 hrs/day` approaches/exceeds `100 CU-hrs/mo` -> Upgrade to **Neon Launch (`~$15–$25/mo`)**.
  - **Resend `100/day` limit:** Can still work unless >100 OTP/notification emails are triggered during onboarding day -> otherwise **Resend Pro (`$20/mo`)**.
- **Estimated Monthly Spend:** **`$22 – $45 / month`** (excluding domain `$12/yr`).

### Scenario C: Public Release (1,000+ Active Students)
- **Bottlenecks Triggered:**
  - Express proxy file streaming saturates Node RAM & Render bandwidth -> switch reads to authorized `60s` R2 presigned `GetObject` redirects (`$0` R2 egress).
  - In-memory rate limits, presence `Map`, and single-process Socket.IO require horizontal scaling -> add Managed Redis (`~$10–$20/mo`) + `2x` Render Standard instances (`$50/mo`).
  - Email bursts (>100/day OTP & announcements) -> **Resend Pro (`$20/mo`)**.
  - Neon storage & active compute -> **Neon Launch/Scale (`~$30–$60/mo`)**.
  - Expo EAS Priority builds (`$19/mo`) if releasing frequent Android/iOS updates.
- **Estimated Monthly Spend:** **`$110 – $170 / month`**.

---

## 4. Exact Threshold Summary — When to Pay `$0` vs Upgrade

1. **Stay `$0/mo` SaaS** during initial **5–10 student Beta** ONLY if testers tolerate `~1-minute` cold starts after 15 min idle AND you purchase a `~$10–$15/yr` custom domain for Resend DNS verification (`EMAIL_DRIVER=resend`).
2. **Pay `$7/mo` first (Render Starter)** the moment testers complain about WebSocket disconnection/cold starts or if you insist on Gmail SMTP port `465`/`587`.
3. **Never ship `STORAGE_DRIVER=local` on Render Free or Starter** — both have ephemeral disks that erase user files on every deploy or container restart! Cloudflare R2 (`10 GB` free) is **mandatory** from Day 1 of Beta.
