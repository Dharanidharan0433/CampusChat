import { useEffect, useState } from 'react';
import { Image, type ImageStyle, type StyleProp, Text, View, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { resolveMobileFileUrl } from '../lib/api';
import { getAccessToken, getCachedAccessTokenSync } from '../lib/authStorage';
import { useMobileStore } from '../stores/useMobileStore';

export function CampusChatBrandMark({ size = 32 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        backgroundColor: '#18181B',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
      }}
    >
      <Ionicons name="school" size={Math.round(size * 0.56)} color="#FFFFFF" />
      <View
        style={{
          position: 'absolute',
          top: Math.round(size * 0.14),
          right: Math.round(size * 0.14),
          width: Math.max(7, Math.round(size * 0.22)),
          height: Math.max(7, Math.round(size * 0.22)),
          borderRadius: 999,
          backgroundColor: '#2563EB',
          borderWidth: 1.5,
          borderColor: '#18181B',
        }}
      />
    </View>
  );
}

export function AuthenticatedImage({
  uri,
  style,
  resizeMode = 'cover',
}: {
  uri: string;
  style?: StyleProp<ImageStyle>;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
}) {
  const [token, setToken] = useState<string | null>(() => getCachedAccessTokenSync());
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const failed = failedUri === uri;

  useEffect(() => {
    if (!token) {
      void getAccessToken().then((t) => {
        if (t) setToken(t);
      });
    }
  }, [token, uri]);

  if (failed || !uri) return null;

  const resolved = resolveMobileFileUrl(uri);
  const needsAuth = resolved.includes('/api/v1/uploads/');

  return (
    <Image
      source={{
        uri: resolved,
        headers: needsAuth && token ? { Authorization: `Bearer ${token}` } : undefined,
      }}
      style={style}
      resizeMode={resizeMode}
      onError={() => setFailedUri(uri)}
    />
  );
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function UserAvatar({
  name,
  uri,
  size = 44,
  isGroup = false,
  isSelf = false,
  online = false,
  style,
}: {
  name: string;
  uri?: string | null;
  size?: number;
  isGroup?: boolean;
  isSelf?: boolean;
  online?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useMobileStore();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const imgFailed = failedUri === uri;
  const [token, setToken] = useState<string | null>(() => getCachedAccessTokenSync());

  useEffect(() => {
    if (uri && !token) {
      void getAccessToken().then((t) => {
        if (t) setToken(t);
      });
    }
  }, [token, uri]);

  const showImg = Boolean(uri) && !imgFailed;
  const resolved = uri ? resolveMobileFileUrl(uri) : '';
  const needsAuth = resolved.includes('/api/v1/uploads/');

  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: isSelf
            ? colors.primary
            : isGroup
              ? colors.primarySoft
              : colors.subtle,
          borderWidth: 1,
          borderColor: colors.border,
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
        },
        style,
      ]}
    >
      {showImg ? (
        <Image
          source={{
            uri: resolved,
            headers: needsAuth && token ? { Authorization: `Bearer ${token}` } : undefined,
          }}
          style={{ width: size, height: size, borderRadius: size / 2 }}
          resizeMode="cover"
          onError={() => setFailedUri(uri ?? null)}
        />
      ) : isSelf ? (
        <Ionicons name="bookmark" size={Math.round(size * 0.44)} color="#FFFFFF" />
      ) : isGroup ? (
        <Ionicons name="people" size={Math.round(size * 0.46)} color={colors.primary} />
      ) : (
        <Text
          style={{
            color: colors.text,
            fontWeight: '700',
            fontSize: Math.max(12, Math.round(size * 0.36)),
          }}
        >
          {getInitials(name)}
        </Text>
      )}
      {online ? (
        <View
          style={{
            position: 'absolute',
            right: 0,
            bottom: 0,
            width: Math.max(10, Math.round(size * 0.26)),
            height: Math.max(10, Math.round(size * 0.26)),
            borderRadius: 999,
            backgroundColor: colors.success,
            borderWidth: 2,
            borderColor: colors.surface,
          }}
        />
      ) : null}
    </View>
  );
}
