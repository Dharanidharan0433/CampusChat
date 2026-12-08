import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@mca/shared';
import { API_URL, rotateMobileTokens } from './api';
import { getAccessToken } from './authStorage';

let socketInstance: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
let connectedUserId: string | null = null;

export async function connectMobileSocket(
  userId?: string,
): Promise<Socket<ServerToClientEvents, ClientToServerEvents> | null> {
  if (socketInstance && userId && connectedUserId && connectedUserId !== userId) {
    socketInstance.disconnect();
    socketInstance = null;
    connectedUserId = null;
  }

  if (socketInstance?.connected) return socketInstance;

  let token = await getAccessToken();
  if (!token) {
    token = await rotateMobileTokens();
  }
  if (!token) return null;

  if (userId) connectedUserId = userId;

  if (!socketInstance) {
    socketInstance = io(API_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      autoConnect: true,
    });
  } else {
    socketInstance.auth = { token };
    socketInstance.connect();
  }

  return socketInstance;
}

export function getMobileSocket(): Socket<ServerToClientEvents, ClientToServerEvents> | null {
  return socketInstance;
}

export function disconnectMobileSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
  connectedUserId = null;
}
