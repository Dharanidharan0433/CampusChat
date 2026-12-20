import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  formatAttachmentMetadata,
  formatFileSizeLabel,
  formatFileTypeLabel,
  resolveAttachmentDisplayName,
  resolveUploadMimeType,
} from '@mca/shared';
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
    originalName?: string | null;
    mimeType?: string | null;
    sizeBytes?: number | null;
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

  const resolvedFileName = resolveAttachmentDisplayName(attachment.originalName, attachment.url, 'Document');
  const displayName = title?.trim() ? title.trim() : resolvedFileName;
  const effectiveMime =
    resolveUploadMimeType(resolvedFileName, attachment.mimeType) ??
    attachment.mimeType ??
    'application/octet-stream';
  const safeSizeBytes = typeof attachment.sizeBytes === 'number' && Number.isFinite(attachment.sizeBytes) ? attachment.sizeBytes : 0;

  const isImage = effectiveMime.startsWith('image/');
  const isAudio = effectiveMime.startsWith('audio/') || Boolean(attachment.isVoiceNote);
  const isVideo = effectiveMime.startsWith('video/');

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
  const mutedText = invertedBubble
    ? darkMode
      ? '#94A3B8'
      : '#475569'
    : colors.muted;

  const startDownloadAndOptionallyOpen = async (openWhenDone: boolean) => {
    try {
      const rec = await downloadFileToOffline({
        id: attachment.id,
        title: displayName,
        url: attachment.url,
        originalName: resolvedFileName,
        mimeType: effectiveMime,
        sizeBytes: safeSizeBytes,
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
          accessibilityLabel={`View image ${displayName}`}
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
          title={displayName}
          attachment={{
            id: attachment.id,
            url: attachment.url,
            originalName: resolvedFileName,
            mimeType: effectiveMime,
            sizeBytes: safeSizeBytes,
          }}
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
          title={attachment.isVoiceNote ? 'Voice message' : displayName}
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
              flexShrink: 0,
            }}
          >
            <Ionicons name="play" size={18} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={{ fontWeight: '700', fontSize: 13, color: primaryText }}>
              {displayName}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 11, color: mutedText, marginTop: 2 }}>
              {safeSizeBytes > 0 ? `Video · ${formatFileSizeLabel(safeSizeBytes)} · Tap to play` : 'Video · Tap to play'}
            </Text>
          </View>
        </Pressable>
        <VideoPlayerModal
          visible={videoOpen}
          uri={state.record?.localUri ?? attachment.url}
          title={displayName}
          onClose={() => setVideoOpen(false)}
        />
      </>
    );
  }

  // Document / PDF / Slide / Spreadsheet Card
  const typeLabel = formatFileTypeLabel(effectiveMime, resolvedFileName);
  const badge = getDocBadgeConfig(typeLabel);
  const metaSummary = formatAttachmentMetadata(effectiveMime, resolvedFileName, safeSizeBytes);

  const handleOpenPress = async () => {
    if (state.status === 'downloaded' && state.record) {
      if (onOpenRecord) {
        onOpenRecord(state.record);
        return;
      }
      try {
        await openOfflineFileRecord(state.record);
        return;
      } catch (err) {
        const code = (err as Error & { code?: string })?.code;
        if (code !== 'LOCAL_FILE_MISSING') {
          Alert.alert('Unable to open file', err instanceof Error ? err.message : 'Please try again.');
          return;
        }
      }
    }
    await startDownloadAndOptionallyOpen(true);
  };

  const canTapCardToOpen = state.status === 'downloaded' || isSender;

  return (
    <Pressable
      onPress={() => {
        if (state.status === 'downloading') return;
        if (canTapCardToOpen) {
          void handleOpenPress();
        } else {
          void startDownloadAndOptionallyOpen(false);
        }
      }}
      accessibilityLabel={canTapCardToOpen ? `Open ${displayName}` : `Download ${displayName}`}
      style={{
        marginTop: 6,
        borderRadius: 12,
        padding: 10,
        backgroundColor: cardSurface,
        borderWidth: 1,
        borderColor: state.status === 'failed' ? colors.danger : cardBorder,
        gap: 8,
        maxWidth: '100%',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 10,
            backgroundColor: badge.tintSoft,
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Ionicons name={badge.icon} size={20} color={badge.tint} />
        </View>

        <View style={{ flex: 1, minWidth: 0, flexShrink: 1 }}>
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={{ fontWeight: '700', fontSize: 13.5, lineHeight: 18, color: primaryText }}
          >
            {displayName}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 11.5, color: mutedText, marginTop: 2 }}>
            {metaSummary}
            {state.status === 'downloaded' && !isSender ? ' · Offline' : ''}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {state.status === 'downloading' ? (
            <Pressable
              onPress={() => void cancelOfflineDownload(attachment.id)}
              accessibilityLabel={`Cancel download ${displayName}`}
              style={{
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.border,
                paddingHorizontal: 10,
                minHeight: 34,
                borderRadius: 8,
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12 }}>
                {state.progress}% · Cancel
              </Text>
            </Pressable>
          ) : state.status === 'downloaded' || isSender ? (
            <>
              <Pressable
                onPress={() => void handleOpenPress()}
                accessibilityLabel={`Open ${displayName}`}
                style={{
                  backgroundColor: colors.primary,
                  paddingHorizontal: 11,
                  minHeight: 34,
                  borderRadius: 8,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Ionicons name="open-outline" size={14} color="#FFFFFF" />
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
                  style={{
                    minWidth: 32,
                    minHeight: 34,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="trash-outline" size={17} color={mutedText} />
                </Pressable>
              )}
            </>
          ) : state.status === 'failed' ? (
            <Pressable
              onPress={() => void startDownloadAndOptionallyOpen(false)}
              accessibilityLabel={`Retry download ${displayName}`}
              style={{
                backgroundColor: colors.danger,
                paddingHorizontal: 10,
                minHeight: 34,
                borderRadius: 8,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <Ionicons name="refresh-outline" size={14} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>Retry</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void startDownloadAndOptionallyOpen(false)}
              accessibilityLabel={`Download ${displayName}`}
              style={{
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.border,
                width: 38,
                height: 36,
                borderRadius: 9,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="download-outline" size={18} color={colors.primary} />
            </Pressable>
          )}
        </View>
      </View>

      {state.status === 'downloading' ? (
        <View style={{ height: 3, borderRadius: 999, backgroundColor: colors.border, overflow: 'hidden' }}>
          <View style={{ height: 3, width: `${state.progress}%`, backgroundColor: colors.primary }} />
        </View>
      ) : null}

      {state.status === 'failed' && state.error ? (
        <Text style={{ fontSize: 11.5, color: colors.danger }}>{state.error}</Text>
      ) : null}
    </Pressable>
  );
}
