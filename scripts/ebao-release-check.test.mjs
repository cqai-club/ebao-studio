import assert from 'node:assert/strict'
import test from 'node:test'
import { checkEbaoRelease, createEbaoUpdatePrompt } from './ebao-release-check.mjs'

const macArm = { platform: 'darwin', arch: 'arm64' }
const macIntel = { platform: 'darwin', arch: 'x64' }
const windows = { platform: 'win32', arch: 'x64' }
const endpoint = 'https://api.github.com/repos/cqai-club/ebao-studio/releases'
const downloadRoot = 'https://github.com/cqai-club/ebao-studio/releases/download'

function installer(version, suffix = 'mac-arm64-unsigned.dmg') {
  const name = `eBao-Studio-${version}-${suffix}`
  return { name, state: 'uploaded', size: 12345, browser_download_url: `${downloadRoot}/v${version}/${name}` }
}

function release(version, assets = [installer(version)], fields = {}) {
  return { tag_name: `v${version}`, draft: false, prerelease: true, published_at: '2026-11-27T02:30:23Z', assets, ...fields }
}

function publicReleases(releases) {
  return async () => Response.json(releases)
}

test('chooses the highest numeric version from published prereleases and each target installer', async () => {
  const version = '0.0.21'
  const assets = [installer(version), installer(version, 'mac-x64-unsigned.dmg'), installer(version, 'win-x64-unsigned.exe')]
  let requests = 0
  const fetchRelease = async (url, options) => {
    requests++
    assert.equal(url, `${endpoint}?per_page=100&page=1`)
    assert.equal(options.cache, 'no-store')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal instanceof AbortSignal)
    assert.equal(options.headers.Authorization, undefined)
    return Response.json([release('0.0.9'), release(version, assets), release('0.0.20')])
  }
  for (const [index, target] of [macArm, macIntel, windows].entries()) {
    assert.deepEqual(await checkEbaoRelease({ ...target, currentVersion: '0.0.20', fetchRelease }),
      { kind: 'available', version, downloadUrl: assets[index].browser_download_url })
  }
  assert.equal(requests, 3)
})

test('checks every public release page on the fixed repository origin', async () => {
  const requestedUrls = []
  const fetchRelease = async url => {
    requestedUrls.push(url)
    return requestedUrls.length === 1
      ? Response.json([release('0.0.20')], { headers: { Link: '<https://unexpected.example/other>; rel="next"' } })
      : Response.json([release('0.0.21')])
  }
  assert.deepEqual(await checkEbaoRelease({ ...macArm, currentVersion: '0.0.20', fetchRelease }),
    { kind: 'available', version: '0.0.21', downloadUrl: installer('0.0.21').browser_download_url })
  assert.deepEqual(requestedUrls, [`${endpoint}?per_page=100&page=1`, `${endpoint}?per_page=100&page=2`])
})

test('reports current for equal and newer local builds with a valid platform release', async () => {
  const fetchRelease = publicReleases([release('0.0.20')])
  for (const currentVersion of ['0.0.20', '0.0.21']) {
    assert.deepEqual(await checkEbaoRelease({ ...macArm, currentVersion, fetchRelease }), { kind: 'current' })
  }
})

test('excludes draft, unsupported and incomplete releases and mismatched installer URLs', async () => {
  const fetchRelease = publicReleases([
    release('0.0.30', undefined, { draft: true }),
    release('0.0.29', undefined, { published_at: null }),
    release('0.0.28-rc.1'),
    release('0.0.027'),
    release('0.0.26', [installer('0.0.25')]),
    release('0.0.25', [installer('0.0.25', 'mac-x64-unsigned.dmg')]),
    release('0.0.24', [{ ...installer('0.0.24'), state: 'new' }]),
    release('0.0.23', [{ ...installer('0.0.23'), size: 0 }]),
    release('0.0.22', [{ ...installer('0.0.22'), browser_download_url: 'https://unexpected.example/installer.dmg' }]),
    release('0.0.21', [{ ...installer('0.0.21'), browser_download_url: `${installer('0.0.21').browser_download_url}?extra=true` }]),
    release('0.0.20'),
  ])
  assert.deepEqual(await checkEbaoRelease({ ...macArm, currentVersion: '0.0.19', fetchRelease }),
    { kind: 'available', version: '0.0.20', downloadUrl: installer('0.0.20').browser_download_url })
})

test('rejects missing or invalid release evidence and HTTP, network or body failures', async () => {
  const input = { ...macArm, currentVersion: '0.0.20' }
  await assert.rejects(checkEbaoRelease({ ...input, fetchRelease: publicReleases([]) }), /No published e宝 installer/u)
  await assert.rejects(checkEbaoRelease({ ...input, fetchRelease: publicReleases([release('0.0.20', [])]) }), /No published e宝 installer/u)
  await assert.rejects(checkEbaoRelease({ ...input, fetchRelease: publicReleases({ message: 'invalid' }) }), /response is invalid/u)
  await assert.rejects(checkEbaoRelease({ ...input, fetchRelease: async () => new Response(null, { status: 403 }) }), /HTTP 403/u)
  await assert.rejects(checkEbaoRelease({ ...input, fetchRelease: async () => { throw new Error('offline') } }), /offline/u)
  await assert.rejects(checkEbaoRelease({ ...input, fetchRelease: async () => new Response('not JSON') }), SyntaxError)
})

test('rejects unsupported installed versions and targets before using the network', async () => {
  const fetchRelease = () => assert.fail('unexpected network request')
  for (const currentVersion of ['v0.0.20', '0.0.20-rc.1', '0.0.20\n']) {
    await assert.rejects(checkEbaoRelease({ ...macArm, currentVersion, fetchRelease }), /Invalid installed e宝 version/u)
  }
  await assert.rejects(checkEbaoRelease({ platform: 'win32', arch: 'arm64', currentVersion: '0.0.20', fetchRelease }), /No e宝 installer/u)
})

test('uses one deadline across all release pages and rejects after it expires', async t => {
  const controller = new AbortController()
  const timedOut = new DOMException('Timed out', 'TimeoutError')
  const timeout = t.mock.method(AbortSignal, 'timeout', milliseconds => {
    assert.equal(milliseconds, 15_000)
    return controller.signal
  })
  let requests = 0
  const fetchRelease = async (_url, { signal }) => {
    requests++
    assert.equal(signal, controller.signal)
    controller.abort(timedOut)
    return Response.json([release('0.0.20')], { headers: { Link: '<unused>; rel="next"' } })
  }
  await assert.rejects(checkEbaoRelease({ ...macArm, currentVersion: '0.0.20', fetchRelease }), { name: 'TimeoutError' })
  assert.equal(timeout.mock.callCount(), 1)
  assert.equal(requests, 1)
})

const updateMessages = {
  updateCheckTitle: '检查更新', updateChecking: '正在检查更新…', updateClose: '关闭',
  updateCurrent: '已是最新版本', updateCurrentDetail: '当前版本：{version}',
  updateAvailable: '发现新版本 {version}', updateDownload: '下载更新', updateLater: '稍后更新',
  updateCheckFailedTitle: '更新检查失败', updateCheckFailed: '检查更新失败，请稍后重试。',
  updateFailedTitle: '更新失败', updateDownloadFailed: '下载更新失败，请重试。',
}

function updateDialog(check, response = 1) {
  const prompts = []
  const downloads = []
  const run = createEbaoUpdatePrompt({
    version: () => '0.0.20', check, messages: () => updateMessages,
    show: options => {
      prompts.push(options)
      return options.signal === undefined ? Promise.resolve({ response })
        : new Promise(resolve => options.signal.addEventListener('abort', () => resolve({ response: 0 }), { once: true }))
    },
    openExternal: async url => { downloads.push(url) },
  })
  return { run, prompts, downloads }
}

test('shares an in-flight check and displays the installed version with the result', async () => {
  const { run, prompts, downloads } = updateDialog(async () => ({ kind: 'current' }))
  const checking = run()
  assert.equal(run(), checking)
  await checking
  assert.deepEqual(prompts.map(({ message }) => message), ['正在检查更新…', '已是最新版本'])
  assert.equal(prompts[1].detail, '当前版本：0.0.20')
  assert.deepEqual(downloads, [])
})

test('asks before opening a new installer and distinguishes a failed check', async () => {
  const downloadUrl = installer('0.0.21').browser_download_url
  const result = async () => ({ kind: 'available', version: '0.0.21', downloadUrl })
  for (const response of [0, 1]) {
    const { run, prompts, downloads } = updateDialog(result, response)
    await run()
    assert.equal(prompts[1].message, '发现新版本 0.0.21')
    assert.deepEqual(downloads, response === 0 ? [downloadUrl] : [])
  }
  const failed = updateDialog(async () => { throw new Error('offline') })
  await failed.run()
  assert.equal(failed.prompts[1].title, '更新检查失败')
  assert.deepEqual(failed.downloads, [])
})

test('closing the progress prompt cancels the request and suppresses a result dialog', async () => {
  let closed = 0
  const run = createEbaoUpdatePrompt({
    version: () => '0.0.20', messages: () => updateMessages,
    show: async () => { closed++; return { response: 0 } },
    check: async (_, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }),
    openExternal: () => assert.fail('No installer should open'),
  })
  await run()
  assert.equal(closed, 1)
})
