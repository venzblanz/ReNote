import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { mobileApi } from '../api/client';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, GENRES_BY_TYPE, getTheme, normalizeStatusGroup } from '../theme/tokens';
import { FolderVisibility, MediaType, ViewMode } from '../types';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CloseIcon,
  EditIcon,
  FilterIcon,
  PlusIcon,
  QrIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
  ViewModeIcon,
} from '../components/Icons';
import { MediaCard } from '../components/MediaCard';
import { TopHeader } from '../components/TopHeader';

const STATUS_TABS = ['All', 'Watching', 'Completed', 'On-Hold', 'Dropped', 'Planned'];
const SORT_OPTIONS = [
  { key: 'recent', label: 'Recently Added' },
  { key: 'rating_desc', label: 'Rating (High–Low)' },
  { key: 'rating_asc', label: 'Rating (Low–High)' },
  { key: 'title_asc', label: 'Name (A–Z)' },
  { key: 'title_desc', label: 'Name (Z–A)' },
] as const;
type SortKey = (typeof SORT_OPTIONS)[number]['key'];
const VIEW_MODES: ViewMode[] = ['grid', 'compact', 'list-img', 'list-text'];

export function FolderDetailScreen({ route, navigation }: { route: any; navigation: any }) {
  const { folderId } = route.params || {};
  const {
    folders,
    logs,
    getFolderLogs,
    incognitoUnlocked,
    viewMode,
    setViewMode,
    apiBaseUrl,
    updateFolder,
    deleteFolder,
    addToFolder,
    removeFromFolder,
    isNewItem,
    showToast,
  } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const folder = useMemo(() => folders.find((f) => f.id === folderId) || null, [folders, folderId]);
  const folderLogs = useMemo(() => (folder ? getFolderLogs(folder.id) : []), [folder, getFolderLogs]);

  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [searchText, setSearchText] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [formatFilter, setFormatFilter] = useState('all');
  const [minRating, setMinRating] = useState<number>(0);
  const [yearFilter, setYearFilter] = useState('all');
  const [genreFilter, setGenreFilter] = useState('all');
  const [editMode, setEditMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editVis, setEditVis] = useState<FolderVisibility>('private');
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importType, setImportType] = useState<MediaType>('anime');
  const [importBusy, setImportBusy] = useState(false);

  const availableGenres = useMemo(() => {
    const s = new Set<string>();
    for (const l of folderLogs) {
      for (const g of l.media.genre || []) s.add(g);
    }
    if (s.size === 0) return GENRES_BY_TYPE.anime.slice(0, 14);
    return Array.from(s).sort();
  }, [folderLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = folderLogs.filter((l) => {
      if (statusFilter !== 'All' && normalizeStatusGroup(l.status) !== statusFilter) return false;
      if (formatFilter !== 'all' && l.media.media_type !== formatFilter) return false;
      if (minRating > 0 && (l.personal_rate || 0) < minRating) return false;
      if (yearFilter !== 'all') {
        const y = parseInt((l.media.media_release_date || '').slice(0, 4), 10);
        if (yearFilter === 'older') {
          if (!Number.isFinite(y) || y >= 2020) return false;
        } else if (String(y) !== yearFilter) {
          return false;
        }
      }
      if (genreFilter !== 'all' && !(l.media.genre || []).includes(genreFilter)) return false;
      if (q && !l.media.media_title.toLowerCase().includes(q)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'rating_desc') return (b.personal_rate || 0) - (a.personal_rate || 0);
      if (sortBy === 'rating_asc') return (a.personal_rate || 99) - (b.personal_rate || 99);
      if (sortBy === 'title_asc') return a.media.media_title.localeCompare(b.media.media_title);
      if (sortBy === 'title_desc') return b.media.media_title.localeCompare(a.media.media_title);
      return (b.date_added || '').localeCompare(a.date_added || '');
    });
    return list;
  }, [folderLogs, statusFilter, formatFilter, minRating, yearFilter, genreFilter, searchText, sortBy]);

  const hasActiveFilters =
    formatFilter !== 'all' ||
    minRating > 0 ||
    yearFilter !== 'all' ||
    genreFilter !== 'all' ||
    statusFilter !== 'All' ||
    searchText.trim().length > 0;

  const cycleSort = () => {
    const idx = SORT_OPTIONS.findIndex((o) => o.key === sortBy);
    setSortBy(SORT_OPTIONS[(idx + 1) % SORT_OPTIONS.length].key);
  };

  const availableToAdd = useMemo(() => {
    const inSet = new Set(folderLogs.map((l) => l.id));
    const q = addSearch.trim().toLowerCase();
    return logs.filter(
      (l) => !inSet.has(l.id) && (!q || l.media.media_title.toLowerCase().includes(q))
    );
  }, [logs, folderLogs, addSearch]);

  if (!folder) {
    return (
      <View style={[styles.root, { backgroundColor: theme.bg }]}>
        <TopHeader
          onBrandPress={() => navigation.navigate('Home')}
          onBellPress={() => navigation.navigate('Notifications')}
          onAvatarPress={() => navigation.navigate('Profile')}
        />
        <View style={styles.missingWrap}>
          <Text style={[styles.missingText, { color: theme.text }]}>Collection not found</Text>
          <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
            <ChevronLeftIcon size={15} color="#fff" />
            <Text style={styles.backText}>Back</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const isReserved = folder.name === 'Favorites' || folder.name === 'Secret Favorites';
  const shareUrl = folder.share_token ? `${apiBaseUrl}/s/folder/${folder.share_token}/` : '';
  const qrImageUrl = folder.share_token ? `${apiBaseUrl}/s/folder/${folder.share_token}/qr.png` : '';
  const isGrid = viewMode === 'grid';
  const numCols = isGrid ? resp.gridColumns : 1;

  const openSettingsModal = () => {
    setEditName(folder.name);
    setEditDesc(folder.description || '');
    setEditVis(folder.visibility);
    setSettingsOpen(true);
  };

  const handleSaveSettings = async () => {
    await updateFolder(folder.id, {
      name: isReserved ? folder.name : editName.trim() || folder.name,
      description: editDesc.trim(),
      visibility: folder.is_secret ? 'private' : editVis,
    });
    setSettingsOpen(false);
    showToast('Folder updated', 'success');
  };

  const handleDeleteFolder = () => {
    Alert.alert('Delete folder?', `Delete "${folder.name}"? Titles stay in your library.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteFolder(folder.id);
          showToast('Folder deleted', 'info');
          navigation.goBack();
        },
      },
    ]);
  };

  const handleBulkRemove = async () => {
    for (const id of selectedIds) {
      await removeFromFolder(folder.id, id);
    }
    setSelectedIds([]);
    setEditMode(false);
    showToast('Removed selected titles', 'info');
  };

  const handleStartFolderImport = async () => {
    if (!importText.trim()) {
      showToast('Paste a list of titles first', 'error');
      return;
    }
    if (folder.id < 0) {
      showToast('Wait for folder to sync before importing', 'error');
      return;
    }
    setImportBusy(true);
    try {
      const res = await mobileApi.startFolderImport(folder.id, {
        media_type: importType,
        text: importText,
        skip_if_in_other_folder: true,
      });
      setImportText('');
      setImportModalOpen(false);
      showToast('Folder import started!', 'success');
      navigation.navigate('ImportJobDetail', { jobId: res.job.id });
    } catch (err: any) {
      showToast(err?.message || 'Unable to start folder import', 'error');
    } finally {
      setImportBusy(false);
    }
  };

  const headerNode = (
    <View
      style={[
        styles.headerWrap,
        {
          paddingHorizontal: resp.gutter,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        },
      ]}
    >
      <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
        <ChevronLeftIcon size={15} color="#E4E4E7" />
        <Text style={styles.backText}>Collections</Text>
      </Pressable>

      <Text style={[styles.folderTitle, { color: theme.text }]}>{folder.name}</Text>

      {/* Visibility badge + quick share controls directly below title (matching web 1:1) */}
      <View style={styles.visActionRow}>
        <View style={styles.visChip}>
          <View
            style={[
              styles.visDot,
              {
                backgroundColor:
                  folder.visibility === 'public'
                    ? theme.success
                    : folder.visibility === 'unlisted'
                      ? theme.warning
                      : '#71717A',
              },
            ]}
          />
          <Text style={styles.visChipText}>{folder.visibility.toUpperCase()}</Text>
        </View>

        {!folder.is_secret && folder.visibility !== 'private' && !!shareUrl && (
          <>
            <Pressable
              style={styles.miniActionBtn}
              onPress={async () => {
                await Clipboard.setStringAsync(shareUrl);
                showToast('Share link copied', 'success');
              }}
            >
              <Text style={styles.miniActionText}>Copy Link</Text>
            </Pressable>
            <Pressable style={styles.miniActionBtn} onPress={() => setQrModalOpen(true)}>
              <QrIcon size={13} color="#E4E4E7" />
              <Text style={styles.miniActionText}>QR Card</Text>
            </Pressable>
          </>
        )}
      </View>

      {!!folder.description && <Text style={styles.folderDesc}>{folder.description}</Text>}

      {/* Unified Squircle Action Buttons (full-width + Add Titles, 2-col row below, visible Delete label) */}
      <Pressable
        style={[styles.primaryFullBtn, { backgroundColor: theme.accent }]}
        onPress={() => setAddModalOpen(true)}
      >
        <PlusIcon size={16} color="#fff" />
        <Text style={styles.primaryFullText}>Add Titles</Text>
      </Pressable>

      <View style={styles.secondaryGrid}>
        <Pressable
          style={[styles.secBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
          onPress={() => setImportModalOpen(true)}
        >
          <UploadIcon size={14} color="#E4E4E7" />
          <Text style={styles.secBtnText}>Import List</Text>
        </Pressable>
        <Pressable
          style={[styles.secBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
          onPress={openSettingsModal}
        >
          <Text style={styles.secBtnText}>Rename / Share</Text>
        </Pressable>
        <Pressable
          style={[
            styles.secBtn,
            {
              backgroundColor: editMode ? theme.accentSoft : theme.surface,
              borderColor: editMode ? theme.accentBorder : theme.border,
            },
          ]}
          onPress={() => {
            setEditMode((m) => !m);
            setSelectedIds([]);
          }}
        >
          <EditIcon size={14} color={editMode ? theme.accentText : '#E4E4E7'} />
          <Text style={[styles.secBtnText, editMode && { color: theme.accentText }]}>
            {editMode ? 'Done' : 'Edit'}
          </Text>
        </Pressable>
        {!isReserved && (
          <Pressable style={styles.deleteSquircleBtn} onPress={handleDeleteFolder}>
            <TrashIcon size={14} color="#FCA5A5" />
            <Text style={styles.deleteSquircleText}>Delete</Text>
          </Pressable>
        )}
      </View>

      {editMode && (
        <View style={[styles.bulkBar, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}>
          <Text style={styles.bulkText}>{selectedIds.length} selected</Text>
          <Pressable
            style={[styles.bulkDelBtn, selectedIds.length === 0 && { opacity: 0.4 }]}
            disabled={selectedIds.length === 0}
            onPress={handleBulkRemove}
          >
            <Text style={styles.bulkDelText}>Remove Selected</Text>
          </Pressable>
        </View>
      )}

      {/* Status + View Mode + Sort Control Box */}
      <View style={[styles.filterBar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.statusRow}>
          {STATUS_TABS.map((s) => {
            const active = statusFilter === s;
            return (
              <Pressable
                key={s}
                style={({ pressed }) => [
                  styles.statusBtn,
                  {
                    backgroundColor: active ? theme.accent : theme.surface2,
                    borderColor: active ? theme.accent : theme.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
                onPress={() => setStatusFilter(s)}
              >
                <Text style={[styles.statusBtnText, { color: active ? '#fff' : theme.textMuted }]}>
                  {s}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.viewRow}>
          <View style={[styles.viewGroup, { backgroundColor: '#0C0B13', borderColor: theme.border }]}>
            {VIEW_MODES.map((vm) => {
              const active = viewMode === vm;
              return (
                <Pressable
                  key={vm}
                  style={({ pressed }) => [
                    styles.viewBtn,
                    active && { backgroundColor: theme.surface3 },
                    pressed && { opacity: 0.7 },
                  ]}
                  onPress={() => setViewMode(vm)}
                >
                  <ViewModeIcon mode={vm} size={15} color={active ? '#fff' : '#8E89A3'} />
                </Pressable>
              );
            })}
          </View>
          <Pressable
            style={({ pressed }) => [
              styles.sortBtn,
              {
                backgroundColor: theme.surface2,
                borderColor: theme.border,
                opacity: pressed ? 0.72 : 1,
              },
            ]}
            onPress={cycleSort}
          >
            <Text style={styles.sortBtnText} numberOfLines={1}>
              {SORT_OPTIONS.find((o) => o.key === sortBy)?.label}
            </Text>
            <ChevronDownIcon size={14} color="#A1A1AA" />
          </Pressable>
        </View>
      </View>

      {/* Search & Collapsible Filters Box (matching Library & Web Folder Detail 1:1) */}
      <View style={[styles.filterBar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={[styles.searchInputRow, { backgroundColor: theme.surface2, borderColor: theme.border }]}>
          <SearchIcon size={16} color="#8E89A3" />
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder="Search titles in this collection..."
            placeholderTextColor="#767289"
            style={styles.searchInput}
          />
          {searchText.length > 0 && (
            <Pressable hitSlop={8} onPress={() => setSearchText('')}>
              <CloseIcon size={14} color="#8E89A3" />
            </Pressable>
          )}
        </View>

        <View style={styles.searchBtnRow}>
          <Pressable
            style={({ pressed }) => [
              styles.filterToggleBtn,
              {
                backgroundColor: filtersOpen || hasActiveFilters ? theme.accentSoft : theme.surface2,
                borderColor: filtersOpen || hasActiveFilters ? theme.accentBorder : theme.border,
                opacity: pressed ? 0.72 : 1,
              },
            ]}
            onPress={() => setFiltersOpen((o) => !o)}
          >
            <FilterIcon size={14} color="#fff" />
            <Text style={styles.filterToggleText}>Filters</Text>
            <ChevronDownIcon size={13} color="#D4D4D8" />
          </Pressable>
          <Text style={styles.countText}>
            {filteredLogs.length} {filteredLogs.length === 1 ? 'title' : 'titles'}
          </Text>
        </View>

        {filtersOpen && (
          <View style={styles.filterDrawer}>
            <Text style={styles.filterLabel}>FORMAT</Text>
            <View style={styles.chipWrap}>
              {['all', 'anime', 'manga', 'movie', 'novel', 'music'].map((f) => {
                const active = formatFilter === f;
                return (
                  <Pressable
                    key={f}
                    style={({ pressed }) => [
                      styles.miniChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                    onPress={() => setFormatFilter(f)}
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
                    style={({ pressed }) => [
                      styles.miniChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                    onPress={() => setMinRating(r)}
                  >
                    <Text style={[styles.miniChipText, { color: active ? '#fff' : theme.textMuted }]}>
                      {r === 0 ? 'Any' : `${r}+ Stars`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.filterLabel}>YEAR</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.genreRow}>
              {['all', '2026', '2025', '2024', '2023', '2022', '2021', '2020', 'older'].map((yr) => {
                const active = yearFilter === yr;
                return (
                  <Pressable
                    key={yr}
                    style={({ pressed }) => [
                      styles.miniChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                    onPress={() => setYearFilter(yr)}
                  >
                    <Text style={[styles.miniChipText, { color: active ? '#fff' : theme.textMuted }]}>
                      {yr === 'all' ? 'All Years' : yr === 'older' ? 'Older' : yr}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={styles.filterLabel}>GENRE</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.genreRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.miniChip,
                  {
                    backgroundColor: genreFilter === 'all' ? theme.accent : theme.surface2,
                    borderColor: genreFilter === 'all' ? theme.accent : theme.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
                onPress={() => setGenreFilter('all')}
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
                    style={({ pressed }) => [
                      styles.miniChip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                    onPress={() => setGenreFilter(g)}
                  >
                    <Text style={[styles.miniChipText, { color: active ? '#fff' : theme.textMuted }]}>
                      {g}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              style={({ pressed }) => [styles.resetFiltersBtn, pressed && { opacity: 0.72 }]}
              onPress={() => {
                setFormatFilter('all');
                setMinRating(0);
                setYearFilter('all');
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
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <TopHeader
        onBrandPress={() => navigation.navigate('Home')}
        onBellPress={() => navigation.navigate('Notifications')}
        onAvatarPress={() => navigation.navigate('Profile')}
      />
      <FlatList
        key={`fd-${numCols}-${viewMode}`}
        data={filteredLogs}
        keyExtractor={(item) => String(item.id)}
        numColumns={numCols}
        ListHeaderComponent={headerNode}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={9}
        maxToRenderPerBatch={9}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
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
        renderItem={({ item }) => {
          const isSel = selectedIds.includes(item.id);
          return (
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
                selectable={editMode}
                selected={isSel}
                onPress={() => {
                  if (editMode) {
                    setSelectedIds((prev) =>
                      prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
                    );
                  } else {
                    navigation.navigate('MediaDetail', { logId: item.id });
                  }
                }}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>Empty collection</Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Tap + Add Titles or Import List to populate this folder.
            </Text>
          </View>
        }
      />

      {/* Add Titles from Library Modal */}
      <Modal visible={addModalOpen} transparent animationType="slide" onRequestClose={() => setAddModalOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setAddModalOpen(false)}>
          <Pressable
            style={[styles.sheetCard, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHead}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>Add Titles to {folder.name}</Text>
              <Pressable onPress={() => setAddModalOpen(false)}>
                <CloseIcon size={18} color="#A1A1AA" />
              </Pressable>
            </View>
            <TextInput
              value={addSearch}
              onChangeText={setAddSearch}
              placeholder="Search your saved titles..."
              placeholderTextColor="#71717A"
              style={styles.input}
            />
            <ScrollView style={{ maxHeight: 360, marginTop: 10 }} showsVerticalScrollIndicator={false}>
              {availableToAdd.map((l) => (
                <Pressable
                  key={l.id}
                  style={styles.pickRow}
                  onPress={async () => {
                    await addToFolder(folder.id, l.id);
                    showToast(`Added "${l.media.media_title}"`, 'success');
                  }}
                >
                  <Text style={styles.pickRowTitle} numberOfLines={1}>
                    {l.media.media_title}
                  </Text>
                  <View style={[styles.pickAddChip, { backgroundColor: theme.accent }]}>
                    <PlusIcon size={13} color="#fff" />
                  </View>
                </Pressable>
              ))}
              {availableToAdd.length === 0 && (
                <Text style={styles.emptyModalText}>No more titles available to add.</Text>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Rename / Share Matte Obsidian Modal */}
      <Modal visible={settingsOpen} transparent animationType="fade" onRequestClose={() => setSettingsOpen(false)}>
        <Pressable style={styles.centerBackdrop} onPress={() => setSettingsOpen(false)}>
          <Pressable
            style={[styles.centerCard, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHead}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>Folder Settings & Share</Text>
              <Pressable onPress={() => setSettingsOpen(false)}>
                <CloseIcon size={18} color="#A1A1AA" />
              </Pressable>
            </View>
            <Text style={styles.fieldLabel}>FOLDER NAME</Text>
            <TextInput
              value={editName}
              onChangeText={setEditName}
              editable={!isReserved}
              style={[styles.input, isReserved && { opacity: 0.6 }]}
            />
            <Text style={styles.fieldLabel}>DESCRIPTION</Text>
            <TextInput
              value={editDesc}
              onChangeText={setEditDesc}
              multiline
              style={[styles.input, { height: 74, textAlignVertical: 'top', paddingTop: 10 }]}
            />
            {!folder.is_secret && (
              <>
                <Text style={styles.fieldLabel}>VISIBILITY</Text>
                <View style={styles.visRow}>
                  {(['private', 'unlisted', 'public'] as FolderVisibility[]).map((v) => {
                    const active = editVis === v;
                    return (
                      <Pressable
                        key={v}
                        style={[
                          styles.visOpt,
                          {
                            backgroundColor: active ? theme.accentSoft : theme.surface2,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setEditVis(v)}
                      >
                        <Text style={[styles.visOptText, { color: active ? theme.accentText : theme.textMuted }]}>
                          {v.charAt(0).toUpperCase() + v.slice(1)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            )}
            <View style={styles.modalActions}>
              <Pressable style={styles.ghostBtn} onPress={() => setSettingsOpen(false)}>
                <Text style={styles.ghostText}>Cancel</Text>
              </Pressable>
              <Pressable style={[styles.saveBtn, { backgroundColor: theme.accent }]} onPress={handleSaveSettings}>
                <Text style={styles.saveText}>Save Changes</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Folder Import Modal */}
      <Modal visible={importModalOpen} transparent animationType="fade" onRequestClose={() => setImportModalOpen(false)}>
        <Pressable style={styles.centerBackdrop} onPress={() => setImportModalOpen(false)}>
          <Pressable
            style={[styles.centerCard, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.sheetHead}>
              <Text style={[styles.sheetTitle, { color: theme.text }]}>Import List into {folder.name}</Text>
              <Pressable onPress={() => setImportModalOpen(false)}>
                <CloseIcon size={18} color="#A1A1AA" />
              </Pressable>
            </View>
            <Text style={styles.importHint}>
              Checks your existing library first (zero API calls), skips titles already in another custom folder, and fetches missing titles from catalog automatically.
            </Text>
            <View style={styles.visRow}>
              {(['anime', 'manga', 'novel', 'movie', 'music'] as MediaType[]).map((t) => {
                const active = importType === t;
                return (
                  <Pressable
                    key={t}
                    style={[
                      styles.visOpt,
                      {
                        backgroundColor: active ? theme.accentSoft : theme.surface2,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => setImportType(t)}
                  >
                    <Text style={[styles.visOptText, { color: active ? theme.accentText : theme.textMuted }]}>
                      {t === 'movie' ? 'Movie' : t.charAt(0).toUpperCase() + t.slice(1)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              value={importText}
              onChangeText={setImportText}
              placeholder="Paste one title per line (or Markdown / ReNote list)..."
              placeholderTextColor="#71717A"
              multiline
              style={[styles.input, { height: 120, marginTop: 12, textAlignVertical: 'top', paddingTop: 10 }]}
            />
            <View style={styles.modalActions}>
              <Pressable style={styles.ghostBtn} onPress={() => setImportModalOpen(false)}>
                <Text style={styles.ghostText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.saveBtn, { backgroundColor: theme.accent }]}
                disabled={importBusy}
                onPress={handleStartFolderImport}
              >
                {importBusy ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.saveText}>Start Import</Text>
                )}
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Folder QR Card Modal */}
      <Modal visible={qrModalOpen} transparent animationType="fade" onRequestClose={() => setQrModalOpen(false)}>
        <Pressable style={styles.centerBackdrop} onPress={() => setQrModalOpen(false)}>
          <Pressable
            style={[styles.centerCard, { backgroundColor: theme.surface, borderColor: theme.borderStrong, alignItems: 'center' }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.sheetTitle, { color: theme.text, marginBottom: 12 }]}>{folder.name} QR Card</Text>
            {!!qrImageUrl && (
              <Image
                source={{ uri: qrImageUrl }}
                style={{ width: 252, height: 324, borderRadius: 12 }}
                contentFit="contain"
              />
            )}
            <Pressable
              style={[styles.saveBtn, { backgroundColor: theme.accent, marginTop: 14, width: '100%', alignItems: 'center' }]}
              onPress={() => setQrModalOpen(false)}
            >
              <Text style={styles.saveText}>Close</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  missingWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  missingText: { fontFamily: FONTS.display, fontSize: 18 },
  headerWrap: { paddingTop: 12, paddingBottom: 14 },
  backBtn: {
    alignSelf: 'flex-start',
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 9,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 14,
  },
  backText: { fontFamily: FONTS.bodySemi, fontSize: 12.5, color: '#E4E4E7' },
  folderTitle: { fontFamily: FONTS.displayHeavy, fontSize: 26, lineHeight: 31, letterSpacing: -0.5 },
  visActionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 10 },
  visChip: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(16,185,129,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.28)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  visDot: { width: 6, height: 6, borderRadius: 3 },
  visChipText: { fontFamily: FONTS.bodyBold, fontSize: 11, letterSpacing: 0.6, color: '#E4E4E7' },
  miniActionBtn: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  miniActionText: { fontFamily: FONTS.bodySemi, fontSize: 11.5, color: '#E4E4E7' },
  folderDesc: { marginTop: 10, fontFamily: FONTS.body, fontSize: 13.5, color: '#A1A1AA', lineHeight: 19 },
  primaryFullBtn: {
    marginTop: 14,
    width: '100%',
    height: 46,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryFullText: { fontFamily: FONTS.display, fontSize: 14.5, color: '#fff' },
  secondaryGrid: {
    marginTop: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  secBtn: {
    flexBasis: '48%',
    flexGrow: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secBtnText: { fontFamily: FONTS.display, fontSize: 13, color: '#FFFFFF' },
  deleteSquircleBtn: {
    flexBasis: '48%',
    flexGrow: 1,
    height: 42,
    borderRadius: 10,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.32)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  deleteSquircleText: { fontFamily: FONTS.display, fontSize: 13, color: '#FCA5A5' },
  bulkBar: {
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bulkText: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#fff' },
  bulkDelBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    justifyContent: 'center',
  },
  bulkDelText: { fontFamily: FONTS.bodyBold, fontSize: 12, color: '#fff' },
  filterBar: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  statusRow: { gap: 8 },
  statusBtn: {
    height: 34,
    paddingHorizontal: 13,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
  },
  statusBtnText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  viewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  viewGroup: {
    flexDirection: 'row',
    borderRadius: 9,
    borderWidth: 1,
    padding: 3,
    gap: 2,
  },
  viewBtn: { width: 34, height: 30, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  sortBtn: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  sortBtnText: { fontFamily: FONTS.display, fontSize: 12.5, color: '#FFFFFF', flexShrink: 1 },
  searchInputRow: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, fontFamily: FONTS.body, fontSize: 13.5, color: '#FFFFFF' },
  searchBtnRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  filterToggleBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  filterToggleText: { fontFamily: FONTS.display, fontSize: 13.5, color: '#FFFFFF' },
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
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  genreRow: { gap: 7 },
  miniChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  miniChipText: { fontFamily: FONTS.bodySemi, fontSize: 12 },
  resetFiltersBtn: {
    alignSelf: 'flex-end',
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  resetFiltersText: { fontFamily: FONTS.bodySemi, fontSize: 12, color: '#E4E4E7' },
  countText: { fontFamily: FONTS.bodySemi, fontSize: 12.5, color: '#A1A1AA' },
  emptyBox: { paddingVertical: 40, alignItems: 'center', gap: 5 },
  emptyTitle: { fontFamily: FONTS.display, fontSize: 16 },
  emptySub: { fontFamily: FONTS.body, fontSize: 13, textAlign: 'center' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(6,6,10,0.84)', justifyContent: 'flex-end' },
  sheetCard: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderWidth: 1,
    borderBottomWidth: 0,
    padding: 20,
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(6,6,10,0.84)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  centerCard: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
  },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  sheetTitle: { fontFamily: FONTS.display, fontSize: 17 },
  fieldLabel: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.9,
    color: '#A1A1AA',
    marginTop: 10,
    marginBottom: 6,
  },
  input: {
    height: 44,
    borderRadius: 10,
    backgroundColor: '#0B0A12',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    color: '#fff',
    fontFamily: FONTS.body,
    fontSize: 14,
  },
  visRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  visOpt: {
    paddingHorizontal: 11,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  visOptText: { fontFamily: FONTS.bodySemi, fontSize: 12 },
  importHint: { fontFamily: FONTS.body, fontSize: 12.5, color: '#A1A1AA', lineHeight: 18, marginBottom: 12 },
  modalActions: { marginTop: 16, flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  ghostBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    justifyContent: 'center',
  },
  ghostText: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#E4E4E7' },
  saveBtn: { height: 38, paddingHorizontal: 16, borderRadius: 9, justifyContent: 'center' },
  saveText: { fontFamily: FONTS.display, fontSize: 13.5, color: '#fff' },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  pickRowTitle: { flex: 1, fontFamily: FONTS.bodySemi, fontSize: 13.5, color: '#fff', marginRight: 10 },
  pickAddChip: { width: 28, height: 28, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  emptyModalText: { fontFamily: FONTS.body, fontSize: 13, color: '#A1A1AA', textAlign: 'center', paddingVertical: 20 },
});
