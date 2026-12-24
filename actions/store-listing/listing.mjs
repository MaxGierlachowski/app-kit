// See action.yml. Runs on Node 20 and newer without any package.
import { existsSync, readFileSync } from 'node:fs'
import { uploadAppStore } from './appstore.mjs'
import { uploadPlay } from './play.mjs'
import { readStore } from './store.mjs'

const env = process.env
const store = readStore(env.STORE_DIRECTORY || 'store')
const offered = ['ios', 'tvos', 'android'].filter((platform) => store.config[platform])
const platforms = !env.PLATFORMS || env.PLATFORMS === 'all' ? offered : env.PLATFORMS.split(',').map((p) => p.trim())
for (const platform of platforms) if (!offered.includes(platform)) throw new Error(`store.json has no "${platform}", only ${offered.join(', ')}`)
const only = env.ONLY || 'all'
if (!['all', 'texts', 'screenshots'].includes(only)) throw new Error(`ONLY: ${only}`)

const appJson = 'app/app.json'
const version = env.APP_VERSION || (existsSync(appJson) ? JSON.parse(readFileSync(appJson, 'utf8')).expo.version : '')
const options = { only, dry: env.DRY_RUN === 'true', log: console.log }
if (options.dry) console.log('Dry run: nothing is saved.')

// One store that refuses must not keep the other from being updated.
const failed = []
const attempt = (name, work) => work.catch((error) => failed.push(`${name}: ${error.message}`))
const apple = platforms.filter((p) => p !== 'android')
if (apple.length) {
  if (!version) throw new Error('No version: set the input version')
  await attempt('App Store', uploadAppStore(store, { ...options, platforms: apple, version, phone: env.REVIEW_PHONE, demoUser: env.REVIEW_DEMO_USER, demoPassword: env.REVIEW_DEMO_PASSWORD }))
}
if (platforms.includes('android')) await attempt('Google Play', uploadPlay(store, { ...options, holdReview: env.HOLD_REVIEW === 'true' }))
for (const problem of failed) console.log(`::error::${problem.replaceAll('\n', '%0A')}`)
if (failed.length) process.exit(1)
