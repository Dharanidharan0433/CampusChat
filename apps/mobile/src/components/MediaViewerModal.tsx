import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, SafeAreaView, ScrollView, Share, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { AttachmentDTO } from '@mca/shared';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { resolveMobileFileUrl } from '../lib/api';
import { getAccessToken, getCachedAccessTokenSync } from '../lib/authStorage';
import { downloadFileToOffline, openOfflineFileRecord } from '../lib/offlineDb';
import { useMobileStore } from '../stores/useMobileStore';
import { AuthenticatedImage } from './BrandHeader';

function formatSecs(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function ImageLightboxModal({
  visible,
  uri,
  title,
  attachment,
  onClose,
}: {
  visible: boolean;
  uri: string | null;
  title?: string;
  attachment?: AttachmentDTO;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  if (!visible || !uri) return null;

  async function handleSaveImage() {
    if (!uri || saving) return;
    setSaving(true);
    try {
      if (attachment) {
        const record = await downloadFileToOffline({
          id: attachment.id,
          title: title ?? attachment.originalName,
          url: attachment.url,
          originalName: attachment.originalName,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          category: 'CHAT',
        });
        await openOfflineFileRecord(record).catch(() => undefined);
      } else {
        await Share.share({ url: resolveMobileFileUrl(uri), title: title ?? 'Image' });
      }
      Alert.alert('Saved', 'Image saved for offline access.');
    } catch (err) {
      Alert.alert('Save failed', err instanceof Error ? err.message : 'Could not save image');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: 'rgba(10,10,12,0.96)' }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <Pressable
            onPress={onClose}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 6 }}
            accessibilityLabel="Close image viewer"
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontWeight: '600', maxWidth: 200 }} numberOfLines={1}>
              {title ?? 'Image'}
            </Text>
          </Pressable>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Pressable
              onPress={() => setZoomed((z) => !z)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.14)',
              }}
              accessibilityLabel={zoomed ? 'Reset image zoom' : 'Zoom image'}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '700' }}>
                {zoomed ? '1×' : '2×'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSaveImage()}
              disabled={saving}
              style={{ padding: 6 }}
              accessibilityLabel="Save image"
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="download-outline" size={22} color="#FFFFFF" />
              )}
            </Pressable>
            <Pressable
              onPress={() => {
                void Share.share({ message: resolveMobileFileUrl(uri), url: resolveMobileFileUrl(uri), title: title ?? 'Image' }).catch(
                  () => undefined,
                );
              }}
              style={{ padding: 6 }}
              accessibilityLabel="Share image"
            >
              <Ionicons name="share-outline" size={22} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 12 }}
          maximumZoomScale={3}
          minimumZoomScale={1}
          centerContent
          horizontal={zoomed}
        >
          <Pressable onPress={() => setZoomed((z) => !z)} style={{ alignItems: 'center', justifyContent: 'center' }}>
            <AuthenticatedImage
              uri={uri}
              style={zoomed ? { width: 640, height: 640 } : { width: 340, height: 480 }}
              resizeMode="contain"
            />
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

export function VideoPlayerModal({
  visible,
  uri,
  title,
  onClose,
}: {
  visible: boolean;
  uri: string | null;
  title?: string;
  onClose: () => void;
}) {
  const [token, setToken] = useState<string | null>(() => getCachedAccessTokenSync());

  useEffect(() => {
    if (!token) {
      void getAccessToken().then((t) => {
        if (t) setToken(t);
      });
    }
  }, [token]);

  const resolvedUri = uri ? resolveMobileFileUrl(uri) : '';
  const needsAuth = resolvedUri.includes('/api/v1/uploads/');
  const player = useVideoPlayer(
    visible && resolvedUri
      ? {
          uri: resolvedUri,
          headers: needsAuth && token ? { Authorization: `Bearer ${token}` } : undefined,
        }
      : null,
    (p) => {
      p.loop = false;
      p.play();
    },
  );

  if (!visible || !uri) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#09090B' }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <Pressable
            onPress={() => {
              player.pause();
              onClose();
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 6 }}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontWeight: '600', maxWidth: 250 }} numberOfLines={1}>
              {title ?? 'Video'}
            </Text>
          </Pressable>
        </View>
        <View style={{ flex: 1, justifyContent: 'center', paddingBottom: 24 }}>
          <VideoView
            player={player}
            style={{ width: '100%', height: '78%' }}
            nativeControls
            contentFit="contain"
            allowsPictureInPicture
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export function AudioNotePlayer({
  uri,
  localUri,
  durationMs,
  title,
  inverted = false,
}: {
  uri: string;
  localUri?: string | null;
  durationMs?: number | null;
  title?: string;
  inverted?: boolean;
}) {
  const { colors } = useMobileStore();
  const [token, setToken] = useState<string | null>(() => getCachedAccessTokenSync());

  useEffect(() => {
    if (!token && !localUri) {
      void getAccessToken().then((t) => {
        if (t) setToken(t);
      });
    }
  }, [localUri, token]);

  const effectiveUri = localUri || resolveMobileFileUrl(uri);
  const needsAuth = !localUri && effectiveUri.includes('/api/v1/uploads/');

  const player = useAudioPlayer(
    effectiveUri
      ? {
          uri: effectiveUri,
          headers: needsAuth && token ? { Authorization: `Bearer ${token}` } : undefined,
        }
      : null,
    { updateInterval: 250 },
  );
  const status = useAudioPlayerStatus(player);

  const totalSec =
    status.duration && status.duration > 0
      ? status.duration
      : durationMs
        ? durationMs / 1000
        : 0;
  const currentSec = status.currentTime ?? 0;
  const pct = totalSec > 0 ? Math.min(100, Math.round((currentSec / totalSec) * 100)) : 0;

  const togglePlay = () => {
    if (status.playing) {
      player.pause();
    } else {
      if (totalSec > 0 && currentSec >= totalSec - 0.3) {
        void player.seekTo(0);
      }
      player.play();
    }
  };

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: 12,
        backgroundColor: inverted ? 'rgba(255,255,255,0.16)' : colors.subtle,
        minWidth: 210,
      }}
    >
      <Pressable
        onPress={togglePlay}
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          backgroundColor: inverted ? '#FFFFFF' : colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons
          name={status.playing ? 'pause' : 'play'}
          size={18}
          color={inverted ? colors.primary : '#FFFFFF'}
        />
      </Pressable>
      <View style={{ flex: 1, gap: 4 }}>
        <View
          style={{
            height: 4,
            borderRadius: 999,
            backgroundColor: inverted ? 'rgba(255,255,255,0.32)' : colors.border,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              height: 4,
              width: `${pct}%`,
              backgroundColor: inverted ? '#FFFFFF' : colors.primary,
            }}
          />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text
            style={{
              fontSize: 11,
              color: inverted ? '#E0E7FF' : colors.muted,
              fontWeight: '600',
            }}
            numberOfLines={1}
          >
            {status.playing || currentSec > 0 ? formatSecs(currentSec) : title ?? 'Voice note'}
          </Text>
          <Text style={{ fontSize: 11, color: inverted ? '#E0E7FF' : colors.muted }}>
            {totalSec > 0 ? formatSecs(totalSec) : 'Audio'}
          </Text>
        </View>
      </View>
    </View>
  );
}
