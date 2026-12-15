import React, { useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, getTheme } from '../theme/tokens';
import { FolderVisibility } from '../types';
import { ChevronLeftIcon, FolderIcon, PlusIcon } from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

export function FoldersScreen({ navigation }: { navigation: any }) {
  const { folders, getFolderLogs, incognitoUnlocked, createFolder, showToast } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [vis, setVis] = useState<FolderVisibility>('private');

  const handleCreate = async () => {
    if (!name.trim()) {
      showToast('Enter a folder name', 'error');
      return;
    }
    const created = await createFolder(name.trim(), desc.trim(), vis);
    setName('');
    setDesc('');
    setVis('private');
    setCreateOpen(false);
    showToast(`Created "${created.name}"`, 'success');
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <TopHeader
        onBrandPress={() => navigation.navigate('Home')}
        onBellPress={() => navigation.navigate('Notifications')}
        onAvatarPress={() => navigation.navigate('Profile')}
      />
      <FlatList
        data={folders}
        keyExtractor={(item) => String(item.id)}
        showsVerticalScrollIndicator={false}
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
              <Text style={styles.backText}>Library</Text>
            </Pressable>
            <View style={styles.titleRow}>
              <Text style={[styles.title, { color: theme.text }]}>
                {incognitoUnlocked ? 'Incognito Folders' : 'Collections'}
              </Text>
              <Pressable
                style={[styles.newBtn, { backgroundColor: theme.accent }]}
                onPress={() => setCreateOpen(true)}
              >
                <PlusIcon size={15} color="#fff" />
                <Text style={styles.newBtnText}>New Folder</Text>
              </Pressable>
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const items = getFolderLogs(item.id);
          const covers = items.slice(0, 4).map((l) => l.media.media_image).filter(Boolean);
          const visColor =
            item.visibility === 'public'
              ? theme.success
              : item.visibility === 'unlisted'
                ? theme.warning
                : theme.textMuted;
          return (
            <Pressable
              style={[styles.tile, { backgroundColor: theme.surface, borderColor: theme.border }]}
              onPress={() => navigation.navigate('FolderDetail', { folderId: item.id })}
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
                  <FolderIcon size={24} color={theme.textFaint} />
                )}
              </View>
              <View style={styles.tileInfo}>
                <Text style={[styles.tileTitle, { color: theme.text }]} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={styles.tileMeta}>
                  <Text style={{ color: visColor, fontFamily: FONTS.bodySemi }}>
                    {item.visibility.charAt(0).toUpperCase() + item.visibility.slice(1)}
                  </Text>
                  <Text style={{ color: theme.textMuted }}>
                    {' · '}
                    {items.length} {items.length === 1 ? 'title' : 'titles'}
                  </Text>
                </Text>
              </View>
            </Pressable>
          );
        }}
      />

      <Modal visible={createOpen} transparent animationType="fade" onRequestClose={() => setCreateOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setCreateOpen(false)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.modalTitle, { color: theme.text }]}>New Collection</Text>
            <Text style={styles.fieldLabel}>FOLDER NAME</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Cozy Fantasy"
              placeholderTextColor="#71717A"
              style={styles.input}
            />
            <Text style={styles.fieldLabel}>DESCRIPTION</Text>
            <TextInput
              value={desc}
              onChangeText={setDesc}
              placeholder="Optional note about this folder"
              placeholderTextColor="#71717A"
              style={styles.input}
            />
            {!incognitoUnlocked && (
              <>
                <Text style={styles.fieldLabel}>VISIBILITY</Text>
                <View style={styles.visRow}>
                  {(['private', 'unlisted', 'public'] as FolderVisibility[]).map((v) => {
                    const active = vis === v;
                    return (
                      <Pressable
                        key={v}
                        style={[
                          styles.visBtn,
                          {
                            backgroundColor: active ? theme.accentSoft : theme.surface2,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setVis(v)}
                      >
                        <Text style={[styles.visText, { color: active ? theme.accentText : theme.textMuted }]}>
                          {v.charAt(0).toUpperCase() + v.slice(1)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            )}
            <View style={styles.modalActions}>
              <Pressable style={styles.ghostBtn} onPress={() => setCreateOpen(false)}>
                <Text style={styles.ghostText}>Cancel</Text>
              </Pressable>
              <Pressable style={[styles.saveBtn, { backgroundColor: theme.accent }]} onPress={handleCreate}>
                <Text style={styles.saveText}>Create</Text>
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
  headerBlock: { marginBottom: 16 },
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
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  title: { fontFamily: FONTS.displayHeavy, fontSize: 26, letterSpacing: -0.4 },
  newBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  newBtnText: { fontFamily: FONTS.display, fontSize: 13.5, color: '#fff' },
  tile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: 13,
    borderWidth: 1,
    marginBottom: 12,
  },
  collage: {
    width: 72,
    height: 72,
    borderRadius: 10,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  collageGrid: {
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  collageCell: {
    width: '50%',
    height: '50%',
    backgroundColor: '#191826',
  },
  tileInfo: { flex: 1, minWidth: 0, gap: 5 },
  tileTitle: { fontFamily: FONTS.displayHeavy, fontSize: 16.5, lineHeight: 21 },
  tileMeta: { fontFamily: FONTS.body, fontSize: 13 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(6,6,10,0.84)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
  },
  modalTitle: { fontFamily: FONTS.display, fontSize: 18, marginBottom: 12 },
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
  visRow: { flexDirection: 'row', gap: 8 },
  visBtn: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  visText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  modalActions: {
    marginTop: 18,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  ghostBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    justifyContent: 'center',
  },
  ghostText: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#E4E4E7' },
  saveBtn: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 9,
    justifyContent: 'center',
  },
  saveText: { fontFamily: FONTS.display, fontSize: 13.5, color: '#fff' },
});
