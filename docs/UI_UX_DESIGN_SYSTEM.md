# CampusChat — Consumer UI/UX Design System

Adopted visual design tokens & interaction guidelines preserving the approved neutral consumer identity across Web (`Tailwind CSS`) and Android (`React Native` / `Expo`).

---

## 1. Color System (Light & Dark Parity)

| Token | Light Mode | Dark Mode | Purpose |
| :--- | :--- | :--- | :--- |
| **Canvas (`--bg-canvas`)** | `#F8F9FB` | `#181A1F` | App background, chat list canvas |
| **Surface (`--bg-surface`)** | `#FFFFFF` | `#20232A` | Cards, navigation bars, modals, bottom sheets, incoming bubbles |
| **Subtle (`--bg-subtle`)** | `#F1F3F5` | `#262A33` | Inputs, filter pills, secondary hover states |
| **Primary Charcoal (`--text-main`)** | `#18181B` | `#F4F4F5` | Primary body copy, titles, primary monochrome CTAs |
| **Secondary Text (`--text-muted`)** | `#71717A` | `#A1A1AA` | Timestamps, subtitles, metadata |
| **Crisp Border (`--border-color`)** | `#E4E4E7` | `#2E333E` | Hairline dividers, card strokes |
| **Restrained Blue Accent (`--accent`)** | `#2563EB` | `#3B82F6` / `#2563EB` | Outgoing bubble, unread badges, focused ring, key primary action |
| **Semantic Status** | `#16A34A` / `#D97706` / `#DC2626` | `#22C55E` / `#F59E0B` / `#EF4444` | Verified / Warning / Destructive errors |

---

## 2. Typography Scale & Touch Targets (Consumer Ergonomics)

- **No Micro-Labels Below `12px`**: Metadata timestamps, receipt status, and badges use `12px` (`text-xs` / `fontSize: 12`) minimum — eliminating prior `10px`/`11px` micro-text.
- **Readable Body & Chat Text**: Conversation message text `14.5–15px`, input text `15–16px` (prevents iOS/Android zoom), section titles `16–18px` Semibold, page headers `20–24px` Bold.
- **Minimum Touch Targets (`>= 44×44px` Web / `>= 48dp` Android)**:
  - Chat header buttons, composer send/attach buttons, reaction triggers, and list menu buttons use minimum `44px`–`48dp` hit areas (even when the glyph inside is `18–20px`).
  - No zero-padding text links (`Upvote`, `Accept`, `Remove`, `Save to Library`) inside scrollable cards on Android.

---

## 3. Navigation & Progressive Disclosure Rules

- **Strict 4 Primary Tabs**: `Chats`, `Subjects`, `Library`, `Profile` remain fixed across Desktop left rail and Mobile bottom navigation bar.
- **Clean Composer & Thread ergonomics**:
  - Bottom docked composer displays attachment button, emoji/poll quick trigger, auto-growing text input, reply/edit context strip above input, and send button.
  - Power message actions (`Reply`, `Forward`, `Copy`, `Pin`, `Edit`, `Info`, `Star`, `Select`, `Delete for Me`, `Delete for Everyone`, `Save to Library`) appear cleanly in a contextual action bar on desktop hover/focus or native-style bottom ActionSheet on mobile long-press/tap — avoiding inline button soup inside message bubbles.
- **Explicit States Everywhere**:
  - Every primary list renders clean skeleton placeholders while loading, actionable empty states explaining next step in 1 sentence, and inline retryable error banners on network/API failure.
- **Safe Area & Keyboard Behavior (Android)**:
  - All standalone stacks (`login`, `register`, `forgot-password`, `verify-email`, `chat/[id]`, `subject/[id]`) and full-screen modals (`New Chat`, `Invite QR`, `PDF Reader`, `Attachment Viewer`) wrap with `SafeAreaView` / `useSafeAreaInsets()` and `KeyboardAvoidingView` (`padding` / `height`).
