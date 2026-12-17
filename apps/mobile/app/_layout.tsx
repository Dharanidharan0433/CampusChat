import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublicUserDTO } from '@mca/shared';
import { mobileFetch, MobileApiError } from '../src/lib/api';
import { getAccessToken, getRefreshToken } from '../src/lib/authStorage';
import { registerForCampusPushNotifications } from '../src/lib/notifications';
import { ensureAccountCacheIsolation, listOutboundMessages, removeOutboundMessage } from '../src/lib/offlineDb';
import { connectMobileSocket, disconnectMobileSocket } from '../src/lib/socket';
import { useMobileStore } from '../src/stores/useMobileStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
    },
  },
});

async function flushQueuedOutboundMessages() {
  const queued = await listOutboundMessages().catch(() => []);
  for (const item of queued) {
    try {
      await mobileFetch(`/api/v1/conversations/${item.conversationId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          body: item.body,
          attachmentIds: item.attachmentIds,
          replyToId: item.replyToId,
          clientTempId: item.clientTempId,
        }),
      });
      await removeOutboundMessage(item.clientTempId);
      void queryClient.invalidateQueries({ queryKey: ['mobile-messages', item.conversationId] });
      void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
    } catch {
      // Retain remaining queued items until connectivity or auth recovers
      break;
    }
  }
}

function BootstrapShell() {
  const router = useRouter();
  const { setUser, theme, colors, setUserPresence, setTyping, hydrateTheme } = useMobileStore();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      await hydrateTheme().catch(() => undefined);
      try {
        const access = await getAccessToken();
        const refresh = await getRefreshToken();
        if (access || refresh) {
          const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/auth/me');
          if (active) {
            await ensureAccountCacheIsolation(res.user.id).catch(() => undefined);
            setUser(res.user);
            const socket = await connectMobileSocket(res.user.id);
            socket?.on('connect', () => {
              void flushQueuedOutboundMessages();
            });
            socket?.on('presence:update', ({ userId, status }) =>
              setUserPresence(userId, status === 'ONLINE'),
            );
            socket?.on('typing:update', ({ conversationId, userId, displayName, isTyping }) =>
              setTyping(conversationId, userId, displayName, isTyping),
            );
            socket?.on('message:hidden', ({ conversationId }) => {
              void queryClient.invalidateQueries({ queryKey: ['mobile-messages', conversationId] });
              void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
            });
            socket?.on('poll:updated', ({ conversationId }) => {
              void queryClient.invalidateQueries({ queryKey: ['mobile-messages', conversationId] });
            });
            socket?.on('conversation:updated', () => {
              void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
              void queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
            });
            socket?.on('contacts:updated', () => {
              void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] });
            });
            socket?.on('conversation:cleared', ({ conversationId }) => {
              void queryClient.invalidateQueries({ queryKey: ['mobile-messages', conversationId] });
              void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
            });
            socket?.on('conversation:deleted', ({ conversationId }) => {
              void queryClient.invalidateQueries({ queryKey: ['mobile-messages', conversationId] });
              void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
            });
            void flushQueuedOutboundMessages();
            void registerForCampusPushNotifications();
          }
        }
      } catch (err) {
        if (active) {
          setUser(null);
          disconnectMobileSocket();
          if (err instanceof MobileApiError && err.code === 'EMAIL_NOT_VERIFIED') {
            const targetEmail = typeof err.details?.email === 'string' ? err.details.email : '';
            setTimeout(() => {
              router.replace({
                pathname: '/(auth)/verify-email',
                params: targetEmail ? { email: targetEmail } : {},
              });
            }, 0);
          }
        }
      } finally {
        if (active) setReady(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [hydrateTheme, router, setUser, setUserPresence, setTyping]);

  if (!ready) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors.background,
        }}
      >
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <>
      <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <BootstrapShell />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
