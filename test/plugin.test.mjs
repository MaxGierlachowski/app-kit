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

test('the privacy manifest: usage data is never linked, own entries of the app stay', () => {
  const own = { NSPrivacyAccessedAPITypes: ['x'], NSPrivacyCollectedDataTypes: ['y'] }
  const manifest = addPrivacy(own, { analytics: true, linked: ['EmailAddress'], unlinked: ['CustomerSupport'] })
  assert.deepEqual(manifest.NSPrivacyAccessedAPITypes, ['x'])
  assert.equal(manifest.NSPrivacyTracking, false)
  const short = (name) => name.replace(/NSPrivacyCollectedDataType(Purpose)?/, '')
  assert.deepEqual(
    manifest.NSPrivacyCollectedDataTypes.slice(1).map((t) => [short(t.NSPrivacyCollectedDataType), t.NSPrivacyCollectedDataTypeLinked, ...t.NSPrivacyCollectedDataTypePurposes.map(short)]),
    [['EmailAddress', true, 'AppFunctionality'], ['CustomerSupport', false, 'AppFunctionality'], ['ProductInteraction', false, 'Analytics'], ['DeviceID', false, 'Analytics']],
  )
  assert.equal(manifest.NSPrivacyCollectedDataTypes[0], 'y')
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
