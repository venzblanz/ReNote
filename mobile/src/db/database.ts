import * as SQLite from 'expo-sqlite';
import {
  FolderItem,
  LibraryFolder,
  LibraryLog,
  MediaItem,
  PendingMutation,
  Profile,
  User,
  UserSettings,
} from '../types';

const DB_NAME = 'renote_local_v1.db';
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS kv_store (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS media (
          id INTEGER PRIMARY KEY NOT NULL,
          external_id TEXT NOT NULL,
          media_type TEXT NOT NULL,
          media_title TEXT NOT NULL,
          media_description TEXT NOT NULL,
          media_image TEXT NOT NULL,
          media_release_date TEXT,
          media_rate REAL,
          genre_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS library_logs (
          id INTEGER PRIMARY KEY NOT NULL,
          media_id INTEGER NOT NULL,
          personal_rate INTEGER,
          status TEXT NOT NULL,
          rewatch_count INTEGER NOT NULL DEFAULT 0,
          media_note TEXT NOT NULL DEFAULT '',
          is_favorite INTEGER NOT NULL DEFAULT 0,
          is_secret INTEGER NOT NULL DEFAULT 0,
          date_added TEXT,
          updated_at TEXT,
          is_deleted INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_logs_secret ON library_logs(is_secret, is_deleted);
        CREATE TABLE IF NOT EXISTS folders (
          id INTEGER PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          visibility TEXT NOT NULL DEFAULT 'private',
          share_token TEXT NOT NULL DEFAULT '',
          is_secret INTEGER NOT NULL DEFAULT 0,
          created_at TEXT,
          updated_at TEXT,
          is_deleted INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS folder_items (
          id INTEGER PRIMARY KEY NOT NULL,
          folder_id INTEGER NOT NULL,
          library_log_id INTEGER NOT NULL,
          added_at TEXT,
          updated_at TEXT,
          is_deleted INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_fi_folder ON folder_items(folder_id, is_deleted);
        CREATE TABLE IF NOT EXISTS pending_mutations (
          id TEXT PRIMARY KEY NOT NULL,
          op TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          created_seq INTEGER NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function initDatabase(): Promise<void> {
  await getDb();
}

export async function setKV(key: string, value: any): Promise<void> {
  const db = await getDb();
  if (value === null || value === undefined) {
    await db.runAsync('DELETE FROM kv_store WHERE key = ?', [key]);
    return;
  }
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)',
    [key, JSON.stringify(value)]
  );
}

export async function getKV<T>(key: string): Promise<T | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM kv_store WHERE key = ?',
    [key]
  );
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export interface LocalSnapshot {
  user: User | null;
  profile: Profile | null;
  settings: UserSettings | null;
  lastSyncedAt: string | null;
  media: MediaItem[];
  logs: LibraryLog[];
  folders: LibraryFolder[];
  folderItems: FolderItem[];
  pendingCount: number;
}

export async function loadLocalSnapshot(): Promise<LocalSnapshot> {
  const db = await getDb();
  const [user, profile, settings, lastSyncedAt] = await Promise.all([
    getKV<User>('user'),
    getKV<Profile>('profile'),
    getKV<UserSettings>('settings'),
    getKV<string>('last_synced_at'),
  ]);

  const mediaRows = await db.getAllAsync<any>('SELECT * FROM media');
  const logRows = await db.getAllAsync<any>(
    'SELECT * FROM library_logs WHERE is_deleted = 0 ORDER BY date_added DESC, id DESC'
  );
  const folderRows = await db.getAllAsync<any>(
    'SELECT * FROM folders WHERE is_deleted = 0 ORDER BY name ASC'
  );
  const itemRows = await db.getAllAsync<any>(
    'SELECT * FROM folder_items WHERE is_deleted = 0 ORDER BY added_at DESC'
  );
  const pendRow = await db.getFirstAsync<{ cnt: number }>(
    'SELECT COUNT(*) as cnt FROM pending_mutations'
  );

  const media: MediaItem[] = mediaRows.map((r) => ({
    id: r.id,
    external_id: r.external_id,
    media_type: r.media_type,
    media_title: r.media_title,
    media_description: r.media_description || '',
    media_image: r.media_image || '',
    media_release_date: r.media_release_date || null,
    media_rate: r.media_rate !== null && r.media_rate !== undefined ? Number(r.media_rate) : null,
    genre: safeJsonArray(r.genre_json),
  }));

  const logs: LibraryLog[] = logRows.map((r) => ({
    id: r.id,
    media_id: r.media_id,
    personal_rate: r.personal_rate !== null && r.personal_rate !== undefined ? Number(r.personal_rate) : null,
    status: r.status,
    rewatch_count: Number(r.rewatch_count || 0),
    media_note: r.media_note || '',
    is_favorite: Boolean(r.is_favorite),
    is_secret: Boolean(r.is_secret),
    date_added: r.date_added || null,
    updated_at: r.updated_at || null,
    is_deleted: Boolean(r.is_deleted),
  }));

  const folders: LibraryFolder[] = folderRows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || '',
    visibility: r.visibility || 'private',
    share_token: r.share_token || '',
    is_secret: Boolean(r.is_secret),
    created_at: r.created_at || null,
    updated_at: r.updated_at || null,
    is_deleted: Boolean(r.is_deleted),
  }));

  const folderItems: FolderItem[] = itemRows.map((r) => ({
    id: r.id,
    folder_id: r.folder_id,
    library_log_id: r.library_log_id,
    added_at: r.added_at || null,
    updated_at: r.updated_at || null,
    is_deleted: Boolean(r.is_deleted),
  }));

  return {
    user,
    profile,
    settings,
    lastSyncedAt,
    media,
    logs,
    folders,
    folderItems,
    pendingCount: pendRow?.cnt || 0,
  };
}

function safeJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function upsertMediaLocal(m: MediaItem): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO media
      (id, external_id, media_type, media_title, media_description, media_image, media_release_date, media_rate, genre_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      m.id,
      m.external_id,
      m.media_type,
      m.media_title,
      m.media_description || '',
      m.media_image || '',
      m.media_release_date,
      m.media_rate,
      JSON.stringify(m.genre || []),
    ]
  );
}

export async function upsertLogLocal(l: LibraryLog): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO library_logs
      (id, media_id, personal_rate, status, rewatch_count, media_note, is_favorite, is_secret, date_added, updated_at, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      l.id,
      l.media_id,
      l.personal_rate,
      l.status,
      l.rewatch_count || 0,
      l.media_note || '',
      l.is_favorite ? 1 : 0,
      l.is_secret ? 1 : 0,
      l.date_added,
      l.updated_at,
      l.is_deleted ? 1 : 0,
    ]
  );
}

export async function deleteLogLocal(logId: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM folder_items WHERE library_log_id = ?', [logId]);
  await db.runAsync('DELETE FROM library_logs WHERE id = ?', [logId]);
}

export async function upsertFolderLocal(f: LibraryFolder): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO folders
      (id, name, description, visibility, share_token, is_secret, created_at, updated_at, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      f.id,
      f.name,
      f.description || '',
      f.visibility || 'private',
      f.share_token || '',
      f.is_secret ? 1 : 0,
      f.created_at,
      f.updated_at,
      f.is_deleted ? 1 : 0,
    ]
  );
}

export async function deleteFolderLocal(folderId: number): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM folder_items WHERE folder_id = ?', [folderId]);
  await db.runAsync('DELETE FROM folders WHERE id = ?', [folderId]);
}

export async function upsertFolderItemLocal(fi: FolderItem): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO folder_items
      (id, folder_id, library_log_id, added_at, updated_at, is_deleted)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      fi.id,
      fi.folder_id,
      fi.library_log_id,
      fi.added_at,
      fi.updated_at,
      fi.is_deleted ? 1 : 0,
    ]
  );
}

export async function deleteFolderItemByPairLocal(folderId: number, logId: number): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    'DELETE FROM folder_items WHERE folder_id = ? AND library_log_id = ?',
    [folderId, logId]
  );
}

export async function enqueueMutation(mut: PendingMutation): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO pending_mutations (id, op, payload_json, updated_at, created_seq)
     VALUES (?, ?, ?, ?, ?)`,
    [mut.id, mut.op, JSON.stringify(mut.payload), mut.updated_at, Date.now()]
  );
}

export async function getPendingMutations(): Promise<PendingMutation[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    'SELECT * FROM pending_mutations ORDER BY created_seq ASC'
  );
  return rows.map((r) => ({
    id: r.id,
    op: r.op,
    payload: JSON.parse(r.payload_json),
    updated_at: r.updated_at,
  }));
}

export async function removePendingMutations(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  const placeholders = ids.map(() => '?').join(',');
  await db.runAsync(`DELETE FROM pending_mutations WHERE id IN (${placeholders})`, ids);
}

export async function applyDeltaSyncPayload(payload: {
  full_sync: boolean;
  incognito_unlocked: boolean;
  server_time: string;
  user: User;
  profile: Profile;
  settings: UserSettings;
  media: MediaItem[];
  logs: LibraryLog[];
  folders: LibraryFolder[];
  folder_items: FolderItem[];
  tombstones: Array<{ entity_type: string; entity_id: number }>;
}): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    if (payload.full_sync) {
      if (payload.incognito_unlocked) {
        await db.runAsync('DELETE FROM folder_items');
        await db.runAsync('DELETE FROM library_logs');
        await db.runAsync('DELETE FROM folders');
        await db.runAsync('DELETE FROM media');
      } else {
        // Keep nothing stale in normal mode; clear negative temp IDs as well
        await db.runAsync('DELETE FROM folder_items WHERE folder_id IN (SELECT id FROM folders WHERE is_secret = 0) OR id < 0');
        await db.runAsync('DELETE FROM library_logs WHERE is_secret = 0 OR id < 0');
        await db.runAsync('DELETE FROM folders WHERE is_secret = 0 OR id < 0');
      }
    } else {
      // Remove any temporary negative local IDs that have now been confirmed by server
      await db.runAsync('DELETE FROM folder_items WHERE id < 0');
      await db.runAsync('DELETE FROM library_logs WHERE id < 0');
      await db.runAsync('DELETE FROM folders WHERE id < 0');
      await db.runAsync('DELETE FROM media WHERE id < 0');
    }

    const mediaStmt = await db.prepareAsync(
      `INSERT OR REPLACE INTO media
        (id, external_id, media_type, media_title, media_description, media_image, media_release_date, media_rate, genre_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const logUpsertStmt = await db.prepareAsync(
      `INSERT OR REPLACE INTO library_logs
        (id, media_id, personal_rate, status, rewatch_count, media_note, is_favorite, is_secret, date_added, updated_at, is_deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    );
    const fiUpsertStmt = await db.prepareAsync(
      `INSERT OR REPLACE INTO folder_items
        (id, folder_id, library_log_id, added_at, updated_at, is_deleted)
       VALUES (?, ?, ?, ?, ?, 0)`
    );
    try {
      for (const m of payload.media || []) {
        await mediaStmt.executeAsync([
          m.id,
          m.external_id,
          m.media_type,
          m.media_title,
          m.media_description || '',
          m.media_image || '',
          m.media_release_date,
          m.media_rate,
          JSON.stringify(m.genre || []),
        ]);
      }

      for (const l of payload.logs || []) {
        if (l.is_deleted) {
          await db.runAsync('DELETE FROM folder_items WHERE library_log_id = ?', [l.id]);
          await db.runAsync('DELETE FROM library_logs WHERE id = ?', [l.id]);
        } else {
          await logUpsertStmt.executeAsync([
            l.id,
            l.media_id,
            l.personal_rate,
            l.status,
            l.rewatch_count || 0,
            l.media_note || '',
            l.is_favorite ? 1 : 0,
            l.is_secret ? 1 : 0,
            l.date_added,
            l.updated_at,
          ]);
        }
      }

      for (const f of payload.folders || []) {
        if (f.is_deleted) {
          await db.runAsync('DELETE FROM folder_items WHERE folder_id = ?', [f.id]);
          await db.runAsync('DELETE FROM folders WHERE id = ?', [f.id]);
        } else {
          await db.runAsync(
            `INSERT OR REPLACE INTO folders
              (id, name, description, visibility, share_token, is_secret, created_at, updated_at, is_deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
            [
              f.id,
              f.name,
              f.description || '',
              f.visibility || 'private',
              f.share_token || '',
              f.is_secret ? 1 : 0,
              f.created_at,
              f.updated_at,
            ]
          );
        }
      }

      for (const fi of payload.folder_items || []) {
        if (fi.is_deleted) {
          await db.runAsync('DELETE FROM folder_items WHERE id = ?', [fi.id]);
        } else {
          await fiUpsertStmt.executeAsync([
            fi.id,
            fi.folder_id,
            fi.library_log_id,
            fi.added_at,
            fi.updated_at,
          ]);
        }
      }
    } finally {
      await mediaStmt.finalizeAsync();
      await logUpsertStmt.finalizeAsync();
      await fiUpsertStmt.finalizeAsync();
    }

    for (const t of payload.tombstones || []) {
      if (t.entity_type === 'log') {
        await db.runAsync('DELETE FROM folder_items WHERE library_log_id = ?', [t.entity_id]);
        await db.runAsync('DELETE FROM library_logs WHERE id = ?', [t.entity_id]);
      } else if (t.entity_type === 'folder') {
        await db.runAsync('DELETE FROM folder_items WHERE folder_id = ?', [t.entity_id]);
        await db.runAsync('DELETE FROM folders WHERE id = ?', [t.entity_id]);
      } else if (t.entity_type === 'folder_item') {
        await db.runAsync('DELETE FROM folder_items WHERE id = ?', [t.entity_id]);
      }
    }

    await db.runAsync('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)', ['user', JSON.stringify(payload.user)]);
    await db.runAsync('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)', ['profile', JSON.stringify(payload.profile)]);
    await db.runAsync('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)', ['settings', JSON.stringify(payload.settings)]);
    await db.runAsync('INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)', ['last_synced_at', JSON.stringify(payload.server_time)]);
  });
}

export async function clearAllLocalData(): Promise<void> {
  const db = await getDb();
  await db.execAsync(`
    DELETE FROM folder_items;
    DELETE FROM library_logs;
    DELETE FROM folders;
    DELETE FROM media;
    DELETE FROM pending_mutations;
    DELETE FROM kv_store;
  `);
}
