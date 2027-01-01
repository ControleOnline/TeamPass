import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TeamPassApi, ApiError } from '../src/lib/api.js'

const BASE = 'https://pass.example.com/api/index.php'
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjF9.c2ln'

function fakeFetch(handler) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init })
    const { status = 200, body = '' } = handler(url, init) ?? {}
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
    }
  }
  fn.calls = calls
  return fn
}

test('authorize posts the credentials in the body, without a bearer', async () => {
  const fetchImpl = fakeFetch(() => ({ body: { token: JWT, teampass_version: '3.2.5.3' } }))
  const res = await new TeamPassApi(BASE, { fetchImpl }).authorize({ login: 'ana', password: 'pw', apikey: 'key' })
  assert.deepEqual(res, { token: JWT, version: '3.2.5.3' })
  const { url, init } = fetchImpl.calls[0]
  assert.equal(url, `${BASE}/authorize`)
  assert.equal(init.method, 'POST')
  assert.equal(init.headers.Authorization, undefined)
  assert.deepEqual(JSON.parse(init.body), { login: 'ana', password: 'pw', apikey: 'key' })
  assert.equal(init.credentials, 'omit')
  assert.equal(init.redirect, 'error')
})

test('getOtp sends the JWT and the item id', async () => {
  const fetchImpl = fakeFetch(() => ({ body: { otp_code: '123456', expires_in: 12, item_id: 7 } }))
  const data = await new TeamPassApi(BASE, { fetchImpl, getToken: () => JWT }).getOtp(7)
  assert.equal(data.otp_code, '123456')
  assert.equal(fetchImpl.calls[0].url, `${BASE}/item/getOtp?id=7`)
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, `Bearer ${JWT}`)
})

test('getCredentials asks to omit the seed and drops it when an old server sends it', async () => {
  const fetchImpl = fakeFetch(() => ({ body: [{ id: 7, login: 'ana', pwd: 'pw', url: 'https://x.io', totp: 'JBSWY3DPEHPK3PXP' }] }))
  const creds = await new TeamPassApi(BASE, { fetchImpl, getToken: () => JWT }).getCredentials(7)
  assert.match(fetchImpl.calls[0].url, /item\/get\?id=7&omit_totp=1$/)
  assert.deepEqual(creds, { id: 7, login: 'ana', email: '', password: 'pw', url: 'https://x.io' })
  assert.equal(JSON.stringify(creds).includes('JBSWY3DPEHPK3PXP'), false)
})

test('errors never carry the token, and unknown routes are recognizable', async () => {
  const fetchImpl = fakeFetch((url) => url.includes('otpItems')
    ? { status: 404, body: { error: 'Unknown route' } }
    : { status: 403, body: { detail: `denied ${JWT}` } })
  const api = new TeamPassApi(BASE, { fetchImpl, getToken: () => JWT })
  await assert.rejects(api.otpItems(), (err) => err instanceof ApiError && err.status === 404 && err.code === 'unknown_route')
  await assert.rejects(api.writableFolders(), (err) => err.status === 403 && !err.message.includes(JWT))
})

test('network failures and missing session', async () => {
  const api = new TeamPassApi(BASE, { fetchImpl: async () => { throw new TypeError('Failed to fetch') }, getToken: () => JWT })
  await assert.rejects(api.writableFolders(), (err) => err.status === 0 && err.code === 'network')
  const noSession = new TeamPassApi(BASE, { fetchImpl: fakeFetch(() => ({})) })
  await assert.rejects(noSession.getOtp(1), (err) => err.status === 401 && err.code === 'no_session')
})

test('createItem sends every field TeamPass requires, with the TOTP', async () => {
  const fetchImpl = fakeFetch(() => ({ status: 201, body: { error: false, newId: 99 } }))
  const res = await new TeamPassApi(BASE, { fetchImpl, getToken: () => JWT }).createItem({
    label: 'GitHub (ana@x.io)', folderId: '12', login: 'ana@x.io', url: 'https://github.com',
    totp: 'JBSWY3DPEHPK3PXP', algorithm: 'sha1', digits: 6, period: 30
  })
  assert.equal(res.newId, 99)
  const body = JSON.parse(fetchImpl.calls[0].init.body)
  for (const key of ['label', 'folder_id', 'password', 'login', 'email', 'url', 'tags', 'anyone_can_modify']) {
    assert.ok(key in body, key)
  }
  assert.equal(body.folder_id, 12)
  assert.equal(body.email, 'ana@x.io')
  assert.equal(body.totp_period, 30)
})
