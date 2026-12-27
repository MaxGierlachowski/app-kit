# app-kit

The logic our Expo apps share, in one place: opt-in analytics (OpenPanel), support chat (Chatwoot), update prompts for
Google Play, TestFlight and the App Store, APK self updates, upload signing and the release steps in GitHub Actions.
Screens, texts and colors stay in the apps.

## Use

```bash
npm install https://github.com/MaxGierlachowski/app-kit/releases/download/v0.3.0/mxgi-app-kit-0.3.0.tgz
```

| Import | For | What |
| --- | --- | --- |
| `@mxgi/app-kit/analytics` | anywhere | `createAnalytics`: consent, queue, sending |
| `@mxgi/app-kit/updates` | anywhere | `createUpdater`: is there a newer version for this copy, when to ask |
| `@mxgi/app-kit/native` | Expo apps | `createAppUpdater`, `useUpdatePrompt`, `useUpdateProgress` (download banner, Android), `useAnalyticsState`, `watchVisits` |
| `@mxgi/app-kit/device` | Expo apps | `deviceFacts`: app version, country and device for `createAnalytics`, needs expo-application, expo-device and expo-localization |
| `@mxgi/app-kit/screens` | Expo Router apps | `useScreenViews` |
| `@mxgi/app-kit/apk-update` | Android | `createApkUpdater`: updates from GitHub releases, needs expo-file-system and expo-intent-launcher |
| `@mxgi/app-kit/chatwoot` | anywhere | `createChatwoot`: contact, messages, sending |
| `@mxgi/app-kit/server` | Node | the same, signed (HMAC), plus the webhook; `clientIp`, `Limiter`, `tooMany` for rate limits; `createFcm` for push |
| `@mxgi/app-kit/sqlite` | Node | `openSqlite`: a database file only the server can read |
| `@mxgi/app-kit/app.plugin.js` | app.json | `itms-beta` for iOS, `androidSigning` for the upload key, `privacy` for the privacy manifest of iOS |

`template/` shows all of it in a small app. Start a new one with `npm run new-app -- "App Name" ../app-name`.

GitHub Actions, used as `MaxGierlachowski/app-kit/actions/<name>@v0.3.0`: `android-signing`, `play-upload`, `ios-build`
(iPhone, iPad and Apple TV), `update-feed`, `store-listing` (texts and pictures of both stores,
[folder layout](actions/store-listing/README.md)). Their inputs are described in each `action.yml`.

## Change something here

1. Change it with a test. `npm run typecheck && npm test`; CI also compiles the template for Android and iOS.
2. `node scripts/release.mjs 0.3.0`, commit, `git tag v0.3.0`, push both. The release appears on GitHub.
3. `npm run update-apps` shows which apps would change, `npm run update-apps -- --open` opens a pull request in each.

Versions follow semver: a major version means an app has to change something.

## Rules

- Node 24 and Java 21 in every app and workflow.
- Something moves here once two apps need it. Design, texts and events of one app never do.
- Everything an app might need differently is an option. No option for something nobody uses.
- Storage keys belong to the apps and must stay as they are, or people get asked for their consent again.
- Nothing is sent before a yes. Update checks send nothing about the person.
- An address that someone only typed in is never passed to Chatwoot as `verifiedEmail`: Chatwoot joins contacts by it.
- The native module stays small: facts from the system in Kotlin and Swift, decisions in `src/updates.ts`, where they are
  tested.

MIT. The Android part links Google's Play In-App Updates library, see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
