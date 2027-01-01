import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hostFromUrl, registrableDomain, matchScore, sortByTabMatch, canFillOn } from '../src/lib/domain.js'

test('hostFromUrl accepts items stored with or without scheme', () => {
  assert.equal(hostFromUrl('https://www.GitHub.com/login?x=1'), 'github.com')
  assert.equal(hostFromUrl('painel.locaweb.com.br/entrar'), 'painel.locaweb.com.br')
  assert.equal(hostFromUrl('http://10.0.0.1:8080/'), '10.0.0.1')
  assert.equal(hostFromUrl(''), '')
  assert.equal(hostFromUrl('javascript:alert(1)'), '')
  assert.equal(hostFromUrl('chrome://extensions'), '')
})

test('registrableDomain groups subdomains, including .com.br', () => {
  assert.equal(registrableDomain('painel.locaweb.com.br'), 'locaweb.com.br')
  assert.equal(registrableDomain('accounts.google.com'), 'google.com')
  assert.equal(registrableDomain('example.co.uk'), 'example.co.uk')
  assert.equal(registrableDomain('a.b.example.co.uk'), 'example.co.uk')
  assert.equal(registrableDomain('localhost'), 'localhost')
  assert.equal(registrableDomain('192.168.0.10'), '192.168.0.10')
})

test('matchScore: same host > same site > unrelated', () => {
  assert.equal(matchScore('https://github.com', 'https://github.com/login'), 3)
  assert.equal(matchScore('github.com', 'https://gist.github.com/'), 2)
  assert.equal(matchScore('https://notgithub.com', 'https://github.com/'), 0)
  assert.equal(matchScore('https://github.com.evil.io', 'https://github.com/'), 0)
  assert.equal(matchScore('', 'https://github.com/'), 0)
})

test('sortByTabMatch puts matching items first and keeps order otherwise', () => {
  const items = [
    { id: 1, url: 'https://aws.amazon.com' },
    { id: 2, url: 'https://gist.github.com' },
    { id: 3, url: '' },
    { id: 4, url: 'https://github.com' }
  ]
  const sorted = sortByTabMatch(items, 'https://github.com/settings')
  assert.deepEqual(sorted.map((i) => i.id), [4, 2, 1, 3])
  assert.deepEqual(sorted.map((i) => i.tabMatch), [3, 2, 0, 0])
})

test('canFillOn refuses plain HTTP and unrelated sites', () => {
  assert.deepEqual(canFillOn('https://github.com/login', 'github.com'), { allowed: true, reason: '' })
  assert.equal(canFillOn('http://github.com/login', 'github.com').reason, 'not_https')
  assert.equal(canFillOn('https://evil.example/login', 'github.com').reason, 'domain_mismatch')
  assert.equal(canFillOn('not a url', 'github.com').reason, 'invalid_tab')
})
