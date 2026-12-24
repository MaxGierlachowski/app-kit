#!/usr/bin/env node
// Sets a new version in package.json, the lock file and the template: node scripts/release.mjs 0.2.0
// Then commit, tag v0.2.0 and push both: .github/workflows/release.yml publishes the package.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { bump } from './bump.mjs'

const version = process.argv[2]
const root = new URL('..', import.meta.url)
for (const file of ['template/app/package.json', ...['ci', 'ios', 'play', 'store'].map((w) => `template/.github/workflows/${w}.yml`)]) {
  const url = new URL(file, root)
  writeFileSync(url, bump(readFileSync(url, 'utf8'), version))
}
execFileSync('npm', ['version', version, '--no-git-tag-version', '--allow-same-version'], { cwd: root, stdio: 'inherit' })
