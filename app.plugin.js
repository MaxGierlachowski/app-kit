const { withAppBuildGradle, withInfoPlist } = require('expo/config-plugins')

/**
 * Expo config plugin: ["@mxgi/app-kit/app.plugin.js", { "androidSigning": true }]
 *
 * - iOS may look for the TestFlight app, which the update prompt needs (src/updates.ts, hasTestFlight).
 * - androidSigning: release builds are signed with the shared Google Play upload key (PKCS12) when the environment has
 *   ANDROID_UPLOAD_STORE_FILE, ANDROID_UPLOAD_STORE_PASSWORD, ANDROID_UPLOAD_KEY_ALIAS and ANDROID_UPLOAD_KEY_PASSWORD
 *   (the action android-signing sets them). Without them they keep the debug key.
 * - privacy: what the app collects, for the privacy manifest of iOS (PrivacyInfo.xcprivacy). It has to say the same as
 *   App Privacy in App Store Connect. Nothing is used for tracking.
 *     { "analytics": true, "linked": ["EmailAddress", "CustomerSupport"], "unlinked": [] }
 *   analytics: the opt-in usage data of src/analytics.ts, "linked" when something else ties its id to a person.
 *   linked, unlinked: data the app needs to work, with or without a connection to the person, by the end of Apple's names
 *   (NSPrivacyCollectedDataType…).
 */
const COLLECTED = [
  ...['Name', 'EmailAddress', 'PhoneNumber', 'PhysicalAddress', 'OtherUserContactInfo', 'Health', 'Fitness', 'PaymentInfo', 'CreditInfo'],
  ...['OtherFinancialInfo', 'PreciseLocation', 'CoarseLocation', 'SensitiveInfo', 'Contacts', 'EmailsOrTextMessages', 'PhotosorVideos'],
  ...['AudioData', 'GameplayContent', 'CustomerSupport', 'OtherUserContent', 'BrowsingHistory', 'SearchHistory', 'UserID', 'DeviceID'],
  ...['PurchaseHistory', 'ProductInteraction', 'AdvertisingData', 'OtherUsageData', 'CrashData', 'PerformanceData', 'OtherDiagnosticData'],
  ...['EnvironmentScanning', 'Hands', 'Head', 'OtherDataTypes'],
]

/** The app's own manifest (ios.privacyManifests in the app config) with these types added. Apple wants each type once. */
function addPrivacy(manifest = {}, { analytics = false, linked = [], unlinked = [] }) {
  const types = new Map((manifest.NSPrivacyCollectedDataTypes ?? []).map((entry) => [entry.NSPrivacyCollectedDataType, entry]))
  const add = (type, isLinked, purpose) => {
    if (!COLLECTED.includes(type)) throw new Error(`@mxgi/app-kit: Apple has no data type "${type}"`)
    const name = `NSPrivacyCollectedDataType${type}`
    const known = types.get(name)
    types.set(name, {
      NSPrivacyCollectedDataType: name,
      NSPrivacyCollectedDataTypeLinked: isLinked || (known?.NSPrivacyCollectedDataTypeLinked ?? false),
      NSPrivacyCollectedDataTypeTracking: known?.NSPrivacyCollectedDataTypeTracking ?? false,
      NSPrivacyCollectedDataTypePurposes: [...new Set([...(known?.NSPrivacyCollectedDataTypePurposes ?? []), `NSPrivacyCollectedDataTypePurpose${purpose}`])],
    })
  }
  for (const type of linked) add(type, true, 'AppFunctionality')
  for (const type of unlinked) add(type, false, 'AppFunctionality')
  if (analytics) for (const type of ['ProductInteraction', 'DeviceID']) add(type, analytics === 'linked', 'Analytics')
  return { ...manifest, NSPrivacyTracking: manifest.NSPrivacyTracking ?? false, NSPrivacyCollectedDataTypes: [...types.values()] }
}

const UPLOAD = `
        upload {
            storeFile file(System.getenv('ANDROID_UPLOAD_STORE_FILE') ?: 'debug.keystore')
            storeType 'pkcs12'
            storePassword System.getenv('ANDROID_UPLOAD_STORE_PASSWORD')
            keyAlias System.getenv('ANDROID_UPLOAD_KEY_ALIAS') ?: 'upload'
            keyPassword System.getenv('ANDROID_UPLOAD_KEY_PASSWORD') ?: System.getenv('ANDROID_UPLOAD_STORE_PASSWORD')
        }`
const RELEASE_BLOCK = /(release \{[^}]*?)signingConfig signingConfigs\.debug/

/** The signing part on the text of android/app/build.gradle. */
function addUploadSigning(gradle) {
  if (gradle.includes('ANDROID_UPLOAD_STORE_FILE')) return gradle
  if (!gradle.includes('    signingConfigs {') || !RELEASE_BLOCK.test(gradle)) {
    throw new Error("@mxgi/app-kit: signing config of Expo's template not found")
  }
  return gradle
    .replace('    signingConfigs {', () => '    signingConfigs {' + UPLOAD)
    .replace(RELEASE_BLOCK, "$1signingConfig System.getenv('ANDROID_UPLOAD_STORE_FILE') ? signingConfigs.upload : signingConfigs.debug")
}

module.exports = function withAppKit(config, { androidSigning = false, privacy } = {}) {
  if (privacy) config.ios = { ...config.ios, privacyManifests: addPrivacy(config.ios?.privacyManifests, privacy) }
  config = withInfoPlist(config, (mod) => {
    const schemes = mod.modResults.LSApplicationQueriesSchemes ?? []
    mod.modResults.LSApplicationQueriesSchemes = [...new Set([...schemes, 'itms-beta'])]
    return mod
  })
  if (!androidSigning) return config
  return withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = addUploadSigning(mod.modResults.contents)
    return mod
  })
}
module.exports.addUploadSigning = addUploadSigning
module.exports.addPrivacy = addPrivacy
