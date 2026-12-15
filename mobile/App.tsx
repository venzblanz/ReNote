import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Image,
  Modal,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Linking from 'expo-linking';
import * as Updates from 'expo-updates';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts, Outfit_700Bold, Outfit_800ExtraBold } from '@expo-google-fonts/outfit';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';

import { BRAND_ASSETS } from './src/assetsMap';
import { FONTS, NORMAL_THEME } from './src/theme/tokens';

import { AppProvider, useApp } from './src/sync/AppContext';
import { ActiveTab, FloatingIslandNav } from './src/components/FloatingIslandNav';
import { GlobalToast, IncognitoFab, IncognitoPinModal } from './src/components/IncognitoOverlay';
import { PickForMeModal } from './src/components/PickForMeModal';
import { AuthScreen } from './src/screens/AuthScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { AddTitleScreen } from './src/screens/AddTitleScreen';
import { MediaDetailScreen } from './src/screens/MediaDetailScreen';
import { FoldersScreen } from './src/screens/FoldersScreen';
import { FolderDetailScreen } from './src/screens/FolderDetailScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { ImportExportScreen } from './src/screens/ImportExportScreen';
import { ImportJobDetailScreen } from './src/screens/ImportJobDetailScreen';
import { NotificationsScreen } from './src/screens/NotificationsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { PublicProfileScreen, SharedFolderScreen } from './src/screens/GuestScreens';

const Stack = createNativeStackNavigator();
const navRef = createNavigationContainerRef<any>();

const linking = {
  prefixes: [
    Linking.createURL('/'),
    'renote://',
    'https://renote-efzp.onrender.com',
    'https://renote-c16n.onrender.com',
    'https://renote.app',
    'https://www.renote.app',
  ],
  config: {
    screens: {
      Home: '',
      Library: 'library',
      AddTitle: 'library/add',
      Folders: 'library/folders',
      Profile: 'profile',
      Settings: 'settings',
      PublicProfile: 'u/:username',
      SharedFolder: 's/folder/:token',
    },
  },
};

function MainShell() {
  const { booted, isAuthenticated, pickerOpen, setPickerOpen, incognitoUnlocked } = useApp();
  const [currentRoute, setCurrentRoute] = useState<string>('Home');
  const currentRouteRef = useRef<string>('Home');

  if (!booted) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator color="#A78BFA" size="large" />
      </View>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <AuthScreen />
        <GlobalToast />
      </>
    );
  }

  const activeTab: ActiveTab =
    currentRoute === 'Home'
      ? 'Home'
      : currentRoute === 'Library' || currentRoute === 'Folders' || currentRoute === 'FolderDetail'
        ? 'Library'
        : currentRoute === 'AddTitle'
          ? 'AddTitle'
          : currentRoute === 'Profile' || currentRoute === 'Settings'
            ? 'Profile'
            : 'Other';

  const hideFloatingChrome = currentRoute === 'PublicProfile' || currentRoute === 'SharedFolder';

  return (
    <View style={[styles.shell, { backgroundColor: incognitoUnlocked ? '#09090B' : '#0E0A1A' }]}>
      <NavigationContainer
        ref={navRef}
        linking={linking}
        onReady={() => {
          const r = navRef.getCurrentRoute()?.name;
          if (r && r !== currentRouteRef.current) {
            currentRouteRef.current = r;
            setCurrentRoute(r);
          }
        }}
        onStateChange={() => {
          const r = navRef.getCurrentRoute()?.name;
          if (r && r !== currentRouteRef.current) {
            currentRouteRef.current = r;
            setCurrentRoute(r);
          }
        }}
      >
        <Stack.Navigator
          screenOptions={{
            headerShown: false,
            animation: 'fade',
            animationDuration: 130,
            contentStyle: { backgroundColor: incognitoUnlocked ? '#09090B' : '#0E0A1A' },
          }}
        >
          <Stack.Screen name="Home" component={HomeScreen} />
          <Stack.Screen name="Library" component={LibraryScreen} />
          <Stack.Screen name="AddTitle" component={AddTitleScreen} />
          <Stack.Screen name="MediaDetail" component={MediaDetailScreen} />
          <Stack.Screen name="Folders" component={FoldersScreen} />
          <Stack.Screen name="FolderDetail" component={FolderDetailScreen} />
          <Stack.Screen name="Profile" component={ProfileScreen} />
          <Stack.Screen name="ImportExport" component={ImportExportScreen} />
          <Stack.Screen name="ImportJobDetail" component={ImportJobDetailScreen} />
          <Stack.Screen name="Notifications" component={NotificationsScreen} />
          <Stack.Screen name="Settings" component={SettingsScreen} />
          <Stack.Screen name="PublicProfile" component={PublicProfileScreen} />
          <Stack.Screen name="SharedFolder" component={SharedFolderScreen} />
        </Stack.Navigator>
      </NavigationContainer>

      {!hideFloatingChrome && (
        <>
          <IncognitoFab />
          <FloatingIslandNav
            active={activeTab}
            onNavigate={(tab) => {
              if (navRef.isReady()) navRef.navigate(tab);
            }}
            onPickPress={() => setPickerOpen(true)}
          />
        </>
      )}

      <PickForMeModal
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onOpenLog={(logId) => {
          if (navRef.isReady()) navRef.navigate('MediaDetail', { logId });
        }}
      />
      <IncognitoPinModal />
      <GlobalToast />
    </View>
  );
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Outfit_700Bold,
    Outfit_800ExtraBold,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let checking = false;
    const checkOta = async () => {
      if (checking) return;
      checking = true;
      try {
        const res = await Updates.checkForUpdateAsync();
        if (res.isAvailable) {
          await Updates.fetchUpdateAsync();
          setUpdateReady(true);
        }
      } catch {
        // Offline or dev runtime — ignore cleanly
      } finally {
        checking = false;
      }
    };
    checkOta();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkOta();
    });
    return () => sub.remove();
  }, []);

  const handleCloseToApply = () => {
    setUpdateReady(false);
    if (Platform.OS === 'android') {
      BackHandler.exitApp();
    } else {
      Updates.reloadAsync().catch(() => {});
    }
  };

  if (!fontsLoaded) {
    return (
      <View style={styles.splash}>
        <StatusBar barStyle="light-content" />
        <ActivityIndicator color="#A78BFA" size="large" />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <AppProvider>
        <MainShell />
      </AppProvider>

      {/* Matte Obsidian Squircle Update Ready Modal */}
      <Modal
        visible={updateReady}
        transparent
        animationType="fade"
        onRequestClose={() => setUpdateReady(false)}
      >
        <View style={styles.updateBackdrop}>
          <View style={styles.updateCard}>
            <Image
              source={BRAND_ASSETS.mascotPeeking}
              style={styles.updateMascot}
              resizeMode="contain"
            />
            <Text style={styles.updateEyebrow}>NEW VERSION DOWNLOADED</Text>
            <Text style={styles.updateTitle}>Update Ready</Text>
            <Text style={styles.updateDesc}>
              {Platform.OS === 'android'
                ? 'A newer version of ReNote is ready. Close the app now and reopen it to apply the update.'
                : 'A newer version of ReNote is ready. Restart now to apply the update.'}
            </Text>
            <View style={styles.updateActions}>
              <Pressable
                style={({ pressed }) => [styles.updateLaterBtn, pressed && { opacity: 0.72 }]}
                onPress={() => setUpdateReady(false)}
              >
                <Text style={styles.updateLaterText}>Later</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.updateApplyBtn, pressed && { opacity: 0.8 }]}
                onPress={handleCloseToApply}
              >
                <Text style={styles.updateApplyText}>
                  {Platform.OS === 'android' ? 'Close App' : 'Restart App'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1 },
  splash: {
    flex: 1,
    backgroundColor: '#09090D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 6, 10, 0.86)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 22,
  },
  updateCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#12111A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 20,
    alignItems: 'center',
  },
  updateMascot: {
    width: 72,
    height: 60,
    marginBottom: 10,
  },
  updateEyebrow: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: NORMAL_THEME.accentText,
    marginBottom: 4,
  },
  updateTitle: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 21,
    color: '#FFFFFF',
    letterSpacing: -0.3,
    marginBottom: 8,
  },
  updateDesc: {
    fontFamily: FONTS.body,
    fontSize: 13.5,
    lineHeight: 20,
    color: '#A1A1AA',
    textAlign: 'center',
    marginBottom: 20,
  },
  updateActions: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
  },
  updateLaterBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#1A1826',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateLaterText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13.5,
    color: '#D4D4D8',
  },
  updateApplyBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    backgroundColor: NORMAL_THEME.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateApplyText: {
    fontFamily: FONTS.display,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
});
