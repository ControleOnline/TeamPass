// Minimal chrome.i18n for Node tests: reads _locales/<lang>/messages.json and applies
// named placeholders ($NAME$ -> content "$n") the way Chrome does. Loaded with --import.
import { readFileSync } from 'node:fs'

export function loadMessages(lang) {
  return JSON.parse(readFileSync(new URL(`../_locales/${lang}/messages.json`, import.meta.url), 'utf8'))
}

export function makeGetMessage(messages) {
  return (key, substitutions = []) => {
    const entry = messages[key]
    if (!entry) return ''
    const subs = Array.isArray(substitutions) ? substitutions : [substitutions]
    const placeholders = entry.placeholders ?? {}
    return entry.message
      .replace(/\$([A-Za-z0-9_]+)\$/g, (m, name) => placeholders[name.toLowerCase()]?.content ?? m)
      .replace(/\$(\d)/g, (_, n) => subs[Number(n) - 1] ?? '')
  }
}

const lang = process.env.EXTENSION_TEST_LOCALE || 'pt_BR'
globalThis.chrome = {
  ...(globalThis.chrome ?? {}),
  i18n: { getMessage: makeGetMessage(loadMessages(lang)), getUILanguage: () => lang.replace('_', '-') }
}
