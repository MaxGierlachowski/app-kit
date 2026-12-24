// App Store Connect: app info, the version being prepared, review details and screenshots. Selects no build and submits nothing.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { apple, appleApp } from '../lib/stores.mjs'
import { changes, urlFor } from './store.mjs'

const PLATFORMS = { ios: 'IOS', tvos: 'TV_OS' }
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']
const RELEASED = ['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE', 'REPLACED_WITH_NEW_VERSION', 'REMOVED_FROM_SALE', 'DEVELOPER_REMOVED_FROM_SALE']
const CONTACT = ['contactFirstName', 'contactLastName', 'contactEmail', 'contactPhone']

const rel = (type, id) => ({ data: { type, id } })
const stateOf = ({ attributes }) => attributes.appVersionState ?? attributes.state ?? attributes.appStoreState
const list = async (path) => (await apple('GET', path)).data ?? []
/** Something that may not exist yet. */
const maybe = (path) => apple('GET', path).then((answer) => answer.data ?? null, (error) => { if (error.status === 404) return null; throw error })

export async function uploadAppStore(store, { platforms, only, dry, version, phone, demoUser, demoPassword, log }) {
  const { config } = store
  const texts = only !== 'screenshots'
  const pictures = only !== 'texts'

  const write = async (what, method, path, data) => {
    log(`${dry ? 'would change' : 'changed'}: ${what}`)
    return dry ? null : (await apple(method, path, data && { data })).data
  }
  /** Creates or updates one record, or leaves it alone when nothing differs. Null when a dry run did not create it. */
  async function save(what, type, existing, attributes, parent = {}) {
    const wanted = existing ? changes(existing.attributes, attributes) : changes({}, attributes)
    if (existing && !Object.keys(wanted).length) return existing
    const label = `${what}${existing ? `: ${Object.keys(wanted).join(', ')}` : ' (new)'}`
    if (existing) return (await write(label, 'PATCH', `/v1/${type}/${existing.id}`, { type, id: existing.id, attributes: wanted })) ?? existing
    return write(label, 'POST', `/v1/${type}`, { type, attributes: wanted, relationships: parent })
  }

  const app = await appleApp(config.bundleId)
  log(`App Store: ${app.attributes.name}, version ${version}`)
  // The Apple TV app shares name, categories and age rating with the iPhone app and follows its version.
  if (texts && platforms.includes('ios')) await appInfo()
  let ios
  for (const platform of ['ios', 'tvos']) if (platforms.includes(platform)) await prepare(platform)

  async function appInfo() {
    const infos = await list(`/v1/apps/${app.id}/appInfos`)
    const info = infos.find((i) => !RELEASED.includes(stateOf(i))) ?? infos[0]
    const { primaryCategory, secondaryCategory, contentRights, ageRating } = config.ios
    if (contentRights) await save('content rights', 'apps', app, { contentRightsDeclaration: contentRights })

    const relationships = {}
    for (const [name, id] of Object.entries({ primaryCategory, secondaryCategory }))
      if (id && (await maybe(`/v1/appInfos/${info.id}/${name}`))?.id !== id) relationships[name] = rel('appCategories', id)
    if (Object.keys(relationships).length)
      await write(`categories: ${Object.keys(relationships).join(', ')}`, 'PATCH', `/v1/appInfos/${info.id}`, { type: 'appInfos', id: info.id, relationships })

    const existing = await list(`/v1/appInfos/${info.id}/appInfoLocalizations`)
    for (const locale of config.locales) {
      const { name, subtitle } = store.texts.ios[locale]
      const attributes = { name, subtitle, privacyPolicyUrl: urlFor(config.privacyUrl, locale) }
      const found = existing.find((l) => l.attributes.locale === locale)
      await save(`app info ${locale}`, 'appInfoLocalizations', found, found ? attributes : { locale, ...attributes }, { appInfo: rel('appInfos', info.id) })
    }
    if (ageRating) await save('age rating', 'ageRatingDeclarations', await maybe(`/v1/appInfos/${info.id}/ageRatingDeclaration`), ageRating)
  }

  /** The version of a platform that is being prepared, or null, and its review details. */
  async function versionOf(platform) {
    const versions = await list(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=${PLATFORMS[platform]}&limit=50`)
    const editable = versions.find((v) => EDITABLE.includes(stateOf(v)))
    const current = editable ?? versions[0]
    const review = current && (await maybe(`/v1/appStoreVersions/${current.id}/appStoreReviewDetail`))
    return { versions, editable, current, review }
  }

  async function prepare(platform) {
    const { versions, editable, review } = await versionOf(platform)
    const busy = !editable && versions.find((v) => !RELEASED.includes(stateOf(v)))
    if (busy) throw new Error(`Version ${busy.attributes.versionString} (${platform}) is ${stateOf(busy)}: Apple takes changes once it is released or withdrawn`)
    if (platform === 'tvos') ios ??= await versionOf('ios')

    const releaseType = platform === 'tvos' ? ios.current?.attributes.releaseType : undefined
    const attributes = { versionString: version, copyright: config.copyright, releaseType: releaseType === 'SCHEDULED' ? undefined : releaseType }
    const current =
      editable && !texts
        ? editable
        : await save(`version (${platform})`, 'appStoreVersions', editable, editable ? attributes : { platform: PLATFORMS[platform], ...attributes }, { app: rel('apps', app.id) })
    const localizations = current ? await list(`/v1/appStoreVersions/${current.id}/appStoreVersionLocalizations`) : []
    // Apple takes "What's new" from the second version on.
    const first = !versions.some((v) => RELEASED.includes(stateOf(v)))

    for (const locale of config.locales) {
      const t = store.texts[platform][locale]
      let found = localizations.find((l) => l.attributes.locale === locale)
      if (texts || !found) {
        const values = {
          description: t.description,
          keywords: t.keywords,
          promotionalText: t.promotional_text,
          whatsNew: first ? undefined : t.release_notes,
          supportUrl: urlFor(config.supportUrl, locale),
          marketingUrl: urlFor(config.marketingUrl, locale),
        }
        found = await save(`texts ${platform} ${locale}`, 'appStoreVersionLocalizations', found, found ? values : { locale, ...values }, {
          appStoreVersion: rel('appStoreVersions', current?.id),
        })
      }
      if (pictures) await screenshots(platform, locale, found)
    }
    // Apple may fill in the details of a new version from the last one.
    const details = editable ? review : current && (await maybe(`/v1/appStoreVersions/${current.id}/appStoreReviewDetail`))
    if (platform === 'ios') ios = { current, review: details ?? review }
    if (texts) await reviewDetails(platform, current, details)
  }

  async function reviewDetails(platform, current, existing) {
    if (!config.review && !store.reviewNotes) return
    const { firstName, lastName, email, demoAccountRequired } = config.review ?? {}
    // Whatever is not in the repository, the phone number above all: from this version, the iPhone version or TestFlight.
    const beta = await maybe(`/v1/apps/${app.id}/betaAppReviewDetail`)
    const known = [{ contactFirstName: firstName, contactLastName: lastName, contactEmail: email, contactPhone: phone }, existing?.attributes, ios?.review?.attributes, beta?.attributes]
    const contact = Object.fromEntries(CONTACT.map((key) => [key, known.map((source) => source?.[key]).find(Boolean)]))
    const attributes = {
      ...contact,
      notes: store.reviewNotes,
      demoAccountRequired: demoUser ? true : demoAccountRequired,
      demoAccountName: demoUser || undefined,
      demoAccountPassword: demoPassword || undefined,
    }
    const parent = { appStoreVersion: rel('appStoreVersions', current?.id) }
    await save(`review details (${platform})`, 'appStoreReviewDetails', existing, attributes, parent).catch((error) => {
      if (CONTACT.every((key) => contact[key])) throw error
      log(`::warning::Review details (${platform}) not saved: the contact in App Store Connect is incomplete (name, e-mail and phone)`)
    })
  }

  async function screenshots(platform, locale, localization) {
    const sets = localization ? await list(`/v1/appStoreVersionLocalizations/${localization.id}/appScreenshotSets`) : []
    for (const [type, all] of Object.entries(store.pictures[platform][locale])) {
      const files = all.slice(0, 10).map((file) => ({ name: basename(file), bytes: readFileSync(file) }))
      if (!files.length) {
        log(`no pictures for ${type} ${locale}: left as they are`)
        continue
      }
      const sums = files.map((f) => createHash('md5').update(f.bytes).digest('hex'))
      let set = sets.find((s) => s.attributes.screenshotDisplayType === type)
      const old = set ? await list(`/v1/appScreenshotSets/${set.id}/appScreenshots?limit=50`) : []
      if (old.map((s) => s.attributes.sourceFileChecksum).join() === sums.join()) continue
      log(`${dry ? 'would replace' : 'replacing'}: ${old.length} pictures by ${files.length}, ${type} ${locale}`)
      if (dry) continue
      set ??= (
        await apple('POST', '/v1/appScreenshotSets', {
          data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: type }, relationships: { appStoreVersionLocalization: rel('appStoreVersionLocalizations', localization.id) } },
        })
      ).data
      for (const shot of old) await apple('DELETE', `/v1/appScreenshots/${shot.id}`)
      for (const [i, { name, bytes }] of files.entries()) {
        const { data: shot } = await apple('POST', '/v1/appScreenshots', {
          data: { type: 'appScreenshots', attributes: { fileName: name, fileSize: bytes.length }, relationships: { appScreenshotSet: rel('appScreenshotSets', set.id) } },
        })
        for (const { url, method, requestHeaders, offset, length } of shot.attributes.uploadOperations) {
          const res = await fetch(url, { method, headers: Object.fromEntries(requestHeaders.map((h) => [h.name, h.value])), body: bytes.subarray(offset, offset + length) })
          if (!res.ok) throw new Error(`Upload of ${name}: HTTP ${res.status}`)
        }
        await apple('PATCH', `/v1/appScreenshots/${shot.id}`, { data: { type: 'appScreenshots', id: shot.id, attributes: { uploaded: true, sourceFileChecksum: sums[i] } } })
      }
    }
  }
}
