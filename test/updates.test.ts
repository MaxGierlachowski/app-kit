import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appStoreOffer, createUpdater, isNewer, lookupUrl, playOffer, playProgress, playTvOffer, sourceOf, testFlightOffer, wasAsked, withAsked,
  type Installed, type UpdateFeed, type UpdaterOptions,
} from '../src/updates.ts'

const NOW = Date.parse('2026-12-24T12:00:00Z')
const HOUR = 3_600_000
const ios: Installed = { source: 'testflight', id: 'app.x', version: '1.0.0', build: '5', osVersion: '26.1', country: 'DE', tv: false }
const store: Installed = { ...ios, source: 'appstore' }
const android: Installed = { ...ios, source: 'play', osVersion: '36', country: '' }
const feed = (build: object, more: object = {}): UpdateFeed => ({ id: 'app.x', appId: '123', testflight: { ios: { version: '1.0.0', build: '6', ...build } }, ...more })

test('where a copy came from', () => {
  assert.equal(sourceOf('android', 'com.android.vending'), 'play')
  assert.equal(sourceOf('android', 'com.google.android.packageinstaller'), 'other')
  assert.equal(sourceOf('ios', 'sandboxReceipt'), 'testflight')
  assert.equal(sourceOf('ios', 'receipt'), 'appstore')
  for (const origin of ['development', '']) assert.equal(sourceOf('ios', origin), 'other')
  assert.equal(sourceOf('web', 'receipt'), 'other')
})

test('version order', () => {
  for (const [a, b] of [['1.10', '1.9'], ['2', '1.9.9'], ['1.0.1', '1.0'], ['48', '47']]) {
    assert.equal(isNewer(a!, b!), true)
    assert.equal(isNewer(b!, a!), false)
  }
  for (const [a, b] of [['1.0', '1'], ['', '1'], ['2-beta', '1'], ['2', 'x']]) assert.equal(isNewer(a!, b!), false)
})

test('Google Play', () => {
  assert.equal(playOffer({ state: 'none', build: 9, flexible: true }, android), null)
  assert.equal(playOffer({ state: 'available', build: 9, flexible: true }, android)?.kind, 'play')
  assert.equal(playOffer({ state: 'available', build: 9, flexible: false }, android)?.kind, 'page')
  assert.equal(playOffer({ state: 'downloaded', build: 9, flexible: true }, android), null)
  const tv = { ...android, tv: true }
  assert.equal(playTvOffer({ id: 'app.x', play: '6' }, tv)?.key, 'play:6')
  assert.equal(playTvOffer({ id: 'app.x', play: '5' }, tv), null)
  assert.equal(playTvOffer({ id: 'other', play: '6' }, tv), null)
  assert.equal(playTvOffer(null, tv), null)
})

test('progress of Google Play', () => {
  const at = (state: string, bytes = 0, total = 0) => playProgress({ state, bytes, total })
  assert.deepEqual(at('pending'), { phase: 'downloading', percent: null })
  assert.deepEqual(at('downloading', 999, 1000), { phase: 'downloading', percent: 99 })
  assert.deepEqual(at('downloaded'), { phase: 'ready', percent: 100 })
  assert.equal(at('installing')?.phase, 'installing')
  assert.equal(at('failed')?.phase, 'failed')
  for (const state of ['none', 'available']) assert.equal(at(state), null)
})

test('TestFlight', () => {
  assert.deepEqual(testFlightOffer(feed({}), ios, NOW)?.urls, ['itms-beta://beta.itunes.apple.com/v1/app/123'])
  assert.ok(testFlightOffer(feed({ version: '1.1.0', build: '1' }), ios, NOW))
  assert.ok(testFlightOffer(feed({ minOs: '26.0', expires: '2027-01-01T00:00:00Z' }), ios, NOW))
  for (const none of [{ build: '5' }, { version: '0.9', build: '99' }, { minOs: '27.0' }, { expires: '2026-12-01T00:00:00Z' }]) assert.equal(testFlightOffer(feed(none), ios, NOW), null)
  assert.equal(testFlightOffer(feed({}, { id: 'fork' }), ios, NOW), null)
  assert.equal(testFlightOffer(feed({}, { appId: 'evil/../' }), ios, NOW), null)
  assert.equal(testFlightOffer(feed({}), { ...ios, tv: true }, NOW), null)
  assert.ok(testFlightOffer({ id: 'app.x', appId: '1', testflight: { tvos: { version: '1.0.0', build: '7' } } }, { ...ios, tv: true }, NOW))
})

test('App Store', () => {
  const answer = (more: object = {}) => ({ results: [{ bundleId: 'app.x', version: '1.1', trackId: 123, minimumOsVersion: '26.0', ...more }] })
  assert.equal(appStoreOffer(answer(), store)?.urls[1], 'https://apps.apple.com/app/id123')
  assert.equal(appStoreOffer(answer({ version: '1.0' }), store), null)
  assert.equal(appStoreOffer(answer({ minimumOsVersion: '27.0' }), store), null)
  for (const nothing of [null, {}, { results: [] }, answer({ bundleId: 'other' })]) assert.equal(appStoreOffer(nothing, store), undefined)
  assert.equal(lookupUrl(store, 'DE'), 'https://itunes.apple.com/lookup?bundleId=app.x&country=de')
  assert.equal(lookupUrl({ ...store, tv: true }), 'https://itunes.apple.com/lookup?bundleId=app.x&entity=tvSoftware')
})

test('one question a day, whatever the clock does', () => {
  const asked = withAsked({ old: NOW - 25 * HOUR, future: NOW + HOUR }, 'a', NOW)
  assert.deepEqual(asked, { a: NOW })
  assert.equal(wasAsked(asked, 'a', NOW + 23 * HOUR), true)
  assert.equal(wasAsked(asked, 'a', NOW + 24 * HOUR), false)
  assert.equal(wasAsked(asked, 'a', NOW - HOUR), false)
})

function setup(installed: Installed | null, options: Partial<UpdaterOptions> = {}, json: Record<string, unknown> = {}) {
  const clock = { now: NOW }
  const requests: string[] = []
  const opened: string[] = []
  const played: string[] = []
  const store = new Map<string, string>()
  const updater = createUpdater({
    installed: async () => installed,
    getJson: async (url) => {
      requests.push(url)
      if (!(url in json)) throw new Error('offline')
      return json[url]
    },
    feedUrl: 'feed',
    play: {
      check: async () => ({ state: 'available', bytes: 0, total: 0, build: 6, flexible: true }),
      start: async () => played.push('start') > 0,
      restart: async () => void played.push('restart'),
    },
    hasTestFlight: async () => true,
    open: async (url) => opened.push(url),
    storage: { getItem: async (key) => store.get(key) ?? null, setItem: async (key, value) => void store.set(key, value) },
    storageKey: 'asked',
    now: () => clock.now,
    ...options,
  })
  return { updater, clock, requests, opened, played, store, json }
}

test('TestFlight: finds, asks, opens, and stays quiet for a day', async () => {
  const { updater, clock, opened, requests } = setup(ios, {}, { feed: feed({}) })
  await updater.check()
  assert.equal(updater.getState().waiting?.build, '6')
  assert.equal(updater.getState().asking, null)
  await updater.present()
  assert.equal(updater.getState().asking?.source, 'testflight')
  assert.equal(await updater.accept(), true)
  assert.deepEqual(opened, ['itms-beta://beta.itunes.apple.com/v1/app/123'])
  assert.deepEqual(updater.getState(), { waiting: null, asking: null, progress: null })
  await updater.check()
  assert.equal(requests.length, 1, 'not again within 15 minutes')
  clock.now += 20 * 60_000
  await updater.check()
  assert.equal(updater.getState().waiting, null)
  clock.now += 24 * HOUR
  await updater.check()
  assert.ok(updater.getState().waiting)
})

test('a dismissed question does not come back the same day, a newer build may ask', async () => {
  const { updater, clock, json } = setup(ios, {}, { feed: feed({}) })
  await updater.check()
  await updater.present()
  updater.dismiss()
  json.feed = feed({ build: '7' })
  clock.now += HOUR
  await updater.check()
  assert.equal(updater.getState().waiting?.build, '7')
})

test('App Review (no TestFlight app), sideloaded copies and missing modules never ask or send anything', async () => {
  for (const [copy, options] of [[ios, { hasTestFlight: async () => false }], [{ ...ios, source: 'other' as const }, {}], [null, {}], [ios, { feedUrl: undefined }]] as const) {
    const { updater, requests } = setup(copy, options, { feed: feed({}) })
    await updater.check()
    assert.equal(updater.getState().waiting, null)
    assert.equal(requests.length, 0)
  }
})

test('offline stays silent and the next return looks again', async () => {
  const { updater, json } = setup(ios)
  await updater.check()
  assert.equal(updater.getState().waiting, null)
  json.feed = feed({})
  await updater.check()
  assert.ok(updater.getState().waiting)
})

test('App Store: the home country helps when the app is not on sale in the own one', async () => {
  const on = { results: [{ bundleId: 'app.x', version: '2.0', trackId: 9 }] }
  const { updater, requests } = setup({ ...store, country: 'JP' }, { homeCountry: 'AT' }, { [lookupUrl(store, 'JP')]: { results: [] }, [lookupUrl(store, 'AT')]: on })
  await updater.check()
  assert.equal(updater.getState().waiting?.version, '2.0')
  assert.equal(requests.length, 2)
})

const status = (state: string, bytes = 0) => ({ state, bytes, total: 200 })

test('Google Play: its own dialog, the download in percent, then the restart', async () => {
  const { updater, played } = setup(android)
  await updater.check()
  await updater.present()
  assert.deepEqual(played, ['start'])
  assert.equal(updater.getState().asking, null)
  let renders = 0
  updater.subscribe(() => renders++)
  for (const bytes of [100, 101, 150]) updater.playChanged(status('downloading', bytes))
  assert.equal(updater.getProgress()?.percent, 75)
  assert.equal(renders, 2, 'only whole percents')
  await updater.proceed()
  assert.deepEqual(played, ['start'], 'nothing to install yet')
  updater.playChanged(status('downloaded'))
  updater.close()
  assert.equal(updater.getProgress()?.phase, 'ready', 'stays until it is installed')
  await updater.proceed()
  assert.deepEqual(played, ['start', 'restart'])
  assert.equal(updater.getProgress()?.phase, 'installing')
})

test('Google Play: a cancelled download disappears, a failed one can be tried again or put away', async () => {
  const { updater, played } = setup(android)
  updater.playChanged(status('downloading', 10))
  updater.playChanged(status('none'))
  assert.equal(updater.getProgress(), null)
  updater.playChanged(status('failed'))
  await updater.proceed()
  assert.deepEqual(played, ['start'])
  assert.equal(updater.getProgress(), null)
  updater.playChanged(status('failed'))
  updater.close()
  assert.equal(updater.getProgress(), null)
})

test('Google Play: every return looks up an update on its way, also after a restart of the app', async () => {
  let play = status('downloading', 20)
  const { updater } = setup(android, {
    play: { check: async () => ({ ...play, build: 6, flexible: true }), start: async () => true, restart: async () => { throw new Error('no') } },
  })
  await updater.check()
  assert.equal(updater.getProgress()?.percent, 10)
  assert.equal(updater.getState().waiting, null)
  play = status('downloaded')
  await updater.check()
  assert.equal(updater.getProgress()?.phase, 'ready')
  await updater.proceed()
  assert.equal(updater.getProgress()?.phase, 'failed')
  await updater.proceed()
  assert.equal(updater.getProgress()?.phase, 'ready', 'the download is still there')
})

test('Google Play: when its dialog cannot open, our question leads to the store', async () => {
  const opened: string[] = []
  const { updater } = setup(android, {
    play: { check: async () => ({ state: 'available', bytes: 0, total: 0, build: 6, flexible: true }), start: async () => { throw new Error('no') }, restart: async () => undefined },
    open: async (url) => {
      if (url.startsWith('market:')) throw new Error('no store app')
      opened.push(url)
    },
  })
  await updater.check()
  await updater.present()
  assert.equal(updater.getState().asking?.kind, 'page')
  assert.equal(await updater.accept(), true)
  assert.deepEqual(opened, ['https://play.google.com/store/apps/details?id=app.x'])
})

test('Android TV reads the feed instead of asking Play; an address nobody opens answers false', async () => {
  const { updater } = setup({ ...android, tv: true }, { open: async () => { throw new Error('no') } }, { feed: { id: 'app.x', play: '6' } })
  await updater.check()
  await updater.present()
  assert.equal(updater.getState().asking?.kind, 'page')
  assert.equal(await updater.accept(), false)
})

test('a sheet may dismiss the question while it slides away and accept it after that', async () => {
  const { updater, opened } = setup(ios, {}, { feed: feed({}) })
  await updater.check()
  await updater.present()
  const offer = updater.getState().asking
  updater.dismiss()
  await updater.accept(offer)
  assert.equal(opened.length, 1)
})

test('a broken storage still asks', async () => {
  const { updater } = setup(ios, { storage: { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } } }, { feed: feed({}) })
  await updater.check()
  await updater.present()
  assert.ok(updater.getState().asking)
})
