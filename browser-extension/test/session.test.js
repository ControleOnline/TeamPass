import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jwtExpiryMs, sessionEndReason, codeIsFresh, clampIdleMinutes } from '../src/lib/session.js'
import { normalizeBaseUrl, isSameOrigin } from '../src/lib/url.js'
import { sanitizeSettings } from '../src/lib/settings.js'

function fakeJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.sig`
}

test('jwtExpiryMs reads exp', () => {
  assert.equal(jwtExpiryMs(fakeJwt({ exp: 1700000000 })), 1700000000000)
  assert.equal(jwtExpiryMs(fakeJwt({})), null)
  assert.equal(jwtExpiryMs('garbage'), null)
})

test('sessionEndReason: idle timeout and JWT expiry', () => {
  const now = 1_000_000_000
  const s = { lastActivity: now - 14 * 60_000, expiresAt: now + 3_600_000 }
  assert.equal(sessionEndReason(s, now, 15), '')
  assert.equal(sessionEndReason(s, now, 10), 'idle')
  assert.equal(sessionEndReason({ ...s, expiresAt: now + 1000 }, now, 15), 'expired')
  assert.equal(sessionEndReason(null, now, 15), 'none')
})

test('idle minutes are clamped', () => {
  assert.equal(clampIdleMinutes('0'), 1)
  assert.equal(clampIdleMinutes(9999), 480)
  assert.equal(clampIdleMinutes('abc'), 15)
})

test('codeIsFresh needs at least one second left', () => {
  assert.equal(codeIsFresh({ expiresAt: 5000 }, 3000), true)
  assert.equal(codeIsFresh({ expiresAt: 3500 }, 3000), false)
  assert.equal(codeIsFresh(undefined, 0), false)
})

test('normalizeBaseUrl: HTTPS only, API path derived, permission on the origin only', () => {
  assert.deepEqual(normalizeBaseUrl('pass.controleonline.com/'), {
    base: 'https://pass.controleonline.com',
    origin: 'https://pass.controleonline.com',
    apiBase: 'https://pass.controleonline.com/api/index.php',
    permissionPattern: 'https://pass.controleonline.com/*'
  })
  assert.equal(normalizeBaseUrl('https://x.io/teampass/api/index.php?a=1').apiBase, 'https://x.io/teampass/api/index.php')
  assert.throws(() => normalizeBaseUrl('http://pass.example.com'), /HTTPS/)
  assert.throws(() => normalizeBaseUrl('https://user:pw@pass.example.com'), /usuário/)
  assert.throws(() => normalizeBaseUrl(''), /endereço/)
  assert.equal(isSameOrigin('https://x.io/api/index.php/item/get', 'https://x.io'), true)
  assert.equal(isSameOrigin('https://x.io.evil/', 'https://x.io'), false)
})

test('settings never keep secrets', () => {
  const s = sanitizeSettings({ baseUrl: 'https://x.io', idleMinutes: 5, companies: { 10: 'CO', x: 'bad' }, lastGroup: 'all' })
  assert.deepEqual(s.companies, { 10: 'CO' })
  assert.equal(s.idleMinutes, 5)
  assert.throws(() => sanitizeSettings({ password: 'x' }), /Refusing/)
  assert.throws(() => sanitizeSettings({ jwt: 'x' }), /Refusing/)
  assert.equal('password' in sanitizeSettings({}), false)
})
