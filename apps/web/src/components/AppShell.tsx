import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BookOpen,
  Calendar,
  CheckCheck,
  Megaphone,
  MessageSquare,
  Moon,
  Search,
  Settings,
  Sun,
  Users,
} from 'lucide-react';
import type { MessageDTO, NotificationDTO, PollDTO, PublicUserDTO } from '@mca/shared';
import { apiFetch } from '../lib/api';
import { connectSocket } from '../lib/socket';
import { useAppStore } from '../stores/useAppStore';
import { Avatar, CampusChatLogo } from './ui';

// Strictly 4 primary navigation tabs matching the mobile-first product architecture
const PRIMARY_TABS = [
  { to: '/chats', label: 'Chats', icon: MessageSquare },
  { to: '/subjects', label: 'Subjects', icon: BookOpen },
  { to: '/updates', label: 'Updates', icon: Megaphone },
  { to: '/settings', label: 'Settings', icon: Settings },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    user,
    theme,
    toggleTheme,
    setUserPresence,
    setTyping,
  } = useAppStore();

  const [globalSearch, setGlobalSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [notifOpen]);

  const notificationsQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiFetch<{ notifications: NotificationDTO[]; unreadCount: number }>('/api/v1/notifications'),
  });

  const globalSearchQuery = useQuery({
    queryKey: ['global-search', globalSearch],
    queryFn: () =>
      apiFetch<{ messages: MessageDTO[] }>(
        `/api/v1/search/messages?q=${encodeURIComponent(globalSearch)}&limit=8`,
      ),
    enabled: globalSearch.trim().length >= 2,
  });

  useEffect(() => {
    if (!user) return;
    const socket = connectSocket(user.id);

    let flushingOutbox = false;

    const onMessageNew = ({
      message,
      clientTempId,
    }: {
      message: MessageDTO;
      clientTempId?: string;
    }) => {
      useAppStore
        .getState()
        .setTyping(
          message.conversationId,
          message.senderId,
          message.sender.displayName,
          false,
          Date.now(),
        );
      const matchedTempId = clientTempId ?? message.clientMessageId ?? null;
      if (matchedTempId) {
        useAppStore.getState().removePendingMessage(message.conversationId, matchedTempId);
      }
      let cachedUpdated = false;
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', message.conversationId],
        (prev) => {
          if (!prev) return prev;
          cachedUpdated = true;
          if (
            prev.messages.some(
              (m) => m.id === message.id || (matchedTempId && m.clientMessageId === matchedTempId),
            )
          ) {
            return prev;
          }
          return { ...prev, messages: [...prev.messages, message] };
        },
      );
      if (!cachedUpdated) {
        void queryClient.invalidateQueries({ queryKey: ['messages', message.conversationId] });
      }
      let convFoundInCache = false;
      queryClient.setQueriesData<{ conversations: Array<{ id: string; lastMessage: MessageDTO | null; lastMessageAt: string | null; unreadCount: number; pinnedAt: string | null }> }>(
        { queryKey: ['conversations'] },
        (prev) => {
          if (!prev) return prev;
          const idx = prev.conversations.findIndex((c) => c.id === message.conversationId);
          if (idx === -1) return prev;
          convFoundInCache = true;
          const target = prev.conversations[idx]!;
          const updated = {
            ...target,
            lastMessage: message,
            lastMessageAt: message.createdAt,
            unreadCount: message.senderId !== user.id ? target.unreadCount + 1 : target.unreadCount,
          };
          const remaining = prev.conversations.filter((c) => c.id !== message.conversationId);
          const next = [updated, ...remaining];
          next.sort((a, b) => {
            const pinA = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
            const pinB = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
            if (pinA !== pinB) return pinB - pinA;
            const timeA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
            const timeB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
            return timeB - timeA;
          });
          return { ...prev, conversations: next };
        },
      );
      if (!convFoundInCache) {
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      }
      if (message.senderId !== user.id) {
        socket.emit('message:delivered', {
          conversationId: message.conversationId,
          messageIds: [message.id],
        });
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      }
    };

    const onMessageUpdated = ({ message }: { message: MessageDTO }) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', message.conversationId],
        (prev) =>
          prev
            ? { ...prev, messages: prev.messages.map((m) => (m.id === message.id ? message : m)) }
            : prev,
      );
      void queryClient.invalidateQueries({ queryKey: ['pins', message.conversationId] });
    };

    const onMessageDeleted = ({
      conversationId,
      messageId,
      deletedAt,
    }: {
      conversationId: string;
      messageId: string;
      deletedAt: string;
    }) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', conversationId],
        (prev) =>
          prev
            ? {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === messageId ? { ...m, deletedAt, body: '', attachments: [], poll: null } : m,
                ),
              }
            : prev,
      );
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    };

    const onMessageHidden = ({
      conversationId,
      messageId,
    }: {
      conversationId: string;
      messageId: string;
    }) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', conversationId],
        (prev) =>
          prev ? { ...prev, messages: prev.messages.filter((m) => m.id !== messageId) } : prev,
      );
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    };

    const onPollUpdated = ({
      conversationId,
      messageId,
      poll,
    }: {
      conversationId: string;
      messageId: string;
      poll: PollDTO;
    }) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', conversationId],
        (prev) =>
          prev
            ? {
                ...prev,
                messages: prev.messages.map((m) => (m.id === messageId ? { ...m, poll } : m)),
              }
            : prev,
      );
      void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
    };

    const onConversationCleared = ({ conversationId }: { conversationId: string }) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', conversationId],
        { messages: [], nextCursor: null },
      );
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    };

    const onConversationDeleted = ({ conversationId }: { conversationId: string }) => {
      queryClient.removeQueries({ queryKey: ['messages', conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    };

    const onReactionUpdate = (payload: {
      conversationId: string;
      messageId: string;
      reactions: MessageDTO['reactions'];
    }) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', payload.conversationId],
        (prev) =>
          prev
            ? {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === payload.messageId ? { ...m, reactions: payload.reactions } : m,
                ),
              }
            : prev,
      );
    };

    const onTyping = (payload: {
      conversationId: string;
      userId: string;
      displayName: string;
      isTyping: boolean;
      at?: number;
    }) => {
      setTyping(payload.conversationId, payload.userId, payload.displayName, payload.isTyping, payload.at);
    };

    const onSocketDisconnect = () => {
      useAppStore.getState().clearAllTyping();
    };

    const onReceipt = (payload: {
      conversationId: string;
      userId: string;
      messageIds: string[];
      status: 'DELIVERED' | 'READ';
    }) => {
      queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
        ['messages', payload.conversationId],
        (prev) => {
          if (!prev) return prev;
          const idSet = new Set(payload.messageIds);
          return {
            ...prev,
            messages: prev.messages.map((m) => {
              if (!idSet.has(m.id)) return m;
              const delivered = new Set(m.receipts.deliveredToUserIds);
              const read = new Set(m.receipts.readByUserIds);
              delivered.add(payload.userId);
              if (payload.status === 'READ') read.add(payload.userId);
              return {
                ...m,
                receipts: {
                  deliveredToUserIds: Array.from(delivered),
                  readByUserIds: Array.from(read),
                  deliveredCount: delivered.size,
                  readCount: read.size,
                },
              };
            }),
          };
        },
      );
    };

    const onPresence = (payload: { userId: string; status: 'ONLINE' | 'OFFLINE' }) => {
      setUserPresence(payload.userId, payload.status === 'ONLINE');
    };

    const onNotification = (payload: { notification: NotificationDTO }) => {
      queryClient.setQueryData<{ notifications: NotificationDTO[]; unreadCount: number }>(
        ['notifications'],
        (prev) => {
          if (!prev) {
            return { notifications: [payload.notification], unreadCount: 1 };
          }
          if (prev.notifications.some((n) => n.id === payload.notification.id)) {
            return prev;
          }
          return {
            notifications: [payload.notification, ...prev.notifications],
            unreadCount: prev.unreadCount + 1,
          };
        },
      );
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    };

    const onConversationUpdated = () => {
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['communities'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    };

    const onContactsUpdated = () => {
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    };

    const onAnnouncementSync = ({ communityId }: { communityId: string }) => {
      void queryClient.invalidateQueries({ queryKey: ['updates'] });
      void queryClient.invalidateQueries({ queryKey: ['subject-announcements', communityId] });
    };

    const onProfileUpdated = (payload: { userId?: string }) => {
      if (payload.userId === user.id) {
        void apiFetch<{ user: PublicUserDTO }>('/api/v1/auth/me')
          .then((res) => useAppStore.getState().setUser(res.user))
          .catch(() => undefined);
      }
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['communities'] });
    };

    const onConnect = () => {
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['communities'] });
      void queryClient.invalidateQueries({ queryKey: ['messages'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });

      if (flushingOutbox) return;
      flushingOutbox = true;

      // Automatically flush locally persisted offline outbound messages upon reconnect
      const state = useAppStore.getState();
      const entries = Object.values(state.pendingByConv).flat();
      let remaining = entries.filter((p) => p.status === 'FAILED' || p.status === 'SENDING').length;
      if (remaining === 0) {
        flushingOutbox = false;
        return;
      }
      for (const pending of entries) {
        if (pending.status === 'FAILED' || pending.status === 'SENDING') {
          socket.emit(
            'message:send',
            {
              conversationId: pending.conversationId,
              body: pending.body,
              attachmentIds: pending.attachmentIds,
              replyToId: pending.replyToId ?? null,
              clientTempId: pending.clientTempId,
            },
            (ack) => {
              remaining -= 1;
              if (remaining <= 0) flushingOutbox = false;
              if (ack.ok && ack.data) {
                const delivered = ack.data.message;
                queryClient.setQueryData<{ messages: MessageDTO[]; nextCursor: string | null }>(
                  ['messages', pending.conversationId],
                  (prev) => {
                    if (!prev) return { messages: [delivered], nextCursor: null };
                    if (
                      prev.messages.some(
                        (m) =>
                          m.id === delivered.id || m.clientMessageId === pending.clientTempId,
                      )
                    ) {
                      return prev;
                    }
                    return { ...prev, messages: [...prev.messages, delivered] };
                  },
                );
                state.removePendingMessage(pending.conversationId, pending.clientTempId);
              }
            },
          );
        }
      }
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onSocketDisconnect);
    socket.on('message:new', onMessageNew);
    socket.on('message:updated', onMessageUpdated);
    socket.on('message:deleted', onMessageDeleted);
    socket.on('message:hidden', onMessageHidden);
    socket.on('poll:updated', onPollUpdated);
    socket.on('reaction:update', onReactionUpdate);
    socket.on('typing:update', onTyping);
    socket.on('receipt:update', onReceipt);
    socket.on('presence:update', onPresence);
    socket.on('notification:new', onNotification);
    socket.on('conversation:updated', onConversationUpdated);
    socket.on('contacts:updated', onContactsUpdated);
    socket.on('conversation:cleared', onConversationCleared);
    socket.on('conversation:deleted', onConversationDeleted);
    socket.on('announcement:new', onAnnouncementSync);
    socket.on('announcement:updated', onAnnouncementSync);
    socket.on('announcement:deleted', onAnnouncementSync);
    socket.on('announcement:read', onAnnouncementSync);
    socket.on('profile:updated', onProfileUpdated);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        useAppStore.getState().clearAllTyping();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      socket.off('connect', onConnect);
      socket.off('disconnect', onSocketDisconnect);
      socket.off('message:new', onMessageNew);
      socket.off('message:updated', onMessageUpdated);
      socket.off('message:deleted', onMessageDeleted);
      socket.off('message:hidden', onMessageHidden);
      socket.off('poll:updated', onPollUpdated);
      socket.off('reaction:update', onReactionUpdate);
      socket.off('typing:update', onTyping);
      socket.off('receipt:update', onReceipt);
      socket.off('presence:update', onPresence);
      socket.off('notification:new', onNotification);
      socket.off('conversation:updated', onConversationUpdated);
      socket.off('contacts:updated', onContactsUpdated);
      socket.off('conversation:cleared', onConversationCleared);
      socket.off('conversation:deleted', onConversationDeleted);
      socket.off('announcement:new', onAnnouncementSync);
      socket.off('announcement:updated', onAnnouncementSync);
      socket.off('announcement:deleted', onAnnouncementSync);
      socket.off('announcement:read', onAnnouncementSync);
      socket.off('profile:updated', onProfileUpdated);
    };
  }, [user, queryClient, setTyping, setUserPresence]);

  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;

  return (
    <div className="h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--text-main)] overflow-hidden">
      {/* Compact Top App Bar */}
      <header className="h-14 shrink-0 border-b border-[var(--border-color)] bg-[var(--bg-surface)] px-3 sm:px-5 flex items-center justify-between gap-3 z-30">
        <Link to="/chats" className="flex items-center shrink-0">
          <CampusChatLogo size="sm" />
        </Link>

        {/* Global Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-5 h-5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="search"
            value={globalSearch}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder="Search messages..."
            aria-label="Global message search"
            className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-subtle)] pl-10 pr-3 py-1.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
          />
          {searchFocused && globalSearch.trim().length >= 2 && (
            <div className="absolute left-0 right-0 top-11 z-50 surface-panel rounded-xl shadow-xl p-2 max-h-72 overflow-y-auto">
              {globalSearchQuery.isLoading ? (
                <div className="text-sm text-slate-500 p-2">Searching...</div>
              ) : globalSearchQuery.data?.messages.length === 0 ? (
                <div className="text-sm text-slate-500 p-2">No authorized messages matched &ldquo;{globalSearch}&rdquo;.</div>
              ) : (
                <ul className="space-y-1">
                  {globalSearchQuery.data?.messages.map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setGlobalSearch('');
                          navigate(`/chats?conversationId=${m.conversationId}`);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--bg-subtle)] text-sm"
                      >
                        <div className="font-semibold flex items-center justify-between">
                          <span>{m.sender.displayName}</span>
                          <span className="text-xs text-[var(--text-muted)]">{new Date(m.createdAt).toLocaleDateString()}</span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300 truncate">{m.body}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Top Bar Quick Actions */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <Link
            to="/contacts"
            aria-label="Contacts"
            title="Contacts"
            className="hidden sm:inline-flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)] transition"
          >
            <Users className="w-5 h-5" />
          </Link>
          <Link
            to="/calendar"
            aria-label="Calendar and deadlines"
            title="Deadlines & Calendar"
            className="hidden sm:inline-flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)] transition"
          >
            <Calendar className="w-5 h-5" />
          </Link>
          <div ref={notifContainerRef} className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Notifications"
              aria-expanded={notifOpen}
              className="relative min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)] transition"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#2563EB] text-white text-xs font-bold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            {notifOpen && (
              <div
                role="dialog"
                aria-label="Notifications panel"
                className="absolute right-0 top-12 z-50 w-80 sm:w-96 surface-panel rounded-2xl shadow-2xl border border-[var(--border-color)] overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm">Notifications</span>
                  <div className="flex items-center gap-3">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch('/api/v1/notifications/read-all', { method: 'POST' });
                          await queryClient.invalidateQueries({ queryKey: ['notifications'] });
                          await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:underline"
                      >
                        <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                      </button>
                    )}
                    <Link
                      to="/notifications"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-main)]"
                    >
                      View all
                    </Link>
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-color)]">
                  {!(notificationsQuery.data?.notifications?.length) ? (
                    <div className="p-5 text-center text-sm text-[var(--text-muted)]">
                      You are all caught up.
                    </div>
                  ) : (
                    notificationsQuery.data.notifications.slice(0, 8).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={async () => {
                          if (!n.readAt) {
                            await apiFetch(`/api/v1/notifications/${n.id}/read`, { method: 'PATCH' });
                            await queryClient.invalidateQueries({ queryKey: ['notifications'] });
                            await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
                          }
                          setNotifOpen(false);
                          if (n.linkUrl) navigate(n.linkUrl);
                        }}
                        className={`w-full text-left px-4 py-3 hover:bg-[var(--bg-subtle)] transition ${
                          !n.readAt ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold">{n.title}</span>
                          {!n.readAt && <span className="w-2 h-2 rounded-full bg-[#2563EB] mt-1.5 shrink-0" />}
                        </div>
                        <p className="text-xs text-[var(--text-muted)] line-clamp-2 mt-0.5">{n.body}</p>
                        <span className="text-[11px] text-[var(--text-muted)] mt-1 block">
                          {new Date(n.createdAt).toLocaleString()}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-subtle)] transition"
          >
            {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>

          <Link
            to="/settings"
            aria-label="Open settings"
            className="hidden sm:flex min-h-[44px] items-center gap-2 pl-1.5 pr-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)] transition"
          >
            <Avatar name={user?.displayName ?? 'User'} src={user?.avatarUrl} size="sm" online={user?.showOnlineStatus} />
          </Link>
        </div>
      </header>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Desktop & Tablet 4-Tab Primary Rail */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex w-[84px] border-r border-[var(--border-color)] bg-[var(--bg-surface)] flex-col py-4 px-2 gap-2 shrink-0"
        >
          {PRIMARY_TABS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 px-1.5 py-2.5 min-h-[54px] rounded-xl text-[13px] font-medium transition ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-300 font-semibold'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)]'
                }`
              }
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>

        {/* Main Workspace */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          {children}
        </div>
      </div>

      {/* Mobile 4-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden h-16 shrink-0 border-t border-[var(--border-color)] bg-[var(--bg-surface)] grid grid-cols-4 px-1 z-30"
      >
        {PRIMARY_TABS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-1 min-h-[48px] text-[13px] font-medium transition ${
                isActive
                  ? 'text-[#2563EB] dark:text-blue-400 font-semibold'
                  : 'text-[var(--text-muted)]'
              }`
            }
          >
            <Icon className="w-5 h-5" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
