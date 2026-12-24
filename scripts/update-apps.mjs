#!/usr/bin/env node
// Brings the apps in apps.json to a version of the kit: one branch and pull request per app.
//
//   npm run update-apps                      the version in package.json, only shows what would change
//   npm run update-apps -- --open            pushes the branches and opens the pull requests
//   npm run update-apps -- --open bunny-sip  only these apps
//
// Works in fresh clones in a temporary directory, never in your checkouts. Needs git, npm and gh (signed in).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bump } from './bump.mjs'

const root = new URL('..', import.meta.url)
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const { owner, apps } = JSON.parse(readFileSync(new URL('apps.json', root), 'utf8'))
const args = process.argv.slice(2)
const open = args.includes('--open')
const only = args.filter((a) => !a.startsWith('--'))
for (const name of only) if (!apps.includes(name)) throw new Error(`${name} is not in apps.json`)

const work = mkdtempSync(join(tmpdir(), 'app-kit-'))
const branch = `chore/app-kit-${version}`
const run = (cwd, command, ...params) => execFileSync(command, params, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()

for (const app of only.length ? only : apps) {
  const dir = join(work, app)
  run(work, 'git', 'clone', '--quiet', '--depth', '1', `https://github.com/${owner}/${app}.git`, app)
  const files = run(dir, 'git', 'ls-files', '*package.json', '.github/workflows/*').split('\n').filter(Boolean)
  const changed = files.filter((file) => {
    const before = readFileSync(join(dir, file), 'utf8')
    const after = bump(before, version)
    if (after !== before) writeFileSync(join(dir, file), after)
    return after !== before
  })
  if (!changed.length) {
    console.log(`${app}: already on ${version}, or does not use the kit`)
    continue
  }
  for (const file of changed.filter((f) => f.endsWith('package.json'))) {
    const folder = join(dir, dirname(file))
    if (existsSync(join(folder, 'package-lock.json'))) run(folder, 'npm', 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund')
  }
  console.log(`${app}: ${changed.join(', ')}`)
  if (!open) continue
  run(dir, 'git', 'switch', '--quiet', '-c', branch)
  run(dir, 'git', 'commit', '--quiet', '-am', `Update app-kit to ${version}`)
  run(dir, 'git', 'push', '--quiet', '-u', 'origin', branch)
  const notes = `https://github.com/${owner}/app-kit/releases/tag/v${version}`
  console.log(run(dir, 'gh', 'pr', 'create', '--repo', `${owner}/${app}`, '--head', branch, '--title', `Update app-kit to ${version}`, '--body', `What changed: ${notes}`))
}
if (!open) console.log('\nNothing was pushed. Add --open to open the pull requests.')
