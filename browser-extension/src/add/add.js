// Add an authenticator: otpauth:// URI or manual secret, saved straight into a TeamPass
// item. The secret only lives in this form until it is sent; it is never stored.

import { el, send, showMessage } from '../lib/ui.js'
import { parseAuthenticatorInput, suggestLabel } from '../lib/otpauth.js'
import { destinationLabel } from '../lib/destination.js'
import { t, localizePage } from '../lib/i18n.js'

const $ = (id) => document.getElementById(id)
const message = $('message')
let destination = null
let labelTouched = false
let loginTouched = false

const params = new URLSearchParams(location.search)
if (params.get('site')) $('site').value = params.get('site')

function parsedInput() {
  return parseAuthenticatorInput($('secret').value, {
    algorithm: $('algorithm').value,
    digits: Number($('digits').value),
    period: Number($('period').value)
  })
}

function onSecretInput() {
  const text = $('secret').value.trim()
  if (!text) {
    $('parsed').textContent = ''
    return
  }
  try {
    const p = parsedInput()
    $('advanced').hidden = p.source === 'uri'
    $('parsed').textContent = p.source === 'uri'
      ? `${t('addParsedUri', p.algorithm.toUpperCase(), p.digits, p.period)}${p.issuer ? ` — ${p.issuer}` : ''}${p.account ? ` (${p.account})` : ''}`
      : t('addParsedManual', p.algorithm.toUpperCase(), p.digits, p.period)
    if (!labelTouched && suggestLabel(p)) $('label').value = suggestLabel(p)
    if (!loginTouched && p.account) {
      $('login').value = p.account
      refreshDestination()
    }
  } catch (err) {
    $('parsed').textContent = err.message
  }
}

function renderFolders() {
  const choice = destination?.choices.find((c) => c.id === $('group').value)
  $('folder').replaceChildren(...(choice?.folders ?? []).map((f) => el('option', { value: f.id, text: f.label })))
  if (!choice?.folders.length) $('folder').append(el('option', { value: '', text: t('addNoFolder') }))
  updateRuleOffer()
}

function updateRuleOffer() {
  const suggested = destination?.suggestedRule
  const chosen = $('group').value
  const show = Boolean(destination?.ask && suggested && chosen)
  $('save-rule-label').hidden = !show
  if (show) {
    const key = suggested.type === 'email' ? 'addRememberEmail' : 'addRememberSite'
    $('save-rule-text').textContent = t(key, suggested.match, destinationLabel(chosen))
  }
}

async function refreshDestination() {
  try {
    destination = await send('destinationFor', { siteUrl: $('site').value, login: $('login').value })
  } catch (err) {
    showMessage(message, err.loggedOut ? t('addSignInFirst') : err.message, 'error')
    return
  }
  const current = $('group').value
  $('group').replaceChildren(
    ...(destination.ask ? [el('option', { value: '', text: t('addAskDestination') })] : []),
    ...destination.choices.map((c) => el('option', { value: c.id, text: c.name }))
  )
  $('group').value = destination.destination ?? (destination.choices.some((c) => c.id === current) ? current : '')
  $('rule-info').textContent = destination.ruleMatched
    ? t('addRuleMatched', destination.ruleMatched.match, destinationLabel(destination.ruleMatched.destination))
    : t('addNoRule')
  renderFolders()

  const existing = destination.siteItems.filter((i) => Number(i.has_otp) !== 1)
  $('existing-item').replaceChildren(...existing.map((i) => el('option', { value: i.id, text: `${i.label}${i.login ? ` (${i.login})` : ''}` })))
  $('target-existing').disabled = existing.length === 0
}

function target() {
  return document.querySelector('input[name="target"]:checked').value
}

document.querySelectorAll('input[name="target"]').forEach((r) => r.addEventListener('change', () => {
  $('existing-fields').hidden = target() !== 'existing'
  $('new-fields').hidden = target() !== 'new'
  $('label').required = target() === 'new'
}))
$('secret').addEventListener('input', onSecretInput)
for (const id of ['algorithm', 'digits', 'period']) $(id).addEventListener('change', onSecretInput)
$('label').addEventListener('input', () => { labelTouched = true })
$('login').addEventListener('input', () => { loginTouched = true })
$('login').addEventListener('change', refreshDestination)
$('site').addEventListener('change', refreshDestination)
$('group').addEventListener('change', renderFolders)

$('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter
  let parsed
  try {
    parsed = parsedInput()
  } catch (err) {
    return showMessage(message, err.message, 'error')
  }
  const payload = {
    secretOrUri: $('secret').value,
    algorithm: parsed.algorithm,
    digits: parsed.digits,
    period: parsed.period
  }
  if (target() === 'existing') {
    payload.existingItemId = Number($('existing-item').value)
  } else {
    if (!$('group').value) return showMessage(message, t('addChooseDestination'), 'error')
    Object.assign(payload, {
      label: $('label').value,
      login: $('login').value,
      url: $('site').value,
      password: $('password').value,
      folderId: Number($('folder').value)
    })
    if ($('save-rule').checked && destination?.suggestedRule) {
      payload.saveRule = { ...destination.suggestedRule, destination: $('group').value }
    }
  }
  if (button) button.disabled = true
  try {
    await send('addAuthenticator', payload)
    $('secret').value = ''
    $('password').value = ''
    $('parsed').textContent = ''
    showMessage(message, t('addSaved'), 'ok')
  } catch (err) {
    showMessage(message, err.message, 'error')
  } finally {
    if (button) button.disabled = false
  }
})

localizePage()
refreshDestination()
