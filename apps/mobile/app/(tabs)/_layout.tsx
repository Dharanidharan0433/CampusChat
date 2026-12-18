import { Ionicons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMobileStore } from '../../src/stores/useMobileStore';

export default function TabsLayout() {
  const { user, colors } = useMobileStore();
  const insets = useSafeAreaInsets();
  if (!user) {
    return <Redirect href="/(auth)/login" />;
  }
  if (user.email && !user.emailVerifiedAt) {
    return <Redirect href={{ pathname: '/(auth)/verify-email', params: { email: user.email } }} />;
  }

  const bottomPad = Math.max(insets.bottom, 6);

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 54 + bottomPad,
          paddingBottom: bottomPad,
          paddingTop: 4,
        },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarHideOnKeyboard: true,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="chats"
        options={{
          title: 'Chats',
          headerShown: false,
          tabBarIcon: ({ color, size }) => <Ionicons name="chatbubbles-outline" size={size} color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="subjects"
        options={{
          title: 'Subjects',
          tabBarIcon: ({ color, size }) => <Ionicons name="book-outline" size={size} color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="updates"
        options={{
          title: 'Updates',
          tabBarIcon: ({ color, size }) => <Ionicons name="megaphone-outline" size={size} color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="library"
        options={{
          href: null,
          title: 'Archived Notes & Files',
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size }) => <Ionicons name="settings-outline" size={size} color={String(color)} />,
        }}
      />
    </Tabs>
  );
}
