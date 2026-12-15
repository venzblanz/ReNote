import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Linking,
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
import {
  FONTS,
  formatTypeBadge,
  getTheme,
  STATUS_OPTIONS_BY_TYPE,
} from '../theme/tokens';
import { WatchLink } from '../types';
import {
  CheckIcon,
  ChevronLeftIcon,
  HeartIcon,
  LockIcon,
  StarIcon,
  TrashIcon,
} from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

export function MediaDetailScreen({ route, navigation }: { route: any; navigation: any }) {
  const { logId } = route.params || {};
  const {
    logs,
    folders,
    getLogFolderIds,
    incognitoUnlocked,
    updateLog,
    deleteLog,
    addToFolder,
    removeFromFolder,
    showToast,
  } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const log = useMemo(() => logs.find((l) => l.id === logId) || null, [logs, logId]);
  const memberFolderIds = useMemo(() => (log ? getLogFolderIds(log.id) : []), [log, getLogFolderIds]);

  const [note, setNote] = useState(log?.media_note || '');
  const [watchLinks, setWatchLinks] = useState<WatchLink[]>([]);
  const [extraGenres, setExtraGenres] = useState<string[]>([]);

  useEffect(() => {
    setNote(log?.media_note || '');
  }, [log?.id]);

  useEffect(() => {
    if (!log || log.media_id <= 0) return;
    mobileApi
      .getWatchLinks(log.media_id)
      .then((res) => {
        setWatchLinks(res.watch_links || []);
        if (res.media?.genre?.length) setExtraGenres(res.media.genre);
      })
      .catch(() => {});
  }, [log?.media_id]);

  if (!log) {
    return (
      <View style={[styles.root, { backgroundColor: theme.bg }]}>
        <TopHeader
          onBrandPress={() => navigation.navigate('Home')}
          onBellPress={() => navigation.navigate('Notifications')}
          onAvatarPress={() => navigation.navigate('Profile')}
        />
        <View style={styles.missingWrap}>
          <Text style={[styles.missingText, { color: theme.text }]}>Title not found</Text>
          <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
            <ChevronLeftIcon size={16} color="#fff" />
            <Text style={styles.backBtnText}>Go Back</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const { media } = log;
  const allGenres = Array.from(new Set([...(media.genre || []), ...extraGenres]));
  const statusList = STATUS_OPTIONS_BY_TYPE[media.media_type] || STATUS_OPTIONS_BY_TYPE.anime;
  const customFolders = folders.filter((f) => f.name !== 'Favorites' && f.name !== 'Secret Favorites');

  const handleToggleIncognito = () => {
    const movingToSecret = !log.is_secret;
    Alert.alert(
      movingToSecret ? 'Move to Incognito?' : 'Move back to Normal Library?',
      movingToSecret
        ? `"${media.media_title}" will be hidden from your normal library and public profile.`
        : `"${media.media_title}" will become visible in your normal library again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: async () => {
            await updateLog(log.id, { is_secret: movingToSecret });
            showToast(movingToSecret ? 'Moved to Incognito Mode' : 'Moved to Normal Library', 'success');
            navigation.goBack();
          },
        },
      ]
    );
  };

  const handleDelete = () => {
    Alert.alert(
      'Remove from library?',
      `Remove "${media.media_title}" and your personal notes from your library?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteLog(log.id);
            showToast('Removed from library', 'info');
            navigation.goBack();
          },
        },
      ]
    );
  };

  const handleSaveNote = async () => {
    await updateLog(log.id, { media_note: note });
    showToast('Notes saved', 'success');
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <TopHeader
        onBrandPress={() => navigation.navigate('Home')}
        onBellPress={() => navigation.navigate('Notifications')}
        onAvatarPress={() => navigation.navigate('Profile')}
      />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: resp.gutter,
          paddingTop: 12,
          paddingBottom: resp.bottomDockInset,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        }}
      >
        <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
          <ChevronLeftIcon size={16} color="#E4E4E7" />
          <Text style={styles.backBtnText}>Back</Text>
        </Pressable>

        {/* Clean Borderless / Separator-Free Identity Header */}
        <View style={styles.heroRow}>
          <View style={[styles.poster, { backgroundColor: theme.surface2, borderColor: theme.border }]}>
            {media.media_image ? (
              <Image
                source={{ uri: media.media_image }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            ) : null}
          </View>
          <View style={styles.heroMeta}>
            <Text style={[styles.typeBadge, { color: theme.accentText }]}>
              {formatTypeBadge(media.media_type)}
              {media.media_release_date ? ` · ${media.media_release_date.slice(0, 4)}` : ''}
            </Text>
            <Text style={[styles.title, { color: theme.text }]}>{media.media_title}</Text>
            {media.media_rate ? (
              <View style={styles.scoreRow}>
                <StarIcon size={13} color={theme.accentText} />
                <Text style={styles.scoreText}>{media.media_rate.toFixed(1)} Community Score</Text>
              </View>
            ) : null}

            <View style={styles.quickActionRow}>
              <Pressable
                unstable_pressDelay={0}
                style={({ pressed }) => [
                  styles.iconActionBtn,
                  {
                    backgroundColor: log.is_favorite ? theme.accentSoft : theme.surface,
                    borderColor: log.is_favorite ? theme.accentBorder : theme.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  updateLog(log.id, { is_favorite: !log.is_favorite });
                }}
              >
                <HeartIcon
                  size={15}
                  color={log.is_favorite ? theme.accentText : '#D4D4D8'}
                  filled={log.is_favorite}
                />
                <Text style={[styles.iconActionText, { color: log.is_favorite ? theme.accentText : '#E4E4E7' }]}>
                  {log.is_favorite ? 'Favorited' : 'Favorite'}
                </Text>
              </Pressable>

              {incognitoUnlocked && (
                <Pressable
                  unstable_pressDelay={0}
                  style={({ pressed }) => [
                    styles.iconActionBtn,
                    { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
                  ]}
                  onPress={handleToggleIncognito}
                >
                  <LockIcon size={14} color="#E4E4E7" />
                  <Text style={styles.iconActionText}>
                    {log.is_secret ? 'Unhide' : 'Move to Incognito'}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>

        {/* ALL Tags / Genres */}
        {allGenres.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>GENRES & TAGS</Text>
            <View style={styles.tagWrap}>
              {allGenres.map((g) => (
                <View key={g} style={[styles.tagChip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                  <Text style={styles.tagText}>{g}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Synopsis */}
        {!!media.media_description && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>SYNOPSIS</Text>
            <Text style={styles.synopsis}>{media.media_description}</Text>
          </View>
        )}

        {/* Status */}
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>STATUS</Text>
          <View style={styles.tagWrap}>
            {statusList.map((st) => {
              const active = log.status === st;
              return (
                <Pressable
                  key={st}
                  unstable_pressDelay={0}
                  style={({ pressed }) => [
                    styles.statusBtn,
                    {
                      backgroundColor: active ? theme.accent : theme.surface,
                      borderColor: active ? theme.accent : theme.border,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    updateLog(log.id, { status: st });
                  }}
                >
                  <Text style={[styles.statusBtnText, { color: active ? '#fff' : theme.textMuted }]}>
                    {st}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Rating & Rewatch Counter */}
        <View style={[styles.twoCol, resp.width < 440 && styles.twoColStacked]}>
          <View style={resp.width >= 440 ? styles.colRating : styles.colFull}>
            <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>YOUR RATING</Text>
            <View style={styles.starRow}>
              {[1, 2, 3, 4, 5].map((n) => {
                const filled = (log.personal_rate || 0) >= n;
                return (
                  <Pressable
                    key={n}
                    unstable_pressDelay={0}
                    style={({ pressed }) => [
                      styles.starBtn,
                      {
                        backgroundColor: filled ? theme.accentSoft : theme.surface,
                        borderColor: filled ? theme.accentBorder : theme.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      updateLog(log.id, { personal_rate: log.personal_rate === n ? null : n });
                    }}
                  >
                    <StarIcon size={16} color={filled ? theme.accentText : '#71717A'} filled={filled} />
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={resp.width >= 440 ? styles.colRewatch : styles.colFull}>
            <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>REWATCHES</Text>
            <View style={styles.counterRow}>
              <Pressable
                unstable_pressDelay={0}
                style={({ pressed }) => [
                  styles.counterBtn,
                  { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
                ]}
                onPress={() => updateLog(log.id, { rewatch_count: Math.max(0, log.rewatch_count - 1) })}
              >
                <Text style={styles.counterBtnText}>−</Text>
              </Pressable>
              <Text style={styles.counterVal}>{log.rewatch_count}</Text>
              <Pressable
                unstable_pressDelay={0}
                style={({ pressed }) => [
                  styles.counterBtn,
                  { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.72 : 1 },
                ]}
                onPress={() => updateLog(log.id, { rewatch_count: log.rewatch_count + 1 })}
              >
                <Text style={styles.counterBtnText}>+</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Folders Membership */}
        {customFolders.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>FOLDERS</Text>
            <View style={styles.tagWrap}>
              {customFolders.map((f) => {
                const inFolder = memberFolderIds.includes(f.id);
                return (
                  <Pressable
                    key={f.id}
                    style={[
                      styles.folderChip,
                      {
                        backgroundColor: inFolder ? theme.accentSoft : theme.surface,
                        borderColor: inFolder ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      if (inFolder) removeFromFolder(f.id, log.id);
                      else addToFolder(f.id, log.id);
                    }}
                  >
                    {inFolder && <CheckIcon size={12} color={theme.accentText} />}
                    <Text style={[styles.folderChipText, { color: inFolder ? theme.accentText : '#E4E4E7' }]}>
                      {f.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {/* Personal Notes */}
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>PERSONAL NOTES</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Write thoughts, episode checkpoints, or quotes..."
            placeholderTextColor="#71717A"
            multiline
            style={[styles.noteInput, { backgroundColor: theme.surface, borderColor: theme.border }]}
          />
          <Pressable
            style={[styles.saveNoteBtn, { backgroundColor: theme.accent }]}
            onPress={handleSaveNote}
          >
            <Text style={styles.saveNoteText}>Save Notes</Text>
          </Pressable>
        </View>

        {/* Where to Watch / Read / Listen (Clean squircle links — NO official/legal pills) */}
        {watchLinks.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionLabel, { color: theme.textFaint }]}>
              {media.media_type === 'music'
                ? 'WHERE TO LISTEN'
                : media.media_type === 'manga' || media.media_type === 'novel'
                  ? 'WHERE TO READ'
                  : 'WHERE TO WATCH'}
            </Text>
            <View style={styles.tagWrap}>
              {watchLinks.map((wl) => (
                <Pressable
                  key={wl.url}
                  style={[styles.watchBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}
                  onPress={() => Linking.openURL(wl.url).catch(() => {})}
                >
                  <Text style={styles.watchBtnText}>{wl.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Remove Button */}
        <View style={styles.dangerSection}>
          <Pressable style={styles.deleteBtn} onPress={handleDelete}>
            <TrashIcon size={15} color="#FCA5A5" />
            <Text style={styles.deleteBtnText}>Remove from Library</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  missingWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  missingText: { fontFamily: FONTS.display, fontSize: 18 },
  backBtn: {
    alignSelf: 'flex-start',
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 18,
  },
  backBtnText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
    color: '#E4E4E7',
  },
  heroRow: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 22,
  },
  poster: {
    width: 112,
    height: 164,
    borderRadius: 11,
    borderWidth: 1,
    overflow: 'hidden',
    flexShrink: 0,
  },
  heroMeta: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  typeBadge: {
    fontFamily: FONTS.bodyBold,
    fontSize: 11,
    letterSpacing: 1,
    marginBottom: 4,
  },
  title: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 21,
    lineHeight: 26,
    letterSpacing: -0.4,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 7,
  },
  scoreText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12.5,
    color: '#D4D4D8',
  },
  quickActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  iconActionBtn: {
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconActionText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12,
    color: '#E4E4E7',
  },
  section: {
    marginBottom: 22,
  },
  sectionLabel: {
    fontFamily: FONTS.bodyBold,
    fontSize: 11,
    letterSpacing: 1,
    marginBottom: 10,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  tagChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  tagText: {
    fontFamily: FONTS.bodyMedium,
    fontSize: 12,
    color: '#D4D0E2',
  },
  synopsis: {
    fontFamily: FONTS.body,
    fontSize: 14,
    lineHeight: 22,
    color: '#CFC9E2',
  },
  statusBtn: {
    height: 36,
    paddingHorizontal: 13,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
  },
  statusBtnText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12.5,
  },
  twoCol: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 20,
    marginBottom: 22,
    alignItems: 'flex-start',
  },
  twoColStacked: {
    flexDirection: 'column',
  },
  colFull: {
    width: '100%',
  },
  colRating: {
    minWidth: 224,
  },
  colRewatch: {
    minWidth: 140,
  },
  starRow: {
    flexDirection: 'row',
    gap: 6,
  },
  starBtn: {
    width: 38,
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  counterBtn: {
    width: 38,
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterBtnText: {
    fontFamily: FONTS.display,
    fontSize: 18,
    color: '#FFFFFF',
  },
  counterVal: {
    fontFamily: FONTS.display,
    fontSize: 18,
    color: '#FFFFFF',
    minWidth: 26,
    textAlign: 'center',
  },
  folderChip: {
    height: 35,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  folderChipText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12.5,
  },
  noteInput: {
    minHeight: 96,
    borderRadius: 11,
    borderWidth: 1,
    padding: 12,
    color: '#FFFFFF',
    fontFamily: FONTS.body,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
  saveNoteBtn: {
    alignSelf: 'flex-start',
    marginTop: 10,
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 9,
    justifyContent: 'center',
  },
  saveNoteText: {
    fontFamily: FONTS.display,
    fontSize: 13,
    color: '#FFFFFF',
  },
  watchBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
  },
  watchBtnText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
    color: '#F5F3FF',
  },
  dangerSection: {
    marginTop: 8,
    marginBottom: 16,
  },
  deleteBtn: {
    height: 44,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.28)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  deleteBtnText: {
    fontFamily: FONTS.display,
    fontSize: 13.5,
    color: '#FCA5A5',
  },
});
