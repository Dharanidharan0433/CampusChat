import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye, EyeOff, KeyRound, Mail, Moon, Sun } from 'lucide-react';
import {
  RegisterSchema,
  ResetPasswordSchema,
  SetCredentialSchema,
  type PublicUserDTO,
} from '@mca/shared';
import { PasswordFieldGroup } from '../components/PasswordFieldGroup';
import { CampusChatLogo, ErrorBanner } from '../components/ui';
import { apiFetch, ApiError } from '../lib/api';
import { broadcastAuthChange } from '../lib/authSync';
import { connectSocket, disconnectSocket } from '../lib/socket';
import { useAppStore } from '../stores/useAppStore';

const COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+971', label: 'UAE (+971)' },
];

type AuthPageMode = 'login' | 'register' | 'forgot' | 'verify-email';

export function AuthPage({
  mode: modeProp,
  initialMode,
}: {
  mode?: AuthPageMode;
  initialMode?: AuthPageMode | 'reset' | 'verify';
}) {
  const mode: AuthPageMode =
    modeProp ??
    (initialMode === 'verify'
      ? 'verify-email'
      : initialMode === 'reset'
        ? 'forgot'
        : initialMode ?? 'login');
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { setUser, resetSessionState, theme, toggleTheme } = useAppStore();

  // Registration & Login fields
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(() => searchParams.get('email') ?? '');
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  // Email OTP Verification state
  const [maskedEmail, setMaskedEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [tokenInput, setTokenInput] = useState(() => searchParams.get('token') ?? '');
  const [cooldown, setCooldown] = useState(0);
  const [changingEmail, setChangingEmail] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [pendingToken, setPendingToken] = useState<string>(
    () => ((location.state as { pendingToken?: string } | null)?.pendingToken ?? ''),
  );

  // Forgot password & Legacy phone-only migration modal
  const [forgotStep, setForgotStep] = useState<'request' | 'reset'>(() =>
    initialMode === 'reset' || Boolean(searchParams.get('token')) ? 'reset' : 'request',
  );
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showLegacyModal, setShowLegacyModal] = useState(false);
  const [legacyPhone, setLegacyPhone] = useState('+91');
  const [legacyOtpSent, setLegacyOtpSent] = useState(false);
  const [legacyOtp, setLegacyOtp] = useState('');
  const [legacyEmail, setLegacyEmail] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');
  const [legacyConfirmPassword, setLegacyConfirmPassword] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [info, setInfo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  async function finalizeSession(user: PublicUserDTO) {
    disconnectSocket();
    queryClient.clear();
    resetSessionState();
    setUser(user);
    broadcastAuthChange(user.id);
    await connectSocket(user.id);
    navigate('/chats');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setInfo(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const res = await apiFetch<{ user: PublicUserDTO }>('/api/v1/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier: email.trim(), password }),
        });
        await finalizeSession(res.user);
        return;
      }

      if (mode === 'register') {
        const cleanedDigits = phoneDigits.replace(/\D/g, '');
        const fullPhone = cleanedDigits ? `${countryCode}${cleanedDigits}` : '';
        const candidatePayload = {
          displayName: displayName.trim(),
          email: email.trim().toLowerCase(),
          phoneNumber: fullPhone,
          password,
          confirmPassword,
          acceptedTerms,
        };

        const nextFieldErrors: Record<string, string[]> = {};
        if (!cleanedDigits || cleanedDigits.length < 6 || cleanedDigits.length > 14) {
          nextFieldErrors.phoneNumber = ['Enter a valid phone number with country code (e.g. +919876543210)'];
        }
        if (!acceptedTerms) {
          nextFieldErrors.acceptedTerms = ['Please accept the Terms of Service and Privacy Policy.'];
        }

        const parsed = RegisterSchema.safeParse({
          ...candidatePayload,
          phoneNumber: cleanedDigits ? fullPhone : undefined,
        });
        if (!parsed.success) {
          const zodFields = parsed.error.flatten().fieldErrors;
          for (const [k, msgs] of Object.entries(zodFields)) {
            if (msgs && msgs.length > 0 && !nextFieldErrors[k]) {
              nextFieldErrors[k] = msgs;
            }
          }
        }

        if (Object.keys(nextFieldErrors).length > 0) {
          setFieldErrors(nextFieldErrors);
          const firstMsg = Object.values(nextFieldErrors).flat().find(Boolean);
          setError(firstMsg ?? 'Please review the highlighted fields.');
          return;
        }

        const res = await apiFetch<{
          requiresEmailVerification?: boolean;
          maskedEmail?: string;
          pendingToken?: string;
          user: PublicUserDTO;
        }>('/api/v1/auth/register', {
          method: 'POST',
          body: JSON.stringify(candidatePayload),
        });

        setMaskedEmail(res.maskedEmail ?? email.trim());
        setCooldown(60);
        if (res.pendingToken) setPendingToken(res.pendingToken);
        if (res.requiresEmailVerification === false) {
          await finalizeSession(res.user);
          return;
        }
        navigate(
          `/verify-email?email=${encodeURIComponent(email.trim().toLowerCase())}&masked=${encodeURIComponent(res.maskedEmail ?? '')}`,
          { state: { pendingToken: res.pendingToken ?? '' } },
        );
        return;
      }

      if (mode === 'verify-email') {
        if (tokenInput.trim() && !otpCode.trim()) {
          await apiFetch('/api/v1/auth/verify-email', {
            method: 'POST',
            body: JSON.stringify({ token: tokenInput.trim() }),
          });
          setInfo('Email verified! You can sign in now.');
          window.setTimeout(() => navigate('/login'), 900);
          return;
        }

        const res = await apiFetch<{ ok: boolean; user: PublicUserDTO }>(
          '/api/v1/auth/email/verify-otp',
          {
            method: 'POST',
            body: JSON.stringify({
              email: email.trim().toLowerCase(),
              code: otpCode.trim(),
              purpose: 'VERIFY_EMAIL',
            }),
          },
        );
        await finalizeSession(res.user);
        return;
      }

      // Forgot password
      if (forgotStep === 'request') {
        await apiFetch('/api/v1/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim().toLowerCase() }),
        });
        setForgotStep('reset');
        setInfo('If an account exists for that email, we sent reset instructions.');
      } else {
        const parsedReset = ResetPasswordSchema.safeParse({
          token: tokenInput.trim(),
          password,
          confirmPassword: resetConfirmPassword,
        });
        if (!parsedReset.success) {
          const zFields = parsedReset.error.flatten().fieldErrors;
          setFieldErrors(zFields as Record<string, string[]>);
          setError(Object.values(zFields).flat().find(Boolean) ?? 'Please fix the highlighted fields.');
          return;
        }
        await apiFetch('/api/v1/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            token: tokenInput.trim(),
            password,
            confirmPassword: resetConfirmPassword,
          }),
        });
        setInfo('Password updated! You can now sign in.');
        setTimeout(() => navigate('/login'), 1000);
      }
    } catch (err) {
      if (mode === 'login' && err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        const targetEmail =
          typeof err.details?.email === 'string' && err.details.email
            ? err.details.email
            : email.trim().toLowerCase();
        const maskedParam =
          typeof err.details?.maskedEmail === 'string' && err.details.maskedEmail
            ? `&masked=${encodeURIComponent(err.details.maskedEmail)}`
            : '';
        const token = typeof err.details?.pendingToken === 'string' ? err.details.pendingToken : '';
        if (token) setPendingToken(token);
        navigate(`/verify-email?email=${encodeURIComponent(targetEmail)}${maskedParam}`, {
          state: { pendingToken: token },
        });
        return;
      }
      if (err instanceof ApiError) {
        if (Object.keys(err.fieldErrors).length > 0) {
          setFieldErrors(err.fieldErrors);
        }
        setError(err.message);
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendEmailOtp() {
    if (!email.trim()) return;
    setError(null);
    setInfo(null);
    try {
      const res = await apiFetch<{ maskedEmail?: string }>('/api/v1/auth/email/request-otp', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), purpose: 'VERIFY_EMAIL' }),
      });
      if (res.maskedEmail) setMaskedEmail(res.maskedEmail);
      setCooldown(60);
      setInfo('A new 6-digit verification code was sent to your email.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not resend verification code');
    }
  }

  async function handleChangePendingEmail(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      const res = await apiFetch<{ maskedEmail: string; pendingToken?: string }>('/api/v1/auth/email/change-pending', {
        method: 'POST',
        body: JSON.stringify({
          currentEmail: email.trim().toLowerCase(),
          newEmail: newEmailInput.trim().toLowerCase(),
          ...(pendingToken ? { pendingToken } : {}),
        }),
      });
      if (res.pendingToken) setPendingToken(res.pendingToken);
      setEmail(newEmailInput.trim().toLowerCase());
      setMaskedEmail(res.maskedEmail);
      setChangingEmail(false);
      setNewEmailInput('');
      setCooldown(60);
      setInfo(`Verification code sent to ${res.maskedEmail}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update email address');
    }
  }

  async function handleLegacyRecovery(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      if (!legacyOtpSent) {
        await apiFetch('/api/v1/auth/phone/request-otp', {
          method: 'POST',
          body: JSON.stringify({ phoneNumber: legacyPhone.trim(), purpose: 'RECOVERY' }),
        });
        setLegacyOtpSent(true);
        setInfo('Verification code sent to your phone.');
        return;
      }

      const verify = await apiFetch<{ user: PublicUserDTO }>('/api/v1/auth/phone/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: legacyPhone.trim(), code: legacyOtp.trim(), purpose: 'LOGIN' }),
      });
      if (verify.user) {
        const parsedCred = SetCredentialSchema.safeParse({
          email: legacyEmail.trim().toLowerCase(),
          password: legacyPassword,
          confirmPassword: legacyConfirmPassword,
        });
        if (!parsedCred.success) {
          const zFields = parsedCred.error.flatten().fieldErrors;
          setFieldErrors(zFields as Record<string, string[]>);
          setError(Object.values(zFields).flat().find(Boolean) ?? 'Please review the highlighted fields.');
          return;
        }
        await apiFetch('/api/v1/auth/credentials/set', {
          method: 'POST',
          body: JSON.stringify({
            email: legacyEmail.trim().toLowerCase(),
            password: legacyPassword,
            confirmPassword: legacyConfirmPassword,
          }),
        });
        setShowLegacyModal(false);
        navigate(`/verify-email?email=${encodeURIComponent(legacyEmail.trim().toLowerCase())}`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (Object.keys(err.fieldErrors).length > 0) setFieldErrors(err.fieldErrors);
        setError(err.message);
      } else {
        setError('Could not verify existing phone account');
      }
    }
  }

  const displayMasked = maskedEmail || searchParams.get('masked') || email;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-main)]">
      <header className="h-16 px-4 sm:px-8 flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-3">
          <Link to="/" aria-label="CampusChat Home">
            <CampusChatLogo size="sm" />
          </Link>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold hover:bg-[var(--bg-subtle)]"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Home
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-subtle)]"
          >
            {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md surface-panel rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="mb-6">
            <h1 className="text-[26px] font-bold tracking-tight">
              {mode === 'login'
                ? 'Welcome back'
                : mode === 'register'
                  ? 'Create your account'
                  : mode === 'verify-email'
                    ? 'Verify your email'
                    : 'Reset your password'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              {mode === 'login'
                ? 'Sign in with your email and password.'
                : mode === 'register'
                  ? 'Chat with friends, join subjects, and organize your study notes.'
                  : mode === 'verify-email'
                    ? `Enter the 6-digit code sent to ${displayMasked}. Expires in 10 minutes.`
                    : 'Recover access to your account safely.'}
            </p>
          </div>

          {error && (
            <div className="mb-4">
              <ErrorBanner message={error} />
            </div>
          )}

          {info && (
            <div
              role="status"
              className="mb-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300"
            >
              {info}
            </div>
          )}

          {mode === 'verify-email' && changingEmail ? (
            <form onSubmit={handleChangePendingEmail} className="space-y-4">
              <div>
                <label htmlFor="new-pending-email" className="block text-sm font-semibold mb-1.5">
                  New Email Address
                </label>
                <input
                  id="new-pending-email"
                  type="email"
                  required
                  value={newEmailInput}
                  onChange={(e) => setNewEmailInput(e.target.value)}
                  placeholder="you@gmail.com"
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setChangingEmail(false)}
                  className="flex-1 min-h-[46px] rounded-lg border border-[var(--border-color)] text-[15px] font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[46px] rounded-lg bg-[#2563EB] text-white text-[15px] font-semibold"
                >
                  Send New Code
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {mode === 'login' && (
                <>
                  <div>
                    <label htmlFor="login-email" className="block text-sm font-semibold mb-1.5">
                      Email Address
                    </label>
                    <input
                      id="login-email"
                      type="text"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@gmail.com"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="login-password" className="block text-sm font-semibold">
                        Password
                      </label>
                      <Link
                        to="/forgot-password"
                        className="text-sm font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Password"
                        className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] pl-3.5 pr-11 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1.5 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-md text-[var(--text-muted)]"
                      >
                        {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {mode === 'register' && (
                <>
                  <div>
                    <label htmlFor="reg-displayName" className="block text-sm font-semibold mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="reg-displayName"
                      required
                      value={displayName}
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                        clearFieldError('displayName');
                      }}
                      placeholder="Aarav Mehta"
                      aria-invalid={Boolean(fieldErrors.displayName?.[0])}
                      className={`w-full rounded-lg border bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB] ${
                        fieldErrors.displayName?.[0] ? 'border-rose-500 focus:ring-rose-500' : 'border-[var(--border-color)]'
                      }`}
                    />
                    {fieldErrors.displayName?.[0] && (
                      <p role="alert" className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {fieldErrors.displayName[0]}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="reg-email" className="block text-sm font-semibold mb-1.5">
                      Email Address
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        clearFieldError('email');
                      }}
                      placeholder="you@gmail.com"
                      aria-invalid={Boolean(fieldErrors.email?.[0])}
                      className={`w-full rounded-lg border bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB] ${
                        fieldErrors.email?.[0] ? 'border-rose-500 focus:ring-rose-500' : 'border-[var(--border-color)]'
                      }`}
                    />
                    {fieldErrors.email?.[0] && (
                      <p role="alert" className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {fieldErrors.email[0]}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="reg-phone" className="block text-sm font-semibold mb-1.5">
                      Phone Number
                    </label>
                    <div className="flex gap-2 min-w-0">
                      <select
                        aria-label="Country code"
                        value={countryCode}
                        onChange={(e) => {
                          setCountryCode(e.target.value);
                          clearFieldError('phoneNumber');
                        }}
                        className="w-28 sm:w-36 shrink-0 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] px-2 py-2.5 text-sm sm:text-base"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.code}>{c.label}</option>
                        ))}
                      </select>
                      <input
                        id="reg-phone"
                        type="tel"
                        required
                        value={phoneDigits}
                        onChange={(e) => {
                          setPhoneDigits(e.target.value);
                          clearFieldError('phoneNumber');
                        }}
                        placeholder="9876543210"
                        aria-invalid={Boolean(fieldErrors.phoneNumber?.[0])}
                        className={`flex-1 min-w-0 rounded-lg border bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB] ${
                          fieldErrors.phoneNumber?.[0] ? 'border-rose-500 focus:ring-rose-500' : 'border-[var(--border-color)]'
                        }`}
                      />
                    </div>
                    {fieldErrors.phoneNumber?.[0] && (
                      <p role="alert" className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {fieldErrors.phoneNumber[0]}
                      </p>
                    )}
                  </div>

                  <PasswordFieldGroup
                    password={password}
                    onPasswordChange={(val) => {
                      setPassword(val);
                      clearFieldError('password');
                    }}
                    confirmPassword={confirmPassword}
                    onConfirmPasswordChange={(val) => {
                      setConfirmPassword(val);
                      clearFieldError('confirmPassword');
                    }}
                    passwordError={fieldErrors.password?.[0]}
                    confirmError={fieldErrors.confirmPassword?.[0]}
                    email={email}
                    displayName={displayName}
                    phoneNumber={`${countryCode}${phoneDigits.replace(/\D/g, '')}`}
                  />

                  <div>
                    <label className="flex items-start gap-2.5 text-sm text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={acceptedTerms}
                        onChange={(e) => {
                          setAcceptedTerms(e.target.checked);
                          clearFieldError('acceptedTerms');
                        }}
                        className="mt-1 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                      />
                      <span>
                        I accept the{' '}
                        <Link to="/terms" className="font-semibold text-[#2563EB] hover:underline">
                          Terms of Service
                        </Link>{' '}
                        and{' '}
                        <Link to="/privacy" className="font-semibold text-[#2563EB] hover:underline">
                          Privacy Policy
                        </Link>
                        .
                      </span>
                    </label>
                    {fieldErrors.acceptedTerms?.[0] && (
                      <p role="alert" className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        {fieldErrors.acceptedTerms[0]}
                      </p>
                    )}
                  </div>
                </>
              )}

              {mode === 'verify-email' && (
                <div className="space-y-4">
                  <div className="surface-subtle rounded-xl p-3.5 flex items-center justify-between gap-2 text-sm">
                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="w-4 h-4 text-[#2563EB] shrink-0" />
                      <span className="font-semibold truncate">{displayMasked || 'Enter your email'}</span>
                    </div>
                    {email && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewEmailInput(email);
                          setChangingEmail(true);
                        }}
                        className="text-sm font-semibold text-[#2563EB] hover:underline shrink-0"
                      >
                        Change Email
                      </button>
                    )}
                  </div>

                  {!email && (
                    <div>
                      <label htmlFor="verify-email-addr" className="block text-sm font-semibold mb-1.5">
                        Email Address
                      </label>
                      <input
                        id="verify-email-addr"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@gmail.com"
                        className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="email-otp" className="block text-sm font-semibold mb-1.5">
                      6-Digit Verification Code
                    </label>
                    <input
                      id="email-otp"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-3 text-lg font-mono tracking-[0.35em] text-center"
                    />
                  </div>

                  {tokenInput && (
                    <div>
                      <label htmlFor="verify-token" className="block text-sm font-semibold mb-1.5">
                        Or Verification Link Token
                      </label>
                      <input
                        id="verify-token"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm font-mono"
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between text-sm">
                    <span className="text-[var(--text-muted)]">Code expires in 10 minutes</span>
                    <button
                      type="button"
                      disabled={cooldown > 0}
                      onClick={() => void handleResendEmailOtp()}
                      className="font-semibold text-[#2563EB] hover:underline disabled:opacity-50"
                    >
                      {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Code'}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'forgot' && (
                <>
                  <div>
                    <label htmlFor="forgot-email" className="block text-sm font-semibold mb-1.5">
                      Registered Email Address
                    </label>
                    <input
                      id="forgot-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@gmail.com"
                      className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base"
                    />
                  </div>
                  {forgotStep === 'reset' && (
                    <>
                      <div>
                        <label htmlFor="reset-token" className="block text-sm font-semibold mb-1.5">
                          Reset Token
                        </label>
                        <input
                          id="reset-token"
                          required
                          value={tokenInput}
                          onChange={(e) => {
                            setTokenInput(e.target.value);
                            clearFieldError('token');
                          }}
                          placeholder="Paste token from email"
                          className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base font-mono"
                        />
                        {fieldErrors.token?.[0] && (
                          <p role="alert" className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                            {fieldErrors.token[0]}
                          </p>
                        )}
                      </div>
                      <PasswordFieldGroup
                        passwordId="reset-password"
                        confirmId="reset-confirm-password"
                        passwordLabel="New Password"
                        confirmLabel="Confirm New Password"
                        password={password}
                        onPasswordChange={(val) => {
                          setPassword(val);
                          clearFieldError('password');
                        }}
                        confirmPassword={resetConfirmPassword}
                        onConfirmPasswordChange={(val) => {
                          setResetConfirmPassword(val);
                          clearFieldError('confirmPassword');
                        }}
                        passwordError={fieldErrors.password?.[0]}
                        confirmError={fieldErrors.confirmPassword?.[0]}
                        email={email}
                      />
                    </>
                  )}
                </>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] py-2.5 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-base shadow-sm disabled:opacity-60 transition"
              >
                {submitting
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Account'
                      : mode === 'verify-email'
                        ? 'Verify & Activate Account'
                        : forgotStep === 'request'
                          ? 'Send Reset Instructions'
                          : 'Update Password'}
              </button>
            </form>
          )}

          {mode === 'login' && (
            <div className="mt-5 pt-4 border-t border-[var(--border-color)] space-y-3 text-center">
              <div className="text-sm text-slate-600 dark:text-slate-400">
                New to CampusChat?{' '}
                <Link
                  to="/register"
                  className="inline-flex items-center font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  Create Account
                </Link>
              </div>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setShowLegacyModal(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[#2563EB] hover:underline"
              >
                <KeyRound className="w-3.5 h-3.5" /> Have an older phone-only account? Set email &amp; password
              </button>
            </div>
          )}

          {mode === 'register' && (
            <div className="mt-5 pt-4 border-t border-[var(--border-color)] text-center text-sm text-slate-600 dark:text-slate-400">
              Already have an account?{' '}
              <Link
                to="/login"
                className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
              >
                Sign In
              </Link>
            </div>
          )}

          {(mode === 'forgot' || mode === 'verify-email') && (
            <div className="mt-5 pt-4 border-t border-[var(--border-color)] text-center text-sm text-slate-600 dark:text-slate-400">
              <Link
                to="/login"
                className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline"
              >
                Back to Sign In
              </Link>
            </div>
          )}
        </div>
      </main>

      {showLegacyModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Set credentials for legacy account"
        >
          <div className="w-full max-w-md surface-panel rounded-2xl p-6 space-y-4 shadow-xl">
            <h2 className="font-bold text-lg">Set Email &amp; Password</h2>
            <p className="text-sm text-[var(--text-muted)]">
              If your older account only used a phone number, verify your phone to attach an email and password.
            </p>
            <form onSubmit={handleLegacyRecovery} className="space-y-3">
              <input
                type="tel"
                required
                value={legacyPhone}
                onChange={(e) => setLegacyPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base"
              />
              {legacyOtpSent && (
                <>
                  <input
                    required
                    value={legacyOtp}
                    onChange={(e) => setLegacyOtp(e.target.value)}
                    placeholder="6-digit SMS code"
                    className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base"
                  />
                  <input
                    type="email"
                    required
                    value={legacyEmail}
                    onChange={(e) => setLegacyEmail(e.target.value)}
                    placeholder="Email address"
                    className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-base"
                  />
                  <PasswordFieldGroup
                    passwordId="legacy-password"
                    confirmId="legacy-confirm-password"
                    passwordLabel="New Password"
                    confirmLabel="Confirm Password"
                    password={legacyPassword}
                    onPasswordChange={(val) => {
                      setLegacyPassword(val);
                      clearFieldError('password');
                    }}
                    confirmPassword={legacyConfirmPassword}
                    onConfirmPasswordChange={(val) => {
                      setLegacyConfirmPassword(val);
                      clearFieldError('confirmPassword');
                    }}
                    passwordError={fieldErrors.password?.[0]}
                    confirmError={fieldErrors.confirmPassword?.[0]}
                    email={legacyEmail}
                    phoneNumber={legacyPhone}
                  />
                </>
              )}
              <div className="flex gap-2 justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setShowLegacyModal(false)}
                  className="min-h-[44px] px-4 rounded-lg border border-[var(--border-color)] text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-lg bg-[#2563EB] text-white text-sm font-semibold"
                >
                  {legacyOtpSent ? 'Save & Verify Email' : 'Send Verification Code'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
