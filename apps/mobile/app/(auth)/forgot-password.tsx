import { useState } from 'react';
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
import { Link, useRouter } from 'expo-router';
import { RecoverWithOtpSchema, ResetPasswordSchema } from '@mca/shared';
import { MobilePasswordFields } from '../../src/components/MobilePasswordFields';
import { mobileFetch, MobileApiError } from '../../src/lib/api';
import { useMobileStore } from '../../src/stores/useMobileStore';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { colors } = useMobileStore();
  const [mode, setMode] = useState<'phone' | 'email'>('phone');

  const [phoneNumber, setPhoneNumber] = useState('+91');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [email, setEmail] = useState('');
  const [emailToken, setEmailToken] = useState('');
  const [resetSent, setResetSent] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [info, setInfo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handlePhoneRecover() {
    setError(null);
    setFieldErrors({});
    setInfo(null);
    setSubmitting(true);
    try {
      if (!otpSent) {
        await mobileFetch('/api/v1/auth/phone/request-otp', {
          method: 'POST',
          body: JSON.stringify({ phoneNumber: phoneNumber.trim(), purpose: 'RECOVERY' }),
        });
        setOtpSent(true);
        setInfo(`Recovery OTP sent to ${phoneNumber.trim()}.`);
        return;
      }

      const parsed = RecoverWithOtpSchema.safeParse({
        phoneNumber: phoneNumber.trim(),
        code: otpCode.trim(),
        password: newPassword,
        confirmPassword: confirmNewPassword,
      });
      if (!parsed.success) {
        const zFields = parsed.error.flatten().fieldErrors;
        setFieldErrors(zFields as Record<string, string[]>);
        setError(Object.values(zFields).flat().find(Boolean) ?? 'Please fix the highlighted fields.');
        return;
      }

      await mobileFetch<{ ok: boolean }>('/api/v1/auth/phone/recover', {
        method: 'POST',
        body: JSON.stringify({
          phoneNumber: phoneNumber.trim(),
          code: otpCode.trim(),
          password: newPassword,
          confirmPassword: confirmNewPassword,
        }),
      });
      setInfo('Password updated! You can now sign in with your phone number and new password.');
      router.replace('/(auth)/login');
    } catch (err) {
      if (err instanceof MobileApiError) {
        if (Object.keys(err.fieldErrors).length > 0) setFieldErrors(err.fieldErrors);
        setError(err.message);
      } else {
        setError('Recovery failed');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEmailReset() {
    setError(null);
    setFieldErrors({});
    setInfo(null);
    setSubmitting(true);
    try {
      if (!resetSent) {
        await mobileFetch('/api/v1/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim().toLowerCase() }),
        });
        setResetSent(true);
        setInfo('If an account exists for this email, a reset link/token has been sent.');
        return;
      }

      const parsed = ResetPasswordSchema.safeParse({
        token: emailToken.trim(),
        password: newPassword,
        confirmPassword: confirmNewPassword,
      });
      if (!parsed.success) {
        const zFields = parsed.error.flatten().fieldErrors;
        setFieldErrors(zFields as Record<string, string[]>);
        setError(Object.values(zFields).flat().find(Boolean) ?? 'Please fix the highlighted fields.');
        return;
      }

      await mobileFetch('/api/v1/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: emailToken.trim(),
          password: newPassword,
          confirmPassword: confirmNewPassword,
        }),
      });
      setInfo('Password updated! You can now sign in.');
      router.replace('/(auth)/login');
    } catch (err) {
      if (err instanceof MobileApiError) {
        if (Object.keys(err.fieldErrors).length > 0) setFieldErrors(err.fieldErrors);
        setError(err.message);
      } else {
        setError('Password reset failed');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.heading, { color: colors.text }]}>Account Recovery</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              Recover access using SMS OTP or an email password-reset token.
            </Text>

            <View style={[styles.segmented, { backgroundColor: colors.subtle, borderColor: colors.border }]}>
              <Pressable
                onPress={() => { setMode('phone'); setError(null); setInfo(null); }}
                style={[styles.segBtn, mode === 'phone' && { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }]}
              >
                <Text style={{ color: mode === 'phone' ? colors.primary : colors.muted, fontWeight: '700', fontSize: 13 }}>
                  Phone OTP
                </Text>
              </Pressable>
              <Pressable
                onPress={() => { setMode('email'); setError(null); setInfo(null); }}
                style={[styles.segBtn, mode === 'email' && { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }]}
              >
                <Text style={{ color: mode === 'email' ? colors.primary : colors.muted, fontWeight: '700', fontSize: 13 }}>
                  Email Reset
                </Text>
              </Pressable>
            </View>

            {error && <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text>}
            {info && <Text style={{ color: colors.primary, fontSize: 13 }}>{info}</Text>}

            {mode === 'phone' ? (
              <>
                <TextInput
                  value={phoneNumber}
                  onChangeText={setPhoneNumber}
                  keyboardType="phone-pad"
                  placeholder="+919876543210"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                />
                {otpSent && (
                  <>
                    <TextInput
                      value={otpCode}
                      onChangeText={setOtpCode}
                      keyboardType="number-pad"
                      placeholder="6-digit recovery OTP"
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                    />
                    <MobilePasswordFields
                      password={newPassword}
                      onPasswordChange={(v) => {
                        setNewPassword(v);
                        setFieldErrors((p) => ({ ...p, password: [] }));
                      }}
                      confirmPassword={confirmNewPassword}
                      onConfirmPasswordChange={(v) => {
                        setConfirmNewPassword(v);
                        setFieldErrors((p) => ({ ...p, confirmPassword: [] }));
                      }}
                      passwordPlaceholder="New password (min 8 chars)"
                      confirmPlaceholder="Confirm new password"
                      passwordError={fieldErrors.password?.[0]}
                      confirmError={fieldErrors.confirmPassword?.[0]}
                      phoneNumber={phoneNumber}
                    />
                  </>
                )}
                <Pressable
                  disabled={submitting}
                  onPress={() => void handlePhoneRecover()}
                  style={[styles.button, { backgroundColor: colors.primary }]}
                >
                  <Text style={styles.buttonText}>{otpSent ? 'Reset Password' : 'Send Recovery OTP'}</Text>
                </Pressable>
              </>
            ) : (
              <>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="Account email"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                />
                {resetSent && (
                  <>
                    <TextInput
                      value={emailToken}
                      onChangeText={setEmailToken}
                      placeholder="Paste reset token from email"
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                    />
                    <MobilePasswordFields
                      password={newPassword}
                      onPasswordChange={(v) => {
                        setNewPassword(v);
                        setFieldErrors((p) => ({ ...p, password: [] }));
                      }}
                      confirmPassword={confirmNewPassword}
                      onConfirmPasswordChange={(v) => {
                        setConfirmNewPassword(v);
                        setFieldErrors((p) => ({ ...p, confirmPassword: [] }));
                      }}
                      passwordPlaceholder="New password (min 8 chars)"
                      confirmPlaceholder="Confirm new password"
                      passwordError={fieldErrors.password?.[0]}
                      confirmError={fieldErrors.confirmPassword?.[0]}
                      email={email}
                    />
                  </>
                )}
                <Pressable
                  disabled={submitting}
                  onPress={() => void handleEmailReset()}
                  style={[styles.button, { backgroundColor: colors.primary }]}
                >
                  <Text style={styles.buttonText}>{resetSent ? 'Update Password' : 'Send Reset Email'}</Text>
                </Pressable>
              </>
            )}

            <Link href="/(auth)/login" style={{ color: colors.primary, textAlign: 'center', fontSize: 13, fontWeight: '600', paddingVertical: 6 }}>
              Back to Sign In
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  card: { borderRadius: 20, borderWidth: 1, padding: 20, gap: 12 },
  heading: { fontSize: 22, fontWeight: '800' },
  segmented: { flexDirection: 'row', borderRadius: 12, padding: 4, borderWidth: 1, gap: 4 },
  segBtn: { flex: 1, minHeight: 42, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 48, fontSize: 14 },
  button: { borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
