import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, getTheme } from '../theme/tokens';
import { ChevronLeftIcon } from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

function formatRelative(isoStr: string | null): string {
  if (!isoStr) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function NotificationsScreen({ navigation }: { navigation: any }) {
  const { notifications, refreshNotifications, incognitoUnlocked } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(notifications.length === 0);

  useEffect(() => {
    refreshNotifications().finally(() => setLoading(false));
    const t = setInterval(refreshNotifications, 6000);
    return () => clearInterval(t);
  }, [refreshNotifications]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refreshNotifications();
    setRefreshing(false);
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <TopHeader
        onBrandPress={() => navigation.navigate('Home')}
        onBellPress={() => {}}
        onAvatarPress={() => navigation.navigate('Profile')}
      />
      <FlatList
        data={notifications}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accentText} />
        }
        contentContainerStyle={{
          paddingHorizontal: resp.gutter,
          paddingTop: 14,
          paddingBottom: resp.bottomDockInset,
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        }}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
              <ChevronLeftIcon size={15} color="#E4E4E7" />
              <Text style={styles.backText}>Back</Text>
            </Pressable>
            <View style={styles.headRow}>
              <Text style={[styles.title, { color: theme.text }]}>Activity & Imports</Text>
              <Pressable onPress={() => navigation.navigate('ImportExport')}>
                <Text style={[styles.link, { color: theme.accentText }]}>Import History</Text>
              </Pressable>
            </View>
            {loading && <ActivityIndicator color={theme.accentText} style={{ marginVertical: 18 }} />}
          </View>
        }
        renderItem={({ item }) => {
          const dotColor =
            item.status === 'completed'
              ? theme.success
              : item.status === 'failed'
                ? '#FCA5A5'
                : item.kind === 'import'
                  ? theme.warning
                  : theme.accent;
          return (
            <Pressable
              style={[styles.row, { borderBottomColor: theme.border }]}
              onPress={() => {
                if (item.job_id) navigation.navigate('ImportJobDetail', { jobId: item.job_id });
                else if (item.log_id) navigation.navigate('MediaDetail', { logId: item.log_id });
              }}
            >
              <View style={[styles.iconBox, { backgroundColor: theme.surface2, borderColor: theme.border }]}>
                <View style={[styles.dot, { backgroundColor: dotColor }]} />
              </View>
              <View style={styles.rowMain}>
                <View style={styles.rowTop}>
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.timeText}>{formatRelative(item.timestamp)}</Text>
                </View>
                <Text style={styles.rowSub} numberOfLines={2}>
                  {item.subtitle}
                </Text>
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={
          !loading ? (
            <Text style={styles.emptyText}>No recent activity yet.</Text>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerBlock: { marginBottom: 12 },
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
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  title: { fontFamily: FONTS.displayHeavy, fontSize: 24, letterSpacing: -0.4 },
  link: { fontFamily: FONTS.bodySemi, fontSize: 13 },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  iconBox: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  rowMain: { flex: 1, minWidth: 0, gap: 3 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 },
  rowTitle: { flex: 1, fontFamily: FONTS.display, fontSize: 14 },
  timeText: { fontFamily: FONTS.body, fontSize: 11.5, color: '#767289', flexShrink: 0 },
  rowSub: { fontFamily: FONTS.body, fontSize: 12.5, color: '#A1A1AA', lineHeight: 17 },
  emptyText: { fontFamily: FONTS.body, fontSize: 13.5, color: '#767289', textAlign: 'center', paddingVertical: 32 },
});
