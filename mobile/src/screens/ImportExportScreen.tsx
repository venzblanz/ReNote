import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { mobileApi } from '../api/client';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, getTheme } from '../theme/tokens';
import { ImportJob, MediaType } from '../types';
import { ChevronLeftIcon, FolderIcon } from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

const SOURCES = [
  { key: 'notes', label: 'Plain Text / Notes' },
  { key: 'md', label: 'Markdown (.md)' },
  { key: 'csv', label: 'CSV' },
  { key: 'json', label: 'JSON' },
];

export function ImportExportScreen({ navigation }: { navigation: any }) {
  const { incognitoUnlocked, apiBaseUrl, showToast } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [source, setSource] = useState('notes');
  const [mediaType, setMediaType] = useState<MediaType>('anime');
  const [rawText, setRawText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);

  const loadJobs = useCallback(async () => {
    try {
      const res = await mobileApi.getImportJobs();
      setJobs(res.jobs || []);
    } catch {
      // offline
    } finally {
      setLoadingJobs(false);
    }
  }, []);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  // Live auto-refresh every 2.5s whenever any import job is active
  useEffect(() => {
    const hasActive = jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!hasActive) return;
    const t = setInterval(loadJobs, 2500);
    return () => clearInterval(t);
  }, [jobs, loadJobs]);

  const handleStartImport = async () => {
    if (!rawText.trim()) {
      showToast('Paste your titles list first', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await mobileApi.startImport({
        source,
        media_type: mediaType,
        text: rawText,
        is_secret: incognitoUnlocked,
      });
      setRawText('');
      showToast('Import started in background', 'success');
      loadJobs();
      navigation.navigate('ImportJobDetail', { jobId: res.job.id });
    } catch (err: any) {
      showToast(err?.message || 'Unable to start import', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (jobId: number) => {
    try {
      await mobileApi.cancelImportJob(jobId);
      showToast('Import cancelled', 'info');
      loadJobs();
    } catch {
      showToast('Could not cancel import', 'error');
    }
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
          paddingTop: 14,
          paddingBottom: resp.bottomDockInset,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        }}
      >
        <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
          <ChevronLeftIcon size={15} color="#E4E4E7" />
          <Text style={styles.backText}>Library</Text>
        </Pressable>

        <Text style={[styles.pageTitle, { color: theme.text }]}>Import & Export</Text>
        <Text style={[styles.pageSub, { color: theme.textMuted }]}>
          Paste notes, Markdown, CSV, or JSON to import canonical 1st-season titles in the background.
        </Text>

        {/* Source selector */}
        <Text style={styles.fieldLabel}>FORMAT</Text>
        <View style={styles.chipWrap}>
          {SOURCES.map((s) => {
            const active = source === s.key;
            return (
              <Pressable
                key={s.key}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? theme.accent : theme.surface,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => setSource(s.key)}
              >
                <Text style={[styles.chipText, { color: active ? '#fff' : theme.textMuted }]}>
                  {s.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.fieldLabel}>DEFAULT MEDIA TYPE</Text>
        <View style={styles.chipWrap}>
          {(['anime', 'manga', 'novel', 'movie', 'music'] as MediaType[]).map((t) => {
            const active = mediaType === t;
            return (
              <Pressable
                key={t}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? theme.accentSoft : theme.surface,
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => setMediaType(t)}
              >
                <Text style={[styles.chipText, { color: active ? theme.accentText : theme.textMuted }]}>
                  {t === 'movie' ? 'TV & Movies' : t.charAt(0).toUpperCase() + t.slice(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <TextInput
          value={rawText}
          onChangeText={setRawText}
          placeholder="Paste one title per line, Markdown list, CSV, or ReNote export..."
          placeholderTextColor="#71717A"
          multiline
          style={[styles.textarea, { backgroundColor: theme.surface, borderColor: theme.border }]}
        />

        <Pressable
          style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
          disabled={submitting}
          onPress={handleStartImport}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.primaryBtnText}>Start Background Import</Text>
          )}
        </Pressable>

        {/* Export Section */}
        <Text style={[styles.sectionHead, { color: theme.text }]}>Export Your Library</Text>
        <View style={styles.exportRow}>
          {(['csv', 'md', 'txt', 'json'] as const).map((fmt) => (
            <Pressable
              key={fmt}
              style={[styles.exportTile, { backgroundColor: theme.surface, borderColor: theme.border }]}
              onPress={() =>
                Linking.openURL(`${apiBaseUrl}/library/export/?fmt=${fmt}`).catch(() => {})
              }
            >
              <Text style={styles.exportFmt}>.{fmt.toUpperCase()}</Text>
              <Text style={styles.exportSub}>Download</Text>
            </Pressable>
          ))}
        </View>

        {/* Recent Import Jobs Ledger (Open hairline rows + Folder Chip) */}
        <Text style={[styles.sectionHead, { color: theme.text }]}>Recent Import Jobs</Text>
        {loadingJobs && <ActivityIndicator color={theme.accentText} style={{ marginVertical: 14 }} />}
        {!loadingJobs && jobs.length === 0 && (
          <Text style={styles.emptyText}>No import jobs yet.</Text>
        )}
        {jobs.map((j) => {
          const isRunning = j.status === 'queued' || j.status === 'running';
          const statusColor =
            j.status === 'completed'
              ? theme.success
              : isRunning
                ? '#7DD3FC'
                : j.status === 'failed'
                  ? '#FCA5A5'
                  : theme.warning;
          return (
            <Pressable
              key={j.id}
              style={[styles.jobRow, { borderBottomColor: theme.border }]}
              onPress={() => navigation.navigate('ImportJobDetail', { jobId: j.id })}
            >
              <View style={styles.jobTop}>
                <Text style={styles.jobTitle}>
                  {j.source === 'folder_import' ? 'Folder Import' : `${j.source.toUpperCase()} Import`}
                </Text>
                <View style={[styles.statusBadge, { borderColor: statusColor }]}>
                  <Text style={[styles.statusBadgeText, { color: statusColor }]}>
                    {j.status.toUpperCase()}
                  </Text>
                </View>
              </View>
              {!!j.folder_name && (
                <View style={styles.folderChip}>
                  <FolderIcon size={12} color="#D8CCFF" />
                  <Text style={styles.folderChipText} numberOfLines={1}>
                    {j.folder_name}
                  </Text>
                </View>
              )}
              <View style={styles.metricsRow}>
                <Text style={[styles.metric, { color: theme.success }]}>+{j.added_items} added</Text>
                <Text style={styles.metric}>{j.skipped_items} skipped</Text>
                <Text style={styles.metric}>{(j.unresolved_titles || []).length} unresolved</Text>
                {isRunning && (
                  <Pressable style={styles.cancelBtn} onPress={() => handleCancel(j.id)}>
                    <Text style={styles.cancelText}>Cancel</Text>
                  </Pressable>
                )}
              </View>
            </Pressable>
          );
        })}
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
  pageTitle: { fontFamily: FONTS.displayHeavy, fontSize: 26, letterSpacing: -0.4 },
  pageSub: { fontFamily: FONTS.body, fontSize: 13, lineHeight: 19, marginTop: 4, marginBottom: 16 },
  fieldLabel: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.9,
    color: '#A1A1AA',
    marginTop: 8,
    marginBottom: 8,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, borderWidth: 1 },
  chipText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  textarea: {
    marginTop: 8,
    minHeight: 130,
    borderRadius: 11,
    borderWidth: 1,
    padding: 12,
    color: '#fff',
    fontFamily: FONTS.body,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
  primaryBtn: {
    marginTop: 12,
    height: 46,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontFamily: FONTS.display, fontSize: 14.5, color: '#fff' },
  sectionHead: { fontFamily: FONTS.displayHeavy, fontSize: 19, marginTop: 28, marginBottom: 12 },
  exportRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  exportTile: {
    flexBasis: '47%',
    flexGrow: 1,
    padding: 14,
    borderRadius: 11,
    borderWidth: 1,
    gap: 3,
  },
  exportFmt: { fontFamily: FONTS.display, fontSize: 15, color: '#fff' },
  exportSub: { fontFamily: FONTS.body, fontSize: 12, color: '#A1A1AA' },
  emptyText: { fontFamily: FONTS.body, fontSize: 13, color: '#767289', paddingVertical: 12 },
  jobRow: { paddingVertical: 14, borderBottomWidth: 1, gap: 8 },
  jobTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  jobTitle: { fontFamily: FONTS.display, fontSize: 15, color: '#F8F7FC' },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 6, borderWidth: 1 },
  statusBadgeText: { fontFamily: FONTS.bodyBold, fontSize: 10, letterSpacing: 0.5 },
  folderChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: '#1B1927',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.25)',
  },
  folderChipText: { fontFamily: FONTS.bodySemi, fontSize: 12, color: '#D8CCFF' },
  metricsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  metric: { fontFamily: FONTS.bodyMedium, fontSize: 12.5, color: '#A1A1AA' },
  cancelBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.3)',
  },
  cancelText: { fontFamily: FONTS.bodySemi, fontSize: 11.5, color: '#FCA5A5' },
});
