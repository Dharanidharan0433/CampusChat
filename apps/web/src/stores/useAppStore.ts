import { create } from 'zustand';
import type { PublicUserDTO } from '@mca/shared';
import { setOfflineFilesOwner } from '../lib/offlineFiles';

export type ThemeMode = 'dark' | 'light';

interface TypingEntry {
  userId: string;
  displayName: string;
  at: number;
}

const TYPING_TTL_MS = 3200;
const typingExpiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastTypingEventAt = new Map<string, number>();

function clearAllTypingTimers() {
  for (const t of typingExpiryTimers.values()) clearTimeout(t);
  typingExpiryTimers.clear();
  lastTypingEventAt.clear();
}

export interface LocalPendingMessage {
  clientTempId: string;
  conversationId: string;
  body: string;
  attachmentIds: string[];
  replyToId?: string | null;
  status: 'SENDING' | 'FAILED';
  error?: string;
  createdAt: string;
}

function readPendingFromStorage(userId: string | null): Record<string, LocalPendingMessage[]> {
  if (typeof window === 'undefined' || !userId) return {};
  try {
    const raw = window.localStorage.getItem(`mca_pending_${userId}`);
    return raw ? (JSON.parse(raw) as Record<string, LocalPendingMessage[]>) : {};
  } catch {
    return {};
  }
}

function writePendingToStorage(userId: string | null, data: Record<string, LocalPendingMessage[]>): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`mca_pending_${userId}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function readDraftsFromStorage(userId: string | null): Record<string, string> {
  if (typeof window === 'undefined' || !userId) return {};
  try {
    const raw = window.localStorage.getItem(`mca_drafts_${userId}`);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeDraftsToStorage(userId: string | null, data: Record<string, string>): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`mca_drafts_${userId}`, JSON.stringify(data));
  } catch {
    // Ignore
  }
}

interface AppState {
  user: PublicUserDTO | null;
  theme: ThemeMode;
  isMobileNavOpen: boolean;
  isDetailsOpen: boolean;
  onlineUsers: Record<string, boolean>;
  typingByConv: Record<string, TypingEntry[]>;
  pendingByConv: Record<string, LocalPendingMessage[]>;
  draftsByConv: Record<string, string>;

  setUser: (user: PublicUserDTO | null) => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setMobileNavOpen: (open: boolean) => void;
  setDetailsOpen: (open: boolean) => void;
  setUserPresence: (userId: string, isOnline: boolean) => void;
  setTyping: (conversationId: string, userId: string, displayName: string, isTyping: boolean, at?: number) => void;
  clearConversationTyping: (conversationId: string) => void;
  clearAllTyping: () => void;
  setDraft: (conversationId: string, text: string) => void;
  addPendingMessage: (msg: LocalPendingMessage) => void;
  markPendingFailed: (conversationId: string, clientTempId: string, error: string) => void;
  removePendingMessage: (conversationId: string, clientTempId: string) => void;
  resetSessionState: () => void;
}

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const stored = window.localStorage.getItem('mca_theme');
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export const useAppStore = create<AppState>((set) => ({
  user: null,
  theme: getInitialTheme(),
  isMobileNavOpen: false,
  isDetailsOpen: false,
  onlineUsers: {},
  typingByConv: {},
  pendingByConv: {},
  draftsByConv: {},

  setUser: (user) => {
    setOfflineFilesOwner(user?.id ?? null);
    set({
      user,
      pendingByConv: readPendingFromStorage(user?.id ?? null),
      draftsByConv: readDraftsFromStorage(user?.id ?? null),
    });
  },
  setTheme: (theme) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('mca_theme', theme);
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    set({ theme });
  },
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('mca_theme', next);
        document.documentElement.classList.toggle('dark', next === 'dark');
      }
      return { theme: next };
    }),
  setMobileNavOpen: (isMobileNavOpen) => set({ isMobileNavOpen }),
  setDetailsOpen: (isDetailsOpen) => set({ isDetailsOpen }),
  setUserPresence: (userId, isOnline) =>
    set((state) => ({
      onlineUsers: { ...state.onlineUsers, [userId]: isOnline },
    })),
  setTyping: (conversationId, userId, displayName, isTyping, at = Date.now()) => {
    const key = `${conversationId}:${userId}`;
    const prevAt = lastTypingEventAt.get(key) ?? 0;
    if (at < prevAt) return;
    lastTypingEventAt.set(key, at);

    const existingTimer = typingExpiryTimers.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
      typingExpiryTimers.delete(key);
    }

    if (isTyping) {
      const timer = setTimeout(() => {
        typingExpiryTimers.delete(key);
        set((state) => ({
          typingByConv: {
            ...state.typingByConv,
            [conversationId]: (state.typingByConv[conversationId] ?? []).filter((t) => t.userId !== userId),
          },
        }));
      }, TYPING_TTL_MS);
      typingExpiryTimers.set(key, timer);
    }

    set((state) => {
      const current = state.typingByConv[conversationId] ?? [];
      const filtered = current.filter((t) => t.userId !== userId);
      const next = isTyping ? [...filtered, { userId, displayName, at }] : filtered;
      return {
        typingByConv: {
          ...state.typingByConv,
          [conversationId]: next,
        },
      };
    });
  },
  clearConversationTyping: (conversationId) => {
    for (const [key, timer] of typingExpiryTimers.entries()) {
      if (key.startsWith(`${conversationId}:`)) {
        clearTimeout(timer);
        typingExpiryTimers.delete(key);
      }
    }
    set((state) => {
      if (!state.typingByConv[conversationId]?.length) return state;
      const next = { ...state.typingByConv };
      delete next[conversationId];
      return { typingByConv: next };
    });
  },
  clearAllTyping: () => {
    clearAllTypingTimers();
    set({ typingByConv: {} });
  },
  setDraft: (conversationId, text) =>
    set((state) => {
      const next = { ...state.draftsByConv };
      if (!text) {
        delete next[conversationId];
      } else {
        next[conversationId] = text;
      }
      writeDraftsToStorage(state.user?.id ?? null, next);
      return { draftsByConv: next };
    }),
  addPendingMessage: (msg) =>
    set((state) => {
      const next = {
        ...state.pendingByConv,
        [msg.conversationId]: [
          ...(state.pendingByConv[msg.conversationId] ?? []).filter(
            (m) => m.clientTempId !== msg.clientTempId,
          ),
          msg,
        ],
      };
      writePendingToStorage(state.user?.id ?? null, next);
      return { pendingByConv: next };
    }),
  markPendingFailed: (conversationId, clientTempId, error) =>
    set((state) => {
      const next = {
        ...state.pendingByConv,
        [conversationId]: (state.pendingByConv[conversationId] ?? []).map((m) =>
          m.clientTempId === clientTempId ? { ...m, status: 'FAILED' as const, error } : m,
        ),
      };
      writePendingToStorage(state.user?.id ?? null, next);
      return { pendingByConv: next };
    }),
  removePendingMessage: (conversationId, clientTempId) =>
    set((state) => {
      const next = {
        ...state.pendingByConv,
        [conversationId]: (state.pendingByConv[conversationId] ?? []).filter(
          (m) => m.clientTempId !== clientTempId,
        ),
      };
      writePendingToStorage(state.user?.id ?? null, next);
      return { pendingByConv: next };
    }),
  resetSessionState: () => {
    clearAllTypingTimers();
    setOfflineFilesOwner(null);
    set({
      user: null,
      isMobileNavOpen: false,
      isDetailsOpen: false,
      onlineUsers: {},
      typingByConv: {},
      pendingByConv: {},
      draftsByConv: {},
    });
  },
}));
