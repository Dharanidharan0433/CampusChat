import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  cancelOfflineDownload,
  downloadFileToOffline,
  openOfflineFileRecord,
  removeOfflineResource,
  useMobileAttachmentState,
  type OfflineResourceRecord,
} from '../lib/offlineDb';
import { useMobileStore } from '../stores/useMobileStore';

export function MobileAttachmentCard({
  attachment,
  title,
  communityId,
  category,
  onOpenRecord,
  invertedBubble = false,
}: {
  attachment: {
    id: string;
    url: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
  };
  title?: string;
  communityId?: string | null;
  category?: string;
  onOpenRecord?: (record: OfflineResourceRecord) => void;
  invertedBubble?: boolean;
}) {
  const { colors } = useMobileStore();
  const state = useMobileAttachmentState(attachment.id);
  const sizeKb = Math.max(1, Math.round(attachment.sizeBytes / 1024));

  const startDownload = () => {
    void downloadFileToOffline({
      id: attachment.id,
      title: title ?? attachment.originalName,
      url: attachment.url,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      communityId: communityId ?? null,
      category: category ?? 'ATTACHMENT',
    }).catch(() => undefined);
  };

  return (
    <View
      style={{
        marginTop: 6,
        borderRadius: 12,
        padding: 10,
        backgroundColor: invertedBubble ? 'rgba(255,255,255,0.16)' : colors.subtle,
        borderWidth: invertedBubble ? 0 : 1,
        borderColor: colors.border,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Ionicons
          name={state.status === 'downloaded' ? 'document-text' : 'document-attach-outline'}
          size={22}
          color={invertedBubble ? '#FFF' : colors.primary}
        />
        <View style={{ flex: 1 }}>
          <Text
            numberOfLines={1}
            style={{ color: invertedBubble ? '#FFF' : colors.text, fontSize: 14, fontWeight: '700' }}
          >
            {title ?? attachment.originalName}
          </Text>
          <Text style={{ color: invertedBubble ? '#DBEAFE' : colors.muted, fontSize: 12 }}>
            {sizeKb} KB{state.status === 'downloaded' ? ' · Saved on device' : ''}
          </Text>
          {state.status === 'failed' && state.error && (
            <Text style={{ color: invertedBubble ? '#FECACA' : colors.danger, fontSize: 12 }}>
              {state.error}
            </Text>
          )}
        </View>
      </View>

      {state.status === 'downloading' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: 'rgba(0,0,0,0.15)', overflow: 'hidden' }}>
            <View style={{ width: `${state.progress}%`, height: 6, backgroundColor: invertedBubble ? '#FFF' : colors.primary }} />
          </View>
          <Text style={{ color: invertedBubble ? '#FFF' : colors.text, fontSize: 12, fontWeight: '700' }}>
            {state.progress}%
          </Text>
          <Pressable
            onPress={() => void cancelOfflineDownload(attachment.id)}
            style={{
              minHeight: 36,
              paddingHorizontal: 12,
              borderRadius: 8,
              backgroundColor: 'rgba(0,0,0,0.2)',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: invertedBubble ? '#FFF' : colors.text, fontSize: 13, fontWeight: '700' }}>
              Cancel
            </Text>
          </Pressable>
        </View>
      )}

      {state.status === 'downloaded' && state.record && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable
            onPress={() => {
              if (onOpenRecord && state.record) {
                onOpenRecord(state.record);
              } else if (state.record) {
                void openOfflineFileRecord(state.record);
              }
            }}
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: 10,
              backgroundColor: invertedBubble ? 'rgba(255,255,255,0.22)' : colors.primary,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: '#FFF', fontSize: 14, fontWeight: '700' }}>Open</Text>
          </Pressable>
          <Pressable
            onPress={() => void removeOfflineResource(attachment.id)}
            accessibilityLabel="Remove Download"
            style={{
              minHeight: 40,
              paddingHorizontal: 14,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: invertedBubble ? 'rgba(255,255,255,0.4)' : colors.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: invertedBubble ? '#FECACA' : colors.danger, fontSize: 13, fontWeight: '700' }}>
              Remove Download
            </Text>
          </Pressable>
        </View>
      )}

      {state.status === 'failed' && (
        <Pressable
          onPress={startDownload}
          style={{
            minHeight: 40,
            borderRadius: 10,
            backgroundColor: colors.danger,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: '#FFF', fontSize: 14, fontWeight: '700' }}>Retry Download</Text>
        </Pressable>
      )}

      {state.status === 'not_downloaded' && (
        <Pressable
          onPress={startDownload}
          style={{
            minHeight: 40,
            borderRadius: 10,
            backgroundColor: invertedBubble ? 'rgba(0,0,0,0.22)' : colors.surface,
            borderWidth: invertedBubble ? 0 : 1,
            borderColor: colors.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: invertedBubble ? '#FFF' : colors.primary, fontSize: 14, fontWeight: '700' }}>
            Download
          </Text>
        </Pressable>
      )}
    </View>
  );
}
