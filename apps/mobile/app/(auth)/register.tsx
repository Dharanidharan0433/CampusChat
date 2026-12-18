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
import { Ionicons } from '@expo/vector-icons';
import { RegisterSchema, type PublicUserDTO } from '@mca/shared';
import { CampusChatBrandMark } from '../../src/components/BrandHeader';
import { MobilePasswordFields } from '../../src/components/MobilePasswordFields';
import { mobileFetch, MobileApiError } from '../../src/lib/api';
import { setAuthTokens } from '../../src/lib/authStorage';
import { registerForCampusPushNotifications } from '../../src/lib/notifications';
import { ensureAccountCacheIsolation } from '../../src/lib/offlineDb';
import { connectMobileSocket } from '../../src/lib/socket';
import { useMobileStore } from '../../src/stores/useMobileStore';

const COUNTRY_CODES = ['+91', '+1', '+44', '+61', '+65', '+971'];

export default function RegisterScreen() {
  const router = useRouter();
  const { setUser, colors } = useMobileStore();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = useState(false);

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  async function finishSignup(res: { user: PublicUserDTO; accessToken: string; refreshToken: string }) {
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

  async function handleRegister() {
    setError(null);
    setFieldErrors({});
    const cleanedDigits = phoneDigits.replace(/\D/g, '');
    const fullPhone = cleanedDigits ? `${countryCode}${cleanedDigits}` : '';
    const nextFieldErrors: Record<string, string[]> = {};

    if (!cleanedDigits || cleanedDigits.length < 6 || cleanedDigits.length > 14) {
      nextFieldErrors.phoneNumber = ['Enter a valid phone number with country code (e.g. +919876543210)'];
    }
    if (!acceptedTerms) {
      nextFieldErrors.acceptedTerms = ['Please accept the Terms of Service and Privacy Policy.'];
    }

    const parsed = RegisterSchema.safeParse({
      displayName: displayName.trim(),
      email: email.trim().toLowerCase(),
      phoneNumber: cleanedDigits ? fullPhone : undefined,
      password,
      confirmPassword,
      acceptedTerms,
    });
    if (!parsed.success) {
      const zFields = parsed.error.flatten().fieldErrors;
      for (const [k, msgs] of Object.entries(zFields)) {
        if (msgs && msgs.length > 0 && !nextFieldErrors[k]) {
          nextFieldErrors[k] = msgs;
        }
      }
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError(Object.values(nextFieldErrors).flat().find(Boolean) ?? 'Please review the highlighted fields.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await mobileFetch<{
        requiresEmailVerification?: boolean;
        maskedEmail?: string;
        pendingToken?: string;
        user: PublicUserDTO;
        accessToken?: string;
        refreshToken?: string;
      }>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          displayName: displayName.trim(),
          email: email.trim().toLowerCase(),
          phoneNumber: fullPhone,
          password,
          confirmPassword,
          acceptedTerms,
        }),
      });

      if (res.requiresEmailVerification === false && res.accessToken && res.refreshToken) {
        await finishSignup({
          user: res.user,
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
        });
        return;
      }

      router.replace({
        pathname: '/(auth)/verify-email',
        params: {
          email: email.trim().toLowerCase(),
          masked: res.maskedEmail ?? email.trim().toLowerCase(),
          ...(res.pendingToken ? { pendingToken: res.pendingToken } : {}),
        },
      });
    } catch (err) {
      if (err instanceof MobileApiError) {
        if (Object.keys(err.fieldErrors).length > 0) setFieldErrors(err.fieldErrors);
        setError(err.message);
      } else {
        setError('Registration failed');
      }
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
            <Text style={[styles.heading, { color: colors.text }]}>Create Account</Text>
            <Text style={{ color: colors.muted, fontSize: 14 }}>
              Chat with classmates and organize your study notes right away.
            </Text>

            {error && (
              <View style={[styles.errBox, { borderColor: colors.danger }]}>
                <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text>
              </View>
            )}

            <View style={{ gap: 4 }}>
              <TextInput
                value={displayName}
                onChangeText={(t) => {
                  setDisplayName(t);
                  clearFieldError('displayName');
                }}
                placeholder="Full Name"
                placeholderTextColor={colors.muted}
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    borderColor: fieldErrors.displayName?.[0] ? colors.danger : colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
              />
              {fieldErrors.displayName?.[0] && (
                <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '600' }}>
                  {fieldErrors.displayName[0]}
                </Text>
              )}
            </View>
            <View style={{ gap: 4 }}>
              <TextInput
                value={email}
                onChangeText={(t) => {
                  setEmail(t);
                  clearFieldError('email');
                }}
                autoCapitalize="none"
                keyboardType="email-address"
                placeholder="Email Address"
                placeholderTextColor={colors.muted}
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    borderColor: fieldErrors.email?.[0] ? colors.danger : colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
              />
              {fieldErrors.email?.[0] && (
                <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '600' }}>
                  {fieldErrors.email[0]}
                </Text>
              )}
            </View>

            <View style={{ gap: 6 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {COUNTRY_CODES.map((code) => {
                  const active = countryCode === code;
                  return (
                    <Pressable
                      key={code}
                      onPress={() => {
                        setCountryCode(code);
                        clearFieldError('phoneNumber');
                      }}
                      style={{
                        paddingHorizontal: 12,
                        minHeight: 38,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: active ? colors.primary : colors.border,
                        backgroundColor: active ? colors.primarySoft : colors.background,
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: active ? colors.primary : colors.text, fontWeight: '700', fontSize: 13 }}>
                        {code}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <TextInput
                value={phoneDigits}
                onChangeText={(t) => {
                  setPhoneDigits(t);
                  clearFieldError('phoneNumber');
                }}
                keyboardType="phone-pad"
                placeholder="Phone Number (e.g. 9876543210)"
                placeholderTextColor={colors.muted}
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    borderColor: fieldErrors.phoneNumber?.[0] ? colors.danger : colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
              />
              {fieldErrors.phoneNumber?.[0] && (
                <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '600' }}>
                  {fieldErrors.phoneNumber[0]}
                </Text>
              )}
            </View>

            <MobilePasswordFields
              password={password}
              onPasswordChange={(v) => {
                setPassword(v);
                clearFieldError('password');
              }}
              confirmPassword={confirmPassword}
              onConfirmPasswordChange={(v) => {
                setConfirmPassword(v);
                clearFieldError('confirmPassword');
              }}
              passwordError={fieldErrors.password?.[0]}
              confirmError={fieldErrors.confirmPassword?.[0]}
              email={email}
              displayName={displayName}
              phoneNumber={`${countryCode}${phoneDigits.replace(/\D/g, '')}`}
            />

            <Pressable
              onPress={() => {
                setAcceptedTerms((v) => !v);
                clearFieldError('acceptedTerms');
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}
            >
              <Ionicons
                name={acceptedTerms ? 'checkbox' : 'square-outline'}
                size={22}
                color={acceptedTerms ? colors.primary : colors.muted}
              />
              <Text style={{ color: colors.muted, fontSize: 13, flex: 1 }}>
                I accept the Terms of Service and Privacy Policy.
              </Text>
            </Pressable>
            {fieldErrors.acceptedTerms?.[0] && (
              <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '600' }}>
                {fieldErrors.acceptedTerms[0]}
              </Text>
            )}

            <Pressable
              disabled={submitting || !displayName.trim() || !email.trim() || !password}
              onPress={() => void handleRegister()}
              style={[styles.button, { backgroundColor: colors.primary, opacity: submitting ? 0.6 : 1 }]}
            >
              <Text style={styles.buttonText}>{submitting ? 'Creating Account...' : 'Create Account'}</Text>
            </Pressable>

            <View style={styles.footer}>
              <Text style={{ color: colors.muted, fontSize: 14 }}>Already have an account?</Text>
              <Link href="/(auth)/login" style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                Sign In
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 22, gap: 14 },
  brand: { fontSize: 16, fontWeight: '800', letterSpacing: -0.2 },
  heading: { fontSize: 28, fontWeight: '800' },
  errBox: { borderWidth: 1, borderRadius: 12, padding: 10 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, minHeight: 52, fontSize: 16 },
  button: { borderRadius: 12, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  buttonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 17 },
  footer: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 6 },
});
