import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import type { PublicUserDTO } from '@mca/shared';
import { mobileFetch, MobileApiError } from '../../src/lib/api';
import { setAuthTokens } from '../../src/lib/authStorage';
import { registerForCampusPushNotifications } from '../../src/lib/notifications';
import { ensureAccountCacheIsolation } from '../../src/lib/offlineDb';
import { connectMobileSocket } from '../../src/lib/socket';
import { useMobileStore } from '../../src/stores/useMobileStore';

export default function VerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string; masked?: string; pendingToken?: string }>();
  const { user, setUser, colors } = useMobileStore();

  const [email, setEmail] = useState(params.email ?? user?.email ?? '');
  const [masked, setMasked] = useState(params.masked ?? params.email ?? user?.email ?? '');
  const [pendingToken, setPendingToken] = useState(params.pendingToken ?? '');
  const [otpCode, setOtpCode] = useState('');
  const [cooldown, setCooldown] = useState(60);
  const [changingEmail, setChangingEmail] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function handleVerifyOtp() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await mobileFetch<{
        ok: boolean;
        user: PublicUserDTO;
        accessToken?: string;
        refreshToken?: string;
      }>('/api/v1/auth/email/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: otpCode.trim(),
          purpose: 'VERIFY_EMAIL',
        }),
      });

      if (res.accessToken && res.refreshToken) {
        await ensureAccountCacheIsolation(res.user.id).catch(() => undefined);
        await setAuthTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      }
      setUser(res.user);
      await connectMobileSocket(res.user.id);
      void registerForCampusPushNotifications();
      router.replace('/(tabs)/chats');
    } catch (err) {
      setError(err instanceof MobileApiError ? err.message : 'Invalid or expired code');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendOtp() {
    if (!email.trim() || cooldown > 0) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await mobileFetch<{ maskedEmail?: string }>('/api/v1/auth/email/request-otp', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), purpose: 'VERIFY_EMAIL' }),
      });
      if (res.maskedEmail) setMasked(res.maskedEmail);
      setCooldown(60);
      setInfo('A new 6-digit verification code has been sent to your email.');
    } catch (err) {
      setError(err instanceof MobileApiError ? err.message : 'Could not resend verification code');
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeEmail() {
    if (!newEmailInput.trim()) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const nextEmail = newEmailInput.trim().toLowerCase();
      const res = await mobileFetch<{ maskedEmail?: string; pendingToken?: string }>('/api/v1/auth/email/change-pending', {
        method: 'POST',
        body: JSON.stringify({
          currentEmail: email.trim().toLowerCase(),
          newEmail: nextEmail,
          ...(pendingToken ? { pendingToken } : {}),
        }),
      });
      if (res.pendingToken) setPendingToken(res.pendingToken);
      setEmail(nextEmail);
      setMasked(res.maskedEmail ?? nextEmail);
      setChangingEmail(false);
      setNewEmailInput('');
      setCooldown(60);
      setInfo(`Verification code sent to ${res.maskedEmail ?? nextEmail}.`);
    } catch (err) {
      setError(err instanceof MobileApiError ? err.message : 'Could not update email address');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.heading, { color: colors.text }]}>Verify Your Email</Text>
            <Text style={{ color: colors.muted, fontSize: 14 }}>
              Enter the 6-digit code sent to {masked || email || 'your email'}. Codes expire in 10 minutes.
            </Text>

            {error && <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text>}
            {info && <Text style={{ color: colors.primary, fontSize: 13 }}>{info}</Text>}

            {!changingEmail ? (
              <>
                {!params.email && (
                  <TextInput
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    placeholder="Email address"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                  />
                )}
                <TextInput
                  value={otpCode}
                  onChangeText={(txt) => setOtpCode(txt.replace(/\D/g, '').slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="6-digit code"
                  placeholderTextColor={colors.muted}
                  style={[
                    styles.input,
                    { color: colors.text, borderColor: colors.border, backgroundColor: colors.background, fontSize: 20, letterSpacing: 6, textAlign: 'center' },
                  ]}
                />
                <Pressable
                  disabled={busy || otpCode.trim().length !== 6}
                  onPress={() => void handleVerifyOtp()}
                  style={[styles.button, { backgroundColor: colors.primary, opacity: otpCode.trim().length !== 6 ? 0.6 : 1 }]}
                >
                  <Text style={styles.buttonText}>{busy ? 'Verifying...' : 'Verify & Continue'}</Text>
                </Pressable>
                <Pressable
                  disabled={busy || cooldown > 0}
                  onPress={() => void handleResendOtp()}
                  style={[styles.outlineBtn, { borderColor: colors.border }]}
                >
                  <Text style={{ color: cooldown > 0 ? colors.muted : colors.primary, fontWeight: '700', fontSize: 14 }}>
                    {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend Code'}
                  </Text>
                </Pressable>
                <Pressable onPress={() => setChangingEmail(true)} style={{ alignItems: 'center', paddingVertical: 6 }}>
                  <Text style={{ color: colors.primary, fontWeight: '600', fontSize: 14 }}>Change Email Address</Text>
                </Pressable>
              </>
            ) : (
              <>
                <TextInput
                  value={newEmailInput}
                  onChangeText={setNewEmailInput}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="New email address"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                />
                <Pressable disabled={busy} onPress={() => void handleChangeEmail()} style={[styles.button, { backgroundColor: colors.primary }]}>
                  <Text style={styles.buttonText}>Update & Send Code</Text>
                </Pressable>
                <Pressable onPress={() => setChangingEmail(false)} style={[styles.outlineBtn, { borderColor: colors.border }]}>
                  <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>Cancel</Text>
                </Pressable>
              </>
            )}

            <Link href={user ? '/(tabs)/profile' : '/(auth)/login'} style={{ color: colors.muted, textAlign: 'center', fontSize: 14, fontWeight: '600', paddingVertical: 6 }}>
              Back to Sign In
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 22, gap: 14 },
  heading: { fontSize: 26, fontWeight: '800' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, minHeight: 52, fontSize: 16 },
  button: { borderRadius: 12, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  outlineBtn: { borderWidth: 1, borderRadius: 12, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 17 },
});
