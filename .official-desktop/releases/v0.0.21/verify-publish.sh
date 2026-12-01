node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { assertSourceProvenance, mirrorMarker, validateMirrorSource } from './scripts/sync-gitcode-release.mjs'

const root = '.official-desktop/releases/v0.0.21'
const local = JSON.parse(readFileSync(root + '/provenance.json', 'utf8'))
const api = (target, ...flags) => JSON.parse(execFileSync('gh', ['api', 'repos/' + local.repository + '/' + target, ...flags], { encoding: 'utf8' }))
const expectDraft = process.env.EBAO_EXPECT_DRAFT === 'true'
let release
if (expectDraft) {
  const matches = api('releases?per_page=100', '--paginate', '--slurp')
    .flat().filter(candidate => candidate.tag_name === local.tag)
  assert.equal(matches.length, 1)
  release = matches[0]
} else {
  release = api('releases/tags/' + local.tag)
}
const ref = api('git/ref/tags/' + local.tag)
assert.equal(ref.object.type, 'tag')
assert.equal(release.tag_name, local.tag)
assert.equal(release.draft, expectDraft)
assert.equal(release.prerelease, true)
assert.deepEqual(assertSourceProvenance({ ...release, draft: false }, api('git/tags/' + ref.object.sha)), local)
const assets = release.assets.map(({ name, size, digest, state }) => {
  assert.equal(state, 'uploaded')
  assert.equal(size, statSync(root + '/assets/' + name).size)
  return { name, size, digest }
})
const source = { repository: local.repository, tag: local.tag, sha: local.sha, mode: local.mode, prerelease: release.prerelease, name: release.name, body: release.body, assets }
validateMirrorSource(source)
console.log(JSON.stringify({ url: release.html_url, sha: local.sha, assets }, null, 2))
if (process.env.EBAO_VERIFY_GITCODE === 'yes') {
  const mirror = JSON.parse(execFileSync('curl', ['-fsSL', '--max-time', '30', 'https://api.gitcode.com/api/v5/repos/g-dxw/ebao-studio/releases/tags/' + local.tag], { encoding: 'utf8' }))
  assert.equal(mirror.tag_name, local.tag)
  assert.equal(mirror.target_commitish, local.sha)
  assert.equal(mirror.release_status, 'pre')
  assert.equal(mirror.name, release.name)
  assert.ok(mirror.body.includes(mirrorMarker(source)))
  assert.ok(mirror.body.includes(release.body))
  assert.ok(!mirror.body.includes('Asset synchronization is in progress.'))
  for (const { name } of assets) assert.equal(mirror.assets.filter(asset => asset.name === name).length, 1, name)
  console.log('GitCode public release metadata and four download entries verified.')
}
NODE
