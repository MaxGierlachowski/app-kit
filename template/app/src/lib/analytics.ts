import { createAnalytics } from '@mxgi/app-kit/analytics'
import { deviceFacts } from '@mxgi/app-kit/device'
import { useAnalyticsState } from '@mxgi/app-kit/native'
import Storage from 'expo-sqlite/kv-store'

/** Opt-in usage data. Never track names, addresses or what people write. */
export const analytics = createAnalytics({
  url: process.env.EXPO_PUBLIC_ANALYTICS_URL,
  // TODO: the client id of this app's project in OpenPanel. Until then nothing is sent.
  clientId: '',
  secret: process.env.EXPO_PUBLIC_ANALYTICS_SECRET,
  enabled: false,
  storage: Storage,
  storageKey: 'kit-template-analytics',
  ...deviceFacts('kit-template'),
})

export const useAnalytics = () => useAnalyticsState(analytics)
