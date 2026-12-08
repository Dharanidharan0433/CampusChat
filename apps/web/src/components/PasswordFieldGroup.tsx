import { useState } from 'react';
import { Check, Circle, Eye, EyeOff } from 'lucide-react';
import { evaluatePasswordPolicy, PASSWORD_MIN_LENGTH } from '@mca/shared';

export function PasswordFieldGroup({
  password,
  onPasswordChange,
  confirmPassword,
  onConfirmPasswordChange,
  passwordId = 'reg-password',
  confirmId = 'reg-confirm-password',
  passwordLabel = 'Password',
  confirmLabel = 'Confirm Password',
  passwordPlaceholder = 'At least 8 characters',
  confirmPlaceholder = 'Re-enter password',
  passwordError,
  confirmError,
  email,
  displayName,
  phoneNumber,
  required = true,
  compact = false,
}: {
  password: string;
  onPasswordChange: (val: string) => void;
  confirmPassword: string;
  onConfirmPasswordChange: (val: string) => void;
  passwordId?: string;
  confirmId?: string;
  passwordLabel?: string;
  confirmLabel?: string;
  passwordPlaceholder?: string;
  confirmPlaceholder?: string;
  passwordError?: string | null;
  confirmError?: string | null;
  email?: string;
  displayName?: string;
  phoneNumber?: string;
  required?: boolean;
  compact?: boolean;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const evalRes = evaluatePasswordPolicy(password, confirmPassword, {
    email,
    displayName,
    phoneNumber,
  });

  const strengthColor =
    evalRes.strength.score >= 4
      ? 'bg-emerald-600'
      : evalRes.strength.score === 3
        ? 'bg-[#2563EB]'
        : evalRes.strength.score === 2
          ? 'bg-amber-500'
          : 'bg-rose-500';

  const inputCls = compact
    ? 'w-full rounded-xl border bg-[var(--bg-canvas)] pl-3.5 pr-11 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB]'
    : 'w-full rounded-lg border bg-[var(--bg-canvas)] pl-3.5 pr-11 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-[#2563EB]';

  const liveMismatch =
    confirmPassword.length > 0 && confirmPassword !== password ? 'Passwords do not match' : null;
  const effectiveConfirmError = confirmError ?? liveMismatch;

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={passwordId} className="block text-sm font-semibold mb-1.5">
          {passwordLabel}
        </label>
        <div className="relative">
          <input
            id={passwordId}
            type={showPassword ? 'text' : 'password'}
            required={required}
            minLength={PASSWORD_MIN_LENGTH}
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            placeholder={passwordPlaceholder}
            aria-invalid={Boolean(passwordError)}
            aria-describedby={`${passwordId}-reqs`}
            className={`${inputCls} ${passwordError ? 'border-rose-500 focus:ring-rose-500' : 'border-[var(--border-color)]'}`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute right-2 top-1.5 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-main)]"
          >
            {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
          </button>
        </div>

        {passwordError && (
          <p role="alert" className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
            {passwordError}
          </p>
        )}

        {password.length > 0 && (
          <div className="mt-2 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-muted)]">Password strength</span>
              <span className="font-semibold text-[var(--text-main)]">{evalRes.strength.label}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${strengthColor}`}
                style={{ width: `${evalRes.strength.percent}%` }}
              />
            </div>
          </div>
        )}

        <ul
          id={`${passwordId}-reqs`}
          className="mt-2 space-y-1 text-xs text-[var(--text-muted)]"
        >
          <li className="flex items-center gap-1.5">
            {evalRes.minLengthMet ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ) : (
              <Circle className="w-3.5 h-3.5 opacity-60 shrink-0" />
            )}
            <span className={evalRes.minLengthMet ? 'text-emerald-700 dark:text-emerald-400 font-medium' : ''}>
              At least {PASSWORD_MIN_LENGTH} characters
            </span>
          </li>
          <li className="flex items-center gap-1.5">
            {password.length >= PASSWORD_MIN_LENGTH && evalRes.notCommonMet && evalRes.notPersonalMet ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ) : (
              <Circle className="w-3.5 h-3.5 opacity-60 shrink-0" />
            )}
            <span>Avoid common, breached, or personal-info passwords</span>
          </li>
          <li className="pl-5 text-[var(--text-muted)]">
            Uppercase, lowercase, numbers &amp; symbols are optional.
          </li>
        </ul>
      </div>

      <div>
        <label htmlFor={confirmId} className="block text-sm font-semibold mb-1.5">
          {confirmLabel}
        </label>
        <div className="relative">
          <input
            id={confirmId}
            type={showConfirmPassword ? 'text' : 'password'}
            required={required}
            minLength={PASSWORD_MIN_LENGTH}
            value={confirmPassword}
            onChange={(e) => onConfirmPasswordChange(e.target.value)}
            placeholder={confirmPlaceholder}
            aria-invalid={Boolean(effectiveConfirmError)}
            className={`${inputCls} ${effectiveConfirmError ? 'border-rose-500 focus:ring-rose-500' : 'border-[var(--border-color)]'}`}
          />
          <button
            type="button"
            onClick={() => setShowConfirmPassword((v) => !v)}
            aria-label={showConfirmPassword ? 'Hide confirmation' : 'Show confirmation'}
            className="absolute right-2 top-1.5 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-main)]"
          >
            {showConfirmPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
          </button>
        </div>
        {effectiveConfirmError && (
          <p role="alert" className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
            {effectiveConfirmError}
          </p>
        )}
      </div>
    </div>
  );
}
