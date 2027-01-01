// Options page: server address (HTTPS, host permission for that origin only), login mode,
// idle timeout, company names and destination rules. Nothing secret is stored.

import { el, send, showMessage } from '../lib/ui.js'
import { normalizeBaseUrl } from '../lib/url.js'
import { defaultSettings, sanitizeSettings } from '../lib/settings.js'
import { sharedRoots } from '../lib/folders.js'
import { normalizeRule, destinationLabel, PERSONAL, companyDestination } from '../lib/destination.js'

const $ = (id) => document.getElementById(id)
const message = $('message')
let settings = defaultSettings()
let roots = []

async function load() {
  settings = sanitizeSettings({ ...defaultSettings(), ...(await chrome.storage.local.get(null)) })
  $('base-url').value = settings.baseUrl
  $('auth-mode').value = settings.authMode
  $('idle-minutes').value = settings.idleMinutes
  renderRules()
  renderDestinations()
}

async function save(patch) {
  settings = sanitizeSettings({ ...settings, ...patch })
  // Write only the keys changed here, so a login saved meanwhile by the worker stays.
  await chrome.storage.local.set(Object.fromEntries(Object.keys(patch).map((k) => [k, settings[k]])))
}

function companyNames() {
  const names = new Set(Object.values(settings.companies))
  for (const r of roots) if (!settings.companies[r.id]) names.add(r.title)
  for (const rule of settings.rules) if (rule.destination.startsWith('company:')) names.add(rule.destination.slice(8))
  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b))
}

function renderDestinations() {
  const select = $('rule-destination')
  select.replaceChildren(
    el('option', { value: PERSONAL, text: 'Pessoal' }),
    ...companyNames().map((n) => el('option', { value: companyDestination(n), text: `Empresa: ${n}` })),
    el('option', { value: '__new', text: 'Outra empresa…' })
  )
}

function renderRules() {
  const body = $('rules').querySelector('tbody')
  const labels = { email: 'E-mail exato', domain: 'Domínio do e-mail', site: 'Site' }
  body.replaceChildren(...settings.rules.map((rule, index) => el('tr', {},
    el('td', { text: labels[rule.type] ?? rule.type }),
    el('td', { text: rule.match }),
    el('td', { text: destinationLabel(rule.destination) }),
    el('td', {}, el('button', {
      text: 'Remover',
      onclick: async () => {
        await save({ rules: settings.rules.filter((_, i) => i !== index) })
        renderRules()
      }
    }))
  )))
}

$('server-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  let normalized
  try {
    normalized = normalizeBaseUrl($('base-url').value)
  } catch (err) {
    return showMessage(message, err.message, 'error')
  }
  const previous = settings.baseUrl ? (() => { try { return normalizeBaseUrl(settings.baseUrl) } catch { return null } })() : null
  // Must run in the click handler: Chrome only shows the prompt on a user gesture.
  const granted = await chrome.permissions.request({ origins: [normalized.permissionPattern] })
  if (!granted) return showMessage(message, 'Sem a permissão a extensão não consegue falar com o TeamPass.', 'error')
  if (previous && previous.permissionPattern !== normalized.permissionPattern) {
    await chrome.permissions.remove({ origins: [previous.permissionPattern] }).catch(() => {})
    await send('logout').catch(() => {})
  }
  await save({ baseUrl: normalized.base, authMode: $('auth-mode').value, idleMinutes: $('idle-minutes').value })
  $('base-url').value = settings.baseUrl
  $('idle-minutes').value = settings.idleMinutes
  showMessage(message, 'Salvo. Agora entre pelo ícone da extensão.', 'ok')
})

$('load-folders').addEventListener('click', async () => {
  try {
    const { folders } = await send('rootFolders')
    roots = sharedRoots(folders)
    const body = $('companies').querySelector('tbody')
    body.replaceChildren(...roots.map((r) => el('tr', {},
      el('td', { text: r.title }),
      el('td', {}, el('input', { 'data-folder': r.id, value: settings.companies[r.id] ?? '', placeholder: r.title }))
    )))
    $('companies').hidden = roots.length === 0
    $('save-companies').hidden = roots.length === 0
    if (!roots.length) showMessage(message, 'Nenhuma pasta compartilhada acessível.', 'info')
    renderDestinations()
  } catch (err) {
    showMessage(message, err.loggedOut ? 'Entre pelo ícone da extensão primeiro.' : err.message, 'error')
  }
})

$('save-companies').addEventListener('click', async () => {
  const companies = {}
  for (const input of document.querySelectorAll('[data-folder]')) {
    if (input.value.trim()) companies[input.dataset.folder] = input.value.trim()
  }
  await save({ companies })
  renderDestinations()
  showMessage(message, 'Empresas salvas.', 'ok')
})

$('add-rule').addEventListener('click', async () => {
  let destination = $('rule-destination').value
  if (destination === '__new') {
    const name = prompt('Nome da empresa')
    if (!name || !name.trim()) return
    destination = companyDestination(name)
  }
  try {
    const rule = normalizeRule({ type: $('rule-type').value, match: $('rule-match').value, destination })
    const rules = settings.rules.filter((r) => !(r.type === rule.type && r.match === rule.match))
    await save({ rules: [...rules, rule] })
    $('rule-match').value = ''
    renderRules()
    renderDestinations()
  } catch (err) {
    showMessage(message, err.message, 'error')
  }
})

load()
