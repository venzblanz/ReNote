import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BRAND_ASSETS, getAvatarSource } from '../assetsMap';
import { useApp } from '../sync/AppContext';
import { FONTS, getTheme } from '../theme/tokens';
import { BellIcon } from './Icons';

interface TopHeaderProps {
  onBrandPress?: () => void;
  onBellPress?: () => void;
  onAvatarPress?: () => void;
  transparent?: boolean;
}

export function TopHeader({
  onBrandPress,
  onBellPress,
  onAvatarPress,
  transparent = false,
}: TopHeaderProps) {
  const insets = useSafeAreaInsets();
  const {
    profile,
    incognitoUnlocked,
    lockIncognito,
    syncStatus,
    pendingCount,
    syncNow,
  } = useApp();
  const theme = getTheme(incognitoUnlocked);

  return (
    <View
      style={[
        styles.wrapper,
        {
          paddingTop: insets.top,
          backgroundColor: transparent ? 'transparent' : theme.heroBg,
        },
      ]}
    >
      {incognitoUnlocked && (
        <View style={styles.incognitoRibbon}>
          <Text style={styles.incognitoRibbonLabel}>INCOGNITO MODE</Text>
          <Pressable style={styles.incognitoExitBtn} onPress={lockIncognito}>
            <Text style={styles.incognitoExitText}>EXIT</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.inner}>
        <Pressable style={styles.brandPill} onPress={onBrandPress}>
          <View style={styles.mascotWrap}>
            <Image
              source={incognitoUnlocked ? BRAND_ASSETS.mascotPeekingRed : BRAND_ASSETS.mascotPeeking}
              style={styles.mascotImg}
              resizeMode="contain"
            />
          </View>
          <Text style={styles.brandText}>renote</Text>
        </Pressable>

        <View style={styles.rightRow}>
          {(syncStatus === 'syncing' || syncStatus === 'waking' || syncStatus === 'offline' || pendingCount > 0) && (
            <Pressable
              style={[
                styles.syncChip,
                {
                  borderColor:
                    syncStatus === 'offline'
                      ? 'rgba(251,191,36,0.35)'
                      : 'rgba(255,255,255,0.12)',
                },
              ]}
              onPress={() => syncNow({ silent: false })}
            >
              <View
                style={[
                  styles.syncDot,
                  {
                    backgroundColor:
                      syncStatus === 'offline'
                        ? '#FBBF24'
                        : syncStatus === 'waking'
                          ? '#A78BFA'
                          : '#34D399',
                  },
                ]}
              />
              <Text style={styles.syncText}>
                {syncStatus === 'waking'
                  ? 'Waking…'
                  : syncStatus === 'syncing'
                    ? 'Syncing'
                    : syncStatus === 'offline'
                      ? pendingCount > 0
                        ? `Local · ${pendingCount}`
                        : 'Local'
                      : `${pendingCount}`}
              </Text>
            </Pressable>
          )}

          <Pressable style={styles.bellBtn} onPress={onBellPress} accessibilityLabel="Notifications">
            <BellIcon size={18} color="#E4E4E7" />
          </Pressable>

          <Pressable
            style={[styles.avatarWrap, { borderColor: theme.accentBorder }]}
            onPress={onAvatarPress}
            accessibilityLabel="Profile"
          >
            <Image
              source={getAvatarSource(profile?.profile_image)}
              style={styles.avatarImg}
            />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    zIndex: 20,
  },
  incognitoRibbon: {
    width: '100%',
    backgroundColor: '#141418',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
    paddingVertical: 5,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  incognitoRibbonLabel: {
    fontFamily: FONTS.bodyBold,
    fontSize: 11,
    letterSpacing: 1.4,
    color: '#E4E4E7',
  },
  incognitoExitBtn: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#261114',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.42)',
  },
  incognitoExitText: {
    fontFamily: FONTS.bodyBold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: '#FCA5A5',
  },
  inner: {
    height: 60,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandPill: {
    height: 44,
    paddingLeft: 6,
    paddingRight: 16,
    borderRadius: 22,
    backgroundColor: '#111018',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mascotWrap: {
    width: 44,
    height: 44,
    overflow: 'visible',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  mascotImg: {
    width: 50,
    height: 42,
    marginBottom: -2,
  },
  brandText: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 19,
    color: '#FFFFFF',
    letterSpacing: -0.4,
  },
  rightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  syncChip: {
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: '#14131D',
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  syncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  syncText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 11,
    color: '#D4D4D8',
  },
  bellBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#14131D',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    padding: 2,
    backgroundColor: '#27243A',
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.45)',
    overflow: 'hidden',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 17,
  },
});
