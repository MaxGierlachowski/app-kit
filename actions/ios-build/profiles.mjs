// Finds or creates the App Store profile of every signed target (the app and its extensions), installs it and switches the
// Release configuration of these targets to manual signing with it. Pods keep their settings. Prints the profiles as the
// entries of provisioningProfiles in ExportOptions.plist. Creates no certificate.
// Run in the ios folder: node profiles.mjs <project.xcodeproj> ios|tvos
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { apple } from '../lib/stores.mjs'

const SIGNED = ['com.apple.product-type.application', 'com.apple.product-type.app-extension', 'com.apple.product-type.tv-app-extension']
/** Entitlements that only work when the bundle id has the capability. */
const CAPABILITIES = {
  'aps-environment': 'PUSH_NOTIFICATIONS',
  'com.apple.security.application-groups': 'APP_GROUPS',
  'com.apple.developer.associated-domains': 'ASSOCIATED_DOMAINS',
  'com.apple.developer.user-management': 'USER_MANAGEMENT',
}
const plain = (value) => value?.replace(/^"(.*)"$/, '$1')

/** Release settings of the app and its extensions, from a project parsed by the package xcode. */
export function signedTargets(project) {
  const configurations = project.pbxXCBuildConfigurationSection()
  const lists = project.pbxXCConfigurationList()
  return Object.values(project.pbxNativeTargetSection())
    .filter((target) => SIGNED.includes(plain(target.productType)))
    .map((target) => {
      const { buildSettings } = lists[target.buildConfigurationList].buildConfigurations.map(({ value }) => configurations[value]).find((c) => plain(c.name) === 'Release')
      const read = (key) => plain(buildSettings[key])
      return { name: plain(target.name), bundleId: read('PRODUCT_BUNDLE_IDENTIFIER'), entitlements: read('CODE_SIGN_ENTITLEMENTS'), infoPlist: read('INFOPLIST_FILE'), buildSettings }
    })
}

export function signManually({ buildSettings }, { profile, team, platform }) {
  Object.assign(buildSettings, {
    CODE_SIGN_STYLE: 'Manual',
    CODE_SIGN_IDENTITY: '"Apple Distribution"',
    [`"CODE_SIGN_IDENTITY[sdk=${platform === 'tvos' ? 'appletvos' : 'iphoneos'}*]"`]: '"Apple Distribution"',
    DEVELOPMENT_TEAM: team,
    PROVISIONING_PROFILE_SPECIFIER: `"${profile}"`,
  })
}

const rel = (type, id) => ({ data: { type, id } })

async function profileOf(bundleId, entitlements, platform, certificates) {
  // An iOS bundle id also covers tvOS. The filters below find longer names too, so the exact one is picked.
  const bundle =
    (await apple('GET', `/v1/bundleIds?filter[identifier]=${bundleId}&limit=200`)).data.find((b) => b.attributes.identifier === bundleId) ??
    (await apple('POST', '/v1/bundleIds', { data: { type: 'bundleIds', attributes: { identifier: bundleId, name: bundleId.replaceAll('.', ' '), platform: 'IOS' } } })).data

  const enabled = (await apple('GET', `/v1/bundleIds/${bundle.id}/bundleIdCapabilities`)).data.map((c) => c.attributes.capabilityType)
  const missing = Object.entries(CAPABILITIES).filter(([key, type]) => entitlements.includes(`<key>${key}</key>`) && !enabled.includes(type))
  for (const [, capabilityType] of missing)
    await apple('POST', '/v1/bundleIdCapabilities', { data: { type: 'bundleIdCapabilities', attributes: { capabilityType }, relationships: { bundleId: rel('bundleIds', bundle.id) } } })

  const name = `${bundleId} App Store CI${platform === 'tvos' ? ' tvOS' : ''}`
  let profile = (await apple('GET', `/v1/profiles?filter[name]=${encodeURIComponent(name)}&limit=200`)).data.find((p) => p.attributes.name === name)
  if (profile) {
    // Still good while it is active, knows every certificate and is newer than the last capability.
    const held = (await apple('GET', `/v1/profiles/${profile.id}/certificates`)).data.map((c) => c.id)
    if (missing.length || profile.attributes.profileState !== 'ACTIVE' || certificates.some((c) => !held.includes(c.id))) {
      await apple('DELETE', `/v1/profiles/${profile.id}`)
      profile = undefined
    }
  }
  profile ??= (
    await apple('POST', '/v1/profiles', {
      data: {
        type: 'profiles',
        attributes: { name, profileType: platform === 'tvos' ? 'TVOS_APP_STORE' : 'IOS_APP_STORE' },
        relationships: { bundleId: rel('bundleIds', bundle.id), certificates: { data: certificates.map((c) => ({ type: 'certificates', id: c.id })) } },
      },
    })
  ).data

  // Apple's API can switch App Groups on, but not say which group a bundle id uses: that is done once by hand.
  const content = Buffer.from(profile.attributes.profileContent, 'base64')
  for (const [group] of entitlements.matchAll(/group\.[\w.]+/g))
    if (!content.includes(`<string>${group}</string>`))
      throw new Error(`${bundleId} is not in the App Group ${group}: add it at developer.apple.com, Identifiers, ${bundleId}, App Groups`)
  return { name, uuid: profile.attributes.uuid, content }
}

async function main([projectPath, platform]) {
  const file = join(projectPath, 'project.pbxproj')
  // Every Expo app has this package, its config plugins edit projects with it.
  const project = createRequire(`${process.cwd()}/`)('xcode').project(file).parseSync()
  const certificates = (await apple('GET', '/v1/certificates?filter[certificateType]=DISTRIBUTION,IOS_DISTRIBUTION&limit=200')).data
  if (!certificates.length) throw new Error('The team has no distribution certificate')
  const folder = join(homedir(), 'Library/MobileDevice/Provisioning Profiles')
  mkdirSync(folder, { recursive: true })

  let entries = ''
  for (const target of signedTargets(project)) {
    const entitlements = target.entitlements && existsSync(target.entitlements) ? readFileSync(target.entitlements, 'utf8') : ''
    const profile = await profileOf(target.bundleId, entitlements, platform, certificates)
    writeFileSync(join(folder, `${profile.uuid}.mobileprovision`), profile.content)
    signManually(target, { profile: profile.name, team: process.env.APPLE_TEAM_ID, platform })
    entries += `<key>${target.bundleId}</key><string>${profile.name}</string>`
    console.error(`${target.name}: ${profile.name}`)
  }
  writeFileSync(file, project.writeSync())
  console.log(entries)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2))
