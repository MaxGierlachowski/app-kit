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
  /** play: Google's own dialog. page: our question, then `urls`. */
  kind: 'play' | 'page'
  source: UpdateSource
  /** One question per key and day. */
  key: string
  version: string
  build: string
  /** The store's page, the first address the device can open. */
  urls: string[]
}

/** An accepted update on its way, for a banner that stays until it is installed. */
export type UpdateProgress = {
  phase: 'downloading' | 'ready' | 'installing' | 'failed'
  /** 0 to 100 while downloading, null while the size is unknown. */
  percent: number | null
  /** Why it failed, if known. */
  error?: unknown
}

/** What a banner needs. Google Play (createUpdater) and the APKs from GitHub (createApkUpdater) both offer it. */
export type ProgressSource = {
  getProgress: () => UpdateProgress | null
  subscribe: (listener: () => void) => () => void
  /** The banner's button: installs what is ready, tries again what failed. */
  proceed: () => Promise<void>
  /** Puts away a failed update. */
  close: () => void
}

export const percentOf = (done: number, total: number) => (total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : null)

/** Google Play's install status, "available" for an update nobody accepted yet, "none" for the rest. */
export type PlayStatus = { state: string; bytes: number; total: number }

/** null: nothing on its way (cancelled, installed). */
export function playProgress({ state, bytes, total }: PlayStatus): UpdateProgress | null {
  if (state === 'pending' || state === 'downloading') return { phase: 'downloading', percent: percentOf(bytes, total) }
  if (state === 'downloaded') return { phase: 'ready', percent: 100 }
  if (state === 'installing') return { phase: 'installing', percent: null }
  if (state === 'failed') return { phase: 'failed', percent: null }
  return null
}
export const sameProgress = (a: UpdateProgress | null, b: UpdateProgress | null) => a?.phase === b?.phase && a?.percent === b?.percent && a?.error === b?.error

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
  if (update.state !== 'available') return null
  const build = String(update.build)
  return { kind: update.flexible ? 'play' : 'page', source: 'play', key: `play:${build}`, version: '', build, urls: playPage(id) }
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
    check: () => Promise<PlayStatus & { build: number; flexible: boolean }>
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
  /** Google Play loads or installs an accepted update. */
  progress: UpdateProgress | null
}

/** One offer at a time: check finds it, present asks. The same version asks once a day at most, whatever the answer. */
export function createUpdater(options: UpdaterOptions) {
  const { installed, getJson, feedUrl, play, storage, storageKey, checkEveryMs = 15 * 60_000 } = options
  const now = options.now ?? Date.now
  let state: UpdaterState = { waiting: null, asking: null, progress: null }
  let checkedAt: number | null = null
  let busy = false
  const listeners = new Set<() => void>()

  const set = (change: Partial<UpdaterState>) => {
    state = { ...state, ...change }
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

  const follow = (progress: UpdateProgress | null) => {
    if (!sameProgress(state.progress, progress)) set({ progress, ...(progress && { waiting: null }) })
  }

  async function find(): Promise<UpdateOffer | null> {
    const copy = await installed()
    if (!copy) return null
    if (copy.source === 'play') {
      if (!copy.tv) {
        const update = await play.check()
        // Also after a restart of the app: Play goes on loading without it.
        const progress = playProgress(update)
        if (progress) follow(progress)
        return playOffer(update, copy)
      }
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
    const recent = checkedAt !== null && at >= checkedAt && at - checkedAt < checkEveryMs
    // Events may get lost while the app is in the background, so an update on its way is always looked up.
    if (busy || state.asking || (recent && !state.progress)) return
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

  /** Google Play reports a step of the download or the installation. */
  const playChanged = (status: PlayStatus) => follow(playProgress(status))

  async function proceed() {
    const phase = state.progress?.phase
    try {
      if (phase === 'ready') {
        follow({ phase: 'installing', percent: null })
        await play.restart()
      } else if (phase === 'failed') {
        // The download may be there and only its installation failed.
        const progress = playProgress(await play.check())
        follow(progress)
        if (!progress && !(await play.start())) throw new Error('Google Play did not start the update')
      }
    } catch (error) {
      follow({ phase: 'failed', percent: null, error })
    }
  }
  const close = () => {
    if (state.progress?.phase === 'failed') follow(null)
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

  const dismiss = () => state.asking && set({ asking: null })

  /**
   * The main button: the store's page. False when no address could be opened (TestFlight on Apple TV).
   * Takes the offer, so a sheet may slide away and dismiss it first.
   */
  async function accept(offer: UpdateOffer | null = state.asking): Promise<boolean> {
    if (!offer) return true
    dismiss()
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
    getProgress: () => state.progress,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    check,
    playChanged,
    proceed,
    close,
    present,
    dismiss,
    accept,
  }
}
export type Updater = ReturnType<typeof createUpdater>
