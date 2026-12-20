import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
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
    const latestToken = await getAccessToken();
    if (latestToken && latestToken !== token) {
      return mobileFetch<T>(path, options, false, transientAttempt);
    }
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

export interface UploadStageTimings {
  resolveMs: number;
  presignMs: number;
  uploadMs: number;
  finalizeMs: number;
  totalMs: number;
}

export interface MobileUploadDiagnostics {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  driver: 'local' | 's3' | 'unknown';
  usedNativeStream: boolean;
  usedRelay: boolean;
  retries: number;
  outcome: 'success' | 'cancelled' | 'failed';
  errorCode?: string;
  timings: UploadStageTimings;
}

export interface PreparedMobileUploadFile {
  localUri: string;
  tempCacheUri: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  fallbackBlob: Blob | null;
}

let lastUploadDiagnostics: MobileUploadDiagnostics | null = null;

export function getLastUploadDiagnostics(): MobileUploadDiagnostics | null {
  return lastUploadDiagnostics;
}

function classifyUploadResponseError(status: number, bodyText: string): MobileApiError {
  let code = 'UPLOAD_FAILED';
  let message = '';
  try {
    const parsed = JSON.parse(bodyText || '{}') as { error?: { code?: string; message?: string } };
    if (parsed.error?.code) code = parsed.error.code;
    if (parsed.error?.message) message = parsed.error.message;
  } catch {
    // Check S3 XML error payload cleanly
    const xmlCode = bodyText.match(/<Code>([^<]+)<\/Code>/i)?.[1];
    const xmlMsg = bodyText.match(/<Message>([^<]+)<\/Message>/i)?.[1];
    if (xmlCode) code = xmlCode;
    if (xmlMsg) message = xmlMsg;
  }

  if (status === 401 || code === 'TOKEN_EXPIRED' || code === 'UNAUTHORIZED') {
    return new MobileApiError('Your session expired. Refreshing and retrying...', 401, 'TOKEN_EXPIRED');
  }
  if (
    status === 403 &&
    /expired|accessdenied|signaturedoesnotmatch|requesttimetooskewed/i.test(`${code} ${message}`)
  ) {
    return new MobileApiError('Upload link expired. Tap Retry for a fresh upload link.', 403, 'UPLOAD_URL_EXPIRED');
  }
  if (status === 403) {
    return new MobileApiError(
      message || 'You do not have permission to upload to this target.',
      403,
      'FORBIDDEN',
    );
  }
  if (status === 413 || code === 'FILE_TOO_LARGE' || code === 'STORAGE_QUOTA_EXCEEDED') {
    return new MobileApiError(
      message || `File exceeds the maximum limit of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      413,
      code === 'STORAGE_QUOTA_EXCEEDED' ? 'STORAGE_QUOTA_EXCEEDED' : 'FILE_TOO_LARGE',
    );
  }
  if (status === 415 || code === 'UNSUPPORTED_FILE_TYPE' || code === 'INVALID_FILE_SIGNATURE') {
    return new MobileApiError(
      message || 'Unsupported or invalid file format. Upload PDF, DOCX, PPTX, XLSX, TXT, CSV, ZIP, image, audio, or video.',
      status || 400,
      'UNSUPPORTED_FILE_TYPE',
    );
  }
  if ([502, 503, 504].includes(status)) {
    return new MobileApiError(
      'Server is waking up. Please wait a moment and tap Retry.',
      status,
      'SERVER_WAKING_UP',
    );
  }
  if (status === 408) {
    return new MobileApiError('Upload timed out. Check your connection and tap Retry.', 408, 'UPLOAD_TIMEOUT');
  }
  if (status >= 500) {
    return new MobileApiError(
      'Storage service error while saving your file. Please tap Retry.',
      status,
      'STORAGE_ERROR',
    );
  }
  return new MobileApiError(message || `Upload failed (${status || 'network error'}).`, status, code);
}

function classifyTransportError(err: unknown): MobileApiError {
  if (err instanceof MobileApiError) return err;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if ((err instanceof Error && err.name === 'AbortError') || /abort|cancel/i.test(raw)) {
    return new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
  }
  if (/timeout|timed out|sockettimeout/i.test(raw)) {
    return new MobileApiError('Upload timed out. Check your connection and tap Retry.', 0, 'UPLOAD_TIMEOUT');
  }
  if (/csrf/i.test(raw)) {
    return new MobileApiError('Session refreshed. Please tap Retry.', 403, 'SESSION_REFRESHED');
  }
  return new MobileApiError(
    'Network connection interrupted during upload. Check your connection and tap Retry.',
    0,
    'NETWORK_ERROR',
  );
}

function normalizeUploadError(err: unknown): MobileApiError {
  if (err instanceof MobileApiError) {
    if ([502, 503, 504].includes(err.status)) {
      return new MobileApiError(
        'Server is waking up. Please wait a moment and tap Retry.',
        err.status,
        'SERVER_WAKING_UP',
        err.fieldErrors,
        err.details,
      );
    }
    return err;
  }
  return classifyTransportError(err);
}

export async function prepareMobileUploadFile(params: {
  uri: string;
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  signal?: AbortSignal;
}): Promise<PreparedMobileUploadFile> {
  if (params.signal?.aborted) {
    throw new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
  }

  const preliminaryMime = resolveUploadMimeType(params.fileName, params.mimeType);
  if (
    preliminaryMime &&
    preliminaryMime !== 'application/octet-stream' &&
    !ALLOWED_UPLOAD_MIME_TYPES.includes(preliminaryMime as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number])
  ) {
    throw new MobileApiError(
      'Unsupported file format. Supported: images, PDF, audio (MP3/OGG/WAV/M4A), video (MP4/MOV/WEBM), DOCX, PPTX, XLSX, TXT, CSV, ZIP.',
      400,
      'UNSUPPORTED_FILE_TYPE',
    );
  }

  let sourceUri = params.uri;
  let tempCacheUri: string | null = null;
  const fsCompat = FileSystem as unknown as {
    cacheDirectory?: string | null;
    copyAsync?: (options: { from: string; to: string }) => Promise<void>;
    getInfoAsync?: (uri: string) => Promise<{ exists: boolean; size?: number }>;
  };

  if (sourceUri.startsWith('content://') && fsCompat.cacheDirectory && typeof fsCompat.copyAsync === 'function') {
    const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || `upload-${Date.now()}`;
    tempCacheUri = `${fsCompat.cacheDirectory}upload-${Date.now()}-${safeName}`;
    await fsCompat.copyAsync({ from: sourceUri, to: tempCacheUri });
    sourceUri = tempCacheUri;
  }

  let actualSize = 0;
  let fallbackBlob: Blob | null = null;

  try {
    if (typeof fsCompat.getInfoAsync === 'function') {
      const info = await fsCompat.getInfoAsync(sourceUri).catch(() => ({ exists: false as const }));
      if (info.exists && typeof info.size === 'number' && info.size > 0) {
        actualSize = info.size;
      }
    }

    if (actualSize <= 0) {
      const fileBlobRes = await fetch(sourceUri, { signal: params.signal });
      const blob = await fileBlobRes.blob();
      fallbackBlob = blob;
      actualSize = blob.size;
      if (actualSize <= 0 && typeof params.sizeBytes === 'number' && params.sizeBytes > 0) {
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
      fallbackBlob?.type && fallbackBlob.type !== 'application/octet-stream'
        ? fallbackBlob.type
        : params.mimeType;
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

    return {
      localUri: sourceUri,
      tempCacheUri,
      fileName: params.fileName,
      mimeType,
      sizeBytes: actualSize,
      fallbackBlob,
    };
  } catch (err) {
    if (tempCacheUri) {
      void FileSystem.deleteAsync(tempCacheUri, { idempotent: true }).catch(() => undefined);
    }
    throw normalizeUploadError(err);
  }
}

export async function uploadMobileFile(params: {
  uri: string;
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  durationMs?: number;
  isVoiceNote?: boolean;
  preparedFile?: PreparedMobileUploadFile;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<AttachmentDTO> {
  const startedAt = Date.now();
  let resolveMs = 0;
  let presignMs = 0;
  let uploadMs = 0;
  let finalizeMs = 0;
  let driver: 'local' | 's3' | 'unknown' = 'unknown';
  let usedNativeStream = false;
  let usedRelay = false;
  let retries = 0;
  let presignedAttachmentId: string | null = null;
  let ownedTempCacheUri: string | null = null;

  const recordDiag = (
    outcome: 'success' | 'cancelled' | 'failed',
    meta: { fileName: string; mimeType: string; sizeBytes: number; errorCode?: string },
  ) => {
    lastUploadDiagnostics = {
      fileName: meta.fileName,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      driver,
      usedNativeStream,
      usedRelay,
      retries,
      outcome,
      errorCode: meta.errorCode,
      timings: {
        resolveMs,
        presignMs,
        uploadMs,
        finalizeMs,
        totalMs: Date.now() - startedAt,
      },
    };
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log('[CampusChat upload]', JSON.stringify(lastUploadDiagnostics));
    }
  };

  try {
    params.onProgress?.(4);
    const resolveStart = Date.now();
    const prepared =
      params.preparedFile ??
      (await prepareMobileUploadFile({
        uri: params.uri,
        fileName: params.fileName,
        mimeType: params.mimeType,
        sizeBytes: params.sizeBytes,
        signal: params.signal,
      }));
    if (!params.preparedFile) {
      ownedTempCacheUri = prepared.tempCacheUri;
    }
    resolveMs = Date.now() - resolveStart;

    const requestPresign = async () => {
      let attempt = 0;
      while (true) {
        if (params.signal?.aborted) {
          throw new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
        }
        try {
          return await mobileFetch<{
            attachment: AttachmentDTO;
            uploadUrl: string;
            driver?: 'local' | 's3';
            uploadHeaders?: Record<string, string>;
          }>('/api/v1/uploads/presign', {
            method: 'POST',
            signal: params.signal,
            body: JSON.stringify({
              fileName: prepared.fileName,
              mimeType: prepared.mimeType,
              sizeBytes: prepared.sizeBytes,
              ...(typeof params.durationMs === 'number' ? { durationMs: Math.round(params.durationMs) } : {}),
              ...(typeof params.isVoiceNote === 'boolean' ? { isVoiceNote: params.isVoiceNote } : {}),
            }),
          });
        } catch (err) {
          const normalized = normalizeUploadError(err);
          const canRetry =
            (normalized.code === 'SERVER_WAKING_UP' || normalized.code === 'NETWORK_ERROR') &&
            attempt < 2 &&
            !params.signal?.aborted;
          if (!canRetry) throw normalized;
          attempt += 1;
          retries += 1;
          await new Promise((r) => setTimeout(r, 750 * attempt));
        }
      }
    };

    const fsUploadCompat = FileSystem as unknown as {
      createUploadTask?: (
        url: string,
        fileUri: string,
        options?: {
          httpMethod?: string;
          uploadType?: number;
          sessionType?: number;
          headers?: Record<string, string>;
        },
        callback?: (data: { totalBytesSent: number; totalBytesExpectedToSend: number }) => void,
      ) => {
        uploadAsync: () => Promise<{ status: number; body?: string } | undefined>;
        cancelAsync: () => Promise<void>;
      };
      FileSystemUploadType?: { BINARY_CONTENT: number };
      FileSystemSessionType?: { FOREGROUND: number };
    };

    const sendBinaryPut = async (
      url: string,
      bearerToken: string | null,
      extraHeaders: Record<string, string> = {},
    ) => {
      const headers: Record<string, string> = {
        'Content-Type': prepared.mimeType,
        ...extraHeaders,
        ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
      };

      const canUseNativeStream =
        typeof fsUploadCompat.createUploadTask === 'function' &&
        !prepared.fallbackBlob &&
        prepared.localUri.startsWith('file://');

      if (canUseNativeStream && fsUploadCompat.createUploadTask) {
        usedNativeStream = true;
        if (params.signal?.aborted) {
          throw new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
        }
        const task = fsUploadCompat.createUploadTask(
          url,
          prepared.localUri,
          {
            httpMethod: 'PUT',
            uploadType: fsUploadCompat.FileSystemUploadType?.BINARY_CONTENT ?? 0,
            sessionType: fsUploadCompat.FileSystemSessionType?.FOREGROUND ?? 1,
            headers,
          },
          (prog) => {
            if (prog.totalBytesExpectedToSend > 0) {
              params.onProgress?.(
                Math.min(99, 12 + Math.round((prog.totalBytesSent / prog.totalBytesExpectedToSend) * 86)),
              );
            }
          },
        );

        let aborted = false;
        const onAbort = () => {
          aborted = true;
          void task.cancelAsync().catch(() => undefined);
        };
        params.signal?.addEventListener('abort', onAbort, { once: true });
        try {
          const result = await task.uploadAsync();
          if (aborted || params.signal?.aborted || !result) {
            throw new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
          }
          if (result.status >= 200 && result.status < 300) {
            params.onProgress?.(99);
            return;
          }
          throw classifyUploadResponseError(result.status, result.body ?? '');
        } catch (err) {
          if (aborted || params.signal?.aborted) {
            throw new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED');
          }
          throw classifyTransportError(err);
        } finally {
          params.signal?.removeEventListener('abort', onAbort);
        }
      }

      // Web / test / non-file:// fallback using XMLHttpRequest
      const bodyBlob =
        prepared.fallbackBlob ??
        (await (await fetch(prepared.localUri, { signal: params.signal })).blob());

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        xhr.timeout = 120_000;
        for (const [k, v] of Object.entries(headers)) {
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
            reject(classifyUploadResponseError(xhr.status, xhr.responseText || ''));
          }
        };
        xhr.onerror = () => {
          params.signal?.removeEventListener('abort', onAbort);
          reject(
            new MobileApiError(
              'Network connection interrupted during upload. Check your connection and tap Retry.',
              0,
              'NETWORK_ERROR',
            ),
          );
        };
        xhr.ontimeout = () => {
          params.signal?.removeEventListener('abort', onAbort);
          reject(
            new MobileApiError(
              'Upload timed out. Check your connection and tap Retry.',
              0,
              'UPLOAD_TIMEOUT',
            ),
          );
        };
        xhr.onabort = () => {
          params.signal?.removeEventListener('abort', onAbort);
          reject(new MobileApiError('Upload cancelled', 0, 'UPLOAD_CANCELLED'));
        };
        xhr.send(bodyBlob);
      });
    };

    const presignStart = Date.now();
    let presigned = await requestPresign();
    presignMs = Date.now() - presignStart;
    presignedAttachmentId = presigned.attachment.id;
    driver = presigned.driver ?? 'local';
    params.onProgress?.(12);

    if (presigned.driver !== 's3') {
      const uploadStart = Date.now();
      let token = await getAccessToken();
      let attempt = 0;
      while (true) {
        try {
          await sendBinaryPut(
            resolveMobileFileUrl(presigned.uploadUrl),
            token,
            presigned.uploadHeaders ?? {},
          );
          break;
        } catch (err) {
          const normalized = normalizeUploadError(err);
          if (normalized.code === 'TOKEN_EXPIRED' && attempt === 0) {
            const refreshed = await rotateMobileTokens();
            if (refreshed) {
              token = refreshed;
              attempt += 1;
              retries += 1;
              continue;
            }
          }
          if (
            (normalized.code === 'SERVER_WAKING_UP' || normalized.code === 'NETWORK_ERROR') &&
            attempt < 1 &&
            !params.signal?.aborted
          ) {
            attempt += 1;
            retries += 1;
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          throw normalized;
        }
      }
      uploadMs = Date.now() - uploadStart;
      params.onProgress?.(100);
      recordDiag('success', prepared);
      return presigned.attachment;
    }

    // Direct S3 upload with 1 bounded direct retry (avoid unnecessary Render relay) + fresh presign on expiry
    const uploadStart = Date.now();
    let s3Success = false;
    let lastS3Error: MobileApiError | null = null;

    for (let s3Attempt = 0; s3Attempt < 2; s3Attempt++) {
      try {
        await sendBinaryPut(
          resolveMobileFileUrl(presigned.uploadUrl),
          null,
          presigned.uploadHeaders ?? {},
        );
        s3Success = true;
        break;
      } catch (err) {
        const normalized = normalizeUploadError(err);
        lastS3Error = normalized;
        if (normalized.code === 'UPLOAD_URL_EXPIRED' && s3Attempt === 0 && !params.signal?.aborted) {
          const staleId = presignedAttachmentId;
          presignedAttachmentId = null;
          if (staleId) {
            void mobileFetch(`/api/v1/uploads/${staleId}`, { method: 'DELETE' }).catch(() => undefined);
          }
          retries += 1;
          presigned = await requestPresign();
          presignedAttachmentId = presigned.attachment.id;
          continue;
        }
        if (
          ['NETWORK_ERROR', 'UPLOAD_TIMEOUT', 'SERVER_WAKING_UP', 'STORAGE_ERROR'].includes(
            normalized.code ?? '',
          ) &&
          s3Attempt === 0 &&
          !params.signal?.aborted
        ) {
          retries += 1;
          await new Promise((r) => setTimeout(r, 750));
          continue;
        }
        break;
      }
    }

    if (!s3Success && lastS3Error) {
      // Only fall back to Render relay when direct S3 storage is unreachable on the client's network
      if (
        (lastS3Error.code === 'NETWORK_ERROR' || lastS3Error.code === 'UPLOAD_TIMEOUT') &&
        !params.signal?.aborted
      ) {
        usedRelay = true;
        let token = await getAccessToken();
        try {
          await sendBinaryPut(`${API_URL}/api/v1/uploads/relay/${presigned.attachment.id}`, token);
        } catch (relayErr) {
          const normalizedRelay = normalizeUploadError(relayErr);
          if (normalizedRelay.code === 'TOKEN_EXPIRED') {
            const refreshed = await rotateMobileTokens();
            if (refreshed) {
              token = refreshed;
              retries += 1;
              await sendBinaryPut(`${API_URL}/api/v1/uploads/relay/${presigned.attachment.id}`, token);
            } else {
              throw normalizedRelay;
            }
          } else {
            throw normalizedRelay;
          }
        }
        uploadMs = Date.now() - uploadStart;
        params.onProgress?.(100);
        recordDiag('success', prepared);
        return presigned.attachment;
      }
      throw lastS3Error;
    }
    uploadMs = Date.now() - uploadStart;

    const finalizeStart = Date.now();
    let finalizeAttempt = 0;
    while (true) {
      try {
        const finalized = await mobileFetch<{ attachment: AttachmentDTO }>(
          `/api/v1/uploads/${presigned.attachment.id}/finalize`,
          { method: 'POST', signal: params.signal },
        );
        finalizeMs = Date.now() - finalizeStart;
        params.onProgress?.(100);
        recordDiag('success', prepared);
        return finalized.attachment;
      } catch (err) {
        const normalized = normalizeUploadError(err);
        const canRetryFinalize =
          (normalized.code === 'SERVER_WAKING_UP' || normalized.code === 'NETWORK_ERROR') &&
          finalizeAttempt < 2 &&
          !params.signal?.aborted;
        if (!canRetryFinalize) throw normalized;
        finalizeAttempt += 1;
        retries += 1;
        await new Promise((r) => setTimeout(r, 800 * finalizeAttempt));
      }
    }
  } catch (err) {
    const finalErr = normalizeUploadError(err);
    if (presignedAttachmentId) {
      void mobileFetch(`/api/v1/uploads/${presignedAttachmentId}`, { method: 'DELETE' }).catch(
        () => undefined,
      );
    }
    recordDiag(finalErr.code === 'UPLOAD_CANCELLED' ? 'cancelled' : 'failed', {
      fileName: params.fileName,
      mimeType: params.mimeType,
      sizeBytes: params.sizeBytes ?? 0,
      errorCode: finalErr.code,
    });
    throw finalErr;
  } finally {
    if (ownedTempCacheUri) {
      void FileSystem.deleteAsync(ownedTempCacheUri, { idempotent: true }).catch(() => undefined);
    }
  }
}
