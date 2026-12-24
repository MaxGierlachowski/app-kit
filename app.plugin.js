const { withAppBuildGradle, withInfoPlist } = require('expo/config-plugins')

/**
 * Expo config plugin: ["@mxgi/app-kit/app.plugin.js", { "androidSigning": true }]
 *
 * - iOS may look for the TestFlight app, which the update prompt needs (src/updates.ts, hasTestFlight).
 * - androidSigning: release builds are signed with the shared Google Play upload key (PKCS12) when the environment has
 *   ANDROID_UPLOAD_STORE_FILE, ANDROID_UPLOAD_STORE_PASSWORD, ANDROID_UPLOAD_KEY_ALIAS and ANDROID_UPLOAD_KEY_PASSWORD
 *   (the action android-signing sets them). Without them they keep the debug key.
 */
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

module.exports = function withAppKit(config, { androidSigning = false } = {}) {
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
