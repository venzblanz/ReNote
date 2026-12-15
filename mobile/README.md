# ReNote Mobile (Android & iOS Native App)

Genuine native React Native + Expo (TypeScript) client for **Android** and **iOS** — zero WebView, 1:1 visual parity with ReNote's web mobile UI across all phone and tablet screen sizes, backed by **Local-First SQLite (`expo-sqlite`)** + automatic background delta sync to ReNote's Django `/api/v1/` API (which connects securely to Supabase).

## Quick Start (Test on Your Phone Right Now)
```bash
cd mobile
npm install
npx expo start
```
Scan the QR code with **Expo Go** (Android / iOS).  
On the Sign In screen (or inside **Settings → Cloud Server URL**), point to either:
- Your deployed Render URL (default: `https://renote-efzp.onrender.com`, or testing: `https://renote-c16n.onrender.com`), or
- Your local PC dev server (e.g. `http://192.168.x.x:8000` running `python manage.py runserver 0.0.0.0:8000`).

## Build & Distribute (Works Straight from Windows — No Mac Needed)
Install EAS CLI once and sign into a free Expo account:
```bash
npm install -g eas-cli
eas login
```

### 1. Direct Download Android `.apk` (MediaFire / Google Drive / Direct Link)
```bash
cd mobile
eas build --platform android --profile preview
```
When the cloud build finishes, EAS gives you a direct `.apk` download link you can upload to MediaFire or install straight on any Android phone.

### 2. Google Play Store `.aab`
```bash
cd mobile
eas build --platform android --profile production
```
Upload the generated `.aab` to Google Play Console (or run `eas submit --platform android`).

### 3. Apple App Store / TestFlight `.ipa` (Built in the Cloud from Windows)
Requires an Apple Developer Program account (\$99/yr):
```bash
cd mobile
eas build --platform ios --profile production
eas submit --platform ios
```

### 4. Instant Over-The-Air (OTA) Updates (Without Reinstalling `.apk`)
`expo-updates` is configured across `preview` and `production` channels. After building an APK/AAB/IPA once, push JS/UI updates directly to users:
```bash
cd mobile
npx eas-cli update --branch preview --message "Describe update"
```
Use `--branch production` for Play Store / App Store releases.
