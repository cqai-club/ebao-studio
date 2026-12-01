import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { onTestFinished, test } from 'vitest'
import { composeEntries, initProfile, loadProfileDirectory, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { composeAccountPatch } from '../../../scripts/prepare-cqai-account.mjs'
import { installPackagedAccount } from '../../../scripts/prepare-ebao-package.mjs'

const upstream = fileURLToPath(new URL('../../../deepseek-harness/', import.meta.url))

test('the real official Include composer activates only CQAI while disabling the original account provider', () => {
  const require = createRequire(join(upstream, 'node_modules', '.pnpm', 'cqai-composition-test.cjs'))
  const { applyEntryPatches, entryListSchema } = require('@deepseek-ai/cordis-plugin-include')
  const yaml = require('js-yaml')
  const base = yaml.load(readFileSync(join(upstream, 'packages', 'bundle', 'base', 'cordis.patch.yml'), 'utf8'), { schema: entryListSchema })
  const warnings = []
  const warn = (...args) => warnings.push(args)
  const officialEntries = applyEntryPatches([], base, warn)
  const composed = applyEntryPatches(officialEntries, composeAccountPatch({
    issuer: 'https://auth.cqaiclub.asia/oidc', clientId: 'public-native-client', clubPortalUrl: 'https://cqaiclub.asia',
  }), warn)
  const flatten = entries => entries.flatMap(entry => [entry, ...(entry.group && Array.isArray(entry.config) ? flatten(entry.config) : [])])
  const entries = flatten(composed)
  assert.deepEqual(warnings, [])
  const original = entries.find(entry => entry.id === 'deepseek-account')
  assert.equal(original.name, '@deepseek-ai/dsh-deepseek-account')
  assert.equal(original.disabled, true)
  const accountProviders = entries.filter(entry => ['@deepseek-ai/dsh-deepseek-account', '@cqaiclub/desktop-account'].includes(entry.name) && entry.disabled !== true)
  assert.deepEqual(accountProviders.map(entry => ({ id: entry.id, name: entry.name })), [{ id: 'cqai-desktop-account', name: '@cqaiclub/desktop-account' }])
  assert.equal(accountProviders[0].config.issuer, 'https://auth.cqaiclub.asia/oidc')
  assert.equal(entries.find(entry => entry.id === 'cqaiclub-dsn-account').disabled === true, false)
  assert.equal(entries.find(entry => entry.id === 'llm-deepseek-account').disabled, true)
})

test('packaged account defaults let the Desktop Profile override model choices while retaining CQAI sign-in', () => {
  const home = mkdtempSync(join(tmpdir(), 'ebao-account-composition-'))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const runtime = join(home, 'runtime')
  const modules = join(runtime, 'node_modules')
  const cli = join(modules, '@deepseek-ai', 'dsh')
  const web = join(modules, '@deepseek-ai', 'dsh-web-app')
  const account = join(home, 'account')
  const adapter = join(home, 'adapter')
  function writeManifest(directory, manifest) {
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ version: '1.0.0', ...manifest }))
  }
  const webName = '@deepseek-ai/dsh-web-app'
  const accountName = '@cqaiclub/dsn-account'
  const adapterName = '@cqaiclub/desktop-account'
  writeManifest(cli, { name: '@deepseek-ai/dsh', dependencies: { [webName]: '1.0.0' } })
  writeManifest(web, { name: webName, dsh: { bundle: { patch: './cordis.patch.yml' } } })
  writeManifest(account, { name: accountName })
  writeManifest(adapter, { name: adapterName, dsh: { bundle: { patch: './cordis.patch.yml' } } })
  writeFileSync(join(web, 'cordis.patch.yml'), '[]\n')
  const login = {
    issuer: 'https://auth.example.test/oidc', clientId: 'public-native-client',
    resource: 'https://account.example.test', clubPortalUrl: 'https://club.example.test',
  }
  writeFileSync(join(adapter, 'cordis.patch.yml'), JSON.stringify(composeAccountPatch(login)))
  installPackagedAccount(runtime, { account, adapter })

  const dir = join(home, 'profiles', 'desktop')
  initProfile(dir, [webName])
  const context = {
    name: 'desktop', dir, home, cwd: home, installAnchor: join(cli, 'package.json'),
    patchPath: join(dir, 'cordis.patch.yml'), startedBundles: [webName], overlays: [],
  }
  function readEntries() {
    const profile = loadProfileDirectory('dsh', dir, context.installAnchor)
    assert.deepEqual(profile.skippedBundles, [])
    return composeEntries([readProfilePatches('dsh', context, profile)])
  }
  const original = readEntries()
  const provider = original.find(row => row.id === 'cqaiclub-dsn-account')
  assert.equal(provider.name, accountName)
  assert.equal(provider.config.clientId, login.clientId)
  assert.equal(provider.config.desktopProductName, 'e宝工坊')
  assert.ok(provider.config.scopes.includes('offline_access'))
  const presentation = original.find(row => row.id === 'cqai-desktop-account')
  assert.equal(presentation.config.issuer, login.issuer)

  // DSH Settings writes the complete raw config when it changes a volatile field.
  const categoryDefaultModels = { audio: 'chosen-audio', image: 'chosen-image' }
  writeFileSync(context.patchPath, JSON.stringify([
    { id: provider.id, name: provider.name, config: { ...provider.config, categoryDefaultModels } },
  ]))
  const reopened = readEntries()
  assert.deepEqual(reopened.find(row => row.id === provider.id).config, { ...provider.config, categoryDefaultModels })
  assert.deepEqual(reopened.find(row => row.id === presentation.id), presentation)
})
