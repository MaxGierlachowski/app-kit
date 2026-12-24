import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const { addPrivacy, addUploadSigning } = require('../app.plugin.js')
const gradle = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution!
            signingConfig signingConfigs.debug
            minifyEnabled true
        }
    }
}`

test('release builds use the upload key only when the environment has it', () => {
  const signed = addUploadSigning(gradle)
  assert.match(signed, /release \{[^}]*signingConfig System\.getenv\('ANDROID_UPLOAD_STORE_FILE'\) \? signingConfigs\.upload : signingConfigs\.debug/)
  assert.match(signed, /buildTypes \{\s+debug \{\s+signingConfig signingConfigs\.debug/)
  assert.match(signed, /storeType 'pkcs12'/)
  assert.equal(addUploadSigning(signed), signed, 'twice is once')
  assert.throws(() => addUploadSigning('android {}'))
})

test('the privacy manifest: each type once, with everything it is used for', () => {
  const type = (name, linked, ...purposes) => ({
    NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${name}`,
    NSPrivacyCollectedDataTypeLinked: linked,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: purposes.map((purpose) => `NSPrivacyCollectedDataTypePurpose${purpose}`),
  })
  const own = { NSPrivacyAccessedAPITypes: ['x'], NSPrivacyCollectedDataTypes: [type('PurchaseHistory', true, 'Analytics')] }
  assert.deepEqual(addPrivacy(own, { analytics: true, linked: ['EmailAddress', 'PurchaseHistory'], unlinked: ['CustomerSupport', 'DeviceID'] }), {
    NSPrivacyAccessedAPITypes: ['x'],
    NSPrivacyTracking: false,
    NSPrivacyCollectedDataTypes: [
      type('PurchaseHistory', true, 'Analytics', 'AppFunctionality'),
      type('EmailAddress', true, 'AppFunctionality'),
      type('CustomerSupport', false, 'AppFunctionality'),
      type('DeviceID', false, 'AppFunctionality', 'Analytics'),
      type('ProductInteraction', false, 'Analytics'),
    ],
  })
  assert.deepEqual(addPrivacy(undefined, { analytics: 'linked' }).NSPrivacyCollectedDataTypes, [type('ProductInteraction', true, 'Analytics'), type('DeviceID', true, 'Analytics')])
  assert.throws(() => addPrivacy({}, { linked: ['Email'] }), /Email/)
})

test('the package names every file it exports', () => {
  const { exports, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.match(version, /^\d+\.\d+\.\d+$/)
  for (const [path, entry] of Object.entries(exports)) {
    if (typeof entry === 'string') continue
    const source = entry.default.replace('./dist/', '../src/').replace('.js', '.ts')
    assert.ok(readFileSync(new URL(source, import.meta.url)), path)
  }
})
