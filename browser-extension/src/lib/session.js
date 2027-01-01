// Session bookkeeping for the service worker (pure functions, no chrome.* here).

export const DEFAULT_IDLE_MINUTES = 15
export const MIN_IDLE_MINUTES = 1
export const MAX_IDLE_MINUTES = 480

export function clampIdleMinutes(value) {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return DEFAULT_IDLE_MINUTES
  return Math.min(MAX_IDLE_MINUTES, Math.max(MIN_IDLE_MINUTES, n))
}

function base64UrlDecode(part) {
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
  const binary = atob(b64)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

/** exp claim of a JWT in milliseconds (not verified — the server does that), or null. */
export function jwtExpiryMs(token) {
  const part = String(token ?? '').split('.')[1]
  if (!part) return null
  try {
    const payload = JSON.parse(base64UrlDecode(part))
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

/** Why a session must end now: 'idle', 'expired' or '' when still valid. */
export function sessionEndReason(session, now, idleMinutes) {
  if (!session) return 'none'
  if (session.expiresAt && now >= session.expiresAt - 5_000) return 'expired'
  if (now - session.lastActivity >= clampIdleMinutes(idleMinutes) * 60_000) return 'idle'
  return ''
}

/** Cache entry of a TOTP code is reusable while at least 1 second remains. */
export function codeIsFresh(entry, now) {
  return Boolean(entry) && entry.expiresAt - now >= 1_000
}
