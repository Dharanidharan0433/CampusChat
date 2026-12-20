import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Link, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { PublicUserDTO } from '@mca/shared';
import { CampusChatBrandMark } from '../../src/components/BrandHeader';
import { mobileFetch, MobileApiError } from '../../src/lib/api';
import { setAuthTokens } from '../../src/lib/authStorage';
import { registerForCampusPushNotifications } from '../../src/lib/notifications';
import { ensureAccountCacheIsolation } from '../../src/lib/offlineDb';
import { connectMobileSocket } from '../../src/lib/socket';
import { useMobileStore } from '../../src/stores/useMobileStore';

export default function LoginScreen() {
  const router = useRouter();
  const { setUser, colors } = useMobileStore();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Legacy phone-only migration flow
  const [showLegacyModal, setShowLegacyModal] = useState(false);
  const [legacyPhone, setLegacyPhone] = useState('+91');
  const [legacyOtpSent, setLegacyOtpSent] = useState(false);
  const [legacyOtp, setLegacyOtp] = useState('');
  const [legacyEmail, setLegacyEmail] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function finishAuth(res: { user: PublicUserDTO; accessToken: string; refreshToken: string }) {
    await ensureAccountCacheIsolation(res.user.id).catch(() => undefined);
    await setAuthTokens({
      accessToken: res.accessToken,
      refreshToken: res.refreshToken,
    });
    setUser(res.user);
    await connectMobileSocket(res.user.id);
    void registerForCampusPushNotifications();
    router.replace('/(tabs)/chats');
  }

  async function handleLogin() {
    setError(null);
    setSubmitting(true);
    try {
      const res = await mobileFetch<{
        user: PublicUserDTO;
        accessToken: string;
        refreshToken: string;
      }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: email.trim().toLowerCase(), password }),
      });
      await finishAuth(res);
    } catch (err) {
      if (err instanceof MobileApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        const targetEmail =
          typeof err.details?.email === 'string' && err.details.email
            ? err.details.email
            : email.trim().toLowerCase();
        const masked = typeof err.details?.maskedEmail === 'string' ? err.details.maskedEmail : '';
        const pendingToken =
          typeof err.details?.pendingToken === 'string' ? err.details.pendingToken : '';
        router.push({
          pathname: '/(auth)/verify-email',
          params: {
            email: targetEmail,
            ...(masked ? { masked } : {}),
            ...(pendingToken ? { pendingToken } : {}),
          },
        });
        return;
      }
      setError(err instanceof MobileApiError ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLegacyUpgrade() {
    setError(null);
    setSubmitting(true);
    try {
      if (!legacyOtpSent) {
        await mobileFetch('/api/v1/auth/phone/request-otp', {
          method: 'POST',
          body: JSON.stringify({ phoneNumber: legacyPhone.trim(), purpose: 'LOGIN' }),
        });
        setLegacyOtpSent(true);
        return;
      }
      const res = await mobileFetch<{
        user?: PublicUserDTO;
        accessToken?: string;
        refreshToken?: string;
      }>('/api/v1/auth/phone/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          phoneNumber: legacyPhone.trim(),
          purpose: 'LOGIN',
          code: legacyOtp.trim(),
        }),
      });
      if (res.accessToken && res.refreshToken) {
        await setAuthTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      }
      if (legacyEmail.trim() && legacyPassword.trim()) {
        const up = await mobileFetch<{ user: PublicUserDTO }>('/api/v1/auth/credentials/set', {
          method: 'POST',
          body: JSON.stringify({ email: legacyEmail.trim().toLowerCase(), password: legacyPassword }),
        });
        if (res.accessToken && res.refreshToken) {
          await finishAuth({ user: up.user, accessToken: res.accessToken, refreshToken: res.refreshToken });
          setShowLegacyModal(false);
          return;
        }
      }
      if (res.user && res.accessToken && res.refreshToken) {
        await finishAuth({ user: res.user, accessToken: res.accessToken, refreshToken: res.refreshToken });
        setShowLegacyModal(false);
      }
    } catch (err) {
      setError(err instanceof MobileApiError ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 }}>
              <CampusChatBrandMark size={38} />
              <View>
                <Text style={[styles.brand, { color: colors.text }]}>CampusChat</Text>
                <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>Connect. Collaborate. Learn.</Text>
              </View>
            </View>
            <Text style={[styles.heading, { color: colors.text }]}>Sign In</Text>

            {error && (
              <View style={[styles.errBox, { borderColor: colors.danger }]}>
                <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text>
              </View>
            )}

            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="Email address"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
            />
            <View style={[styles.pwdWrap, { borderColor: colors.border, backgroundColor: colors.background }]}>
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                placeholder="Password"
                placeholderTextColor={colors.muted}
                style={[styles.pwdInput, { color: colors.text }]}
              />
              <Pressable onPress={() => setShowPassword((v) => !v)} style={styles.eyeBtn} accessibilityLabel="Toggle password">
                <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
              </Pressable>
            </View>

            <Pressable
              disabled={submitting || !email.trim() || !password}
              onPress={() => void handleLogin()}
              style={[styles.button, { backgroundColor: colors.primary, opacity: submitting ? 0.6 : 1 }]}
            >
              <Text style={styles.buttonText}>{submitting ? 'Signing in...' : 'Sign In'}</Text>
            </Pressable>

            <View style={styles.auxLinks}>
              <Link href="/(auth)/forgot-password" style={{ color: colors.primary, fontSize: 14, fontWeight: '600' }}>
                Forgot password?
              </Link>
              <Pressable onPress={() => setShowLegacyModal(true)} style={{ paddingVertical: 4 }}>
                <Text style={{ color: colors.muted, fontSize: 13, fontWeight: '600' }}>Phone-only account?</Text>
              </Pressable>
            </View>

            <View style={styles.footer}>
              <Text style={{ color: colors.muted, fontSize: 14 }}>New to CampusChat?</Text>
              <Link href="/(auth)/register" style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                Create Account
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={showLegacyModal} transparent animationType="fade" onRequestClose={() => setShowLegacyModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text }}>Add Email &amp; Password</Text>
            <Text style={{ fontSize: 13, color: colors.muted }}>
              Previously signed up with a phone number only? Verify your phone once to add your email and password.
            </Text>
            <TextInput
              value={legacyPhone}
              onChangeText={setLegacyPhone}
              keyboardType="phone-pad"
              placeholder="+919876543210"
              placeholderTextColor={colors.muted}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />
            {legacyOtpSent && (
              <>
                <TextInput
                  value={legacyOtp}
                  onChangeText={setLegacyOtp}
                  keyboardType="number-pad"
                  placeholder="6-digit OTP"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                <TextInput
                  value={legacyEmail}
                  onChangeText={setLegacyEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="Email address"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
                <TextInput
                  value={legacyPassword}
                  onChangeText={setLegacyPassword}
                  secureTextEntry
                  placeholder="Choose a password"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                />
              </>
            )}
            <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
              <Pressable onPress={() => setShowLegacyModal(false)} style={{ paddingHorizontal: 14, minHeight: 42, justifyContent: 'center' }}>
                <Text style={{ color: colors.muted, fontWeight: '600' }}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => void handleLegacyUpgrade()} style={[styles.button, { paddingHorizontal: 18, backgroundColor: colors.primary }]}>
                <Text style={styles.buttonText}>{legacyOtpSent ? 'Verify & Save' : 'Send Code'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 24, gap: 14 },
  brand: { fontSize: 16, fontWeight: '800' },
  heading: { fontSize: 28, fontWeight: '800' },
  tagline: { fontSize: 14, marginBottom: 4 },
  errBox: { borderWidth: 1, borderRadius: 12, padding: 10 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, minHeight: 52, fontSize: 16 },
  pwdWrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, minHeight: 52 },
  pwdInput: { flex: 1, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16 },
  eyeBtn: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  button: { borderRadius: 12, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  buttonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 17 },
  auxLinks: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 },
  footer: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 6 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(24,24,27,0.6)', justifyContent: 'center', padding: 16 },
});
