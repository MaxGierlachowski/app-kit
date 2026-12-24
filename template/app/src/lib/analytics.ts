import { createAnalytics, describeDevice } from '@mxgi/app-kit/analytics'
import { useAnalyticsState } from '@mxgi/app-kit/native'
import * as Application from 'expo-application'
import * as Device from 'expo-device'
import { getLocales } from 'expo-localization'
import Storage from 'expo-sqlite/kv-store'
import { Platform } from 'react-native'

/** Opt-in usage data. Never track names, addresses or what people write. */
export const analytics = createAnalytics({
  url: process.env.EXPO_PUBLIC_ANALYTICS_URL,
  // TODO: the client id of this app's project in OpenPanel. Until then nothing is sent.
  clientId: '',
  secret: process.env.EXPO_PUBLIC_ANALYTICS_SECRET,
  enabled: false,
  storage: Storage,
  storageKey: 'kit-template-analytics',
  ...describeDevice({
    app: 'kit-template',
    release: `${Application.nativeApplicationVersion} (${Application.nativeBuildVersion})`,
    country: getLocales()[0]?.regionCode,
    os: Platform.OS === 'ios' ? 'ios' : 'android',
    osVersion: Device.osVersion,
    brand: Device.brand,
    model: Device.modelName,
  }),
})

export const useAnalytics = () => useAnalyticsState(analytics)
