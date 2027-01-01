// Parsing of otpauth:// URIs and manual TOTP secrets. Only validates and extracts the
// non-secret parts for display; the secret itself is sent once to TeamPass and dropped.

const BASE32 = /^[A-Z2-7]+$/
const ALGORITHMS = { SHA1: 'sha1', SHA256: 'sha256', SHA512: 'sha512' }

/** Same normalization as the server (normalizeItemTotpSecret): drop spaces, hyphens and padding. */
export function normalizeSecret(secret) {
  return String(secret ?? '').replace(/[\s-]+/g, '').toUpperCase().replace(/=+$/, '')
}

/** Throws when the value cannot be a Base32 TOTP secret. Returns the normalized secret. */
export function validateSecret(secret) {
  const s = normalizeSecret(secret)
  if (!s) throw new Error('A chave secreta está vazia.')
  if (!BASE32.test(s)) throw new Error('A chave secreta deve conter só letras A–Z e números 2–7 (Base32).')
  if ([1, 3, 6].includes(s.length % 8)) throw new Error('A chave secreta tem um tamanho Base32 inválido.')
  if (s.length < 8) throw new Error('A chave secreta é curta demais.')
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
  if (!m) throw new Error('Não é um endereço otpauth:// válido.')
  const type = m[1].toLowerCase()
  if (type !== 'totp') throw new Error('Só códigos TOTP (baseados em tempo) são aceitos.')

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
  if (!algorithm) throw new Error('Algoritmo TOTP não suportado (use SHA1, SHA256 ou SHA512).')

  const digits = Number(params.get('digits') ?? 6)
  if (![6, 8].includes(digits)) throw new Error('O código TOTP deve ter 6 ou 8 dígitos.')

  const period = Number(params.get('period') ?? 30)
  if (!Number.isInteger(period) || period < 1 || period > 86400) throw new Error('Período TOTP inválido.')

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
  if (!['sha1', 'sha256', 'sha512'].includes(algorithm)) throw new Error('Algoritmo TOTP não suportado.')
  if (![6, 8].includes(digits)) throw new Error('O código TOTP deve ter 6 ou 8 dígitos.')
  if (!Number.isInteger(period) || period < 1 || period > 86400) throw new Error('Período TOTP inválido.')
  return { source: 'secret', secret: validateSecret(text), issuer: '', account: '', algorithm, digits, period }
}

/** Item label suggested for a new authenticator ("GitHub (ana@example.com)"). */
export function suggestLabel({ issuer, account }) {
  const i = String(issuer ?? '').trim()
  const a = String(account ?? '').trim()
  if (i && a) return `${i} (${a})`
  return i || a || ''
}
