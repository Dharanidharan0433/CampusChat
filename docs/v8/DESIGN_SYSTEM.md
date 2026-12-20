# CampusChat V8 — Design System & Visual Identity

## 1. Visual Identity & Palette
CampusChat uses a consumer-grade, high-contrast neutral design system across Web and Android (`apps/mobile/src/lib/theme.ts`, `apps/web/src/index.css`):

- **Primary Charcoal:** `#18181B`
- **Restrained Brand Blue Accent:** `#2563EB` (`#3B82F6` in dark mode interactive elements)
- **Light Surface / Background:** `#FFFFFF` / `#F8F9FB` (Subtle: `#F1F3F5`)
- **Dark Surface / Background:** `#20232A` / `#181A1F` (Subtle: `#262A33`)
- **Borders:** `#E4E4E7` (Light) / `#2E333E` (Dark)
- **Secondary / Muted Text:** `#71717A` (Light) / `#A1A1AA` (Dark)
- **Semantic Accents:** Success `#16A34A` (`#22C55E`), Warning `#D97706` (`#F59E0B`), Danger `#DC2626` (`#EF4444`)

Explicit Exclusions: Never use green/teal/emerald/purple/indigo as primary brand accents.

---

## 2. Mobile Iconography, Launcher & Splash Assets
All template Expo icons in `apps/mobile/assets/` were replaced with custom high-resolution CampusChat brand PNGs matching `CampusChatLogo`:
- `icon.png` (`1024x1024`): Dark charcoal rounded badge with white minimalist scholar/chat silhouette and `#2563EB` accent indicator dot.
- `android-icon-foreground.png` (`1024x1024`): Safe-zone scaled (`62%`) foreground layer preventing adaptive icon clipping on Samsung/Pixel/Xiaomi launchers.
- `android-icon-background.png` (`1024x1024`): Charcoal gradient backdrop (`#18181B` -> subtle radial highlight).
- `android-icon-monochrome.png` (`1024x1024`): Pure white vector mark for Android 13+ themed launcher icons.
- `splash-icon.png` (`512x512`) configured via `expo-splash-screen` plugin with `#18181B` backdrop.
- `favicon.png` (`64x64`).

---

## 3. Component & Interaction Patterns

### Chat Bubbles & Grouping
- Sequential messages from the same sender within 5 minutes collapse sender names and vertical spacing (`2dp` intra-group, `8dp` between turns).
- Outbound bubbles use `#2563EB` with `#FFFFFF` text; inbound bubbles use `#FFFFFF` (`#262A33` in dark mode) with `1px` neutral border.
- Delivery & read states show `Clock` (pending), `✓` (sent), `✓✓` (delivered), blue `✓✓` (read), and red retry affordance (failed).

### Modals, Lightboxes & Safe-Area Ergonomics
- Primary interactive controls maintain minimum `44px` touch targets.
- Tab bar incorporates `useSafeAreaInsets().bottom` so gesture navigation bars on Android 10–15 never overlap `Chats`, `Subjects`, `Library`, and `Settings`.
- Grouped Settings screen (`(tabs)/profile.tsx`) organizes items into native vertical list cards with chevron indicators, dedicated sub-views, `System` / `Light` / `Dark` appearance switcher, and a prominent top-level `Log Out` row with `Alert.alert` confirmation.
- Media previews render inline thumbnails, `<AudioNotePlayer>`, video play cards, and full-screen Lightbox (`ImageLightboxModal` on Android, modal Lightbox on Web).
