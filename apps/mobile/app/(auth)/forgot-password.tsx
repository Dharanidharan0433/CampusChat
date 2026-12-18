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
import { ResetPasswordSchema } from '@mca/shared';
import { MobilePasswordFields } from '../../src/components/MobilePasswordFields';
import { mobileFetch, MobileApiError } from '../../src/lib/api';
import { useMobileStore } from '../../src/stores/useMobileStore';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { colors } = useMobileStore();

  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [email, setEmail] = useState('');
  const [emailToken, setEmailToken] = useState('');
  const [resetSent, setResetSent] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [info, setInfo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
            <Text style={[styles.heading, { color: colors.text }]}>Reset Password</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              Enter your registered email address to receive a password reset token.
            </Text>

            {error && <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text>}
            {info && <Text style={{ color: colors.primary, fontSize: 13 }}>{info}</Text>}

            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="Email address"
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
                  passwordPlaceholder="Password"
                  confirmPlaceholder="Confirm Password"
                  passwordError={fieldErrors.password?.[0]}
                  confirmError={fieldErrors.confirmPassword?.[0]}
                  email={email}
                />
              </>
            )}
            <Pressable
              disabled={submitting || !email.trim()}
              onPress={() => void handleEmailReset()}
              style={[styles.button, { backgroundColor: colors.primary, opacity: submitting ? 0.6 : 1 }]}
            >
              <Text style={styles.buttonText}>
                {submitting ? 'Please wait...' : resetSent ? 'Update Password' : 'Send Reset Email'}
              </Text>
            </Pressable>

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
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 48, fontSize: 14 },
  button: { borderRadius: 12, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
