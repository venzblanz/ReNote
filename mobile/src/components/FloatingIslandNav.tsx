import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getAvatarSource } from '../assetsMap';
import { useApp } from '../sync/AppContext';
import { FONTS, getTheme } from '../theme/tokens';
import { DiceIcon, HomeIcon, LibraryGridIcon, PlusIcon } from './Icons';

export type ActiveTab = 'Home' | 'Library' | 'AddTitle' | 'Profile' | 'Other';

interface FloatingIslandNavProps {
  active: ActiveTab;
  onNavigate: (tab: 'Home' | 'Library' | 'AddTitle' | 'Profile') => void;
  onPickPress: () => void;
}

export function FloatingIslandNav({
  active,
  onNavigate,
  onPickPress,
}: FloatingIslandNavProps) {
  const insets = useSafeAreaInsets();
  const { profile, incognitoUnlocked } = useApp();
  const theme = getTheme(incognitoUnlocked);

  const tap = (fn: () => void) => {
    Haptics.selectionAsync().catch(() => {});
    fn();
  };

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.outer,
        { bottom: Math.max(insets.bottom, 10) + 6 },
      ]}
    >
      <View style={[styles.island, { backgroundColor: theme.dockBg }]}>
        <Pressable
          unstable_pressDelay={0}
          style={({ pressed }) => [
            styles.slot,
            active === 'Home' && { backgroundColor: theme.accentSoft },
            pressed && { opacity: 0.7, transform: [{ scale: 0.96 }] },
          ]}
          onPress={() => tap(() => onNavigate('Home'))}
        >
          <HomeIcon
            size={20}
            color={active === 'Home' ? theme.accentText : 'rgba(240,237,255,0.52)'}
            filled={active === 'Home'}
          />
          <Text style={[styles.label, active === 'Home' && styles.labelActive]}>Home</Text>
        </Pressable>

        <Pressable
          unstable_pressDelay={0}
          style={({ pressed }) => [
            styles.slot,
            active === 'Library' && { backgroundColor: theme.accentSoft },
            pressed && { opacity: 0.7, transform: [{ scale: 0.96 }] },
          ]}
          onPress={() => tap(() => onNavigate('Library'))}
        >
          <LibraryGridIcon
            size={20}
            color={active === 'Library' ? theme.accentText : 'rgba(240,237,255,0.52)'}
            filled={active === 'Library'}
          />
          <Text style={[styles.label, active === 'Library' && styles.labelActive]}>Library</Text>
        </Pressable>

        <Pressable
          unstable_pressDelay={0}
          style={({ pressed }) => [
            styles.centerSlot,
            pressed && { opacity: 0.75, transform: [{ scale: 0.94 }] },
          ]}
          onPress={() => tap(() => onNavigate('AddTitle'))}
          accessibilityLabel="Add Title"
        >
          <View style={[styles.centerBtn, { backgroundColor: theme.accent }]}>
            <PlusIcon size={21} color="#FFFFFF" />
          </View>
        </Pressable>

        <Pressable
          unstable_pressDelay={0}
          style={({ pressed }) => [
            styles.slot,
            pressed && { opacity: 0.7, transform: [{ scale: 0.96 }] },
          ]}
          onPress={() => tap(onPickPress)}
        >
          <DiceIcon size={20} color="rgba(240,237,255,0.58)" />
          <Text style={styles.label}>Pick</Text>
        </Pressable>

        <Pressable
          unstable_pressDelay={0}
          style={({ pressed }) => [
            styles.slot,
            active === 'Profile' && { backgroundColor: theme.accentSoft },
            pressed && { opacity: 0.7, transform: [{ scale: 0.96 }] },
          ]}
          onPress={() => tap(() => onNavigate('Profile'))}
        >
          <View
            style={[
              styles.avatarRing,
              active === 'Profile' && { borderColor: theme.accent },
            ]}
          >
            <Image
              source={getAvatarSource(profile?.profile_image)}
              style={styles.avatarImg}
            />
          </View>
          <Text style={[styles.label, active === 'Profile' && styles.labelActive]}>Profile</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    zIndex: 90,
  },
  island: {
    width: '100%',
    maxWidth: 440,
    height: 64,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.11)',
    padding: 6,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  slot: {
    flex: 1,
    height: '100%',
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  centerSlot: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  label: {
    fontFamily: FONTS.bodySemi,
    fontSize: 10.5,
    color: 'rgba(240, 237, 255, 0.54)',
  },
  labelActive: {
    color: '#F5F0FF',
  },
  avatarRing: {
    padding: 1.5,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  avatarImg: {
    width: 20,
    height: 20,
    borderRadius: 6,
  },
});
