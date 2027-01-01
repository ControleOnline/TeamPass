import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveDestination, normalizeRule, suggestRule, destinationLabel, PERSONAL } from '../src/lib/destination.js'

const CO = 'company:Controle Online'
const JG = 'company:Jagunços'
const INFRA = 'company:Infra'

// The rule table from issue #3 (23/12 and 30/12), with example addresses.
const rules = [
  { type: 'email', match: 'luiz@controleonline.com', destination: PERSONAL },
  { type: 'domain', match: 'controleonline.com', destination: CO },
  { type: 'email', match: 'luiz@gmail.com', destination: PERSONAL },
  { type: 'domain', match: '@jaguncos.com.br', destination: JG },
  { type: 'email', match: 'Luiz@Jaguncos.com.br', destination: PERSONAL },
  { type: 'site', match: 'https://painel.locaweb.com.br/login', destination: INFRA }
]

test('exact e-mail beats its domain', () => {
  assert.equal(resolveDestination({ login: 'luiz@controleonline.com' }, rules).destination, PERSONAL)
  assert.equal(resolveDestination({ login: 'LUIZ@jaguncos.com.br' }, rules).destination, PERSONAL)
})

test('domain rule applies to other logins of the company', () => {
  const r = resolveDestination({ login: 'financeiro@controleonline.com' }, rules)
  assert.equal(r.destination, CO)
  assert.equal(r.ask, false)
  assert.equal(r.rule.type, 'domain')
  assert.equal(resolveDestination({ login: 'ops@jaguncos.com.br' }, rules).destination, JG)
})

test('site rule beats everything, also for subdomains', () => {
  assert.equal(resolveDestination({ siteUrl: 'https://painel.locaweb.com.br/x', login: 'luiz@gmail.com' }, rules).destination, INFRA)
  assert.equal(resolveDestination({ siteUrl: 'https://a.painel.locaweb.com.br', login: 'admin' }, rules).destination, INFRA)
  assert.equal(resolveDestination({ siteUrl: 'https://locaweb.com.br', login: 'luiz@gmail.com' }, rules).destination, PERSONAL)
})

test('no rule: ask, with the fallback as suggestion', () => {
  const r = resolveDestination({ siteUrl: 'https://github.com', login: 'someone@hotmail.com' }, rules, PERSONAL)
  assert.deepEqual(r, { destination: PERSONAL, rule: null, ask: true })
  assert.equal(resolveDestination({ login: 'admin' }, rules).destination, null)
})

test('the most specific domain wins', () => {
  const r = resolveDestination({ login: 'x@mail.controleonline.com' }, [
    { type: 'domain', match: 'controleonline.com', destination: CO },
    { type: 'domain', match: 'mail.controleonline.com', destination: PERSONAL }
  ])
  assert.equal(r.destination, PERSONAL)
})

test('broken rules are ignored, normalizeRule validates', () => {
  assert.equal(resolveDestination({ login: 'a@b.com' }, [{ type: 'x' }, null, { type: 'domain', match: 'b.com', destination: CO }]).destination, CO)
  assert.throws(() => normalizeRule({ type: 'email', match: 'nope', destination: PERSONAL }), /E-mail/)
  assert.throws(() => normalizeRule({ type: 'domain', match: 'b.com', destination: 'elsewhere' }), /Destino/)
  assert.deepEqual(normalizeRule({ type: 'domain', match: '@B.com', destination: CO }), { type: 'domain', match: 'b.com', destination: CO })
})

test('suggestRule prefers the exact e-mail, then the site', () => {
  assert.deepEqual(suggestRule({ login: 'Ana@Example.com', siteUrl: 'https://x.io' }, CO), { type: 'email', match: 'ana@example.com', destination: CO })
  assert.deepEqual(suggestRule({ login: 'admin', siteUrl: 'https://www.x.io/login' }, CO), { type: 'site', match: 'x.io', destination: CO })
  assert.equal(suggestRule({ login: 'admin' }, CO), null)
})

test('destinationLabel', () => {
  assert.equal(destinationLabel(PERSONAL), 'Pessoal')
  assert.equal(destinationLabel(JG), 'Jagunços')
})
