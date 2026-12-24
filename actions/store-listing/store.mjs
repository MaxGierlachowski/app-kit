// Reads the store folder of an app, see README.md next to this file. Everything is read and checked before the first upload.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** File name without .txt: the longest text the store takes. */
export const LIMITS = {
  ios: { name: 30, subtitle: 30, description: 4000, keywords: 100, promotional_text: 170, release_notes: 4000 },
  android: { title: 30, short_description: 80, full_description: 4000 },
}
const PICTURE = /\.(png|jpe?g)$/i

export function readStore(root) {
  const config = JSON.parse(readFileSync(join(root, 'store.json'), 'utf8'))
  if (!config.bundleId || !config.locales?.length) throw new Error('store.json needs bundleId and locales')
  const problems = []

  /** The trimmed text, undefined without a file: that field stays as it is in the store. */
  const text = (path, max) => {
    if (!existsSync(join(root, path))) return undefined
    const value = readFileSync(join(root, path), 'utf8').trim()
    if (!value) problems.push(`${path} is empty`)
    if (value.length > max) problems.push(`${path} has ${value.length} characters, ${max} are allowed`)
    return value
  }
  const texts = (platform, prefix = '') =>
    Object.fromEntries(
      config.locales.map((locale) => [
        locale,
        Object.fromEntries(Object.entries(LIMITS[platform]).map(([name, max]) => [name, text(`metadata/${platform}/${locale}/${prefix}${name}.txt`, max)])),
      ]),
    )

  /** A folder holds one folder per language. For a single file, one in a folder of the language next to it wins. */
  const pictures = (path, locale) => {
    if (PICTURE.test(path)) {
      const files = [path.replace(/([^/]+)$/, `${locale}/$1`), path].map((p) => join(root, p)).filter(existsSync)
      if (!files.length) problems.push(`${path} is missing`)
      return files.slice(0, 1)
    }
    const folder = join(root, path, locale)
    if (!existsSync(folder)) return []
    // By name, but dark ones last: the first pictures are the ones people see in the search.
    const dark = (name) => Number(name.startsWith('dark'))
    return readdirSync(folder)
      .filter((name) => PICTURE.test(name))
      .sort((a, b) => dark(a) - dark(b) || a.localeCompare(b, 'en', { numeric: true }))
      .map((name) => join(folder, name))
  }
  const allPictures = (types = {}) =>
    Object.fromEntries(config.locales.map((locale) => [locale, Object.fromEntries(Object.entries(types).map(([type, path]) => [type, pictures(path, locale)]))]))

  const ios = texts('ios')
  const tv = texts('ios', 'tv_')
  const store = {
    config,
    reviewNotes: text('metadata/ios/review_notes.txt', 4000),
    texts: {
      ios,
      // Apple TV shows the same texts, except where a tv_ file says otherwise.
      tvos: Object.fromEntries(
        config.locales.map((l) => [l, Object.fromEntries(Object.keys(LIMITS.ios).map((name) => [name, tv[l][name] ?? ios[l][name]]))]),
      ),
      android: texts('android'),
    },
    pictures: { ios: allPictures(config.ios?.screenshots), tvos: allPictures(config.tvos?.screenshots), android: allPictures(config.android?.images) },
  }
  for (const [locale, { title, short_description, full_description }] of config.android ? Object.entries(store.texts.android) : [])
    if (!title || !short_description || !full_description) problems.push(`metadata/android/${locale} needs title, short_description and full_description`)
  if (problems.length) throw new Error(`The store folder is not ready:\n- ${problems.join('\n- ')}`)
  return store
}

/** An address, the same for every language or one each. */
export const urlFor = (value, locale) => (value && typeof value === 'object' ? value[locale] : value)

/** The attributes that differ from what the store has. Undefined ones are left alone. */
export const changes = (current = {}, wanted) =>
  Object.fromEntries(Object.entries(wanted).filter(([key, value]) => value !== undefined && value !== (current?.[key] ?? undefined)))
