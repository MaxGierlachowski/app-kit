/**
 * Whether a newer version exists for the way this copy was installed, and when to ask. No platform import: ./native wires
 * it to the module of this package, the network and storage.
 */
import type { KeyValueStorage } from './analytics.ts'

/** "other" is every copy no store updates (APK from GitHub, Xcode, simulator, web). It never asks and sends no request. */
export type UpdateSource = 'play' | 'testflight' | 'appstore' | 'other'

/** Android: the package that installed the app. iOS: the name of the receipt, "development" or "". */
export function sourceOf(os: string, origin: string): UpdateSource {
  if (os === 'android') return origin === 'com.android.vending' ? 'play' : 'other'
  if (os === 'ios') return origin === 'sandboxReceipt' ? 'testflight' : origin === 'receipt' ? 'appstore' : 'other'
  return 'other'
}

/** Compares dotted numbers: 1.10 is newer than 1.9, 1.0 equals 1. Anything else is never newer. */
export function isNewer(candidate: string, installed: string): boolean {
  if (![candidate, installed].every((v) => /^\d+(\.\d+)*$/.test(v))) return false
  const [a, b] = [candidate, installed].map((v) => v.split('.').map(Number)) as [number[], number[]]
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0)
    if (difference) return difference > 0
  }
  return false
}

export type Installed = {
  source: UpdateSource
  /** Bundle id or package name. */
  id: string
  version: string
  build: string
  osVersion: string
  /** ISO 3166-1 alpha-2, "" if unknown. */
  country: string
  tv: boolean
}

export type UpdateOffer = {
  /** play: Google's own dialog. restart: Google Play has it downloaded. page: our question, then `urls`. */
  kind: 'play' | 'restart' | 'page'
  source: UpdateSource
  /** One question per key and day. */
  key: string
  version: string
  build: string
  /** The store's page, the first address the device can open. */
  urls: string[]
}

/**
 * updates.json, written by scripts/feed.mjs: what the stores have no public answer for. Every part may be missing.
 */
export type UpdateFeed = {
  id?: string
  /** App Store id. */
  appId?: string
  testflight?: { ios?: FeedBuild; tvos?: FeedBuild }
  /** Version code on Google Play, for Android TV, where Play has no in-app updates. */
  play?: string
}
export type FeedBuild = { version: string; build: string; minOs?: string; expires?: string }

const playPage = (id: string) => [`market://details?id=${id}`, `https://play.google.com/store/apps/details?id=${id}`]
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
/** A store would refuse an update the system is too old for. */
const runsOn = (min: string, os: string) => !min || !isNewer(min, os)

export function playOffer(update: { state: string; build: number; flexible: boolean }, { id }: Installed): UpdateOffer | null {
  const build = String(update.build)
  const offer = { source: 'play' as const, version: '', build, urls: playPage(id) }
  // Play does not always name the version of a finished download, and there is only ever one.
  if (update.state === 'downloaded') return { ...offer, kind: 'restart', key: 'play:restart' }
  if (update.state !== 'available') return null
  return { ...offer, kind: update.flexible ? 'play' : 'page', key: `play:${build}` }
}

export function playTvOffer(feed: UpdateFeed | null, installed: Installed): UpdateOffer | null {
  const build = text(feed?.play)
  if (feed?.id !== installed.id || !isNewer(build, installed.build)) return null
  return { kind: 'page', source: 'play', key: `play:${build}`, version: '', build, urls: playPage(installed.id) }
}

export function testFlightOffer(feed: UpdateFeed | null, installed: Installed, now: number): UpdateOffer | null {
  const newest = feed?.testflight?.[installed.tv ? 'tvos' : 'ios']
  const appId = text(feed?.appId)
  // A feed of another app (a fork with the original address) must not lead people there.
  if (!newest || feed?.id !== installed.id || !/^\d+$/.test(appId)) return null
  const build = text(newest.build)
  const version = text(newest.version)
  // Build numbers may start over with a new version.
  if (!(isNewer(version, installed.version) || (!isNewer(installed.version, version) && isNewer(build, installed.build)))) return null
  if (!runsOn(text(newest.minOs), installed.osVersion) || Date.parse(text(newest.expires)) <= now) return null
  return { kind: 'page', source: 'testflight', key: `testflight:${version}:${build}`, version, build, urls: [`itms-beta://beta.itunes.apple.com/v1/app/${appId}`] }
}

type Lookup = { results?: { bundleId?: string; version?: string; trackId?: number; minimumOsVersion?: string }[] } | null

export const lookupUrl = ({ id, tv }: Installed, country = '') =>
  `https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(id)}${tv ? '&entity=tvSoftware' : ''}${country ? `&country=${country.toLowerCase()}` : ''}`

/** undefined when the app is not on sale there. */
export function appStoreOffer(lookup: Lookup, installed: Installed): UpdateOffer | null | undefined {
  const app = Array.isArray(lookup?.results) ? lookup.results.find((r) => r.bundleId === installed.id) : undefined
  if (!app) return undefined
  const version = text(app.version)
  const appId = text(app.trackId)
  if (!/^\d+$/.test(appId) || !isNewer(version, installed.version) || !runsOn(text(app.minimumOsVersion), installed.osVersion)) return null
  const urls = [`itms-apps://apps.apple.com/app/id${appId}`, `https://apps.apple.com/app/id${appId}`]
  return { kind: 'page', source: 'appstore', key: `appstore:${version}`, version, build: '', urls }
}

const DAY_MS = 24 * 60 * 60_000
type Asked = Record<string, number>
/** A clock that was set back must not silence a version for longer. */
const fresh = (at: unknown, now: number) => typeof at === 'number' && at <= now && now - at < DAY_MS
export const wasAsked = (asked: Asked, key: string, now: number) => fresh(asked[key], now)
/** Older answers are dropped, so the record stays small. */
export const withAsked = (asked: Asked, key: string, now: number): Asked => ({
  ...Object.fromEntries(Object.entries(asked).filter(([, at]) => fresh(at, now))),
  [key]: now,
})

export type UpdaterOptions = {
  installed: () => Promise<Installed | null>
  getJson: (url: string) => Promise<unknown>
  /** Address of updates.json, needed for TestFlight and Android TV. */
  feedUrl?: string
  /** Store page country when the app is not on sale in the device's one. Empty is Apple's default (US). */
  homeCountry?: string
  play: {
    check: () => Promise<{ state: string; build: number; flexible: boolean }>
    /** False when Google's dialog could not open. */
    start: () => Promise<boolean>
    restart: () => Promise<void>
  }
  /** Whether the TestFlight app is there. App Review runs in the same environment without it and must not see a prompt. */
  hasTestFlight: () => Promise<boolean>
  open: (url: string) => Promise<unknown>
  storage: KeyValueStorage
  storageKey: string
  now?: () => number
  /** Coming back to the app sooner than this does not look again. */
  checkEveryMs?: number
}

export type UpdaterState = {
  /** Found, waiting for a quiet moment. */
  waiting: UpdateOffer | null
  /** To show now, as a sheet or dialog of the app. Google's own dialog never appears here. */
  asking: UpdateOffer | null
}

/** One offer at a time: check finds it, present asks. The same version asks once a day at most, whatever the answer. */
export function createUpdater(options: UpdaterOptions) {
  const { installed, getJson, feedUrl, play, storage, storageKey, checkEveryMs = 15 * 60_000 } = options
  const now = options.now ?? Date.now
  let state: UpdaterState = { waiting: null, asking: null }
  let checkedAt: number | null = null
  let busy = false
  const listeners = new Set<() => void>()

  const set = (next: UpdaterState) => {
    state = next
    for (const listener of listeners) listener()
  }

  async function asked(): Promise<Asked> {
    try {
      const value = JSON.parse((await storage.getItem(storageKey)) || '{}') as unknown
      return value && typeof value === 'object' ? (value as Asked) : {}
    } catch {
      return {}
    }
  }
  const remember = async (key: string) => {
    try {
      await storage.setItem(storageKey, JSON.stringify(withAsked(await asked(), key, now())))
    } catch {
      // It may ask again sooner, nothing worse.
    }
  }

  async function find(): Promise<UpdateOffer | null> {
    const copy = await installed()
    if (!copy) return null
    if (copy.source === 'play') {
      if (!copy.tv) return playOffer(await play.check(), copy)
      return feedUrl ? playTvOffer((await getJson(feedUrl)) as UpdateFeed, copy) : null
    }
    if (copy.source === 'testflight') {
      if (!feedUrl || !(copy.tv || (await options.hasTestFlight()))) return null
      return testFlightOffer((await getJson(feedUrl)) as UpdateFeed, copy, now())
    }
    if (copy.source !== 'appstore') return null
    // Apple answers per country, with nothing where the app is not on sale.
    for (const country of new Set([copy.country, options.homeCountry ?? ''])) {
      const offer = appStoreOffer((await getJson(lookupUrl(copy, country))) as Lookup, copy)
      if (offer !== undefined) return offer
    }
    return null
  }

  /** On start and on every return to the app. Offline and on any error it stays silent; the next return tries again. */
  async function check() {
    const at = now()
    if (busy || state.asking || (checkedAt !== null && at >= checkedAt && at - checkedAt < checkEveryMs)) return
    busy = true
    try {
      const offer = await find()
      checkedAt = at
      set({ waiting: offer && !wasAsked(await asked(), offer.key, at) ? offer : null, asking: null })
    } catch {
      // See above.
    } finally {
      busy = false
    }
  }

  /** Google Play finished a download in the background. */
  async function downloaded() {
    const copy = await installed()
    const offer = copy && playOffer({ state: 'downloaded', build: 0, flexible: true }, copy)
    if (offer && !wasAsked(await asked(), offer.key, now())) set({ waiting: offer, asking: null })
  }

  /** Nothing is in the way right now: ask. */
  async function present() {
    const offer = state.waiting
    if (!offer || busy || state.asking) return
    busy = true
    try {
      set({ waiting: null, asking: null })
      await remember(offer.key)
      if (offer.kind !== 'play') return set({ waiting: null, asking: offer })
      const opened = await play.start().catch(() => false)
      // Our own question leads to the store page instead.
      if (!opened) set({ waiting: null, asking: { ...offer, kind: 'page' } })
    } finally {
      busy = false
    }
  }

  const dismiss = () => state.asking && set({ ...state, asking: null })

  /**
   * The main button: the restart, or the store's page. False when no address could be opened (TestFlight on Apple TV).
   * Takes the offer, so a sheet may slide away and dismiss it first.
   */
  async function accept(offer: UpdateOffer | null = state.asking): Promise<boolean> {
    if (!offer) return true
    dismiss()
    if (offer.kind === 'restart') {
      await play.restart().catch(() => undefined)
      return true
    }
    for (const url of offer.urls) {
      try {
        await options.open(url)
        return true
      } catch {
        // The store app is missing: the web address.
      }
    }
    return false
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    check,
    downloaded,
    present,
    dismiss,
    accept,
  }
}
export type Updater = ReturnType<typeof createUpdater>
