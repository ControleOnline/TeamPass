// Destination rules: where a new password or authenticator is saved.
//
// Rule shape (stored in chrome.storage.local, no secret):
//   { type: 'site' | 'email' | 'domain', match: string, destination: string }
// destination = 'personal' or 'company:<name>'.
// Order: site rule > exact e-mail > e-mail domain > default (ask).

import { hostFromUrl } from './domain.js'

export const PERSONAL = 'personal'

export function companyDestination(name) {
  return `company:${String(name).trim()}`
}

export function destinationLabel(destination) {
  if (destination === PERSONAL) return 'Pessoal'
  if (typeof destination === 'string' && destination.startsWith('company:')) return destination.slice(8)
  return ''
}

function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase()
}

function emailDomain(login) {
  const email = normalizeEmail(login)
  const at = email.lastIndexOf('@')
  return at > 0 && at < email.length - 1 ? email.slice(at + 1) : ''
}

function normalizeDomain(value) {
  return String(value ?? '').trim().toLowerCase().replace(/^@/, '').replace(/^\*\./, '')
}

/** Cleans a rule typed in the options page; throws when it cannot be used. */
export function normalizeRule(rule) {
  const type = String(rule?.type ?? '')
  const destination = String(rule?.destination ?? '')
  if (!['site', 'email', 'domain'].includes(type)) throw new Error('Tipo de regra inválido.')
  if (destination !== PERSONAL && !/^company:.+/.test(destination)) throw new Error('Destino inválido.')
  let match
  if (type === 'email') {
    match = normalizeEmail(rule.match)
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(match)) throw new Error('E-mail inválido na regra.')
  } else if (type === 'domain') {
    match = normalizeDomain(rule.match)
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(match)) throw new Error('Domínio de e-mail inválido na regra.')
  } else {
    match = hostFromUrl(rule.match)
    if (!match) throw new Error('Site inválido na regra.')
  }
  return { type, match, destination }
}

function siteMatches(ruleHost, siteHost) {
  if (!ruleHost || !siteHost) return false
  return siteHost === ruleHost || siteHost.endsWith(`.${ruleHost}`)
}

function domainMatches(ruleDomain, loginDomain) {
  if (!ruleDomain || !loginDomain) return false
  return loginDomain === ruleDomain || loginDomain.endsWith(`.${ruleDomain}`)
}

/**
 * Resolves the destination for { siteUrl, login }.
 * Returns { destination, rule, ask } — ask=true when no rule matched and the user
 * must confirm (destination then holds the suggestion or null).
 */
export function resolveDestination({ siteUrl, login }, rules = [], fallback = null) {
  const siteHost = hostFromUrl(siteUrl)
  const email = normalizeEmail(login)
  const loginDomain = emailDomain(login)
  const valid = []
  for (const r of rules) {
    try {
      valid.push(normalizeRule(r))
    } catch {
      // ignore broken rules instead of failing the whole save
    }
  }

  // 1. site rule — the most specific host wins
  const site = valid
    .filter((r) => r.type === 'site' && siteMatches(r.match, siteHost))
    .sort((a, b) => b.match.length - a.match.length)[0]
  if (site) return { destination: site.destination, rule: site, ask: false }

  // 2. exact e-mail
  const exact = valid.find((r) => r.type === 'email' && email && r.match === email)
  if (exact) return { destination: exact.destination, rule: exact, ask: false }

  // 3. e-mail domain — the most specific domain wins
  const domain = valid
    .filter((r) => r.type === 'domain' && domainMatches(r.match, loginDomain))
    .sort((a, b) => b.match.length - a.match.length)[0]
  if (domain) return { destination: domain.destination, rule: domain, ask: false }

  return { destination: fallback, rule: null, ask: true }
}

/**
 * Rule the user can save after answering "Empresa ou pessoal?".
 * A login with e-mail gives an exact e-mail rule; otherwise a site rule.
 */
export function suggestRule({ siteUrl, login }, destination) {
  const email = normalizeEmail(login)
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { type: 'email', match: email, destination }
  const host = hostFromUrl(siteUrl)
  if (host) return { type: 'site', match: host, destination }
  return null
}
