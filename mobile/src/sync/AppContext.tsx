import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import { ApiError, mobileApi } from '../api/client';
import {
  applyDeltaSyncPayload,
  clearAllLocalData,
  deleteFolderItemByPairLocal,
  deleteFolderLocal,
  deleteLogLocal,
  enqueueMutation,
  getPendingCount,
  getPendingMutations,
  initDatabase,
  loadLocalSnapshot,
  removePendingMutations,
  setKV,
  upsertFolderItemLocal,
  upsertFolderLocal,
  upsertLogLocal,
  upsertMediaLocal,
} from '../db/database';
import {
  getApiBaseUrl,
  getAuthToken,
  getSavedViewMode,
  setApiBaseUrl as saveApiBaseUrl,
  setAuthToken,
  setSavedViewMode,
} from '../storage/secure';
import {
  CatalogResultItem,
  FolderItem,
  FolderVisibility,
  HydratedLog,
  LibraryFolder,
  LibraryLog,
  MediaItem,
  NotificationItem,
  PendingMutation,
  Profile,
  SyncStatus,
  User,
  UserSettings,
  ViewMode,
} from '../types';

export interface ToastState {
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface AppContextValue {
  booted: boolean;
  isAuthenticated: boolean;
  apiBaseUrl: string;
  updateApiBaseUrl: (url: string) => Promise<void>;
  user: User | null;
  profile: Profile | null;
  settings: UserSettings | null;
  incognitoUnlocked: boolean;
  syncStatus: SyncStatus;
  lastSyncedAt: string | null;
  pendingCount: number;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;

  // Hydrated lists filtered for the active dimension (normal vs incognito)
  logs: HydratedLog[];
  folders: LibraryFolder[];
  folderItems: FolderItem[];
  getFolderLogs: (folderId: number) => HydratedLog[];
  getLogFolderIds: (logId: number) => number[];
  isNewItem: (dateAdded: string | null) => boolean;

  // Auth actions
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;

  // Sync
  syncNow: (opts?: { forceFull?: boolean; silent?: boolean }) => Promise<boolean>;

  // Local-first instant mutations (0 ms SQLite + background sync)
  addCatalogItem: (item: CatalogResultItem, status?: string) => Promise<HydratedLog>;
  updateLog: (logId: number, patch: Partial<LibraryLog>) => Promise<void>;
  deleteLog: (logId: number) => Promise<void>;
  createFolder: (name: string, description?: string, visibility?: FolderVisibility) => Promise<LibraryFolder>;
  updateFolder: (folderId: number, patch: Partial<LibraryFolder>) => Promise<void>;
  deleteFolder: (folderId: number) => Promise<void>;
  addToFolder: (folderId: number, logId: number) => Promise<void>;
  removeFromFolder: (folderId: number, logId: number) => Promise<void>;
  updateProfile: (patch: Partial<Profile>) => Promise<void>;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;

  // Incognito PIN
  setupIncognitoPin: (pin: string) => Promise<void>;
  unlockIncognito: (pin: string) => Promise<void>;
  lockIncognito: () => Promise<void>;
  changeIncognitoPin: (currentPin: string, newPin: string) => Promise<void>;
  removeIncognitoPin: (currentPin: string) => Promise<void>;

  // Global overlays
  pickerOpen: boolean;
  setPickerOpen: (open: boolean) => void;
  incognitoModalOpen: boolean;
  setIncognitoModalOpen: (open: boolean) => void;
  notifications: NotificationItem[];
  refreshNotifications: () => Promise<void>;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

type ToastListener = (t: ToastState | null) => void;
const toastListeners = new Set<ToastListener>();
let currentToastState: ToastState | null = null;
let globalToastTimer: ReturnType<typeof setTimeout> | null = null;

function emitToast(message: string, tone: 'info' | 'success' | 'error' = 'info') {
  currentToastState = { message, tone };
  toastListeners.forEach((fn) => fn(currentToastState));
  if (globalToastTimer) clearTimeout(globalToastTimer);
  globalToastTimer = setTimeout(() => {
    currentToastState = null;
    toastListeners.forEach((fn) => fn(null));
  }, 3200);
}

export function subscribeToast(listener: ToastListener): () => void {
  toastListeners.add(listener);
  listener(currentToastState);
  return () => {
    toastListeners.delete(listener);
  };
}

let tempIdCounter = -1;
function nextTempId(): number {
  tempIdCounter -= 1;
  return tempIdCounter - Math.floor(Math.random() * 1000);
}

function makeMutId(): string {
  return `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function defaultStatusForType(mediaType: string): string {
  if (mediaType === 'manga' || mediaType === 'novel') return 'Plan To Read';
  if (mediaType === 'music') return 'Plan To Listen';
  return 'Plan To Watch';
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [booted, setBooted] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [apiBaseUrl, setApiBaseUrlState] = useState('https://renote-efzp.onrender.com');
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [rawLogs, setRawLogs] = useState<LibraryLog[]>([]);
  const [rawFolders, setRawFolders] = useState<LibraryFolder[]>([]);
  const [rawFolderItems, setRawFolderItems] = useState<FolderItem[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [incognitoUnlocked, setIncognitoUnlocked] = useState(false);
  const [viewMode, setViewModeState] = useState<ViewMode>('grid');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [incognitoModalOpen, setIncognitoModalOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const syncingRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedRef = useRef<string | null>(null);
  lastSyncedRef.current = lastSyncedAt;

  // Refs keep per-tap mutation callbacks stable and zero-latency
  const mediaListRef = useRef(mediaList);
  mediaListRef.current = mediaList;
  const rawLogsRef = useRef(rawLogs);
  rawLogsRef.current = rawLogs;
  const rawFoldersRef = useRef(rawFolders);
  rawFoldersRef.current = rawFolders;
  const rawFolderItemsRef = useRef(rawFolderItems);
  rawFolderItemsRef.current = rawFolderItems;
  const incognitoRef = useRef(incognitoUnlocked);
  incognitoRef.current = incognitoUnlocked;

  const showToast = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    emitToast(message, tone);
  }, []);

  const hydrateFromSQLite = useCallback(async () => {
    const snap = await loadLocalSnapshot();
    setUser(snap.user);
    setProfile(snap.profile);
    setSettings(snap.settings);
    setMediaList(snap.media);
    setRawLogs(snap.logs);
    setRawFolders(snap.folders);
    setRawFolderItems(snap.folderItems);
    setLastSyncedAt(snap.lastSyncedAt);
    setPendingCount(snap.pendingCount);
  }, []);

  const syncNow = useCallback(
    async (opts: { forceFull?: boolean; silent?: boolean } = {}): Promise<boolean> => {
      if (syncingRef.current) return false;
      const token = await getAuthToken();
      if (!token) return false;

      syncingRef.current = true;
      setSyncStatus('syncing');

      // Only show 'waking' while waiting for the actual HTTP response (>4s = Render Free cold start)
      const wakeTimer = setTimeout(() => {
        if (syncingRef.current) setSyncStatus('waking');
      }, 4000);

      try {
        const pending = await getPendingMutations();
        const cursor = opts.forceFull ? null : lastSyncedRef.current;
        const resp = await mobileApi.sync(cursor, pending);
        clearTimeout(wakeTimer);
        setSyncStatus('syncing');

        // Remove processed mutations (ok, skipped_stale, or permanent non-lock server rejections)
        const results = Array.isArray(resp.mutation_results) ? resp.mutation_results : [];
        const doneIds = results
          .filter(
            (r: any) =>
              r &&
              (r.status === 'ok' ||
                r.status === 'skipped_stale' ||
                (r.status === 'error' && r.error !== 'Incognito mode locked'))
          )
          .map((r: any) => r.id)
          .filter(Boolean);
        await removePendingMutations(doneIds);

        await applyDeltaSyncPayload(resp);
        setIncognitoUnlocked(Boolean(resp.incognito_unlocked));
        await hydrateFromSQLite();
        setSyncStatus('idle');
        if (!opts.silent) {
          showToast('Synced with cloud', 'success');
        }
        return true;
      } catch (err: any) {
        if (err instanceof ApiError && err.status === 401) {
          await setAuthToken(null);
          await clearAllLocalData();
          setHasToken(false);
          setUser(null);
          setProfile(null);
          setSettings(null);
          setMediaList([]);
          setRawLogs([]);
          setRawFolders([]);
          setRawFolderItems([]);
          setIncognitoUnlocked(false);
          setSyncStatus('idle');
          if (!opts.silent) showToast('Session expired. Please sign in again.', 'error');
          return false;
        }
        setSyncStatus('offline');
        getPendingCount().then((c) => setPendingCount(c)).catch(() => {});
        if (!opts.silent) {
          const detail =
            err instanceof ApiError && err.status > 0
              ? `Sync error (${err.status}): ${err.message}`
              : err?.message || 'Unable to reach cloud server — saved locally.';
          showToast(detail, 'error');
        }
        return false;
      } finally {
        clearTimeout(wakeTimer);
        syncingRef.current = false;
      }
    },
    [hydrateFromSQLite, showToast]
  );

  const scheduleBackgroundSync = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      syncNow({ silent: true });
    }, 900);
  }, [syncNow]);

  // 0 ms Local-First Boot -> Instant SQLite load, then silent background cloud sync
  useEffect(() => {
    let mounted = true;
    (async () => {
      await initDatabase();
      const [token, baseUrl, savedVm] = await Promise.all([
        getAuthToken(),
        getApiBaseUrl(),
        getSavedViewMode(),
      ]);
      if (!mounted) return;
      setApiBaseUrlState(baseUrl);
      if (['grid', 'compact', 'list-img', 'list-text'].includes(savedVm)) {
        setViewModeState(savedVm as ViewMode);
      }
      if (token) {
        await hydrateFromSQLite();
        if (!mounted) return;
        setHasToken(true);
        setBooted(true);
        // Silent background wakeup + delta sync
        syncNow({ silent: true });
      } else {
        setHasToken(false);
        setBooted(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [hydrateFromSQLite, syncNow]);

  // Auto-sync when app returns to foreground, and auto-lock Incognito on background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'background') {
        if (incognitoUnlocked) {
          setIncognitoUnlocked(false);
          mobileApi.incognitoAction('lock').catch(() => {});
        }
      } else if (state === 'active' && hasToken) {
        syncNow({ silent: true });
      }
    });
    return () => sub.remove();
  }, [hasToken, incognitoUnlocked, syncNow]);

  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode);
    setSavedViewMode(mode);
  }, []);

  const updateApiBaseUrl = useCallback(async (url: string) => {
    const clean = await saveApiBaseUrl(url);
    setApiBaseUrlState(clean);
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      const resp = await mobileApi.login(username, password);
      await setAuthToken(resp.token);
      await setKV('user', resp.user);
      await setKV('profile', resp.profile);
      await setKV('settings', resp.settings);
      setUser(resp.user);
      setProfile(resp.profile);
      setSettings(resp.settings);
      setHasToken(true);
      setIncognitoUnlocked(false);
      // Pull initial library snapshot into local SQLite
      await syncNow({ forceFull: true, silent: true });
    },
    [syncNow]
  );

  const register = useCallback(
    async (username: string, email: string, password: string) => {
      const resp = await mobileApi.register(username, email, password);
      await setAuthToken(resp.token);
      await setKV('user', resp.user);
      await setKV('profile', resp.profile);
      await setKV('settings', resp.settings);
      setUser(resp.user);
      setProfile(resp.profile);
      setSettings(resp.settings);
      setHasToken(true);
      setIncognitoUnlocked(false);
      await syncNow({ forceFull: true, silent: true });
    },
    [syncNow]
  );

  const logout = useCallback(async () => {
    try {
      await mobileApi.logout();
    } catch {
      // Allow clean local sign-out even offline
    }
    await setAuthToken(null);
    await clearAllLocalData();
    setHasToken(false);
    setUser(null);
    setProfile(null);
    setSettings(null);
    setMediaList([]);
    setRawLogs([]);
    setRawFolders([]);
    setRawFolderItems([]);
    setLastSyncedAt(null);
    setPendingCount(0);
    setIncognitoUnlocked(false);
  }, []);

  // Hydrated media map
  const mediaById = useMemo(() => {
    const map = new Map<number, MediaItem>();
    for (const m of mediaList) map.set(m.id, m);
    return map;
  }, [mediaList]);

  // Dimension-isolated lists (Incognito vs Normal)
  const logs = useMemo<HydratedLog[]>(() => {
    const result: HydratedLog[] = [];
    for (const l of rawLogs) {
      if (l.is_deleted) continue;
      if (Boolean(l.is_secret) !== incognitoUnlocked) continue;
      const media = mediaById.get(l.media_id);
      if (media) result.push({ ...l, media });
    }
    return result;
  }, [rawLogs, mediaById, incognitoUnlocked]);

  const folders = useMemo<LibraryFolder[]>(() => {
    return rawFolders.filter(
      (f) => !f.is_deleted && Boolean(f.is_secret) === incognitoUnlocked
    );
  }, [rawFolders, incognitoUnlocked]);

  const folderItems = useMemo<FolderItem[]>(() => {
    const validFolders = new Set(folders.map((f) => f.id));
    const validLogs = new Set(logs.map((l) => l.id));
    return rawFolderItems.filter(
      (fi) => !fi.is_deleted && validFolders.has(fi.folder_id) && validLogs.has(fi.library_log_id)
    );
  }, [rawFolderItems, folders, logs]);

  const logsById = useMemo(() => {
    const map = new Map<number, HydratedLog>();
    for (const l of logs) map.set(l.id, l);
    return map;
  }, [logs]);

  const getFolderLogs = useCallback(
    (folderId: number): HydratedLog[] => {
      const out: HydratedLog[] = [];
      for (const fi of folderItems) {
        if (fi.folder_id === folderId) {
          const found = logsById.get(fi.library_log_id);
          if (found) out.push(found);
        }
      }
      return out;
    },
    [folderItems, logsById]
  );

  const getLogFolderIds = useCallback(
    (logId: number): number[] => {
      return folderItems.filter((fi) => fi.library_log_id === logId).map((fi) => fi.folder_id);
    },
    [folderItems]
  );

  const isNewItem = useCallback((dateAdded: string | null): boolean => {
    if (!dateAdded) return false;
    const ms = Date.now() - new Date(dateAdded).getTime();
    return ms >= 0 && ms <= 10 * 60 * 1000;
  }, []);

  // Local-first instant optimistic mutations (0ms memory update, background SQLite + sync)
  const addCatalogItem = useCallback(
    async (item: CatalogResultItem, status?: string): Promise<HydratedLog> => {
      const nowIso = new Date().toISOString();
      const existingMedia = mediaListRef.current.find(
        (m) => m.external_id === item.external_id && m.media_type === item.media_type
      );
      const mediaObj: MediaItem = existingMedia || {
        id: nextTempId(),
        external_id: item.external_id,
        media_type: item.media_type,
        media_title: item.media_title,
        media_description: item.media_description || '',
        media_image: item.media_image || '',
        media_release_date: item.media_release_date || null,
        media_rate: item.media_rate ?? null,
        genre: item.genre || [],
      };

      const existingLog = rawLogsRef.current.find((l) => l.media_id === mediaObj.id && !l.is_deleted);
      const logObj: LibraryLog = existingLog || {
        id: nextTempId(),
        media_id: mediaObj.id,
        personal_rate: null,
        status: status || defaultStatusForType(item.media_type),
        rewatch_count: 0,
        media_note: '',
        is_favorite: false,
        is_secret: incognitoRef.current,
        date_added: nowIso,
        updated_at: nowIso,
        is_deleted: false,
      };

      if (!existingMedia) {
        setMediaList((prev) => [mediaObj, ...prev]);
      }
      if (!existingLog) {
        setRawLogs((prev) => [logObj, ...prev]);
      }
      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      const mut: PendingMutation = {
        id: makeMutId(),
        op: 'upsert_log',
        updated_at: nowIso,
        payload: {
          client_log_id: logObj.id < 0 ? logObj.id : undefined,
          client_media_id: mediaObj.id < 0 ? mediaObj.id : undefined,
          log_id: logObj.id > 0 ? logObj.id : undefined,
          media_id: mediaObj.id > 0 ? mediaObj.id : undefined,
          external_id: mediaObj.external_id,
          media_type: mediaObj.media_type,
          media_title: mediaObj.media_title,
          media_description: mediaObj.media_description,
          media_image: mediaObj.media_image,
          media_release_date: mediaObj.media_release_date,
          media_rate: mediaObj.media_rate,
          genre: mediaObj.genre,
          status: logObj.status,
          is_secret: logObj.is_secret,
        },
      };
      Promise.all([upsertMediaLocal(mediaObj), upsertLogLocal(logObj), enqueueMutation(mut)]).catch(
        () => {}
      );
      return { ...logObj, media: mediaObj };
    },
    [scheduleBackgroundSync]
  );

  const updateLog = useCallback(
    async (logId: number, patch: Partial<LibraryLog>) => {
      const existing = rawLogsRef.current.find((l) => l.id === logId);
      if (!existing) return;
      const nowIso = new Date().toISOString();
      const updated: LibraryLog = { ...existing, ...patch, updated_at: nowIso };

      // 1. Update UI state synchronously (0 ms)
      setRawLogs((prev) => prev.map((l) => (l.id === logId ? updated : l)));

      const favName = updated.is_secret ? 'Secret Favorites' : 'Favorites';
      const favFolder =
        'is_favorite' in patch
          ? rawFoldersRef.current.find(
              (f) => f.name === favName && Boolean(f.is_secret) === Boolean(updated.is_secret) && !f.is_deleted
            )
          : undefined;
      const newFavItem: FolderItem | null =
        favFolder && updated.is_favorite
          ? {
              id: nextTempId(),
              folder_id: favFolder.id,
              library_log_id: updated.id,
              added_at: nowIso,
              updated_at: nowIso,
              is_deleted: false,
            }
          : null;

      if (favFolder) {
        if (updated.is_favorite && newFavItem) {
          setRawFolderItems((prev) => {
            const exists = prev.some(
              (fi) => fi.folder_id === favFolder.id && fi.library_log_id === updated.id && !fi.is_deleted
            );
            return exists ? prev : [...prev, newFavItem];
          });
        } else {
          setRawFolderItems((prev) =>
            prev.filter((fi) => !(fi.folder_id === favFolder.id && fi.library_log_id === updated.id))
          );
        }
      }

      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      // 2. Persist SQLite + queue asynchronously without blocking tap response
      const tasks: Promise<any>[] = [
        upsertLogLocal(updated),
        enqueueMutation({
          id: makeMutId(),
          op: 'upsert_log',
          updated_at: nowIso,
          payload: { log_id: logId, ...patch },
        }).then((cnt) => setPendingCount(cnt)),
      ];
      if (favFolder) {
        if (updated.is_favorite && newFavItem) {
          tasks.push(upsertFolderItemLocal(newFavItem));
        } else {
          tasks.push(deleteFolderItemByPairLocal(favFolder.id, updated.id));
        }
      }
      Promise.all(tasks).catch(() => {});
    },
    [scheduleBackgroundSync]
  );

  const deleteLog = useCallback(
    async (logId: number) => {
      const nowIso = new Date().toISOString();
      setRawLogs((prev) => prev.filter((l) => l.id !== logId));
      setRawFolderItems((prev) => prev.filter((fi) => fi.library_log_id !== logId));
      if (logId > 0) setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      const tasks: Promise<any>[] = [deleteLogLocal(logId)];
      if (logId > 0) {
        tasks.push(
          enqueueMutation({
            id: makeMutId(),
            op: 'delete_log',
            updated_at: nowIso,
            payload: { log_id: logId },
          })
        );
      }
      Promise.all(tasks).catch(() => {});
    },
    [scheduleBackgroundSync]
  );

  const createFolder = useCallback(
    async (name: string, description = '', visibility: FolderVisibility = 'private'): Promise<LibraryFolder> => {
      const nowIso = new Date().toISOString();
      const folder: LibraryFolder = {
        id: nextTempId(),
        name: name.trim(),
        description: description.trim(),
        visibility: incognitoRef.current ? 'private' : visibility,
        share_token: '',
        is_secret: incognitoRef.current,
        created_at: nowIso,
        updated_at: nowIso,
        is_deleted: false,
      };
      setRawFolders((prev) => [...prev, folder]);
      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      Promise.all([
        upsertFolderLocal(folder),
        enqueueMutation({
          id: makeMutId(),
          op: 'create_folder',
          updated_at: nowIso,
          payload: {
            client_folder_id: folder.id,
            name: folder.name,
            description: folder.description,
            visibility: folder.visibility,
            is_secret: folder.is_secret,
          },
        }),
      ]).catch(() => {});
      return folder;
    },
    [scheduleBackgroundSync]
  );

  const updateFolder = useCallback(
    async (folderId: number, patch: Partial<LibraryFolder>) => {
      const existing = rawFoldersRef.current.find((f) => f.id === folderId);
      if (!existing) return;
      const nowIso = new Date().toISOString();
      const updated: LibraryFolder = { ...existing, ...patch, updated_at: nowIso };
      setRawFolders((prev) => prev.map((f) => (f.id === folderId ? updated : f)));
      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      Promise.all([
        upsertFolderLocal(updated),
        enqueueMutation({
          id: makeMutId(),
          op: 'update_folder',
          updated_at: nowIso,
          payload: { folder_id: folderId, ...patch },
        }),
      ]).catch(() => {});
    },
    [scheduleBackgroundSync]
  );

  const deleteFolder = useCallback(
    async (folderId: number) => {
      const nowIso = new Date().toISOString();
      setRawFolders((prev) => prev.filter((f) => f.id !== folderId));
      setRawFolderItems((prev) => prev.filter((fi) => fi.folder_id !== folderId));
      if (folderId > 0) setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      const tasks: Promise<any>[] = [deleteFolderLocal(folderId)];
      if (folderId > 0) {
        tasks.push(
          enqueueMutation({
            id: makeMutId(),
            op: 'delete_folder',
            updated_at: nowIso,
            payload: { folder_id: folderId },
          })
        );
      }
      Promise.all(tasks).catch(() => {});
    },
    [scheduleBackgroundSync]
  );

  const addToFolder = useCallback(
    async (folderId: number, logId: number) => {
      const already = rawFolderItemsRef.current.some(
        (fi) => fi.folder_id === folderId && fi.library_log_id === logId && !fi.is_deleted
      );
      if (already) return;
      const nowIso = new Date().toISOString();
      const newItem: FolderItem = {
        id: nextTempId(),
        folder_id: folderId,
        library_log_id: logId,
        added_at: nowIso,
        updated_at: nowIso,
        is_deleted: false,
      };
      setRawFolderItems((prev) => [...prev, newItem]);
      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      Promise.all([
        upsertFolderItemLocal(newItem),
        enqueueMutation({
          id: makeMutId(),
          op: 'add_folder_item',
          updated_at: nowIso,
          payload: { folder_id: folderId, library_log_id: logId },
        }),
      ]).catch(() => {});
    },
    [scheduleBackgroundSync]
  );

  const removeFromFolder = useCallback(
    async (folderId: number, logId: number) => {
      const nowIso = new Date().toISOString();
      setRawFolderItems((prev) =>
        prev.filter((fi) => !(fi.folder_id === folderId && fi.library_log_id === logId))
      );
      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();

      Promise.all([
        deleteFolderItemByPairLocal(folderId, logId),
        enqueueMutation({
          id: makeMutId(),
          op: 'remove_folder_item',
          updated_at: nowIso,
          payload: { folder_id: folderId, library_log_id: logId },
        }),
      ]).catch(() => {});
    },
    [scheduleBackgroundSync]
  );

  const updateProfile = useCallback(
    async (patch: Partial<Profile>) => {
      if (!profile) return;
      const nowIso = new Date().toISOString();
      const updated = { ...profile, ...patch, updated_at: nowIso };
      await setKV('profile', updated);
      setProfile(updated);
      await enqueueMutation({
        id: makeMutId(),
        op: 'update_profile',
        updated_at: nowIso,
        payload: patch,
      });
      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();
    },
    [profile, scheduleBackgroundSync]
  );

  const updateSettings = useCallback(
    async (patch: Partial<UserSettings>) => {
      if (!settings) return;
      const nowIso = new Date().toISOString();
      const updated = { ...settings, ...patch, updated_at: nowIso };
      await setKV('settings', updated);
      setSettings(updated);
      await enqueueMutation({
        id: makeMutId(),
        op: 'update_settings',
        updated_at: nowIso,
        payload: patch,
      });
      setPendingCount((c) => c + 1);
      scheduleBackgroundSync();
    },
    [settings, scheduleBackgroundSync]
  );

  const setupIncognitoPin = useCallback(
    async (pin: string) => {
      const res = await mobileApi.incognitoAction('setup_pin', pin);
      setIncognitoUnlocked(Boolean(res.unlocked));
      if (settings) {
        const next = { ...settings, has_secret_pin: true, incognito_unlocked: Boolean(res.unlocked) };
        await setKV('settings', next);
        setSettings(next);
      }
      await syncNow({ forceFull: true, silent: true });
    },
    [settings, syncNow]
  );

  const unlockIncognito = useCallback(
    async (pin: string) => {
      const res = await mobileApi.incognitoAction('verify_pin', pin);
      setIncognitoUnlocked(Boolean(res.unlocked));
      await syncNow({ forceFull: true, silent: true });
    },
    [syncNow]
  );

  const lockIncognito = useCallback(async () => {
    setIncognitoUnlocked(false);
    try {
      await mobileApi.incognitoAction('lock');
    } catch {
      // local lock still holds immediately
    }
  }, []);

  const changeIncognitoPin = useCallback(async (currentPin: string, newPin: string) => {
    await mobileApi.incognitoAction('change_pin', currentPin, newPin);
  }, []);

  const removeIncognitoPin = useCallback(
    async (currentPin: string) => {
      await mobileApi.incognitoAction('remove_pin', currentPin);
      setIncognitoUnlocked(false);
      if (settings) {
        const next = { ...settings, has_secret_pin: false, incognito_unlocked: false };
        await setKV('settings', next);
        setSettings(next);
      }
    },
    [settings]
  );

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await mobileApi.getNotifications();
      setNotifications(res.items || []);
    } catch {
      // ignore offline
    }
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      booted,
      isAuthenticated: hasToken && Boolean(user),
      apiBaseUrl,
      updateApiBaseUrl,
      user,
      profile,
      settings,
      incognitoUnlocked,
      syncStatus,
      lastSyncedAt,
      pendingCount,
      viewMode,
      setViewMode,
      logs,
      folders,
      folderItems,
      getFolderLogs,
      getLogFolderIds,
      isNewItem,
      login,
      register,
      logout,
      syncNow,
      addCatalogItem,
      updateLog,
      deleteLog,
      createFolder,
      updateFolder,
      deleteFolder,
      addToFolder,
      removeFromFolder,
      updateProfile,
      updateSettings,
      setupIncognitoPin,
      unlockIncognito,
      lockIncognito,
      changeIncognitoPin,
      removeIncognitoPin,
      pickerOpen,
      setPickerOpen,
      incognitoModalOpen,
      setIncognitoModalOpen,
      notifications,
      refreshNotifications,
      showToast,
    }),
    [
      booted,
      hasToken,
      apiBaseUrl,
      updateApiBaseUrl,
      user,
      profile,
      settings,
      incognitoUnlocked,
      syncStatus,
      lastSyncedAt,
      pendingCount,
      viewMode,
      setViewMode,
      logs,
      folders,
      folderItems,
      getFolderLogs,
      getLogFolderIds,
      isNewItem,
      login,
      register,
      logout,
      syncNow,
      addCatalogItem,
      updateLog,
      deleteLog,
      createFolder,
      updateFolder,
      deleteFolder,
      addToFolder,
      removeFromFolder,
      updateProfile,
      updateSettings,
      setupIncognitoPin,
      unlockIncognito,
      lockIncognito,
      changeIncognitoPin,
      removeIncognitoPin,
      pickerOpen,
      incognitoModalOpen,
      notifications,
      refreshNotifications,
      showToast,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
