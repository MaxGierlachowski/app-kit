import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAnalytics, describeDevice, parseSaved, type AnalyticsOptions } from '../src/analytics.ts'

const settle = () => new Promise((done) => setTimeout(done, 5))

function setup(options: Partial<AnalyticsOptions> = {}, saved?: string, answers: (number | Error)[] = []) {
  const store = new Map<string, string>(saved ? [['key', saved]] : [])
  const calls: { url: string; headers: Record<string, string>; payload: { name: string; profileId: string; properties: Record<string, unknown> } }[] = []
  const analytics = createAnalytics({
    url: 'https://analytics.example/api/',
    clientId: 'client',
    storage: { getItem: async (key) => store.get(key) ?? null, setItem: async (key, value) => void store.set(key, value) },
    storageKey: 'key',
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, payload: JSON.parse(init.body as string).payload })
      const answer = answers.shift() ?? 200
      if (answer instanceof Error) throw answer
      return { status: answer }
    }) as never,
    ...options,
  })
  return { analytics, store, calls, stored: () => JSON.parse(store.get('key') ?? 'null') }
}

test('nothing leaves the device or reaches the storage before a yes, then everything in order', async () => {
  const { analytics, calls, store } = setup({ secret: 's', device: { release: '1' }, context: () => ({ demo: true }) })
  analytics.track('app_installed')
  analytics.track('step', { step: 'hello' })
  await settle()
  assert.equal(calls.length, 0)
  assert.equal(store.size, 0)
  await analytics.setConsent(true)
  const { id } = analytics.getState()
  assert.match(id!, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.deepEqual(calls.map((c) => [c.payload.name, c.payload.profileId]), [['app_installed', id], ['step', id]])
  assert.equal(calls[0]!.url, 'https://analytics.example/api/track')
  assert.equal(calls[0]!.headers['openpanel-client-secret'], 's')
  const { __timestamp, ...properties } = calls[1]!.payload.properties
  assert.ok(Date.parse(String(__timestamp)))
  assert.deepEqual(properties, { release: '1', demo: true, step: 'hello', __deviceId: id })
  assert.deepEqual(analytics.pending(), [])
})

test('a no drops everything, a withdrawal forgets the id, a new yes makes a new one', async () => {
  const { analytics, calls, stored } = setup()
  analytics.track('a')
  await analytics.setConsent(false)
  analytics.track('b')
  await settle()
  assert.equal(calls.length, 0)
  assert.deepEqual(analytics.pending(), [])
  await analytics.setConsent(true)
  const first = analytics.getState().id
  await analytics.setConsent(false)
  await settle()
  assert.deepEqual(stored(), { consent: false, id: null, queue: [] })
  await analytics.setConsent(true)
  assert.notEqual(analytics.getState().id, first)
})

test('keeps events while offline, busy or down, drops refused ones', async () => {
  const { analytics, stored } = setup({}, undefined, [new Error('offline'), 503, 429, 400])
  await analytics.setConsent(true)
  analytics.track('a')
  await settle()
  for (let i = 0; i < 2; i++) {
    assert.equal(analytics.pending().length, 1)
    await analytics.flush()
  }
  assert.equal(analytics.pending().length, 1)
  await settle()
  assert.equal(stored().queue.length, 1)
  await analytics.flush()
  assert.equal(analytics.pending().length, 0)
})

test('answers saved by the apps before the kit are kept, in both formats', () => {
  const event = { name: 'a', properties: {} }
  assert.deepEqual(parseSaved('{"state":{"consent":true,"id":"x","queue":[{"name":"a","properties":{}}]},"version":0}'), { consent: true, id: 'x', queue: [event] })
  assert.deepEqual(parseSaved('{"consent":true,"id":"x"}'), { consent: true, id: 'x', queue: [] })
  assert.deepEqual(parseSaved('{"state":{"consent":false,"id":null,"queue":[]},"version":0}').consent, false)
  for (const nothing of [null, undefined, '', 'broken', '[]', '1', '{"state":{"consent":null}}']) assert.equal(parseSaved(nothing).consent, null)
})

test('a saved yes sends what was left, a saved no stays silent', async () => {
  const yes = setup({}, '{"consent":true,"id":"x","queue":[{"name":"old","properties":{}}]}')
  yes.analytics.track('new')
  await settle()
  assert.deepEqual(yes.calls.map((c) => [c.payload.name, c.payload.profileId]), [['old', 'x'], ['new', 'x']])
  const no = setup({}, '{"consent":false,"id":null}')
  no.analytics.track('new')
  await settle()
  assert.equal(no.calls.length, 0)
  assert.equal(no.analytics.pending().length, 0)
})

test('an answer given before the storage was read wins', async () => {
  const { analytics, stored } = setup({}, '{"consent":false,"id":null}')
  await analytics.setConsent(true)
  await settle()
  assert.equal(analytics.getState().consent, true)
  assert.equal(stored().consent, true)
})

test('synchronous storage is read right away, a broken one counts as no answer', () => {
  const sync = setup({ storage: { getItem: () => '{"consent":true,"id":"x"}', setItem: () => undefined } })
  assert.deepEqual(sync.analytics.getState(), { consent: true, id: 'x', loaded: true })
  const broken = setup({ storage: { getItem: () => { throw new Error('no') }, setItem: () => undefined } })
  assert.deepEqual(broken.analytics.getState(), { consent: null, id: null, loaded: true })
})

test('limits: queue length, no saved queue, muted, not available', async () => {
  const small = setup({ maxQueue: 2 })
  for (const name of ['a', 'b', 'c']) small.analytics.track(name)
  assert.deepEqual(small.analytics.pending().map((e) => e.name), ['b', 'c'])

  const secure = setup({ persistQueue: false }, undefined, [new Error('offline')])
  await secure.analytics.setConsent(true)
  secure.analytics.track('a')
  await settle()
  assert.equal(secure.analytics.pending().length, 1)
  assert.deepEqual(secure.stored().queue, [])

  const muted = setup({ muted: () => true })
  muted.analytics.track('a')
  assert.equal(muted.analytics.pending().length, 0)

  for (const options of [{ url: undefined }, { url: '' }, { enabled: false }]) {
    const off = setup(options)
    assert.equal(off.analytics.available, false)
    await off.analytics.setConsent(true)
    off.analytics.track('a')
    await settle()
    assert.equal(off.calls.length + off.analytics.pending().length, 0)
  }
})

test('listeners hear about changes until they leave', async () => {
  const { analytics } = setup()
  await analytics.ready
  let calls = 0
  const stop = analytics.subscribe(() => calls++)
  await analytics.setConsent(true)
  stop()
  await analytics.setConsent(false)
  assert.equal(calls, 1)
})

test('device facts and a phone user agent', () => {
  const ios = describeDevice({ app: 'x', os: 'ios', osVersion: '27.2', brand: 'Apple', model: null, release: '1 (2)', country: 'AT' })
  assert.equal(ios.userAgent, 'x (iPhone; CPU iPhone OS 27_2 like Mac OS X)')
  assert.deepEqual(ios.device, { release: '1 (2)', country: 'AT', __os: 'iOS', __osVersion: '27.2', __brand: 'Apple', __model: undefined, __ip: '127.0.0.1' })
  assert.equal(describeDevice({ app: 'x', os: 'android', osVersion: '16' }).userAgent, 'x (Linux; Android 16)')
  assert.equal(describeDevice({ app: 'x', os: 'ios', osName: 'tvOS' }).device.__os, 'tvOS')
})
