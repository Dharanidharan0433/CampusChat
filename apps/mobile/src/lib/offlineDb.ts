import { useEffect, useState } from 'react';
import { File as ModernFile } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SQLite from 'expo-sqlite';
import { resolveUploadMimeType, type ConversationDTO, type MessageDTO, type PublicUserDTO, type StudyResourceDTO } from '@mca/shared';
import { resolveMobileFileUrl, rotateMobileTokens } from './api';
import { getAccessToken } from './authStorage';

export interface OfflineResourceRecord {
  id: string;
  title: string;
  communityId: string | null;
  communityName: string | null;
  category: string;
  mimeType: string;
  localUri: string;
  sizeBytes: number;
  lastPage: number;
  downloadedAt: string;
}

export interface QueuedOutboundMessage {
  clientTempId: string;
  conversationId: string;
  body: string;
  attachmentIds: string[];
  replyToId: string | null;
  createdAt: string;
  failed?: boolean;
  lastError?: string | null;
}

export type MobileAttachmentStatus = 'not_downloaded' | 'downloading' | 'downloaded' | 'failed';

export interface MobileAttachmentRuntimeState {
  status: MobileAttachmentStatus;
  progress: number;
  error: string | null;
  record: OfflineResourceRecord | null;
}

interface InFlightDownload {
  progress: number;
  cancelled: boolean;
  resumable: { cancelAsync?: () => Promise<void> } | null;
  promise?: Promise<OfflineResourceRecord>;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
const inFlightDownloads = new Map<string, InFlightDownload>();
const failedErrors = new Map<string, string>();
const listeners = new Set<() => void>();
const attachmentListeners = new Map<string, Set<() => void>>();

function emitOfflineChange(specificId?: string) {
  if (specificId) {
    const idListeners = attachmentListeners.get(specificId);
    if (idListeners) {
      for (const listener of idListeners) {
        try {
          listener();
        } catch {
          // Ignore subscriber errors
        }
      }
    }
    return;
  }
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
  for (const idListeners of attachmentListeners.values()) {
    for (const listener of idListeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber errors
      }
    }
  }
}

export function subscribeOfflineDb(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeAttachmentState(id: string, listener: () => void): () => void {
  let set = attachmentListeners.get(id);
  if (!set) {
    set = new Set();
    attachmentListeners.set(id, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) attachmentListeners.delete(id);
  };
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('campuschat_offline.db');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS offline_resources (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL,
          community_id TEXT,
          community_name TEXT,
          category TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          local_uri TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          last_page INTEGER NOT NULL DEFAULT 1,
          downloaded_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS kv_cache (
          cache_key TEXT PRIMARY KEY NOT NULL,
          json_value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

function getOfflineDir(): string {
  const fsAny = FileSystem as unknown as {
    documentDirectory?: string | null;
    cacheDirectory?: string | null;
  };
  const base = fsAny.documentDirectory || fsAny.cacheDirectory || '';
  if (!base) {
    throw new Error('Device document storage is unavailable on this platform');
  }
  return `${base.endsWith('/') ? base : `${base}/`}campuschat_offline/`;
}

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'application/zip': 'zip',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

function sanitizeExt(filename: string, mimeType?: string | null): string {
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx !== -1) {
    const raw = filename.slice(dotIdx + 1).toLowerCase();
    const safe = raw.replace(/[^a-z0-9]/g, '').slice(0, 10);
    if (safe) return safe;
  }
  const normalizedMime = (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return MIME_TO_EXT[normalizedMime] ?? 'bin';
}

export async function saveCachedUser(user: PublicUserDTO | null): Promise<void> {
  const db = await getDb();
  if (!user) {
    await db.runAsync('DELETE FROM kv_cache WHERE cache_key = ?', ['cached_user']);
    return;
  }
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_cache (cache_key, json_value, updated_at) VALUES (?, ?, ?)',
    ['cached_user', JSON.stringify(user), new Date().toISOString()],
  );
}

export async function loadCachedUser(): Promise<PublicUserDTO | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ json_value: string }>(
    'SELECT json_value FROM kv_cache WHERE cache_key = ?',
    ['cached_user'],
  );
  if (!row) return null;
  return JSON.parse(row.json_value) as PublicUserDTO;
}

export async function clearConversationCache(conversationId: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM kv_cache WHERE cache_key = ? OR cache_key = ?', [
    `messages:${conversationId}`,
    `draft:${conversationId}`,
  ]);
}

export async function saveCachedConversations(conversations: ConversationDTO[]): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_cache (cache_key, json_value, updated_at) VALUES (?, ?, ?)',
    ['conversations', JSON.stringify(conversations), new Date().toISOString()],
  );
}

export async function loadCachedConversations(): Promise<ConversationDTO[]> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ json_value: string }>(
    'SELECT json_value FROM kv_cache WHERE cache_key = ?',
    ['conversations'],
  );
  if (!row) return [];
  return JSON.parse(row.json_value) as ConversationDTO[];
}

export async function saveCachedMessages(conversationId: string, messages: MessageDTO[]): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_cache (cache_key, json_value, updated_at) VALUES (?, ?, ?)',
    [`messages:${conversationId}`, JSON.stringify(messages.slice(-50)), new Date().toISOString()],
  );
}

export async function loadCachedMessages(conversationId: string): Promise<MessageDTO[]> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ json_value: string }>(
    'SELECT json_value FROM kv_cache WHERE cache_key = ?',
    [`messages:${conversationId}`],
  );
  if (!row) return [];
  return JSON.parse(row.json_value) as MessageDTO[];
}

export async function saveLocalDraft(conversationId: string, text: string): Promise<void> {
  const db = await getDb();
  if (!text.trim()) {
    await db.runAsync('DELETE FROM kv_cache WHERE cache_key = ?', [`draft:${conversationId}`]);
    return;
  }
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_cache (cache_key, json_value, updated_at) VALUES (?, ?, ?)',
    [`draft:${conversationId}`, JSON.stringify(text), new Date().toISOString()],
  );
}

export async function loadLocalDraft(conversationId: string): Promise<string> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ json_value: string }>(
    'SELECT json_value FROM kv_cache WHERE cache_key = ?',
    [`draft:${conversationId}`],
  );
  if (!row) return '';
  return JSON.parse(row.json_value) as string;
}

export async function enqueueOutboundMessage(msg: QueuedOutboundMessage): Promise<void> {
  const current = await listOutboundMessages();
  const next = [...current.filter((m) => m.clientTempId !== msg.clientTempId), msg];
  const db = await getDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_cache (cache_key, json_value, updated_at) VALUES (?, ?, ?)',
    ['outbound_queue', JSON.stringify(next), new Date().toISOString()],
  );
}

export async function listOutboundMessages(): Promise<QueuedOutboundMessage[]> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ json_value: string }>(
    'SELECT json_value FROM kv_cache WHERE cache_key = ?',
    ['outbound_queue'],
  );
  if (!row) return [];
  return JSON.parse(row.json_value) as QueuedOutboundMessage[];
}

export async function removeOutboundMessage(clientTempId: string): Promise<void> {
  const current = await listOutboundMessages();
  const next = current.filter((m) => m.clientTempId !== clientTempId);
  const db = await getDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_cache (cache_key, json_value, updated_at) VALUES (?, ?, ?)',
    ['outbound_queue', JSON.stringify(next), new Date().toISOString()],
  );
}

export async function cancelOfflineDownload(id: string): Promise<void> {
  const active = inFlightDownloads.get(id);
  if (!active) return;
  active.cancelled = true;
  try {
    await active.resumable?.cancelAsync?.();
  } catch {
    // Ignore cancel errors
  }
  inFlightDownloads.delete(id);
  failedErrors.delete(id);
  emitOfflineChange();
}

export async function downloadFileToOffline(params: {
  id: string;
  title: string;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  communityId?: string | null;
  communityName?: string | null;
  category?: string;
  lastPage?: number;
  onProgress?: (percent: number) => void;
}): Promise<OfflineResourceRecord> {
  const existing = await getVerifiedOfflineResource(params.id);
  if (existing) {
    emitOfflineChange();
    return existing;
  }

  const activeFlight = inFlightDownloads.get(params.id);
  if (activeFlight && !activeFlight.cancelled && activeFlight.promise) {
    return activeFlight.promise;
  }

  failedErrors.delete(params.id);
  const flight: InFlightDownload = { progress: 1, cancelled: false, resumable: null };
  inFlightDownloads.set(params.id, flight);
  emitOfflineChange();

  const runDownload = (async (): Promise<OfflineResourceRecord> => {
  const dir = getOfflineDir();
  const ext = sanitizeExt(params.originalName, params.mimeType);
  const targetUri = `${dir}${params.id}.${ext}`;
  const resolvedUrl = resolveMobileFileUrl(params.url);

  try {
    const dirInfo = await FileSystem.getInfoAsync(dir);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    }

    const attemptDownload = async (bearerToken: string | null) => {
      const resumable = FileSystem.createDownloadResumable(
        resolvedUrl,
        targetUri,
        { headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : undefined },
        (progress) => {
          if (flight.cancelled) return;
          if (progress.totalBytesExpectedToWrite > 0) {
            const pct = Math.min(
              99,
              Math.round((progress.totalBytesWritten / progress.totalBytesExpectedToWrite) * 100),
            );
            flight.progress = pct;
            params.onProgress?.(pct);
            emitOfflineChange(params.id);
          }
        },
      );
      flight.resumable = resumable;
      return resumable.downloadAsync();
    };

    let token = await getAccessToken();
    let result = await attemptDownload(token);

    if (flight.cancelled) {
      await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => undefined);
      throw new Error('Download cancelled');
    }

    if (result && result.status === 401) {
      const latest = await getAccessToken();
      if (latest && latest !== token) {
        token = latest;
        result = await attemptDownload(token);
      } else {
        token = await rotateMobileTokens();
        if (token) {
          result = await attemptDownload(token);
        }
      }
    }

    if (!flight.cancelled && result && [502, 503, 504].includes(result.status)) {
      await new Promise((r) => setTimeout(r, 900));
      result = await attemptDownload(token);
    }

    if (flight.cancelled) {
      await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => undefined);
      throw new Error('Download cancelled');
    }

    if (!result || result.status < 200 || result.status >= 300) {
      await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => undefined);
      const status = result?.status ?? 0;
      if (status === 403) {
        throw new Error('You do not have permission to access this file.');
      }
      if (status === 404) {
        throw new Error('This file is no longer available on the server.');
      }
      if ([502, 503, 504].includes(status)) {
        throw new Error('Server is waking up. Please tap Retry in a moment.');
      }
      throw new Error(status ? `Download failed (${status}). Tap Retry.` : 'Network error during download. Tap Retry.');
    }

    const fileInfo = await FileSystem.getInfoAsync(targetUri);
    if (!fileInfo.exists || ('size' in fileInfo && fileInfo.size === 0)) {
      await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => undefined);
      throw new Error('Downloaded file was empty or corrupted');
    }

    params.onProgress?.(100);
    const resolvedMime = resolveUploadMimeType(params.originalName, params.mimeType) ?? params.mimeType ?? 'application/octet-stream';

    const record: OfflineResourceRecord = {
      id: params.id,
      title: params.title,
      communityId: params.communityId ?? null,
      communityName: params.communityName ?? null,
      category: params.category ?? 'ATTACHMENT',
      mimeType: resolvedMime,
      localUri: targetUri,
      sizeBytes: 'size' in fileInfo && typeof fileInfo.size === 'number' ? fileInfo.size : params.sizeBytes,
      lastPage: params.lastPage ?? 1,
      downloadedAt: new Date().toISOString(),
    };

    const db = await getDb();
    await db.runAsync(
      `INSERT OR REPLACE INTO offline_resources
        (id, title, community_id, community_name, category, mime_type, local_uri, size_bytes, last_page, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.title,
        record.communityId,
        record.communityName,
        record.category,
        record.mimeType,
        record.localUri,
        record.sizeBytes,
        record.lastPage,
        record.downloadedAt,
      ],
    );

    inFlightDownloads.delete(params.id);
    failedErrors.delete(params.id);
    emitOfflineChange();
    return record;
  } catch (err) {
    inFlightDownloads.delete(params.id);
    if (!flight.cancelled) {
      failedErrors.set(params.id, err instanceof Error ? err.message : 'Download failed');
    }
    emitOfflineChange(params.id);
    throw err;
  }
  })();

  flight.promise = runDownload;
  return runDownload;
}

export async function cacheSentAttachmentLocally(params: {
  id: string;
  title: string;
  sourceUri: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  communityId?: string | null;
  communityName?: string | null;
  category?: string;
}): Promise<OfflineResourceRecord | null> {
  if (typeof FileSystem.copyAsync !== 'function') return null;
  try {
    const dir = getOfflineDir();
    const dirInfo = await FileSystem.getInfoAsync(dir);
    if (!dirInfo.exists) {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    }
    const ext = sanitizeExt(params.originalName, params.mimeType);
    const targetUri = `${dir}${params.id}.${ext}`;
    if (params.sourceUri !== targetUri) {
      await FileSystem.copyAsync({ from: params.sourceUri, to: targetUri });
    }
    const verified = await FileSystem.getInfoAsync(targetUri);
    if (!verified.exists) return null;

    const record: OfflineResourceRecord = {
      id: params.id,
      title: params.title,
      communityId: params.communityId ?? null,
      communityName: params.communityName ?? null,
      category: params.category ?? 'CHAT',
      mimeType: params.mimeType,
      localUri: targetUri,
      sizeBytes: 'size' in verified && typeof verified.size === 'number' && verified.size > 0 ? verified.size : params.sizeBytes,
      lastPage: 1,
      downloadedAt: new Date().toISOString(),
    };

    const db = await getDb();
    await db.runAsync(
      `INSERT OR REPLACE INTO offline_resources
        (id, title, community_id, community_name, category, mime_type, local_uri, size_bytes, last_page, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        record.title,
        record.communityId,
        record.communityName,
        record.category,
        record.mimeType,
        record.localUri,
        record.sizeBytes,
        record.lastPage,
        record.downloadedAt,
      ],
    );
    emitOfflineChange(params.id);
    return record;
  } catch {
    return null;
  }
}

export async function downloadResourceForOffline(
  resource: StudyResourceDTO,
  onProgress?: (percent: number) => void,
): Promise<OfflineResourceRecord> {
  // Always key by attachment.id so Chat, Materials, Library & Reader share exact download state
  return downloadFileToOffline({
    id: resource.attachment.id,
    title: resource.title,
    url: resource.attachment.url,
    originalName: resource.attachment.originalName,
    mimeType: resource.attachment.mimeType,
    sizeBytes: resource.attachment.sizeBytes,
    communityId: resource.communityId,
    communityName: resource.communityName,
    category: resource.category,
    lastPage: resource.lastPage ?? 1,
    onProgress,
  });
}

export async function listOfflineResources(): Promise<OfflineResourceRecord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    title: string;
    community_id: string | null;
    community_name: string | null;
    category: string;
    mime_type: string;
    local_uri: string;
    size_bytes: number;
    last_page: number;
    downloaded_at: string;
  }>('SELECT * FROM offline_resources ORDER BY downloaded_at DESC');

  const verified: OfflineResourceRecord[] = [];
  for (const r of rows) {
    const info = await FileSystem.getInfoAsync(r.local_uri).catch(() => ({ exists: false }));
    if (!info.exists) {
      await db.runAsync('DELETE FROM offline_resources WHERE id = ?', [r.id]);
      continue;
    }
    verified.push({
      id: r.id,
      title: r.title,
      communityId: r.community_id ?? null,
      communityName: r.community_name,
      category: r.category,
      mimeType: r.mime_type,
      localUri: r.local_uri,
      sizeBytes: 'size' in info && typeof info.size === 'number' ? info.size : r.size_bytes,
      lastPage: r.last_page,
      downloadedAt: r.downloaded_at,
    });
  }
  return verified;
}

export async function getVerifiedOfflineResource(id: string): Promise<OfflineResourceRecord | null> {
  const db = await getDb();
  const r = await db.getFirstAsync<{
    id: string;
    title: string;
    community_id: string | null;
    community_name: string | null;
    category: string;
    mime_type: string;
    local_uri: string;
    size_bytes: number;
    last_page: number;
    downloaded_at: string;
  }>('SELECT * FROM offline_resources WHERE id = ?', [id]);
  if (!r) return null;

  const info = await FileSystem.getInfoAsync(r.local_uri).catch(() => ({ exists: false }));
  if (!info.exists) {
    await db.runAsync('DELETE FROM offline_resources WHERE id = ?', [r.id]);
    emitOfflineChange();
    return null;
  }

  return {
    id: r.id,
    title: r.title,
    communityId: r.community_id ?? null,
    communityName: r.community_name,
    category: r.category,
    mimeType: r.mime_type,
    localUri: r.local_uri,
    sizeBytes: 'size' in info && typeof info.size === 'number' ? info.size : r.size_bytes,
    lastPage: r.last_page,
    downloadedAt: r.downloaded_at,
  };
}

export function useMobileAttachmentState(id: string | null | undefined): MobileAttachmentRuntimeState {
  const [state, setState] = useState<MobileAttachmentRuntimeState>({
    status: 'not_downloaded',
    progress: 0,
    error: null,
    record: null,
  });

  useEffect(() => {
    if (!id) {
      return;
    }

    let active = true;
    const sync = async () => {
      const flight = inFlightDownloads.get(id);
      if (flight && !flight.cancelled) {
        if (active) {
          setState({ status: 'downloading', progress: flight.progress, error: null, record: null });
        }
        return;
      }

      const verified = await getVerifiedOfflineResource(id).catch(() => null);
      if (!active) return;

      if (verified) {
        setState({ status: 'downloaded', progress: 100, error: null, record: verified });
        return;
      }

      const err = failedErrors.get(id);
      if (err) {
        setState({ status: 'failed', progress: 0, error: err, record: null });
        return;
      }

      setState({ status: 'not_downloaded', progress: 0, error: null, record: null });
    };

    void sync();
    const unsub = subscribeAttachmentState(id, () => {
      void sync();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [id]);

  return state;
}

export async function openOfflineFileRecord(record: OfflineResourceRecord): Promise<void> {
  const info = await FileSystem.getInfoAsync(record.localUri).catch(() => ({ exists: false }));
  if (!info.exists) {
    await removeOfflineResource(record.id);
    const missingErr = new Error('Local file was removed from device storage. Fetching from server...') as Error & {
      code?: string;
    };
    missingErr.code = 'LOCAL_FILE_MISSING';
    throw missingErr;
  }
  const mimeType = resolveUploadMimeType(record.localUri, record.mimeType) ?? record.mimeType;
  if (typeof ModernFile === 'function') {
    try {
      const modern = new ModernFile(record.localUri);
      if (typeof modern.preview === 'function') {
        await modern.preview({ title: record.title, mimeType });
        return;
      }
    } catch {
      // Fall back to OS share/open sheet when no direct ACTION_VIEW handler resolves
    }
  }
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('File opening/sharing is not supported on this device');
  }
  await Sharing.shareAsync(record.localUri, {
    mimeType,
    dialogTitle: `Open ${record.title}`,
  });
}

export async function removeOfflineResource(id: string): Promise<void> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ local_uri: string }>(
    'SELECT local_uri FROM offline_resources WHERE id = ?',
    [id],
  );
  if (row?.local_uri) {
    await FileSystem.deleteAsync(row.local_uri, { idempotent: true }).catch(() => undefined);
  }
  await db.runAsync('DELETE FROM offline_resources WHERE id = ?', [id]);
  failedErrors.delete(id);
  emitOfflineChange();
}

export async function clearAllOfflineUserData(): Promise<void> {
  inFlightDownloads.clear();
  failedErrors.clear();
  const db = await getDb();
  await db.execAsync('DELETE FROM offline_resources; DELETE FROM kv_cache;');
  try {
    const dir = getOfflineDir();
    await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => undefined);
  } catch {
    // Ignore when storage root unavailable
  }
  emitOfflineChange();
}

export async function purgeRevokedSubjectOfflineData(activeCommunityIds: string[]): Promise<void> {
  const activeSet = new Set(activeCommunityIds);
  const items = await listOfflineResources();
  for (const item of items) {
    if (item.communityId && !activeSet.has(item.communityId)) {
      await removeOfflineResource(item.id);
    }
  }
}

export async function ensureAccountCacheIsolation(userId: string): Promise<void> {
  const db = await getDb();
  const prev = await db.getFirstAsync<{ json_value: string }>(
    'SELECT json_value FROM kv_cache WHERE cache_key = ?',
    ['active_user_id'],
  );
  if (prev && prev.json_value !== userId) {
    await clearAllOfflineUserData();
  }
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_cache (cache_key, json_value, updated_at) VALUES (?, ?, ?)',
    ['active_user_id', userId, new Date().toISOString()],
  );
}
