/** Wires the platform-independent parts to React Native and the native module of this package. */
import { type NativeModule, requireOptionalNativeModule } from 'expo'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { AppState, Keyboard, Linking, Platform } from 'react-native'
import type { Analytics, KeyValueStorage } from './analytics.ts'
import {
  createUpdater, sourceOf, type Installed, type PlayStatus, type ProgressSource, type UpdateOffer, type UpdateProgress, type Updater,
  type UpdaterOptions,
} from './updates.ts'

/** Coming back sooner than this (a permission dialog, a glance at another app) is the same visit. */
const NEW_VISIT_MS = 5 * 60_000

/** Counts visits: `opened` now and after a longer absence, `returned` on every return. Answers the cleanup. */
export function watchVisits({ opened, returned }: { opened: () => void; returned?: () => void }): () => void {
  opened()
  let leftAt = 0
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'background') leftAt = Date.now()
    if (state !== 'active' || !leftAt) return
    if (Date.now() - leftAt > NEW_VISIT_MS) opened()
    leftAt = 0
    returned?.()
  })
  return () => subscription.remove()
}

/** consent, id and whether the saved answer was read; renders again when they change. */
export const useAnalyticsState = (analytics: Pick<Analytics, 'subscribe' | 'getState'>) =>
  useSyncExternalStore(analytics.subscribe, analytics.getState, analytics.getState)

type InstallFacts = { id: string; version: string; build: string; origin: string; country: string; tv: boolean }
declare class AppKitModule extends NativeModule<{ onPlayState: (status: PlayStatus) => void }> {
  installed(): Promise<InstallFacts>
  /** Android only, like the rest. Rejects when Google Play does not know this copy. */
  checkPlay(): Promise<PlayStatus & { build: number; flexible: boolean }>
  startPlay(): Promise<boolean>
  completePlay(): Promise<void>
}
/** Missing on the web, in tests and in Expo Go. */
const native = requireOptionalNativeModule<AppKitModule>('MxgiAppKit')

async function getJson(url: string): Promise<unknown> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 10_000)
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: abort.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

export type AppUpdaterOptions = Pick<UpdaterOptions, 'feedUrl' | 'homeCountry' | 'checkEveryMs'> & {
  storage: KeyValueStorage
  storageKey: string
}

/** The updater of ./updates for this copy of the app. Without the native module it never finds anything. */
export function createAppUpdater(options: AppUpdaterOptions): Updater {
  let facts: Promise<Installed> | undefined
  return createUpdater({
    ...options,
    installed: async () =>
      native && (facts ??= native.installed().then(({ origin, ...copy }) => ({ ...copy, source: sourceOf(Platform.OS, origin), osVersion: String(Platform.Version) }))),
    getJson,
    play: {
      check: () => native!.checkPlay(),
      start: () => native!.startPlay(),
      restart: () => native!.completePlay(),
    },
    hasTestFlight: () => Linking.canOpenURL('itms-beta://'),
    open: (url) => Linking.openURL(url),
  })
}

export type UpdatePromptOptions = {
  /** Nothing is looked up before this is true, for example until someone is signed in, and never in a demo. */
  enabled: boolean
  /** The right screen, with no question, sheet or form of the app open. The keyboard and the app state are watched here. */
  calm: boolean
  /** Anything else that is only known by asking, read right before the question. */
  isCalm?: () => boolean
}

const LOOK_EVERY_MS = 800

/**
 * Looks for an update on start and on every return, and asks in a quiet moment. Google's dialog opens by itself; for
 * everything else the app shows its own sheet or dialog while `asking` is set.
 */
export function useUpdatePrompt(updater: Updater, { enabled, calm, isCalm }: UpdatePromptOptions): {
  asking: UpdateOffer | null
  accept: () => Promise<boolean>
  dismiss: () => void
} {
  const { waiting, asking } = useSyncExternalStore(updater.subscribe, updater.getState, updater.getState)
  const quiet = useRef(isCalm)
  quiet.current = isCalm

  useEffect(() => {
    if (!enabled) return
    void updater.check()
    const state = AppState.addEventListener('change', (next) => next === 'active' && void updater.check())
    const play = native?.addListener('onPlayState', updater.playChanged)
    return () => {
      state.remove()
      play?.remove()
    }
  }, [updater, enabled])

  useEffect(() => {
    if (!waiting || !enabled || !calm) return
    // Two quiet looks in a row: a closing sheet or screen gets out of the way first.
    let looks = 0
    const timer = setInterval(() => {
      const free = AppState.currentState === 'active' && !Keyboard.isVisible() && quiet.current?.() !== false
      looks = free ? looks + 1 : 0
      if (looks >= 2) void updater.present()
    }, LOOK_EVERY_MS)
    return () => clearInterval(timer)
  }, [updater, waiting, enabled, calm])

  return { asking, accept: () => updater.accept(asking), dismiss: updater.dismiss }
}

/**
 * An accepted update on its way, for a banner above the tab bar. Only Android has one: TestFlight and the App Store load
 * updates themselves and tell the app nothing. Google Play is followed while useUpdatePrompt is mounted.
 */
export const useUpdateProgress = (source: Pick<ProgressSource, 'subscribe' | 'getProgress'>): UpdateProgress | null =>
  useSyncExternalStore(source.subscribe, source.getProgress, source.getProgress)
