import { useCallback, useState } from 'react';
import {
  Image,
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
import { Link, useFocusEffect, useRouter } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import {
  SetCredentialSchema,
  type ConversationDTO,
  type GroupInvitePolicy,
  type NotificationDTO,
  type PublicUserDTO,
  type SessionDeviceDTO,
} from '@mca/shared';
import { MobilePasswordFields } from '../../src/components/MobilePasswordFields';
import { mobileFetch, MobileApiError, resolveMobileFileUrl, uploadMobileFile } from '../../src/lib/api';
import { clearAuthTokens, getRefreshToken } from '../../src/lib/authStorage';
import { unregisterCampusPushToken } from '../../src/lib/notifications';
import {
  clearAllOfflineUserData,
  listOfflineResources,
  type OfflineResourceRecord,
} from '../../src/lib/offlineDb';
import { disconnectMobileSocket } from '../../src/lib/socket';
import { useMobileStore } from '../../src/stores/useMobileStore';

type MobileSettingsTab =
  | 'profile'
  | 'account'
  | 'privacy'
  | 'notifications'
  | 'chats'
  | 'storage'
  | 'devices'
  | 'appearance'
  | 'help';

const SETTINGS_ITEMS: Array<{ id: MobileSettingsTab; label: string }> = [
  { id: 'profile', label: 'Edit Profile' },
  { id: 'account', label: 'Account' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'chats', label: 'Chats' },
  { id: 'storage', label: 'Storage & Data' },
  { id: 'devices', label: 'Linked Devices' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'help', label: 'Help & Support' },
];

function formatDeviceLastActive(lastUsedAt: string | null | undefined, createdAt?: string | null, isCurrent?: boolean): string {
  if (isCurrent) return 'Active Now';
  const raw = lastUsedAt ?? createdAt;
  if (!raw) return 'Recently active';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return 'Recently active';
  return `Last active ${dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}

export default function ProfileScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, setUser, colors, theme, toggleTheme } = useMobileStore();

  const [section, setSection] = useState<MobileSettingsTab>('profile');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');

  // Account: Email change, Phone link, Set/Change password
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [emailCodeSent, setEmailCodeSent] = useState(false);

  const [linkPhone, setLinkPhone] = useState(user?.phoneNumber ?? '+91');
  const [linkOtpSent, setLinkOtpSent] = useState(false);
  const [linkOtpCode, setLinkOtpCode] = useState('');

  const [currPwd, setCurrPwd] = useState('');
  const [showCurrPwd, setShowCurrPwd] = useState(false);
  const [nextPwd, setNextPwd] = useState('');
  const [nextPwdConfirm, setNextPwdConfirm] = useState('');
  const [pwdFieldErrors, setPwdFieldErrors] = useState<Record<string, string[]>>({});

  // Local device downloads
  const [downloads, setDownloads] = useState<OfflineResourceRecord[]>([]);
  const [showNotifModal, setShowNotifModal] = useState(false);

  // Delete modal
  const [showDelete, setShowDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteOtp, setDeleteOtp] = useState('');
  const [deleteOtpSent, setDeleteOtpSent] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void listOfflineResources().then(setDownloads).catch(() => undefined);
    }, []),
  );

  const storageQuery = useQuery({
    queryKey: ['mobile-storage'],
    queryFn: () =>
      mobileFetch<{ storageQuotaBytes: number; storageUsedBytes: number }>('/api/v1/users/me/storage'),
  });

  const sessionsQuery = useQuery({
    queryKey: ['mobile-sessions'],
    queryFn: () => mobileFetch<{ sessions: SessionDeviceDTO[] }>('/api/v1/auth/sessions'),
    enabled: section === 'devices',
  });

  const blocksQuery = useQuery({
    queryKey: ['mobile-blocks'],
    queryFn: () => mobileFetch<{ blocks: Array<{ id: string; user: PublicUserDTO }> }>('/api/v1/blocks'),
    enabled: section === 'privacy',
  });

  const notificationsQuery = useQuery({
    queryKey: ['mobile-notifications'],
    queryFn: () => mobileFetch<{ notifications: NotificationDTO[]; unreadCount: number }>('/api/v1/notifications'),
  });

  async function patchUser(patch: Record<string, unknown>, message?: string) {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/users/me', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setUser(res.user);
      if (message) setStatusMsg(message);
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Failed to update settings');
    }
  }

  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  async function handlePickProfilePhoto() {
    setErrorMsg(null);
    setStatusMsg(null);
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    if (asset.size && asset.size > 5 * 1024 * 1024) {
      setErrorMsg('Profile photo must be 5 MB or smaller.');
      return;
    }
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadMobileFile({
        uri: asset.uri,
        fileName: asset.name ?? 'avatar.jpg',
        mimeType: asset.mimeType ?? 'image/jpeg',
        sizeBytes: asset.size ?? 1024,
      });
      await patchUser({ avatarUrl: uploaded.url }, 'Profile photo updated.');
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Unable to upload profile photo');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleLinkPhone() {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (!linkOtpSent) {
        await mobileFetch('/api/v1/auth/phone/request-otp', {
          method: 'POST',
          body: JSON.stringify({
            phoneNumber: linkPhone.trim(),
            purpose: user?.phoneNumber ? 'CHANGE' : 'LINK',
          }),
        });
        setLinkOtpSent(true);
        setStatusMsg(`Verification code sent to ${linkPhone.trim()}.`);
        return;
      }

      const res = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/auth/phone/link', {
        method: 'POST',
        body: JSON.stringify({
          phoneNumber: linkPhone.trim(),
          code: linkOtpCode.trim(),
          purpose: user?.phoneNumber ? 'CHANGE' : 'LINK',
        }),
      });
      setUser(res.user);
      setLinkOtpSent(false);
      setLinkOtpCode('');
      setStatusMsg('Phone number verified.');
    } catch (err) {
      setErrorMsg(err instanceof MobileApiError ? err.message : 'Phone verification failed');
    }
  }

  async function handleLogout(all = false) {
    const refreshToken = await getRefreshToken();
    await unregisterCampusPushToken();
    await mobileFetch(all ? '/api/v1/auth/logout-all' : '/api/v1/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
    await clearAuthTokens();
    await clearAllOfflineUserData().catch(() => undefined);
    disconnectMobileSocket();
    queryClient.clear();
    setUser(null);
    router.replace('/(auth)/login');
  }

  async function handleDeleteAccount() {
    setDeleteError(null);
    try {
      await mobileFetch('/api/v1/users/me', {
        method: 'DELETE',
        body: JSON.stringify(
          user?.hasPassword === false ? { otpCode: deleteOtp.trim() } : { password: deletePassword },
        ),
      });
      await clearAuthTokens();
      await clearAllOfflineUserData().catch(() => undefined);
      disconnectMobileSocket();
      queryClient.clear();
      setUser(null);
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

  return (
    <SafeAreaView edges={['bottom']} style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 14 }}>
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

          {/* Profile Header Card */}
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              {user?.avatarUrl ? (
                <Image
                  source={{ uri: resolveMobileFileUrl(user.avatarUrl) }}
                  style={{ width: 50, height: 50, borderRadius: 14, backgroundColor: colors.subtle }}
                />
              ) : null}
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontWeight: '800', fontSize: 20 }}>{user?.displayName}</Text>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  {user?.email ?? ''} {user?.emailVerifiedAt ? '· Verified' : '· Unverified'}
                </Text>
              </View>
              <Pressable
                onPress={() => setShowNotifModal(true)}
                accessibilityLabel="Notifications"
                style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.subtle, alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="notifications-outline" size={22} color={colors.text} />
                {unreadNotifs > 0 && (
                  <View style={{ position: 'absolute', top: 6, right: 6, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 }}>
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
          </View>

          {/* 9-Category Selector Strip */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {SETTINGS_ITEMS.map((item) => {
              const active = section === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setSection(item.id)}
                  style={{
                    minHeight: 42,
                    paddingHorizontal: 14,
                    borderRadius: 999,
                    backgroundColor: active ? colors.primary : colors.surface,
                    borderWidth: 1,
                    borderColor: active ? colors.primary : colors.border,
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: active ? '#FFF' : colors.text, fontWeight: '700', fontSize: 14 }}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {section === 'profile' && (
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Edit Profile</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                {user?.avatarUrl ? (
                  <Image
                    source={{ uri: resolveMobileFileUrl(user.avatarUrl) }}
                    style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: colors.subtle }}
                  />
                ) : (
                  <View style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 18 }}>
                      {(displayName || user?.displayName || 'CC').slice(0, 2).toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={{ flexDirection: 'row', gap: 8, flex: 1, flexWrap: 'wrap' }}>
                  <Pressable
                    onPress={() => void handlePickProfilePhoto()}
                    disabled={uploadingPhoto}
                    style={{ paddingHorizontal: 14, minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' }}
                  >
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                      {uploadingPhoto ? 'Uploading...' : user?.avatarUrl ? 'Change Photo' : 'Upload Photo'}
                    </Text>
                  </Pressable>
                  {user?.avatarUrl && (
                    <Pressable
                      onPress={() => void patchUser({ avatarUrl: null }, 'Profile photo removed.')}
                      disabled={uploadingPhoto}
                      style={{ paddingHorizontal: 12, minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.danger, justifyContent: 'center' }}
                    >
                      <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Remove Photo</Text>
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
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Phone Number</Text>
                <TextInput
                  value={linkPhone}
                  onChangeText={setLinkPhone}
                  keyboardType="phone-pad"
                  placeholder="+14155551234"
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
                        accessibilityLabel={showCurrPwd ? 'Hide current password' : 'Show current password'}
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
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Privacy</Text>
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
                <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>Focus / Exam Mode</Text>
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

          {section === 'chats' && (
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Chats & Contacts</Text>
              <Pressable onPress={() => router.push('/contacts')} style={[styles.rowBtn, { borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Contacts & Sync</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  const res = await mobileFetch<{ conversation: ConversationDTO }>('/api/v1/conversations/self', {
                    method: 'POST',
                    body: JSON.stringify({}),
                  });
                  router.push({ pathname: '/chat/[id]', params: { id: res.conversation.id, title: 'Saved Messages' } });
                }}
                style={[styles.rowBtn, { borderColor: colors.border }]}
              >
                <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>Saved Messages</Text>
              </Pressable>
            </View>
          )}

          {section === 'storage' && (
            <View style={{ gap: 14 }}>
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>
                  Cloud Server Storage ({pct}%)
                </Text>
                <View style={[styles.barBg, { backgroundColor: colors.subtle }]}>
                  <View style={[styles.barFill, { backgroundColor: colors.primary, width: `${pct}%` }]} />
                </View>
                <Text style={{ color: colors.muted, fontSize: 14 }}>
                  {(used / (1024 * 1024)).toFixed(2)} MB / {(quota / (1024 * 1024)).toFixed(0)} MB used
                </Text>
              </View>

              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Device Downloads</Text>
                <Text style={{ color: colors.muted, fontSize: 14 }}>
                  {downloads.length} file(s) · {Math.max(0, Math.round(localDownloadBytes / 1024))} KB stored on this phone
                </Text>
                <Pressable
                  onPress={async () => {
                    await clearAllOfflineUserData();
                    setDownloads([]);
                    setStatusMsg('All device downloads removed.');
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
                <Pressable onPress={() => void handleLogout(true)}>
                  <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Sign out all</Text>
                </Pressable>
              </View>
              {(sessionsQuery.data?.sessions ?? []).map((s) => (
                <View key={s.id} style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>
                      {s.deviceName || 'Device'} {s.isCurrent ? '(Current Device)' : ''}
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
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Appearance</Text>
              <Pressable onPress={toggleTheme} style={[styles.rowBtn, { borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>
                  Switch to {theme === 'dark' ? 'Light' : 'Dark'} Theme
                </Text>
              </Pressable>
            </View>
          )}

          {section === 'help' && (
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 17 }}>Help &amp; Support</Text>
              <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
                Use Contacts to sync phone numbers or add classmates privately. Downloaded PDFs live in Library under Downloads.
              </Text>
              <Pressable onPress={() => void handleLogout(false)} style={[styles.rowBtn, { borderColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }}>Sign Out</Text>
              </Pressable>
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
