import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { mobileApi } from '../api/client';
import { AVAILABLE_AVATARS, getAvatarSource } from '../assetsMap';
import { useApp } from '../sync/AppContext';
import { useResponsive } from '../theme/responsive';
import { FONTS, getTheme } from '../theme/tokens';
import { ChevronLeftIcon } from '../components/Icons';
import { TopHeader } from '../components/TopHeader';

export function SettingsScreen({ navigation }: { navigation: any }) {
  const insets = useSafeAreaInsets();
  const {
    profile,
    settings,
    incognitoUnlocked,
    apiBaseUrl,
    updateApiBaseUrl,
    syncStatus,
    lastSyncedAt,
    pendingCount,
    syncNow,
    updateProfile,
    updateSettings,
    setupIncognitoPin,
    changeIncognitoPin,
    removeIncognitoPin,
    logout,
    showToast,
  } = useApp();
  const theme = getTheme(incognitoUnlocked);
  const resp = useResponsive();

  const [displayName, setDisplayName] = useState(profile?.profile_name || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [avatar, setAvatar] = useState(profile?.profile_image || AVAILABLE_AVATARS[0]);
  const [isPublic, setIsPublic] = useState(Boolean(profile?.is_public ?? true));
  const [emailNotif, setEmailNotif] = useState(Boolean(settings?.email_notification ?? true));
  const [serverDraft, setServerDraft] = useState(apiBaseUrl);

  // Incognito PIN fields
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  // Danger zone password
  const [dangerPw, setDangerPw] = useState('');
  const [deleteWord, setDeleteWord] = useState('');

  useEffect(() => {
    setDisplayName(profile?.profile_name || '');
    setBio(profile?.bio || '');
    setAvatar(profile?.profile_image || AVAILABLE_AVATARS[0]);
    setIsPublic(Boolean(profile?.is_public ?? true));
    setEmailNotif(Boolean(settings?.email_notification ?? true));
  }, [profile, settings]);

  const isDirty =
    displayName !== (profile?.profile_name || '') ||
    bio !== (profile?.bio || '') ||
    avatar !== (profile?.profile_image || AVAILABLE_AVATARS[0]) ||
    isPublic !== Boolean(profile?.is_public ?? true) ||
    emailNotif !== Boolean(settings?.email_notification ?? true);

  const handleSave = async () => {
    await updateProfile({
      profile_name: displayName.trim().slice(0, 30),
      bio: bio.trim().slice(0, 500),
      profile_image: avatar,
      is_public: isPublic,
    });
    await updateSettings({ email_notification: emailNotif });
    showToast('Settings saved', 'success');
  };

  const handleDiscard = () => {
    setDisplayName(profile?.profile_name || '');
    setBio(profile?.bio || '');
    setAvatar(profile?.profile_image || AVAILABLE_AVATARS[0]);
    setIsPublic(Boolean(profile?.is_public ?? true));
    setEmailNotif(Boolean(settings?.email_notification ?? true));
  };

  const handlePinSubmit = async () => {
    setPinBusy(true);
    try {
      if (!settings?.has_secret_pin) {
        await setupIncognitoPin(newPin.trim());
        showToast('Incognito PIN set & unlocked', 'success');
      } else {
        await changeIncognitoPin(currentPin.trim(), newPin.trim());
        showToast('Incognito PIN updated', 'success');
      }
      setCurrentPin('');
      setNewPin('');
    } catch (err: any) {
      showToast(err?.message || 'PIN update failed', 'error');
    } finally {
      setPinBusy(false);
    }
  };

  const handleRemovePin = async () => {
    if (!currentPin.trim()) {
      showToast('Enter your current PIN first', 'error');
      return;
    }
    setPinBusy(true);
    try {
      await removeIncognitoPin(currentPin.trim());
      setCurrentPin('');
      showToast('Incognito PIN removed', 'info');
    } catch (err: any) {
      showToast(err?.message || 'Incorrect current PIN', 'error');
    } finally {
      setPinBusy(false);
    }
  };

  const handleDeactivate = () => {
    if (!dangerPw) {
      showToast('Enter your current password first', 'error');
      return;
    }
    Alert.alert('Deactivate account?', 'You will be signed out until reactivated.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Deactivate',
        style: 'destructive',
        onPress: async () => {
          try {
            await mobileApi.deactivateAccount(dangerPw);
            await logout();
          } catch (err: any) {
            showToast(err?.message || 'Deactivation failed', 'error');
          }
        },
      },
    ]);
  };

  const handleDelete = () => {
    if (!dangerPw || deleteWord.trim() !== 'DELETE') {
      showToast('Enter your current password and type DELETE', 'error');
      return;
    }
    Alert.alert('Delete account permanently?', 'All your library logs and folders will be erased.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete Forever',
        style: 'destructive',
        onPress: async () => {
          try {
            await mobileApi.deleteAccount(dangerPw, 'DELETE');
            await logout();
          } catch (err: any) {
            showToast(err?.message || 'Account deletion failed', 'error');
          }
        },
      },
    ]);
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
          paddingBottom: resp.bottomDockInset + (isDirty ? 76 : 0),
          maxWidth: resp.maxContentWidth,
          alignSelf: 'center',
          width: '100%',
        }}
      >
        <Pressable style={styles.backBtn} onPress={() => navigation.goBack()}>
          <ChevronLeftIcon size={15} color="#E4E4E7" />
          <Text style={styles.backText}>Back</Text>
        </Pressable>

        <Text style={[styles.pageTitle, { color: theme.text }]}>Settings</Text>

        {/* Profile Section */}
        <Text style={[styles.sectionHead, { color: theme.text }]}>Profile</Text>
        <Text style={styles.label}>DISPLAY NAME</Text>
        <TextInput
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={30}
          style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border }]}
        />
        <Text style={styles.label}>BIO</Text>
        <TextInput
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={500}
          style={[styles.input, styles.textarea, { backgroundColor: theme.surface, borderColor: theme.border }]}
        />

        <Text style={styles.label}>AVATAR</Text>
        <View style={styles.avatarGrid}>
          {AVAILABLE_AVATARS.map((fn) => {
            const active = avatar === fn;
            return (
              <Pressable
                key={fn}
                style={[
                  styles.avatarChoice,
                  active && { borderColor: theme.accent, borderWidth: 2 },
                ]}
                onPress={() => setAvatar(fn)}
              >
                <Image source={getAvatarSource(fn)} style={styles.avatarThumb} />
              </Pressable>
            );
          })}
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.switchTitle}>Public Profile</Text>
            <Text style={styles.switchSub}>Allow guests to view your profile and public collections via link or QR</Text>
          </View>
          <Switch value={isPublic} onValueChange={setIsPublic} trackColor={{ true: theme.accent }} />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.switchTitle}>Email Notifications</Text>
            <Text style={styles.switchSub}>Receive account security and recovery emails</Text>
          </View>
          <Switch value={emailNotif} onValueChange={setEmailNotif} trackColor={{ true: theme.accent }} />
        </View>

        {/* Privacy & Incognito PIN */}
        <Text style={[styles.sectionHead, { color: theme.text }]}>Incognito Mode PIN</Text>
        <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={styles.panelSub}>
            Status:{' '}
            <Text style={{ color: settings?.has_secret_pin ? theme.success : theme.textMuted, fontFamily: FONTS.bodyBold }}>
              {settings?.has_secret_pin
                ? incognitoUnlocked
                  ? 'PIN Set · Unlocked'
                  : 'PIN Set · Locked'
                : 'Not Set'}
            </Text>
          </Text>
          {settings?.has_secret_pin && (
            <TextInput
              value={currentPin}
              onChangeText={setCurrentPin}
              placeholder="Current PIN"
              placeholderTextColor="#71717A"
              secureTextEntry
              style={styles.innerInput}
            />
          )}
          <TextInput
            value={newPin}
            onChangeText={setNewPin}
            placeholder={settings?.has_secret_pin ? 'New PIN (4+ chars)' : 'Set new PIN (4+ chars)'}
            placeholderTextColor="#71717A"
            secureTextEntry
            style={styles.innerInput}
          />
          <View style={styles.rowBtns}>
            <Pressable
              style={[styles.btnPrimary, { backgroundColor: theme.accent }]}
              disabled={pinBusy}
              onPress={handlePinSubmit}
            >
              {pinBusy ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.btnPrimaryText}>
                  {settings?.has_secret_pin ? 'Change PIN' : 'Set PIN'}
                </Text>
              )}
            </Pressable>
            {settings?.has_secret_pin && (
              <Pressable style={styles.btnSecondary} onPress={handleRemovePin} disabled={pinBusy}>
                <Text style={styles.btnSecondaryText}>Remove PIN</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Local-First SQLite & Cloud Sync */}
        <Text style={[styles.sectionHead, { color: theme.text }]}>Local-First Cloud Sync</Text>
        <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={styles.panelTitle}>SQLite First · Automatic Supabase Sync</Text>
          <Text style={styles.panelSub}>
            State: {syncStatus.toUpperCase()} · Pending offline edits: {pendingCount}
            {lastSyncedAt ? `\nLast synced: ${new Date(lastSyncedAt).toLocaleString()}` : ''}
          </Text>
          <Text style={styles.label}>CLOUD SERVER URL</Text>
          <TextInput
            value={serverDraft}
            onChangeText={setServerDraft}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.innerInput}
          />
          <View style={styles.rowBtns}>
            <Pressable
              style={[styles.btnPrimary, { backgroundColor: theme.accent }]}
              onPress={() => syncNow({ silent: false })}
            >
              <Text style={styles.btnPrimaryText}>Sync Now</Text>
            </Pressable>
            <Pressable
              style={styles.btnSecondary}
              onPress={async () => {
                await updateApiBaseUrl(serverDraft);
                showToast('Server URL saved', 'success');
              }}
            >
              <Text style={styles.btnSecondaryText}>Save URL</Text>
            </Pressable>
          </View>
        </View>

        {/* Sign Out & Danger Zone */}
        <Text style={[styles.sectionHead, { color: theme.text }]}>Session & Account</Text>
        <Pressable style={styles.signOutBtn} onPress={logout}>
          <Text style={styles.signOutText}>Sign Out of This Device</Text>
        </Pressable>

        <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: 'rgba(239,68,68,0.28)', marginTop: 14 }]}>
          <Text style={[styles.panelTitle, { color: '#FCA5A5' }]}>Danger Zone</Text>
          <TextInput
            value={dangerPw}
            onChangeText={setDangerPw}
            placeholder="Current password"
            placeholderTextColor="#71717A"
            secureTextEntry
            style={styles.innerInput}
          />
          <TextInput
            value={deleteWord}
            onChangeText={setDeleteWord}
            placeholder='Type DELETE to permanently delete'
            placeholderTextColor="#71717A"
            autoCapitalize="characters"
            style={styles.innerInput}
          />
          <View style={styles.rowBtns}>
            <Pressable style={styles.btnSecondary} onPress={handleDeactivate}>
              <Text style={styles.btnSecondaryText}>Deactivate</Text>
            </Pressable>
            <Pressable style={styles.btnDanger} onPress={handleDelete}>
              <Text style={styles.btnPrimaryText}>Delete Account</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Floating Unsaved Save Bar — lifted cleanly ABOVE the Floating Island Navbar! */}
      {isDirty && (
        <View
          style={[
            styles.saveBar,
            {
              bottom: Math.max(insets.bottom, 10) + 84,
              backgroundColor: theme.surface,
              borderColor: theme.borderStrong,
            },
          ]}
        >
          <Text style={styles.saveBarText}>Unsaved changes</Text>
          <View style={styles.saveBarActions}>
            <Pressable onPress={handleDiscard} style={styles.discardBtn}>
              <Text style={styles.discardText}>Discard</Text>
            </Pressable>
            <Pressable style={[styles.saveNowBtn, { backgroundColor: theme.accent }]} onPress={handleSave}>
              <Text style={styles.saveNowText}>Save</Text>
            </Pressable>
          </View>
        </View>
      )}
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
  sectionHead: { fontFamily: FONTS.display, fontSize: 18, marginTop: 24, marginBottom: 10 },
  label: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.9,
    color: '#A1A1AA',
    marginTop: 8,
    marginBottom: 6,
  },
  input: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    color: '#fff',
    fontFamily: FONTS.body,
    fontSize: 14,
  },
  textarea: { height: 86, textAlignVertical: 'top', paddingTop: 10 },
  avatarGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4, marginBottom: 14 },
  avatarChoice: {
    width: 52,
    height: 52,
    borderRadius: 13,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  avatarThumb: { width: '100%', height: '100%' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  switchTitle: { fontFamily: FONTS.display, fontSize: 14.5, color: '#fff' },
  switchSub: { fontFamily: FONTS.body, fontSize: 12, color: '#8E89A3', marginTop: 2 },
  panel: { borderRadius: 13, borderWidth: 1, padding: 16, gap: 10 },
  panelTitle: { fontFamily: FONTS.display, fontSize: 15, color: '#fff' },
  panelSub: { fontFamily: FONTS.body, fontSize: 12.5, color: '#A1A1AA', lineHeight: 18 },
  innerInput: {
    height: 42,
    borderRadius: 9,
    backgroundColor: '#0B0A12',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    color: '#fff',
    fontFamily: FONTS.body,
    fontSize: 13.5,
  },
  rowBtns: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  btnPrimary: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimaryText: { fontFamily: FONTS.display, fontSize: 13, color: '#fff' },
  btnSecondary: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    backgroundColor: '#1B1A26',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    justifyContent: 'center',
  },
  btnSecondaryText: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#E4E4E7' },
  btnDanger: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    backgroundColor: '#DC2626',
    justifyContent: 'center',
  },
  signOutBtn: {
    height: 44,
    borderRadius: 10,
    backgroundColor: '#161520',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { fontFamily: FONTS.display, fontSize: 14, color: '#F5F3FF' },
  saveBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    maxWidth: 440,
    alignSelf: 'center',
    borderRadius: 13,
    borderWidth: 1,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 105,
  },
  saveBarText: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#F5F3FF' },
  saveBarActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  discardBtn: { paddingHorizontal: 10, height: 34, justifyContent: 'center' },
  discardText: { fontFamily: FONTS.bodySemi, fontSize: 13, color: '#A1A1AA' },
  saveNowBtn: { height: 34, paddingHorizontal: 14, borderRadius: 8, justifyContent: 'center' },
  saveNowText: { fontFamily: FONTS.display, fontSize: 13, color: '#fff' },
});
