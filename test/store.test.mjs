import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { uploadAppStore } from '../actions/store-listing/appstore.mjs'
import { uploadPlay } from '../actions/store-listing/play.mjs'
import { changes, readStore } from '../actions/store-listing/store.mjs'

const pem = (type, options) => generateKeyPairSync(type, options).privateKey.export({ type: 'pkcs8', format: 'pem' })
Object.assign(process.env, {
  ASC_KEY_ID: 'K',
  ASC_ISSUER_ID: 'I',
  ASC_KEY_P8: pem('ec', { namedCurve: 'P-256' }),
  PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.c', private_key: pem('rsa', { modulusLength: 2048 }) }),
})

const CONFIG = {
  bundleId: 'io.example.app',
  locales: ['de-DE', 'en-US'],
  supportUrl: 'https://example.com/help',
  privacyUrl: 'https://example.com/privacy',
  review: { firstName: 'Ann', lastName: 'B', email: 'a@example.com' },
  ios: { primaryCategory: 'FINANCE', ageRating: { gambling: false }, screenshots: { APP_IPHONE_67: 'screenshots/ios' } },
  tvos: { screenshots: { APP_APPLE_TV: 'screenshots/tv' } },
  android: { contactEmail: 'a@example.com', images: { icon: 'graphics/icon.png', phoneScreenshots: 'screenshots/android' } },
}
function storeFolder(files = {}, config = CONFIG) {
  const root = mkdtempSync(join(tmpdir(), 'store-'))
  const all = { 'store.json': JSON.stringify(config), 'metadata/ios/review_notes.txt': 'Hello', 'graphics/icon.png': 'icon', 'graphics/en-US/icon.png': 'icon en' }
  for (const locale of CONFIG.locales) {
    Object.assign(all, { [`metadata/ios/${locale}/name.txt`]: 'App\n', [`metadata/ios/${locale}/description.txt`]: 'Phone', [`metadata/ios/${locale}/tv_description.txt`]: 'TV', [`metadata/ios/${locale}/release_notes.txt`]: 'New' })
    Object.assign(all, { [`metadata/android/${locale}/title.txt`]: 'App', [`metadata/android/${locale}/short_description.txt`]: 'Short', [`metadata/android/${locale}/full_description.txt`]: 'Long' })
    for (const name of ['10-c.png', '2-b.png', 'dark-1-a.png']) all[`screenshots/ios/${locale}/${name}`] = name
  }
  for (const [path, text] of Object.entries({ ...all, ...files })) {
    if (text === null) continue
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

test('the store folder: texts, pictures in order, one language can have its own picture', () => {
  const root = storeFolder()
  const store = readStore(root)
  assert.equal(store.texts.ios['de-DE'].name, 'App')
  assert.equal(store.texts.ios['de-DE'].keywords, undefined)
  assert.equal(store.texts.tvos['de-DE'].description, 'TV')
  assert.equal(store.texts.tvos['de-DE'].name, 'App')
  assert.deepEqual(store.pictures.ios['de-DE'].APP_IPHONE_67.map((f) => f.split('/').pop()), ['2-b.png', '10-c.png', 'dark-1-a.png'])
  assert.deepEqual([store.pictures.android['de-DE'].icon, store.pictures.android['en-US'].icon], [[join(root, 'graphics/icon.png')], [join(root, 'graphics/en-US/icon.png')]])
})

test('every problem of the store folder is named before anything is uploaded', () => {
  const root = storeFolder({ 'metadata/ios/de-DE/name.txt': 'x'.repeat(31), 'metadata/android/en-US/title.txt': ' ', 'metadata/android/de-DE/title.txt': 'ok' })
  assert.throws(() => readStore(root), (e) => /de-DE\/name\.txt has 31 characters, 30/.test(e.message) && /en-US\/title\.txt is empty/.test(e.message))
})

test('only what differs is sent', () => {
  assert.deepEqual(changes({ a: 1, b: null, c: 'x' }, { a: 1, b: undefined, c: 'y', d: false }), { c: 'y', d: false })
})

/** Apple with one released iPhone version, or none. Answers GETs from `state` and records everything else. */
function fakeApple(t, versions = []) {
  const writes = []
  let id = 0
  t.mock.method(globalThis, 'fetch', async (address, { method = 'GET', body } = {}) => {
    const { pathname, searchParams, host } = new URL(address)
    if (host === 'upload.example') return new Response('')
    if (method !== 'GET') {
      const { data } = body ? JSON.parse(body) : {}
      writes.push({ method, path: pathname, data })
      const operations = [{ url: 'https://upload.example/x', method: 'PUT', requestHeaders: [], offset: 0, length: 99 }]
      return Response.json({ data: { ...data, id: data?.id ?? `new${++id}`, attributes: { ...data?.attributes, uploadOperations: operations } } })
    }
    if (pathname === '/v1/apps') return Response.json({ data: [{ id: 'long', attributes: { bundleId: 'io.example.app.beta' } }, { id: 'app', attributes: { bundleId: 'io.example.app', name: 'App' } }] })
    if (pathname.endsWith('/appInfos')) return Response.json({ data: [{ id: 'info', attributes: { state: 'PREPARE_FOR_SUBMISSION' } }] })
    if (pathname.endsWith('/appStoreVersions')) return Response.json({ data: versions.filter((v) => v.platform === searchParams.get('filter[platform]')) })
    if (pathname.endsWith('/betaAppReviewDetail')) return Response.json({ data: { id: 'b', attributes: { contactPhone: '+49 1' } } })
    if (/primaryCategory|ageRating|appStoreReviewDetail/.test(pathname)) return pathname.includes('ageRating') ? Response.json({ data: { id: 'age', attributes: { gambling: null } } }) : new Response('{}', { status: 404 })
    return Response.json({ data: [] })
  })
  return writes
}
const run = (store, options) => uploadAppStore(store, { platforms: ['ios'], only: 'all', version: '1.2.0', log: () => undefined, ...options })
const find = (writes, path) => writes.filter((w) => w.path === path).map((w) => w.data)

test('App Store: a new app gets a version with texts, review details and pictures', async (t) => {
  const writes = fakeApple(t)
  await run(readStore(storeFolder()), { platforms: ['ios', 'tvos'] })
  assert.deepEqual(find(writes, '/v1/appStoreVersions').map((d) => d.attributes), [{ platform: 'IOS', versionString: '1.2.0' }, { platform: 'TV_OS', versionString: '1.2.0' }])
  const texts = find(writes, '/v1/appStoreVersionLocalizations').map((d) => d.attributes)
  assert.deepEqual(texts[0], { locale: 'de-DE', description: 'Phone', supportUrl: 'https://example.com/help' }, "no What's new in the first version")
  assert.equal(texts[2].description, 'TV')
  assert.deepEqual(find(writes, '/v1/appStoreReviewDetails')[0].attributes, { contactFirstName: 'Ann', contactLastName: 'B', contactEmail: 'a@example.com', contactPhone: '+49 1', notes: 'Hello' })
  assert.deepEqual(find(writes, '/v1/ageRatingDeclarations/age')[0].attributes, { gambling: false })
  assert.equal(find(writes, '/v1/appScreenshots').length, 6)
  assert.equal(writes.filter((w) => w.method === 'DELETE').length, 0)
})

test('App Store: the next version has news, only one platform is touched, and a dry run writes nothing', async (t) => {
  const released = { id: 'v1', platform: 'IOS', attributes: { versionString: '1.1.0', appVersionState: 'READY_FOR_DISTRIBUTION' } }
  const writes = fakeApple(t, [released])
  const store = readStore(storeFolder())
  const said = []
  await run(store, { dry: true, log: (line) => said.push(line) })
  assert.deepEqual(writes, [])
  assert.ok(said.includes('would change: version (ios) (new)'), said.join('\n'))
  await run(store, { only: 'texts' })
  assert.equal(find(writes, '/v1/appStoreVersionLocalizations')[0].attributes.whatsNew, 'New')
  assert.equal(find(writes, '/v1/appScreenshots').length, 0)
})

test('App Store: a version in review is left alone', async (t) => {
  fakeApple(t, [{ id: 'v1', platform: 'IOS', attributes: { versionString: '1.1.0', appVersionState: 'IN_REVIEW' } }])
  await assert.rejects(run(readStore(storeFolder())), /1\.1\.0 \(ios\) is IN_REVIEW/)
})

function fakePlay(t, { listings = [], refuse } = {}) {
  const writes = []
  const same = createHash('sha256').update('icon').digest('hex')
  t.mock.method(globalThis, 'fetch', async (address, { method = 'GET' } = {}) => {
    const { pathname, search, host } = new URL(address)
    if (host.startsWith('oauth2')) return Response.json({ access_token: 'x' })
    const path = pathname.split('/applications/io.example.app/')[1] + search
    if (method !== 'GET') writes.push(`${method} ${path}`)
    if (refuse && path.endsWith(refuse)) return new Response('no', { status: 400 })
    if (path === 'edits') return Response.json({ id: 'E' })
    if (path.endsWith('/listings')) return Response.json({ listings })
    if (path === 'edits/E/listings/de-DE/icon' && method === 'GET') return Response.json({ images: [{ sha256: same }] })
    return new Response(method === 'DELETE' ? '' : '{}')
  })
  return writes
}
const STORED = { language: 'de-DE', title: 'App', shortDescription: 'Short', fullDescription: 'Long' }

test('Google Play: one edit with what differs, other languages go', async (t) => {
  const writes = fakePlay(t, { listings: [STORED, { language: 'fr-FR' }] })
  await uploadPlay(readStore(storeFolder()), { only: 'all', log: () => undefined })
  assert.deepEqual(writes, [
    'POST edits',
    'PUT edits/E/listings/en-US',
    'PATCH edits/E/details',
    'DELETE edits/E/listings/fr-FR',
    'DELETE edits/E/listings/en-US/icon',
    'POST edits/E/listings/en-US/icon?uploadType=media',
    'POST edits/E:validate',
    'POST edits/E:commit',
  ])
})

test('Google Play: a dry run is checked and thrown away, so is an edit that fails', async (t) => {
  const store = readStore(storeFolder())
  const dry = fakePlay(t)
  await uploadPlay(store, { only: 'texts', dry: true, log: () => undefined })
  assert.deepEqual(dry.slice(-2), ['POST edits/E:validate', 'DELETE edits/E'])
  t.mock.restoreAll()
  const failing = fakePlay(t, { refuse: ':validate' })
  await assert.rejects(uploadPlay(store, { only: 'texts', log: () => undefined }), /HTTP 400/)
  assert.equal(failing.at(-1), 'DELETE edits/E')
})
