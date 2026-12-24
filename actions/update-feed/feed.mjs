// See action.yml. Runs on Node 20 and newer without any package.
import { createPrivateKey, sign } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const BRANCH = 'app-updates'
const FILE = 'updates.json'
const PLATFORMS = { ios: 'IOS', tvos: 'TV_OS' }

const order = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number))
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
  return 0
}
/** Newest first, by version, then by build number: build numbers may start over with a new version. */
export const byAge = (a, b) => order(a.version, b.version) || order(a.build, b.build)

/** App Store Connect's answer to /v1/builds (include preReleaseVersion, buildBetaDetail) as flat rows. */
export function readBuilds({ data = [], included = [] }) {
  const linked = (build, name) => {
    const ref = build.relationships?.[name]?.data
    return included.find((i) => ref && i.type === ref.type && i.id === ref.id)?.attributes ?? {}
  }
  return data.map((b) => ({
    version: linked(b, 'preReleaseVersion').version ?? '',
    build: String(b.attributes.version),
    minOs: b.attributes.minOsVersion ?? undefined,
    expires: b.attributes.expirationDate ?? undefined,
    processing: b.attributes.processingState,
    installable: b.attributes.processingState === 'VALID' && !b.attributes.expired && linked(b, 'buildBetaDetail').internalBuildState === 'IN_BETA_TESTING',
  }))
}

/** The newest build internal testers can install, as it goes into the feed. */
export function newestBuild(rows) {
  const best = rows.filter((r) => r.installable).sort(byAge)[0]
  return best && { version: best.version, build: best.build, minOs: best.minOs, expires: best.expires }
}

/** ready, failed or waiting. A newer build that is out already counts too. */
export function progress(rows, build) {
  const own = rows.find((r) => r.build === String(build))
  if (['FAILED', 'INVALID'].includes(own?.processing)) return 'failed'
  return own && rows.some((r) => r.installable && byAge(r, own) <= 0) ? 'ready' : 'waiting'
}

function jwt(header, claims, key) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ typ: 'JWT', ...header })}.${b64({ iat: now, exp: now + 600, ...claims })}`
  return `${body}.${sign('sha256', Buffer.from(body), { key: createPrivateKey(key), dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

async function json(url, options) {
  const res = await fetch(url, options)
  if (!res.ok) throw new Error(`${url.split('?')[0]}: HTTP ${res.status}`)
  // Google Play answers with an empty body for a track that never had a release.
  const text = await res.text()
  return text.trim() ? JSON.parse(text) : {}
}

const env = process.env

/** A new token per call: waiting for Apple takes longer than one lives. */
function apple(path) {
  const key = env.ASC_KEY_P8.includes('BEGIN') ? env.ASC_KEY_P8 : Buffer.from(env.ASC_KEY_P8, 'base64').toString('utf8')
  const token = jwt({ alg: 'ES256', kid: env.ASC_KEY_ID }, { iss: env.ASC_ISSUER_ID, aud: 'appstoreconnect-v1' }, key)
  return json(`https://api.appstoreconnect.apple.com${path}`, { headers: { authorization: `Bearer ${token}` } })
}

async function appIdOf(bundleId) {
  const app = (await apple(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`)).data.find((a) => a.attributes.bundleId === bundleId)
  if (!app) throw new Error(`${bundleId} not found in App Store Connect`)
  return app.id
}

const builds = async (app, platform) =>
  readBuilds(await apple(`/v1/builds?filter[app]=${app}&filter[preReleaseVersion.platform]=${PLATFORMS[platform]}&sort=-uploadedDate&limit=20&include=preReleaseVersion,buildBetaDetail`))

/** The version code on Google Play: production once it exists, so its users never hear of a test version. */
export async function playVersion(packageName) {
  const account = JSON.parse(env.PLAY_SERVICE_ACCOUNT_JSON)
  const claims = { iss: account.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token' }
  const { access_token } = await json('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt({ alg: 'RS256' }, claims, account.private_key) }),
  })
  for (const track of ['production', 'internal']) {
    const { releases = [] } = await json(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/tracks/${track}/releases`, {
      headers: { authorization: `Bearer ${access_token}` },
    })
    const codes = releases.filter((r) => r.releaseLifecycleState === 'RELEASE_LIFECYCLE_STATE_PUBLISHED').flatMap((r) => r.activeArtifacts ?? []).map((a) => Number(a.versionCode))
    if (codes.length) return String(Math.max(...codes))
  }
  return undefined
}

/** False when Apple is not done in time. */
async function waitFor(app, platforms, build, minutes = 90) {
  const until = Date.now() + minutes * 60_000
  let open = platforms
  for (;;) {
    for (const platform of open) {
      // An outage of the API only costs one round.
      const state = await builds(app, platform).then((rows) => progress(rows, build), (error) => error.message)
      console.log(`Build ${build}, ${platform}: ${state}`)
      if (state === 'failed') throw new Error(`Apple rejected build ${build} (${platform}) while processing it`)
      if (state === 'ready') open = open.filter((p) => p !== platform)
    }
    if (!open.length) return true
    if (Date.now() > until) return false
    await sleep(60_000)
  }
}

/** GitHub's API of this repository, null for 404. */
async function github(method, path, body) {
  const res = await fetch(`${env.GITHUB_API_URL || 'https://api.github.com'}/repos/${env.GITHUB_REPOSITORY}${path}`, {
    method,
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
    body: body && JSON.stringify(body),
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
  return res.json()
}

/** The file that is out, so a store that does not answer keeps its last numbers. */
async function published() {
  if (env.PUBLISHED) return json(env.PUBLISHED, { cache: 'no-store' }).catch(() => ({}))
  if (env.FILE) return {}
  const current = await github('GET', `/contents/${FILE}?ref=${BRANCH}`)
  return current ? JSON.parse(Buffer.from(current.content, 'base64').toString('utf8')) : {}
}

/** A branch with only this file. Pushes with the token of a workflow start no workflow. */
async function publish(content) {
  const tree = await github('POST', '/git/trees', { tree: [{ path: FILE, mode: '100644', type: 'blob', content }] })
  const commit = await github('POST', '/git/commits', { message: 'Newest builds for the update prompt', tree: tree.sha, parents: [] })
  const exists = await github('GET', `/git/ref/heads/${BRANCH}`)
  const done = exists
    ? await github('PATCH', `/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: true })
    : await github('POST', '/git/refs', { ref: `refs/heads/${BRANCH}`, sha: commit.sha })
  if (!done) throw new Error(`GitHub: could not write the branch ${BRANCH}`)
}

async function main() {
  const id = env.BUNDLE_ID
  const platforms = (env.PLATFORMS || 'ios').split(',').map((p) => p.trim())
  if (platforms.some((p) => !PLATFORMS[p])) throw new Error(`PLATFORMS: ${env.PLATFORMS}`)
  if (env.WAIT_FOR && !/^\d+(\.\d+)*$/.test(env.WAIT_FOR)) throw new Error(`Not a build number: ${env.WAIT_FOR}`)
  const old = await published()
  const feed = { ...(old.id === id ? old : {}), id }
  const keep = (store) => (error) => console.log(`::warning::${store} not read, keeping the last numbers: ${error.message}`)

  const app = env.ASC_KEY_P8 && (await appIdOf(id).catch(keep('App Store Connect')))
  if (app) {
    if (env.WAIT_FOR && !(await waitFor(app, platforms, env.WAIT_FOR))) {
      console.log(`::warning title=Build not announced::Testers cannot install build ${env.WAIT_FOR} yet. Is it assigned to a group? Run this again once it is.`)
    }
    feed.appId = app
    feed.testflight = { ...feed.testflight }
    for (const platform of platforms) {
      await builds(app, platform)
        .then((rows) => (feed.testflight[platform] = newestBuild(rows)))
        .catch(keep(`TestFlight (${platform})`))
    }
  }
  if (env.PLAY_SERVICE_ACCOUNT_JSON) await playVersion(id).then((version) => (feed.play = version)).catch(keep('Google Play'))

  const content = `${JSON.stringify(feed, null, 2)}\n`
  console.log(content)
  if (env.FILE) writeFileSync(env.FILE, content)
  else await publish(content)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
