export interface ThemeColors {
  bg: string;
  heroBg: string;
  surface: string;
  surface2: string;
  surface3: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
  accentBorder: string;
  accentText: string;
  success: string;
  successSoft: string;
  warning: string;
  danger: string;
  dangerSoft: string;
  dockBg: string;
}

export const NORMAL_THEME: ThemeColors = {
  bg: '#0E0A1A',
  heroBg: '#09090D',
  surface: '#12111A',
  surface2: '#161520',
  surface3: '#1E1C2A',
  border: 'rgba(255, 255, 255, 0.085)',
  borderStrong: 'rgba(255, 255, 255, 0.16)',
  text: '#F5F3FF',
  textMuted: '#A1A1AA',
  textFaint: '#767289',
  accent: '#7C3AED',
  accentHover: '#6D28D9',
  accentSoft: 'rgba(124, 58, 237, 0.16)',
  accentBorder: 'rgba(139, 92, 246, 0.42)',
  accentText: '#C4B5FD',
  success: '#34D399',
  successSoft: 'rgba(16, 185, 129, 0.14)',
  warning: '#FBBF24',
  danger: '#EF4444',
  dangerSoft: 'rgba(239, 68, 68, 0.14)',
  dockBg: '#12111B',
};

export const INCOGNITO_THEME: ThemeColors = {
  bg: '#09090B',
  heroBg: '#09090B',
  surface: '#111114',
  surface2: '#16161B',
  surface3: '#1F1F26',
  border: 'rgba(255, 255, 255, 0.09)',
  borderStrong: 'rgba(255, 255, 255, 0.18)',
  text: '#F4F4F5',
  textMuted: '#A1A1AA',
  textFaint: '#71717A',
  accent: '#DC2626',
  accentHover: '#B91C1C',
  accentSoft: 'rgba(220, 38, 38, 0.18)',
  accentBorder: 'rgba(239, 68, 68, 0.45)',
  accentText: '#FCA5A5',
  success: '#34D399',
  successSoft: 'rgba(16, 185, 129, 0.14)',
  warning: '#FBBF24',
  danger: '#EF4444',
  dangerSoft: 'rgba(239, 68, 68, 0.16)',
  dockBg: '#111114',
};

export const FONTS = {
  display: 'Outfit_700Bold',
  displayHeavy: 'Outfit_800ExtraBold',
  body: 'PlusJakartaSans_400Regular',
  bodyMedium: 'PlusJakartaSans_500Medium',
  bodySemi: 'PlusJakartaSans_600SemiBold',
  bodyBold: 'PlusJakartaSans_700Bold',
};

export const STATUS_OPTIONS_BY_TYPE: Record<string, string[]> = {
  anime: ['Watching', 'Completed', 'On-Hold', 'Dropped', 'Plan To Watch'],
  movie: ['Watching', 'Completed', 'On-Hold', 'Dropped', 'Plan To Watch'],
  manga: ['Reading', 'Completed', 'On-Hold', 'Dropped', 'Plan To Read'],
  novel: ['Reading', 'Completed', 'On-Hold', 'Dropped', 'Plan To Read'],
  music: ['Listening', 'Completed', 'On-Hold', 'Dropped', 'Plan To Listen'],
};

export const MEDIA_TYPE_LABELS: Record<string, string> = {
  all: 'All',
  anime: 'Anime',
  manga: 'Manga',
  novel: 'Novels',
  movie: 'TV & Movies',
  music: 'Music',
};

export const GENRES_BY_TYPE: Record<string, string[]> = {
  anime: [
    'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror',
    'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance',
    'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller', 'Isekai',
    'Historical', 'Military', 'School', 'Seinen', 'Shoujo', 'Shounen',
  ],
  manga: [
    'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery',
    'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports',
    'Supernatural', 'Thriller', 'Isekai', 'Seinen', 'Shoujo', 'Shounen', 'Historical',
  ],
  novel: [
    'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mystery',
    'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Supernatural',
    'Thriller', 'Isekai', 'Historical',
  ],
  movie: [
    'Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary',
    'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery',
    'Romance', 'Sci-Fi', 'Thriller', 'War', 'Western',
  ],
  music: [
    'Pop', 'Rock', 'Hip-Hop', 'R&B', 'Electronic', 'Anime', 'J-Pop', 'K-Pop',
    'Indie', 'Alternative', 'Jazz', 'Classical', 'Lo-Fi', 'Metal', 'Soundtrack',
  ],
};

export function getTheme(incognito: boolean): ThemeColors {
  return incognito ? INCOGNITO_THEME : NORMAL_THEME;
}

export function formatTypeBadge(mediaType: string): string {
  if (mediaType === 'movie') return 'TV & MOVIE';
  if (mediaType === 'novel') return 'NOVEL';
  return (mediaType || 'MEDIA').toUpperCase();
}

export function normalizeStatusGroup(status: string): string {
  if (['Watching', 'Reading', 'Listening'].includes(status)) return 'Watching';
  if (['Plan To Watch', 'Plan To Read', 'Plan To Listen'].includes(status)) return 'Planned';
  return status;
}
