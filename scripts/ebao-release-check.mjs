/** Find the public e宝 installer for this unsigned Desktop build. */
const REPOSITORY = 'cqai-club/ebao-studio'
const RELEASE_API = `https://api.github.com/repos/${REPOSITORY}/releases`
const DOWNLOAD_ROOT = `https://github.com/${REPOSITORY}/releases/download`
const RELEASE_TIMEOUT_MS = 15_000
const ASSET_SUFFIXES = new Map([
  ['darwin/arm64', 'mac-arm64-unsigned.dmg'],
  ['darwin/x64', 'mac-x64-unsigned.dmg'],
  ['win32/x64', 'win-x64-unsigned.exe'],
])

function versionParts(version) {
  if (typeof version !== 'string') return undefined
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(version)
  if (match?.[0] !== version) return undefined
  return match.slice(1).map(BigInt)
}

function compareVersions(left, right) {
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1
  }
  return 0
}

function releaseInstaller(release, suffix) {
  const tag = release?.tag_name
  if (typeof tag !== 'string' || !tag.startsWith('v') || release.draft !== false
    || typeof release.published_at !== 'string' || !Number.isFinite(Date.parse(release.published_at))
    || !Array.isArray(release.assets)) return undefined
  const version = tag.slice(1)
  const parts = versionParts(version)
  if (parts === undefined) return undefined

  const name = `eBao-Studio-${version}-${suffix}`
  const downloadUrl = `${DOWNLOAD_ROOT}/${tag}/${name}`
  const uploaded = release.assets.some(asset => asset?.name === name && asset.state === 'uploaded'
    && Number.isSafeInteger(asset.size) && asset.size > 0 && asset.browser_download_url === downloadUrl)
  if (uploaded) return { version, parts, downloadUrl }
}

/** Compare the installed product version with the newest downloadable public installer. */
export async function checkEbaoRelease({ currentVersion, platform, arch, fetchRelease = fetch, cancel }) {
  const current = versionParts(currentVersion)
  if (current === undefined) throw new Error('Invalid installed e宝 version')
  const suffix = ASSET_SUFFIXES.get(`${platform}/${arch}`)
  if (suffix === undefined) throw new Error('No e宝 installer for this platform and architecture')

  const deadline = AbortSignal.timeout(RELEASE_TIMEOUT_MS)
  const signal = cancel === undefined ? deadline : AbortSignal.any([cancel, deadline])
  let newest
  for (let page = 1; ; page++) {
    signal.throwIfAborted()
    const response = await fetchRelease(`${RELEASE_API}?per_page=100&page=${page}`, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' },
    })
    if (!response.ok) throw new Error(`GitHub release check failed (HTTP ${response.status})`)
    const releases = await response.json()
    signal.throwIfAborted()
    if (!Array.isArray(releases)) throw new Error('GitHub releases response is invalid')
    for (const release of releases) {
      const installer = releaseInstaller(release, suffix)
      if (installer !== undefined && (newest === undefined || compareVersions(installer.parts, newest.parts) > 0)) {
        newest = installer
      }
    }
    if (!response.headers.get('link')?.includes('rel="next"')) break
  }

  if (newest === undefined) throw new Error('No published e宝 installer for this platform and architecture')
  if (compareVersions(newest.parts, current) <= 0) return { kind: 'current' }
  return { kind: 'available', version: newest.version, downloadUrl: newest.downloadUrl }
}

/** Run one interactive check at a time using the Desktop shell's dialogs. */
export function createEbaoUpdatePrompt({ version, check, messages, show, openExternal }) {
  let operation

  async function run() {
    const copy = messages()
    const installedVersion = version()
    const detail = copy.updateCurrentDetail.replace('{version}', () => installedVersion)
    const cancel = new AbortController()
    const progress = new AbortController()
    const pending = show({
      type: 'info', title: copy.updateCheckTitle, message: copy.updateChecking,
      detail, buttons: [copy.updateClose], cancelId: 0, signal: progress.signal,
    }).then(response => {
      if (response !== undefined && !progress.signal.aborted) cancel.abort()
    }, () => cancel.abort())

    let result
    try {
      result = await check(installedVersion, cancel.signal)
    } catch {
      // Show an explicit check failure when there is no trustworthy result.
    } finally {
      progress.abort()
      await pending
    }
    if (cancel.signal.aborted) return

    if (result === undefined) {
      await show({ type: 'error', title: copy.updateCheckFailedTitle, message: copy.updateCheckFailed })
      return
    }
    if (result.kind === 'current') {
      await show({ type: 'info', title: copy.updateCheckTitle, message: copy.updateCurrent, detail })
      return
    }

    const selection = await show({
      type: 'info', title: copy.updateCheckTitle,
      message: copy.updateAvailable.replace('{version}', () => result.version), detail,
      buttons: [copy.updateDownload, copy.updateLater], defaultId: 0, cancelId: 1,
    })
    if (selection?.response !== 0) return
    try {
      await openExternal(result.downloadUrl)
    } catch {
      await show({ type: 'error', title: copy.updateFailedTitle, message: copy.updateDownloadFailed })
    }
  }

  return () => {
    operation ??= run().finally(() => { operation = undefined })
    return operation
  }
}
