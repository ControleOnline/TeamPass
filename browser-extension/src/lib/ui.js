// Small helpers shared by the extension pages. No innerHTML with data: text only.

import { t } from './i18n.js'

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

/** Sends a message to the service worker; resolves with data or rejects with a readable Error. */
export async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, payload })
  if (!res) throw new Error(t('errNoResponse'))
  if (!res.ok) {
    const err = new Error(res.error || t('errUnexpected'))
    err.loggedOut = Boolean(res.loggedOut)
    err.status = res.status
    throw err
  }
  return res.data
}

export function showMessage(target, text, kind = 'info') {
  target.textContent = text
  target.className = `message ${kind}`
  target.hidden = !text
}
