import React, { useMemo, useState } from 'react';
import {
  Image as RNImage,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { getAvatarSource } from '../assetsMap';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, getTheme } from '../theme/tokens';
import { FolderIcon, QrIcon, SettingsIcon } from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

export function ProfileScreen({ navigation }: { navigation: any }) {
  const { user, profile, folders, getFolderLogs, incognitoUnlocked, apiBaseUrl, showToast } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [visTab, setVisTab] = useState<'all' | 'public' | 'unlisted' | 'private'>('all');
  const [qrOpen, setQrOpen] = useState(false);

  const visibleFolders = useMemo(() => {
    return folders.filter((f) => visTab === 'all' || f.visibility === visTab);
  }, [folders, visTab]);

  const joinedLabel = useMemo(() => {
    if (!user?.date_joined) return '';
    const d = new Date(user.date_joined);
    return `Joined ${d.toLocaleString('en-US', { month: 'long', year: 'numeric' })}`;
  }, [user?.date_joined]);

  const publicUrl = user ? `${apiBaseUrl}/u/${user.username}/` : '';
  const qrImageUrl = user ? `${apiBaseUrl}/u/${user.username}/qr.png` : '';

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: resp.bottomDockInset }}>
        {/* Black Top Identity Hero Band ONLY (avatar, name, @handle, joined, bio, actions) — 1:1 match to web! */}
        <View style={[styles.heroBand, { backgroundColor: theme.heroBg }]}>
          <TopHeader
            transparent
            onBrandPress={() => navigation.navigate('Home')}
            onBellPress={() => navigation.navigate('Notifications')}
            onAvatarPress={() => navigation.navigate('Profile')}
          />

          <View
            style={[
              styles.heroInner,
              {
                paddingHorizontal: resp.gutter,
                maxWidth: resp.maxContentWidth,
                alignSelf: 'center',
                width: '100%',
              },
            ]}
          >
            <View style={styles.identityRow}>
              <View style={styles.avatarSquircle}>
                <RNImage source={getAvatarSource(profile?.profile_image)} style={styles.avatarImg} />
              </View>
              <View style={styles.identityText}>
                <View style={styles.nameLine}>
                  <Text style={styles.displayName} numberOfLines={1}>
                    {profile?.profile_name || user?.username}
                  </Text>
                  <Text style={styles.handle}>@{user?.username}</Text>
                </View>
                {!!joinedLabel && <Text style={styles.joined}>{joinedLabel}</Text>}
                {!!profile?.bio && <Text style={styles.bio}>{profile.bio}</Text>}
              </View>
            </View>

            <View style={styles.actionRow}>
              <Pressable
                style={[styles.shareBtn, { borderColor: theme.borderStrong }]}
                onPress={() => setQrOpen(true)}
              >
                <QrIcon size={14} color="#E4E4E7" />
                <Text style={styles.shareBtnText}>Share Profile</Text>
              </Pressable>
              <Pressable
                style={[styles.editBtn, { backgroundColor: theme.accent }]}
                onPress={() => navigation.navigate('Settings')}
              >
                <SettingsIcon size={14} color="#fff" />
                <Text style={styles.editBtnText}>Edit Profile</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Lower Ambient Purple Section — Open Collections (NO stats cards, NO card-in-card, NO ★ on Favorites) */}
        <View
          style={[
            styles.lowerBody,
            {
              paddingHorizontal: resp.gutter,
              maxWidth: resp.maxContentWidth,
              alignSelf: 'center',
              width: '100%',
            },
          ]}
        >
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>Collections</Text>
            <Pressable onPress={() => navigation.navigate('Folders')}>
              <Text style={styles.manageLink}>Manage</Text>
            </Pressable>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.visTabs}>
            {(['all', 'public', 'unlisted', 'private'] as const).map((t) => {
              const active = visTab === t;
              return (
                <Pressable
                  key={t}
                  style={[
                    styles.visTab,
                    active && {
                      backgroundColor: incognitoUnlocked ? theme.accentSoft : '#1B1A28',
                      borderColor: incognitoUnlocked ? theme.accentBorder : 'rgba(255,255,255,0.12)',
                    },
                  ]}
                  onPress={() => setVisTab(t)}
                >
                  <Text style={[styles.visTabText, { color: active ? '#fff' : theme.textMuted }]}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.collectionList}>
            {visibleFolders.map((f) => {
              const items = getFolderLogs(f.id);
              const covers = items.slice(0, 4).map((l) => l.media.media_image).filter(Boolean);
              const visColor =
                f.visibility === 'public'
                  ? theme.success
                  : f.visibility === 'unlisted'
                    ? theme.warning
                    : theme.textMuted;
              return (
                <Pressable
                  key={f.id}
                  style={[styles.collectionTile, { backgroundColor: theme.surface, borderColor: theme.border }]}
                  onPress={() => navigation.navigate('FolderDetail', { folderId: f.id })}
                >
                  <View style={[styles.collage, { backgroundColor: theme.surface2 }]}>
                    {covers.length > 0 ? (
                      <View style={styles.collageGrid}>
                        {[0, 1, 2, 3].map((idx) => (
                          <View key={idx} style={styles.collageCell}>
                            {covers[idx] ? (
                              <Image
                                source={{ uri: covers[idx] }}
                                style={StyleSheet.absoluteFill}
                                contentFit="cover"
                                cachePolicy="memory-disk"
                              />
                            ) : null}
                          </View>
                        ))}
                      </View>
                    ) : (
                      <FolderIcon size={22} color={theme.textFaint} />
                    )}
                  </View>
                  <View style={styles.tileInfo}>
                    <Text style={[styles.tileTitle, { color: theme.text }]} numberOfLines={2}>
                      {f.name}
                    </Text>
                    <Text style={styles.tileSub}>
                      <Text style={{ color: visColor, fontFamily: FONTS.bodySemi }}>
                        {f.visibility.charAt(0).toUpperCase() + f.visibility.slice(1)}
                      </Text>
                      <Text style={{ color: theme.textMuted }}>
                        {' · '}
                        {items.length} {items.length === 1 ? 'title' : 'titles'}
                      </Text>
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>

      {/* Editorial Share Profile QR Modal */}
      <Modal visible={qrOpen} transparent animationType="fade" onRequestClose={() => setQrOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setQrOpen(false)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={styles.modalTitle}>Share Profile</Text>
            {!!qrImageUrl && (
              <Image
                source={{ uri: qrImageUrl }}
                style={{ width: 252, height: 324, borderRadius: 12, marginVertical: 12 }}
                contentFit="contain"
              />
            )}
            <View style={styles.modalBtnRow}>
              <Pressable
                style={[styles.shareBtn, { flex: 1, borderColor: theme.borderStrong }]}
                onPress={async () => {
                  await Clipboard.setStringAsync(publicUrl);
                  showToast('Profile link copied', 'success');
                }}
              >
                <Text style={styles.shareBtnText}>Copy Link</Text>
              </Pressable>
              <Pressable
                style={[styles.editBtn, { flex: 1, backgroundColor: theme.accent }]}
                onPress={() => {
                  setQrOpen(false);
                  if (user) navigation.navigate('PublicProfile', { username: user.username });
                }}
              >
                <Text style={styles.editBtnText}>Preview Guest</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  heroBand: {
    paddingBottom: 28,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  heroInner: {
    paddingTop: 28,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  avatarSquircle: {
    width: 82,
    height: 82,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: '#161520',
    flexShrink: 0,
  },
  avatarImg: { width: '100%', height: '100%' },
  identityText: { flex: 1, minWidth: 0 },
  nameLine: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 },
  displayName: { fontFamily: FONTS.displayHeavy, fontSize: 24, color: '#FFFFFF', letterSpacing: -0.4 },
  handle: { fontFamily: FONTS.bodyMedium, fontSize: 13.5, color: '#A1A1AA' },
  joined: { marginTop: 3, fontFamily: FONTS.body, fontSize: 12, color: '#767289' },
  bio: { marginTop: 8, fontFamily: FONTS.body, fontSize: 13.5, lineHeight: 20, color: '#CFC9E2' },
  actionRow: { marginTop: 18, flexDirection: 'row', gap: 10 },
  shareBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: '#14131D',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  shareBtnText: { fontFamily: FONTS.bodySemi, fontSize: 13.5, color: '#F5F3FF' },
  editBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  editBtnText: { fontFamily: FONTS.display, fontSize: 13.5, color: '#FFFFFF' },
  lowerBody: { paddingTop: 24 },
  sectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 12,
  },
  sectionTitle: { fontFamily: FONTS.displayHeavy, fontSize: 20, letterSpacing: -0.3 },
  manageLink: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#A1A1AA' },
  visTabs: { gap: 6, marginBottom: 16 },
  visTab: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
    justifyContent: 'center',
  },
  visTabText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  collectionList: { gap: 12 },
  collectionTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  collage: {
    width: 72,
    height: 72,
    borderRadius: 10,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  collageGrid: { width: '100%', height: '100%', flexDirection: 'row', flexWrap: 'wrap' },
  collageCell: { width: '50%', height: '50%', backgroundColor: '#191826' },
  tileInfo: { flex: 1, minWidth: 0, gap: 5 },
  tileTitle: { fontFamily: FONTS.displayHeavy, fontSize: 16.5, lineHeight: 21 },
  tileSub: { fontFamily: FONTS.body, fontSize: 13 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(6,6,10,0.84)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  modalCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
  },
  modalTitle: { fontFamily: FONTS.display, fontSize: 18, color: '#fff' },
  modalBtnRow: { flexDirection: 'row', gap: 10, width: '100%', marginTop: 8 },
});
