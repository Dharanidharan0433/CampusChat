import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Link, useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import {
  SetCredentialSchema,
  type ConversationDTO,
  type GroupInvitePolicy,
  type NotificationDTO,
  type PublicUserDTO,
  type SessionDeviceDTO,
} from '@mca/shared';
import { UserAvatar } from '../../src/components/BrandHeader';
import { MobilePasswordFields } from '../../src/components/MobilePasswordFields';
import { mobileFetch, MobileApiError, uploadMobileFile } from '../../src/lib/api';
import {
  clearAllOfflineUserData,
  listOfflineResources,
  type OfflineResourceRecord,
} from '../../src/lib/offlineDb';
import type { ThemeMode } from '../../src/lib/theme';
import { useMobileStore } from '../../src/stores/useMobileStore';

type SettingsSection =
  | null
  | 'profile'
  | 'account'
  | 'privacy'
  | 'notifications'
  | 'storage'
  | 'devices'
  | 'appearance'
  | 'help';

const SETTINGS_ROWS: Array<{
  id: Exclude<SettingsSection, null>;
  label: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { id: 'account', label: 'Account', subtitle: 'Email, phone, password & account deletion', icon: 'key-outline' },
  { id: 'privacy', label: 'Privacy & Safety', subtitle: 'Last seen, read receipts, groups & blocked users', icon: 'shield-checkmark-outline' },
  { id: 'notifications', label: 'Notifications', subtitle: 'Focus / Exam Mode & preview hiding', icon: 'notifications-outline' },
  { id: 'appearance', label: 'Appearance', subtitle: 'Light, dark or system theme', icon: 'color-palette-outline' },
  { id: 'storage', label: 'Storage & Offline Data', subtitle: 'Cloud storage usage & downloaded files', icon: 'cloud-outline' },
  { id: 'devices', label: 'Linked Devices', subtitle: 'Active sessions & log out other devices', icon: 'laptop-outline' },
  { id: 'help', label: 'Help, Privacy Policy & Terms', subtitle: 'App guide, policies & CampusChat version', icon: 'help-circle-outline' },
];

function formatDeviceLastActive(lastUsedAt: string, createdAt: string, isCurrent: boolean): string {
  if (isCurrent) return 'Active now';
  const raw = lastUsedAt || createdAt;
  const date = raw ? new Date(raw) : null;
  if (!date || Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1970) {
    return 'Active recently';
  }
  return `Last active ${date.toLocaleDateString()}`;
}

export default function SettingsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, setUser, colors, themeMode, setThemeMode, logout } = useMobileStore();

  const [section, setSection] = useState<SettingsSection>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');

  const [currPwd, setCurrPwd] = useState('');
  const [showCurrPwd, setShowCurrPwd] = useState(false);
  const [nextPwd, setNextPwd] = useState('');
  const [nextPwdConfirm, setNextPwdConfirm] = useState('');
  const [pwdFieldErrors, setPwdFieldErrors] = useState<Record<string, string[]>>({});
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [emailCodeSent, setEmailCodeSent] = useState(false);

  const [linkPhone, setLinkPhone] = useState(user?.phoneNumber ?? '+91');
  const [linkOtpCode, setLinkOtpCode] = useState('');
  const [linkOtpSent, setLinkOtpSent] = useState(false);

  const [downloads, setDownloads] = useState<OfflineResourceRecord[]>([]);
  const [showNotifModal, setShowNotifModal] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteOtp, setDeleteOtp] = useState('');
  const [deleteOtpSent, setDeleteOtpSent] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoUploadProgress, setPhotoUploadProgress] = useState<number | null>(null);
  const [pendingAvatar, setPendingAvatar] = useState<{
    uri: string;
    fileName: string;
    mimeType: string;
  } | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  const photoAbortRef = useRef<AbortController | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const openSection = (nextSection: SettingsSection) => {
    setSection(nextSection);
    setStatusMsg(null);
    setErrorMsg(null);
    if (nextSection === 'profile') {
      setDisplayName(user?.displayName ?? '');
      setBio(user?.bio ?? '');
    } else if (nextSection === 'account' && user?.phoneNumber) {
      setLinkPhone(user.phoneNumber);
    }
  };

  const storageQuery = useQuery({
    queryKey: ['mobile-storage'],
    queryFn: () => mobileFetch<{ storageUsedBytes: number; storageQuotaBytes: number }>('/api/v1/users/me/storage'),
    enabled: section === 'storage',
  });

  const blocksQuery = useQuery({
    queryKey: ['mobile-blocks'],
    queryFn: () => mobileFetch<{ blocks: Array<{ id: string; user: PublicUserDTO }> }>('/api/v1/blocks'),
    enabled: section === 'privacy',
  });

  const sessionsQuery = useQuery({
    queryKey: ['mobile-sessions'],
    queryFn: () => mobileFetch<{ sessions: SessionDeviceDTO[] }>('/api/v1/auth/sessions'),
    enabled: section === 'devices',
  });

  const notificationsQuery = useQuery({
    queryKey: ['mobile-notifications'],
    queryFn: () => mobileFetch<{ notifications: NotificationDTO[]; unreadCount: number }>('/api/v1/notifications'),
  });

  useFocusEffect(
    useCallback(() => {
      void listOfflineResources().then(setDownloads).catch(() => undefined);
    }, []),
  );

  async function patchUser(payload: Record<string, unknown>, message?: string) {
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setUser(res.user);
      if (payload.avatarUrl !== undefined || payload.displayName !== undefined) {
        void queryClient.invalidateQueries({ queryKey: ['mobile-conversations'] });
        void queryClient.invalidateQueries({ queryKey: ['mobile-contacts'] });
        void queryClient.invalidateQueries({ queryKey: ['mobile-communities'] });
      }
      if (message) setStatusMsg(message);
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to save settings');
    }
  }

  async function uploadSelectedProfilePhoto(target: { uri: string; fileName: string; mimeType: string }) {
    photoAbortRef.current?.abort();
    const controller = new AbortController();
    photoAbortRef.current = controller;
    setPendingAvatar(target);
    setPhotoFailed(false);
    setUploadingPhoto(true);
    setPhotoUploadProgress(5);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const uploaded = await uploadMobileFile({
        uri: target.uri,
        fileName: target.fileName,
        mimeType: target.mimeType,
        onProgress: setPhotoUploadProgress,
        signal: controller.signal,
      });
      await patchUser({ avatarUrl: uploaded.url }, 'Profile photo updated.');
      setPendingAvatar(null);
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'UPLOAD_CANCELLED') {
        setPendingAvatar(null);
        setStatusMsg('Profile photo upload cancelled.');
      } else {
        setPhotoFailed(true);
        setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to upload profile photo');
      }
    } finally {
      photoAbortRef.current = null;
      setUploadingPhoto(false);
      setPhotoUploadProgress(null);
    }
  }

  async function handlePickProfilePhoto() {
    setStatusMsg(null);
    setErrorMsg(null);
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setErrorMsg('Allow photo library permission to update your profile photo.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    await uploadSelectedProfilePhoto({
      uri: asset.uri,
      fileName: asset.fileName ?? `avatar-${Date.now()}.jpg`,
      mimeType: asset.mimeType ?? 'image/jpeg',
    });
  }

  async function handleLinkPhone() {
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      if (!linkOtpSent) {
        await mobileFetch('/api/v1/auth/phone/request-otp', {
          method: 'POST',
          body: JSON.stringify({ phoneNumber: linkPhone.trim(), purpose: 'LINK' }),
        });
        setLinkOtpSent(true);
        setStatusMsg('OTP code sent to your phone number.');
      } else {
        const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/auth/phone/link', {
          method: 'POST',
          body: JSON.stringify({ phoneNumber: linkPhone.trim(), code: linkOtpCode.trim() }),
        });
        setUser(res.user);
        setLinkOtpSent(false);
        setLinkOtpCode('');
        setStatusMsg('Phone number verified.');
      }
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Phone verification failed');
    }
  }

  function confirmLogout(allDevices = false) {
    Alert.alert(
      allDevices ? 'Log Out All Devices' : 'Log Out',
      allDevices
        ? 'Sign out of CampusChat on this device and every other active session?'
        : 'Log out of CampusChat on this device?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: allDevices ? 'Log Out Everywhere' : 'Log Out',
          style: 'destructive',
          onPress: () => void runLogout(allDevices),
        },
      ],
    );
  }

  async function runLogout(allDevices = false) {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      if (allDevices) {
        await mobileFetch('/api/v1/auth/logout-all', { method: 'POST', body: JSON.stringify({}) }).catch(() => undefined);
      }
      await logout();
      router.replace('/(auth)/login');
    } finally {
      setLoggingOut(false);
    }
  }

  async function handleDeleteAccount() {
    setDeleteError(null);
    try {
      await mobileFetch('/api/v1/users/me', {
        method: 'DELETE',
        body: JSON.stringify(
          user?.hasPassword === false
            ? { otpCode: deleteOtp.trim() }
            : { password: deletePassword },
        ),
      });
      await clearAllOfflineUserData();
      await logout();
      setShowDelete(false);
      router.replace('/(auth)/login');
    } catch (err) {
      setDeleteError(err instanceof MobileApiError ? err.message : 'Account deletion failed');
    }
  }

  const used = storageQuery.data?.storageUsedBytes ?? user?.storageUsedBytes ?? 0;
  const quota = storageQuery.data?.storageQuotaBytes ?? user?.storageQuotaBytes ?? 100 * 1024 * 1024;
  const pct = Math.min(100, Math.round((used / Math.max(1, quota)) * 100));
  const localDownloadBytes = downloads.reduce((sum, d) => sum + d.sizeBytes, 0);
  const unreadNotifs = notificationsQuery.data?.unreadCount ?? 0;
  const appVersion = Constants.expoConfig?.version ?? '2.1.0';

  const currentSectionTitle =
    section === 'profile'
      ? 'Edit Profile'
      : SETTINGS_ROWS.find((r) => r.id === section)?.label ?? 'Settings';

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        {section !== null && (
          <Pressable
            onPress={() => {
              setSection(null);
              setStatusMsg(null);
              setErrorMsg(null);
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 14,
              paddingVertical: 12,
              backgroundColor: colors.surface,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
            }}
          >
            <Ionicons name="arrow-back" size={20} color={colors.primary} />
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{currentSectionTitle}</Text>
          </Pressable>
        )}

        <ScrollView contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 32 }}>
          {statusMsg && (
            <View style={{ backgroundColor: colors.primarySoft, borderRadius: 12, padding: 12 }}>
              <Text style={{ color: colors.primary, fontSize: 14, fontWeight: '600' }}>{statusMsg}</Text>
            </View>
          )}
          {errorMsg && (
            <View style={{ backgroundColor: colors.danger, borderRadius: 12, padding: 12 }}>
              <Text style={{ color: '#FFF', fontSize: 14, fontWeight: '600' }}>{errorMsg}</Text>
            </View>
          )}

          {/* MAIN SETTINGS OVERVIEW */}
          {section === null && (
            <>
              {/* Profile Header Card */}
              <Pressable
                onPress={() => openSection('profile')}
                style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <UserAvatar name={user?.displayName || 'User'} uri={user?.avatarUrl} size={58} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontWeight: '800', fontSize: 19 }} numberOfLines={1}>
                      {user?.displayName}
                    </Text>
                    <Text style={{ color: colors.muted, fontSize: 13 }} numberOfLines={1}>
                      {user?.bio || user?.email || 'Tap to edit profile & photo'}
                    </Text>
                    <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600', marginTop: 2 }}>
                      Edit Profile &amp; Photo →
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setShowNotifModal(true)}
                    accessibilityLabel="Notifications"
                    style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Ionicons name="notifications-outline" size={20} color={colors.text} />
                    {unreadNotifs > 0 && (
                      <View style={{ position: 'absolute', top: 5, right: 5, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 }}>
                        <Text style={{ color: '#FFF', fontSize: 10, fontWeight: '700' }}>{unreadNotifs > 9 ? '9+' : unreadNotifs}</Text>
                      </View>
                    )}
                  </Pressable>
                </View>

                {user?.email && !user.emailVerifiedAt && (
                  <Link href="/(auth)/verify-email" style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                    Verify your email address →
                  </Link>
                )}
              </Pressable>

              {/* Quick Shortcuts (Contacts & Saved Messages) */}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Pressable
                  onPress={() => router.push('/contacts')}
                  style={[styles.card, { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderColor: colors.border, paddingVertical: 12 }]}
                >
                  <Ionicons name="people-outline" size={18} color={colors.primary} />
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>Contacts</Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    const res = await mobileFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/self', {
                      method: 'POST',
                      body: JSON.stringify({}),
                    });
                    router.push({ pathname: '/chat/[id]', params: { id: res.conversation.id, title: 'Saved Messages' } });
                  }}
                  style={[styles.card, { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderColor: colors.border, paddingVertical: 12 }]}
                >
                  <Ionicons name="bookmark-outline" size={18} color={colors.primary} />
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>Saved Messages</Text>
                </Pressable>
              </View>

              {/* Grouped Vertical Settings Menu */}
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border, padding: 0, gap: 0, overflow: 'hidden' }]}>
                {SETTINGS_ROWS.map((item, idx) => (
                  <Pressable
                    key={item.id}
                    onPress={() => openSection(item.id)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      paddingHorizontal: 16,
                      paddingVertical: 14,
                      borderTopWidth: idx === 0 ? 0 : 1,
                      borderTopColor: colors.border,
                    }}
                  >
                    <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name={item.icon} size={18} color={colors.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{item.label}</Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{item.subtitle}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                  </Pressable>
                ))}
              </View>

              {/* Prominent Log Out Button */}
              <Pressable
                onPress={() => confirmLogout(false)}
                disabled={loggingOut}
                style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.danger, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }]}
              >
                {loggingOut ? (
                  <ActivityIndicator size="small" color={colors.danger} />
                ) : (
                  <Ionicons name="log-out-outline" size={20} color={colors.danger} />
                )}
                <Text style={{ color: colors.danger, fontWeight: '800', fontSize: 16 }}>
                  {loggingOut ? 'Logging out...' : 'Log Out'}
                </Text>
              </Pressable>
            </>
          )}

          {section === 'profile' && (
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Edit Profile</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <UserAvatar
                  name={displayName || user?.displayName || 'CC'}
                  uri={pendingAvatar?.uri ?? user?.avatarUrl}
                  size={60}
                />
                <View style={{ flexDirection: 'row', gap: 8, flex: 1, flexWrap: 'wrap' }}>
                  <Pressable
                    onPress={() => void handlePickProfilePhoto()}
                    disabled={uploadingPhoto}
                    style={{ paddingHorizontal: 14, minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' }}
                  >
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                      {uploadingPhoto
                        ? `Uploading ${photoUploadProgress ?? 0}%`
                        : user?.avatarUrl
                          ? 'Change Photo'
                          : 'Upload Photo'}
                    </Text>
                  </Pressable>
                  {uploadingPhoto && (
                    <Pressable
                      onPress={() => photoAbortRef.current?.abort()}
                      style={{ paddingHorizontal: 12, minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.danger, justifyContent: 'center' }}
                    >
                      <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Cancel</Text>
                    </Pressable>
                  )}
                  {!uploadingPhoto && photoFailed && pendingAvatar && (
                    <>
                      <Pressable
                        onPress={() => void uploadSelectedProfilePhoto(pendingAvatar)}
                        style={{ paddingHorizontal: 12, minHeight: 40, borderRadius: 10, backgroundColor: colors.primary, justifyContent: 'center' }}
                      >
                        <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 13 }}>Retry</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setPendingAvatar(null);
                          setPhotoFailed(false);
                        }}
                        style={{ paddingHorizontal: 10, minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' }}
                      >
                        <Text style={{ color: colors.muted, fontWeight: '600', fontSize: 13 }}>Discard</Text>
                      </Pressable>
                    </>
                  )}
                  {user?.avatarUrl && !uploadingPhoto && (
                    <Pressable
                      onPress={() => void patchUser({ avatarUrl: null }, 'Profile photo removed.')}
                      disabled={uploadingPhoto}
                      style={{ paddingHorizontal: 12, minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.danger, justifyContent: 'center' }}
                    >
                      <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Remove</Text>
                    </Pressable>
                  )}
                </View>
              </View>
              <TextInput
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Full Name"
                placeholderTextColor={colors.muted}
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              />
              <TextInput
                value={bio}
                onChangeText={setBio}
                multiline
                placeholder="About / Bio (optional)"
                placeholderTextColor={colors.muted}
                style={[styles.input, { color: colors.text, borderColor: colors.border, minHeight: 72 }]}
              />
              <Pressable
                onPress={() =>
                  void patchUser(
                    { displayName: displayName.trim(), bio: bio.trim() || null },
                    'Profile saved.',
                  )
                }
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Save Profile</Text>
              </Pressable>
            </View>
          )}

          {section === 'account' && (
            <View style={{ gap: 14 }}>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Account Identity</Text>
                <Text style={{ color: colors.muted, fontSize: 13 }}>Email: {user?.email ?? 'None'}</Text>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  Phone: {user?.phoneNumber ?? 'Not set'} {user?.phoneVerifiedAt ? '· Verified' : '(Not verified)'}
                </Text>
              </View>

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Change Email</Text>
                <TextInput
                  value={newEmail}
                  onChangeText={setNewEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="New email address"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                {user?.hasPassword !== false && (
                  <TextInput
                    value={emailPassword}
                    onChangeText={setEmailPassword}
                    secureTextEntry
                    placeholder="Current password"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                  />
                )}
                {emailCodeSent && (
                  <TextInput
                    value={emailCode}
                    onChangeText={setEmailCode}
                    keyboardType="number-pad"
                    maxLength={6}
                    placeholder="6-digit code"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                  />
                )}
                <Pressable
                  onPress={async () => {
                    setErrorMsg(null);
                    setStatusMsg(null);
                    try {
                      if (!emailCodeSent) {
                        await mobileFetch('/api/v1/auth/email/change/request', {
                          method: 'POST',
                          body: JSON.stringify({
                            newEmail: newEmail.trim().toLowerCase(),
                            ...(user?.hasPassword !== false ? { password: emailPassword } : {}),
                          }),
                        });
                        setEmailCodeSent(true);
                        setStatusMsg('Verification code sent to your new email.');
                      } else {
                        const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/auth/email/change/confirm', {
                          method: 'POST',
                          body: JSON.stringify({ newEmail: newEmail.trim().toLowerCase(), code: emailCode.trim() }),
                        });
                        setUser(res.user);
                        setEmailCodeSent(false);
                        setNewEmail('');
                        setEmailPassword('');
                        setEmailCode('');
                        setStatusMsg('Email updated.');
                      }
                    } catch (err) {
                      setErrorMsg(err instanceof MobileApiError ? err.message : 'Email update failed');
                    }
                  }}
                  style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>
                    {emailCodeSent ? 'Confirm Email Change' : 'Send Email Code'}
                  </Text>
                </Pressable>
              </View>

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Verify Phone Number</Text>
                <TextInput
                  value={linkPhone}
                  onChangeText={setLinkPhone}
                  keyboardType="phone-pad"
                  placeholder="+919876543210"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                {linkOtpSent && (
                  <TextInput
                    value={linkOtpCode}
                    onChangeText={setLinkOtpCode}
                    keyboardType="number-pad"
                    placeholder="Enter 6-digit code"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                  />
                )}
                <Pressable onPress={() => void handleLinkPhone()} style={[styles.primaryBtn, { backgroundColor: colors.primary }]}>
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>
                    {linkOtpSent ? 'Verify & Link Phone' : 'Verify Phone'}
                  </Text>
                </Pressable>
              </View>

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>
                  {user?.hasPassword === false ? 'Set Password' : 'Change Password'}
                </Text>
                {user?.hasPassword !== false && (
                  <View style={{ gap: 4 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        borderWidth: 1,
                        borderRadius: 12,
                        borderColor: pwdFieldErrors.currentPassword?.[0] ? colors.danger : colors.border,
                        minHeight: 48,
                      }}
                    >
                      <TextInput
                        value={currPwd}
                        onChangeText={(t) => {
                          setCurrPwd(t);
                          setPwdFieldErrors((p) => ({ ...p, currentPassword: [] }));
                        }}
                        secureTextEntry={!showCurrPwd}
                        placeholder="Current password"
                        placeholderTextColor={colors.muted}
                        style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.text }}
                      />
                      <Pressable
                        onPress={() => setShowCurrPwd((v) => !v)}
                        style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Ionicons name={showCurrPwd ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
                      </Pressable>
                    </View>
                    {pwdFieldErrors.currentPassword?.[0] && (
                      <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '600' }}>
                        {pwdFieldErrors.currentPassword[0]}
                      </Text>
                    )}
                  </View>
                )}
                <MobilePasswordFields
                  password={nextPwd}
                  onPasswordChange={(v) => {
                    setNextPwd(v);
                    setPwdFieldErrors((p) => ({ ...p, password: [] }));
                  }}
                  confirmPassword={nextPwdConfirm}
                  onConfirmPasswordChange={(v) => {
                    setNextPwdConfirm(v);
                    setPwdFieldErrors((p) => ({ ...p, confirmPassword: [] }));
                  }}
                  passwordPlaceholder="New password (min 8 chars)"
                  confirmPlaceholder="Confirm new password"
                  passwordError={pwdFieldErrors.password?.[0]}
                  confirmError={pwdFieldErrors.confirmPassword?.[0]}
                  email={user?.email ?? undefined}
                  displayName={user?.displayName}
                  phoneNumber={user?.phoneNumber ?? undefined}
                />
                <Pressable
                  onPress={async () => {
                    setErrorMsg(null);
                    setStatusMsg(null);
                    setPwdFieldErrors({});
                    const payload = {
                      password: nextPwd,
                      confirmPassword: nextPwdConfirm,
                      ...(user?.hasPassword !== false ? { currentPassword: currPwd } : {}),
                    };
                    const parsed = SetCredentialSchema.safeParse(payload);
                    if (!parsed.success) {
                      const zFields = parsed.error.flatten().fieldErrors;
                      setPwdFieldErrors(zFields as Record<string, string[]>);
                      setErrorMsg(Object.values(zFields).flat().find(Boolean) ?? 'Please fix the highlighted fields.');
                      return;
                    }
                    try {
                      const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/auth/credentials/set', {
                        method: 'POST',
                        body: JSON.stringify(payload),
                      });
                      setUser(res.user);
                      setCurrPwd('');
                      setNextPwd('');
                      setNextPwdConfirm('');
                      setStatusMsg('Password updated.');
                    } catch (err) {
                      if (err instanceof MobileApiError) {
                        if (Object.keys(err.fieldErrors).length > 0) setPwdFieldErrors(err.fieldErrors);
                        setErrorMsg(err.message);
                      } else {
                        setErrorMsg('Password update failed');
                      }
                    }
                  }}
                  style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                >
                  <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Update Password</Text>
                </Pressable>
              </View>

              <Pressable onPress={() => setShowDelete(true)} style={[styles.rowBtn, { borderColor: colors.danger }]}>
                <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 15 }}>Delete Account</Text>
              </Pressable>
            </View>
          )}

          {section === 'privacy' && (
            <View style={{ gap: 14 }}>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Privacy Controls</Text>
                <Text style={{ color: colors.muted, fontSize: 13 }}>Who can add you to group chats</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {(['EVERYONE', 'CONTACTS', 'NOBODY'] as GroupInvitePolicy[]).map((pol) => {
                    const active = (user?.groupInvitePolicy ?? 'EVERYONE') === pol;
                    return (
                      <Pressable
                        key={pol}
                        onPress={() => void patchUser({ groupInvitePolicy: pol }, 'Group invite setting saved.')}
                        style={{
                          flex: 1,
                          minHeight: 40,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: active ? colors.primary : colors.border,
                          backgroundColor: active ? colors.primarySoft : 'transparent',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Text style={{ color: active ? colors.primary : colors.text, fontSize: 12, fontWeight: '700' }}>
                          {pol}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.switchRow}>
                  <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>Show online presence</Text>
                  <Switch
                    value={Boolean(user?.showOnlineStatus ?? true)}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                    onValueChange={(val) => void patchUser({ showOnlineStatus: val })}
                  />
                </View>

                <View style={styles.switchRow}>
                  <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>Allow direct messages</Text>
                  <Switch
                    value={Boolean(user?.allowDirectMessages ?? true)}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                    onValueChange={(val) => void patchUser({ allowDirectMessages: val })}
                  />
                </View>

                <View style={styles.switchRow}>
                  <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>Discoverable by phone number</Text>
                  <Switch
                    value={Boolean(user?.phoneDiscoverable)}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                    onValueChange={(val) => void patchUser({ phoneDiscoverable: val })}
                  />
                </View>

                <View style={styles.switchRow}>
                  <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>Send read receipts</Text>
                  <Switch
                    value={Boolean(user?.readReceiptsEnabled ?? true)}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                    onValueChange={(val) => void patchUser({ readReceiptsEnabled: val })}
                  />
                </View>
              </View>

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Blocked Users</Text>
                {(blocksQuery.data?.blocks ?? []).length === 0 ? (
                  <Text style={{ color: colors.muted, fontSize: 14 }}>No blocked accounts.</Text>
                ) : (
                  (blocksQuery.data?.blocks ?? []).map((b) => (
                    <View key={b.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
                      <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{b.user.displayName}</Text>
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/blocks/${b.user.id}`, { method: 'DELETE' });
                          await queryClient.invalidateQueries({ queryKey: ['mobile-blocks'] });
                          setStatusMsg(`Unblocked ${b.user.displayName}.`);
                        }}
                      >
                        <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>Unblock</Text>
                      </Pressable>
                    </View>
                  ))
                )}
              </View>
            </View>
          )}

          {section === 'notifications' && (
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Notifications</Text>
              <View style={styles.switchRow}>
                <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>Focus / Exam Mode (Quiet alerts)</Text>
                <Switch
                  value={Boolean(user?.examModeEnabled)}
                  trackColor={{ false: colors.border, true: colors.primary }}
                  thumbColor="#FFFFFF"
                  onValueChange={(val) => void patchUser({ examModeEnabled: val })}
                />
              </View>
              <View style={styles.switchRow}>
                <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>Hide message previews</Text>
                <Switch
                  value={Boolean(user?.hideNotificationPreviews)}
                  trackColor={{ false: colors.border, true: colors.primary }}
                  thumbColor="#FFFFFF"
                  onValueChange={(val) => void patchUser({ hideNotificationPreviews: val })}
                />
              </View>
              <Pressable onPress={() => setShowNotifModal(true)} style={[styles.rowBtn, { borderColor: colors.border }]}>
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15 }}>
                  Open Notification Center ({unreadNotifs} unread)
                </Text>
              </Pressable>
            </View>
          )}

          {section === 'storage' && (
            <View style={{ gap: 14 }}>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>
                  Cloud Storage ({pct}%)
                </Text>
                <View style={[styles.barBg, { backgroundColor: colors.subtle }]}>
                  <View style={[styles.barFill, { backgroundColor: colors.primary, width: `${pct}%` }]} />
                </View>
                <Text style={{ color: colors.muted, fontSize: 14 }}>
                  {(used / (1024 * 1024)).toFixed(2)} MB / {(quota / (1024 * 1024)).toFixed(0)} MB used
                </Text>
              </View>

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Device Downloads &amp; Archive</Text>
                <Text style={{ color: colors.muted, fontSize: 14 }}>
                  {downloads.length} file(s) · {Math.max(0, Math.round(localDownloadBytes / 1024))} KB stored offline on this phone
                </Text>
                <Pressable
                  onPress={() => router.push('/(tabs)/library')}
                  style={[styles.rowBtn, { borderColor: colors.border }]}
                >
                  <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                    View Archived Notes &amp; Downloads
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    Alert.alert('Remove Offline Files', 'Delete all locally downloaded files from device storage?', [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Clear Downloads',
                        style: 'destructive',
                        onPress: async () => {
                          await clearAllOfflineUserData();
                          setDownloads([]);
                          setStatusMsg('All device downloads removed.');
                        },
                      },
                    ]);
                  }}
                  style={[styles.rowBtn, { borderColor: colors.danger }]}
                >
                  <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 14 }}>Remove All Device Downloads</Text>
                </Pressable>
              </View>
            </View>
          )}

          {section === 'devices' && (
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Linked Devices</Text>
                <Pressable onPress={() => confirmLogout(true)}>
                  <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Log out all devices</Text>
                </Pressable>
              </View>
              {(sessionsQuery.data?.sessions ?? []).map((s) => (
                <View key={s.id} style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>
                      {s.deviceName || 'Device'} {s.isCurrent ? '(This Device)' : ''}
                    </Text>
                    {!s.isCurrent && (
                      <Pressable
                        onPress={async () => {
                          await mobileFetch(`/api/v1/auth/sessions/${s.id}`, { method: 'DELETE' });
                          await queryClient.invalidateQueries({ queryKey: ['mobile-sessions'] });
                        }}
                      >
                        <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Log out</Text>
                      </Pressable>
                    )}
                  </View>
                  <Text style={{ color: colors.muted, fontSize: 13 }}>
                    {s.browser} · {s.os} · {formatDeviceLastActive(s.lastUsedAt, s.createdAt, s.isCurrent)}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {section === 'appearance' && (
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>App Theme</Text>
              {(
                [
                  ['system', 'System Default', 'Follow Android dark/light setting'],
                  ['light', 'Light Mode', 'Crisp white & neutral surface'],
                  ['dark', 'Dark Mode', 'Low-glare charcoal surface'],
                ] as Array<[ThemeMode, string, string]>
              ).map(([mode, label, desc]) => {
                const active = themeMode === mode;
                return (
                  <Pressable
                    key={mode}
                    onPress={() => setThemeMode(mode)}
                    style={[
                      styles.rowBtn,
                      {
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        borderColor: active ? colors.primary : colors.border,
                        backgroundColor: active ? colors.primarySoft : 'transparent',
                        paddingVertical: 10,
                      },
                    ]}
                  >
                    <View>
                      <Text style={{ color: active ? colors.primary : colors.text, fontWeight: '700', fontSize: 15 }}>
                        {label}
                      </Text>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{desc}</Text>
                    </View>
                    {active && <Ionicons name="checkmark-circle" size={20} color={colors.primary} />}
                  </Pressable>
                );
              })}
            </View>
          )}

          {section === 'help' && (
            <View style={{ gap: 14 }}>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>About CampusChat</Text>
                <Text style={{ color: colors.muted, fontSize: 14 }}>
                  Version {appVersion} · Connect. Collaborate. Learn.
                </Text>
                <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 20 }}>
                  • Add friends safely via Contacts or Personal Invite Links.{'\n'}
                  • Tap any chat or group header to open Contact Info or Group Info &amp; Shared Media.{'\n'}
                  • Use Subjects to organize unit notes, doubts, announcements, and revision cards.
                </Text>
              </View>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>Privacy Policy &amp; Terms</Text>
                <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
                  Your chats, attachments, and private Library items require authenticated membership and are stored in private encrypted storage. You control phone discoverability, read receipts, and account deletion directly from Account &amp; Privacy.
                </Text>
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Notification Center Modal */}
      <Modal visible={showNotifModal} animationType="slide" onRequestClose={() => setShowNotifModal(false)}>
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 19 }}>Notifications</Text>
            <View style={{ flexDirection: 'row', gap: 16 }}>
              {unreadNotifs > 0 && (
                <Pressable
                  onPress={async () => {
                    await mobileFetch('/api/v1/notifications/read-all', { method: 'POST', body: JSON.stringify({}) });
                    await queryClient.invalidateQueries({ queryKey: ['mobile-notifications'] });
                  }}
                >
                  <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>Mark all read</Text>
                </Pressable>
              )}
              <Pressable onPress={() => setShowNotifModal(false)}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>Close</Text>
              </Pressable>
            </View>
          </View>
          <ScrollView contentContainerStyle={{ padding: 14, gap: 10 }}>
            {(notificationsQuery.data?.notifications ?? []).length === 0 ? (
              <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center', padding: 20 }}>No notifications yet.</Text>
            ) : (
              (notificationsQuery.data?.notifications ?? []).map((n) => (
                <View key={n.id} style={[styles.card, { backgroundColor: colors.surface, borderColor: !n.readAt ? colors.primary : colors.border }]}>
                  <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>{n.title}</Text>
                  <Text style={{ color: colors.muted, fontSize: 14 }}>{n.body}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{new Date(n.createdAt).toLocaleString()}</Text>
                </View>
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Delete Account Modal */}
      <Modal visible={showDelete} transparent animationType="fade" onRequestClose={() => setShowDelete(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border, width: '100%' }]}>
            <Text style={{ color: colors.danger, fontWeight: '800', fontSize: 18 }}>
              Delete CampusChat Account
            </Text>
            <Text style={{ color: colors.muted, fontSize: 14 }}>
              {user?.hasPassword === false
                ? 'Verify via OTP to permanently delete your account.'
                : 'Enter your password to permanently delete your profile, messages, and files.'}
            </Text>
            {deleteError && <Text style={{ color: colors.danger, fontSize: 14 }}>{deleteError}</Text>}

            {user?.hasPassword === false ? (
              <>
                {user.phoneNumber && (
                  <Pressable
                    onPress={async () => {
                      await mobileFetch('/api/v1/auth/phone/request-otp', {
                        method: 'POST',
                        body: JSON.stringify({ phoneNumber: user.phoneNumber, purpose: 'RECOVERY' }),
                      });
                      setDeleteOtpSent(true);
                    }}
                    style={[styles.rowBtn, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                      {deleteOtpSent ? 'Resend Deletion OTP' : `Send OTP to ${user.phoneNumber}`}
                    </Text>
                  </Pressable>
                )}
                <TextInput
                  value={deleteOtp}
                  onChangeText={setDeleteOtp}
                  keyboardType="number-pad"
                  placeholder="Enter 6-digit OTP"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
              </>
            ) : (
              <TextInput
                secureTextEntry
                value={deletePassword}
                onChangeText={setDeletePassword}
                placeholder="Password"
                placeholderTextColor={colors.muted}
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              />
            )}

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
              <Pressable onPress={() => setShowDelete(false)} style={styles.smallBtn}>
                <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleDeleteAccount()}
                style={[styles.smallBtn, { backgroundColor: colors.danger, borderRadius: 10 }]}
              >
                <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>Confirm Delete</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 10 },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48 },
  barBg: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8 },
  rowBtn: { borderWidth: 1, borderRadius: 12, minHeight: 48, justifyContent: 'center', paddingHorizontal: 14 },
  primaryBtn: { borderRadius: 12, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'center',
    padding: 20,
  },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 48, fontSize: 16 },
  smallBtn: { paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
});
