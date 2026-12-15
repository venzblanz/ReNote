import React, { useEffect, useMemo, useState } from 'react';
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
import { useIsFocused } from '@react-navigation/native';
import { Image } from 'expo-image';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, formatTypeBadge, getTheme } from '../theme/tokens';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
} from '../components/Icons';
import { MediaCard } from '../components/MediaCard';
import { TopHeader } from '../components/TopHeader';

interface HomeScreenProps {
  navigation: any;
}

const FORMAT_TABS = [
  { key: 'all', label: 'All' },
  { key: 'anime', label: 'Anime' },
  { key: 'manga', label: 'Manga' },
  { key: 'novel', label: 'Novels' },
  { key: 'movie', label: 'TV & Movies' },
  { key: 'music', label: 'Music' },
];

export function HomeScreen({ navigation }: HomeScreenProps) {
  const { logs, incognitoUnlocked, syncNow, isNewItem } = useApp();
  const isFocused = useIsFocused();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [activeFormat, setActiveFormat] = useState('all');
  const [search, setSearch] = useState('');
  const [heroIdx, setHeroIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Top Favorites / Highest Rated hero slides (up to 6)
  const heroSlides = useMemo(() => {
    const sorted = [...logs].sort((a, b) => {
      if (a.is_favorite !== b.is_favorite) return a.is_favorite ? -1 : 1;
      const ra = a.personal_rate || 0;
      const rb = b.personal_rate || 0;
      if (ra !== rb) return rb - ra;
      return b.rewatch_count - a.rewatch_count;
    });
    return sorted.slice(0, 6);
  }, [logs]);

  useEffect(() => {
    if (heroIdx >= heroSlides.length) setHeroIdx(0);
  }, [heroSlides.length, heroIdx]);

  useEffect(() => {
    if (!isFocused || paused || heroSlides.length <= 1) return;
    const t = setInterval(() => {
      setHeroIdx((i) => (i + 1) % heroSlides.length);
    }, 6500);
    return () => clearInterval(t);
  }, [isFocused, paused, heroSlides.length]);

  const currentHero = heroSlides[heroIdx] || null;

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (activeFormat !== 'all' && l.media.media_type !== activeFormat) return false;
      if (q && !l.media.media_title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, activeFormat, search]);

  const onRefresh = async () => {
    setRefreshing(true);
    await syncNow({ silent: false });
    setRefreshing(false);
  };

  const renderHeader = () => (
    <View>
      {/* Black Top Hero Band (1:1 match to ReNote web mobile Dashboard) */}
      <View style={[styles.heroBand, { backgroundColor: theme.heroBg }]}>
        {currentHero?.media.media_image ? (
          <Image
            source={{ uri: currentHero.media.media_image }}
            style={styles.heroBgArt}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        ) : null}
        <View style={styles.heroScrim} />

        <TopHeader
          transparent
          onBrandPress={() => navigation.navigate('Home')}
          onBellPress={() => navigation.navigate('Notifications')}
          onAvatarPress={() => navigation.navigate('Profile')}
        />

        <View
          style={[
            styles.heroContent,
            {
              paddingHorizontal: resp.gutter,
              maxWidth: resp.maxContentWidth,
              alignSelf: 'center',
              width: '100%',
            },
          ]}
        >
          {currentHero ? (
            <>
              <Text style={styles.heroTitle} numberOfLines={2}>
                {currentHero.media.media_title}
              </Text>
              <Text style={styles.heroMetaLine}>
                {formatTypeBadge(currentHero.media.media_type)} · {currentHero.status.toUpperCase()}
                {currentHero.rewatch_count > 0
                  ? ` · ${currentHero.rewatch_count} REWATCH${currentHero.rewatch_count > 1 ? 'ES' : ''}`
                  : ''}
              </Text>

              <View style={styles.heroGenreRow}>
                {(currentHero.media.genre || []).slice(0, 3).map((g, idx) => (
                  <Text key={g} style={styles.heroGenreText}>
                    {g}
                    {idx < Math.min(3, currentHero.media.genre.length) - 1 ? '  /  ' : ''}
                  </Text>
                ))}
                {(currentHero.personal_rate || currentHero.media.media_rate) ? (
                  <View
                    style={[
                      styles.heroRateChip,
                      {
                        backgroundColor: theme.accentSoft,
                        borderColor: theme.accentBorder,
                      },
                    ]}
                  >
                    <StarIcon size={11} color={theme.accentText} />
                    <Text style={styles.heroRateText}>
                      {(currentHero.personal_rate || currentHero.media.media_rate)?.toFixed(1)}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text style={styles.heroDesc} numberOfLines={3}>
                {currentHero.media.media_description || 'No description saved yet.'}
              </Text>

              {/* Spacious gap between description and primary actions matching web */}
              <View style={styles.heroActions}>
                <Pressable
                  style={[styles.heroPrimaryBtn, { backgroundColor: theme.accent }]}
                  onPress={() => navigation.navigate('AddTitle')}
                >
                  <PlusIcon size={15} color="#fff" />
                  <Text style={styles.heroPrimaryBtnText}>Add Title</Text>
                </Pressable>
                <Pressable
                  style={styles.heroSecondaryBtn}
                  onPress={() => navigation.navigate('MediaDetail', { logId: currentHero.id })}
                >
                  <Text style={styles.heroSecondaryBtnText}>Details</Text>
                </Pressable>
              </View>

              {/* Bottom Hero Controls */}
              <View style={styles.heroControlsRow}>
                <Pressable
                  style={styles.topFavBtn}
                  onPress={() => setDropdownOpen((o) => !o)}
                >
                  <Text style={styles.topFavBtnText}>Top Fav</Text>
                  <ChevronDownIcon size={13} color="#D4D4D8" />
                </Pressable>

                <View style={styles.progressTrack}>
                  {heroSlides.map((s, idx) => (
                    <Pressable
                      key={s.id}
                      style={[
                        styles.progressSeg,
                        idx === heroIdx && { backgroundColor: theme.accent },
                      ]}
                      onPress={() => setHeroIdx(idx)}
                    />
                  ))}
                </View>

                <View style={styles.ctrlGroup}>
                  <Pressable style={styles.ctrlCircle} onPress={() => setPaused((p) => !p)}>
                    {paused ? <PlayIcon size={12} color="#fff" /> : <PauseIcon size={12} color="#fff" />}
                  </Pressable>
                  <Pressable
                    style={styles.ctrlCircle}
                    onPress={() => setHeroIdx((i) => (i - 1 + heroSlides.length) % heroSlides.length)}
                  >
                    <ChevronLeftIcon size={15} color="#fff" />
                  </Pressable>
                  <Pressable
                    style={styles.ctrlCircle}
                    onPress={() => setHeroIdx((i) => (i + 1) % heroSlides.length)}
                  >
                    <ChevronRightIcon size={15} color="#fff" />
                  </Pressable>
                </View>
              </View>

              {dropdownOpen && (
                <View style={[styles.dropdownMenu, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}>
                  {heroSlides.map((s, idx) => (
                    <Pressable
                      key={s.id}
                      style={[
                        styles.dropdownRow,
                        idx === heroIdx && { backgroundColor: theme.accentSoft },
                      ]}
                      onPress={() => {
                        setHeroIdx(idx);
                        setDropdownOpen(false);
                      }}
                    >
                      <Text style={[styles.dropdownRank, { color: theme.accentText }]}>
                        0{idx + 1}
                      </Text>
                      <Text style={styles.dropdownTitle} numberOfLines={1}>
                        {s.media.media_title}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          ) : (
            <View style={styles.emptyHero}>
              <Text style={styles.heroTitle}>Your Personal Archive</Text>
              <Text style={styles.heroDesc}>
                Add anime, manga, light novels, movies, TV series, and music to start tracking your library.
              </Text>
              <View style={styles.heroActions}>
                <Pressable
                  style={[styles.heroPrimaryBtn, { backgroundColor: theme.accent }]}
                  onPress={() => navigation.navigate('AddTitle')}
                >
                  <PlusIcon size={15} color="#fff" />
                  <Text style={styles.heroPrimaryBtnText}>Add Your First Title</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </View>

      {/* Format Strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[styles.formatStrip, { borderBottomColor: theme.border }]}
        contentContainerStyle={{ paddingHorizontal: resp.gutter }}
      >
        {FORMAT_TABS.map((t) => {
          const active = activeFormat === t.key;
          return (
            <Pressable
              key={t.key}
              style={[
                styles.formatTab,
                active && { borderBottomColor: theme.accent, backgroundColor: theme.accentSoft },
              ]}
              onPress={() => setActiveFormat(t.key)}
            >
              <Text
                style={[
                  styles.formatTabText,
                  { color: active ? theme.accentText : 'rgba(255,255,255,0.58)' },
                ]}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Section Header + Search */}
      <View
        style={[
          styles.sectionHead,
          {
            paddingHorizontal: resp.gutter,
            maxWidth: resp.maxContentWidth,
            alignSelf: 'center',
            width: '100%',
          },
        ]}
      >
        <View style={styles.eyebrowRow}>
          <View style={[styles.eyebrowBar, { backgroundColor: theme.accent }]} />
          <Text style={[styles.eyebrowText, { color: theme.accentText }]}>
            PICK UP WHERE YOU LEFT OFF
          </Text>
        </View>
        <View style={styles.titleRow}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Your Collection</Text>
          <Pressable onPress={() => navigation.navigate('Library')}>
            <Text style={[styles.viewAllLink, { color: theme.accentText }]}>View all</Text>
          </Pressable>
        </View>

        <View style={[styles.searchBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <SearchIcon size={15} color="#8E89A3" />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Filter your collection..."
            placeholderTextColor="#767289"
            style={styles.searchInput}
          />
        </View>
      </View>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <FlatList
        key={`home-${resp.gridColumns}`}
        data={filteredLogs.slice(0, 36)}
        keyExtractor={(item) => String(item.id)}
        numColumns={resp.gridColumns}
        ListHeaderComponent={renderHeader}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={9}
        maxToRenderPerBatch={9}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accentText} />
        }
        columnWrapperStyle={{
          paddingHorizontal: resp.gutter,
          gap: resp.gridGap,
          marginBottom: 14,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        }}
        contentContainerStyle={{ paddingBottom: resp.bottomDockInset }}
        renderItem={({ item }) => (
          <MediaCard
            log={item}
            viewMode="grid"
            cardWidth={resp.cardWidth}
            incognito={incognitoUnlocked}
            isNew={isNewItem(item.date_added)}
            onPress={() => navigation.navigate('MediaDetail', { logId: item.id })}
          />
        )}
        ListEmptyComponent={
          <View style={[styles.emptyList, { paddingHorizontal: resp.gutter }]}>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>No titles yet</Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Tap + Add Title to search AniList, TMDB, Open Library, or Music.
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  heroBand: {
    position: 'relative',
    overflow: 'hidden',
    paddingBottom: 20,
  },
  heroBgArt: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0.16,
  },
  heroScrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(9, 9, 13, 0.72)',
  },
  heroContent: {
    paddingTop: 18,
  },
  heroTitle: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 28,
    lineHeight: 33,
    color: '#FFFFFF',
    letterSpacing: -0.6,
  },
  heroMetaLine: {
    marginTop: 8,
    fontFamily: FONTS.bodyBold,
    fontSize: 11.5,
    letterSpacing: 1.1,
    color: '#A1A1AA',
  },
  heroGenreRow: {
    marginTop: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  heroGenreText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12.5,
    color: '#CFC9E2',
  },
  heroRateChip: {
    marginLeft: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: 'rgba(139,92,246,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(139,92,246,0.34)',
  },
  heroRateText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 11.5,
    color: '#FFFFFF',
  },
  heroDesc: {
    marginTop: 12,
    fontFamily: FONTS.body,
    fontSize: 13.5,
    lineHeight: 20,
    color: '#D4D0E2',
  },
  heroActions: {
    marginTop: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  heroPrimaryBtn: {
    height: 44,
    paddingHorizontal: 20,
    borderRadius: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  heroPrimaryBtnText: {
    fontFamily: FONTS.display,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
  heroSecondaryBtn: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 11,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  heroSecondaryBtnText: {
    fontFamily: FONTS.display,
    fontSize: 14.5,
    color: '#F5F3FF',
  },
  heroControlsRow: {
    marginTop: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  topFavBtn: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topFavBtnText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
  progressTrack: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  progressSeg: {
    flex: 1,
    height: 3,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  ctrlGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ctrlCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.13)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownMenu: {
    marginTop: 10,
    borderRadius: 11,
    borderWidth: 1,
    padding: 6,
    gap: 2,
  },
  dropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 8,
  },
  dropdownRank: {
    fontFamily: FONTS.bodyBold,
    fontSize: 12,
  },
  dropdownTitle: {
    flex: 1,
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
    color: '#FFFFFF',
  },
  emptyHero: {
    paddingVertical: 14,
  },
  formatStrip: {
    borderBottomWidth: 1,
  },
  formatTab: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  formatTabText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
  },
  sectionHead: {
    paddingTop: 22,
    paddingBottom: 14,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  eyebrowBar: {
    width: 14,
    height: 2,
    borderRadius: 2,
  },
  eyebrowText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10.5,
    letterSpacing: 1.2,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 12,
  },
  sectionTitle: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 22,
    letterSpacing: -0.4,
  },
  viewAllLink: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
  },
  searchBox: {
    height: 42,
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
  emptyList: {
    paddingVertical: 40,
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
    textAlign: 'center',
  },
});
