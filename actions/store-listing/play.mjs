// Google Play: texts, contact and pictures in one edit. Touches no track and no release.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { playClient } from '../lib/stores.mjs'
import { changes } from './store.mjs'

export async function uploadPlay(store, { only, dry, holdReview, log }) {
  const { config } = store
  const play = await playClient(config.bundleId)
  const { id } = await play('POST', '/edits', {})
  const edit = `/edits/${id}`
  let changed = 0
  const note = (what) => {
    changed++
    log(`${dry ? 'would change' : 'changed'}: ${what}`)
  }
  log(`Google Play: ${config.bundleId}`)

  try {
    const { listings = [] } = await play('GET', `${edit}/listings`)
    if (only !== 'screenshots') await texts(listings)
    if (only !== 'texts') for (const locale of config.locales) await pictures(locale)
    if (changed) await play('POST', `${edit}:validate`)
    if (!changed || dry) {
      await play('DELETE', edit)
      log(changed ? 'Google Play accepts these changes. Nothing was saved.' : 'Google Play is up to date.')
    } else {
      // Google wants the parameter only while managed publishing is on and refuses it otherwise.
      await play('POST', `${edit}:commit${holdReview ? '?changesNotSentForReview=true' : ''}`)
      log('Google Play: saved.')
    }
  } catch (error) {
    await play('DELETE', edit).catch(() => undefined)
    throw error
  }

  async function texts(listings) {
    for (const language of config.locales) {
      const current = listings.find((l) => l.language === language)
      const { title, short_description: shortDescription, full_description: fullDescription } = store.texts.android[language]
      const wanted = changes(current, { language, title, shortDescription, fullDescription })
      if (!Object.keys(wanted).length) continue
      note(`listing ${language}: ${Object.keys(wanted).join(', ')}`)
      await play('PUT', `${edit}/listings/${language}`, { ...current, ...wanted })
    }
    const { defaultLanguage, contactEmail, contactWebsite } = config.android
    const details = changes(await play('GET', `${edit}/details`), { defaultLanguage, contactEmail, contactWebsite })
    if (Object.keys(details).length) {
      note(`contact: ${Object.keys(details).join(', ')}`)
      await play('PATCH', `${edit}/details`, details)
    }
    // The store folder is the whole listing: a language that is not in it would show old texts forever.
    for (const { language } of listings) {
      if (config.locales.includes(language)) continue
      note(`listing ${language} removed`)
      await play('DELETE', `${edit}/listings/${language}`)
    }
  }

  async function pictures(locale) {
    for (const [type, all] of Object.entries(store.pictures.android[locale])) {
      const path = `${edit}/listings/${locale}/${type}`
      const files = all.slice(0, 8)
      if (!files.length) {
        log(`no pictures for ${type} ${locale}: left as they are`)
        continue
      }
      const loaded = files.map((file) => ({ type: /\.png$/i.test(file) ? 'image/png' : 'image/jpeg', bytes: readFileSync(file) }))
      const { images = [] } = await play('GET', path)
      const sums = loaded.map((f) => createHash('sha256').update(f.bytes).digest('hex'))
      if (images.map((i) => i.sha256).join() === sums.join()) continue
      note(`${type} ${locale}: ${images.length} pictures by ${files.length}`)
      await play('DELETE', path)
      for (const file of loaded) await play('POST', `${path}?uploadType=media`, undefined, file)
    }
  }
}
