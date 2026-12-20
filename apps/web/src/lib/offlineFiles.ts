import { useEffect, useState } from 'react';
import { apiFetch, ApiError, resolveFileUrl } from './api';

export interface DownloadedFileRecord {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  downloadedAt: string;
}

export type AttachmentLifecycleStatus = 'not_downloaded' | 'downloading' | 'downloaded' | 'failed';

export interface AttachmentDownloadState {
  status: AttachmentLifecycleStatus;
  progress: number;
  error: string | null;
  record: DownloadedFileRecord | null;
}

const META_PREFIX = 'mca_downloaded_files_v1:';
const CACHE_NAME = 'campuschat-offline-files-v1';

let activeOwnerId = 'anonymous';
const progressMap = new Map<string, number>();
const errorMap = new Map<string, string>();
const inFlightMap = new Map<string, Promise<{ record: DownloadedFileRecord; blob: Blob }>>();
const abortMap = new Map<string, AbortController>();
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeOfflineFiles(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setOfflineFilesOwner(userId: string | null): void {
  activeOwnerId = userId || 'anonymous';
  progressMap.clear();
  errorMap.clear();
  emitChange();
}

function getMetaKey(): string {
  return `${META_PREFIX}${activeOwnerId}`;
}

function readMetaMap(): Record<string, DownloadedFileRecord> {
  try {
    const raw = window.localStorage.getItem(getMetaKey());
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, DownloadedFileRecord>;
  } catch {
    return {};
  }
}

function writeMetaMap(map: Record<string, DownloadedFileRecord>): void {
  try {
    window.localStorage.setItem(getMetaKey(), JSON.stringify(map));
  } catch {
    // Ignore storage quota issues for metadata
  }
}

function cacheKeyUrl(id: string): string {
  return `${window.location.origin}/__mca_offline/${encodeURIComponent(activeOwnerId)}/${encodeURIComponent(id)}`;
}

export function listDownloadedFiles(): DownloadedFileRecord[] {
  return Object.values(readMetaMap()).sort(
    (a, b) => new Date(b.downloadedAt).getTime() - new Date(a.downloadedAt).getTime(),
  );
}

export async function verifyAllDownloadedFilesExist(): Promise<DownloadedFileRecord[]> {
  const entries = listDownloadedFiles();
  if (typeof window.caches === 'undefined') return entries;
  const cache = await window.caches.open(CACHE_NAME).catch(() => null);
  if (!cache) return entries;

  const nextMap: Record<string, DownloadedFileRecord> = {};
  let changed = false;
  for (const item of entries) {
    const match = await cache.match(cacheKeyUrl(item.id));
    if (match) {
      nextMap[item.id] = item;
    } else {
      changed = true;
    }
  }
  if (changed) {
    writeMetaMap(nextMap);
    emitChange();
  }
  return Object.values(nextMap).sort(
    (a, b) => new Date(b.downloadedAt).getTime() - new Date(a.downloadedAt).getTime(),
  );
}

export async function verifyDownloadedFileExists(id: string): Promise<DownloadedFileRecord | null> {
  const map = readMetaMap();
  const entry = map[id];
  if (!entry) return null;
  if (typeof window.caches === 'undefined') {
    return entry;
  }
  try {
    const cache = await window.caches.open(CACHE_NAME);
    const match = await cache.match(cacheKeyUrl(id));
    if (!match) {
      delete map[id];
      writeMetaMap(map);
      emitChange();
      return null;
    }
    return entry;
  } catch {
    return entry;
  }
}

export async function getDownloadedBlob(id: string): Promise<Blob | null> {
  if (typeof window.caches === 'undefined') return null;
  const cache = await window.caches.open(CACHE_NAME);
  const match = await cache.match(cacheKeyUrl(id));
  if (!match) {
    const map = readMetaMap();
    if (map[id]) {
      delete map[id];
      writeMetaMap(map);
      emitChange();
    }
    return null;
  }
  return match.blob();
}

export function cancelAttachmentDownload(id: string): void {
  const controller = abortMap.get(id);
  if (controller) {
    controller.abort();
    abortMap.delete(id);
  }
  progressMap.delete(id);
  emitChange();
}

export async function downloadAndStoreFile(params: {
  id: string;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<{ record: DownloadedFileRecord; blob: Blob }> {
  const existingFlight = inFlightMap.get(params.id);
  if (existingFlight) {
    return existingFlight;
  }

  const controller = new AbortController();
  if (params.signal) {
    params.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  abortMap.set(params.id, controller);
  errorMap.delete(params.id);
  progressMap.set(params.id, 5);
  params.onProgress?.(5);
  emitChange();

  const flight = (async () => {
    try {
      const resolved = resolveFileUrl(params.url);
      let res = await fetch(resolved, {
        credentials: 'include',
        signal: controller.signal,
      });

      if (res.status === 401) {
        await apiFetch('/api/v1/auth/me').catch(() => undefined);
        res = await fetch(resolved, {
          credentials: 'include',
          signal: controller.signal,
        });
      }

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new ApiError(res.status, 'UNAUTHORIZED', 'You do not have permission to download this file.');
        }
        throw new ApiError(res.status, 'DOWNLOAD_FAILED', `Download failed (HTTP ${res.status})`);
      }

      const contentLength = Number(res.headers.get('content-length') || params.sizeBytes || 0);
      const chunks: Uint8Array[] = [];
      let loaded = 0;

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            if (contentLength > 0) {
              const pct = Math.min(99, Math.round((loaded / contentLength) * 100));
              progressMap.set(params.id, pct);
              params.onProgress?.(pct);
              emitChange();
            }
          }
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        chunks.push(buf);
      }

      const blobParts = chunks.map((chunk) => new Uint8Array(chunk).buffer as ArrayBuffer);
      const blob = new Blob(blobParts, { type: params.mimeType || 'application/octet-stream' });

      if (typeof window.caches !== 'undefined') {
        const cache = await window.caches.open(CACHE_NAME);
        const cacheRes = new Response(blob, {
          headers: {
            'Content-Type': params.mimeType || 'application/octet-stream',
            'Content-Length': String(blob.size),
          },
        });
        await cache.put(cacheKeyUrl(params.id), cacheRes);
      }

      const record: DownloadedFileRecord = {
        id: params.id,
        originalName: params.originalName,
        mimeType: params.mimeType,
        sizeBytes: blob.size || params.sizeBytes,
        url: params.url,
        downloadedAt: new Date().toISOString(),
      };

      const map = readMetaMap();
      map[params.id] = record;
      writeMetaMap(map);

      progressMap.delete(params.id);
      errorMap.delete(params.id);
      params.onProgress?.(100);
      emitChange();

      return { record, blob };
    } catch (err) {
      progressMap.delete(params.id);
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (!isAbort) {
        const msg = err instanceof Error ? err.message : 'Download failed. Please retry.';
        errorMap.set(params.id, msg);
      }
      emitChange();
      throw err;
    } finally {
      inFlightMap.delete(params.id);
      abortMap.delete(params.id);
    }
  })();

  inFlightMap.set(params.id, flight);
  return flight;
}

export async function saveUploadedFileLocally(
  attachment: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    url: string;
  },
  file: Blob,
): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if (typeof window.caches !== 'undefined') {
      const cache = await window.caches.open(CACHE_NAME);
      const cacheRes = new Response(file, {
        headers: {
          'Content-Type': attachment.mimeType || 'application/octet-stream',
          'Content-Length': String(file.size || attachment.sizeBytes),
        },
      });
      await cache.put(cacheKeyUrl(attachment.id), cacheRes);
    }
    const map = readMetaMap();
    map[attachment.id] = {
      id: attachment.id,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: file.size || attachment.sizeBytes,
      url: attachment.url,
      downloadedAt: new Date().toISOString(),
    };
    writeMetaMap(map);
    emitChange();
  } catch {
    // Non-critical cache failure
  }
}

export async function openDownloadedFile(id: string, fallbackName?: string): Promise<boolean> {
  const blob = await getDownloadedBlob(id);
  if (!blob) {
    errorMap.set(id, 'Local download is missing. Download the file again.');
    emitChange();
    return false;
  }

  if (blob.type === 'application/pdf' || blob.type.startsWith('image/') || blob.type === 'text/plain') {
    const objectUrl = URL.createObjectURL(blob);
    window.open(objectUrl, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    return true;
  }

  triggerBrowserSave(blob, fallbackName || 'download');
  return true;
}

export function triggerBrowserSave(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
}

export async function removeDownloadedFile(id: string): Promise<void> {
  const map = readMetaMap();
  delete map[id];
  writeMetaMap(map);
  progressMap.delete(id);
  errorMap.delete(id);
  if (typeof window.caches !== 'undefined') {
    const cache = await window.caches.open(CACHE_NAME);
    await cache.delete(cacheKeyUrl(id));
  }
  emitChange();
}

export async function clearAllDownloadedFiles(): Promise<void> {
  const map = readMetaMap();
  const ids = Object.keys(map);
  writeMetaMap({});
  progressMap.clear();
  errorMap.clear();
  if (typeof window.caches !== 'undefined') {
    const cache = await window.caches.open(CACHE_NAME);
    await Promise.all(ids.map((id) => cache.delete(cacheKeyUrl(id))));
  }
  emitChange();
}

export function getAttachmentDownloadSnapshot(id: string): AttachmentDownloadState {
  const pct = progressMap.get(id);
  const err = errorMap.get(id) ?? null;
  const map = readMetaMap();
  const record = map[id] ?? null;

  if (pct !== undefined) {
    return { status: 'downloading', progress: pct, error: null, record };
  }
  if (record) {
    return { status: 'downloaded', progress: 100, error: null, record };
  }
  if (err) {
    return { status: 'failed', progress: 0, error: err, record: null };
  }
  return { status: 'not_downloaded', progress: 0, error: null, record: null };
}

export function useAttachmentDownloadState(id: string | null | undefined): AttachmentDownloadState {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!id) return;
    let active = true;
    const unsub = subscribeOfflineFiles(() => {
      if (active) setTick((t) => t + 1);
    });
    void verifyDownloadedFileExists(id).then(() => {
      if (active) setTick((t) => t + 1);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [id]);

  if (!id) {
    return { status: 'not_downloaded', progress: 0, error: null, record: null };
  }
  return getAttachmentDownloadSnapshot(id);
}
