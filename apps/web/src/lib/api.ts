import type { AttachmentDTO } from '@mca/shared';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly fieldErrors: Record<string, string[]>;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    fieldErrors: Record<string, string[]> = {},
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.details = details;
  }
}

function getCookieValue(name: string): string | null {
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split('=')[1] ?? '') : null;
}

let refreshPromise: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const csrf = getCookieValue('mca_csrf');
        const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: csrf ? { 'X-CSRF-Token': csrf } : {},
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function ensureCsrfToken(): Promise<string> {
  const existing = getCookieValue('mca_csrf');
  if (existing) return existing;
  const res = await fetch(`${API_BASE}/api/v1/auth/csrf`, { credentials: 'include' });
  const data = (await res.json()) as { csrfToken: string };
  return data.csrfToken;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  retryOnAuth = true,
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);

  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !(init.body instanceof File) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (isMutation) {
    const csrf = getCookieValue('mca_csrf') ?? (await ensureCsrfToken());
    headers.set('X-CSRF-Token', csrf);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    method,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOnAuth && !path.startsWith('/api/v1/auth/login') && !path.startsWith('/api/v1/auth/refresh')) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
  }

  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!res.ok) {
    const errObj = json.error as
      | { code?: string; message?: string; details?: Record<string, unknown> & { fieldErrors?: Record<string, string[]> } }
      | undefined;
    const fieldErrors = errObj?.details?.fieldErrors ?? {};
    const firstFieldMsg = Object.values(fieldErrors).flat().find(Boolean);
    const resolvedMessage =
      errObj?.message && errObj.message !== 'Validation failed'
        ? errObj.message
        : firstFieldMsg ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, errObj?.code ?? 'API_ERROR', resolvedMessage, fieldErrors, errObj?.details);
  }

  return json as T;
}

export async function uploadFileAttachment(
  file: File,
  options?: { onProgress?: (percent: number) => void; signal?: AbortSignal },
): Promise<AttachmentDTO> {
  const presign = await apiFetch<{
    attachment: AttachmentDTO;
    uploadUrl: string;
    driver: 'local' | 's3';
  }>('/api/v1/uploads/presign', {
    method: 'POST',
    signal: options?.signal,
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
    }),
  });

  const targetUrl = presign.driver === 'local' ? `${API_BASE}${presign.uploadUrl}` : presign.uploadUrl;
  const csrf = presign.driver === 'local' ? getCookieValue('mca_csrf') ?? (await ensureCsrfToken()) : null;

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', targetUrl, true);
    if (presign.driver === 'local') {
      xhr.withCredentials = true;
      if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
    }
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        options?.onProgress?.(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    const onAbort = () => xhr.abort();
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    xhr.onload = () => {
      options?.signal?.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        options?.onProgress?.(100);
        resolve();
      } else {
        reject(new ApiError(xhr.status, 'UPLOAD_FAILED', 'Failed to upload file'));
      }
    };

    xhr.onerror = () => {
      options?.signal?.removeEventListener('abort', onAbort);
      reject(new ApiError(0, 'NETWORK_ERROR', 'Upload interrupted by network error'));
    };

    xhr.onabort = () => {
      options?.signal?.removeEventListener('abort', onAbort);
      reject(new ApiError(0, 'UPLOAD_CANCELLED', 'Upload cancelled'));
    };

    xhr.send(file);
  });

  if (presign.driver === 's3') {
    const finalized = await apiFetch<{ attachment: AttachmentDTO }>(
      `/api/v1/uploads/${presign.attachment.id}/finalize`,
      { method: 'POST', signal: options?.signal },
    );
    return finalized.attachment;
  }

  return presign.attachment;
}

export function resolveFileUrl(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}
