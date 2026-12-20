import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AudioModule,
  RecordingPresets,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import { useMobileStore } from '../stores/useMobileStore';

export function VoiceRecorderBar({
  onCancel,
  onSendVoice,
}: {
  onCancel: () => void;
  onSendVoice: (file: {
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    durationMs: number;
  }) => Promise<void>;
}) {
  const { colors } = useMobileStore();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 200);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const perm = await AudioModule.requestRecordingPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(
            'Microphone Permission',
            'Please allow microphone access in Settings to record voice notes.',
          );
          if (active) onCancel();
          return;
        }
        await AudioModule.setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
        await recorder.prepareToRecordAsync();
        if (active) recorder.record();
      } catch (err) {
        Alert.alert('Recording unavailable', err instanceof Error ? err.message : 'Unable to start recording');
        if (active) onCancel();
      }
    })();

    return () => {
      active = false;
      if (recorder.isRecording) {
        void recorder.stop().catch(() => undefined);
      }
    };
  }, [onCancel, recorder]);

  const secs = Math.floor((recorderState.durationMillis ?? 0) / 1000);
  const label = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  const handleStopAndSend = async () => {
    if (sending) return;
    setSending(true);
    try {
      const durationMs = Math.max(500, recorderState.durationMillis ?? 1000);
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) {
        throw new Error('Recorded audio file unavailable');
      }
      const info = await FileSystem.getInfoAsync(uri);
      const sizeBytes = info.exists && 'size' in info && typeof info.size === 'number' ? info.size : 4096;
      const ext = uri.split('.').pop()?.toLowerCase() ?? 'm4a';
      const mimeType =
        ext === 'ogg'
          ? 'audio/ogg'
          : ext === 'wav'
            ? 'audio/wav'
            : ext === 'mp3'
              ? 'audio/mpeg'
              : ext === 'webm'
                ? 'audio/webm'
                : 'audio/mp4';

      await onSendVoice({
        uri,
        fileName: `voice-${Date.now()}.${ext}`,
        mimeType,
        sizeBytes,
        durationMs,
      });
    } catch (err) {
      Alert.alert('Voice note error', err instanceof Error ? err.message : 'Could not send voice note');
      onCancel();
    } finally {
      setSending(false);
    }
  };

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: colors.surface,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        paddingHorizontal: 14,
        paddingVertical: 10,
        gap: 10,
      }}
    >
      <Pressable
        onPress={() => {
          void recorder.stop().catch(() => undefined);
          onCancel();
        }}
        disabled={sending}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, padding: 6 }}
      >
        <Ionicons name="trash-outline" size={20} color={colors.danger} />
        <Text style={{ color: colors.danger, fontWeight: '600', fontSize: 13 }}>Cancel</Text>
      </Pressable>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: recorderState.isRecording ? colors.danger : colors.muted,
          }}
        />
        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15, fontVariant: ['tabular-nums'] }}>
          {label}
        </Text>
      </View>

      <Pressable
        onPress={() => void handleStopAndSend()}
        disabled={sending}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          backgroundColor: colors.primary,
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 20,
        }}
      >
        <Ionicons name="send" size={16} color="#FFFFFF" />
        <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>
          {sending ? 'Sending...' : 'Send'}
        </Text>
      </Pressable>
    </View>
  );
}
