// Parsing of otpauth:// URIs and manual TOTP secrets. Only validates and extracts the
// non-secret parts for display; the secret itself is sent once to TeamPass and dropped.

import { t } from './i18n.js'

const BASE32 = /^[A-Z2-7]+$/
const ALGORITHMS = { SHA1: 'sha1', SHA256: 'sha256', SHA512: 'sha512' }

/** Same normalization as the server (normalizeItemTotpSecret): drop spaces, hyphens and padding. */
export function normalizeSecret(secret) {
  return String(secret ?? '').replace(/[\s-]+/g, '').toUpperCase().replace(/=+$/, '')
}

/** Throws when the value cannot be a Base32 TOTP secret. Returns the normalized secret. */
export function validateSecret(secret) {
  const s = normalizeSecret(secret)
  if (!s) throw new Error(t('errSecretEmpty'))
  if (!BASE32.test(s)) throw new Error(t('errSecretBase32'))
  if ([1, 3, 6].includes(s.length % 8)) throw new Error(t('errSecretLength'))
  if (s.length < 8) throw new Error(t('errSecretShort'))
  return s
}

function decode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Parses otpauth://totp/Issuer:account?secret=...&issuer=...&algorithm=...&digits=...&period=...
 * Returns { secret, issuer, account, algorithm, digits, period }.
 */
export function parseOtpauthUri(uri) {
  const text = String(uri ?? '').trim()
  const m = /^otpauth:\/\/([^/?#]+)\/([^?#]*)(?:\?([^#]*))?/i.exec(text)
  if (!m) throw new Error(t('errNotOtpauth'))
  const type = m[1].toLowerCase()
  if (type !== 'totp') throw new Error(t('errOnlyTotp'))

  const label = decode(m[2].replace(/\+/g, '%20'))
  const params = new URLSearchParams(m[3] ?? '')
  let labelIssuer = ''
  let account = label
  const colon = label.indexOf(':')
  if (colon >= 0) {
    labelIssuer = label.slice(0, colon).trim()
    account = label.slice(colon + 1).trim()
  }
  const issuer = (params.get('issuer') ?? '').trim() || labelIssuer

  const algorithmRaw = (params.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '')
  const algorithm = ALGORITHMS[algorithmRaw]
  if (!algorithm) throw new Error(t('errAlgorithmList'))

  const digits = Number(params.get('digits') ?? 6)
  if (![6, 8].includes(digits)) throw new Error(t('errDigits'))

  const period = Number(params.get('period') ?? 30)
  if (!Number.isInteger(period) || period < 1 || period > 86400) throw new Error(t('errPeriod'))

  const secret = validateSecret(params.get('secret') ?? '')
  return { secret, issuer, account: account.trim(), algorithm, digits, period }
}

/**
 * Reads what the user pasted: an otpauth:// URI or a bare secret.
 * Returns the fields to send to TeamPass and the suggestions for the item form.
 */
export function parseAuthenticatorInput(input, defaults = {}) {
  const text = String(input ?? '').trim()
  if (/^otpauth:\/\//i.test(text)) {
    return { source: 'uri', ...parseOtpauthUri(text) }
  }
  const algorithm = defaults.algorithm ?? 'sha1'
  const digits = Number(defaults.digits ?? 6)
  const period = Number(defaults.period ?? 30)
  if (!['sha1', 'sha256', 'sha512'].includes(algorithm)) throw new Error(t('errAlgorithm'))
  if (![6, 8].includes(digits)) throw new Error(t('errDigits'))
  if (!Number.isInteger(period) || period < 1 || period > 86400) throw new Error(t('errPeriod'))
  return { source: 'secret', secret: validateSecret(text), issuer: '', account: '', algorithm, digits, period }
}

/** Item label suggested for a new authenticator ("GitHub (ana@example.com)"). */
export function suggestLabel({ issuer, account }) {
  const i = String(issuer ?? '').trim()
  const a = String(account ?? '').trim()
  if (i && a) return `${i} (${a})`
  return i || a || ''
}
