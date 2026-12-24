# Kit Template

Expo app on [app-kit](https://github.com/MaxGierlachowski/app-kit): opt-in analytics, update prompts and releases are
wired up, everything you see is yours to design.

1. `cd app && npm install && npx expo run:ios`
2. OpenPanel: create a project, put its client id into `app/src/lib/analytics.ts` and remove `enabled: false`.
3. Releases: set the shared secrets of the other apps in GitHub (`APPLE_TEAM_ID`, `ASC_*`, `IOS_DIST_*`, `ANDROID_KEY*`,
   `PLAY_SERVICE_ACCOUNT_JSON`), create the app in App Store Connect and in the Play Console, then start the workflows
   **iOS** and **Google Play** by hand. The first app bundle has to be uploaded in the Play Console yourself.
4. Raise `ios.buildNumber` and `android.versionCode` in `app/app.json` before every upload.
5. Add the repository to `apps.json` in app-kit, so new versions of the kit arrive as pull requests.
