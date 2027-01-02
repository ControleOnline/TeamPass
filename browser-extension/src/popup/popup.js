// Popup: company selector, search, TOTP codes and login fill for the active tab.
// Codes are displayed here but fetched and cached by the service worker only.

import { el, send, showMessage } from '../lib/ui.js'
import { t, localizePage } from '../lib/i18n.js'
import { deserializeGroups, filterByGroup } from '../lib/folders.js'
import { searchItems } from '../lib/search.js'

const AUTO_CODES = 8

const $ = (id) => document.getElementById(id)
const message = $('message')

const state = {
  tab: null,
  groups: [],
  groupId: 'all',
  authenticators: [],
  siteItems: [],
  codes: new Map(), // itemId -> { code, expiresAt, period }
  pending: new Set()
}

function error(err) {
  if (err?.loggedOut) {
    showLogin()
  }
  showMessage(message, err?.message ?? String(err), 'error')
}

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab && /^https?:/.test(tab.url ?? '') ? tab : null
}

// ------------------------------------------------------------------ views

function show(view) {
  for (const id of ['setup', 'login', 'main']) $(id).hidden = id !== view
  const inMain = view === 'main'
  $('group').hidden = !inMain
  $('refresh').hidden = !inMain
}

let statusCache = null

function showLogin() {
  show('login')
  const s = statusCache
  if (!s) return
  $('login-server').textContent = s.baseUrl
  $('login-name').value = s.login ?? ''
  $('apikey-fields').hidden = s.authMode === 'token'
  $('token-fields').hidden = s.authMode !== 'token'
  ;(s.login ? $('login-password') : $('login-name')).focus()
  if (s.authMode === 'token') $('login-token').focus()
}

async function start() {
  state.tab = await currentTab()
  try {
    statusCache = await send('status')
  } catch (err) {
    error(err)
    return
  }
  if (!statusCache.configured) return show('setup')
  if (!statusCache.loggedIn) return showLogin()
  show('main')
  await load(false)
}

async function load(refresh) {
  try {
    const data = await send('listData', { tabUrl: state.tab?.url ?? '', refresh })
    state.groups = deserializeGroups(data.groups)
    state.groupId = data.lastGroup
    state.authenticators = data.authenticators
    state.siteItems = data.siteItems
    $('otp-fallback').hidden = data.otpListSupported
    $('tab-host').textContent = data.tabHost ? `(${data.tabHost})` : ''
    renderGroups()
    render()
  } catch (err) {
    error(err)
  }
}

function renderGroups() {
  const select = $('group')
  select.replaceChildren(...state.groups.map((g) => el('option', { value: g.id, text: g.name, selected: g.id === state.groupId })))
}

function currentGroup() {
  return state.groups.find((g) => g.id === state.groupId) ?? null
}

function visibleAuthenticators() {
  return searchItems(filterByGroup(state.authenticators, currentGroup()), $('search').value)
}

function render() {
  const group = currentGroup()
  const query = $('search').value

  const site = searchItems(filterByGroup(state.siteItems, group), query)
  $('site-section').hidden = site.length === 0
  $('site-list').replaceChildren(...site.map(renderSiteItem))

  const otp = visibleAuthenticators()
  $('otp-empty').hidden = otp.length > 0
  $('otp-list').replaceChildren(...otp.map(renderOtpItem))
  otp.slice(0, AUTO_CODES).forEach((item) => ensureCode(item.id))
  tick()
}

function subtitle(item) {
  return [item.login, item.url].filter(Boolean).join(' · ')
}

function renderSiteItem(item) {
  const li = el('li', { class: 'item match' },
    el('span', { class: 'name', text: item.label, title: item.label }),
    el('span', { class: 'sub', text: subtitle(item), title: subtitle(item) }),
    el('span', { class: 'actions' },
      el('button', { text: t('popupFillLogin'), onclick: () => doFill(li, item, 'login') }),
      Number(item.has_otp) === 1 ? el('button', { text: t('popupFill2fa'), onclick: () => doFill(li, item, 'otp') }) : null
    )
  )
  return li
}

function renderOtpItem(item) {
  const code = el('span', { class: 'code', 'data-code': item.id, text: '······' })
  const bar = el('div', { class: 'countdown', 'data-countdown': item.id }, el('span', { style: 'width:0%' }))
  const li = el('li', { class: `item${item.tabMatch > 0 ? ' match' : ''}` },
    el('span', { class: 'name', text: item.label, title: item.label }),
    el('span', { class: 'sub', text: subtitle(item), title: subtitle(item) }),
    el('span', {}, code),
    el('span', { class: 'actions' },
      el('button', { text: t('popupCopy'), onclick: () => copyCode(item) }),
      el('button', { text: t('actionFill'), onclick: () => doFill(li, item, 'otp') })
    ),
    bar
  )
  code.addEventListener('click', () => ensureCode(item.id, true))
  code.title = t('popupRevealCode')
  return li
}

// ------------------------------------------------------------------ codes

async function ensureCode(id, force = false) {
  const entry = state.codes.get(id)
  if (!force && entry && entry.expiresAt > Date.now()) return entry
  if (state.pending.has(id)) return null
  state.pending.add(id)
  try {
    const data = await send('getCode', { id })
    const next = { code: data.code, expiresAt: Date.now() + data.expiresIn * 1000, period: data.period || 30 }
    state.codes.set(id, next)
    tick()
    return next
  } catch (err) {
    error(err)
    return null
  } finally {
    state.pending.delete(id)
  }
}

function tick() {
  const now = Date.now()
  for (const node of document.querySelectorAll('[data-code]')) {
    const id = Number(node.dataset.code)
    const entry = state.codes.get(id)
    const bar = document.querySelector(`[data-countdown="${id}"]`)
    if (!entry) continue
    const left = Math.max(0, Math.ceil((entry.expiresAt - now) / 1000))
    node.textContent = left > 0 ? entry.code.replace(/^(\d{3,4})(\d{3,4})$/, '$1 $2') : '······'
    node.title = left > 0 ? t('popupSecondsLeft', left) : ''
    if (bar) {
      bar.firstChild.style.width = `${Math.min(100, (left / entry.period) * 100)}%`
      bar.classList.toggle('low', left <= 5)
    }
    if (left === 0) ensureCode(id)
  }
}

async function copyCode(item) {
  const entry = await ensureCode(item.id)
  if (!entry) return
  try {
    await navigator.clipboard.writeText(entry.code)
    showMessage(message, t('popupCodeCopied', item.label), 'ok')
  } catch {
    showMessage(message, t('popupCopyFailed'), 'error')
  }
}

// ------------------------------------------------------------------ fill

async function doFill(li, item, kind, force = false) {
  if (!state.tab) return showMessage(message, t('popupOpenLoginTab'), 'error')
  li.querySelector('.confirm')?.remove()
  try {
    const res = await send('fill', { tabId: state.tab.id, itemId: item.id, itemUrl: item.url, kind, force })
    if (res.needsConfirmation) {
      li.append(el('div', { class: 'confirm' },
        t('popupConfirmFill', item.url || t('popupOtherSite'), res.tabHost),
        el('br'),
        el('button', { text: t('actionFill'), onclick: () => doFill(li, item, kind, true) }),
        el('button', { text: t('actionCancel'), onclick: (e) => e.target.closest('.confirm').remove() })
      ))
      return
    }
    window.close()
  } catch (err) {
    error(err)
  }
}

// ------------------------------------------------------------------ events

$('login').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter
  if (button) button.disabled = true
  const payload = {
    login: $('login-name').value,
    password: $('login-password').value,
    apikey: $('login-apikey').value,
    token: $('login-token').value
  }
  // Clear the fields right away: the service worker keeps only the JWT.
  $('login-password').value = ''
  $('login-apikey').value = ''
  $('login-token').value = ''
  try {
    statusCache = await send('login', payload)
    showMessage(message, '')
    show('main')
    await load(true)
  } catch (err) {
    error(err)
  } finally {
    if (button) button.disabled = false
  }
})

$('group').addEventListener('change', () => {
  state.groupId = $('group').value
  send('setLastGroup', { groupId: state.groupId }).catch(() => {})
  render()
})
$('search').addEventListener('input', () => render())
$('refresh').addEventListener('click', () => load(true))
$('options').addEventListener('click', () => chrome.runtime.openOptionsPage())
$('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage())
$('logout').addEventListener('click', async () => {
  try {
    statusCache = await send('logout')
    state.codes.clear()
    showLogin()
  } catch (err) {
    error(err)
  }
})
$('add').addEventListener('click', () => {
  const url = new URL(chrome.runtime.getURL('src/add/add.html'))
  if (state.tab?.url) url.searchParams.set('site', new URL(state.tab.url).origin)
  chrome.tabs.create({ url: url.toString() })
  window.close()
})

localizePage()
setInterval(tick, 1000)
start()
