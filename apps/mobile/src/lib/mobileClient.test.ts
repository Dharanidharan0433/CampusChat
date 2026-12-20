import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudyResourceDTO } from '@mca/shared';

const storeMap = new Map<string, string>();
const sqliteStore = new Map<string, Record<string, unknown>>();
const fileExistsMap = new Map<string, { exists: boolean; size?: number }>();

vi.mock('react-native', () => ({
  Appearance: {
    getColorScheme: () => 'light',
    addChangeListener: () => ({ remove: () => {} }),
  },
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => storeMap.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, val: string) => {
    storeMap.set(key, val);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    storeMap.delete(key);
  }),
}));

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: { apiUrl: 'http://localhost:4000' },
    },
  },
}));

const previewMock = vi.fn(async () => {});
let uploadTaskHandler:
  | ((url: string, fileUri: string, options: Record<string, unknown>, cb?: (d: { totalBytesSent: number; totalBytesExpectedToSend: number }) => void) => Promise<{ status: number; body?: string }>)
  | null = null;

vi.mock('expo-file-system', () => ({
  File: class MockModernFile {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    preview = previewMock;
  },
}));

vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///mock-docs/',
  cacheDirectory: 'file:///mock-cache/',
  FileSystemUploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
  FileSystemSessionType: { BACKGROUND: 0, FOREGROUND: 1 },
  getInfoAsync: vi.fn(async (uri: string) => fileExistsMap.get(uri) ?? { exists: false }),
  makeDirectoryAsync: vi.fn(async (uri: string) => {
    fileExistsMap.set(uri, { exists: true });
  }),
  copyAsync: vi.fn(async ({ from, to }: { from: string; to: string }) => {
    const src = fileExistsMap.get(from);
    fileExistsMap.set(to, { exists: true, size: src?.size ?? 128 });
  }),
  deleteAsync: vi.fn(async (uri: string) => {
    fileExistsMap.delete(uri);
  }),
  createDownloadResumable: vi.fn((_url: string, targetUri: string) => ({
    downloadAsync: async () => {
      fileExistsMap.set(targetUri, { exists: true, size: 1024 });
      return { status: 200, uri: targetUri };
    },
    cancelAsync: async () => {},
  })),
  createUploadTask: vi.fn(
    (
      url: string,
      fileUri: string,
      options: Record<string, unknown>,
      cb?: (d: { totalBytesSent: number; totalBytesExpectedToSend: number }) => void,
    ) => ({
      uploadAsync: async () => {
        if (uploadTaskHandler) return uploadTaskHandler(url, fileUri, options, cb);
        cb?.({ totalBytesSent: 100, totalBytesExpectedToSend: 100 });
        return { status: 200, body: '{}' };
      },
      cancelAsync: async () => {},
    }),
  ),
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => {}),
}));

vi.mock('expo-notifications', () => ({
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => {}),
  getPermissionsAsync: vi.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: vi.fn(async () => ({ status: 'granted' })),
  getExpoPushTokenAsync: vi.fn(async () => ({ data: 'ExponentPushToken[mock]' })),
  getLastNotificationResponseAsync: vi.fn(async () => null),
  addNotificationResponseReceivedListener: vi.fn(() => ({ remove: () => {} })),
  AndroidImportance: { DEFAULT: 3 },
}));

vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: vi.fn(async () => ({
    execAsync: vi.fn(async () => {}),
    runAsync: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT OR REPLACE INTO offline_resources')) {
        sqliteStore.set(String(params[0]), {
          id: params[0],
          title: params[1],
          community_id: params[2],
          community_name: params[3],
          category: params[4],
          mime_type: params[5],
          local_uri: params[6],
          size_bytes: params[7],
          last_page: params[8],
          downloaded_at: params[9],
        });
      } else if (sql.includes('DELETE FROM offline_resources WHERE id')) {
        sqliteStore.delete(String(params[0]));
      }
    }),
    getFirstAsync: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM offline_resources')) {
        return sqliteStore.get(String(params[0])) ?? null;
      }
      return null;
    }),
    getAllAsync: vi.fn(async () => Array.from(sqliteStore.values())),
  })),
}));

import {
  getLastUploadDiagnostics,
  mobileFetch,
  MobileApiError,
  uploadMobileFile,
} from './api';
import { getAccessToken, getCachedAccessTokenSync, getRefreshToken, setAuthTokens } from './authStorage';
import { resolveNotificationLinkRoute } from './notifications';
import {
  cacheSentAttachmentLocally,
  downloadResourceForOffline,
  getVerifiedOfflineResource,
  openOfflineFileRecord,
  removeOfflineResource,
} from './offlineDb';
import { useMobileStore } from '../stores/useMobileStore';

describe('CampusChat Mobile Auth, Store & Offline Lifecycle (V6)', () => {
  beforeEach(() => {
    storeMap.clear();
    sqliteStore.clear();
    fileExistsMap.clear();
    uploadTaskHandler = null;
    previewMock.mockClear();
    vi.restoreAllMocks();
  });

  it('rotates Bearer JWT tokens transparently on 401 and retries once', async () => {
    await setAuthTokens({
      accessToken: 'expired-access-token',
      refreshToken: 'initial-refresh-token',
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Token expired' } }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: 'fresh-access-token',
            refreshToken: 'rotated-refresh-token',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: { id: 'u1', displayName: 'Aarav' } }), { status: 200 }),
      );

    vi.stubGlobal('fetch', fetchMock);

    const res = await mobileFetch<{ user: { id: string; displayName: string } }>('/api/v1/auth/me');
    expect(res.user.displayName).toBe('Aarav');
    expect(await getAccessToken()).toBe('fresh-access-token');
    expect(await getRefreshToken()).toBe('rotated-refresh-token');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const refreshInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const headers = refreshInit.headers as Record<string, string>;
    expect(headers['X-Auth-Mode']).toBe('bearer');
  });

  it('manages theme, presence, and typing state in useMobileStore', () => {
    const store = useMobileStore.getState();
    expect(store.theme).toBe('light');
    store.toggleTheme();
    expect(useMobileStore.getState().theme).toBe('dark');

    store.setUserPresence('u2', true);
    expect(useMobileStore.getState().onlineUsers.u2).toBe(true);

    store.setTyping('conv1', 'u2', 'Priya', true);
    expect(useMobileStore.getState().typingByConv.conv1).toHaveLength(1);
    store.setTyping('conv1', 'u2', 'Priya', false);
    expect(useMobileStore.getState().typingByConv.conv1).toHaveLength(0);
  });

  it('V6-DEF-01 mobile regression: stores and removes offline resources keyed strictly by attachment.id', async () => {
    await setAuthTokens({ accessToken: 'tok-1', refreshToken: 'ref-1' });
    const resource: StudyResourceDTO = {
      id: 'res-999',
      title: 'Organic Notes',
      description: null,
      category: 'NOTES',
      courseCode: null,
      communityId: 'comm-1',
      communityName: 'Chemistry',
      unitId: null,
      unitTitle: null,
      versionNumber: 1,
      parentResourceId: null,
      moderationStatus: 'APPROVED',
      isOfficial: false,
      isOutdated: false,
      helpfulCount: 0,
      feedbackCount: 0,
      downloadCount: 0,
      hasMarkedHelpful: false,
      isBookmarked: false,
      lastPage: 1,
      totalPages: 1,
      attachment: {
        id: 'att-777',
        url: '/api/v1/uploads/notes.pdf',
        originalName: 'notes.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
      },
      uploader: {
        id: 'u1',
        username: 'u1',
        displayName: 'User One',
        avatarUrl: null,
        academicRole: 'STUDENT',
        institution: null,
        department: null,
        graduationYear: null,
        bio: null,
        lastSeenAt: null,
      },
      createdAt: new Date().toISOString(),
    };

    const rec = await downloadResourceForOffline(resource);
    expect(rec.id).toBe('att-777');
    expect(await getVerifiedOfflineResource('att-777')).not.toBeNull();
    expect(await getVerifiedOfflineResource('res-999')).toBeNull();

    await removeOfflineResource('att-777');
    expect(await getVerifiedOfflineResource('att-777')).toBeNull();
  });

  it('V8 mobile regression: caches access token synchronously, supports System/Light/Dark themes, and resolves push notification routes', async () => {
    await setAuthTokens({ accessToken: 'sync-tok', refreshToken: 'sync-ref' });
    expect(getCachedAccessTokenSync()).toBe('sync-tok');

    useMobileStore.getState().setThemeMode('dark');
    expect(useMobileStore.getState().theme).toBe('dark');
    expect(useMobileStore.getState().darkMode).toBe(true);

    useMobileStore.getState().setThemeMode('system');
    expect(useMobileStore.getState().themeMode).toBe('system');

    expect(resolveNotificationLinkRoute('/chat/abc-123')).toBe('/chat/abc-123');
    expect(resolveNotificationLinkRoute('/subjects/sub-456')).toBe('/subject/sub-456');
    expect(resolveNotificationLinkRoute('/messages?conv=xyz')).toBe('/chat/xyz');
    expect(resolveNotificationLinkRoute('/library')).toBe('/(tabs)/library');
  });

  it('V10 mobile regression: uploadMobileFile reads actual blob bytes before /presign and cacheSentAttachmentLocally caches sender file', async () => {
    await setAuthTokens({ accessToken: 'v10-tok', refreshToken: 'v10-ref' });
    const actualBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]); // 12 bytes
    const actualBlob = new Blob([actualBytes], { type: 'image/png' });

    const presignSizes: number[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('file:///mock-cache/')) {
        return { ok: true, blob: async () => actualBlob } as unknown as Response;
      }
      if (url.endsWith('/api/v1/uploads/presign')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { sizeBytes: number };
        presignSizes.push(body.sizeBytes);
        return new Response(
          JSON.stringify({
            attachment: {
              id: 'att-v10-1',
              url: '/api/v1/uploads/files/k',
              originalName: 'avatar.png',
              mimeType: 'image/png',
              sizeBytes: body.sizeBytes,
            },
            uploadUrl: '/api/v1/uploads/local/k',
            driver: 'local',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    class MockXHR {
      upload: { onprogress?: (evt: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      onabort: (() => void) | null = null;
      status = 200;
      responseText = '{}';
      timeout = 0;
      open() {}
      setRequestHeader() {}
      abort() {}
      send(body: Blob) {
        expect(body.size).toBe(12);
        this.onload?.();
      }
    }
    vi.stubGlobal('XMLHttpRequest', MockXHR);

    // Force blob fallback when fileExistsMap has no local size entry so MockXHR verifies blob byte size
    uploadTaskHandler = null;
    const uploaded = await uploadMobileFile({
      uri: 'file:///mock-cache/blob-avatar.png',
      fileName: 'avatar.png',
      mimeType: 'image/png',
      sizeBytes: 50_000, // stale fallback must be overridden by actual 12-byte blob
    });
    expect(presignSizes).toEqual([12]);
    expect(uploaded.sizeBytes).toBe(12);

    // Cache sender's local sent file and verify Open -> fallback to Download when file deleted
    fileExistsMap.set('file:///mock-cache/sent-doc.pdf', { exists: true, size: 2048 });
    const cached = await cacheSentAttachmentLocally({
      id: 'att-v10-doc',
      title: 'Notes.pdf',
      sourceUri: 'file:///mock-cache/sent-doc.pdf',
      originalName: 'Notes.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    });
    expect(cached).not.toBeNull();
    expect(await getVerifiedOfflineResource('att-v10-doc')).not.toBeNull();

    fileExistsMap.delete(cached!.localUri);
    expect(await getVerifiedOfflineResource('att-v10-doc')).toBeNull();
  });

  it('V11 mobile regression: expires stale typing after TTL, ignores out-of-order typing events, and clears on background/logout', async () => {
    vi.useFakeTimers();
    const store = useMobileStore.getState();
    store.clearAllTyping();

    // Out-of-order delayed typing:start must be ignored once a newer stop/message event ran
    store.setTyping('c1', 'u-peer', 'Priya', true, 2000);
    expect(useMobileStore.getState().typingByConv.c1).toHaveLength(1);

    store.setTyping('c1', 'u-peer', 'Priya', false, 2500);
    expect(useMobileStore.getState().typingByConv.c1).toHaveLength(0);

    // Delayed older typing:start packet arrives late (at=2200 < 2500) -> must stay cleared!
    store.setTyping('c1', 'u-peer', 'Priya', true, 2200);
    expect(useMobileStore.getState().typingByConv.c1).toHaveLength(0);

    // Active typing expires automatically after 3.2s TTL if stop packet drops
    store.setTyping('c1', 'u-peer', 'Priya', true, 3000);
    expect(useMobileStore.getState().typingByConv.c1).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3300);
    expect(useMobileStore.getState().typingByConv.c1).toHaveLength(0);

    vi.useRealTimers();
  });

  it('V12 mobile regression: uses native createUploadTask BINARY_CONTENT without blob, retries direct S3 before relay, retries wake-up 503 finalize, and opens cached files natively', async () => {
    await setAuthTokens({ accessToken: 'v12-tok', refreshToken: 'v12-ref' });

    // 1. Native content:// URI copy -> exact disk size -> native createUploadTask BINARY_CONTENT (zero fetch(file).blob!)
    fileExistsMap.set('content://media/external/file/99', { exists: true, size: 4096 });
    let s3Attempts = 0;
    let relayHits = 0;
    let finalizeAttempts = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('file://')) {
        throw new Error('Must NOT fetch file:// into JS blob when native stat + createUploadTask are available');
      }
      if (url.endsWith('/api/v1/uploads/presign')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { sizeBytes: number; mimeType: string };
        expect(body.sizeBytes).toBe(4096);
        expect(body.mimeType).toBe('application/pdf');
        return new Response(
          JSON.stringify({
            attachment: {
              id: 'att-v12-pdf',
              url: '/api/v1/uploads/files/k-pdf',
              originalName: 'Operating_Systems_Unit_2.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 4096,
              sha256Hash: null,
            },
            uploadUrl: 'https://s3.mock.local/presigned-put-1',
            driver: 's3',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/uploads/relay/')) {
        relayHits += 1;
        return new Response('{}', { status: 200 });
      }
      if (url.endsWith('/api/v1/uploads/att-v12-pdf/finalize')) {
        finalizeAttempts += 1;
        if (finalizeAttempts === 1) {
          return new Response(JSON.stringify({ error: { message: 'Service Unavailable' } }), { status: 503 });
        }
        return new Response(
          JSON.stringify({
            attachment: {
              id: 'att-v12-pdf',
              url: '/api/v1/uploads/files/k-pdf',
              originalName: 'Operating_Systems_Unit_2.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 4096,
              sha256Hash: 'abc123',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    uploadTaskHandler = async (url, _fileUri, options, cb) => {
      expect(options.httpMethod).toBe('PUT');
      expect(options.uploadType).toBe(0);
      expect((options.headers as Record<string, string>)['Content-Type']).toBe('application/pdf');
      expect((options.headers as Record<string, string>).Authorization).toBeUndefined();
      s3Attempts += 1;
      if (s3Attempts === 1 && url.includes('presigned-put-1')) {
        return { status: 503, body: '' }; // 1st S3 attempt transient -> bounded retry directly on S3!
      }
      cb?.({ totalBytesSent: 4096, totalBytesExpectedToSend: 4096 });
      return { status: 200, body: '' };
    };

    const uploaded = await uploadMobileFile({
      uri: 'content://media/external/file/99',
      fileName: 'Operating_Systems_Unit_2.pdf',
      mimeType: 'application/octet-stream',
    });

    expect(uploaded.id).toBe('att-v12-pdf');
    expect(uploaded.sizeBytes).toBe(4096);
    expect(s3Attempts).toBe(2);
    expect(relayHits).toBe(0); // Direct S3 retry succeeded without routing bytes through Render!
    expect(finalizeAttempts).toBe(2); // Idempotent /finalize retried cleanly on 503!

    const diag = getLastUploadDiagnostics();
    expect(diag).not.toBeNull();
    expect(diag?.usedNativeStream).toBe(true);
    expect(diag?.usedRelay).toBe(false);
    expect(diag?.outcome).toBe('success');
    expect(diag?.timings.totalMs).toBeGreaterThanOrEqual(0);

    // 2. Unsupported file rejected upfront cleanly
    await expect(
      uploadMobileFile({
        uri: 'file:///mock-cache/bad.exe',
        fileName: 'bad.exe',
        mimeType: 'application/x-msdownload',
        sizeBytes: 100,
      }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });

    // 3. Sender local cache + native preview opening + missing local file fallback code
    fileExistsMap.set('file:///mock-cache/local-notes.pdf', { exists: true, size: 4096 });
    const cached = await cacheSentAttachmentLocally({
      id: 'att-v12-pdf',
      title: 'Operating_Systems_Unit_2.pdf',
      sourceUri: 'file:///mock-cache/local-notes.pdf',
      originalName: 'Operating_Systems_Unit_2.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4096,
    });
    expect(cached).not.toBeNull();
    await openOfflineFileRecord(cached!);
    expect(previewMock).toHaveBeenCalledTimes(1);

    fileExistsMap.delete(cached!.localUri);
    await expect(openOfflineFileRecord(cached!)).rejects.toMatchObject({
      code: 'LOCAL_FILE_MISSING',
    });
  });

  it('V12 mobile regression: classifies expired S3 upload URL and refreshes presign once', async () => {
    await setAuthTokens({ accessToken: 'v12-tok-2', refreshToken: 'v12-ref-2' });
    fileExistsMap.set('file:///mock-cache/slides.pptx', { exists: true, size: 2048 });
    let presignCount = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/api/v1/uploads/presign')) {
        presignCount += 1;
        return new Response(
          JSON.stringify({
            attachment: {
              id: `att-s3-${presignCount}`,
              url: `/api/v1/uploads/files/k-${presignCount}`,
              originalName: 'slides.pptx',
              mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              sizeBytes: 2048,
            },
            uploadUrl: `https://s3.mock.local/put-${presignCount}`,
            driver: 's3',
          }),
          { status: 201 },
        );
      }
      if (url.endsWith('/finalize')) {
        return new Response(
          JSON.stringify({
            attachment: {
              id: `att-s3-${presignCount}`,
              url: `/api/v1/uploads/files/k-${presignCount}`,
              originalName: 'slides.pptx',
              mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              sizeBytes: 2048,
              sha256Hash: 'pptx-hash',
            },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    uploadTaskHandler = async (url) => {
      if (url.endsWith('/put-1')) {
        return {
          status: 403,
          body: '<Error><Code>RequestExpired</Code><Message>Request has expired</Message></Error>',
        };
      }
      return { status: 200, body: '' };
    };

    const res = await uploadMobileFile({
      uri: 'file:///mock-cache/slides.pptx',
      fileName: 'slides.pptx',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    expect(presignCount).toBe(2);
    expect(res.id).toBe('att-s3-2');
    expect(res.sizeBytes).toBe(2048);
    const badFileCheck = new MobileApiError('bad', 400, 'UNSUPPORTED_FILE_TYPE');
    expect(badFileCheck.code).toBe('UNSUPPORTED_FILE_TYPE');
  });
});
