import Constants from 'expo-constants';
import type { AttachmentDTO, PublicUserDTO } from '@mca/shared';
import {
  clearAuthTokens,
  getAccessToken,
  getRefreshToken,
  setAuthTokens,
} from './authStorage';

const devFallbackUrl = process.env.NODE_ENV === 'production' ? '' : 'http://10.0.2.2:4000';

export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  devFallbackUrl;

export class MobileApiError extends Error {
  status: number;
  code?: string;
  fieldErrors: Record<string, string[]>;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    fieldErrors: Record<string, string[]> = {},
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MobileApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.details = details;
  }
}

export function resolveMobileFileUrl(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_URL}${url}`;
}

let inFlightRefresh: Promise<string | null> | null = null;

export async function rotateMobileTokens(): Promise<string | null> {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    const refreshToken = await getRefreshToken();
    if (!refreshToken) return null;

    const response = await fetch(`${API_URL}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Mode': 'bearer',
      },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) {
      await clearAuthTokens();
      return null;
    }

    const payload = (await response.json()) as {
      accessToken?: string;
      refreshToken?: string;
      user?: PublicUserDTO;
    };

    if (!payload.accessToken || !payload.refreshToken) {
      await clearAuthTokens();
      return null;
    }

    await setAuthTokens({
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
    });
    return payload.accessToken;
  })().finally(() => {
    inFlightRefresh = null;
  });

  return inFlightRefresh;
}

export async function mobileFetch<T>(
  path: string,
  options: RequestInit = {},
  retryOnUnauthorized = true,
): Promise<T> {
  const token = await getAccessToken();
  const headers = new Headers(options.headers);
  headers.set('X-Auth-Mode', 'bearer');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });

  if (
    response.status === 401 &&
    retryOnUnauthorized &&
    !path.startsWith('/api/v1/auth/login') &&
    !path.startsWith('/api/v1/auth/register') &&
    !path.startsWith('/api/v1/auth/refresh')
  ) {
    const freshAccess = await rotateMobileTokens();
    if (freshAccess) {
      return mobileFetch<T>(path, options, false);
    }
  }

  const text = await response.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!response.ok) {
    const errObj = data.error as
      | { message?: string; code?: string; details?: Record<string, unknown> & { fieldErrors?: Record<string, string[]> } }
      | undefined;
    const fieldErrors = errObj?.details?.fieldErrors ?? {};
    const firstFieldMsg = Object.values(fieldErrors).flat().find(Boolean);
    const resolvedMessage =
      errObj?.message && errObj.message !== 'Validation failed'
        ? errObj.message
        : firstFieldMsg ?? `Request failed (${response.status})`;
    throw new MobileApiError(resolvedMessage, response.status, errObj?.code, fieldErrors, errObj?.details);
  }

  return data as T;
}

export async function uploadMobileFile(params: {
  uri: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<AttachmentDTO> {
  const presigned = await mobileFetch<{
    attachment: AttachmentDTO;
    uploadUrl: string;
    driver?: 'local' | 's3';
    uploadHeaders?: Record<string, string>;
  }>('/api/v1/uploads/presign', {
    method: 'POST',
    signal: params.signal,
    body: JSON.stringify({
      fileName: params.fileName,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes,
    }),
  });

  params.onProgress?.(10);
  const fileBlobRes = await fetch(params.uri, { signal: params.signal });
  const blob = await fileBlobRes.blob();
  const token = presigned.driver === 'local' ? await getAccessToken() : null;

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', resolveMobileFileUrl(presigned.uploadUrl), true);
    xhr.setRequestHeader('Content-Type', params.mimeType);
    if (token && presigned.driver === 'local') xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    for (const [k, v] of Object.entries(presigned.uploadHeaders ?? {})) {
      xhr.setRequestHeader(k, v);
    }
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
        reject(new MobileApiError('Failed to upload file bytes', xhr.status));
      }
    };
    xhr.onerror = () => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(new MobileApiError('Upload failed due to network error', 0));
    };
    xhr.onabort = () => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED'));
    };
    xhr.send(blob);
  });

  if (presigned.driver === 's3') {
    const finalized = await mobileFetch<{ attachment: AttachmentDTO }>(
      `/api/v1/uploads/${presigned.attachment.id}/finalize`,
      { method: 'POST', signal: params.signal },
    );
    return finalized.attachment;
  }

  return presigned.attachment;
}
