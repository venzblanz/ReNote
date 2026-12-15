import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image as RNImage,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { mobileApi } from '../api/client';
import { BRAND_ASSETS, getAvatarSource } from '../assetsMap';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import {
  FONTS,
  GENRES_BY_TYPE,
  NORMAL_THEME,
  normalizeStatusGroup,
} from '../theme/tokens';
import { HydratedLog, PublicProfileData, SharedFolderData, ViewMode } from '../types';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  FilterIcon,
  FolderIcon,
  SearchIcon,
  ViewModeIcon,
} from '../components/Icons';
import { MediaCard } from '../components/MediaCard';

const STATUS_TABS = ['All', 'Watching', 'Completed', 'On-Hold', 'Dropped', 'Planned'];
const SORT_OPTIONS = [
  { key: 'recent', label: 'Recently Added' },
  { key: 'rating', label: 'Highest Rated' },
  { key: 'title', label: 'Title A–Z' },
];
const VIEW_MODES: ViewMode[] = ['grid', 'compact', 'list-img', 'list-text'];

function GuestTopBar({ onBack }: { onBack: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.guestBar, { paddingTop: insets.top }]}>
      <View style={styles.guestBarInner}>
        <Pressable style={styles.brandPill} onPress={onBack}>
          <RNImage source={BRAND_ASSETS.mascotPeeking} style={styles.mascot} resizeMode="contain" />
          <Text style={styles.brandText}>renote</Text>
        </Pressable>
        <Pressable style={styles.backSquircle} onPress={onBack}>
          <ChevronLeftIcon size={14} color="#E4E4E7" />
          <Text style={styles.backSquircleText}>Back</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function PublicProfileScreen({ route, navigation }: { route: any; navigation: any }) {
  const { username } = route.params || {};
  const resp = useResponsive();
  const [data, setData] = useState<PublicProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    mobileApi
      .getPublicProfile(username)
      .then((res) => setData(res))
      .catch((err: any) => setError(err?.message || 'Profile unavailable'))
      .finally(() => setLoading(false));
  }, [username]);

  return (
    <View style={styles.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: resp.bottomDockInset }}>
        <View style={styles.heroBand}>
          <GuestTopBar onBack={() => navigation.goBack()} />
          <View style={{ paddingHorizontal: resp.gutter, paddingTop: 22, maxWidth: resp.maxContentWidth, alignSelf: 'center', width: '100%' }}>
            {loading && <ActivityIndicator color="#C4B5FD" style={{ marginVertical: 30 }} />}
            {!!error && <Text style={styles.errText}>{error}</Text>}
            {data && (
              <View>
                <View style={styles.avatarSquircle}>
                  <RNImage source={getAvatarSource(data.profile.profile_image)} style={styles.avatarImg} />
                </View>
                <View style={styles.nameLine}>
                  <Text style={styles.displayName}>{data.profile.profile_name}</Text>
                  <Text style={styles.handle}>@{data.profile.username}</Text>
                </View>
                <Text style={styles.metaSub}>
                  Public Profile · {data.profile.public_collection_count} public collections
                </Text>
                {!!data.profile.bio && <Text style={styles.bio}>{data.profile.bio}</Text>}
              </View>
            )}
          </View>
        </View>

        {data && (
          <View style={{ paddingHorizontal: resp.gutter, paddingTop: 22, maxWidth: resp.maxContentWidth, alignSelf: 'center', width: '100%' }}>
            <Text style={styles.sectionTitle}>Public Collections</Text>
            {data.collections.map((c) => (
              <Pressable
                key={c.id}
                style={styles.colTile}
                onPress={() => navigation.navigate('SharedFolder', { token: c.share_token })}
              >
                <View style={styles.collage}>
                  {c.covers.length > 0 ? (
                    <View style={styles.collageGrid}>
                      {[0, 1, 2, 3].map((idx) => (
                        <View key={idx} style={styles.collageCell}>
                          {c.covers[idx] ? (
                            <Image source={{ uri: c.covers[idx] }} style={StyleSheet.absoluteFill} contentFit="cover" />
                          ) : null}
                        </View>
                      ))}
                    </View>
                  ) : (
                    <FolderIcon size={22} color="#767289" />
                  )}
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.colTitle} numberOfLines={2}>{c.name}</Text>
                  <Text style={styles.colMeta}>
                    <Text style={{ color: NORMAL_THEME.success }}>Public</Text> · {c.item_count} titles
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

export function SharedFolderScreen({ route, navigation }: { route: any; navigation: any }) {
  const { token } = route.params || {};
  const { apiBaseUrl, viewMode, setViewMode } = useApp();
  const resp = useResponsive();
  const [data, setData] = useState<SharedFolderData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState<'recent' | 'rating' | 'title'>('recent');
  const [searchText, setSearchText] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [formatFilter, setFormatFilter] = useState('all');
  const [minRating, setMinRating] = useState<number>(0);
  const [genreFilter, setGenreFilter] = useState('all');

  useEffect(() => {
    mobileApi
      .getPublicSharedFolder(token)
      .then((res) => setData(res))
      .catch((err: any) => setError(err?.message || 'Collection unavailable'))
      .finally(() => setLoading(false));
  }, [token]);

  const hydratedItems = useMemo<HydratedLog[]>(() => {
    if (!data?.items) return [];
    return data.items.map((it, idx) => ({
      id: it.id || idx + 1,
      media_id: it.media.id,
      personal_rate: it.personal_rate ?? null,
      status: it.status || 'Planned',
      rewatch_count: it.rewatch_count || 0,
      media_note: '',
      is_favorite: false,
      is_secret: false,
      date_added: it.added_at,
      updated_at: it.added_at,
      is_deleted: false,
      media: it.media,
    }));
  }, [data]);

  const availableGenres = useMemo(() => {
    const s = new Set<string>();
    for (const l of hydratedItems) {
      for (const g of l.media.genre || []) s.add(g);
    }
    if (s.size === 0) return GENRES_BY_TYPE.anime.slice(0, 12);
    return Array.from(s).sort();
  }, [hydratedItems]);

  const filteredItems = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = hydratedItems.filter((l) => {
      if (statusFilter !== 'All' && normalizeStatusGroup(l.status) !== statusFilter) return false;
      if (formatFilter !== 'all' && l.media.media_type !== formatFilter) return false;
      if (minRating > 0 && (l.personal_rate || 0) < minRating) return false;
      if (genreFilter !== 'all' && !(l.media.genre || []).includes(genreFilter)) return false;
      if (q && !l.media.media_title.toLowerCase().includes(q)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'rating') return (b.personal_rate || 0) - (a.personal_rate || 0);
      if (sortBy === 'title') return a.media.media_title.localeCompare(b.media.media_title);
      return (b.date_added || '').localeCompare(a.date_added || '');
    });
    return list;
  }, [hydratedItems, statusFilter, formatFilter, minRating, genreFilter, searchText, sortBy]);

  const cycleSort = () => {
    const idx = SORT_OPTIONS.findIndex((o) => o.key === sortBy);
    setSortBy(SORT_OPTIONS[(idx + 1) % SORT_OPTIONS.length].key as any);
  };

  const isGrid = viewMode === 'grid';
  const numCols = isGrid ? resp.gridColumns : 1;

  return (
    <View style={styles.root}>
      <GuestTopBar onBack={() => navigation.goBack()} />
      {loading && <ActivityIndicator color="#C4B5FD" style={{ marginVertical: 40 }} />}
      {!!error && <Text style={[styles.errText, { padding: 20 }]}>{error}</Text>}
      {data && (
        <FlatList
          key={`sf-${numCols}-${viewMode}`}
          data={filteredItems}
          keyExtractor={(it, idx) => `${it.media.id}-${idx}`}
          numColumns={numCols}
          showsVerticalScrollIndicator={false}
          columnWrapperStyle={
            isGrid
              ? {
                  paddingHorizontal: resp.gutter,
                  gap: resp.gridGap,
                  marginBottom: 14,
                  maxWidth: resp.maxContentWidth,
                  alignSelf: 'center',
                  width: '100%',
                }
              : undefined
          }
          contentContainerStyle={{ paddingBottom: resp.bottomDockInset }}
          ListHeaderComponent={
            <View style={{ paddingHorizontal: resp.gutter, paddingTop: 14, paddingBottom: 16, maxWidth: resp.maxContentWidth, alignSelf: 'center', width: '100%' }}>
              <Text style={styles.displayName}>{data.folder.name}</Text>
              <Text style={styles.metaSub}>
                By {data.folder.owner_name} (@{data.folder.owner_username}) · {data.folder.item_count} titles
              </Text>
              {!!data.folder.description && <Text style={styles.bio}>{data.folder.description}</Text>}
              <View style={styles.exportStrip}>
                {(['csv', 'md', 'txt', 'json'] as const).map((fmt) => (
                  <Pressable
                    key={fmt}
                    style={styles.exportChip}
                    onPress={() =>
                      Linking.openURL(`${apiBaseUrl}/s/folder/${token}/export/?fmt=${fmt}`).catch(() => {})
                    }
                  >
                    <Text style={styles.exportChipText}>Export .{fmt.toUpperCase()}</Text>
                  </Pressable>
                ))}
              </View>

              {hydratedItems.length > 0 && (
                <>
                  <View style={styles.controlBox}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.statusRow}>
                      {STATUS_TABS.map((s) => {
                        const active = statusFilter === s;
                        return (
                          <Pressable
                            key={s}
                            style={[styles.statusBtn, active && styles.statusBtnActive]}
                            onPress={() => setStatusFilter(s)}
                          >
                            <Text style={[styles.statusBtnText, active && { color: '#fff' }]}>{s}</Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>

                    <View style={styles.viewSortRow}>
                      <View style={styles.viewGroup}>
                        {VIEW_MODES.map((vm) => {
                          const active = viewMode === vm;
                          return (
                            <Pressable
                              key={vm}
                              style={[styles.viewBtn, active && { backgroundColor: NORMAL_THEME.surface3 }]}
                              onPress={() => setViewMode(vm)}
                            >
                              <ViewModeIcon mode={vm} size={15} color={active ? '#fff' : '#8E89A3'} />
                            </Pressable>
                          );
                        })}
                      </View>
                      <Pressable style={styles.sortBtn} onPress={cycleSort}>
                        <Text style={styles.sortBtnText}>
                          {SORT_OPTIONS.find((o) => o.key === sortBy)?.label}
                        </Text>
                        <ChevronDownIcon size={14} color="#A1A1AA" />
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.controlBox}>
                    <View style={styles.searchInputRow}>
                      <SearchIcon size={16} color="#8E89A3" />
                      <TextInput
                        value={searchText}
                        onChangeText={setSearchText}
                        placeholder="Search titles in this collection..."
                        placeholderTextColor="#767289"
                        style={styles.searchInput}
                      />
                    </View>
                    <View style={styles.searchBtnRow}>
                      <Pressable style={styles.searchPrimaryBtn} onPress={() => {}}>
                        <Text style={styles.searchPrimaryText}>Search</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.filterToggleBtn, filtersOpen && styles.filterToggleBtnActive]}
                        onPress={() => setFiltersOpen((o) => !o)}
                      >
                        <FilterIcon size={14} color="#fff" />
                        <Text style={styles.filterToggleText}>Filters</Text>
                        <ChevronDownIcon size={13} color="#D4D4D8" />
                      </Pressable>
                    </View>

                    {filtersOpen && (
                      <View style={styles.filterDrawer}>
                        <Text style={styles.filterLabel}>FORMAT</Text>
                        <View style={styles.chipWrap}>
                          {['all', 'anime', 'manga', 'novel', 'movie', 'music'].map((f) => {
                            const active = formatFilter === f;
                            return (
                              <Pressable
                                key={f}
                                style={[styles.miniChip, active && styles.miniChipActive]}
                                onPress={() => setFormatFilter(f)}
                              >
                                <Text style={[styles.miniChipText, active && { color: '#fff' }]}>
                                  {f === 'all' ? 'All' : f === 'movie' ? 'TV & Movies' : f.charAt(0).toUpperCase() + f.slice(1)}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>

                        <Text style={styles.filterLabel}>MIN RATING</Text>
                        <View style={styles.chipWrap}>
                          {[0, 3, 4, 5].map((r) => {
                            const active = minRating === r;
                            return (
                              <Pressable
                                key={r}
                                style={[styles.miniChip, active && styles.miniChipActive]}
                                onPress={() => setMinRating(r)}
                              >
                                <Text style={[styles.miniChipText, active && { color: '#fff' }]}>
                                  {r === 0 ? 'Any' : `${r}+ Stars`}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>

                        <Text style={styles.filterLabel}>GENRE</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.genreRow}>
                          <Pressable
                            style={[styles.miniChip, genreFilter === 'all' && styles.miniChipActive]}
                            onPress={() => setGenreFilter('all')}
                          >
                            <Text style={[styles.miniChipText, genreFilter === 'all' && { color: '#fff' }]}>All Genres</Text>
                          </Pressable>
                          {availableGenres.map((g) => {
                            const active = genreFilter === g;
                            return (
                              <Pressable
                                key={g}
                                style={[styles.miniChip, active && styles.miniChipActive]}
                                onPress={() => setGenreFilter(g)}
                              >
                                <Text style={[styles.miniChipText, active && { color: '#fff' }]}>{g}</Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>

                        <Pressable
                          style={styles.resetFiltersBtn}
                          onPress={() => {
                            setFormatFilter('all');
                            setMinRating(0);
                            setGenreFilter('all');
                            setStatusFilter('All');
                            setSearchText('');
                          }}
                        >
                          <Text style={styles.resetFiltersText}>Reset Filters</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                </>
              )}
            </View>
          }
          renderItem={({ item }) => (
            <View
              style={
                isGrid
                  ? undefined
                  : {
                      paddingHorizontal: resp.gutter,
                      maxWidth: resp.maxContentWidth,
                      alignSelf: 'center',
                      width: '100%',
                    }
              }
            >
              <MediaCard
                log={item}
                viewMode={viewMode}
                cardWidth={resp.cardWidth}
                onPress={() => {}}
              />
            </View>
          )}
          ListEmptyComponent={
            <View style={{ paddingVertical: 32, alignItems: 'center' }}>
              <Text style={{ fontFamily: FONTS.body, fontSize: 13.5, color: '#A1A1AA' }}>
                No titles found matching the selected filters.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: NORMAL_THEME.bg },
  guestBar: { backgroundColor: NORMAL_THEME.heroBg },
  guestBarInner: {
    height: 58,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandPill: {
    height: 40,
    paddingLeft: 6,
    paddingRight: 14,
    borderRadius: 20,
    backgroundColor: '#111018',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mascot: { width: 38, height: 38 },
  brandText: { fontFamily: FONTS.displayHeavy, fontSize: 18, color: '#fff' },
  backSquircle: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  backSquircleText: { fontFamily: FONTS.bodySemi, fontSize: 12.5, color: '#E4E4E7' },
  heroBand: {
    backgroundColor: NORMAL_THEME.heroBg,
    paddingBottom: 24,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  avatarSquircle: { width: 82, height: 82, borderRadius: 18, overflow: 'hidden', marginBottom: 14 },
  avatarImg: { width: '100%', height: '100%' },
  nameLine: { flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
  displayName: { fontFamily: FONTS.displayHeavy, fontSize: 25, color: '#fff' },
  handle: { fontFamily: FONTS.bodyMedium, fontSize: 14, color: '#A1A1AA' },
  metaSub: { marginTop: 4, fontFamily: FONTS.body, fontSize: 13, color: '#8E89A3' },
  bio: { marginTop: 10, fontFamily: FONTS.body, fontSize: 13.5, lineHeight: 20, color: '#CFC9E2' },
  sectionTitle: { fontFamily: FONTS.displayHeavy, fontSize: 20, color: '#fff', marginBottom: 14 },
  colTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: 14,
    backgroundColor: NORMAL_THEME.surface,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    marginBottom: 12,
  },
  collage: {
    width: 70,
    height: 70,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: NORMAL_THEME.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collageGrid: { width: '100%', height: '100%', flexDirection: 'row', flexWrap: 'wrap' },
  collageCell: { width: '50%', height: '50%', backgroundColor: '#191826' },
  colTitle: { fontFamily: FONTS.displayHeavy, fontSize: 16, color: '#fff' },
  colMeta: { fontFamily: FONTS.body, fontSize: 13, color: '#A1A1AA' },
  exportStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14, marginBottom: 14 },
  exportChip: {
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 9,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
  },
  exportChipText: { fontFamily: FONTS.bodySemi, fontSize: 12, color: '#E4E4E7' },
  controlBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    backgroundColor: NORMAL_THEME.surface,
    padding: 12,
    marginBottom: 12,
    gap: 10,
  },
  statusRow: { gap: 8 },
  statusBtn: {
    height: 34,
    paddingHorizontal: 13,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    backgroundColor: NORMAL_THEME.surface2,
    justifyContent: 'center',
  },
  statusBtnActive: {
    backgroundColor: NORMAL_THEME.accent,
    borderColor: NORMAL_THEME.accent,
  },
  statusBtnText: { fontFamily: FONTS.bodySemi, fontSize: 12.5, color: NORMAL_THEME.textMuted },
  viewSortRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  viewGroup: {
    flexDirection: 'row',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    backgroundColor: '#0C0B13',
    padding: 3,
    gap: 2,
  },
  viewBtn: { width: 34, height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  sortBtn: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    backgroundColor: NORMAL_THEME.surface2,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sortBtnText: { fontFamily: FONTS.display, fontSize: 13, color: '#fff' },
  searchInputRow: {
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    backgroundColor: NORMAL_THEME.surface2,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, fontFamily: FONTS.body, fontSize: 13.5, color: '#fff' },
  searchBtnRow: { flexDirection: 'row', gap: 10 },
  searchPrimaryBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: NORMAL_THEME.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchPrimaryText: { fontFamily: FONTS.display, fontSize: 13.5, color: '#fff' },
  filterToggleBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    backgroundColor: NORMAL_THEME.surface2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  filterToggleBtnActive: {
    backgroundColor: NORMAL_THEME.accentSoft,
    borderColor: NORMAL_THEME.accentBorder,
  },
  filterToggleText: { fontFamily: FONTS.display, fontSize: 13.5, color: '#fff' },
  filterDrawer: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)', paddingTop: 12, gap: 8 },
  filterLabel: { fontFamily: FONTS.bodyBold, fontSize: 10.5, letterSpacing: 0.9, color: '#8E89A3', marginTop: 4 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  genreRow: { gap: 7 },
  miniChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    backgroundColor: NORMAL_THEME.surface2,
  },
  miniChipActive: { backgroundColor: NORMAL_THEME.accent, borderColor: NORMAL_THEME.accent },
  miniChipText: { fontFamily: FONTS.bodySemi, fontSize: 12, color: NORMAL_THEME.textMuted },
  resetFiltersBtn: {
    alignSelf: 'flex-end',
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  resetFiltersText: { fontFamily: FONTS.bodySemi, fontSize: 12, color: '#E4E4E7' },
  errText: { fontFamily: FONTS.bodyMedium, fontSize: 14, color: '#FCA5A5' },
});
