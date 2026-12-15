import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { mobileApi } from '../api/client';
import { BRAND_ASSETS } from '../assetsMap';
import { useApp } from '../sync/AppContext';
import { FONTS, NORMAL_THEME } from '../theme/tokens';

type AuthMode = 'login' | 'register' | 'reset';

export function AuthScreen() {
  const insets = useSafeAreaInsets();
  const { login, register } = useApp();

  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async () => {
    setErrorMsg('');
    setStatusMsg('');
    if (!username.trim()) {
      setErrorMsg('Please enter your username.');
      return;
    }
    setBusy(true);
    const wakeTimer = setTimeout(() => {
      setStatusMsg('Waking up cloud server… this only happens on first connection.');
    }, 3500);

    try {
      if (mode === 'login') {
        if (!password) {
          setErrorMsg('Please enter your password.');
          return;
        }
        await login(username.trim(), password);
      } else if (mode === 'register') {
        if (!email.trim() || !password) {
          setErrorMsg('Username, email, and password are required.');
          return;
        }
        await register(username.trim(), email.trim(), password);
      } else {
        const res = await mobileApi.passwordReset(username.trim());
        setStatusMsg(res.message);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to connect right now.');
    } finally {
      clearTimeout(wakeTimer);
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
          <View style={styles.brandRow}>
            <Image source={BRAND_ASSETS.mascotPeeking} style={styles.mascot} resizeMode="contain" />
            <Text style={styles.brand}>renote</Text>
          </View>

          <Text style={styles.heading}>
            {mode === 'login'
              ? 'Welcome back'
              : mode === 'register'
                ? 'Create your library'
                : 'Reset password'}
          </Text>
          <Text style={styles.sub}>
            {mode === 'login'
              ? 'Sign in to sync your local-first anime, manga, novels, movies, and music.'
              : mode === 'register'
                ? 'Start tracking every title in one clean place.'
                : 'Enter your username and we will send a recovery link to its linked email.'}
          </Text>

          <Text style={styles.label}>USERNAME</Text>
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder={mode === 'login' ? 'Username or email' : 'Choose a username'}
            placeholderTextColor="#71717A"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />

          {mode === 'register' && (
            <>
              <Text style={styles.label}>EMAIL</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor="#71717A"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
              />
            </>
          )}

          {mode !== 'reset' && (
            <>
              <Text style={styles.label}>PASSWORD</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Enter password"
                placeholderTextColor="#71717A"
                secureTextEntry
                style={styles.input}
                onSubmitEditing={handleSubmit}
              />
            </>
          )}

          {!!errorMsg && <Text style={styles.errorText}>{errorMsg}</Text>}
          {!!statusMsg && <Text style={styles.statusText}>{statusMsg}</Text>}

          <Pressable style={styles.primaryBtn} onPress={handleSubmit} disabled={busy}>
            {busy ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>
                {mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                    ? 'Create Account'
                    : 'Send Reset Link'}
              </Text>
            )}
          </Pressable>

          <View style={styles.linksRow}>
            {mode === 'login' ? (
              <>
                <Pressable onPress={() => { setErrorMsg(''); setStatusMsg(''); setMode('reset'); }}>
                  <Text style={styles.linkText}>Forgot password?</Text>
                </Pressable>
                <Pressable onPress={() => { setErrorMsg(''); setStatusMsg(''); setMode('register'); }}>
                  <Text style={[styles.linkText, { color: '#C4B5FD' }]}>Create account</Text>
                </Pressable>
              </>
            ) : (
              <Pressable onPress={() => { setErrorMsg(''); setStatusMsg(''); setMode('login'); }}>
                <Text style={[styles.linkText, { color: '#C4B5FD' }]}>Back to Sign In</Text>
              </Pressable>
            )}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: NORMAL_THEME.heroBg,
  },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: NORMAL_THEME.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: NORMAL_THEME.border,
    padding: 24,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 18,
  },
  mascot: {
    width: 44,
    height: 44,
  },
  brand: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 24,
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  heading: {
    fontFamily: FONTS.displayHeavy,
    fontSize: 23,
    color: '#FFFFFF',
    marginBottom: 6,
  },
  sub: {
    fontFamily: FONTS.body,
    fontSize: 13.5,
    lineHeight: 19,
    color: '#A1A1AA',
    marginBottom: 18,
  },
  label: {
    fontFamily: FONTS.bodyBold,
    fontSize: 11,
    letterSpacing: 0.9,
    color: '#A1A1AA',
    marginBottom: 6,
    marginTop: 10,
  },
  input: {
    height: 46,
    borderRadius: 10,
    backgroundColor: '#0B0A12',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 14,
    color: '#FFFFFF',
    fontFamily: FONTS.body,
    fontSize: 14.5,
  },
  errorText: {
    marginTop: 12,
    fontFamily: FONTS.bodyMedium,
    fontSize: 13,
    color: '#FCA5A5',
  },
  statusText: {
    marginTop: 12,
    fontFamily: FONTS.bodyMedium,
    fontSize: 13,
    color: '#C4B5FD',
  },
  primaryBtn: {
    marginTop: 20,
    height: 46,
    borderRadius: 11,
    backgroundColor: '#7C3AED',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontFamily: FONTS.display,
    fontSize: 15,
    color: '#FFFFFF',
  },
  linksRow: {
    marginTop: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  linkText: {
    fontFamily: FONTS.bodySemi,
    fontSize: 13,
    color: '#A1A1AA',
  },
});
