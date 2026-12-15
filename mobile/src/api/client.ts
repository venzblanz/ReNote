import { Platform } from 'react-native';
import { getApiBaseUrl, getAuthToken } from '../storage/secure';
import {
  CatalogResultItem,
  CatalogSearchResponse,
  ImportJob,
  MediaType,
  NotificationItem,
  PendingMutation,
  PublicProfileData,
  SharedFolderData,
  WatchLink,
} from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: any;
    auth?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const { method = 'GET', body, auth = true, timeoutMs = 45000 } = options;
  const baseUrl = await getApiBaseUrl();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth) {
    const token = await getAuthToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = {};
    }
    if (!res.ok) {
      throw new ApiError(json.error || `Request failed (${res.status})`, res.status);
    }
    return json as T;
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    if (err?.name === 'AbortError') {
      throw new ApiError('Server took too long to respond (it may still be waking up).', 0);
    }
    throw new ApiError('Cannot reach cloud server. Working offline on local SQLite.', 0);
  } finally {
    clearTimeout(timer);
  }
}

export const mobileApi = {
  health: () => request<{ status: string; version: string; server_time: string }>('/api/v1/health/', { auth: false, timeoutMs: 25000 }),

  login: (username: string, password: string) =>
    request<any>('/api/v1/auth/login/', {
      method: 'POST',
      auth: false,
      body: {
        username,
        password,
        platform: Platform.OS,
        device_name: `${Platform.OS === 'ios' ? 'iPhone / iPad' : 'Android'} App`,
      },
    }),

  register: (username: string, email: string, password: string) =>
    request<any>('/api/v1/auth/register/', {
      method: 'POST',
      auth: false,
      body: {
        username,
        email,
        password,
        platform: Platform.OS,
        device_name: `${Platform.OS === 'ios' ? 'iPhone / iPad' : 'Android'} App`,
      },
    }),

  logout: () => request('/api/v1/auth/logout/', { method: 'POST', timeoutMs: 10000 }),

  passwordReset: (username: string) =>
    request<{ success: boolean; message: string }>('/api/v1/auth/password-reset/', {
      method: 'POST',
      auth: false,
      body: { username },
    }),

  sync: (lastSyncedAt: string | null, mutations: PendingMutation[]) =>
    request<any>('/api/v1/sync/', {
      method: 'POST',
      body: {
        last_synced_at: lastSyncedAt,
        mutations,
      },
      timeoutMs: 55000,
    }),

  searchCatalog: (params: { q: string; type: MediaType; genre?: string; page?: number }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    qs.set('type', params.type);
    if (params.genre && params.genre !== 'all') qs.set('genre', params.genre);
    qs.set('page', String(params.page || 1));
    return request<CatalogSearchResponse>(`/api/v1/catalog/search/?${qs.toString()}`, { timeoutMs: 30000 });
  },

  getSuggestions: (isSecret = false, limit = 12) =>
    request<{ suggestions: CatalogResultItem[]; reason?: string }>(
      `/api/v1/catalog/suggestions/?secret=${isSecret ? '1' : '0'}&limit=${limit}`,
      { timeoutMs: 30000 }
    ),

  getWatchLinks: (mediaId: number) =>
    request<{ media: any; watch_links: WatchLink[] }>(`/api/v1/catalog/watch-links/${mediaId}/`, { timeoutMs: 15000 }),

  saveFromCatalog: (item: CatalogResultItem, isSecret = false) =>
    request<{ created: boolean; media: any; log: any }>('/api/v1/catalog/save/', {
      method: 'POST',
      body: { ...item, is_secret: isSecret },
    }),

  incognitoAction: (action: 'setup_pin' | 'verify_pin' | 'lock' | 'change_pin' | 'remove_pin', pin = '', newPin = '') =>
    request<{ unlocked: boolean; has_pin: boolean }>('/api/v1/incognito/', {
      method: 'POST',
      body: { action, pin, new_pin: newPin },
    }),

  getNotifications: () =>
    request<{ items: NotificationItem[] }>('/api/v1/notifications/', { timeoutMs: 15000 }),

  getImportJobs: () =>
    request<{ jobs: ImportJob[] }>('/api/v1/imports/jobs/', { timeoutMs: 15000 }),

  getImportJobDetail: (jobId: number) =>
    request<{ job: ImportJob }>(`/api/v1/imports/jobs/${jobId}/`, { timeoutMs: 15000 }),

  startImport: (params: { source: string; media_type: MediaType; text: string; is_secret?: boolean }) =>
    request<{ job: ImportJob }>('/api/v1/imports/start/', {
      method: 'POST',
      body: params,
    }),

  startFolderImport: (
    folderId: number,
    params: { media_type: MediaType; text: string; format?: string; skip_if_in_other_folder?: boolean }
  ) =>
    request<{ job: ImportJob }>(`/api/v1/folders/${folderId}/import/`, {
      method: 'POST',
      body: params,
    }),

  cancelImportJob: (jobId: number) =>
    request<{ job: ImportJob }>(`/api/v1/imports/jobs/${jobId}/cancel/`, { method: 'POST' }),

  undoImportJob: (jobId: number) =>
    request<{ removed: number; job: ImportJob }>(`/api/v1/imports/jobs/${jobId}/undo/`, { method: 'POST' }),

  deactivateAccount: (current_password: string) =>
    request<{ success: boolean }>('/api/v1/account/deactivate/', {
      method: 'POST',
      body: { current_password },
    }),

  deleteAccount: (current_password: string, confirm_delete: string) =>
    request<{ success: boolean }>('/api/v1/account/delete/', {
      method: 'POST',
      body: { current_password, confirm_delete },
    }),

  getPublicProfile: (username: string) =>
    request<PublicProfileData>(`/api/v1/public/profile/${encodeURIComponent(username)}/`, { auth: false }),

  getPublicSharedFolder: (token: string) =>
    request<SharedFolderData>(`/api/v1/public/folder/${encodeURIComponent(token)}/`, { auth: false }),
};
