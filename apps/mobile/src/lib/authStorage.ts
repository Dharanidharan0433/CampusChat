import * as SecureStore from 'expo-secure-store';

const ACCESS_TOKEN_KEY = 'campuschat_access_token';
const REFRESH_TOKEN_KEY = 'campuschat_refresh_token';

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

let cachedAccessToken: string | null = null;
let cachedRefreshToken: string | null = null;
let accessLoaded = false;
let refreshLoaded = false;

export function getCachedAccessTokenSync(): string | null {
  return cachedAccessToken;
}

export async function getAccessToken(): Promise<string | null> {
  if (accessLoaded) return cachedAccessToken;
  cachedAccessToken = await SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  accessLoaded = true;
  return cachedAccessToken;
}

export async function getRefreshToken(): Promise<string | null> {
  if (refreshLoaded) return cachedRefreshToken;
  cachedRefreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
  refreshLoaded = true;
  return cachedRefreshToken;
}

export async function setAuthTokens(tokens: StoredTokens): Promise<void> {
  cachedAccessToken = tokens.accessToken;
  cachedRefreshToken = tokens.refreshToken;
  accessLoaded = true;
  refreshLoaded = true;
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, tokens.accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, tokens.refreshToken),
  ]);
}

export async function clearAuthTokens(): Promise<void> {
  cachedAccessToken = null;
  cachedRefreshToken = null;
  accessLoaded = true;
  refreshLoaded = true;
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY).catch(() => undefined),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => undefined),
  ]);
}
