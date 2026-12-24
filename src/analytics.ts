/**
 * Opt-in product analytics through OpenPanel, without any platform import. Nothing leaves the device before a yes, a no
 * drops what was collected, and the id is random and exists only while the person agrees. What an app must never track
 * is its own decision and belongs next to its events.
 */
export type AnalyticsProps = Record<string, string | number | boolean | undefined>
export type AnalyticsEvent = { name: string; properties: AnalyticsProps }
export type AnalyticsState = {
  /** null until the person decides. */
  consent: boolean | null
  /** Random, only while the person agrees; never an account or device id. */
  id: string | null
  /** The saved answer has been read. A question must not flash up for someone who already answered. */
  loaded: boolean
}

type Maybe<T> = T | Promise<T>
export type KeyValueStorage = {
  getItem(key: string): Maybe<string | null | undefined>
  setItem(key: string, value: string): Maybe<unknown>
}

export type AnalyticsOptions = {
  /** OpenPanel's API, for example https://analytics.example/api. Without it nothing is ever recorded. */
  url?: string
  clientId: string
  /** Secret of the write client, for clients that need one. */
  secret?: string
  /** False for builds that must not send (web, development, a missing secret). */
  enabled?: boolean
  storage: KeyValueStorage
  storageKey: string
  /** Sent with every event, see describeDevice. */
  device?: AnalyticsProps
  userAgent?: string
  /** Read for every event, for example { demo: true }. */
  context?: () => AnalyticsProps
  /** While true events are dropped, for example in a demo that promises to ask no server. */
  muted?: () => boolean
  /** Unsent events kept at most (a long time offline). */
  maxQueue?: number
  /** Whether unsent events survive a restart. Off for storages that only take small values. */
  persistQueue?: boolean
  fetch?: typeof fetch
  randomId?: () => string
  now?: () => Date
}

/** A random UUID (v4), from the platform's crypto where it has one. */
export function randomUuid(): string {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

type Saved = { consent: boolean | null; id: string | null; queue: AnalyticsEvent[] }

/** Reads the saved state, also as Zustand's persist wrote it before the kit: { state: { … }, version }. */
export function parseSaved(text: string | null | undefined): Saved {
  const empty: Saved = { consent: null, id: null, queue: [] }
  try {
    const value = JSON.parse(text || 'null') as Record<string, unknown> | null
    const saved = (value && typeof value.state === 'object' && value.state ? value.state : value) as Partial<Saved> | null
    if (!saved || typeof saved !== 'object' || typeof saved.consent !== 'boolean') return empty
    if (!saved.consent) return { ...empty, consent: false }
    return { consent: true, id: typeof saved.id === 'string' ? saved.id : null, queue: Array.isArray(saved.queue) ? saved.queue : [] }
  } catch {
    return empty
  }
}

export function createAnalytics(options: AnalyticsOptions) {
  const { url, clientId, secret, storage, storageKey, device, userAgent, maxQueue = 300, persistQueue = true } = options
  const fetchFn: typeof fetch = options.fetch ?? ((...args) => fetch(...args))
  const randomId = options.randomId ?? randomUuid
  const now = options.now ?? (() => new Date())
  const available = Boolean(url) && options.enabled !== false
  const endpoint = `${url?.replace(/\/+$/, '')}/track`

  let state: AnalyticsState = { consent: null, id: null, loaded: false }
  let queue: AnalyticsEvent[] = []
  let flushing: Promise<void> | null = null
  const listeners = new Set<() => void>()

  const set = (next: Partial<AnalyticsState>) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  // One write after the other, so an older one never lands last.
  let writing: Promise<unknown> = Promise.resolve()
  const save = () => {
    const { consent, id } = state
    const value = JSON.stringify({ consent, id, queue: consent && persistQueue ? queue : [] })
    writing = writing.then(() => storage.setItem(storageKey, value)).catch(() => undefined)
  }

  function restore(text: string | null | undefined) {
    const saved = parseSaved(text)
    queue = saved.consent === false ? [] : [...saved.queue, ...queue].slice(-maxQueue)
    set({ consent: saved.consent, id: saved.consent ? (saved.id ?? randomId()) : null, loaded: true })
    if (saved.consent && !saved.id) save()
  }

  /** Settles once the saved answer has been read. With a synchronous storage it is there right away. */
  const ready: Promise<void> = (() => {
    try {
      const saved = storage.getItem(storageKey)
      if (saved instanceof Promise) return saved.then(restore, () => restore(null))
      restore(saved)
    } catch {
      restore(null)
    }
    return Promise.resolve()
  })()

  async function send({ name, properties }: AnalyticsEvent, id: string) {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'openpanel-client-id': clientId,
        ...(secret ? { 'openpanel-client-secret': secret } : {}),
        ...(userAgent ? { 'user-agent': userAgent } : {}),
      },
      body: JSON.stringify({ type: 'track', payload: { name, profileId: id, properties: { ...properties, __deviceId: id } } }),
    })
    // Busy or down: try again later. Anything else (a refused event) is dropped.
    if (res.status === 429 || res.status >= 500) throw new Error(`Analytics answered ${res.status}`)
  }

  async function sendAll() {
    await ready
    try {
      while (available && state.consent && state.id && queue[0]) {
        const event = queue[0]
        await send(event, state.id)
        queue = queue.filter((e) => e !== event)
        if (persistQueue && state.consent) save()
      }
    } catch {
      // Offline or the server is down: the next event or the next return to the app tries again.
    }
  }

  /** Sends the queue in order. Whatever fails stays. */
  const flush = (): Promise<void> => (flushing ??= sendAll().finally(() => (flushing = null)))

  /** Records an event. It is sent once the person agreed (now or later) and the device is online. */
  function track(name: string, properties: AnalyticsProps = {}) {
    if (!available || state.consent === false || options.muted?.()) return
    const event = { name, properties: { ...device, ...options.context?.(), ...properties, __timestamp: now().toISOString() } }
    queue = [...queue, event].slice(-maxQueue)
    if (state.consent && persistQueue) save()
    void flush()
  }

  /** The answer to the question, or the switch in the settings. A yes makes a new random id, a no forgets it. */
  async function setConsent(consent: boolean) {
    if (!state.loaded) await ready
    if (consent === state.consent) return
    if (!consent) queue = []
    set({ consent, id: consent ? randomId() : null })
    save()
    await flush()
  }

  return {
    /** Whether this build may send at all. */
    available,
    ready,
    getState: () => state,
    /** The events not sent yet. */
    pending: () => queue,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Reads the saved answer again, for a storage that was not ready when the app was loaded. */
    reload: async () => restore(await storage.getItem(storageKey)),
    track,
    setConsent,
    flush,
  }
}
export type Analytics = ReturnType<typeof createAnalytics>

export type DeviceFacts = {
  /** Name in the user agent, for example "bunny-sip". */
  app: string
  /** "1.2.0 (34)" */
  release?: string
  country?: string | null
  os: 'ios' | 'android'
  /** Name to show for the system when it is not iOS or Android, for example "tvOS". */
  osName?: string
  osVersion?: string | null
  brand?: string | null
  model?: string | null
}

/** What goes along with every event, and a user agent OpenPanel takes for a phone (others count as servers). */
export function describeDevice({ app, release, country, os, osName, osVersion, brand, model }: DeviceFacts) {
  const version = osVersion ?? ''
  return {
    device: {
      release,
      country: country ?? undefined,
      __os: osName ?? (os === 'ios' ? 'iOS' : 'Android'),
      __osVersion: osVersion ?? undefined,
      __brand: brand ?? undefined,
      __model: model ?? undefined,
      // OpenPanel would look up the city of the sender's address; the country setting is enough.
      __ip: '127.0.0.1',
    } satisfies AnalyticsProps,
    userAgent:
      os === 'ios' ? `${app} (iPhone; CPU iPhone OS ${version.replaceAll('.', '_')} like Mac OS X)` : `${app} (Linux; Android ${version})`,
  }
}
