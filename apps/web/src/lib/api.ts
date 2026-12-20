import {
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  resolveUploadMimeType,
  type AttachmentDTO,
} from '@mca/shared';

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
let csrfPromise: Promise<string> | null = null;

function sanitizeClientErrorMessage(raw: string | undefined, status: number): string {
  if (!raw || raw === 'Validation failed') {
    return status === 401
      ? 'Your session has expired. Please sign in again.'
      : status === 403
        ? 'You do not have permission to perform this action.'
        : `Something went wrong (${status}). Please try again.`;
  }
  if (/csrf|prisma|p20\d\d|sqlstate|syntax error at or near|econnrefused/i.test(raw)) {
    return 'Session check refreshed. Please try again.';
  }
  return raw;
}

export async function ensureCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const existing = getCookieValue('mca_csrf');
    if (existing) return existing;
  }
  if (!csrfPromise) {
    csrfPromise = (async () => {
      const res = await fetch(`${API_BASE}/api/v1/auth/csrf`, { credentials: 'include' });
      const data = (await res.json()) as { csrfToken?: string };
      return data.csrfToken ?? getCookieValue('mca_csrf') ?? '';
    })().finally(() => {
      csrfPromise = null;
    });
  }
  return csrfPromise;
}

async function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const csrf = getCookieValue('mca_csrf') || (await ensureCsrfToken());
        const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: csrf ? { 'X-CSRF-Token': csrf } : {},
        });
        if (res.status === 403) {
          const freshCsrf = await ensureCsrfToken(true);
          const retryRes = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
            method: 'POST',
            credentials: 'include',
            headers: freshCsrf ? { 'X-CSRF-Token': freshCsrf } : {},
          });
          return retryRes.ok;
        }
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

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  retryOnAuth = true,
  retryOnCsrf = true,
  transientAttempt = 0,
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const isIdempotent = !isMutation;

  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !(init.body instanceof File) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (isMutation) {
    const csrf = getCookieValue('mca_csrf') || (await ensureCsrfToken());
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      method,
      headers,
      credentials: 'include',
    });
  } catch (networkErr) {
    if (isIdempotent && transientAttempt < 2 && !init.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 700 * (transientAttempt + 1)));
      return apiFetch<T>(path, init, retryOnAuth, retryOnCsrf, transientAttempt + 1);
    }
    throw networkErr;
  }

  if ([502, 503, 504].includes(res.status) && isIdempotent && transientAttempt < 2 && !init.signal?.aborted) {
    await new Promise((r) => setTimeout(r, 800 * (transientAttempt + 1)));
    return apiFetch<T>(path, init, retryOnAuth, retryOnCsrf, transientAttempt + 1);
  }

  if (res.status === 401 && retryOnAuth && !path.startsWith('/api/v1/auth/login') && !path.startsWith('/api/v1/auth/refresh')) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiFetch<T>(path, init, false, retryOnCsrf, transientAttempt);
    }
  }

  const text = await res.text();
  let json: Record<string, unknown>;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const errObj = json.error as
      | { code?: string; message?: string; details?: Record<string, unknown> & { fieldErrors?: Record<string, string[]> } }
      | undefined;

    if (res.status === 403 && errObj?.code === 'CSRF_TOKEN_INVALID' && retryOnCsrf && isMutation) {
      await ensureCsrfToken(true);
      return apiFetch<T>(path, init, retryOnAuth, false);
    }

    const fieldErrors = errObj?.details?.fieldErrors ?? {};
    const firstFieldMsg = Object.values(fieldErrors).flat().find(Boolean);
    const resolvedMessage =
      firstFieldMsg && (!errObj?.message || errObj.message === 'Validation failed')
        ? firstFieldMsg
        : sanitizeClientErrorMessage(errObj?.message, res.status);
    throw new ApiError(res.status, errObj?.code ?? 'API_ERROR', resolvedMessage, fieldErrors, errObj?.details);
  }

  return json as T;
}

function putWithProgress(params: {
  url: string;
  file: File;
  mimeType: string;
  withCredentials: boolean;
  csrfToken?: string | null;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', params.url, true);
    xhr.timeout = 120_000;
    if (params.withCredentials) {
      xhr.withCredentials = true;
      if (params.csrfToken) xhr.setRequestHeader('X-CSRF-Token', params.csrfToken);
    }
    xhr.setRequestHeader('Content-Type', params.mimeType);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        params.onProgress?.(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    const onAbort = () => xhr.abort();
    params.signal?.addEventListener('abort', onAbort, { once: true });

    xhr.onload = () => {
      params.signal?.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        params.onProgress?.(100);
        resolve();
      } else {
        let errCode = 'UPLOAD_FAILED';
        let errMessage = `Upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText) as { error?: { code?: string; message?: string } };
          if (parsed?.error?.code) errCode = parsed.error.code;
          if (parsed?.error?.message) errMessage = parsed.error.message;
        } catch {
          const xmlCode = (xhr.responseText || '').match(/<Code>([^<]+)<\/Code>/i)?.[1];
          const xmlMsg = (xhr.responseText || '').match(/<Message>([^<]+)<\/Message>/i)?.[1];
          if (xmlCode) errCode = xmlCode;
          if (xmlMsg) errMessage = xmlMsg;
          if (
            xhr.status === 403 &&
            /expired|accessdenied|signaturedoesnotmatch/i.test(`${errCode} ${errMessage}`)
          ) {
            errCode = 'UPLOAD_URL_EXPIRED';
            errMessage = 'Upload link expired. Please retry.';
          }
        }
        reject(new ApiError(xhr.status, errCode, errMessage));
      }
    };

    xhr.onerror = () => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(new ApiError(0, 'NETWORK_ERROR', 'Upload interrupted by network error'));
    };

    xhr.ontimeout = () => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(new ApiError(0, 'UPLOAD_TIMEOUT', 'Upload timed out. Check your connection and try again.'));
    };

    xhr.onabort = () => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(new ApiError(0, 'UPLOAD_CANCELLED', 'Upload cancelled'));
    };

    xhr.send(params.file);
  });
}

export async function uploadFileAttachment(
  file: File,
  options?: {
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
    durationMs?: number;
    isVoiceNote?: boolean;
  },
): Promise<AttachmentDTO> {
  if (file.size <= 0) {
    throw new ApiError(400, 'EMPTY_FILE', 'Selected file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ApiError(
      413,
      'FILE_TOO_LARGE',
      `File exceeds the maximum limit of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
    );
  }

  const mimeType = resolveUploadMimeType(file.name, file.type);
  if (
    !mimeType ||
    !ALLOWED_UPLOAD_MIME_TYPES.includes(mimeType as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number])
  ) {
    throw new ApiError(
      400,
      'UNSUPPORTED_FILE_TYPE',
      'Unsupported file format. Upload PDF, PNG, JPG, WEBP, GIF, DOCX, PPTX, XLSX, TXT, CSV, or ZIP.',
    );
  }

  const presign = await apiFetch<{
    attachment: AttachmentDTO;
    uploadUrl: string;
    driver: 'local' | 's3';
  }>('/api/v1/uploads/presign', {
    method: 'POST',
    signal: options?.signal,
    body: JSON.stringify({
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
      ...(typeof options?.durationMs === 'number' ? { durationMs: Math.round(options.durationMs) } : {}),
      ...(typeof options?.isVoiceNote === 'boolean' ? { isVoiceNote: options.isVoiceNote } : {}),
    }),
  });

  try {
    if (presign.driver === 'local') {
      const csrf = getCookieValue('mca_csrf') ?? (await ensureCsrfToken());
      await putWithProgress({
        url: `${API_BASE}${presign.uploadUrl}`,
        file,
        mimeType,
        withCredentials: true,
        csrfToken: csrf,
        onProgress: options?.onProgress,
        signal: options?.signal,
      });
      return presign.attachment;
    }

    try {
      await putWithProgress({
        url: presign.uploadUrl,
        file,
        mimeType,
        withCredentials: false,
        onProgress: options?.onProgress,
        signal: options?.signal,
      });
      let finalized: { attachment: AttachmentDTO } | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          finalized = await apiFetch<{ attachment: AttachmentDTO }>(
            `/api/v1/uploads/${presign.attachment.id}/finalize`,
            { method: 'POST', signal: options?.signal },
          );
          break;
        } catch (finErr) {
          const isWakeup =
            finErr instanceof ApiError &&
            ([502, 503, 504].includes(finErr.status) || finErr.code === 'NETWORK_ERROR');
          if (!isWakeup || attempt === 1 || options?.signal?.aborted) throw finErr;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
      return finalized!.attachment;
    } catch (err) {
      // Fallback to authorized same-origin relay if direct object-storage PUT is blocked by a strict network/proxy
      if (
        err instanceof ApiError &&
        err.code === 'NETWORK_ERROR' &&
        !options?.signal?.aborted
      ) {
        const csrf = getCookieValue('mca_csrf') ?? (await ensureCsrfToken());
        await putWithProgress({
          url: `${API_BASE}/api/v1/uploads/relay/${presign.attachment.id}`,
          file,
          mimeType,
          withCredentials: true,
          csrfToken: csrf,
          onProgress: options?.onProgress,
          signal: options?.signal,
        });
        return { ...presign.attachment };
      }
      throw err;
    }
  } catch (err) {
    void apiFetch(`/api/v1/uploads/${presign.attachment.id}`, { method: 'DELETE' }).catch(
      () => undefined,
    );
    throw err;
  }
}

export function resolveFileUrl(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}
