import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { evaluatePasswordPolicy, PASSWORD_MIN_LENGTH } from '@mca/shared';
import { useMobileStore } from '../stores/useMobileStore';

export function MobilePasswordFields({
  password,
  onPasswordChange,
  confirmPassword,
  onConfirmPasswordChange,
  passwordPlaceholder = 'Password',
  confirmPlaceholder = 'Confirm Password',
  passwordError,
  confirmError,
  email,
  displayName,
  phoneNumber,
}: {
  password: string;
  onPasswordChange: (val: string) => void;
  confirmPassword: string;
  onConfirmPasswordChange: (val: string) => void;
  passwordPlaceholder?: string;
  confirmPlaceholder?: string;
  passwordError?: string | null;
  confirmError?: string | null;
  email?: string;
  displayName?: string;
  phoneNumber?: string;
}) {
  const { colors } = useMobileStore();
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const evalRes = evaluatePasswordPolicy(password, confirmPassword, {
    email,
    displayName,
    phoneNumber,
  });

  const strengthColor =
    evalRes.strength.score >= 4
      ? '#16A34A'
      : evalRes.strength.score === 3
        ? colors.primary
        : evalRes.strength.score === 2
          ? '#D97706'
          : colors.danger;

  const liveMismatch =
    confirmPassword.length > 0 && confirmPassword !== password ? 'Passwords do not match' : null;
  const effectiveConfirmError = confirmError ?? liveMismatch;

  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>Password</Text>
        <View
          style={[
            styles.pwdWrap,
            {
              borderColor: passwordError ? colors.danger : colors.border,
              backgroundColor: colors.background,
            },
          ]}
        >
          <TextInput
            value={password}
            onChangeText={onPasswordChange}
            secureTextEntry={!showPassword}
            placeholder={passwordPlaceholder}
            placeholderTextColor={colors.muted}
            style={[styles.pwdInput, { color: colors.text }]}
          />
          <Pressable
            onPress={() => setShowPassword((v) => !v)}
            style={styles.eyeBtn}
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
          >
            <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
          </Pressable>
        </View>

        {passwordError && (
          <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '600' }}>
            {passwordError}
          </Text>
        )}

        {password.length > 0 && (
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ color: colors.muted, fontSize: 12 }}>Password strength</Text>
              <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700' }}>
                {evalRes.strength.label}
              </Text>
            </View>
            <View style={[styles.track, { backgroundColor: colors.subtle }]}>
              <View
                style={{
                  height: '100%',
                  width: `${evalRes.strength.percent}%`,
                  backgroundColor: strengthColor,
                  borderRadius: 4,
                }}
              />
            </View>
          </View>
        )}

        <View style={{ gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons
              name={evalRes.minLengthMet ? 'checkmark-circle' : 'ellipse-outline'}
              size={14}
              color={evalRes.minLengthMet ? '#16A34A' : colors.muted}
            />
            <Text style={{ color: evalRes.minLengthMet ? '#16A34A' : colors.muted, fontSize: 12 }}>
              At least {PASSWORD_MIN_LENGTH} characters
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons
              name={
                password.length >= PASSWORD_MIN_LENGTH && evalRes.notCommonMet && evalRes.notPersonalMet
                  ? 'checkmark-circle'
                  : 'ellipse-outline'
              }
              size={14}
              color={
                password.length >= PASSWORD_MIN_LENGTH && evalRes.notCommonMet && evalRes.notPersonalMet
                  ? '#16A34A'
                  : colors.muted
              }
            />
            <Text style={{ color: colors.muted, fontSize: 12 }}>
              Avoid common, breached, or personal-info passwords
            </Text>
          </View>
          <Text style={{ color: colors.muted, fontSize: 12, paddingLeft: 20 }}>
            Uppercase, lowercase, numbers &amp; symbols are optional.
          </Text>
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>Confirm Password</Text>
        <View
          style={[
            styles.pwdWrap,
            {
              borderColor: effectiveConfirmError ? colors.danger : colors.border,
              backgroundColor: colors.background,
            },
          ]}
        >
          <TextInput
            value={confirmPassword}
            onChangeText={onConfirmPasswordChange}
            secureTextEntry={!showConfirmPassword}
            placeholder={confirmPlaceholder}
            placeholderTextColor={colors.muted}
            style={[styles.pwdInput, { color: colors.text }]}
          />
          <Pressable
            onPress={() => setShowConfirmPassword((v) => !v)}
            style={styles.eyeBtn}
            accessibilityLabel={showConfirmPassword ? 'Hide confirmation' : 'Show confirmation'}
          >
            <Ionicons
              name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'}
              size={20}
              color={colors.muted}
            />
          </Pressable>
        </View>
        {effectiveConfirmError && (
          <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '600' }}>
            {effectiveConfirmError}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pwdWrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, minHeight: 48 },
  pwdInput: { flex: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  eyeBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  track: { height: 6, width: '100%', borderRadius: 4, overflow: 'hidden' },
});
