// TeamPass REST API client used by the service worker. Tokens and passwords never
// appear in thrown errors; the caller keeps the JWT in memory only.

import { t } from './i18n.js'

export class ApiError extends Error {
  constructor(status, message, code = '') {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

// Resolved on use (not at import) so the text follows the browser language.
const MESSAGE_KEYS = {
  0: 'apiErrNetwork',
  400: 'apiErr400',
  401: 'apiErr401',
  403: 'apiErr403',
  404: 'apiErr404',
  409: 'apiErr409',
  422: 'apiErr422',
  429: 'apiErr429',
  503: 'apiErr503'
}

function statusMessage(status) {
  return MESSAGE_KEYS[status] ? t(MESSAGE_KEYS[status]) : t('apiErrStatus', status)
}

// Server messages that are safe and useful to show as they are (validation feedback).
function safeDetail(data) {
  const detail = data && typeof data === 'object' ? (data.detail ?? data.error_message ?? data.message ?? data.error) : ''
  if (typeof detail !== 'string') return ''
  if (/eyJ[\w-]+\.[\w-]+\.[\w-]+/.test(detail)) return ''
  return detail.slice(0, 200)
}

export class TeamPassApi {
  /**
   * @param {string} apiBase  https://host/path/api/index.php
   * @param {object} [opts]   { fetchImpl, getToken }
   */
  constructor(apiBase, { fetchImpl = globalThis.fetch.bind(globalThis), getToken = () => null } = {}) {
    this.apiBase = apiBase
    this.fetch = fetchImpl
    this.getToken = getToken
  }

  async send(method, route, { query, body, auth = true } = {}) {
    const url = new URL(`${this.apiBase}/${route}`)
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
    const headers = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (auth) {
      const token = this.getToken()
      if (!token) throw new ApiError(401, statusMessage(401), 'no_session')
      headers.Authorization = `Bearer ${token}`
    }
    let res
    try {
      res = await this.fetch(url.toString(), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error'
      })
    } catch {
      throw new ApiError(0, statusMessage(0), 'network')
    }
    const text = await res.text()
    let data = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }
    if (!res.ok || (data && typeof data === 'object' && !Array.isArray(data) && data.error === true)) {
      const status = res.ok ? 400 : res.status
      const detail = safeDetail(data)
      const unknownRoute = status === 404 && /unknown route/i.test(detail)
      const base = statusMessage(status)
      throw new ApiError(status, detail && status !== 401 ? `${base} ${detail}` : base, unknownRoute ? 'unknown_route' : '')
    }
    return data
  }

  /** Login with the user's own TeamPass login + password + API key. Returns { token, version }. */
  async authorize({ login, password, apikey }) {
    const data = await this.send('POST', 'authorize', { body: { login, password, apikey }, auth: false })
    if (!data || typeof data.token !== 'string') throw new ApiError(401, statusMessage(401))
    return { token: data.token, version: data.teampass_version ?? '' }
  }

  /** Login of an SSO (OAuth2) user with a personal access token. */
  async authorizeToken({ login, token }) {
    const data = await this.send('POST', 'authorizeToken', { body: { login, token }, auth: false })
    if (!data || typeof data.token !== 'string') throw new ApiError(401, statusMessage(401))
    return { token: data.token, version: data.teampass_version ?? '' }
  }

  logout() {
    return this.send('POST', 'auth/logout')
  }

  writableFolders() {
    return this.send('GET', 'folder/writableFolders')
  }

  /** Items with an enabled TOTP (no secret). Needs a server with item/otpItems. */
  otpItems() {
    return this.send('GET', 'item/otpItems')
  }

  findByUrl(url) {
    return this.send('GET', 'item/findByUrl', { query: { url } })
  }

  /** { otp_code, expires_in, period, digits } — the seed never leaves TeamPass. */
  getOtp(id) {
    return this.send('GET', 'item/getOtp', { query: { id } })
  }

  /**
   * Login and password of one item, to fill a form. Asks the server to omit the TOTP
   * seed and drops it anyway (older servers ignore omit_totp).
   */
  async getCredentials(id) {
    const data = await this.send('GET', 'item/get', { query: { id, omit_totp: 1 } })
    const item = Array.isArray(data) ? data[0] : null
    if (!item) throw new ApiError(404, statusMessage(404))
    const out = {
      id: Number(item.id),
      login: String(item.login ?? ''),
      email: String(item.email ?? ''),
      password: String(item.pwd ?? ''),
      url: String(item.url ?? '')
    }
    item.totp = ''
    item.pwd = ''
    return out
  }

  /** Creates an item holding a TOTP (and optionally login/password). */
  createItem({ label, folderId, login = '', password = '', url = '', description = '', totp, algorithm, digits, period }) {
    return this.send('POST', 'item/create', {
      body: {
        label,
        folder_id: Number(folderId),
        password,
        login,
        email: /^[^@\s]+@[^@\s]+$/.test(login) ? login : '',
        url,
        description,
        tags: '',
        anyone_can_modify: 0,
        totp,
        totp_algorithm: algorithm,
        totp_digits: digits,
        totp_period: period
      }
    })
  }

  /** Adds (or replaces) the TOTP of an existing item. */
  setItemTotp(id, { totp, algorithm, digits, period }) {
    return this.send('PUT', 'item/update', {
      body: { id: Number(id), totp, totp_algorithm: algorithm, totp_digits: digits, totp_period: period }
    })
  }
}
