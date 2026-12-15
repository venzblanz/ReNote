import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';

const KEY_AUTH_TOKEN = 'renote_auth_token_v1';
const KEY_API_BASE_URL = 'renote_api_base_url_v1';
const KEY_VIEW_MODE = 'renote_view_mode_v1';

const DEFAULT_API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL ||
  (Constants.expoConfig?.extra?.defaultApiBaseUrl as string) ||
  'https://renote-efzp.onrender.com';

export function normalizeBaseUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_API_BASE_URL;
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export async function getAuthToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(KEY_AUTH_TOKEN);
  } catch {
    return null;
  }
}

export async function setAuthToken(token: string | null): Promise<void> {
  try {
    if (!token) {
      await SecureStore.deleteItemAsync(KEY_AUTH_TOKEN);
    } else {
      await SecureStore.setItemAsync(KEY_AUTH_TOKEN, token);
    }
  } catch {
    // ignore secure store errors in unsupported runtimes
  }
}

export async function getApiBaseUrl(): Promise<string> {
  if (!__DEV__) return DEFAULT_API_BASE_URL;
  if (process.env.EXPO_PUBLIC_API_URL) {
    return normalizeBaseUrl(process.env.EXPO_PUBLIC_API_URL);
  }
  try {
    const saved = await SecureStore.getItemAsync(KEY_API_BASE_URL);
    return normalizeBaseUrl(saved || DEFAULT_API_BASE_URL);
  } catch {
    return DEFAULT_API_BASE_URL;
  }
}

export async function setApiBaseUrl(url: string): Promise<string> {
  const clean = normalizeBaseUrl(url);
  try {
    await SecureStore.setItemAsync(KEY_API_BASE_URL, clean);
  } catch {
    // ignore
  }
  return clean;
}

export async function getSavedViewMode(): Promise<string> {
  try {
    return (await SecureStore.getItemAsync(KEY_VIEW_MODE)) || 'grid';
  } catch {
    return 'grid';
  }
}

export async function setSavedViewMode(mode: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY_VIEW_MODE, mode);
  } catch {
    // ignore
  }
}
