import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, StatusBar, StyleSheet, View } from 'react-native';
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

  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let prompting = false;
    const checkOta = async () => {
      try {
        const res = await Updates.checkForUpdateAsync();
        if (res.isAvailable) {
          await Updates.fetchUpdateAsync();
          if (!prompting) {
            prompting = true;
            Alert.alert(
              'Update Ready',
              'A new ReNote update has been downloaded. Restart now to apply it?',
              [
                { text: 'Later', style: 'cancel', onPress: () => { prompting = false; } },
                { text: 'Restart Now', onPress: () => { Updates.reloadAsync().catch(() => {}); } },
              ]
            );
          }
        }
      } catch {
        // Offline or dev runtime — ignore cleanly
      }
    };
    checkOta();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkOta();
    });
    return () => sub.remove();
  }, []);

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
});
