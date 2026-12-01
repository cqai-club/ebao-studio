/** Apply e宝 product copy to the generated native Electron shell. */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRODUCT_NAME, replacePackageSeam } from './package-ebao-desktop.mjs'

export const RELEASE_CHECK_FILE = 'ebao-release-check.mjs'
const UPDATE_IMPORTS = `import { net as ebaoUpdateNet } from "electron";
import { checkEbaoRelease, createEbaoUpdatePrompt } from "./${RELEASE_CHECK_FILE}";
`
const PRODUCT_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const LEGACY_RELEASES_ACTION = 'const openEbaoReleases = () => shell.openExternal("https://github.com/cqai-club/ebao-studio/releases");'
const LOCALE_REGION = /(\/\/#region lib\/types\/locale\.js\n)([\s\S]*?)(\/\/#endregion)/u
const PRODUCT_FIELDS = [
  'aboutMenu', 'aboutProduct', 'hideApplication', 'quitApplication', 'openApplication',
  'quitTitle', 'startupFailed', 'welcomeTitle', 'welcomeBrand', 'welcomeTaglineBrand', 'updateTitle',
]

const nativeCopy = {
  en: ['Manage Terminal Command', 'Check for Updates…', 'Another instance is running. Quit it, then restart the app.'],
  zh: ['管理终端命令', '检查更新…', '另一个实例正在运行。请退出该实例后重新启动应用。'],
  ja: ['ターミナルコマンドを管理', 'アップデートを確認…', '別のインスタンスが実行されています。そのインスタンスを終了してからアプリを再起動してください。'],
  es: ['Administrar el comando de terminal', 'Buscar actualizaciones…', 'Hay otra instancia en ejecución. Ciérrala y vuelve a abrir la aplicación.'],
  fr: ['Gérer la commande du terminal', 'Rechercher des mises à jour…', 'Une autre instance est en cours d’exécution. Quittez-la, puis relancez l’application.'],
  de: ['Terminalbefehl verwalten', 'Nach Updates suchen…', 'Eine andere Instanz wird ausgeführt. Beenden Sie diese und starten Sie die App neu.'],
  ru: ['Управление командой терминала', 'Проверить наличие обновлений…', 'Запущен другой экземпляр. Закройте его и перезапустите приложение.'],
  pt: ['Gerenciar o comando do terminal', 'Verificar atualizações…', 'Outra instância está em execução. Encerre-a e reinicie o aplicativo.'],
}

function editLocaleField(dictionary, locale, key, transform) {
  const field = new RegExp(`^([\\t ]+${key}: )(.+)(,)$`, 'gmu')
  if ([...dictionary.matchAll(field)].length !== 1) throw new Error(`Official Desktop native locale field changed: ${locale}.${key}`)
  return dictionary.replace(field, (_, prefix, value, comma) => prefix + transform(value) + comma)
}

export function brandNativeLocale(source) {
  const region = source.match(LOCALE_REGION)
  if (region === null) throw new Error('Official Desktop native locale region changed')
  let messages = region[2]
  for (const [locale, [terminal, updates, startupAddressInUse]] of Object.entries(nativeCopy)) {
    const start = locale === 'en' ? 'const en = {' : `\t${locale}: {`
    const end = locale === 'en' ? '\n};' : '\n\t}'
    const offset = messages.indexOf(`${start}\n`)
    const limit = messages.indexOf(end, offset + start.length)
    if (offset < 0 || limit < 0) throw new Error(`Official Desktop native locale changed: ${locale}`)
    let dictionary = messages.slice(offset, limit)
    for (const key of PRODUCT_FIELDS) {
      dictionary = editLocaleField(dictionary, locale, key, value => {
        if (!value.includes('DeepSeek Harness') && !value.includes(PRODUCT_NAME)) {
          throw new Error(`Official Desktop native product name changed: ${locale}.${key}`)
        }
        return value.replace('DeepSeek Harness', PRODUCT_NAME)
      })
    }
    for (const [key, value] of Object.entries({
      cliCommandMenu: `${terminal}…`,
      cliCommandTitle: terminal,
      checkUpdatesMenu: updates,
      startupAddressInUse,
    })) {
      dictionary = editLocaleField(dictionary, locale, key, () => JSON.stringify(value))
    }
    messages = messages.slice(0, offset) + dictionary + messages.slice(limit)
  }
  return source.replace(LOCALE_REGION, () => region[1] + messages + region[3])
}

export function brandNativeMain(source) {
  source = brandNativeLocale(source)
  if (source.startsWith(UPDATE_IMPORTS)) return source
  const about = `applicationName: ${JSON.stringify(PRODUCT_NAME)}`
  if (!source.includes(about)) source = replacePackageSeam(source, 'applicationName: "DeepSeek Harness"', about)
  const installMenu = 'const applicationItems = () => ['
  if (source.includes(LEGACY_RELEASES_ACTION)) {
    source = replacePackageSeam(source, `${LEGACY_RELEASES_ACTION}\n\t`, '')
    source = replacePackageSeam(source, 'openEbaoReleases().catch(console.error);', 'openUpdatePrompt(true);')
  }
  source = replacePackageSeam(source, installMenu,
    `const checkEbaoUpdates = createEbaoUpdatePrompt({
\t\tversion: () => app.isPackaged ? app.getVersion() : ${JSON.stringify(PRODUCT_VERSION)},
\t\tcheck: (currentVersion, cancel) => checkEbaoRelease({
\t\t\tcurrentVersion, cancel, platform: process.platform, arch: process.arch,
\t\t\tfetchRelease: (url, options) => ebaoUpdateNet.fetch(url, options)
\t\t}),
\t\tmessages: () => currentDesktopLocale().messages,
\t\tshow: async (options) => {
\t\t\tif (quitting) return;
\t\t\tconst parent = currentDialogWindow();
\t\t\tif (parent === void 0 || parent.isDestroyed() || !parent.isVisible()) {
\t\t\t\tif (!options.signal) return dialog.showMessageBox(options);
\t\t\t\treturn;
\t\t\t}
\t\t\tparent.focus();
\t\t\treturn options.signal ? updateDialog.show(parent, options) : ordinaryMessageBox(options, parent);
\t\t},
\t\topenExternal: (url) => shell.openExternal(url)
\t});
\t${installMenu}`)
  return UPDATE_IMPORTS + replacePackageSeam(source, 'openUpdatePrompt(true);', 'checkEbaoUpdates().catch(console.error);')
}

export function brandNativeAppPreload(source) {
  source = brandNativeLocale(source)
  const updates = '\t\tupdates: {\n'
  const status = '\t\t\tstatus: () => electron.ipcRenderer.invoke(DESKTOP_IPC.updatesStatus),'
  if (source.includes(updates + status)) return source
  const channels = `${updates}\t\t\tchannels: {\n`
  const start = source.indexOf(channels)
  const end = source.indexOf(status, start)
  if (start < 0 || end < 0) throw new Error('Official Desktop native update channel seam changed')
  // The unsigned product uses manual downloads and has no selectable update feed.
  return replacePackageSeam(source, source.slice(start, end), updates)
}

export function prepareEbaoNativeShell(desktop) {
  copyFileSync(new URL(`./${RELEASE_CHECK_FILE}`, import.meta.url), join(desktop, 'lib', RELEASE_CHECK_FILE))
  for (const [name, transform] of [
    ['main.js', brandNativeMain],
    ['preload-app.cjs', brandNativeAppPreload],
    ['preload-welcome.cjs', brandNativeLocale],
  ]) {
    const path = join(desktop, 'lib', name)
    const original = readFileSync(path, 'utf8')
    const branded = transform(original)
    if (branded !== original) writeFileSync(path, branded, 'utf8')
  }
}
