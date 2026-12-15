import React, { useMemo, useRef, useState } from 'react';
import {
  Image as RNImage,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BRAND_ASSETS } from '../assetsMap';
import { useApp } from '../sync/AppContext';
import { FONTS, formatTypeBadge, getTheme, normalizeStatusGroup } from '../theme/tokens';
import { HydratedLog } from '../types';
import { CloseIcon } from './Icons';

interface PickForMeModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenLog: (logId: number) => void;
}

const FORMAT_CHIPS = [
  { key: 'all', label: 'All Formats' },
  { key: 'anime', label: 'Anime' },
  { key: 'manga', label: 'Manga' },
  { key: 'movie', label: 'Movie' },
  { key: 'novel', label: 'Novel' },
  { key: 'music', label: 'Music' },
];

const STATUS_CHIPS = [
  { key: 'all', label: 'Any Status' },
  { key: 'Planned', label: 'Planning' },
  { key: 'Watching', label: 'Watching' },
  { key: 'Completed', label: 'Completed' },
];

export function PickForMeModal({ visible, onClose, onOpenLog }: PickForMeModalProps) {
  const insets = useSafeAreaInsets();
  const { logs, folders, getFolderLogs, incognitoUnlocked } = useApp();
  const theme = getTheme(incognitoUnlocked);

  const [format, setFormat] = useState('all');
  const [status, setStatus] = useState('all');
  const [folderId, setFolderId] = useState<number | 'all'>('all');
  const [rolling, setRolling] = useState(false);
  const [preview, setPreview] = useState<HydratedLog | null>(null);
  const [winner, setWinner] = useState<HydratedLog | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const pool = useMemo(() => {
    const base = folderId === 'all' ? logs : getFolderLogs(folderId);
    return base.filter((l) => {
      if (format !== 'all' && l.media.media_type !== format) return false;
      if (status !== 'all' && normalizeStatusGroup(l.status) !== status) return false;
      return true;
    });
  }, [logs, folderId, format, status, getFolderLogs]);

  const handleRoll = () => {
    if (!pool.length || rolling) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setRolling(true);
    setWinner(null);
    let ticks = 0;
    const totalTicks = 12;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      const idx = Math.floor(Math.random() * pool.length);
      setPreview(pool[idx]);
      ticks += 1;
      if (ticks >= totalTicks) {
        if (timerRef.current) clearInterval(timerRef.current);
        const chosen = pool[Math.floor(Math.random() * pool.length)];
        setPreview(null);
        setWinner(chosen);
        setRolling(false);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    }, 70);
  };

  const handleClose = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    setRolling(false);
    onClose();
  };

  const activeCard = rolling ? preview : winner;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleClose}>
      <Pressable style={styles.backdrop} onPress={handleClose}>
        <Pressable
          style={[
            styles.sheet,
            {
              backgroundColor: theme.surface,
              borderColor: theme.borderStrong,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.header}>
            <View>
              <Text style={[styles.title, { color: theme.text }]}>Pick for Me</Text>
              <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                Spin a random title from your saved library
              </Text>
            </View>
            <Pressable style={styles.closeBtn} onPress={handleClose}>
              <CloseIcon size={18} color="#A1A1AA" />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
            <View style={[styles.stage, { borderColor: rolling ? theme.accentBorder : theme.border }]}>
              {activeCard ? (
                <View style={styles.revealRow}>
                  <View style={styles.revealCover}>
                    {activeCard.media.media_image ? (
                      <Image
                        source={{ uri: activeCard.media.media_image }}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                      />
                    ) : null}
                  </View>
                  <View style={styles.revealInfo}>
                    {!rolling && (
                      <View style={[styles.winnerTag, { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder }]}>
                        <Text style={[styles.winnerTagText, { color: theme.accentText }]}>PICKED FOR YOU</Text>
                      </View>
                    )}
                    <Text style={[styles.revealType, { color: theme.accentText }]}>
                      {formatTypeBadge(activeCard.media.media_type)}
                    </Text>
                    <Text style={[styles.revealTitle, { color: theme.text }]} numberOfLines={2}>
                      {activeCard.media.media_title}
                    </Text>
                    <Text style={[styles.revealStatus, { color: theme.textMuted }]}>
                      {activeCard.status}
                    </Text>
                  </View>
                  {!rolling && (
                    <Pressable
                      style={[styles.openBtn, { backgroundColor: theme.accent }]}
                      onPress={() => {
                        handleClose();
                        onOpenLog(activeCard.id);
                      }}
                    >
                      <Text style={styles.openBtnText}>Open</Text>
                    </Pressable>
                  )}
                </View>
              ) : (
                <View style={styles.idleWrap}>
                  <RNImage
                    source={incognitoUnlocked ? BRAND_ASSETS.mascotPeekingRed : BRAND_ASSETS.mascotWink}
                    style={styles.idleMascot}
                    resizeMode="contain"
                  />
                  <Text style={[styles.idleTitle, { color: theme.text }]}>Ready to roll</Text>
                  <Text style={[styles.idleHint, { color: theme.textMuted }]}>
                    Tap Roll Title to pick from your collection
                  </Text>
                </View>
              )}
            </View>

            <Text style={[styles.groupLabel, { color: theme.textFaint }]}>FORMAT</Text>
            <View style={styles.chipWrap}>
              {FORMAT_CHIPS.map((c) => {
                const active = format === c.key;
                return (
                  <Pressable
                    key={c.key}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => setFormat(c.key)}
                  >
                    <Text style={[styles.chipText, { color: active ? '#fff' : theme.textMuted }]}>
                      {c.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.groupLabel, { color: theme.textFaint }]}>STATUS</Text>
            <View style={styles.chipWrap}>
              {STATUS_CHIPS.map((c) => {
                const active = status === c.key;
                return (
                  <Pressable
                    key={c.key}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => setStatus(c.key)}
                  >
                    <Text style={[styles.chipText, { color: active ? '#fff' : theme.textMuted }]}>
                      {c.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.groupLabel, { color: theme.textFaint }]}>FOLDER</Text>
            <View style={styles.chipWrap}>
              <Pressable
                style={[
                  styles.chip,
                  {
                    backgroundColor: folderId === 'all' ? theme.accent : theme.surface2,
                    borderColor: folderId === 'all' ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => setFolderId('all')}
              >
                <Text style={[styles.chipText, { color: folderId === 'all' ? '#fff' : theme.textMuted }]}>
                  All Library
                </Text>
              </Pressable>
              {folders.map((f) => {
                const active = folderId === f.id;
                const cnt = getFolderLogs(f.id).length;
                return (
                  <Pressable
                    key={f.id}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.accent : theme.surface2,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => setFolderId(f.id)}
                  >
                    <Text
                      style={[styles.chipText, { color: active ? '#fff' : theme.textMuted }]}
                      numberOfLines={1}
                    >
                      {f.name} · {cnt}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.matchCount, { color: theme.accentText }]}>
              {pool.length} matching {pool.length === 1 ? 'title' : 'titles'} in your library
            </Text>
          </ScrollView>

          <Pressable
            style={[
              styles.rollBtn,
              { backgroundColor: pool.length ? theme.accent : theme.surface3 },
            ]}
            disabled={!pool.length || rolling}
            onPress={handleRoll}
          >
            <Text style={styles.rollBtnText}>
              {rolling ? 'Rolling…' : pool.length ? 'Roll Title' : 'No Matching Titles'}
            </Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 4, 10, 0.84)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 20,
    paddingTop: 18,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  title: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 21,
    letterSpacing: -0.3,
  },
  subtitle: {
    fontFamily: FONTS.body,
    fontSize: 12.5,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#1B1A26',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollBody: {
    paddingBottom: 12,
  },
  stage: {
    minHeight: 136,
    borderRadius: 14,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.025)',
    padding: 14,
    justifyContent: 'center',
    marginBottom: 16,
  },
  idleWrap: {
    alignItems: 'center',
    gap: 4,
  },
  idleMascot: {
    width: 78,
    height: 78,
  },
  idleTitle: {
    fontFamily: FONTS.display,
    fontSize: 15.5,
  },
  idleHint: {
    fontFamily: FONTS.body,
    fontSize: 12.5,
  },
  revealRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  revealCover: {
    width: 56,
    height: 80,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#1B1927',
    flexShrink: 0,
  },
  revealInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  winnerTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    marginBottom: 2,
  },
  winnerTagText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  revealType: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.6,
  },
  revealTitle: {
    fontFamily: FONTS.display,
    fontSize: 15,
  },
  revealStatus: {
    fontFamily: FONTS.body,
    fontSize: 12,
  },
  openBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openBtnText: {
    fontFamily: FONTS.display,
    fontSize: 13,
    color: '#fff',
  },
  groupLabel: {
    fontFamily: FONTS.bodyBold,
    fontSize: 11,
    letterSpacing: 0.9,
    marginBottom: 8,
    marginTop: 4,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: 1,
    maxWidth: 220,
  },
  chipText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 12.5,
  },
  matchCount: {
    textAlign: 'center',
    fontFamily: FONTS.bodySemi,
    fontSize: 12.5,
    marginVertical: 6,
  },
  rollBtn: {
    height: 46,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  rollBtnText: {
    fontFamily: FONTS.display,
    fontSize: 15,
    color: '#FFFFFF',
  },
});
