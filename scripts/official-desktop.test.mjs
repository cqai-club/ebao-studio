import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { assertOfficialCheckout, createOfficialDesktopPlan, executeOfficialDesktopPlan, parseArguments, pruneStaleDependencyLinks, runOfficialDesktop } from './official-desktop.mjs'
import { brandNativeAppPreload, brandNativeLocale, brandNativeMain } from './prepare-ebao-native-shell.mjs'
import { applyEbaoSourceIcons } from './prepare-ebao-source-icons.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('commands target the official checkout and registered upstream scripts', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'deepseek-harness', 'package.json'), 'utf8'))
  const expected = {
    install: ['pnpm', 'install', '--frozen-lockfile'],
    'repair-install': ['pnpm', 'install', '--frozen-lockfile'],
    'prepare:electron': ['pnpm', '--filter', '@deepseek-ai/dsh-desktop', 'exec', 'install-electron'],
    version: ['pnpm', '--version'],
    build: ['pnpm', 'run', 'build:artifacts'],
    typecheck: ['pnpm', 'exec', 'tsc', '-b', 'apps/desktop/tsconfig.json'],
    test: ['pnpm', 'exec', 'vitest', 'run', 'apps/desktop/tests', '--maxWorkers=1', '--testTimeout=15000', '--hookTimeout=30000'],
    dev: ['pnpm', 'run', 'start:desktop'],
    start: ['pnpm', 'run', 'start:desktop'],
    'package:dir': ['pnpm', 'run', 'package:desktop:dir', '--unsigned'],
    'package:mac:arm64': ['pnpm', 'run', 'package:desktop:mac:arm64:unsigned'],
    'package:mac:x64': ['pnpm', 'run', 'package:desktop:mac:x64:unsigned'],
    'package:win:x64': ['pnpm', 'run', 'package:desktop:win:x64:unsigned'],
  }
  for (const [action, args] of Object.entries(expected)) {
    const plan = createOfficialDesktopPlan(action, { environment: {}, platform: 'linux' })
    assert.equal(plan.command, 'corepack')
    assert.equal(plan.cwd, join(root, 'deepseek-harness'))
    assert.deepEqual(plan.args, args)
    if (args[1] === 'run') assert.ok(manifest.scripts[args[2]], `Missing upstream script for ${action}`)
  }
  assertOfficialCheckout(join(root, 'deepseek-harness'))
})

test('Windows Desktop tests use the pinned inline-project time budget', () => {
  const windows = createOfficialDesktopPlan('test', { environment: {}, platform: 'win32' })
  assert.deepEqual(windows.args, ['pnpm', 'exec', 'vitest', 'run', 'apps/desktop/tests', '--maxWorkers=1'])
  assert.equal(windows.env.DSH_COVERAGE_TEST_TIMEOUT_MS, '30000')
  assert.equal(windows.env.DSH_COVERAGE_PARTITION_MODE, undefined)

  for (const [action, platform] of [['test', 'darwin'], ['package:win:x64', 'win32']]) {
    const plan = createOfficialDesktopPlan(action, { environment: {}, platform })
    assert.equal(plan.env.DSH_COVERAGE_TEST_TIMEOUT_MS, undefined)
  }
})

test('only packaging enables e宝 package preparation and preserves existing Node options', () => {
  const environment = { NODE_OPTIONS: '--no-warnings', EBAO_DESKTOP_PACKAGE: '1' }
  const root = join(tmpdir(), 'project with spaces')
  const packaging = createOfficialDesktopPlan('package:dir', { root, environment })
  assert.equal(packaging.env.EBAO_DESKTOP_PACKAGE, '1')
  const hook = pathToFileURL(join(root, 'scripts', 'package-ebao-desktop.mjs')).href
  assert.equal(packaging.env.NODE_OPTIONS, `--no-warnings --import=${hook}`)
  const source = createOfficialDesktopPlan('start', { root, environment })
  assert.equal(source.env.EBAO_DESKTOP_PACKAGE, undefined)
  assert.equal(source.env.NODE_OPTIONS, '--no-warnings')
})

test('owned account, renderer and native shell are prepared after the final upstream build', async () => {
  for (const [action, expected] of [
    ['dev', ['build:artifacts', 'build:desktop', 'account:dev', 'renderer', 'welcome', 'sourceShell', 'start:desktop']],
    ['start', ['account:start', 'renderer', 'welcome', 'sourceShell', 'start:desktop']],
    ['build', ['build:artifacts', 'account:build', 'renderer', 'welcome', 'productPlugins']],
    ['package:dir', ['package:desktop:dir']],
  ]) {
    const steps = []
    const code = await executeOfficialDesktopPlan(createOfficialDesktopPlan(action, { environment: {} }), {
      run: async plan => { steps.push(plan.args[2]); return 0 },
      account: async mode => { steps.push(`account:${mode}`) },
      renderer: async () => { steps.push('renderer') },
      welcome: async () => { steps.push('welcome') },
      sourceShell: async () => { steps.push('sourceShell') },
      productPlugins: async () => { steps.push('productPlugins') },
    })
    assert.equal(code, 0)
    assert.deepEqual(steps, expected)
  }
})

test('failed upstream builds or owned preparation never launch the graphical app', async () => {
  for (const failedScript of ['build:artifacts', 'build:desktop']) {
    const steps = []
    const code = await executeOfficialDesktopPlan(createOfficialDesktopPlan('dev', { environment: {} }), {
      run: async plan => { steps.push(plan.args[2]); return plan.args[2] === failedScript ? 9 : 0 },
      account: async () => { assert.fail('preparation followed a failed build') },
      renderer: async () => { assert.fail('renderer overlay followed a failed build') },
      welcome: async () => { assert.fail('overlay followed a failed build') },
      sourceShell: async () => { assert.fail('native shell preparation followed a failed build') },
    })
    assert.equal(code, 9)
    assert.equal(steps.includes('start:desktop'), false)
  }
  await assert.rejects(executeOfficialDesktopPlan(createOfficialDesktopPlan('start', { environment: {} }), {
    run: async () => { assert.fail('a failed overlay must not launch') },
    account: async () => {},
    renderer: async () => {},
    welcome: async () => {},
    sourceShell: async () => { throw new Error('upstream icon seam changed') },
  }), /upstream icon seam changed/)
})

test('native shell branding covers localized menus, dialogs and manual updates', async () => {
  const languages = ['zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
  const productFields = ['aboutMenu', 'aboutProduct', 'hideApplication', 'quitApplication', 'openApplication',
    'quitTitle', 'startupFailed', 'welcomeTitle', 'welcomeBrand', 'welcomeTaglineBrand', 'updateTitle']
  const localeFixture = locale => [
    ...productFields.map(field => `${field}: "DeepSeek Harness ${locale}",`),
    'cliCommandMenu: "Manage dsh Command…",',
    'cliCommandTitle: "Manage dsh Command",',
    'cliCommandNewTerminal: "Run dsh --version.",',
    'checkUpdatesMenu: "Check for Updates…",',
    'startupAddressInUse: "Another DSH instance is running.",',
  ]
  const locale = [
    '//#region lib/types/locale.js',
    'const en = {', ...localeFixture('en').map(field => `\t${field}`), '};',
    'const dictionaries = {', '\ten,',
    ...languages.flatMap(language => [`\t${language}: {`, ...localeFixture(language).map(field => `\t\t${field}`), '\t},']),
    '};', '//#endregion',
  ].join('\n')
  const main = `${locale}
app.setAboutPanelOptions({ applicationName: "DeepSeek Harness" });
const applicationItems = () => [
  { label: dictionaries.zh.checkUpdatesMenu, click: () => { openUpdatePrompt(true); } },
];
applicationItems()[0].click();
dictionaries;`
  const changed = brandNativeMain(main)
  const requests = []
  const about = []
  assert.match(changed, /import \{ checkEbaoRelease, createEbaoUpdatePrompt \} from "\.\/ebao-release-check\.mjs"/u)
  const dictionaries = runInNewContext(changed.replace(/^import .*\n/gmu, ''), {
    app: { isPackaged: true, getVersion: () => '0.0.20', setAboutPanelOptions: options => about.push(options.applicationName) },
    process: { platform: 'darwin', arch: 'arm64' },
    shell: { openExternal: async () => { assert.fail('The menu should check before opening a URL') } },
    createEbaoUpdatePrompt: ({ check, version }) => () => check(version()),
    checkEbaoRelease: async ({ currentVersion, platform, arch }) => { requests.push([currentVersion, platform, arch]) },
  })
  for (const [language, messages] of Object.entries(dictionaries)) {
    for (const field of productFields) assert.equal(messages[field], `e宝工坊 ${language}`)
    assert.equal(messages.cliCommandNewTerminal, 'Run dsh --version.')
  }
  assert.equal(dictionaries.zh.cliCommandMenu, '管理终端命令…')
  assert.equal(dictionaries.zh.checkUpdatesMenu, '检查更新…')
  assert.equal(dictionaries.en.checkUpdatesMenu, 'Check for Updates…')
  assert.deepEqual(about, ['e宝工坊'])
  assert.deepEqual(requests, [['0.0.20', 'darwin', 'arm64']])
  assert.equal(brandNativeMain(changed), changed)
  const previous = main.replace('const applicationItems', 'const openEbaoReleases = () => shell.openExternal("https://github.com/cqai-club/ebao-studio/releases");\n\tconst applicationItems')
    .replace('openUpdatePrompt(true);', 'openEbaoReleases().catch(console.error);')
  assert.equal(brandNativeMain(previous), changed)
  assert.throws(() => brandNativeLocale(locale.replace('aboutMenu:', 'renamed:')), /en.aboutMenu/u)

  const preload = `${locale}
function desktopBridge() {
\treturn {
\t\tupdates: {
\t\t\tchannels: {
\t\t\t\tget: () => electron.ipcRenderer.invoke(DESKTOP_IPC.updatesChannelGet),
\t\t\t},
\t\t\tstatus: () => electron.ipcRenderer.invoke(DESKTOP_IPC.updatesStatus),
\t\t}
\t};
}
desktopBridge().updates;`
  const brandedPreload = brandNativeAppPreload(preload)
  assert.deepEqual(Object.keys(runInNewContext(brandedPreload)), ['status'])
  assert.equal(brandNativeAppPreload(brandedPreload), brandedPreload)
})

test('source shells use e宝 Dock, window, About and tray artwork', async () => {
  const upstream = `
function createWindow(preload, show = false, primary = false) {
\tconst window = new BrowserWindow({ preload });
\treturn window;
}
function openWelcomeWindow(locale) {
\treturn new BrowserWindow(welcomeWindowOptions(process.platform, locale));
}
async function main() {
\tconst development = !app.isPackaged;
\tconst applicationIconPath = development ? join(app.getAppPath(), "resources", "icon-windows.png") : join(process.resourcesPath, "icon.png");
\tconst trayIconPath = development ? join(app.getAppPath(), "resources", "tray-windows.ico") : join(process.resourcesPath, "tray.ico");
\treturn [applicationIconPath, trayIconPath, createWindow('preload').icon, openWelcomeWindow('zh-CN').icon];
}
main();`
  const branded = applyEbaoSourceIcons(upstream)
  assert.equal(applyEbaoSourceIcons(branded), branded)
  assert.throws(() => applyEbaoSourceIcons(upstream.replace('tray-windows.ico', 'other.ico')), /Official Desktop source icon seam changed/)

  const workspace = join(tmpdir(), 'source checkout with spaces')
  const appRoot = join(workspace, 'deepseek-harness', 'apps', 'desktop')
  const brandedDirectory = join(workspace, 'assets', 'desktop-brand')
  const macIcon = join(brandedDirectory, 'app-macos.png')
  const windowsIcon = join(brandedDirectory, 'app-windows.png')
  const trayIcon = join(brandedDirectory, 'tray.ico')
  const resourcesPath = join(workspace, 'packaged', 'resources')
  for (const [platform, isPackaged, expectedDock, expectedIcons] of [
    ['darwin', false, [macIcon], [macIcon, trayIcon, undefined, undefined]],
    ['win32', false, [], [windowsIcon, trayIcon, windowsIcon, windowsIcon]],
    ['darwin', true, [], [join(resourcesPath, 'icon.png'), join(resourcesPath, 'tray.ico'), undefined, undefined]],
    ['win32', true, [], [join(resourcesPath, 'icon.png'), join(resourcesPath, 'tray.ico'), undefined, undefined]],
  ]) {
    const dock = []
    const icons = await runInNewContext(branded, {
      app: { isPackaged, getAppPath: () => appRoot, dock: { setIcon: icon => dock.push(icon) } },
      process: { platform, resourcesPath },
      BrowserWindow: class { constructor({ icon }) { this.icon = icon } },
      welcomeWindowOptions: (platform, locale) => ({ platform, locale }),
      join,
    })
    assert.deepEqual(dock, expectedDock)
    assert.deepEqual([...icons], expectedIcons)
  }
})

test('normal commands never inherit an existing Harness home or community runtime', () => {
  const workspace = join(tmpdir(), 'official-desktop-project')
  const environment = {
    PATH: '/kept/bin', HTTPS_PROXY: 'http://proxy.invalid',
    DSH_HOME: '/existing/user-data', DSH_DESKTOP_USER_DATA_DIR: '/existing/electron',
    DSH_DESKTOP_HOME: '/community/home', DSH_DESKTOP_NEXT_HOME: '/community/next',
    DSH_DESKTOP_DEV_USER_DATA: '/community/dev', DSH_DESKTOP_DSH_DIR: '/community/runtime',
    DSH_DESKTOP_PNPM_ENTRY: '/community/pnpm', DSH_DESKTOP_PRIMARY_RUNTIME_DIR: '/community/primary',
    DSH_DESKTOP_APP_ID: 'community', DSH_BUILD_CLIENT_PROFILE: 'official',
    DSH_CLIENT_VERSION: 'community', EBAO_PUBLISHER_WORKER: '/community/worker',
  }
  const snapshot = { ...environment }
  const plan = createOfficialDesktopPlan('dev', { root: workspace, environment, platform: 'darwin' })
  assert.equal(plan.env.DSH_HOME, join(workspace, '.official-desktop/official/home'))
  assert.equal(plan.env.DSH_DESKTOP_USER_DATA_DIR, join(workspace, '.official-desktop/official/electron-user-data'))
  for (const name of Object.keys(environment).filter(name => name.startsWith('DSH_') || name.startsWith('EBAO_'))) {
    if (!['DSH_HOME', 'DSH_DESKTOP_USER_DATA_DIR'].includes(name)) assert.equal(plan.env[name], undefined, name)
  }
  assert.equal(plan.env.PATH, environment.PATH)
  assert.equal(plan.env.HTTPS_PROXY, environment.HTTPS_PROXY)
  assert.deepEqual(environment, snapshot)
  assert.equal(plan.shell, false)
  assert.equal(createOfficialDesktopPlan('version', { environment: {}, platform: 'win32' }).shell, true)
})

test('only explicit official-specific absolute directories override isolated state', () => {
  const home = join(tmpdir(), 'chosen', 'home')
  const userData = join(tmpdir(), 'chosen', 'electron')
  const environment = { EBAO_OFFICIAL_DSH_HOME: home, EBAO_OFFICIAL_USER_DATA_DIR: userData }
  const plan = createOfficialDesktopPlan('start', { environment })
  assert.deepEqual(plan.state, { home, userData })
  for (const name of Object.keys(environment)) {
    for (const value of ['', 'relative/path', '/invalid\0directory']) {
      assert.throws(() => createOfficialDesktopPlan('start', { environment: { [name]: value } }), /nonempty absolute directory/)
    }
  }
  assert.equal(createOfficialDesktopPlan('install', { environment: {} }).env.CI, 'true')
  assert.equal(createOfficialDesktopPlan('repair-install', { environment: {} }).env.CI, 'true')
})

test('repair removes stale workspace and store hoist links while preserving source, packages and external links', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'official-desktop-repair-'))
  try {
    const official = join(temporary, 'official')
    const hoist = join(official, 'node_modules/.pnpm/node_modules')
    const scope = join(hoist, '@deepseek-ai')
    mkdirSync(scope, { recursive: true })
    const link = (target, path) => {
      mkdirSync(dirname(path), { recursive: true })
      symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')
      return path
    }
    const validPackage = join(official, 'packages/client/valid')
    const retiredPackage = join(official, 'packages/experimental/retired')
    const retiredApp = join(official, 'apps/retired')
    const retiredVendor = join(official, 'vendor/retired')
    const npmStoreTarget = join(official, 'node_modules/.pnpm/old@1/node_modules/old')
    const externalTarget = join(temporary, 'outside/packages/retired')
    const nonWorkspace = join(official, 'docs/retired')
    for (const directory of [validPackage, retiredPackage, retiredApp, retiredVendor, npmStoreTarget, externalTarget, nonWorkspace]) {
      mkdirSync(directory, { recursive: true })
    }
    writeFileSync(join(validPackage, 'package.json'), '{"name":"valid"}\n')
    writeFileSync(join(retiredPackage, 'retained-source.ts'), '// source is never deleted\n')
    const linkToDeletedPackage = (target, path) => {
      mkdirSync(target, { recursive: true })
      link(target, path)
      rmSync(target, { recursive: true })
      return path
    }
    const stale = [
      link(retiredPackage, join(scope, 'retired')),
      link(retiredApp, join(scope, 'retired-app')),
      link(retiredVendor, join(hoist, 'retired-vendor')),
      linkToDeletedPackage(join(official, 'node_modules/.pnpm/zod@4.4.3/node_modules/zod'), join(hoist, 'zod')),
      linkToDeletedPackage(join(official, 'node_modules/.pnpm/@deepseek-ai+retired@1/node_modules/@deepseek-ai/retired'), join(scope, 'old-package')),
    ]
    const preserved = [
      link(validPackage, join(scope, 'valid')),
      link(npmStoreTarget, join(hoist, 'npm-package')),
      link(externalTarget, join(hoist, 'external-package')),
      linkToDeletedPackage(join(temporary, 'outside/store@1/node_modules/external'), join(hoist, 'external-dangling')),
      link(nonWorkspace, join(hoist, 'non-workspace')),
    ]
    const regularDirectory = join(scope, 'ordinary-directory')
    mkdirSync(regularDirectory)
    assert.deepEqual(pruneStaleDependencyLinks(official).sort(), stale.sort())
    for (const path of stale) assert.equal(lstatSync(path, { throwIfNoEntry: false }), undefined)
    for (const path of preserved) assert.equal(lstatSync(path).isSymbolicLink(), true)
    assert.equal(lstatSync(regularDirectory).isDirectory(), true)
    assert.equal(readFileSync(join(retiredPackage, 'retained-source.ts'), 'utf8'), '// source is never deleted\n')
    assert.equal(readFileSync(join(validPackage, 'package.json'), 'utf8'), '{"name":"valid"}\n')
    assert.equal(lstatSync(retiredApp).isDirectory(), true)
    assert.equal(lstatSync(retiredVendor).isDirectory(), true)
    assert.deepEqual(pruneStaleDependencyLinks(official), [])
  } finally { rmSync(temporary, { recursive: true, force: true }) }
})

test('repair tolerates uninstalled dependencies and refuses redirected dependency directories', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'official-desktop-repair-boundary-'))
  try {
    const official = join(temporary, 'official')
    mkdirSync(official)
    assert.deepEqual(pruneStaleDependencyLinks(official), [])
    const elsewhere = join(temporary, 'retained-dependencies')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'retained.txt'), 'keep')
    symlinkSync(elsewhere, join(official, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    assert.throws(() => pruneStaleDependencyLinks(official), /redirected dependency directory/)
    assert.equal(readFileSync(join(elsewhere, 'retained.txt'), 'utf8'), 'keep')
  } finally { rmSync(temporary, { recursive: true, force: true }) }
})

test('inspection is read-only and does not disclose unrelated environment values', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'official-desktop-wrapper-'))
  try {
    const state = join(temporary, 'new-state')
    const result = spawnSync(process.execPath, [join(root, 'scripts/official-desktop.mjs'), 'dev', '--print-config'], {
      encoding: 'utf8', env: { ...process.env, PATH: '', SECRET_FOR_TEST: 'do-not-print', EBAO_OFFICIAL_DSH_HOME: state },
    })
    assert.equal(result.status, 0, result.stderr)
    const config = JSON.parse(result.stdout)
    assert.deepEqual(config.args, ['pnpm', 'run', 'start:desktop'])
    assert.ok(config.preparation.includes('e宝 native shell'))
    assert.equal(config.state.home, state)
    assert.equal(config.env, undefined)
    assert.equal(result.stdout.includes('do-not-print'), false)
    assert.equal(existsSync(state), false)
  } finally { rmSync(temporary, { recursive: true, force: true }) }
})

test('missing or unexpected options cannot launch a graphical application', () => {
  assert.deepEqual(parseArguments([]), { help: true })
  assert.deepEqual(parseArguments(['--print-config']), { action: 'dev', printConfig: true })
  assert.deepEqual(parseArguments(['--help']), { help: true })
  assert.throws(() => parseArguments(['unknown']), /Unknown Desktop action/)
  assert.throws(() => parseArguments(['dev', '--arbitrary-option']), /Unknown Desktop action/)
  assert.throws(() => createOfficialDesktopPlan('publish'), /Unknown Desktop action/)
  assert.throws(() => assertOfficialCheckout(join(root, 'missing-checkout')), /git submodule update/)
})

test('subprocess failures, exit codes and interruption propagate and remove signal handlers', async () => {
  const plan = createOfficialDesktopPlan('version', { environment: {} })
  for (const expectedCode of [0, 7]) {
    const signals = new EventEmitter()
    const child = new EventEmitter()
    const running = runOfficialDesktop(plan, { signalTarget: signals, spawnImpl(command, args, options) {
      assert.equal(command, 'corepack')
      assert.deepEqual(args, plan.args)
      assert.equal(options.cwd, plan.cwd)
      assert.equal(options.stdio, 'inherit')
      return child
    } })
    child.emit('exit', expectedCode, null)
    assert.equal(await running, expectedCode)
    assert.equal(signals.listenerCount('SIGINT'), 0)
    assert.equal(signals.listenerCount('SIGTERM'), 0)
  }
  const signals = new EventEmitter()
  const child = new EventEmitter()
  child.kill = signal => { assert.equal(signal, 'SIGTERM'); child.emit('exit', null, signal); return true }
  const interrupted = runOfficialDesktop(plan, { signalTarget: signals, spawnImpl: () => child })
  signals.emit('SIGTERM')
  assert.equal(await interrupted, 143)
  assert.equal(signals.listenerCount('SIGTERM'), 0)
  const failedChild = new EventEmitter()
  const failed = runOfficialDesktop(plan, { signalTarget: signals, spawnImpl: () => failedChild })
  failedChild.emit('error', new Error('Corepack unavailable'))
  await assert.rejects(failed, /Corepack unavailable/)
  assert.equal(signals.listenerCount('SIGINT'), 0)
})
