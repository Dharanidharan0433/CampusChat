import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system';
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  resolveUploadMimeType,
  type AttachmentDTO,
  type PublicUserDTO,
} from '@mca/shared';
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
  if (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('file://') ||
    url.startsWith('content://') ||
    url.startsWith('data:')
  ) {
    return url;
  }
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

function sanitizeMobileErrorMessage(raw: string | undefined, status: number): string {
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

export async function mobileFetch<T>(
  path: string,
  options: RequestInit = {},
  retryOnUnauthorized = true,
  transientAttempt = 0,
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const isIdempotent = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  const token = await getAccessToken();
  const headers = new Headers(options.headers);
  headers.set('X-Auth-Mode', 'bearer');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      method,
      headers,
    });
  } catch (networkErr) {
    if (isIdempotent && transientAttempt < 2 && !options.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 700 * (transientAttempt + 1)));
      return mobileFetch<T>(path, options, retryOnUnauthorized, transientAttempt + 1);
    }
    throw networkErr;
  }

  if ([502, 503, 504].includes(response.status) && isIdempotent && transientAttempt < 2 && !options.signal?.aborted) {
    await new Promise((r) => setTimeout(r, 800 * (transientAttempt + 1)));
    return mobileFetch<T>(path, options, retryOnUnauthorized, transientAttempt + 1);
  }

  if (
    response.status === 401 &&
    retryOnUnauthorized &&
    !path.startsWith('/api/v1/auth/login') &&
    !path.startsWith('/api/v1/auth/register') &&
    !path.startsWith('/api/v1/auth/refresh')
  ) {
    const freshAccess = await rotateMobileTokens();
    if (freshAccess) {
      return mobileFetch<T>(path, options, false, transientAttempt);
    }
  }

  const text = await response.text();
  let data: Record<string, unknown>;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }

  if (!response.ok) {
    const errObj = data.error as
      | { message?: string; code?: string; details?: Record<string, unknown> & { fieldErrors?: Record<string, string[]> } }
      | undefined;
    const fieldErrors = errObj?.details?.fieldErrors ?? {};
    const firstFieldMsg = Object.values(fieldErrors).flat().find(Boolean);
    const resolvedMessage =
      firstFieldMsg && (!errObj?.message || errObj.message === 'Validation failed')
        ? firstFieldMsg
        : sanitizeMobileErrorMessage(errObj?.message, response.status);
    throw new MobileApiError(resolvedMessage, response.status, errObj?.code, fieldErrors, errObj?.details);
  }

  return data as T;
}

export async function uploadMobileFile(params: {
  uri: string;
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  durationMs?: number;
  isVoiceNote?: boolean;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<AttachmentDTO> {
  if (params.signal?.aborted) {
    throw new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
  }

  let sourceUri = params.uri;
  let tempCacheUri: string | null = null;
  const fsCompat = FileSystem as unknown as {
    cacheDirectory?: string | null;
    copyAsync?: (options: { from: string; to: string }) => Promise<void>;
  };
  if (sourceUri.startsWith('content://') && fsCompat.cacheDirectory && typeof fsCompat.copyAsync === 'function') {
    const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || `upload-${Date.now()}`;
    tempCacheUri = `${fsCompat.cacheDirectory}upload-${Date.now()}-${safeName}`;
    await fsCompat.copyAsync({ from: sourceUri, to: tempCacheUri });
    sourceUri = tempCacheUri;
  }

  let presignedAttachmentId: string | null = null;

  try {
    params.onProgress?.(5);
    const fileBlobRes = await fetch(sourceUri, { signal: params.signal });
    const blob = await fileBlobRes.blob();

    let actualSize = blob.size;
    if (!actualSize || actualSize <= 0) {
      const info = await FileSystem.getInfoAsync(sourceUri).catch(() => ({ exists: false as const }));
      if (info.exists && 'size' in info && typeof info.size === 'number' && info.size > 0) {
        actualSize = info.size;
      } else if (typeof params.sizeBytes === 'number' && params.sizeBytes > 0) {
        actualSize = params.sizeBytes;
      }
    }

    if (!actualSize || actualSize <= 0) {
      throw new MobileApiError('Selected file is empty.', 400, 'EMPTY_FILE');
    }
    if (actualSize > MAX_UPLOAD_BYTES) {
      throw new MobileApiError(
        `File exceeds the maximum limit of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
        413,
        'FILE_TOO_LARGE',
      );
    }

    const blobMime =
      blob.type && blob.type !== 'application/octet-stream' ? blob.type : params.mimeType;
    const mimeType = resolveUploadMimeType(params.fileName, blobMime);
    if (
      !mimeType ||
      !ALLOWED_UPLOAD_MIME_TYPES.includes(mimeType as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number])
    ) {
      throw new MobileApiError(
        'Unsupported file format. Supported: images, PDF, audio (MP3/OGG/WAV/M4A), video (MP4/MOV/WEBM), DOCX, PPTX, XLSX, TXT, CSV, ZIP.',
        400,
        'UNSUPPORTED_FILE_TYPE',
      );
    }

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
        mimeType,
        sizeBytes: actualSize,
        ...(typeof params.durationMs === 'number' ? { durationMs: Math.round(params.durationMs) } : {}),
        ...(typeof params.isVoiceNote === 'boolean' ? { isVoiceNote: params.isVoiceNote } : {}),
      }),
    });
    presignedAttachmentId = presigned.attachment.id;
    params.onProgress?.(12);

    const sendPut = async (url: string, bearerToken: string | null) => {
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        xhr.timeout = 120_000;
        xhr.setRequestHeader('Content-Type', mimeType);
        if (bearerToken) xhr.setRequestHeader('Authorization', `Bearer ${bearerToken}`);
        for (const [k, v] of Object.entries(presigned.uploadHeaders ?? {})) {
          xhr.setRequestHeader(k, v);
        }
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            params.onProgress?.(Math.min(99, 12 + Math.round((evt.loaded / evt.total) * 86)));
          }
        };
        const onAbort = () => xhr.abort();
        params.signal?.addEventListener('abort', onAbort, { once: true });
        xhr.onload = () => {
          params.signal?.removeEventListener('abort', onAbort);
          if (xhr.status >= 200 && xhr.status < 300) {
            params.onProgress?.(99);
            resolve();
          } else {
            let serverMsg = 'Failed to upload file bytes';
            try {
              const parsed = JSON.parse(xhr.responseText || '{}') as { error?: { message?: string } };
              if (parsed.error?.message) serverMsg = parsed.error.message;
            } catch {
              // ignore non-JSON body
            }
            reject(new MobileApiError(serverMsg, xhr.status, 'UPLOAD_FAILED'));
          }
        };
        xhr.onerror = () => {
          params.signal?.removeEventListener('abort', onAbort);
          reject(new MobileApiError('Upload failed due to network error', 0, 'NETWORK_ERROR'));
        };
        xhr.ontimeout = () => {
          params.signal?.removeEventListener('abort', onAbort);
          reject(new MobileApiError('Upload timed out', 0, 'UPLOAD_TIMEOUT'));
        };
        xhr.onabort = () => {
          params.signal?.removeEventListener('abort', onAbort);
          reject(new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED'));
        };
        xhr.send(blob);
      });
    };

    if (presigned.driver !== 's3') {
      const token = await getAccessToken();
      await sendPut(resolveMobileFileUrl(presigned.uploadUrl), token);
      params.onProgress?.(100);
      return presigned.attachment;
    }

    try {
      await sendPut(resolveMobileFileUrl(presigned.uploadUrl), null);
      const finalized = await mobileFetch<{ attachment: AttachmentDTO }>(
        `/api/v1/uploads/${presigned.attachment.id}/finalize`,
        { method: 'POST', signal: params.signal },
      );
      params.onProgress?.(100);
      return finalized.attachment;
    } catch (err) {
      if (
        err instanceof MobileApiError &&
        err.code === 'NETWORK_ERROR' &&
        !params.signal?.aborted
      ) {
        const token = await getAccessToken();
        await sendPut(`${API_URL}/api/v1/uploads/relay/${presigned.attachment.id}`, token);
        params.onProgress?.(100);
        return presigned.attachment;
      }
      throw err;
    }
  } catch (err) {
    if (presignedAttachmentId) {
      void mobileFetch(`/api/v1/uploads/${presignedAttachmentId}`, { method: 'DELETE' }).catch(
        () => undefined,
      );
    }
    throw err;
  } finally {
    if (tempCacheUri) {
      void FileSystem.deleteAsync(tempCacheUri, { idempotent: true }).catch(() => undefined);
    }
  }
}
