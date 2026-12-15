export type MediaType = 'anime' | 'manga' | 'novel' | 'movie' | 'music';

export type ViewMode = 'grid' | 'compact' | 'list-img' | 'list-text';

export type SyncStatus = 'idle' | 'waking' | 'syncing' | 'offline' | 'error';

export type FolderVisibility = 'private' | 'unlisted' | 'public';

export interface User {
  id: number;
  username: string;
  email: string;
  date_joined: string | null;
  is_staff: boolean;
}

export interface Profile {
  user_id: number;
  username: string;
  profile_name: string;
  bio: string;
  profile_image: string;
  is_public: boolean;
  share_token: string;
  updated_at: string | null;
}

export interface UserSettings {
  dark_mode: boolean;
  email_notification: boolean;
  has_secret_pin: boolean;
  incognito_unlocked: boolean;
  updated_at: string | null;
}

export interface MediaItem {
  id: number;
  external_id: string;
  media_type: MediaType;
  media_title: string;
  media_description: string;
  media_image: string;
  media_release_date: string | null;
  media_rate: number | null;
  genre: string[];
}

export interface LibraryLog {
  id: number;
  media_id: number;
  personal_rate: number | null;
  status: string;
  rewatch_count: number;
  media_note: string;
  is_favorite: boolean;
  is_secret: boolean;
  date_added: string | null;
  updated_at: string | null;
  is_deleted: boolean;
}

export interface HydratedLog extends LibraryLog {
  media: MediaItem;
}

export interface LibraryFolder {
  id: number;
  name: string;
  description: string;
  visibility: FolderVisibility;
  share_token: string;
  is_secret: boolean;
  created_at: string | null;
  updated_at: string | null;
  is_deleted: boolean;
}

export interface FolderItem {
  id: number;
  folder_id: number;
  library_log_id: number;
  added_at: string | null;
  updated_at: string | null;
  is_deleted: boolean;
}

export interface PendingMutation {
  id: string;
  op:
    | 'upsert_log'
    | 'delete_log'
    | 'create_folder'
    | 'update_folder'
    | 'delete_folder'
    | 'add_folder_item'
    | 'remove_folder_item'
    | 'update_profile'
    | 'update_settings';
  payload: Record<string, any>;
  updated_at: string;
}

export interface WatchLink {
  label: string;
  url: string;
  kind?: string;
  badge?: string;
}

export interface CatalogResultItem {
  external_id: string;
  media_type: MediaType;
  media_title: string;
  media_description: string;
  media_image: string;
  media_release_date: string | null;
  media_rate: number | null;
  genre: string[];
}

export interface CatalogSearchResponse {
  results: CatalogResultItem[];
  page: number;
  has_next_page: boolean;
  provider?: string;
  error?: string;
}

export interface ImportJob {
  id: number;
  source: string;
  media_type: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'undone';
  total_items: number;
  processed_items: number;
  added_items: number;
  skipped_items: number;
  failed_items: number;
  current_label: string;
  folder_id: number | null;
  folder_name: string;
  unresolved_titles: string[];
  added_items_snapshot: Array<{
    log_id?: number;
    media_id?: number;
    title: string;
    media_type?: string;
    image?: string;
    folder_id?: number;
    folder_name?: string;
    was_existing?: boolean;
  }>;
  skipped_items_snapshot: Array<{
    title: string;
    reason?: string;
    folder_name?: string;
  }>;
  error_message: string;
  is_secret: boolean;
  undone_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  kind: 'import' | 'library';
  status: string;
  title: string;
  subtitle: string;
  job_id?: number;
  log_id?: number;
  timestamp: string | null;
}

export interface PublicProfileData {
  profile: {
    username: string;
    profile_name: string;
    bio: string;
    profile_image: string;
    date_joined: string | null;
    public_collection_count: number;
  };
  collections: Array<{
    id: number;
    name: string;
    description: string;
    visibility: FolderVisibility;
    share_token: string;
    item_count: number;
    covers: string[];
  }>;
}

export interface SharedFolderData {
  folder: {
    name: string;
    description: string;
    visibility: FolderVisibility;
    share_token: string;
    owner_username: string;
    owner_name: string;
    owner_is_public: boolean;
    item_count: number;
  };
  items: Array<{
    id?: number;
    status?: string;
    personal_rate?: number | null;
    rewatch_count?: number;
    media: MediaItem;
    added_at: string | null;
  }>;
}
