import { createAppUpdater } from '@mxgi/app-kit/native'
import Storage from 'expo-sqlite/kv-store'

/** Newer builds on Google Play, in TestFlight and in the App Store. ios.yml publishes the feed for TestFlight. */
export const updater = createAppUpdater({
  feedUrl: 'https://raw.githubusercontent.com/MaxGierlachowski/kit-template/app-updates/updates.json',
  homeCountry: 'AT',
  storage: Storage,
  storageKey: 'kit-template-updates',
})
