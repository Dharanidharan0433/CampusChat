const CHANNEL_NAME = 'campuschat_auth_sync';
const STORAGE_KEY = 'mca_auth_sync_event';

export interface AuthSyncPayload {
  userId: string | null;
  ts: number;
}

export function broadcastAuthChange(userId: string | null): void {
  if (typeof window === 'undefined') return;
  const payload: AuthSyncPayload = { userId, ts: Date.now() };
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(CHANNEL_NAME);
      channel.postMessage(payload);
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts.
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function subscribeAuthChange(onChange: (payload: AuthSyncPayload) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;

  let channel: BroadcastChannel | null = null;
  if ('BroadcastChannel' in window) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<AuthSyncPayload>) => {
        if (event.data && typeof event.data.ts === 'number') {
          onChange(event.data);
        }
      };
    } catch {
      channel = null;
    }
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as AuthSyncPayload;
      if (parsed && typeof parsed.ts === 'number') {
        onChange(parsed);
      }
    } catch {
      // Ignore malformed storage events.
    }
  };

  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener('storage', handleStorage);
    if (channel) {
      channel.close();
    }
  };
}
