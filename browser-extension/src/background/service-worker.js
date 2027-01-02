// Service worker: the only place that talks to TeamPass and the only place holding the
// JWT, passwords and TOTP codes — in memory, never in chrome.storage, never in logs.

import { TeamPassApi, ApiError } from '../lib/api.js'
import { normalizeBaseUrl } from '../lib/url.js'
import { hostFromUrl, registrableDomain, sortByTabMatch, canFillOn } from '../lib/domain.js'
import { buildGroups, serializeGroups, creatableFolders, ALL } from '../lib/folders.js'
import { jwtExpiryMs, sessionEndReason, codeIsFresh } from '../lib/session.js'
import { resolveDestination, normalizeRule, suggestRule } from '../lib/destination.js'
import { parseAuthenticatorInput } from '../lib/otpauth.js'
import { defaultSettings, sanitizeSettings } from '../lib/settings.js'
import { fillInPage } from './fill.js'
import { t } from '../lib/i18n.js'

const ALARM = 'tp-session'
const LIST_TTL_MS = 60_000

/** In-memory session. Lost when Chrome stops the worker or the browser closes. */
let session = null
let cache = emptyCache()
let keepAliveTimer = null

function emptyCache() {
  return { folders: null, otpItems: null, otpItemsAt: 0, otpSupported: true, codes: new Map() }
}

function wipe() {
  session = null
  cache = emptyCache()
  chrome.alarms.clear(ALARM)
  if (keepAliveTimer) clearInterval(keepAliveTimer)
  keepAliveTimer = null
}

// Chrome stops an idle worker after ~30 s and its memory (the session) with it. While a
// session exists, a cheap extension API call every 20 s keeps it running; the idle
// timeout below still ends the session.
function startKeepAlive() {
  chrome.alarms.create(ALARM, { periodInMinutes: 0.5 })
  if (!keepAliveTimer) keepAliveTimer = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000)
}

async function getSettings() {
  const stored = await chrome.storage.local.get(null)
  return sanitizeSettings({ ...defaultSettings(), ...stored })
}

async function saveSettings(patch) {
  const next = sanitizeSettings({ ...(await getSettings()), ...patch })
  await chrome.storage.local.set(next)
  return next
}

function api() {
  if (!session) throw new ApiError(401, t('errSignInFirst'), 'no_session')
  return new TeamPassApi(session.apiBase, { getToken: () => session?.jwt ?? null })
}

async function checkSession() {
  if (!session) return
  const { idleMinutes } = await getSettings()
  const reason = sessionEndReason(session, Date.now(), idleMinutes)
  if (reason) await endSession()
}

async function endSession() {
  const current = session
  wipe()
  if (current) {
    try {
      await new TeamPassApi(current.apiBase, { getToken: () => current.jwt }).logout()
    } catch {
      // best effort: the JWT expires on its own
    }
  }
}

/** Runs an API call; a 401 ends the session (the JWT expired or was revoked). */
async function call(fn) {
  try {
    return await fn(api())
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) wipe()
    throw err
  }
}

function status(settings) {
  return {
    configured: Boolean(settings.baseUrl),
    baseUrl: settings.baseUrl,
    login: settings.login,
    authMode: settings.authMode,
    loggedIn: Boolean(session),
    serverVersion: session?.version ?? '',
    idleMinutes: settings.idleMinutes
  }
}

// ---------------------------------------------------------------- actions

async function login({ login, password, apikey, token }) {
  const settings = await getSettings()
  if (!settings.baseUrl) throw new Error(t('errConfigureServer'))
  const { apiBase, permissionPattern } = normalizeBaseUrl(settings.baseUrl)
  if (!(await chrome.permissions.contains({ origins: [permissionPattern] }))) {
    throw new Error(t('errAuthorizeHost'))
  }
  const client = new TeamPassApi(apiBase)
  const loginName = String(login ?? '').trim()
  if (!loginName) throw new Error(t('errLoginRequired'))
  const result = settings.authMode === 'token'
    ? await client.authorizeToken({ login: loginName, token: String(token ?? '').trim() })
    : await client.authorize({ login: loginName, password: String(password ?? ''), apikey: String(apikey ?? '').trim() })
  wipe()
  session = {
    apiBase,
    jwt: result.token,
    version: result.version,
    expiresAt: jwtExpiryMs(result.token) ?? Date.now() + 60 * 60_000,
    lastActivity: Date.now()
  }
  startKeepAlive()
  await saveSettings({ login: loginName })
  return status(await getSettings())
}

async function folders(refresh = false) {
  if (!cache.folders || refresh) cache.folders = await call((a) => a.writableFolders())
  return Array.isArray(cache.folders) ? cache.folders : []
}

async function otpItems(refresh = false) {
  if (!cache.otpSupported) return null
  if (cache.otpItems && !refresh && Date.now() - cache.otpItemsAt < LIST_TTL_MS) return cache.otpItems
  try {
    cache.otpItems = await call((a) => a.otpItems())
    cache.otpItemsAt = Date.now()
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'unknown_route' || err.status === 404)) {
      cache.otpSupported = false
      return null
    }
    throw err
  }
  return cache.otpItems
}

async function siteItems(tabUrl) {
  const host = hostFromUrl(tabUrl)
  if (!host) return []
  const rows = await call((a) => a.findByUrl(registrableDomain(host)))
  return sortByTabMatch(Array.isArray(rows) ? rows : [], tabUrl).filter((i) => i.tabMatch > 0)
}

async function listData({ tabUrl, refresh }) {
  const settings = await getSettings()
  const [folderRows, otp, site] = await Promise.all([folders(refresh), otpItems(refresh), siteItems(tabUrl)])
  const groups = buildGroups(folderRows, settings.companies)
  const authenticators = otp === null
    ? site.filter((i) => Number(i.has_otp) === 1)
    : sortByTabMatch(otp, tabUrl)
  return {
    groups: serializeGroups(groups),
    lastGroup: groups.some((g) => g.id === settings.lastGroup) ? settings.lastGroup : ALL,
    authenticators,
    siteItems: site,
    otpListSupported: otp !== null,
    tabHost: hostFromUrl(tabUrl)
  }
}

async function getCode({ id }) {
  const itemId = Number(id)
  const cached = cache.codes.get(itemId)
  const now = Date.now()
  if (codeIsFresh(cached, now)) {
    return { code: cached.code, expiresIn: Math.floor((cached.expiresAt - now) / 1000), period: cached.period }
  }
  const data = await call((a) => a.getOtp(itemId))
  const expiresIn = Number(data?.expires_in ?? 0)
  const entry = {
    code: String(data?.otp_code ?? ''),
    expiresAt: now + expiresIn * 1000,
    period: Number(data?.period ?? 30)
  }
  cache.codes.set(itemId, entry)
  return { code: entry.code, expiresIn, period: entry.period }
}

async function activeTab(tabId) {
  const tab = await chrome.tabs.get(Number(tabId))
  if (!tab?.url) throw new Error(t('errReadTab'))
  return tab
}

async function fill({ tabId, itemId, kind, itemUrl, force }) {
  const tab = await activeTab(tabId)
  const check = canFillOn(tab.url, itemUrl)
  if (check.reason === 'not_https' || check.reason === 'invalid_tab') {
    throw new Error(t('errHttpsOnly'))
  }
  if (!check.allowed && !force) return { ok: false, needsConfirmation: true, tabHost: hostFromUrl(tab.url) }

  const origin = new URL(tab.url).origin
  let payload
  if (kind === 'otp') {
    const { code } = await getCode({ id: itemId })
    payload = { kind: 'otp', origin, code }
  } else {
    const creds = await call((a) => a.getCredentials(Number(itemId)))
    payload = { kind: 'login', origin, username: creds.login || creds.email, password: creds.password }
  }
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: fillInPage,
    args: [payload]
  })
  payload = null
  const outcome = result?.result ?? { ok: false, reason: 'no_result' }
  if (!outcome.ok) {
    const reasons = {
      no_field: t('errFillNoField'),
      origin_changed: t('errFillOriginChanged')
    }
    throw new Error(reasons[outcome.reason] ?? t('errFillFailed'))
  }
  return { ok: true }
}

async function destinationFor({ siteUrl, login }) {
  const settings = await getSettings()
  const folderRows = await folders()
  const groups = buildGroups(folderRows, settings.companies)
  const resolved = resolveDestination({ siteUrl, login }, settings.rules, null)
  const choices = groups
    .filter((g) => g.id !== ALL)
    .map((g) => ({ id: g.id, name: g.name, folders: creatableFolders(folderRows, g) }))
  return {
    destination: resolved.destination,
    ask: resolved.ask,
    ruleMatched: resolved.rule,
    suggestedRule: suggestRule({ siteUrl, login }, resolved.destination ?? ''),
    choices,
    siteItems: siteUrl ? await siteItems(siteUrl).catch(() => []) : []
  }
}

async function addAuthenticator(input) {
  const parsed = parseAuthenticatorInput(input.secretOrUri, {
    algorithm: input.algorithm,
    digits: input.digits,
    period: input.period
  })
  // The server accepts the otpauth:// URI or the Base32 secret; send what was typed once.
  const otp = {
    totp: parsed.source === 'uri' ? String(input.secretOrUri).trim() : parsed.secret,
    algorithm: parsed.algorithm,
    digits: parsed.digits,
    period: parsed.period
  }
  let result
  if (input.existingItemId) {
    result = await call((a) => a.setItemTotp(Number(input.existingItemId), otp))
  } else {
    const label = String(input.label ?? '').trim()
    if (!label) throw new Error(t('errItemName'))
    if (!Number(input.folderId)) throw new Error(t('errFolder'))
    result = await call((a) => a.createItem({
      label,
      folderId: Number(input.folderId),
      login: String(input.login ?? '').trim(),
      password: String(input.password ?? ''),
      url: String(input.url ?? '').trim(),
      ...otp
    }))
  }
  if (input.saveRule) {
    const settings = await getSettings()
    const rule = normalizeRule(input.saveRule)
    const rules = settings.rules.filter((r) => !(r.type === rule.type && r.match === rule.match))
    await saveSettings({ rules: [...rules, rule] })
  }
  cache.otpItems = null
  return { ok: true, id: Number(result?.newId ?? input.existingItemId ?? 0) }
}

const handlers = {
  status: async () => status(await getSettings()),
  login,
  logout: async () => {
    await endSession()
    return status(await getSettings())
  },
  listData,
  getCode,
  fill,
  destinationFor,
  addAuthenticator,
  setLastGroup: async ({ groupId }) => {
    await saveSettings({ lastGroup: String(groupId) })
    return { ok: true }
  },
  rootFolders: async () => {
    const rows = await folders(true)
    return { folders: rows }
  }
}

// Actions that need a session; they count as user activity for the idle timeout.
const NEEDS_SESSION = new Set(['listData', 'getCode', 'fill', 'destinationFor', 'addAuthenticator', 'rootFolders'])

function isOwnPage(sender) {
  return sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''))
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isOwnPage(sender) || !message || typeof message.type !== 'string' || !handlers[message.type]) {
    return false
  }
  ;(async () => {
    await checkSession()
    if (NEEDS_SESSION.has(message.type)) {
      if (!session) throw new ApiError(401, t('errSessionEnded'), 'no_session')
      session.lastActivity = Date.now()
    }
    return handlers[message.type](message.payload ?? {})
  })()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({
      ok: false,
      error: err instanceof Error ? err.message : t('errUnexpected'),
      status: err instanceof ApiError ? err.status : 0,
      loggedOut: !session
    }))
  return true
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM) return
  if (!session) {
    chrome.alarms.clear(ALARM)
    return
  }
  checkSession()
})

// The worker just started: any previous session is gone with its memory.
chrome.alarms.clear(ALARM)
