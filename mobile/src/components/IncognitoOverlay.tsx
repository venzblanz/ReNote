import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { subscribeToast, ToastState, useApp } from '../sync/AppContext';
import { FONTS, getTheme } from '../theme/tokens';
import { CloseIcon, LockIcon } from './Icons';

export function IncognitoFab() {
  const insets = useSafeAreaInsets();
  const { incognitoUnlocked, lockIncognito, setIncognitoModalOpen } = useApp();

  return (
    <Pressable
      style={[
        styles.fab,
        {
          bottom: Math.max(insets.bottom, 10) + 82,
          backgroundColor: incognitoUnlocked ? '#261114' : '#14121D',
          borderColor: incognitoUnlocked ? 'rgba(239,68,68,0.48)' : 'rgba(255,255,255,0.12)',
        },
      ]}
      onPress={() => {
        if (incognitoUnlocked) {
          lockIncognito();
        } else {
          setIncognitoModalOpen(true);
        }
      }}
      accessibilityLabel={incognitoUnlocked ? 'Exit Incognito Mode' : 'Enter Incognito Mode'}
    >
      <LockIcon size={16} color={incognitoUnlocked ? '#FCA5A5' : '#D8D2EC'} />
    </Pressable>
  );
}

export function IncognitoPinModal() {
  const {
    incognitoModalOpen,
    setIncognitoModalOpen,
    settings,
    setupIncognitoPin,
    unlockIncognito,
    showToast,
  } = useApp();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const hasPin = Boolean(settings?.has_secret_pin);

  const handleSubmit = async () => {
    if (pin.trim().length < 4) {
      setError('PIN must be at least 4 characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (hasPin) {
        await unlockIncognito(pin.trim());
        showToast('Incognito Mode unlocked', 'success');
      } else {
        await setupIncognitoPin(pin.trim());
        showToast('Incognito PIN set & unlocked', 'success');
      }
      setPin('');
      setIncognitoModalOpen(false);
    } catch (err: any) {
      setError(err?.message || 'Unable to verify PIN.');
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    setPin('');
    setError('');
    setIncognitoModalOpen(false);
  };

  return (
    <Modal visible={incognitoModalOpen} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close}>
        <Pressable style={styles.dialog} onPress={(e) => e.stopPropagation()}>
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{hasPin ? 'INCOGNITO MODE' : 'Set Incognito PIN'}</Text>
              <Text style={styles.desc}>
                {hasPin
                  ? 'Enter your PIN to access your hidden library and folders.'
                  : 'Create a 4+ character PIN to protect your hidden collection.'}
              </Text>
            </View>
            <Pressable onPress={close} style={styles.closeBtn}>
              <CloseIcon size={17} color="#A1A1AA" />
            </Pressable>
          </View>

          <TextInput
            value={pin}
            onChangeText={(t) => {
              setPin(t);
              if (error) setError('');
            }}
            placeholder="Enter PIN or passphrase"
            placeholderTextColor="#71717A"
            secureTextEntry
            autoFocus
            style={styles.input}
            onSubmitEditing={handleSubmit}
          />
          {!!error && <Text style={styles.err}>{error}</Text>}

          <View style={styles.actions}>
            <Pressable style={styles.ghostBtn} onPress={close}>
              <Text style={styles.ghostText}>Cancel</Text>
            </Pressable>
            <Pressable style={styles.primaryBtn} onPress={handleSubmit} disabled={busy}>
              {busy ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.primaryText}>{hasPin ? 'Unlock' : 'Set PIN & Unlock'}</Text>
              )}
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function GlobalToast() {
  const insets = useSafeAreaInsets();
  const { incognitoUnlocked } = useApp();
  const [toast, setToast] = useState<ToastState | null>(null);
  const theme = getTheme(incognitoUnlocked);

  useEffect(() => subscribeToast(setToast), []);

  if (!toast) return null;

  const borderColor =
    toast.tone === 'error'
      ? 'rgba(239,68,68,0.45)'
      : toast.tone === 'success'
        ? 'rgba(52,211,153,0.45)'
        : theme.borderStrong;

  return (
    <View
      pointerEvents="none"
      style={[styles.toastHost, { top: insets.top + 68 }]}
    >
      <View style={[styles.toastCard, { borderColor }]}>
        <Text style={styles.toastText}>{toast.message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 85,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 6, 10, 0.84)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  dialog: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 16,
    backgroundColor: '#12111A',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    padding: 20,
  },
  head: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 14,
  },
  title: {
    fontFamily: FONTS.display,
    fontSize: 17,
    color: '#FFFFFF',
    marginBottom: 4,
  },
  desc: {
    fontFamily: FONTS.body,
    fontSize: 13,
    lineHeight: 18,
    color: '#A1A1AA',
  },
  closeBtn: {
    padding: 4,
  },
  input: {
    height: 44,
    borderRadius: 10,
    backgroundColor: '#0B0A12',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    color: '#FFFFFF',
    fontFamily: FONTS.body,
    fontSize: 15,
  },
  err: {
    marginTop: 8,
    fontFamily: FONTS.bodyMedium,
    fontSize: 12.5,
    color: '#FCA5A5',
  },
  actions: {
    marginTop: 16,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  ghostBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: '#161520',
    justifyContent: 'center',
  },
  ghostText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13.5,
    color: '#E4E4E7',
  },
  primaryBtn: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#7C3AED',
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  toastHost: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 120,
  },
  toastCard: {
    maxWidth: 420,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 11,
    backgroundColor: '#161520',
    borderWidth: 1,
  },
  toastText: {
    fontFamily: FONTS.bodyMedium,
    fontSize: 13,
    color: '#F5F3FF',
    textAlign: 'center',
  },
});
