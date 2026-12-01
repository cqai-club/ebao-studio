import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { basename, join } from 'node:path'
import {
  expectedPreviewReleaseInstallers, provenanceMessage, verifyPreviewReleaseAssets,
} from '../../../scripts/verify-release-assets.mjs'

const releaseRoot = fileURLToPath(new URL('.', import.meta.url))
const incoming = join(releaseRoot, 'download')
const staged = join(releaseRoot, 'assets')
const [sha] = process.argv.slice(2)
assert.match(sha ?? '', /^[0-9a-f]{40}$/)
const version = '0.0.21'
const installers = expectedPreviewReleaseInstallers(version)
const downloads = await readdir(incoming, { recursive: true, withFileTypes: true })
await mkdir(staged, { recursive: true })
const assets = {}
const manifest = []
async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
for (const name of installers) {
  const files = downloads.filter(entry => entry.isFile() && entry.name === name)
  assert.equal(files.length, 1, 'Expected one downloaded installer: ' + name)
  assert.equal(basename(files[0].parentPath), 'ebao-' + name.split(version + '-')[1].split('-unsigned')[0])
  const target = join(staged, name)
  await copyFile(join(files[0].parentPath, name), target)
  const digestValue = await digest(target)
  assets[name] = 'sha256:' + digestValue
  manifest.push(digestValue + '  ' + name)
}

const checksumPath = join(staged, 'SHA256SUMS')
await writeFile(checksumPath, manifest.join('\n') + '\n')
await verifyPreviewReleaseAssets(staged, version)
assets.SHA256SUMS = 'sha256:' + await digest(checksumPath)
const provenance = provenanceMessage({
  schema: 1,
  repository: 'cqai-club/ebao-studio',
  tag: 'v' + version,
  sha,
  mode: 'unsigned-preview',
  assets,
})
await writeFile(join(releaseRoot, 'provenance.json'), provenance + '\n')
const notes = await readFile(join(releaseRoot, 'notes.md'), 'utf8')
await writeFile(join(releaseRoot, 'publish.md'), notes.trimEnd() + '\n\n<!-- ebao-release-provenance\n' + provenance + '\n-->\n')
console.log('Verified all three platform installers and generated SHA256SUMS and release provenance.')
