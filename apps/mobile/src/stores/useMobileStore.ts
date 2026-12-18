import { Appearance } from 'react-native';
import { create } from 'zustand';
import type { PublicUserDTO } from '@mca/shared';
import { mobileFetch } from '../lib/api';
import { clearAuthTokens, getAccessToken } from '../lib/authStorage';
import {
  clearAllOfflineUserData,
  ensureAccountCacheIsolation,
  loadCachedUser,
  saveCachedUser,
} from '../lib/offlineDb';
import { unregisterCampusPushToken } from '../lib/notifications';
import { disconnectMobileSocket } from '../lib/socket';
import { DARK_COLORS, LIGHT_COLORS, type ThemeColors, type ThemeMode } from '../lib/theme';

function resolveDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return Appearance.getColorScheme() === 'dark';
}

interface MobileState {
  user: PublicUserDTO | null;
  hydrated: boolean;
  themeMode: ThemeMode;
  theme: 'light' | 'dark';
  darkMode: boolean;
  colors: ThemeColors;
  unreadNotifications: number;
  onlineUsers: Record<string, boolean>;
  typingByConv: Record<string, Array<{ userId: string; displayName: string }>>;
  setUser: (user: PublicUserDTO | null) => void;
  setUnreadNotifications: (count: number) => void;
  setThemeMode: (mode: ThemeMode) => void;
  toggleDarkMode: () => void;
  toggleTheme: () => void;
  setUserPresence: (userId: string, online: boolean) => void;
  setTyping: (conversationId: string, userId: string, displayName: string, isTyping: boolean) => void;
  syncSystemColorScheme: () => void;
  hydrate: () => Promise<void>;
  logout: () => Promise<void>;
}

export const useMobileStore = create<MobileState>((set, get) => ({
  user: null,
  hydrated: false,
  themeMode: 'system',
  theme: resolveDark('system') ? 'dark' : 'light',
  darkMode: resolveDark('system'),
  colors: resolveDark('system') ? DARK_COLORS : LIGHT_COLORS,
  unreadNotifications: 0,
  onlineUsers: {},
  typingByConv: {},

  setUser: (user) => {
    set({ user });
    if (user?.id) {
      void ensureAccountCacheIsolation(user.id)
        .then(() => saveCachedUser(user))
        .catch(() => undefined);
    } else {
      void saveCachedUser(null).catch(() => undefined);
    }
  },

  setUnreadNotifications: (count) => set({ unreadNotifications: count }),

  setThemeMode: (mode) => {
    const darkMode = resolveDark(mode);
    set({
      themeMode: mode,
      theme: darkMode ? 'dark' : 'light',
      darkMode,
      colors: darkMode ? DARK_COLORS : LIGHT_COLORS,
    });
  },

  toggleDarkMode: () => {
    const nextMode: ThemeMode = get().darkMode ? 'light' : 'dark';
    set({
      themeMode: nextMode,
      theme: nextMode,
      darkMode: nextMode === 'dark',
      colors: nextMode === 'dark' ? DARK_COLORS : LIGHT_COLORS,
    });
  },

  toggleTheme: () => {
    get().toggleDarkMode();
  },

  setUserPresence: (userId, online) =>
    set((s) => ({ onlineUsers: { ...s.onlineUsers, [userId]: online } })),

  setTyping: (conversationId, userId, displayName, isTyping) =>
    set((s) => {
      const existing = s.typingByConv[conversationId] ?? [];
      const filtered = existing.filter((t) => t.userId !== userId);
      return {
        typingByConv: {
          ...s.typingByConv,
          [conversationId]: isTyping ? [...filtered, { userId, displayName }] : filtered,
        },
      };
    }),

  syncSystemColorScheme: () => {
    if (get().themeMode !== 'system') return;
    const darkMode = resolveDark('system');
    set({
      theme: darkMode ? 'dark' : 'light',
      darkMode,
      colors: darkMode ? DARK_COLORS : LIGHT_COLORS,
    });
  },

  hydrate: async () => {
    try {
      const token = await getAccessToken();
      if (!token) {
        set({ user: null, hydrated: true });
        return;
      }

      // 1. Instant SQLite cached user so Cold Launch opens UI in <50ms even if API is asleep
      const cached = await loadCachedUser().catch(() => null);
      if (cached) {
        set({ user: cached, hydrated: true });
      }

      // 2. Refresh user from API in background / foreground
      try {
        const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/users/me');
        await ensureAccountCacheIsolation(res.user.id);
        await saveCachedUser(res.user).catch(() => undefined);
        set({ user: res.user, hydrated: true });
      } catch {
        const remainingToken = await getAccessToken();
        if (!remainingToken) {
          await clearAllOfflineUserData().catch(() => undefined);
          set({ user: null, hydrated: true });
        } else {
          set((s) => ({ user: s.user, hydrated: true }));
        }
      }
    } catch {
      set({ hydrated: true });
    }
  },

  logout: async () => {
    try {
      await unregisterCampusPushToken();
      await mobileFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Non-fatal if network unavailable during sign out
    }
    disconnectMobileSocket();
    await clearAuthTokens();
    await clearAllOfflineUserData().catch(() => undefined);
    set({ user: null, unreadNotifications: 0 });
  },
}));
