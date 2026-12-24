// Sign-in and requests for App Store Connect and Google Play, shared by the actions. Runs on Node 20 and newer without
// any package. Reads ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 and PLAY_SERVICE_ACCOUNT_JSON.
import { createPrivateKey, sign } from 'node:crypto'

const env = process.env

export function jwt(header, claims, key) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ typ: 'JWT', ...header })}.${b64({ iat: now, exp: now + 600, ...claims })}`
  return `${body}.${sign('sha256', Buffer.from(body), { key: createPrivateKey(key), dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

async function request(method, url, headers, body) {
  const res = await fetch(url, { method, headers, body })
  const text = await res.text()
  // Without the query: it may be long, and it says nothing the path does not.
  if (!res.ok) throw Object.assign(new Error(`${method} ${url.split('?')[0]}: HTTP ${res.status} ${text.slice(0, 1000)}`.trim()), { status: res.status })
  // Google Play answers with an empty body for a track that never had a release, Apple after a deletion.
  return text.trim() ? JSON.parse(text) : {}
}

/** One call to App Store Connect, with a new token each time: some jobs take longer than a token lives. */
export function apple(method, path, body) {
  const key = env.ASC_KEY_P8.includes('BEGIN') ? env.ASC_KEY_P8.replaceAll('\\n', '\n') : Buffer.from(env.ASC_KEY_P8, 'base64').toString('utf8')
  const token = jwt({ alg: 'ES256', kid: env.ASC_KEY_ID }, { iss: env.ASC_ISSUER_ID, aud: 'appstoreconnect-v1' }, key)
  const headers = { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) }
  return request(method, `https://api.appstoreconnect.apple.com${path}`, headers, body && JSON.stringify(body))
}

/** The app record of a bundle id. The filter also finds longer ids that start the same. */
export async function appleApp(bundleId) {
  const app = (await apple('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`)).data.find((a) => a.attributes.bundleId === bundleId)
  if (!app) throw new Error(`${bundleId} not found in App Store Connect`)
  return app
}

/** Signs in as the service account and answers a function for calls below the app: play('GET', '/edits/…'). */
export async function playClient(packageName) {
  const account = JSON.parse(env.PLAY_SERVICE_ACCOUNT_JSON)
  const claims = { iss: account.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token' }
  const assertion = jwt({ alg: 'RS256' }, claims, account.private_key)
  const form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  const { access_token } = await request('POST', 'https://oauth2.googleapis.com/token', {}, form)
  /** `file` uploads its bytes: { type, bytes }. */
  return (method, path, body, file) => {
    const url = `https://androidpublisher.googleapis.com/${file ? 'upload/' : ''}androidpublisher/v3/applications/${packageName}${path}`
    const type = file ? file.type : body && 'application/json'
    return request(method, url, { authorization: `Bearer ${access_token}`, ...(type && { 'content-type': type }) }, file ? file.bytes : body && JSON.stringify(body))
  }
}
