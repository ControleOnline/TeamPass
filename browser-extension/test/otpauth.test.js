import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseOtpauthUri, parseAuthenticatorInput, normalizeSecret, validateSecret, suggestLabel } from '../src/lib/otpauth.js'

// RFC 4648 test value, not a real account secret.
const SECRET = 'JBSWY3DPEHPK3PXP'

test('parses a Google Authenticator style URI', () => {
  const p = parseOtpauthUri(`otpauth://totp/ACME%20Co:ana@example.com?secret=${SECRET}&issuer=ACME%20Co`)
  assert.deepEqual(p, { secret: SECRET, issuer: 'ACME Co', account: 'ana@example.com', algorithm: 'sha1', digits: 6, period: 30 })
})

test('reads algorithm, digits and period; issuer from the label when the parameter is absent', () => {
  const p = parseOtpauthUri(`otpauth://totp/GitHub:ana?secret=${SECRET.toLowerCase()}&algorithm=SHA256&digits=8&period=60`)
  assert.equal(p.issuer, 'GitHub')
  assert.equal(p.account, 'ana')
  assert.equal(p.algorithm, 'sha256')
  assert.equal(p.digits, 8)
  assert.equal(p.period, 60)
  assert.equal(p.secret, SECRET)
})

test('rejects HOTP, bad secrets and unsupported profiles', () => {
  assert.throws(() => parseOtpauthUri(`otpauth://hotp/x?secret=${SECRET}&counter=1`), /TOTP/)
  assert.throws(() => parseOtpauthUri('otpauth://totp/x?secret=not-base32!'), /Base32/)
  assert.throws(() => parseOtpauthUri('otpauth://totp/x'), /vazia/)
  assert.throws(() => parseOtpauthUri(`otpauth://totp/x?secret=${SECRET}&digits=7`), /dígitos/)
  assert.throws(() => parseOtpauthUri(`otpauth://totp/x?secret=${SECRET}&algorithm=MD5`), /Algoritmo/)
  assert.throws(() => parseOtpauthUri('https://example.com'), /otpauth/)
})

test('manual secrets are normalized like the server does', () => {
  assert.equal(normalizeSecret('jbsw y3dp-ehpk 3pxp=='), SECRET)
  assert.equal(validateSecret('JBSW Y3DP EHPK 3PXP'), SECRET)
  assert.throws(() => validateSecret('ABCDEFGHI'), /tamanho/)
  const p = parseAuthenticatorInput('jbsw y3dp ehpk 3pxp', { algorithm: 'sha512', digits: 8, period: 30 })
  assert.equal(p.source, 'secret')
  assert.equal(p.secret, SECRET)
  assert.equal(p.algorithm, 'sha512')
  assert.equal(p.digits, 8)
})

test('parseAuthenticatorInput detects URIs', () => {
  assert.equal(parseAuthenticatorInput(`  otpauth://totp/X:y?secret=${SECRET}`).source, 'uri')
})

test('suggestLabel', () => {
  assert.equal(suggestLabel({ issuer: 'GitHub', account: 'ana' }), 'GitHub (ana)')
  assert.equal(suggestLabel({ issuer: '', account: 'ana' }), 'ana')
  assert.equal(suggestLabel({}), '')
})
