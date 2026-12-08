import { Appearance } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import type { PublicUserDTO } from '@mca/shared';
import { DARK_COLORS, LIGHT_COLORS, type AppColors } from '../lib/theme';

interface TypingEntry {
  userId: string;
  displayName: string;
}

const THEME_KEY = 'campuschat_mobile_theme';

interface MobileState {
  user: PublicUserDTO | null;
  theme: 'light' | 'dark';
  colors: AppColors;
  onlineUsers: Record<string, boolean>;
  typingByConv: Record<string, TypingEntry[]>;

  setUser: (user: PublicUserDTO | null) => void;
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
  hydrateTheme: () => Promise<void>;
  setUserPresence: (userId: string, isOnline: boolean) => void;
  setTyping: (conversationId: string, userId: string, displayName: string, isTyping: boolean) => void;
  resetSession: () => void;
}

const systemScheme = Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';

export const useMobileStore = create<MobileState>((set) => ({
  user: null,
  theme: systemScheme,
  colors: systemScheme === 'dark' ? DARK_COLORS : LIGHT_COLORS,
  onlineUsers: {},
  typingByConv: {},

  setUser: (user) => set({ user }),
  setTheme: (theme) => {
    SecureStore.setItemAsync(THEME_KEY, theme).catch(() => undefined);
    set({
      theme,
      colors: theme === 'dark' ? DARK_COLORS : LIGHT_COLORS,
    });
  },
  toggleTheme: () =>
    set((state) => {
      const next = state.theme === 'dark' ? 'light' : 'dark';
      SecureStore.setItemAsync(THEME_KEY, next).catch(() => undefined);
      return {
        theme: next,
        colors: next === 'dark' ? DARK_COLORS : LIGHT_COLORS,
      };
    }),
  hydrateTheme: async () => {
    try {
      const saved = await SecureStore.getItemAsync(THEME_KEY);
      if (saved === 'light' || saved === 'dark') {
        set({
          theme: saved,
          colors: saved === 'dark' ? DARK_COLORS : LIGHT_COLORS,
        });
      }
    } catch {
      // Ignore secure store errors
    }
  },
  setUserPresence: (userId, isOnline) =>
    set((state) => ({
      onlineUsers: { ...state.onlineUsers, [userId]: isOnline },
    })),
  setTyping: (conversationId, userId, displayName, isTyping) =>
    set((state) => {
      const current = state.typingByConv[conversationId] ?? [];
      const filtered = current.filter((t) => t.userId !== userId);
      const next = isTyping ? [...filtered, { userId, displayName }] : filtered;
      return {
        typingByConv: {
          ...state.typingByConv,
          [conversationId]: next,
        },
      };
    }),
  resetSession: () =>
    set({
      user: null,
      onlineUsers: {},
      typingByConv: {},
    }),
}));
