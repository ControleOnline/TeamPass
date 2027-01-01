// Non-secret settings kept in chrome.storage.local. Never put a password, API key,
// JWT, TOTP secret or code here.

import { clampIdleMinutes, DEFAULT_IDLE_MINUTES } from './session.js'

export const SETTINGS_KEYS = ['baseUrl', 'login', 'authMode', 'idleMinutes', 'companies', 'rules', 'lastGroup']

const FORBIDDEN = /pass|pwd|secret|token|apikey|api_key|jwt|otp|seed|code/i

export function defaultSettings() {
  return {
    baseUrl: '',
    login: '',
    authMode: 'apikey',
    idleMinutes: DEFAULT_IDLE_MINUTES,
    companies: {},
    rules: [],
    lastGroup: 'all'
  }
}

/** Keeps only the known keys with sane values. Throws if a key looks like a secret. */
export function sanitizeSettings(input) {
  const out = defaultSettings()
  for (const key of Object.keys(input ?? {})) {
    if (!SETTINGS_KEYS.includes(key) && FORBIDDEN.test(key)) throw new Error(`Refusing to store "${key}".`)
  }
  const s = input ?? {}
  if (typeof s.baseUrl === 'string') out.baseUrl = s.baseUrl
  if (typeof s.login === 'string') out.login = s.login.slice(0, 200)
  if (s.authMode === 'apikey' || s.authMode === 'token') out.authMode = s.authMode
  if (s.idleMinutes !== undefined) out.idleMinutes = clampIdleMinutes(s.idleMinutes)
  if (s.companies && typeof s.companies === 'object') {
    for (const [id, name] of Object.entries(s.companies)) {
      if (/^\d+$/.test(id) && typeof name === 'string' && name.trim()) out.companies[id] = name.trim().slice(0, 80)
    }
  }
  if (Array.isArray(s.rules)) out.rules = s.rules.slice(0, 500)
  if (typeof s.lastGroup === 'string') out.lastGroup = s.lastGroup.slice(0, 120)
  return out
}
