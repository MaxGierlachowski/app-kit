import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byAge, newestBuild, progress, readBuilds } from '../actions/update-feed/feed.mjs'

const answer = (...rows) => ({
  data: rows.map(([, build, processingState = 'VALID', , expired = false], i) => ({
    attributes: { version: build, processingState, expired, minOsVersion: '16.4', expirationDate: '2027-01-01T00:00:00Z' },
    relationships: { preReleaseVersion: { data: { type: 'preReleaseVersions', id: `v${i}` } }, buildBetaDetail: { data: { type: 'buildBetaDetails', id: `b${i}` } } },
  })),
  included: rows.flatMap(([version, , , internalBuildState = 'IN_BETA_TESTING'], i) => [
    { type: 'preReleaseVersions', id: `v${i}`, attributes: { version } },
    { type: 'buildBetaDetails', id: `b${i}`, attributes: { internalBuildState } },
  ]),
})

test('the newest installable build wins: version first, then build number', () => {
  const rows = readBuilds(answer(['1.0.0', '9'], ['1.0.0', '12', 'PROCESSING'], ['1.0.0', '11', 'VALID', 'PROCESSING'], ['1.0.0', '10', 'VALID', 'IN_BETA_TESTING', true], ['1.1.0', '1']))
  assert.deepEqual(newestBuild(rows), { version: '1.1.0', build: '1', minOs: '16.4', expires: '2027-01-01T00:00:00Z' })
  assert.equal(newestBuild(readBuilds(answer(['1.0', '9'], ['1.0', '10']))).build, '10')
  assert.equal(newestBuild(readBuilds({})), undefined)
  assert.equal(byAge({ version: '1.0', build: '2' }, { version: '1.0.0', build: '2' }), 0)
})

test('waiting ends when testers have the build or a newer one, or Apple rejects it', () => {
  assert.equal(progress(readBuilds(answer()), '5'), 'waiting')
  assert.equal(progress(readBuilds(answer(['1.0', '5', 'PROCESSING'])), '5'), 'waiting')
  assert.equal(progress(readBuilds(answer(['1.0', '5'])), 5), 'ready')
  assert.equal(progress(readBuilds(answer(['1.0', '6'], ['1.0', '5', 'PROCESSING'])), '5'), 'ready')
  assert.equal(progress(readBuilds(answer(['1.0', '4'], ['1.0', '5', 'PROCESSING'])), '5'), 'waiting')
  assert.equal(progress(readBuilds(answer(['1.0', '5', 'INVALID'])), '5'), 'failed')
})
