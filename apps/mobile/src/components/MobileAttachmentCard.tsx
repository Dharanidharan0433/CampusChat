import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatFileSizeLabel, formatFileTypeLabel } from '@mca/shared';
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

function getDocBadgeConfig(typeLabel: string): {
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  tintSoft: string;
} {
  if (typeLabel === 'PDF') {
    return { icon: 'document-text-outline', tint: '#DC2626', tintSoft: 'rgba(220,38,38,0.12)' };
  }
  if (typeLabel === 'PPTX' || typeLabel === 'PPT') {
    return { icon: 'easel-outline', tint: '#D97706', tintSoft: 'rgba(217,119,6,0.12)' };
  }
  if (typeLabel === 'XLSX' || typeLabel === 'XLS' || typeLabel === 'CSV') {
    return { icon: 'grid-outline', tint: '#16A34A', tintSoft: 'rgba(22,163,74,0.12)' };
  }
  if (typeLabel === 'ZIP') {
    return { icon: 'archive-outline', tint: '#475569', tintSoft: 'rgba(71,85,105,0.12)' };
  }
  return { icon: 'document-outline', tint: '#2563EB', tintSoft: 'rgba(37,99,235,0.12)' };
}

export function MobileAttachmentCard({
  attachment,
  title,
  communityId,
  category,
  onOpenRecord,
  invertedBubble = false,
  isSender = false,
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
  isSender?: boolean;
}) {
  const { colors, darkMode } = useMobileStore();
  const state = useMobileAttachmentState(attachment.id);
  const [imageOpen, setImageOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);

  const isImage = attachment.mimeType.startsWith('image/');
  const isAudio = attachment.mimeType.startsWith('audio/') || Boolean(attachment.isVoiceNote);
  const isVideo = attachment.mimeType.startsWith('video/');

  const cardSurface = invertedBubble
    ? darkMode
      ? '#162C4A'
      : '#D3E3FA'
    : colors.subtle;
  const cardBorder = invertedBubble
    ? darkMode
      ? '#2C4E7E'
      : '#BFD5F6'
    : colors.border;
  const primaryText = invertedBubble ? colors.bubbleMineText : colors.text;

  const startDownloadAndOptionallyOpen = async (openWhenDone: boolean) => {
    try {
      const rec = await downloadFileToOffline({
        id: attachment.id,
        title: title ?? attachment.originalName,
        url: attachment.url,
        originalName: attachment.originalName,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        communityId: communityId ?? null,
        category: category ?? 'ATTACHMENT',
      });
      if (openWhenDone) {
        if (onOpenRecord) {
          onOpenRecord(rec);
        } else {
          await openOfflineFileRecord(rec);
        }
      }
    } catch (err) {
      if (openWhenDone) {
        Alert.alert('Unable to open file', err instanceof Error ? err.message : 'Please try again.');
      }
    }
  };

  if (isImage) {
    return (
      <>
        <Pressable
          onPress={() => setImageOpen(true)}
          accessibilityLabel={`View image ${attachment.originalName}`}
          style={{
            marginTop: 6,
            borderRadius: 12,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: cardBorder,
          }}
        >
          <AuthenticatedImage
            uri={state.record?.localUri ?? attachment.url}
            style={{ width: 224, height: 192, backgroundColor: colors.subtle }}
            resizeMode="cover"
          />
        </Pressable>
        <ImageLightboxModal
          visible={imageOpen}
          uri={state.record?.localUri ?? attachment.url}
          title={title ?? attachment.originalName}
          attachment={attachment}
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
          inverted={invertedBubble && darkMode}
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
            backgroundColor: cardSurface,
            borderWidth: 1,
            borderColor: cardBorder,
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
              backgroundColor: colors.primary,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="play" size={18} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ fontWeight: '700', fontSize: 13, color: primaryText }}>
              {title ?? attachment.originalName}
            </Text>
            <Text style={{ fontSize: 11, color: colors.muted }}>
              Video · {formatFileSizeLabel(attachment.sizeBytes)} · Tap to play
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

  // Document / PDF / Slide / Spreadsheet Card
  const typeLabel = formatFileTypeLabel(attachment.mimeType, attachment.originalName);
  const badge = getDocBadgeConfig(typeLabel);
  const sizeLabel = formatFileSizeLabel(attachment.sizeBytes);
  const displayName = title ?? attachment.originalName;

  const handleOpenPress = () => {
    if (state.status === 'downloaded' && state.record) {
      if (onOpenRecord) {
        onOpenRecord(state.record);
      } else {
        void openOfflineFileRecord(state.record).catch((err) =>
          Alert.alert('Unable to open file', err instanceof Error ? err.message : 'Try downloading again'),
        );
      }
      return;
    }
    void startDownloadAndOptionallyOpen(true);
  };

  return (
    <View
      style={{
        marginTop: 6,
        borderRadius: 12,
        padding: 10,
        backgroundColor: cardSurface,
        borderWidth: 1,
        borderColor: cardBorder,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              backgroundColor: badge.tintSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name={badge.icon} size={20} color={badge.tint} />
          </View>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ fontWeight: '700', fontSize: 13, color: primaryText }}>
              {displayName}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 11, color: colors.muted }}>
              {typeLabel} · {sizeLabel}
              {state.status === 'downloaded' && !isSender ? ' · Downloaded' : ''}
            </Text>
          </View>
        </View>

        {state.status === 'downloading' ? (
          <Pressable
            onPress={() => void cancelOfflineDownload(attachment.id)}
            style={{
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 8,
            }}
          >
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }}>
              {state.progress}% · Cancel
            </Text>
          </Pressable>
        ) : state.status === 'downloaded' || isSender ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Pressable
              onPress={handleOpenPress}
              accessibilityLabel={`Open ${displayName}`}
              style={{
                backgroundColor: colors.primary,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 8,
              }}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>Open</Text>
            </Pressable>
            {state.status === 'downloaded' && !isSender && (
              <Pressable
                onPress={() => {
                  Alert.alert('Remove Local Copy', `Remove ${displayName} from offline storage?`, [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Remove',
                      style: 'destructive',
                      onPress: () => void removeOfflineResource(attachment.id),
                    },
                  ]);
                }}
                hitSlop={6}
                accessibilityLabel={`Remove download ${displayName}`}
              >
                <Ionicons name="trash-outline" size={17} color={colors.muted} />
              </Pressable>
            )}
          </View>
        ) : (
          <Pressable
            onPress={() => void startDownloadAndOptionallyOpen(false)}
            accessibilityLabel={`Download ${displayName}`}
            style={{
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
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
        <View style={{ height: 3, borderRadius: 999, backgroundColor: colors.border, overflow: 'hidden' }}>
          <View style={{ height: 3, width: `${state.progress}%`, backgroundColor: colors.primary }} />
        </View>
      ) : null}

      {state.status === 'failed' && state.error ? (
        <Text style={{ fontSize: 11, color: colors.danger }}>{state.error}</Text>
      ) : null}
    </View>
  );
}
