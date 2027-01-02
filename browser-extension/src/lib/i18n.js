// UI text comes only from _locales/<lang>/messages.json through chrome.i18n.
// Pages mark translatable nodes with data-i18n (text), data-i18n-title and
// data-i18n-placeholder; scripts call t(key, ...substitutions).

/** Translated message for key; falls back to the key so a missing entry is visible, not blank. */
export function t(key, ...substitutions) {
  const subs = substitutions.map((s) => String(s ?? ''))
  const text = globalThis.chrome?.i18n?.getMessage?.(key, subs)
  return text || key
}

const ATTRIBUTES = [
  ['data-i18n-title', 'title'],
  ['data-i18n-placeholder', 'placeholder']
]

/** Fills every marked node of the page with its translation and sets <html lang>. */
export function localizePage(root = document) {
  for (const node of root.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n)
  for (const [data, attr] of ATTRIBUTES) {
    for (const node of root.querySelectorAll(`[${data}]`)) node.setAttribute(attr, t(node.getAttribute(data)))
  }
  const lang = globalThis.chrome?.i18n?.getUILanguage?.()
  if (lang && root.documentElement) root.documentElement.lang = lang
}
