import { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Appearance, AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { ConversationDTO, MessageDTO, PublicUserDTO } from '@mca/shared';
import { mobileFetch } from '../src/lib/api';
import { removeOutboundMessage } from '../src/lib/offlineDb';
import {
  registerForCampusPushNotifications,
  subscribeNotificationResponses,
} from '../src/lib/notifications';
import { connectMobileSocket, disconnectMobileSocket } from '../src/lib/socket';
import { useMobileStore } from '../src/stores/useMobileStore';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 15 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export default function RootLayout() {
  const router = useRouter();
  const { hydrated, user, darkMode, colors, hydrate, syncSystemColorScheme } = useMobileStore();

  useEffect(() => {
    void hydrate().finally(() => {
      void SplashScreen.hideAsync().catch(() => undefined);
    });
  }, [hydrate]);

  useEffect(() => {
    const sub = Appearance.addChangeListener(() => {
      syncSystemColorScheme();
    });
    return () => sub.remove();
  }, [syncSystemColorScheme]);

  useEffect(() => {
    const unsubNotif = subscribeNotificationResponses((route) => {
      if (user?.id) {
        router.push(route as never);
      }
    });
    return unsubNotif;
  }, [router, user?.id]);

  useEffect(() => {
    if (!user?.id) {
      disconnectMobileSocket();
      return;
    }

    let mounted = true;
    let cleanupSocketHandlers: (() => void) | null = null;
    let lastResumeRefreshAt = 0;

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        useMobileStore.getState().clearAllTyping();
        return;
      }
      if (mounted) {
        void connectMobileSocket(user.id);
        if (Date.now() - lastResumeRefreshAt > 60_000) {
          lastResumeRefreshAt = Date.now();
          void queryClient.invalidateQueries({
            queryKey: ['mobile-conversations'],
            refetchType: 'active',
          });
        }
      }
    });

    void connectMobileSocket(user.id).then((socket) => {
      if (!socket || !mounted) return;

      const onMessageNew = (payload: { message: MessageDTO; clientTempId?: string }) => {
        const convId = payload.message.conversationId;
        useMobileStore
          .getState()
          .setTyping(convId, payload.message.senderId, payload.message.sender.displayName, false, Date.now());
        const matchTempId = payload.clientTempId ?? payload.message.clientMessageId ?? null;
        if (matchTempId) {
          void removeOutboundMessage(matchTempId).catch(() => undefined);
        }
        queryClient.setQueryData<{
          conversation?: ConversationDTO;
          messages: MessageDTO[];
          nextCursor: string | null;
        }>(['mobile-messages', convId], (old) => {
          if (!old) return old;
          const filtered = old.messages.filter(
            (m) =>
              m.id !== payload.message.id &&
              (!matchTempId || (m.id !== matchTempId && m.clientMessageId !== matchTempId)),
          );
          return { ...old, messages: [...filtered, payload.message] };
        });

        queryClient.setQueryData<{ conversations: ConversationDTO[] }>(['mobile-conversations'], (old) => {
          if (!old) return old;
          let found = false;
          const nextList = old.conversations.map((conv) => {
            if (conv.id !== convId) return conv;
            found = true;
            const isFromOther = payload.message.sender.id !== user.id;
            return {
              ...conv,
              lastMessage: payload.message,
              updatedAt: payload.message.createdAt,
              lastMessageAt: payload.message.createdAt,
              unreadCount: isFromOther ? conv.unreadCount + 1 : conv.unreadCount,
            };
          });
          if (!found) {
            void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
            return old;
          }
          return { conversations: nextList };
        });
      };

      const onMessageUpdated = (payload: { message: MessageDTO }) => {
        const convId = payload.message.conversationId;
        queryClient.setQueryData<{
          conversation?: ConversationDTO;
          messages: MessageDTO[];
          nextCursor: string | null;
        }>(['mobile-messages', convId], (old) => {
          if (!old) return old;
          return {
            ...old,
            messages: old.messages.map((m) => (m.id === payload.message.id ? payload.message : m)),
          };
        });
        void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
      };

      const onMessageDeleted = (payload: { conversationId: string; messageId: string }) => {
        queryClient.setQueryData<{
          conversation?: ConversationDTO;
          messages: MessageDTO[];
          nextCursor: string | null;
        }>(['mobile-messages', payload.conversationId], (old) => {
          if (!old) return old;
          return {
            ...old,
            messages: old.messages.map((m) =>
              m.id === payload.messageId
                ? { ...m, deletedAt: new Date().toISOString(), body: 'This message was deleted', attachments: [] }
                : m,
            ),
          };
        });
      };

      const onConversationUpdated = () => {
        void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
        void queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
      };

      const onReceiptUpdate = (payload: {
        conversationId: string;
        userId: string;
        messageIds: string[];
        status: 'DELIVERED' | 'READ';
      }) => {
        const idSet = new Set(payload.messageIds);
        queryClient.setQueryData<{
          conversation?: ConversationDTO;
          messages: MessageDTO[];
          nextCursor: string | null;
        }>(['mobile-messages', payload.conversationId], (old) => {
          if (!old) return old;
          return {
            ...old,
            messages: old.messages.map((m) => {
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
        });
      };

      const onProfileUpdated = (payload: { userId?: string }) => {
        if (payload.userId === user.id) {
          void mobileFetch<{ user: PublicUserDTO }>('/api/v1/auth/me')
            .then((res) => useMobileStore.getState().setUser(res.user))
            .catch(() => undefined);
        }
        void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
        void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] });
        void queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
      };

      const onNotification = () => {
        void queryClient.invalidateQueries({ queryKey: ['mobile-notifications'] });
      };

      const onPresenceUpdate = (evt: { userId: string; status: 'ONLINE' | 'OFFLINE' }) => {
        useMobileStore.getState().setUserPresence(evt.userId, evt.status === 'ONLINE');
      };

      const onTypingUpdate = (evt: {
        conversationId: string;
        userId: string;
        displayName: string;
        isTyping: boolean;
        at?: number;
      }) => {
        useMobileStore.getState().setTyping(evt.conversationId, evt.userId, evt.displayName, evt.isTyping, evt.at);
      };

      const onDisconnect = () => {
        useMobileStore.getState().clearAllTyping();
      };

      const onContactsUpdated = () => {
        void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] });
      };

      const onAnnouncementSync = ({ communityId }: { communityId: string }) => {
        void queryClient.invalidateQueries({ queryKey: ['mobile-updates'] });
        void queryClient.invalidateQueries({ queryKey: ['mobile-announcements', communityId] });
      };

      socket.on('message:new', onMessageNew);
      socket.on('message:updated', onMessageUpdated);
      socket.on('message:deleted', onMessageDeleted);
      socket.on('conversation:updated', onConversationUpdated);
      socket.on('conversation:deleted', onConversationUpdated);
      socket.on('presence:update', onPresenceUpdate);
      socket.on('typing:update', onTypingUpdate);
      socket.on('disconnect', onDisconnect);
      socket.on('contacts:updated', onContactsUpdated);
      socket.on('notification:new', onNotification);
      socket.on('announcement:new', onAnnouncementSync);
      socket.on('announcement:updated', onAnnouncementSync);
      socket.on('announcement:deleted', onAnnouncementSync);
      socket.on('announcement:read', onAnnouncementSync);
      socket.on('receipt:update', onReceiptUpdate);
      socket.on('profile:updated', onProfileUpdated);

      cleanupSocketHandlers = () => {
        socket.off('message:new', onMessageNew);
        socket.off('message:updated', onMessageUpdated);
        socket.off('message:deleted', onMessageDeleted);
        socket.off('conversation:updated', onConversationUpdated);
        socket.off('conversation:deleted', onConversationUpdated);
        socket.off('presence:update', onPresenceUpdate);
        socket.off('typing:update', onTypingUpdate);
        socket.off('disconnect', onDisconnect);
        socket.off('contacts:updated', onContactsUpdated);
        socket.off('notification:new', onNotification);
        socket.off('announcement:new', onAnnouncementSync);
        socket.off('announcement:updated', onAnnouncementSync);
        socket.off('announcement:deleted', onAnnouncementSync);
        socket.off('announcement:read', onAnnouncementSync);
        socket.off('receipt:update', onReceiptUpdate);
        socket.off('profile:updated', onProfileUpdated);
      };
    });

    void registerForCampusPushNotifications();

    return () => {
      mounted = false;
      appStateSub.remove();
      cleanupSocketHandlers?.();
    };
  }, [user?.id]);

  if (!hydrated) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style={darkMode ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.surface },
            headerTintColor: colors.text,
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="(auth)/login" options={{ headerShown: false }} />
          <Stack.Screen name="(auth)/register" options={{ headerShown: false }} />
          <Stack.Screen name="(auth)/verify-email" options={{ title: 'Verify Email' }} />
          <Stack.Screen name="(auth)/forgot-password" options={{ title: 'Reset Password' }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="contacts" options={{ title: 'Contacts' }} />
          <Stack.Screen name="chat/[id]" options={{ title: 'Conversation' }} />
          <Stack.Screen name="subject/[id]" options={{ title: 'Subject Workspace' }} />
        </Stack>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
