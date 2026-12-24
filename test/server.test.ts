import assert from 'node:assert/strict'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { clientIp, createFcm, isPrivateAddress, Limiter, tooMany } from '../src/server.ts'
import { openSqlite } from '../src/sqlite.ts'

const headers = (h: Record<string, string>) => new Headers(h)

test('private addresses', () => {
  for (const ip of ['10.0.1.2', '172.18.0.5', '192.168.1.1', '127.0.0.1', '::1', '::ffff:10.0.0.3', 'fd00::1']) assert.ok(isPrivateAddress(ip), ip)
  for (const ip of ['203.0.113.5', '172.32.0.1', '2001:db8::1', '::ffff:8.8.8.8', 'garbage', '']) assert.ok(!isPrivateAddress(ip), ip)
})

test('proxy headers only count with trustProxy and a proxy on a private network', () => {
  const spoofed = headers({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '1.1.1.1, 198.51.100.8' })
  assert.equal(clientIp('172.18.0.2', spoofed, true), '198.51.100.7')
  assert.equal(clientIp('172.18.0.2', headers({ 'x-forwarded-for': '1.1.1.1, 198.51.100.8' }), true), '198.51.100.8', 'last hop, not the client supplied one')
  assert.equal(clientIp('203.0.113.5', spoofed, true), '203.0.113.5', 'port exposed directly: ignore the headers')
  assert.equal(clientIp('172.18.0.2', spoofed, false), '172.18.0.2')
  assert.equal(clientIp('172.18.0.2', headers({ 'x-real-ip': 'not-an-ip' }), true), '172.18.0.2')
})

test('limiter: counts per key, resets after the window', () => {
  const limiter = new Limiter(2, 1000)
  limiter.hit('a', 0)
  assert.equal(limiter.retryAfter('a', 10), 0)
  limiter.hit('a', 10)
  assert.equal(limiter.retryAfter('a', 10), 1)
  assert.equal(limiter.retryAfter('b', 10), 0)
  assert.equal(limiter.retryAfter('a', 1000), 0)
  limiter.reset('a')
  assert.equal(limiter.retryAfter('a', 20), 0)
})

test('tooMany answers 429 with the seconds to wait', () => {
  const sent: unknown[] = []
  const answer = tooMany({ header: (...h) => void sent.push(h), json: (body, status) => ({ body, status }) }, 7)
  assert.deepEqual(sent, [['X-Retry-After', '7']])
  assert.deepEqual(answer, { body: { error: 'Too many requests', code: 'TOO_MANY_REQUESTS' }, status: 429 })
})

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const ACCOUNT = JSON.stringify({ project_id: 'demo', client_email: 'push@demo.example', private_key: privateKey })
const MESSAGE = { notification: { title: 'Ann', body: 'Hi' }, data: { kind: 'drink' }, android: { priority: 'HIGH' as const, notification: { channel_id: 'friends' } } }

function fakeFetch(send: () => Response = () => Response.json({}), expiresIn = 3600) {
  const calls: { url: string; init: RequestInit }[] = []
  const exchanges = () => calls.filter((c) => c.url.includes('oauth2'))
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return url.includes('oauth2') ? Response.json({ access_token: `access-${exchanges().length}`, expires_in: expiresIn }) : send()
  }) as typeof fetch
  return { fetch: fetchFn, calls, exchanges, log: () => undefined }
}

test('FCM: signs in once, then sends the message as it is', async () => {
  const fake = fakeFetch()
  const fcm = createFcm(ACCOUNT, fake)
  assert.deepEqual(await Promise.all([fcm.send('one', MESSAGE), fcm.send('two', MESSAGE)]), ['ok', 'ok'])
  assert.equal(fake.exchanges().length, 1, 'two sends at once share the sign-in')
  const [header, claims, signature] = (fake.exchanges()[0]!.init.body as URLSearchParams).get('assertion')!.split('.') as [string, string, string]
  assert.ok(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url'))
  const { iss, scope, aud, iat, exp } = JSON.parse(Buffer.from(claims, 'base64url').toString())
  assert.deepEqual({ iss, scope, aud, life: exp - iat }, { iss: 'push@demo.example', scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', life: 3600 })
  const sent = fake.calls.find((c) => !c.url.includes('oauth2'))!
  assert.equal(sent.url, 'https://fcm.googleapis.com/v1/projects/demo/messages:send')
  assert.equal((sent.init.headers as Record<string, string>).authorization, 'Bearer access-1')
  assert.deepEqual(JSON.parse(sent.init.body as string), { message: { token: 'one', ...MESSAGE } })
})

test('FCM: signs in again when the token expires, was refused or never came', async () => {
  const short = fakeFetch(undefined, 30)
  const a = createFcm(ACCOUNT, short)
  await a.send('t', MESSAGE)
  await a.send('t', MESSAGE)
  assert.equal(short.exchanges().length, 2)

  const refused = fakeFetch(() => new Response('', { status: 401 }))
  const b = createFcm(ACCOUNT, refused)
  assert.equal(await b.send('t', MESSAGE), 'failed')
  await b.send('t', MESSAGE)
  assert.equal(refused.exchanges().length, 2)

  let down = true
  const c = createFcm(ACCOUNT, { log: () => undefined, fetch: (async (url: string) => (url.includes('oauth2') && down ? new Response('', { status: 500 }) : Response.json({ access_token: 'x', expires_in: 3600 }))) as typeof fetch })
  assert.equal(await c.send('t', MESSAGE), 'failed')
  down = false
  assert.equal(await c.send('t', MESSAGE), 'ok')
})

test('FCM: tells a device that is gone from other failures', async () => {
  const answers: [number, object, string][] = [
    [404, { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] }, 'gone'],
    [400, { status: 'INVALID_ARGUMENT', details: [{ errorCode: 'UNREGISTERED' }] }, 'gone'],
    [400, { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token' }, 'gone'],
    [400, { status: 'INVALID_ARGUMENT', message: 'Invalid value at message.data' }, 'failed'],
    [503, { status: 'UNAVAILABLE' }, 'failed'],
  ]
  for (const [status, error, expected] of answers) assert.equal(await createFcm(ACCOUNT, fakeFetch(() => Response.json({ error }, { status }))).send('t', MESSAGE), expected)
})

test('FCM: a broken service account is refused without quoting it', () => {
  assert.throws(() => createFcm('{"private_key": "-----BEGIN secret'), (error: Error) => !error.message.includes('secret'))
  assert.throws(() => createFcm('{"project_id":"x"}'), /service account/)
})

test('the database is readable by the server only', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'kit-')), 'data')
  const db = openSqlite(dir, 'app.db')
  assert.equal(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys, 1)
  assert.equal(db.prepare('PRAGMA journal_mode').get()!.journal_mode, 'wal')
  db.close()
  assert.equal(statSync(join(dir, 'app.db')).mode & 0o777, 0o600)
  assert.equal(statSync(dir).mode & 0o777, 0o700)
  openSqlite(':memory:', 'app.db').close()
})
