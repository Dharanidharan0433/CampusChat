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

vi.mock('expo-file-system', () => ({
  documentDirectory: 'file:///mock-docs/',
  cacheDirectory: 'file:///mock-cache/',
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

import { mobileFetch, uploadMobileFile } from './api';
import { getAccessToken, getCachedAccessTokenSync, getRefreshToken, setAuthTokens } from './authStorage';
import { resolveNotificationLinkRoute } from './notifications';
import {
  cacheSentAttachmentLocally,
  downloadResourceForOffline,
  getVerifiedOfflineResource,
  removeOfflineResource,
} from './offlineDb';
import { useMobileStore } from '../stores/useMobileStore';

describe('CampusChat Mobile Auth, Store & Offline Lifecycle (V6)', () => {
  beforeEach(() => {
    storeMap.clear();
    sqliteStore.clear();
    fileExistsMap.clear();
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

    const uploaded = await uploadMobileFile({
      uri: 'content://media/external/images/media/42',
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
});
