import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { mobileApi } from '../api/client';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, getTheme } from '../theme/tokens';
import { ImportJob } from '../types';
import { ChevronLeftIcon, FolderIcon } from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

export function ImportJobDetailScreen({ route, navigation }: { route: any; navigation: any }) {
  const { jobId } = route.params || {};
  const { incognitoUnlocked, syncNow, showToast } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [job, setJob] = useState<ImportJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'added' | 'skipped' | 'unresolved'>('added');

  const fetchJob = useCallback(async () => {
    try {
      const res = await mobileApi.getImportJobDetail(jobId);
      setJob(res.job);
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    fetchJob();
  }, [fetchJob]);

  useEffect(() => {
    if (!job) return;
    if (job.status !== 'queued' && job.status !== 'running') return;
    const t = setInterval(fetchJob, 1800);
    return () => clearInterval(t);
  }, [job, fetchJob]);

  const handleCancel = async () => {
    if (!job) return;
    await mobileApi.cancelImportJob(job.id);
    showToast('Import cancelled', 'info');
    fetchJob();
  };

  const handleUndo = () => {
    if (!job) return;
    Alert.alert('Undo Import?', 'Remove all items added by this import job?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Undo Import',
        style: 'destructive',
        onPress: async () => {
          const res = await mobileApi.undoImportJob(job.id);
          showToast(`Removed ${res.removed} items`, 'info');
          setJob(res.job);
          syncNow({ silent: true });
        },
      },
    ]);
  };

  const isActive = job?.status === 'queued' || job?.status === 'running';
  const pct = job && job.total_items > 0 ? Math.round((job.processed_items / job.total_items) * 100) : 0;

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
          paddingTop: 14,
          paddingBottom: resp.bottomDockInset,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        }}
      >
        <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
          <ChevronLeftIcon size={15} color="#E4E4E7" />
          <Text style={styles.backText}>Import History</Text>
        </Pressable>

        {loading && <ActivityIndicator color={theme.accentText} style={{ marginVertical: 30 }} />}

        {job && (
          <>
            <Text style={[styles.title, { color: theme.text }]}>
              {job.source === 'folder_import' ? 'Folder Import' : `${job.source.toUpperCase()} Import`} #{job.id}
            </Text>

            {!!job.folder_name && (
              <Pressable
                style={styles.folderChip}
                onPress={() => {
                  if (job.folder_id) navigation.navigate('FolderDetail', { folderId: job.folder_id });
                }}
              >
                <FolderIcon size={13} color="#D8CCFF" />
                <Text style={styles.folderChipText}>{job.folder_name}</Text>
              </Pressable>
            )}

            <View style={styles.statsRow}>
              <View style={[styles.statItem, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={styles.statLbl}>STATUS</Text>
                <Text style={[styles.statVal, { color: theme.accentText }]}>{job.status.toUpperCase()}</Text>
              </View>
              <View style={[styles.statItem, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={styles.statLbl}>ADDED</Text>
                <Text style={[styles.statVal, { color: theme.success }]}>+{job.added_items}</Text>
              </View>
              <View style={[styles.statItem, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={styles.statLbl}>SKIPPED</Text>
                <Text style={styles.statVal}>{job.skipped_items}</Text>
              </View>
              <View style={[styles.statItem, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <Text style={styles.statLbl}>UNRESOLVED</Text>
                <Text style={[styles.statVal, { color: '#FCA5A5' }]}>{(job.unresolved_titles || []).length}</Text>
              </View>
            </View>

            {isActive && (
              <View style={styles.progressBox}>
                <Text style={styles.progressLabel}>
                  Processing {job.processed_items}/{job.total_items} ({pct}%)
                </Text>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${pct}%`, backgroundColor: theme.accent }]} />
                </View>
              </View>
            )}

            <View style={styles.actionRow}>
              {isActive && (
                <Pressable style={styles.dangerBtn} onPress={handleCancel}>
                  <Text style={styles.dangerBtnText}>Cancel Import</Text>
                </Pressable>
              )}
              {!isActive && job.status !== 'undone' && job.added_items > 0 && (
                <Pressable style={styles.dangerBtn} onPress={handleUndo}>
                  <Text style={styles.dangerBtnText}>Undo Import</Text>
                </Pressable>
              )}
            </View>

            <View style={styles.tabRow}>
              {(
                [
                  ['added', `Added (${(job.added_items_snapshot || []).length})`],
                  ['skipped', `Skipped (${(job.skipped_items_snapshot || []).length})`],
                  ['unresolved', `Unresolved (${(job.unresolved_titles || []).length})`],
                ] as const
              ).map(([k, lbl]) => {
                const active = tab === k;
                return (
                  <Pressable
                    key={k}
                    style={[
                      styles.tabBtn,
                      {
                        backgroundColor: active ? theme.accentSoft : theme.surface,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => setTab(k)}
                  >
                    <Text style={[styles.tabText, { color: active ? theme.accentText : theme.textMuted }]}>
                      {lbl}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {tab === 'added' &&
              (job.added_items_snapshot || []).map((item, i) => (
                <View key={i} style={[styles.listRow, { borderBottomColor: theme.border }]}>
                  <Text style={styles.listTitle}>{item.title}</Text>
                  <Text style={styles.listSub}>
                    {item.was_existing ? 'Linked from library' : 'Added to library'}
                    {item.folder_name ? ` · ${item.folder_name}` : ''}
                  </Text>
                </View>
              ))}

            {tab === 'skipped' &&
              (job.skipped_items_snapshot || []).map((item, i) => (
                <View key={i} style={[styles.listRow, { borderBottomColor: theme.border }]}>
                  <Text style={styles.listTitle}>{item.title}</Text>
                  <Text style={styles.listSub}>{item.reason || 'Already in library'}</Text>
                </View>
              ))}

            {tab === 'unresolved' &&
              (job.unresolved_titles || []).map((title, i) => (
                <View key={i} style={[styles.listRow, { borderBottomColor: theme.border }]}>
                  <Text style={styles.listTitle}>{title}</Text>
                  <Text style={styles.listSub}>Not found in catalog</Text>
                </View>
              ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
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
  title: { fontFamily: FONTS.displayHeavy, fontSize: 23, marginBottom: 8 },
  folderChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#1B1927',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.28)',
    marginBottom: 14,
  },
  folderChipText: { fontFamily: FONTS.bodySemi, fontSize: 12.5, color: '#D8CCFF' },
  statsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  statItem: {
    flexBasis: '47%',
    flexGrow: 1,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    gap: 4,
  },
  statLbl: { fontFamily: FONTS.bodyBold, fontSize: 10, letterSpacing: 0.8, color: '#8E89A3' },
  statVal: { fontFamily: FONTS.display, fontSize: 16, color: '#fff' },
  progressBox: { marginBottom: 14, gap: 6 },
  progressLabel: { fontFamily: FONTS.bodySemi, fontSize: 12.5, color: '#D4D4D8' },
  track: { height: 5, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 5 },
  actionRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  dangerBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.32)',
    justifyContent: 'center',
  },
  dangerBtnText: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#FCA5A5' },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  tabBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1 },
  tabText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  listRow: { paddingVertical: 11, borderBottomWidth: 1, gap: 2 },
  listTitle: { fontFamily: FONTS.display, fontSize: 14, color: '#F5F3FF' },
  listSub: { fontFamily: FONTS.body, fontSize: 12, color: '#8E89A3' },
});
