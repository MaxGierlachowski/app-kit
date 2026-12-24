/** What usage data says about the phone, read with expo-application, expo-device and expo-localization. */
import * as Application from 'expo-application'
import * as Device from 'expo-device'
import { getLocales } from 'expo-localization'
import { Platform } from 'react-native'
import { describeDevice } from './analytics.ts'

/** Spread into createAnalytics: createAnalytics({ …, ...deviceFacts('my-app') }) */
export const deviceFacts = (app: string): ReturnType<typeof describeDevice> =>
  describeDevice({
    app,
    release: `${Application.nativeApplicationVersion} (${Application.nativeBuildVersion})`,
    country: getLocales()[0]?.regionCode,
    os: Platform.OS === 'ios' ? 'ios' : 'android',
    osVersion: Device.osVersion,
    brand: Device.brand,
    model: Device.modelName,
  })
