import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { mobileFetch } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

let registeredToken: string | null = null;

export async function registerForCampusPushNotifications(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'CampusChat Alerts',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;

    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const tokenRes = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    registeredToken = tokenRes.data;

    await mobileFetch('/api/v1/users/push-token', {
      method: 'POST',
      body: JSON.stringify({
        token: registeredToken,
        platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
      }),
    });

    return registeredToken;
  } catch {
    return null;
  }
}

export async function unregisterCampusPushToken(): Promise<void> {
  if (!registeredToken) return;
  try {
    await mobileFetch('/api/v1/users/push-token', {
      method: 'DELETE',
      body: JSON.stringify({ token: registeredToken }),
    });
  } catch {
    // Non-fatal cleanup
  } finally {
    registeredToken = null;
  }
}

export function resolveNotificationLinkRoute(linkUrl?: string | null): string | null {
  if (!linkUrl) return null;
  const trimmed = linkUrl.trim();
  if (trimmed.startsWith('/chat/')) return trimmed;
  if (trimmed.startsWith('/subjects/')) return trimmed.replace('/subjects/', '/subject/');
  if (trimmed.startsWith('/library')) return '/(tabs)/library';
  if (trimmed.startsWith('/messages')) {
    const match = /[?&](?:conv|conversationId)=([^&]+)/.exec(trimmed);
    return match ? `/chat/${decodeURIComponent(match[1]!)}` : '/(tabs)/chats';
  }
  return null;
}

export function subscribeNotificationResponses(onRoute: (route: string) => void): () => void {
  void Notifications.getLastNotificationResponseAsync()
    .then((resp) => {
      const data = resp?.notification.request.content.data as { linkUrl?: string; conversationId?: string } | undefined;
      const target = data?.conversationId
        ? `/chat/${data.conversationId}`
        : resolveNotificationLinkRoute(data?.linkUrl);
      if (target) onRoute(target);
    })
    .catch(() => undefined);

  const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
    const data = resp.notification.request.content.data as { linkUrl?: string; conversationId?: string } | undefined;
    const target = data?.conversationId
      ? `/chat/${data.conversationId}`
      : resolveNotificationLinkRoute(data?.linkUrl);
    if (target) onRoute(target);
  });

  return () => sub.remove();
}
