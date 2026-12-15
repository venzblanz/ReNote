import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import {
  FONTS,
  GENRES_BY_TYPE,
  getTheme,
  normalizeStatusGroup,
} from '../theme/tokens';
import { ViewMode } from '../types';
import {
  ChevronDownIcon,
  FilterIcon,
  FolderIcon,
  PlusIcon,
  SearchIcon,
  ViewModeIcon,
} from '../components/Icons';
import { MediaCard } from '../components/MediaCard';
import { TopHeader } from '../components/TopHeader';

const STATUS_TABS = ['All', 'Watching', 'Completed', 'On-Hold', 'Dropped', 'Planned'];
const SORT_OPTIONS = [
  { key: 'recent', label: 'Recently Added' },
  { key: 'rating', label: 'Highest Rated' },
  { key: 'title', label: 'Title A–Z' },
];
const VIEW_MODES: ViewMode[] = ['grid', 'compact', 'list-img', 'list-text'];
const PAGE_SIZE = 30;

export function LibraryScreen({ navigation }: { navigation: any }) {
  const { logs, incognitoUnlocked, viewMode, setViewMode, syncNow, isNewItem } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState<'recent' | 'rating' | 'title'>('recent');
  const [searchText, setSearchText] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [formatFilter, setFormatFilter] = useState('all');
  const [minRating, setMinRating] = useState<number>(0);
  const [genreFilter, setGenreFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    for (const l of logs) {
      for (const g of l.media.genre || []) set.add(g);
    }
    if (set.size === 0) {
      return GENRES_BY_TYPE.anime.slice(0, 14);
    }
    return Array.from(set).sort();
  }, [logs]);

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = logs.filter((l) => {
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
  }, [logs, statusFilter, formatFilter, minRating, genreFilter, searchText, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const cycleSort = () => {
    const idx = SORT_OPTIONS.findIndex((o) => o.key === sortBy);
    const next = SORT_OPTIONS[(idx + 1) % SORT_OPTIONS.length];
    setSortBy(next.key as any);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await syncNow({ silent: false });
    setRefreshing(false);
  };

  const isGrid = viewMode === 'grid';
  const numCols = isGrid ? resp.gridColumns : 1;

  const headerNode = (
    <View
      style={[
        styles.headerBlock,
        {
          paddingHorizontal: resp.gutter,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        },
      ]}
    >
      <Text style={[styles.pageTitle, { color: theme.text }]}>
        {incognitoUnlocked ? 'Incognito Library' : 'Your Library'}
      </Text>
      <Text style={[styles.pageSub, { color: theme.textMuted }]}>
        Track and manage your collection ({filtered.length})
      </Text>

      {/* 2-col secondary action row + full-width + Add Title button (1:1 match to screenshot) */}
      <View style={styles.topActionRow}>
        <Pressable
          style={[styles.secondarySquircle, { backgroundColor: theme.surface, borderColor: theme.border }]}
          onPress={() => navigation.navigate('Folders')}
        >
          <FolderIcon size={15} color={theme.accentText} />
          <Text style={styles.secondarySquircleText}>Folders</Text>
        </Pressable>
        <Pressable
          style={[styles.secondarySquircle, { backgroundColor: theme.surface, borderColor: theme.border }]}
          onPress={() => navigation.navigate('ImportExport')}
        >
          <Text style={styles.secondarySquircleText}>Import / Export</Text>
        </Pressable>
      </View>

      <Pressable
        style={[styles.fullAddBtn, { backgroundColor: theme.accent }]}
        onPress={() => navigation.navigate('AddTitle')}
      >
        <PlusIcon size={16} color="#FFFFFF" />
        <Text style={styles.fullAddBtnText}>Add Title</Text>
      </Pressable>

      {/* Status + View Mode + Sort Control Box */}
      <View style={[styles.controlBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.statusRow}>
          {STATUS_TABS.map((s) => {
            const active = statusFilter === s;
            return (
              <Pressable
                key={s}
                style={[
                  styles.statusBtn,
                  {
                    backgroundColor: active ? theme.accent : theme.surface2,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  setStatusFilter(s);
                  setPage(1);
                }}
              >
                <Text style={[styles.statusBtnText, { color: active ? '#fff' : theme.textMuted }]}>
                  {s}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.viewSortRow}>
          <View style={[styles.viewGroup, { backgroundColor: '#0C0B13', borderColor: theme.border }]}>
            {VIEW_MODES.map((vm) => {
              const active = viewMode === vm;
              return (
                <Pressable
                  key={vm}
                  style={[styles.viewBtn, active && { backgroundColor: theme.surface3 }]}
                  onPress={() => setViewMode(vm)}
                >
                  <ViewModeIcon mode={vm} size={15} color={active ? '#fff' : '#8E89A3'} />
                </Pressable>
              );
            })}
          </View>

          <Pressable
            style={[styles.sortBtn, { backgroundColor: theme.surface2, borderColor: theme.border }]}
            onPress={cycleSort}
          >
            <Text style={styles.sortBtnText}>
              {SORT_OPTIONS.find((o) => o.key === sortBy)?.label}
            </Text>
            <ChevronDownIcon size={14} color="#A1A1AA" />
          </Pressable>
        </View>
      </View>

      {/* Search & Collapsible Filters Box */}
      <View style={[styles.controlBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={[styles.searchInputRow, { backgroundColor: theme.surface2, borderColor: theme.border }]}>
          <SearchIcon size={16} color="#8E89A3" />
          <TextInput
            value={searchText}
            onChangeText={(t) => {
              setSearchText(t);
              setPage(1);
            }}
            placeholder="Search your watchlist by title..."
            placeholderTextColor="#767289"
            style={styles.searchInput}
          />
        </View>
        <View style={styles.searchBtnRow}>
          <Pressable
            style={[styles.searchPrimaryBtn, { backgroundColor: theme.accent }]}
            onPress={() => setPage(1)}
          >
            <Text style={styles.searchPrimaryText}>Search</Text>
          </Pressable>
          <Pressable
            style={[
              styles.filterToggleBtn,
              {
                backgroundColor: filtersOpen ? theme.accentSoft : theme.surface2,
                borderColor: filtersOpen ? theme.accentBorder : theme.border,
              },
            ]}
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
                    style={[
                      styles.miniChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => {
                      setFormatFilter(f);
                      setPage(1);
                    }}
                  >
                    <Text style={[styles.miniChipText, { color: active ? '#fff' : theme.textMuted }]}>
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
                    style={[
                      styles.miniChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => {
                      setMinRating(r);
                      setPage(1);
                    }}
                  >
                    <Text style={[styles.miniChipText, { color: active ? '#fff' : theme.textMuted }]}>
                      {r === 0 ? 'Any' : `${r}+ Stars`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.filterLabel}>GENRE</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.genreRow}>
              <Pressable
                style={[
                  styles.miniChip,
                  {
                    backgroundColor: genreFilter === 'all' ? theme.accent : theme.surface2,
                    borderColor: genreFilter === 'all' ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  setGenreFilter('all');
                  setPage(1);
                }}
              >
                <Text style={[styles.miniChipText, { color: genreFilter === 'all' ? '#fff' : theme.textMuted }]}>
                  All Genres
                </Text>
              </Pressable>
              {availableGenres.map((g) => {
                const active = genreFilter === g;
                return (
                  <Pressable
                    key={g}
                    style={[
                      styles.miniChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => {
                      setGenreFilter(g);
                      setPage(1);
                    }}
                  >
                    <Text style={[styles.miniChipText, { color: active ? '#fff' : theme.textMuted }]}>
                      {g}
                    </Text>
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
                setPage(1);
              }}
            >
              <Text style={styles.resetFiltersText}>Reset Filters</Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );

  const footerNode =
    totalPages > 1 ? (
      <View style={styles.paginationRow}>
        <Pressable
          style={[styles.pageBtn, safePage <= 1 && styles.pageBtnDisabled]}
          disabled={safePage <= 1}
          onPress={() => setPage((p) => Math.max(1, p - 1))}
        >
          <Text style={styles.pageBtnText}>Prev</Text>
        </Pressable>
        <Text style={styles.pageIndicator}>
          Page {safePage} / {totalPages}
        </Text>
        <Pressable
          style={[styles.pageBtn, safePage >= totalPages && styles.pageBtnDisabled]}
          disabled={safePage >= totalPages}
          onPress={() => setPage((p) => Math.min(totalPages, p + 1))}
        >
          <Text style={styles.pageBtnText}>Next</Text>
        </Pressable>
      </View>
    ) : undefined;

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <TopHeader
        onBrandPress={() => navigation.navigate('Home')}
        onBellPress={() => navigation.navigate('Notifications')}
        onAvatarPress={() => navigation.navigate('Profile')}
      />
      <FlatList
        key={`lib-${numCols}-${viewMode}`}
        data={pageItems}
        keyExtractor={(item) => String(item.id)}
        numColumns={numCols}
        ListHeaderComponent={headerNode}
        ListFooterComponent={footerNode}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={9}
        maxToRenderPerBatch={9}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accentText} />
        }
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
              incognito={incognitoUnlocked}
              isNew={isNewItem(item.date_added)}
              onPress={() => navigation.navigate('MediaDetail', { logId: item.id })}
            />
          </View>
        )}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>No matching titles</Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Try adjusting your filters or add a new title.
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerBlock: {
    paddingTop: 14,
    paddingBottom: 14,
  },
  pageTitle: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 28,
    letterSpacing: -0.5,
  },
  pageSub: {
    fontFamily: FONTS.body,
    fontSize: 13.5,
    marginTop: 3,
    marginBottom: 14,
  },
  topActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  secondarySquircle: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  secondarySquircleText: {
    fontFamily: FONTS.display,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  fullAddBtn: {
    width: '100%',
    height: 46,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginBottom: 14,
  },
  fullAddBtnText: {
    fontFamily: FONTS.display,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
  controlBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
    gap: 10,
  },
  statusRow: {
    gap: 8,
  },
  statusBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  statusBtnText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
  },
  viewSortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  viewGroup: {
    flexDirection: 'row',
    borderRadius: 9,
    borderWidth: 1,
    padding: 3,
    gap: 2,
  },
  viewBtn: {
    width: 34,
    height: 32,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sortBtn: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sortBtnText: {
    fontFamily: FONTS.display,
    fontSize: 13,
    color: '#FFFFFF',
  },
  searchInputRow: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontFamily: FONTS.body,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  searchBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  searchPrimaryBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchPrimaryText: {
    fontFamily: FONTS.display,
    fontSize: 14,
    color: '#FFFFFF',
  },
  filterToggleBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  filterToggleText: {
    fontFamily: FONTS.display,
    fontSize: 14,
    color: '#FFFFFF',
  },
  filterDrawer: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    paddingTop: 12,
    gap: 8,
  },
  filterLabel: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.9,
    color: '#8E89A3',
    marginTop: 4,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  genreRow: {
    gap: 7,
  },
  miniChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  miniChipText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12,
  },
  resetFiltersBtn: {
    alignSelf: 'flex-end',
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  resetFiltersText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12,
    color: '#E4E4E7',
  },
  paginationRow: {
    marginTop: 14,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
  },
  pageBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 9,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
  },
  pageBtnDisabled: {
    opacity: 0.4,
  },
  pageBtnText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
    color: '#FFFFFF',
  },
  pageIndicator: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
    color: '#A1A1AA',
  },
  emptyBox: {
    paddingVertical: 42,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontFamily: FONTS.display,
    fontSize: 16,
  },
  emptySub: {
    fontFamily: FONTS.body,
    fontSize: 13,
  },
});
