/** Push to Android through Firebase Cloud Messaging (HTTP v1). What a message says and which channel it uses is the app's part. */
import { createSign } from 'node:crypto'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const TIMEOUT_MS = 10_000

type ServiceAccount = { project_id: string; client_email: string; private_key: string }

/** Firebase's message without the token: https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages */
export type FcmMessage = {
  notification?: { title?: string; body?: string }
  data?: Record<string, string | undefined>
  android?: { priority?: 'HIGH' | 'NORMAL'; ttl?: string; notification?: { channel_id?: string; tag?: string; notification_count?: number } }
}
/** gone: Firebase no longer knows the device, forget its token. */
export type PushResult = 'ok' | 'gone' | 'failed'
export type FcmSender = { send(token: string, message: FcmMessage): Promise<PushResult> }

function readAccount(json: string): ServiceAccount {
  try {
    const account = JSON.parse(json) as ServiceAccount
    if (account.project_id && account.client_email && account.private_key) return account
  } catch {
    // The message of this error would quote the key.
  }
  throw new Error('The Firebase service account must be its JSON file (project_id, client_email, private_key)')
}

/** Never throws while sending. The access token is kept until a minute before it expires. */
export function createFcm(serviceAccountJson: string, options: { fetch?: typeof fetch; log?: (message: string) => void } = {}): FcmSender {
  const account = readAccount(serviceAccountJson)
  const request = options.fetch ?? fetch
  const log = options.log ?? console.error
  const sendUrl = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`
  let cached: Promise<{ token: string; expiresAt: number }> | undefined

  async function exchange() {
    const now = Math.floor(Date.now() / 1000)
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims = { iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part(claims)}`
    const signature = createSign('RSA-SHA256').update(unsigned).sign(account.private_key, 'base64url')
    const res = await request(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`sign-in ${res.status}`)
    const body = (await res.json()) as { access_token: string; expires_in: number }
    return { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 }
  }

  async function accessToken() {
    if (cached) {
      const current = cached
      const token = await current.catch(() => null)
      if (token && token.expiresAt > Date.now() + 60_000) return token.token
      if (cached === current) cached = undefined
    }
    cached ??= exchange()
    return (await cached).token
  }

  return {
    async send(token, message) {
      try {
        const res = await request(sendUrl, {
          method: 'POST',
          headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
          body: JSON.stringify({ message: { token, ...message } }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (res.ok) return 'ok'
        if (res.status === 401) cached = undefined
        const error = await res.text()
        if (res.status === 404 || error.includes('UNREGISTERED') || (error.includes('INVALID_ARGUMENT') && /token/i.test(error))) return 'gone'
        log(`FCM: sending failed (${res.status})`)
      } catch (error) {
        log(`FCM: sending failed (${error instanceof Error ? error.message : 'unknown error'})`)
      }
      return 'failed'
    },
  }
}
