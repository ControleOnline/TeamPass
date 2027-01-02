// Guards for the QA rules "terms via translation" and "colors via theme variables".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadMessages, makeGetMessage } from './chrome-i18n-stub.js'
import { t } from '../src/lib/i18n.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC = join(ROOT, 'src')
const LOCALES = readdirSync(join(ROOT, '_locales'))

function files(dir, ext) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path, ext)
    return path.endsWith(ext) ? [path] : []
  })
}
const read = (path) => readFileSync(path, 'utf8')

function usedKeys() {
  const keys = new Map()
  for (const f of files(SRC, '.js')) {
    for (const m of read(f).matchAll(/\bt\(\s*'([A-Za-z0-9_]+)'/g)) keys.set(m[1], relative(ROOT, f))
    for (const m of read(f).matchAll(/'((?:apiErr|addRemember)[A-Za-z0-9_]+)'/g)) keys.set(m[1], relative(ROOT, f))
  }
  for (const f of files(SRC, '.html')) {
    for (const m of read(f).matchAll(/data-i18n(?:-title|-placeholder)?="([^"]+)"/g)) keys.set(m[1], relative(ROOT, f))
  }
  for (const m of read(join(ROOT, 'manifest.json')).matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) keys.set(m[1], 'manifest.json')
  return keys
}

test('pt_BR and en exist with the same keys and placeholders', () => {
  assert.deepEqual([...LOCALES].sort(), ['en', 'pt_BR'])
  const pt = loadMessages('pt_BR')
  const en = loadMessages('en')
  assert.deepEqual(Object.keys(en).sort(), Object.keys(pt).sort())
  for (const key of Object.keys(pt)) {
    assert.deepEqual(Object.keys(en[key].placeholders ?? {}), Object.keys(pt[key].placeholders ?? {}), key)
    assert.ok(pt[key].message && en[key].message, `empty message ${key}`)
  }
})

test('every key used by the code, pages and manifest is translated', () => {
  const keys = usedKeys()
  assert.ok(keys.size > 100)
  for (const lang of LOCALES) {
    const messages = loadMessages(lang)
    for (const [key, where] of keys) assert.ok(messages[key], `${lang} lacks "${key}" (${where})`)
  }
})

test('manifest uses __MSG_ for its texts and declares default_locale', () => {
  const manifest = JSON.parse(read(join(ROOT, 'manifest.json')))
  assert.equal(manifest.default_locale, 'en')
  assert.match(manifest.name, /^__MSG_\w+__$/)
  assert.match(manifest.description, /^__MSG_\w+__$/)
  assert.match(manifest.action.default_title, /^__MSG_\w+__$/)
})

test('pages have no text outside data-i18n nodes (brand, symbols and option values aside)', () => {
  const allowed = new Set(['TeamPass', 'SHA-1', 'SHA-256', 'SHA-512', '6', '8', '&#8635;', '&#9881;'])
  for (const f of files(SRC, '.html')) {
    const html = read(f).replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
    for (const m of html.matchAll(/>([^<]+)</g)) {
      const text = m[1].trim()
      if (text && !allowed.has(text)) assert.fail(`${relative(ROOT, f)}: hardcoded text "${text}"`)
    }
    for (const m of html.matchAll(/(?<![\w-])(title|placeholder)="([^"]*)"/g)) {
      if (!/^https:\/\//.test(m[2])) assert.fail(`${relative(ROOT, f)}: hardcoded ${m[1]} "${m[2]}"`)
    }
  }
})

test('scripts have no hardcoded accented (Portuguese) text', () => {
  for (const f of files(SRC, '.js')) {
    const code = read(f).split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n')
    const hit = code.match(/(['`])[^'`\n]*[À-ÿ][^'`\n]*\1/)
    assert.equal(hit, null, `${relative(ROOT, f)}: ${hit?.[0]}`)
  }
})

test('colors only as theme variables, each with a dark value', () => {
  const sources = [
    ...files(SRC, '.css').map((f) => [f, read(f)]),
    ...files(SRC, '.html').map((f) => [f, (read(f).match(/<style>[\s\S]*?<\/style>/g) ?? []).join('\n')])
  ]
  const color = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|(?<![\w-])(white|black)(?![\w-])/
  for (const [f, css] of sources) {
    for (const line of css.split('\n')) {
      if (color.test(line) && !/^\s*--[\w-]+\s*:/.test(line)) assert.fail(`${relative(ROOT, f)}: hardcoded color in "${line.trim()}"`)
    }
  }
  const [light, dark] = read(join(SRC, 'styles.css')).split('@media (prefers-color-scheme: dark)')
  const names = (block) => new Set([...block.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
  assert.ok(dark, 'dark theme block missing')
  assert.deepEqual([...names(dark)].sort(), [...names(light)].sort())
  for (const [, css] of sources) {
    for (const m of css.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(names(light).has(m[1]), `undefined token ${m[1]}`)
  }
})

test('t() substitutes placeholders and falls back to the key', () => {
  assert.equal(t('popupCodeCopied', 'GitHub'), 'Código de GitHub copiado.')
  assert.equal(t('popupConfirmFill', 'a.com', 'b.com'), 'Este item é de a.com, mas a aba está em b.com. Preencher mesmo assim?')
  assert.equal(t('missingKeyForTest'), 'missingKeyForTest')
  const en = makeGetMessage(loadMessages('en'))
  assert.equal(en('popupCodeCopied', ['GitHub']), 'Code for GitHub copied.')
})

// QA smoke (#3): `#main { display: flex }` beat the [hidden] attribute, so setup/login showed with the list.
test('the hidden attribute wins over display rules on every page', () => {
  assert.match(read(join(SRC, 'styles.css')), /\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/)
  for (const f of files(SRC, '.html')) {
    const first = read(f).match(/<link rel="stylesheet" href="([^"]+)"/)
    assert.ok(first && first[1].endsWith('styles.css'), `${relative(ROOT, f)} must load styles.css first`)
  }
})

// Design/UX (#3): explanations sit behind a "?" help toggle, never as paragraphs in the page body.
test('section explanations only inside the help toggle; rules have an empty state', () => {
  const hints = ['optionsServerHint', 'optionsCompaniesHint', 'optionsRulesHint', 'addIntro']
  const pages = files(SRC, '.html').map(read).join('\n')
  for (const key of hints) {
    const uses = [...pages.matchAll(new RegExp(`<[^>]*data-i18n="${key}"`, 'g'))]
    assert.equal(uses.length, 1, key)
    assert.match(pages, new RegExp(`<details class="help"><summary[^>]*></summary><p class="muted" data-i18n="${key}"></p></details>`), key)
  }
  assert.match(read(join(SRC, 'options/options.html')), /id="rules-empty"[^>]*data-i18n="optionsRulesEmpty"/)
})
