import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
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
import { AuthenticatedImage } from './BrandHeader';
import { AudioNotePlayer, ImageLightboxModal, VideoPlayerModal } from './MediaViewerModal';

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
    durationMs?: number | null;
    isVoiceNote?: boolean;
  };
  title?: string;
  communityId?: string | null;
  category?: string;
  onOpenRecord?: (record: OfflineResourceRecord) => void;
  invertedBubble?: boolean;
}) {
  const { colors } = useMobileStore();
  const state = useMobileAttachmentState(attachment.id);
  const [imageOpen, setImageOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);

  const isImage = attachment.mimeType.startsWith('image/');
  const isAudio = attachment.mimeType.startsWith('audio/') || Boolean(attachment.isVoiceNote);
  const isVideo = attachment.mimeType.startsWith('video/');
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

  if (isImage) {
    return (
      <>
        <Pressable
          onPress={() => setImageOpen(true)}
          style={{
            marginTop: 6,
            borderRadius: 12,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: invertedBubble ? 'rgba(255,255,255,0.22)' : colors.border,
          }}
        >
          <AuthenticatedImage
            uri={state.record?.localUri ?? attachment.url}
            style={{ width: 220, height: 180, backgroundColor: colors.subtle }}
            resizeMode="cover"
          />
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 5,
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: invertedBubble ? 'rgba(0,0,0,0.22)' : colors.subtle,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                fontSize: 11,
                color: invertedBubble ? '#FFFFFF' : colors.muted,
                fontWeight: '600',
              }}
            >
              {title ?? attachment.originalName}
            </Text>
            {state.status === 'downloaded' ? (
              <Ionicons name="checkmark-circle" size={14} color={invertedBubble ? '#FFFFFF' : colors.success} />
            ) : (
              <Pressable onPress={startDownload} hitSlop={8}>
                <Ionicons name="download-outline" size={15} color={invertedBubble ? '#FFFFFF' : colors.primary} />
              </Pressable>
            )}
          </View>
        </Pressable>
        <ImageLightboxModal
          visible={imageOpen}
          uri={state.record?.localUri ?? attachment.url}
          title={title ?? attachment.originalName}
          onClose={() => setImageOpen(false)}
        />
      </>
    );
  }

  if (isAudio) {
    return (
      <View style={{ marginTop: 6 }}>
        <AudioNotePlayer
          uri={attachment.url}
          localUri={state.record?.localUri}
          durationMs={attachment.durationMs}
          title={attachment.isVoiceNote ? 'Voice message' : attachment.originalName}
          inverted={invertedBubble}
        />
      </View>
    );
  }

  if (isVideo) {
    return (
      <>
        <Pressable
          onPress={() => setVideoOpen(true)}
          style={{
            marginTop: 6,
            borderRadius: 12,
            padding: 10,
            backgroundColor: invertedBubble ? 'rgba(255,255,255,0.16)' : colors.subtle,
            borderWidth: invertedBubble ? 0 : 1,
            borderColor: colors.border,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 19,
              backgroundColor: invertedBubble ? '#FFFFFF' : colors.primary,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="play" size={18} color={invertedBubble ? colors.primary : '#FFFFFF'} />
          </View>
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              style={{
                fontWeight: '700',
                fontSize: 13,
                color: invertedBubble ? '#FFFFFF' : colors.text,
              }}
            >
              {title ?? attachment.originalName}
            </Text>
            <Text style={{ fontSize: 11, color: invertedBubble ? '#E0E7FF' : colors.muted }}>
              Video · {sizeKb >= 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`} · Tap to play
            </Text>
          </View>
        </Pressable>
        <VideoPlayerModal
          visible={videoOpen}
          uri={state.record?.localUri ?? attachment.url}
          title={title ?? attachment.originalName}
          onClose={() => setVideoOpen(false)}
        />
      </>
    );
  }

  // Document / PDF / Slide / File — single-button Download -> Open lifecycle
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
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
          <Ionicons
            name={attachment.mimeType === 'application/pdf' ? 'document-text-outline' : 'attach-outline'}
            size={20}
            color={invertedBubble ? '#FFFFFF' : colors.primary}
          />
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              style={{
                fontWeight: '700',
                fontSize: 13,
                color: invertedBubble ? '#FFFFFF' : colors.text,
              }}
            >
              {title ?? attachment.originalName}
            </Text>
            <Text style={{ fontSize: 11, color: invertedBubble ? '#E0E7FF' : colors.muted }}>
              {sizeKb >= 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`}
              {state.status === 'downloaded' ? ' · Saved on device' : ''}
            </Text>
          </View>
        </View>

        {state.status === 'downloaded' && state.record ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Pressable
              onPress={() => {
                if (onOpenRecord && state.record) {
                  onOpenRecord(state.record);
                } else if (state.record) {
                  void openOfflineFileRecord(state.record).catch((err) =>
                    Alert.alert('Unable to open file', err instanceof Error ? err.message : 'Try downloading again'),
                  );
                }
              }}
              style={{
                backgroundColor: invertedBubble ? '#FFFFFF' : colors.primary,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 8,
              }}
            >
              <Text style={{ color: invertedBubble ? colors.primary : '#FFFFFF', fontWeight: '700', fontSize: 12 }}>
                Open
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                Alert.alert('Remove Local Copy', `Remove ${attachment.originalName} from offline storage?`, [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Remove',
                    style: 'destructive',
                    onPress: () => void removeOfflineResource(attachment.id),
                  },
                ]);
              }}
              hitSlop={6}
            >
              <Ionicons name="trash-outline" size={17} color={invertedBubble ? '#E0E7FF' : colors.muted} />
            </Pressable>
          </View>
        ) : state.status === 'downloading' ? (
          <Pressable
            onPress={() => void cancelOfflineDownload(attachment.id)}
            style={{
              backgroundColor: invertedBubble ? 'rgba(255,255,255,0.22)' : colors.surface,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 8,
            }}
          >
            <Text style={{ color: invertedBubble ? '#FFFFFF' : colors.text, fontWeight: '700', fontSize: 12 }}>
              {state.progress}% · Cancel
            </Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={startDownload}
            style={{
              backgroundColor: invertedBubble ? '#FFFFFF' : colors.primarySoft,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 8,
            }}
          >
            <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>
              {state.status === 'failed' ? 'Retry' : 'Download'}
            </Text>
          </Pressable>
        )}
      </View>

      {state.status === 'downloading' ? (
        <View
          style={{
            height: 3,
            borderRadius: 999,
            backgroundColor: invertedBubble ? 'rgba(255,255,255,0.25)' : colors.border,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              height: 3,
              width: `${state.progress}%`,
              backgroundColor: invertedBubble ? '#FFFFFF' : colors.primary,
            }}
          />
        </View>
      ) : null}

      {state.status === 'failed' && state.error ? (
        <Text style={{ fontSize: 11, color: invertedBubble ? '#FECACA' : colors.danger }}>
          {state.error}
        </Text>
      ) : null}
    </View>
  );
}
