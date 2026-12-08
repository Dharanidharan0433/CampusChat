import type { ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { resolveFileUrl } from '../lib/api';

export function CampusChatLogo({
  size = 'md',
  showWordmark = true,
}: {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}) {
  const boxClass = size === 'sm' ? 'w-7 h-7' : size === 'lg' ? 'w-10 h-10' : 'w-8 h-8';
  const textClass = size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-xl' : 'text-base';

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        viewBox="0 0 40 40"
        className={`${boxClass} shrink-0`}
        aria-hidden="true"
        fill="none"
      >
        <rect width="40" height="40" rx="10" fill="#18181B" />
        <path
          d="M20 10L9 15.5L20 21L31 15.5L20 10Z"
          fill="#FFFFFF"
        />
        <path
          d="M13 19.5V24.5C13 27.2 16.1 29.5 20 29.5C23.9 29.5 27 27.2 27 24.5V19.5L20 23L13 19.5Z"
          fill="#E4E4E7"
        />
        <circle cx="30" cy="25" r="2.4" fill="#2563EB" />
      </svg>
      {showWordmark && (
        <span className={`font-bold tracking-tight text-zinc-900 dark:text-zinc-100 ${textClass}`}>
          Campus<span className="text-[#2563EB] dark:text-blue-400">Chat</span>
        </span>
      )}
    </span>
  );
}

const AVATAR_TONES = [
  'bg-[#18181B] text-white',
  'bg-[#2563EB] text-white',
  'bg-zinc-700 text-white',
  'bg-slate-700 text-white',
  'bg-blue-700 text-white',
  'bg-neutral-700 text-white',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function getTone(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return AVATAR_TONES[sum % AVATAR_TONES.length]!;
}

export function Avatar({
  name,
  src,
  size = 'md',
  online,
}: {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  online?: boolean;
}) {
  const sizeClass =
    size === 'xs'
      ? 'w-6 h-6 text-[10px]'
      : size === 'sm'
        ? 'w-8 h-8 text-xs'
        : size === 'lg'
          ? 'w-11 h-11 text-sm'
          : 'w-9 h-9 text-xs';

  return (
    <span className="relative inline-flex shrink-0">
      {src ? (
        <img
          src={resolveFileUrl(src)}
          alt={name}
          className={`${sizeClass} rounded-lg object-cover border border-slate-200 dark:border-slate-700`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`${sizeClass} rounded-lg font-semibold inline-flex items-center justify-center ${getTone(name)}`}
        >
          {getInitials(name || 'CC')}
        </span>
      )}
      {online !== undefined && (
        <span
          aria-label={online ? 'Online' : 'Offline'}
          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-[#11141f] ${
            online ? 'bg-emerald-500' : 'bg-slate-400'
          }`}
        />
      )}
    </span>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800/80 ${className}`}
      aria-hidden="true"
    />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="surface-panel rounded-xl p-8 text-center flex flex-col items-center justify-center max-w-md mx-auto">
      <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center mb-3">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
      <p className="text-xs text-[#71717A] dark:text-zinc-400 mt-1 leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300"
    >
      <div className="flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1 font-semibold underline hover:no-underline shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </button>
      )}
    </div>
  );
}
