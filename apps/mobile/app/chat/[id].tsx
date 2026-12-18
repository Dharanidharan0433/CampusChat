import { useLocalSearchParams } from 'expo-router';
import { MobileChatConversation } from '../../src/components/MobileChatConversation';

export default function ChatRoomScreen() {
  const { id, title, communityId } = useLocalSearchParams<{
    id: string;
    title?: string;
    communityId?: string;
  }>();

  return <MobileChatConversation id={id} title={title} communityId={communityId} />;
}
