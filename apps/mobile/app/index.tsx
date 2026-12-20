import { Redirect } from 'expo-router';
import { useMobileStore } from '../src/stores/useMobileStore';

export default function Index() {
  const { user } = useMobileStore();
  if (user) {
    return <Redirect href="/(tabs)/chats" />;
  }
  return <Redirect href="/(auth)/login" />;
}
