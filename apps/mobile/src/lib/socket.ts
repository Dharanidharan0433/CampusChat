import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@mca/shared';
import { API_URL } from './api';
import { getAccessToken, getCachedAccessTokenSync } from './authStorage';

export type MobileSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: MobileSocket | null = null;
let socketUserId: string | null = null;

export async function connectMobileSocket(userId?: string | null): Promise<MobileSocket | null> {
  const token = await getAccessToken();
  if (!token) return null;

  if (socket) {
    if (userId && socketUserId && userId !== socketUserId) {
      socket.disconnect();
      socket = null;
    } else {
      if (!socket.connected) socket.connect();
      return socket;
    }
  }

  socketUserId = userId ?? null;
  socket = io(API_URL, {
    // Dynamic auth callback ensures every reconnect sends the latest rotated Bearer token
    auth: (cb) => {
      const syncToken = getCachedAccessTokenSync();
      if (syncToken) {
        cb({ token: syncToken });
        return;
      }
      void getAccessToken().then((t) => cb({ token: t ?? '' }));
    },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 800,
    reconnectionDelayMax: 6000,
  });

  return socket;
}

export function getMobileSocket(): MobileSocket | null {
  return socket;
}

export function disconnectMobileSocket(): void {
  socket?.disconnect();
  socket = null;
  socketUserId = null;
}
