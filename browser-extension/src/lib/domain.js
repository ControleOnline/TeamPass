// Matching between the URL stored in a TeamPass item and the page open in the tab.

// Second-level public suffixes common for the users of this extension. Not the full
// Public Suffix List: it is only used to group subdomains of the same site.
const MULTI_PART_SUFFIXES = new Set([
  'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br', 'art.br', 'eng.br', 'ind.br', 'inf.br', 'adv.br', 'med.br', 'srv.br',
  'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'co.za', 'com.ar', 'com.mx',
  'com.pt', 'com.es', 'com.co', 'com.pe', 'com.uy', 'com.py', 'com.cl', 'co.in', 'co.kr', 'com.cn', 'com.tr'
])

/** Host name (lower case, without "www." and port) of a URL; accepts items stored without scheme. */
export function hostFromUrl(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  let url
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return ''
  }
  if (!['http:', 'https:'].includes(url.protocol)) return ''
  return url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
}

function isIp(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')
}

/** Registrable domain ("example.com.br" for "painel.example.com.br"). */
export function registrableDomain(host) {
  const h = String(host ?? '').toLowerCase()
  if (!h || isIp(h)) return h
  const parts = h.split('.')
  if (parts.length <= 2) return h
  const lastTwo = parts.slice(-2).join('.')
  if (MULTI_PART_SUFFIXES.has(lastTwo)) return parts.slice(-3).join('.')
  return lastTwo
}

/**
 * How well an item URL matches the tab URL:
 * 3 = same host, 2 = same registrable domain, 0 = unrelated (or no URL).
 */
export function matchScore(itemUrl, tabUrl) {
  const a = hostFromUrl(itemUrl)
  const b = hostFromUrl(tabUrl)
  if (!a || !b) return 0
  if (a === b) return 3
  if (registrableDomain(a) === registrableDomain(b)) return 2
  return 0
}

/** Items matching the tab first (best match first), the rest after, original order kept otherwise. */
export function sortByTabMatch(items, tabUrl) {
  return items
    .map((item, index) => ({ item, index, score: matchScore(item.url, tabUrl) }))
    .sort((x, y) => y.score - x.score || x.index - y.index)
    .map(({ item, score }) => ({ ...item, tabMatch: score }))
}

/** True when credentials may be filled automatically on that page (HTTPS and matching item). */
export function canFillOn(tabUrl, itemUrl) {
  let url
  try {
    url = new URL(tabUrl)
  } catch {
    return { allowed: false, reason: 'invalid_tab' }
  }
  if (url.protocol !== 'https:') return { allowed: false, reason: 'not_https' }
  if (matchScore(itemUrl, tabUrl) === 0) return { allowed: false, reason: 'domain_mismatch' }
  return { allowed: true, reason: '' }
}
