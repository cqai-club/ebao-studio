/** Apply the e宝 presentation to generated official Desktop browser bundles. */
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { Script } from 'node:vm'

const LOCALES = ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
const PRODUCT_NAME = 'e宝工坊'
const PRODUCT_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const RENDERER_PACKAGES = {
  accountClient: 'ui-settings-account',
  chatClient: 'ui-chat',
  generalClient: 'ui-settings-general',
  layoutClient: 'ui-layout',
  modelsClient: 'ui-settings-models',
  officeClient: 'ui-sidebar-documentpreview',
  pluginManagerClient: 'ui-plugin-manager',
  shortcutsClient: 'ui-shortcuts',
  webSearchClient: 'ui-settings-web-search',
}

export function ebaoAccountWorkspaceClients(official) {
  return {
    ...Object.fromEntries(Object.entries(RENDERER_PACKAGES)
      .map(([key, name]) => [key, join(official, 'packages', 'client', name, 'lib', 'client.js')])),
    frontend: join(official, 'apps', 'web', 'dist'),
  }
}

export function ebaoAccountPackagedClients(nodeModules) {
  const packages = join(nodeModules, '@deepseek-ai')
  return {
    ...Object.fromEntries(Object.entries(RENDERER_PACKAGES)
      .map(([key, name]) => [key, join(packages, `dsh-client-${name}`, 'lib', 'client.js')])),
    frontend: join(packages, 'dsh-web-frontend', 'dist'),
  }
}

// These functions run inside the generated client. Keep dependencies explicit.
function rebrandAccountText(dictionary) {
  const branded = Object.fromEntries(Object.entries(dictionary)
    .map(([key, value]) => [key, value.replace(/DeepSeek(?: Harness)?( (?=账号))?/g, 'e宝工坊')]))
  return { ...branded, settingsSignedOutDescription: branded.signInDescription }
}

function rebrandChatAccountErrors(dictionary, signInMessage) {
  const signedOut = 'message.failure.accountSignedOut'
  const signInRequired = 'message.failure.accountSignInRequired'
  return {
    ...dictionary,
    [signedOut]: dictionary[signedOut].replace('DeepSeek 登录', 'e宝工坊账号').replace('DeepSeek', 'e宝工坊'),
    [signInRequired]: signInMessage,
  }
}

const CHAT_SIGN_IN_COPY = {
  en: 'Sign in to your e宝工坊 account and try again.',
  zh: '请先登录 e宝工坊账号，再重试。',
  ja: 'e宝工坊のアカウントにログインしてから、もう一度お試しください。',
  es: 'Inicia sesión en tu cuenta de e宝工坊 y vuelve a intentarlo.',
  fr: 'Connectez-vous à votre compte e宝工坊, puis réessayez.',
  de: 'Melden Sie sich bei Ihrem e宝工坊-Konto an und versuchen Sie es erneut.',
  ru: 'Войдите в свой аккаунт e宝工坊 и повторите попытку.',
  pt: 'Entre na sua conta do e宝工坊 e tente novamente.',
}

function openEbaoAccountPage(links, page, onClose, refresh) {
  const url = new URL(page === 'usage' ? links?.usageUrl : links?.topUpUrl)
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Invalid e宝 account page')
  }
  window.open(url.href, '_blank', 'noopener,noreferrer')
  const controller = new AbortController()
  if (page === 'top-up') {
    window.addEventListener('focus', refresh, { once: true, signal: controller.signal })
    window.setTimeout(() => controller.abort(), 300_000)
  }
  queueMicrotask(() => {
    if (!controller.signal.aborted) onClose('returned')
  })
  return () => controller.abort()
}

const SEARCH_BILLING_COPY = {
  en: ['Uses the configured DeepSeek API key.', 'Account billing unavailable', 'Select DeepSeek API key to use this service.', 'Uses this API key ({ref}), shared with Models by default.'],
  zh: ['使用已配置的 DeepSeek API Key。', '账号计费不可用', '请选用 DeepSeek API Key。', '使用此 API Key（{ref}），默认与「模型」页共用。'],
  ja: ['設定済みの DeepSeek API キーを使用します。', 'アカウント課金は利用できません', 'DeepSeek API キーを選択してください。', 'この API キー（{ref}）は、既定で「モデル」と共有されます。'],
  es: ['Usa la clave de API de DeepSeek configurada.', 'Facturación por cuenta no disponible', 'Selecciona la clave de API de DeepSeek.', 'Usa esta clave de API ({ref}), compartida con Modelos de forma predeterminada.'],
  fr: ['Utilise la clé API DeepSeek configurée.', 'Facturation par compte indisponible', 'Sélectionnez la clé API DeepSeek.', 'Utilise cette clé API ({ref}), partagée par défaut avec Modèles.'],
  de: ['Verwendet den konfigurierten DeepSeek-API-Schlüssel.', 'Kontoabrechnung nicht verfügbar', 'Wählen Sie den DeepSeek-API-Schlüssel.', 'Dieser API-Schlüssel ({ref}) wird standardmäßig mit „Modelle“ geteilt.'],
  ru: ['Использует настроенный ключ API DeepSeek.', 'Оплата через аккаунт недоступна', 'Выберите ключ API DeepSeek.', 'Использует этот ключ API ({ref}), по умолчанию общий с разделом «Модели».'],
  pt: ['Usa a chave de API da DeepSeek configurada.', 'Cobrança pela conta indisponível', 'Selecione a chave de API da DeepSeek.', 'Usa esta chave de API ({ref}), compartilhada com Modelos por padrão.'],
}

const WEB_PREVIEW_COPY = {
  en: 'The e宝工坊 web workspace is in preview. Advanced features for developers are available in Settings.',
  zh: 'e宝工坊网页工作台目前处于预览阶段。开发者可在设置中开启进阶功能。',
  ja: 'e宝工坊のウェブワークスペースはプレビュー版です。開発者向けの高度な機能は設定で有効にできます。',
  es: 'El espacio de trabajo web de e宝工坊 está en versión preliminar. Las funciones avanzadas para desarrolladores están disponibles en Configuración.',
  fr: 'L’espace de travail web de e宝工坊 est en préversion. Les fonctionnalités avancées pour les développeurs sont disponibles dans les paramètres.',
  de: 'Der Web-Arbeitsbereich von e宝工坊 befindet sich in der Vorschau. Erweiterte Entwicklerfunktionen sind in den Einstellungen verfügbar.',
  ru: 'Веб-пространство e宝工坊 доступно в предварительной версии. Расширенные возможности для разработчиков можно включить в настройках.',
  pt: 'O espaço de trabalho web do e宝工坊 está em versão prévia. Os recursos avançados para desenvolvedores estão disponíveis nas configurações.',
}

const RUNTIME_NAMES = {
  en: 'plugin runtime', zh: '插件运行时', ja: 'プラグインランタイム', es: 'entorno de ejecución de complementos',
  fr: 'moteur d’exécution des plugins', de: 'Plugin-Laufzeit', ru: 'среда выполнения плагинов', pt: 'ambiente de execução dos plug-ins',
}

const PLUGIN_APPLICATION_COPY = [
  'restartNotice', 'restartReasonPackageMoved', 'restartReasonHostModule', 'restartReasonModuleComparison',
  'installGuideSafety', 'installProblemShipped', 'installBundledTitle', 'updateLostDetail', 'installDoneRestart',
  'reasonUnsupportedPlatform', 'versionsBlocked',
]
const PLUGIN_RUNTIME_COPY = [
  'installUpgradeNotice', 'sourceTargetSpec', 'sourceTargetVersion', 'versionsBlockedDetail',
  'reasonIncompatibleVersion', 'reasonIncompatibleVersionUnnamed', 'reasonIncompatibleInstall', 'reasonIncompatibleInstalled',
]

function replaceDictionaryText(dictionary, keys, match, replacement) {
  return { ...dictionary, ...Object.fromEntries(keys.map(key => [key, dictionary[key].replace(match, replacement)])) }
}

function patchOnce(source, anchor, replacement, feature) {
  const index = source.indexOf(anchor)
  if (index < 0 || source.indexOf(anchor, index + anchor.length) >= 0) {
    throw new Error(`Expected one generated ${feature} anchor in the pinned Desktop build`)
  }
  return source.replace(anchor, () => replacement)
}

function patchDictionaries(source, anchor, dictionary, feature) {
  const dictionaries = LOCALES.map(locale => `${locale}:${dictionary(locale)}`).join(',')
  return patchOnce(source, anchor, anchor.replace(/\{[^}]+\}/u, () => `{${dictionaries}}`), feature)
}

function patchAccount(source) {
  source = patchDictionaries(source, 'ctx.locale.register(`settings.account`,{en,zh,ja,es,fr,de,ru,pt})',
    locale => `(${rebrandAccountText})(${locale})`, 'account dictionaries')
  source = patchOnce(source, 'const nativePlatform=globalThis.dshPlatform;', 'const nativePlatform=void 0;', 'native Platform bridge')
  source = patchOnce(source,
    'const platformPageOpener=reRead=>(page,onClose)=>platformPages.open(page,reason=>{onClose(reason);if(reason===`returned`&&page===`top-up`)refreshAfterReturn(refreshing,reRead)});',
    `const openEbaoAccountPage=${openEbaoAccountPage};const platformPageOpener=reRead=>(page,onClose)=>openEbaoAccountPage(snapshot.view?.links,page,onClose,()=>refreshAfterReturn(refreshing,reRead));`,
    'account page opener')
  // Account settings and the quota prompt share refreshAccount. Desktop onboarding refreshes balance only.
  const accountOpener = '...nativePlatform===void 0?{}:{openPlatformPage:platformPageOpener(refreshAccount)}'
  if (source.split(accountOpener).length !== 3) throw new Error('Expected account settings and quota page openers')
  source = source.replaceAll(accountOpener, 'openPlatformPage:platformPageOpener(refreshAccount)')
  return patchOnce(source, '...nativePlatform===void 0?{}:{openPlatformPage:platformPageOpener(refresh)}',
    'openPlatformPage:platformPageOpener(refresh)', 'onboarding page opener')
}

function patchAccountSection(source) {
  source = patchOnce(source,
    'ctx.provide(`accountUi`,{getSnapshot:()=>snapshot,clientMetadata:client});',
    'ctx.provide(`accountUi`,{getSnapshot:()=>snapshot,clientMetadata:client,startSignIn:()=>operations.start()});',
    'account sign-in action')
  // Keep the stock sidebar and login dialog while the owned plugin renders the account section.
  return patchOnce(source,
    'ctx.remoteAccess.whenAccess(`account/watch`,()=>ctx.slots.inject(`settings.section`,()=>{let unregister;const update=()=>{if(snapshot.view?.status===`credential-stored`)unregister??=ctx.slots.register({name:`settings.section`,id:`account`,order:-10,label:()=>t(`nav`),locale:`settings.account`,inject:()=>operations},AccountSection);else{unregister?.();unregister=void 0}};listeners.add(update);update();return()=>{listeners.delete(update);unregister?.()}}))',
    'void 0',
    'account section registration')
}

function patchModels(source) {
  // The old account provider is disabled in the Profile. Retain its display label if
  // an external provider happens to expose an identically named route.
  return patchOnce(source,
    'rows:snapshot.rows.map(row=>row.entry.provider===`deepseek-account`?{...row,entry:{...row.entry,displayName:t(`deepSeekAccount`)}}:row)',
    'rows:snapshot.rows.map(row=>row.entry.provider===`cqaiclub`?{...row,entry:{...row.entry,displayName:`e宝工坊`}}:row)',
    'models account label')
}

function patchChat(source) {
  return patchDictionaries(source, 'ctx.locale.register(NS,{zh,en,ja,es,fr,de,ru,pt}),`ui-chat: dictionaries`',
    locale => `(${rebrandChatAccountErrors})(${locale},${JSON.stringify(CHAT_SIGN_IN_COPY[locale])})`,
    'chat account error dictionaries')
}

function patchLayout(source) {
  return patchOnce(source, 'const productTitle={}.DSH_CLIENT_TITLE??t(`brand.localBuild`);',
    'const productTitle=`e宝工坊`;', 'workspace window title')
}

function patchGeneral(source) {
  const version = source.match(/t\(`general\.currentVersion`,\{version:`[^`]+`\}\)/u)?.[0]
  if (version === undefined) throw new Error('Expected a generated current version row in the pinned Desktop build')
  return patchOnce(source, version, `t(\`general.currentVersion\`,{version:${JSON.stringify(`${PRODUCT_NAME} ${PRODUCT_VERSION}`)}})`,
    'current product version')
}

function patchModelPreview(source) {
  return patchDictionaries(source, 'ctx.locale.register(NS,{zh,en,ja,es,fr,de,ru,pt}),`ui-settings-models: copy dictionaries`',
    locale => `{...${locale},welcomeBody:${JSON.stringify(WEB_PREVIEW_COPY[locale])}}`, 'model preview dictionaries')
}

function patchOffice(source) {
  const dictionaries = '{zh:zh$1,en:en$1,ja:ja$1,es:es$1,fr:fr$1,de:de$1,ru:ru$1,pt:pt$1}'
  return patchDictionaries(source, `ctx.locale.register(\`sidebarOffice\`,${dictionaries})`,
    locale => `(${replaceDictionaryText})(${locale}$1,["unavailable"],/DeepSeek Harness/g,${JSON.stringify(PRODUCT_NAME)})`,
    'Office preview dictionaries')
}

function patchPluginManager(source) {
  return patchDictionaries(source, 'ctx.locale.register(NS,{zh,en,ja,es,fr,de,ru,pt}),`ui-plugin-manager: dictionaries`',
    locale => {
      const productCopy = `(${replaceDictionaryText})(${locale},${JSON.stringify(PLUGIN_APPLICATION_COPY)},/DeepSeek Harness|DSH/g,${JSON.stringify(PRODUCT_NAME)})`
      return `(${replaceDictionaryText})(${productCopy},${JSON.stringify(PLUGIN_RUNTIME_COPY)},/DSH/g,${JSON.stringify(RUNTIME_NAMES[locale])})`
    },
    'plugin manager dictionaries')
}

function patchShortcuts(source) {
  return patchDictionaries(source, 'ctx.locale.register(`shortcuts`,{zh,en,ja,es,fr,de,ru,pt}),`shortcuts: dictionaries`',
    locale => `(${replaceDictionaryText})(${locale},["future","desktop-reload"],/Harness|el arnés|le harnais|chicote/g,${JSON.stringify(PRODUCT_NAME)})`,
    'shortcuts dictionaries')
}

function patchWebSearch(source) {
  source = patchDictionaries(source, 'ctx.locale.register(NS,{zh,en,ja,es,fr,de,ru,pt}),`ui-settings-web-search: dictionaries`',
    locale => {
      const [billingAutoHint, billingAccount, billingAccountHint, legacyKeyHint] = SEARCH_BILLING_COPY[locale]
      return `{...${locale},...${JSON.stringify({ billingAutoHint, billingAccount, billingAccountHint, legacyKeyHint })}}`
    }, 'web search dictionaries')
  source = patchOnce(source, 'const describe=section=>{const description=section.options.find(option=>option.id===section.selected)?.description;',
    'const describe=section=>{if(section.selected===PROVIDER_IDS.legacySearch)return t(`billingAutoHint`);const description=section.options.find(option=>option.id===section.selected)?.description;',
    'web search provider guidance')
  // Keep recognizing existing stored "account" values, while the menu only offers usable settings.
  return patchOnce(source, 'const BILLINGS=[`auto`,`account`,`api-key`];',
    'const BILLINGS=[`auto`,`api-key`];', 'web search billing choices')
}

const RENDERER_PATCHES = {
  accountClient: patchAccount, chatClient: patchChat, layoutClient: patchLayout,
  modelsClient: patchModels, webSearchClient: patchWebSearch,
}
const BRANDING_PATCHES = {
  generalClient: patchGeneral, modelsClient: patchModelPreview, officeClient: patchOffice,
  pluginManagerClient: patchPluginManager, shortcutsClient: patchShortcuts,
}
const MARKER = '/* eBao desktop account renderer */\n'
const ACCOUNT_SECTION_MARKER = '/* eBao desktop account section */\n'
const BRANDING_MARKER = '/* eBao desktop renderer branding */\n'

function frontendUpdates(directory) {
  const htmlPath = join(directory, 'index.html')
  const html = readFileSync(htmlPath, 'utf8')
  const entry = html.match(/<script type="module" crossorigin src="\.\/(assets\/index-[\w-]+\.js)"><\/script>/u)?.[1]
  if (entry === undefined) throw new Error('Expected the generated web entry in the pinned Desktop build')
  const productTitle = `<title>${PRODUCT_NAME}</title>`
  const appTitle = `name="apple-mobile-web-app-title" content="${PRODUCT_NAME}"`
  let brandedHtml = html.includes(productTitle) ? html : patchOnce(html, '<title>DSH Local Build</title>', productTitle, 'web document title')
  if (!brandedHtml.includes(appTitle)) {
    brandedHtml = patchOnce(brandedHtml, 'name="apple-mobile-web-app-title" content="DSH"', appTitle, 'web app title')
  }

  const scriptPath = join(directory, entry)
  const script = readFileSync(scriptPath, 'utf8')
  const wordmark = script.match(/this\.wordmark=[\w$]+\([\w$]+\.wordmark,"(?:HARNESS|e宝工坊)"\)/u)?.[0]
  if (wordmark === undefined) throw new Error('Expected the generated web boot wordmark in the pinned Desktop build')
  const brandedScript = patchOnce(script, wordmark, wordmark.replace('HARNESS', PRODUCT_NAME), 'boot wordmark')

  const manifestPath = join(directory, 'manifest.webmanifest')
  const manifestSource = readFileSync(manifestPath, 'utf8')
  const manifest = JSON.parse(manifestSource)
  const brandedManifest = manifest.name === PRODUCT_NAME && manifest.short_name === PRODUCT_NAME ? manifestSource
    : `${JSON.stringify({ ...manifest, name: PRODUCT_NAME, short_name: PRODUCT_NAME }, null, 2)}\n`

  return [
    { path: htmlPath, source: html, updated: brandedHtml },
    { path: scriptPath, source: script, updated: brandedScript },
    { path: manifestPath, source: manifestSource, updated: brandedManifest },
  ].filter(({ source, updated }) => source !== updated)
}

export function applyEbaoAccountRenderer(paths) {
  const updates = []
  for (const key of Object.keys(RENDERER_PACKAGES)) {
    const path = paths[key]
    if (typeof path !== 'string' || !isAbsolute(path) || !lstatSync(path).isFile()) {
      throw new Error(`Expected a generated Desktop browser bundle for ${key}`)
    }
    const source = readFileSync(path, 'utf8')
    let updated = source
    const patch = RENDERER_PATCHES[key]
    if (patch && !source.startsWith(MARKER) && !source.startsWith(ACCOUNT_SECTION_MARKER) && !source.startsWith(BRANDING_MARKER)) {
      updated = MARKER + patch(source)
    }
    if (key === 'accountClient' && !updated.startsWith(ACCOUNT_SECTION_MARKER)) {
      updated = ACCOUNT_SECTION_MARKER + patchAccountSection(updated)
    }
    const brand = BRANDING_PATCHES[key]
    if (brand && !updated.startsWith(BRANDING_MARKER)) updated = BRANDING_MARKER + brand(updated)
    if (updated === source) continue
    new Script(updated, { filename: path })
    updates.push({ path, updated })
  }
  updates.push(...frontendUpdates(paths.frontend))
  for (const { path, updated } of updates) {
    const temp = `${path}.ebao-${process.pid}`
    writeFileSync(temp, updated, { flag: 'wx', mode: lstatSync(path).mode & 0o777 })
    renameSync(temp, path)
  }
  return updates.length
}
