import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { mobileApi } from '../api/client';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, formatTypeBadge, GENRES_BY_TYPE, getTheme } from '../theme/tokens';
import { CatalogResultItem, MediaType } from '../types';
import { CheckIcon, PlusIcon, SearchIcon } from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

const MEDIA_TYPES: Array<{ key: MediaType; label: string }> = [
  { key: 'anime', label: 'Anime' },
  { key: 'manga', label: 'Manga' },
  { key: 'novel', label: 'Light Novel' },
  { key: 'movie', label: 'TV & Movies' },
  { key: 'music', label: 'Music' },
];

export function AddTitleScreen({ navigation }: { navigation: any }) {
  const { logs, incognitoUnlocked, addCatalogItem, showToast } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [mediaType, setMediaType] = useState<MediaType>('anime');
  const [genre, setGenre] = useState('all');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CatalogResultItem[]>([]);
  const [suggestions, setSuggestions] = useState<CatalogResultItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [addingKey, setAddingKey] = useState<string | null>(null);

  const savedKeys = useMemo(() => {
    const s = new Set<string>();
    for (const l of logs) {
      s.add(`${l.media.media_type}:${l.media.external_id}`);
    }
    return s;
  }, [logs]);

  const fetchCatalog = useCallback(
    async (opts: { q: string; type: MediaType; g: string; p: number; append: boolean }) => {
      if (opts.append) setLoadingMore(true);
      else setLoading(true);
      setErrorMsg('');
      try {
        const res = await mobileApi.searchCatalog({
          q: opts.q,
          type: opts.type,
          genre: opts.g,
          page: opts.p,
        });
        const items = res.results || [];
        setHasNextPage(Boolean(res.has_next_page));
        setPage(opts.p);
        setResults((prev) => {
          if (!opts.append) return items;
          const seen = new Set(prev.map((x) => `${x.media_type}:${x.external_id}`));
          const merged = [...prev];
          for (const it of items) {
            const k = `${it.media_type}:${it.external_id}`;
            if (!seen.has(k)) {
              seen.add(k);
              merged.push(it);
            }
          }
          return merged;
        });
      } catch (err: any) {
        setErrorMsg(err?.message || 'Unable to load catalog right now.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    fetchCatalog({ q: query, type: mediaType, g: genre, p: 1, append: false });
  }, [mediaType, genre]);

  useEffect(() => {
    mobileApi
      .getSuggestions(incognitoUnlocked, 9)
      .then((res) => setSuggestions(res.suggestions || []))
      .catch(() => setSuggestions([]));
  }, [incognitoUnlocked]);

  const handleAdd = async (item: CatalogResultItem) => {
    const k = `${item.media_type}:${item.external_id}`;
    if (savedKeys.has(k) || addingKey === k) return;
    setAddingKey(k);
    try {
      await addCatalogItem(item);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast(`Added "${item.media_title}" to library`, 'success');
    } catch {
      showToast('Could not add title', 'error');
    } finally {
      setAddingKey(null);
    }
  };

  const posterH = Math.round(resp.cardWidth * 1.44);

  const renderCard = (item: CatalogResultItem) => {
    const k = `${item.media_type}:${item.external_id}`;
    const inLib = savedKeys.has(k);
    const busy = addingKey === k;
    return (
      <View style={{ width: resp.cardWidth }}>
        <View
          style={[
            styles.poster,
            {
              width: resp.cardWidth,
              height: posterH,
              backgroundColor: theme.surface2,
              borderColor: theme.border,
            },
          ]}
        >
          {item.media_image ? (
            <Image
              source={{ uri: item.media_image }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={140}
            />
          ) : null}
          <View style={styles.typeTag}>
            <Text style={styles.typeTagText}>{formatTypeBadge(item.media_type)}</Text>
          </View>
        </View>
        <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={2}>
          {item.media_title}
        </Text>
        <Pressable
          style={[
            styles.addCardBtn,
            {
              backgroundColor: inLib ? theme.surface2 : theme.accent,
              borderColor: inLib ? theme.borderStrong : theme.accent,
            },
          ]}
          disabled={inLib || busy}
          onPress={() => handleAdd(item)}
        >
          {inLib ? (
            <>
              <CheckIcon size={12} color={theme.success} />
              <Text style={[styles.addCardBtnText, { color: theme.success }]}>Saved</Text>
            </>
          ) : (
            <>
              <PlusIcon size={12} color="#fff" />
              <Text style={styles.addCardBtnText}>{busy ? '…' : 'Add'}</Text>
            </>
          )}
        </Pressable>
      </View>
    );
  };

  const genres = GENRES_BY_TYPE[mediaType] || [];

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
      <Text style={[styles.pageTitle, { color: theme.text }]}>Add Title</Text>
      <Text style={[styles.pageSub, { color: theme.textMuted }]}>
        Search Anime, Manga, Light Novels, TV & Movies, and Music
      </Text>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeRow}>
        {MEDIA_TYPES.map((t) => {
          const active = mediaType === t.key;
          return (
            <Pressable
              key={t.key}
              style={[
                styles.typeBtn,
                {
                  backgroundColor: active ? theme.accent : theme.surface,
                  borderColor: active ? theme.accent : theme.border,
                },
              ]}
              onPress={() => {
                setMediaType(t.key);
                setGenre('all');
              }}
            >
              <Text style={[styles.typeBtnText, { color: active ? '#fff' : theme.textMuted }]}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.searchRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <SearchIcon size={16} color="#8E89A3" />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={`Search ${MEDIA_TYPES.find((t) => t.key === mediaType)?.label.toLowerCase()}...`}
          placeholderTextColor="#767289"
          style={styles.searchInput}
          returnKeyType="search"
          onSubmitEditing={() => fetchCatalog({ q: query, type: mediaType, g: genre, p: 1, append: false })}
        />
        <Pressable
          style={[styles.goBtn, { backgroundColor: theme.accent }]}
          onPress={() => fetchCatalog({ q: query, type: mediaType, g: genre, p: 1, append: false })}
        >
          <Text style={styles.goBtnText}>Go</Text>
        </Pressable>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.genreRow}>
        <Pressable
          style={[
            styles.genreChip,
            {
              backgroundColor: genre === 'all' ? theme.accentSoft : theme.surface,
              borderColor: genre === 'all' ? theme.accentBorder : theme.border,
            },
          ]}
          onPress={() => setGenre('all')}
        >
          <Text style={[styles.genreChipText, { color: genre === 'all' ? theme.accentText : theme.textMuted }]}>
            All Genres
          </Text>
        </Pressable>
        {genres.map((g) => {
          const active = genre === g;
          return (
            <Pressable
              key={g}
              style={[
                styles.genreChip,
                {
                  backgroundColor: active ? theme.accentSoft : theme.surface,
                  borderColor: active ? theme.accentBorder : theme.border,
                },
              ]}
              onPress={() => setGenre(g)}
            >
              <Text style={[styles.genreChipText, { color: active ? theme.accentText : theme.textMuted }]}>
                {g}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Suggested For You (only shown inside Add Title page, matching user spec 1:1) */}
      {suggestions.length > 0 && !query.trim() && genre === 'all' && (
        <View style={styles.suggestSection}>
          <Text style={[styles.sectionLabel, { color: theme.text }]}>Suggested For You</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: resp.gridGap }}>
            {suggestions.map((s) => (
              <View key={`${s.media_type}:${s.external_id}`}>{renderCard(s)}</View>
            ))}
          </ScrollView>
        </View>
      )}

      <Text style={[styles.sectionLabel, { color: theme.text, marginTop: 14 }]}>
        {query.trim() ? `Results for "${query.trim()}"` : 'Discover Catalog'}
      </Text>

      {!!errorMsg && <Text style={styles.errText}>{errorMsg}</Text>}
      {loading && <ActivityIndicator color={theme.accentText} style={{ marginVertical: 20 }} />}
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
        key={`add-${resp.gridColumns}`}
        data={results}
        keyExtractor={(item) => `${item.media_type}:${item.external_id}`}
        numColumns={resp.gridColumns}
        ListHeaderComponent={headerNode}
        showsVerticalScrollIndicator={false}
        columnWrapperStyle={{
          paddingHorizontal: resp.gutter,
          gap: resp.gridGap,
          marginBottom: 16,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        }}
        contentContainerStyle={{ paddingBottom: resp.bottomDockInset }}
        renderItem={({ item }) => renderCard(item)}
        ListFooterComponent={
          hasNextPage ? (
            <Pressable
              style={[styles.loadMoreBtn, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}
              disabled={loadingMore}
              onPress={() => fetchCatalog({ q: query, type: mediaType, g: genre, p: page + 1, append: true })}
            >
              {loadingMore ? (
                <ActivityIndicator color={theme.accentText} size="small" />
              ) : (
                <Text style={styles.loadMoreText}>Load More Titles</Text>
              )}
            </Pressable>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerWrap: { paddingTop: 14, paddingBottom: 12 },
  pageTitle: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 24,
    letterSpacing: -0.4,
  },
  pageSub: {
    fontFamily: FONTS.body,
    fontSize: 13,
    marginTop: 2,
    marginBottom: 14,
  },
  typeRow: {
    gap: 8,
    marginBottom: 12,
  },
  typeBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
  },
  typeBtnText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
  },
  searchRow: {
    height: 46,
    borderRadius: 10,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    fontFamily: FONTS.body,
    fontSize: 14,
    color: '#FFFFFF',
  },
  goBtn: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  goBtnText: {
    fontFamily: FONTS.display,
    fontSize: 13,
    color: '#fff',
  },
  genreRow: {
    gap: 7,
    marginBottom: 14,
  },
  genreChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  genreChipText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12,
  },
  suggestSection: {
    marginTop: 4,
    marginBottom: 8,
  },
  sectionLabel: {
    fontFamily: FONTS.display,
    fontSize: 16,
    marginBottom: 10,
  },
  poster: {
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  typeTag: {
    position: 'absolute',
    top: 6,
    left: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: 'rgba(9,9,13,0.84)',
  },
  typeTagText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 8.5,
    color: '#F5F3FF',
  },
  cardTitle: {
    marginTop: 6,
    fontFamily: FONTS.display,
    fontSize: 12,
    lineHeight: 15.5,
    minHeight: 31,
  },
  addCardBtn: {
    marginTop: 6,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  addCardBtnText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 11.5,
    color: '#FFFFFF',
  },
  errText: {
    fontFamily: FONTS.bodyMedium,
    fontSize: 13,
    color: '#FCA5A5',
    marginBottom: 10,
  },
  loadMoreBtn: {
    alignSelf: 'center',
    marginTop: 8,
    marginBottom: 16,
    height: 42,
    paddingHorizontal: 22,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadMoreText: {
    fontFamily: FONTS.display,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
});
