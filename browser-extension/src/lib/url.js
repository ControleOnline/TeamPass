// Base URL of the TeamPass instance: HTTPS only, reduced to what the extension needs.

/**
 * Normalizes the TeamPass address typed by the user.
 * Returns { base, origin, apiBase, permissionPattern } or throws an Error with a readable message.
 * `base` never ends with "/" and never includes "/api/index.php".
 */
export function normalizeBaseUrl(raw) {
  const text = String(raw ?? '').trim()
  if (!text) throw new Error('Informe o endereço do TeamPass.')
  let url
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    throw new Error('Endereço do TeamPass inválido.')
  }
  if (url.protocol !== 'https:') throw new Error('O TeamPass precisa usar HTTPS.')
  if (url.username || url.password) throw new Error('Não coloque usuário ou senha no endereço.')
  url.search = ''
  url.hash = ''
  let path = url.pathname.replace(/\/+$/, '')
  path = path.replace(/\/api(\/index\.php)?$/, '')
  const base = `${url.origin}${path}`
  return {
    base,
    origin: url.origin,
    apiBase: `${base}/api/index.php`,
    permissionPattern: `${url.origin}/*`
  }
}

/** True when `url` points at the configured origin (same scheme, host and port). */
export function isSameOrigin(url, origin) {
  try {
    return new URL(url).origin === origin
  } catch {
    return false
  }
}
