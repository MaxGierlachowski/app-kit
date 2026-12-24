import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { bump, tarball } from '../scripts/bump.mjs'

test('moves the package and the actions to a version, and nothing else', () => {
  const text = `"@mxgi/app-kit": "${tarball('0.1.0')}"\n- uses: MaxGierlachowski/app-kit/actions/ios-build@v0.1.0\n- uses: actions/checkout@v4`
  assert.equal(bump(text, '1.2.3'), `"@mxgi/app-kit": "${tarball('1.2.3')}"\n- uses: MaxGierlachowski/app-kit/actions/ios-build@v1.2.3\n- uses: actions/checkout@v4`)
  assert.throws(() => bump(text, 'latest'))
})

test('a new app gets its own names and the current kit', () => {
  const directory = mkdtempSync(join(tmpdir(), 'new-app-'))
  const script = new URL('../scripts/new-app.mjs', import.meta.url).pathname
  execFileSync('node', [script, 'Carrot Garden', directory])
  const { expo } = JSON.parse(readFileSync(join(directory, 'app/app.json'), 'utf8'))
  assert.deepEqual([expo.name, expo.slug, expo.ios.bundleIdentifier, expo.android.package], ['Carrot Garden', 'carrot-garden', 'io.mxgi.carrotgarden', 'io.mxgi.carrotgarden'])
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(JSON.parse(readFileSync(join(directory, 'app/package.json'), 'utf8')).dependencies['@mxgi/app-kit'], tarball(version))
  for (const file of ['README.md', '.github/workflows/ios.yml', 'app/src/lib/analytics.ts']) assert.doesNotMatch(readFileSync(join(directory, file), 'utf8'), /kit.?template/i)
  writeFileSync(join(directory, 'mine'), 'x')
  assert.throws(() => execFileSync('node', [script, 'Carrot Garden', directory], { stdio: 'pipe' }))
})

test('the template uses the actions of this version', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  for (const file of ['ios.yml', 'play.yml', 'ci.yml', 'store.yml']) {
    const text = readFileSync(new URL(`../template/.github/workflows/${file}`, import.meta.url), 'utf8')
    assert.equal(bump(text, version), text, `${file}: run node scripts/release.mjs`)
  }
})
