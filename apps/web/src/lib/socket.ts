import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@mca/shared';

const WS_BASE = (import.meta.env.VITE_WS_URL as string | undefined)?.replace(/\/$/, '') || undefined;

let socketInstance: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
let connectedUserId: string | null = null;

export function connectSocket(userId?: string): Socket<ServerToClientEvents, ClientToServerEvents> {
  if (socketInstance && userId && connectedUserId && connectedUserId !== userId) {
    socketInstance.disconnect();
    socketInstance = null;
    connectedUserId = null;
  }

  if (socketInstance) {
    if (!socketInstance.connected) {
      socketInstance.connect();
    }
    if (userId) connectedUserId = userId;
    return socketInstance;
  }

  connectedUserId = userId ?? null;
  socketInstance = io(WS_BASE, {
    withCredentials: true,
    transports: ['websocket', 'polling'],
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
  });

  return socketInstance;
}

export function getSocket(): Socket<ServerToClientEvents, ClientToServerEvents> | null {
  return socketInstance;
}

export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
  connectedUserId = null;
}
