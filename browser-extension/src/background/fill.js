// Function injected into the page with chrome.scripting.executeScript, only after the
// user clicked "Preencher". It must stay self-contained (no imports, no closure).
// It refuses to run when the page changed origin since the click.

export function fillInPage(payload) {
  if (location.origin !== payload.origin) return { ok: false, reason: 'origin_changed' }

  const isVisible = (el) => {
    if (el.disabled || el.readOnly) return false
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
  }
  const setValue = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    el.focus()
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const textTypes = ['text', 'email', 'tel', 'number', '']
  const inputs = [...document.querySelectorAll('input')].filter(isVisible)

  if (payload.kind === 'login') {
    let filled = 0
    const password = inputs.find((el) => el.type === 'password')
    const scope = password?.form ? inputs.filter((el) => el.form === password.form) : inputs
    const before = password ? scope.slice(0, scope.indexOf(password)) : scope
    const username = before.reverse().find((el) =>
      textTypes.includes(el.type) &&
      (/user|login|email|mail|cpf|conta|account|name/i.test(`${el.name} ${el.id} ${el.autocomplete} ${el.placeholder}`) ||
        el.autocomplete === 'username' || el.type === 'email' || Boolean(password))
    )
    if (username && payload.username) {
      setValue(username, payload.username)
      filled++
    }
    if (password && payload.password) {
      setValue(password, payload.password)
      filled++
    }
    return { ok: filled > 0, reason: filled > 0 ? '' : 'no_field' }
  }

  if (payload.kind === 'otp') {
    const code = String(payload.code)
    // Split inputs: one box per digit.
    const boxes = inputs.filter((el) => textTypes.includes(el.type) && Number(el.maxLength) === 1)
    if (boxes.length >= code.length) {
      code.split('').forEach((digit, i) => setValue(boxes[i], digit))
      return { ok: true, reason: '' }
    }
    const hint = /one-time|otp|totp|2fa|mfa|two.?factor|token|verif|c[oó]digo|code|pin/i
    const candidates = inputs.filter((el) => textTypes.includes(el.type))
    const field =
      candidates.find((el) => el.autocomplete === 'one-time-code') ||
      candidates.find((el) => hint.test(`${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') ?? ''}`)) ||
      (document.activeElement instanceof HTMLInputElement && isVisible(document.activeElement) ? document.activeElement : null) ||
      (candidates.length === 1 ? candidates[0] : null)
    if (!field) return { ok: false, reason: 'no_field' }
    setValue(field, code)
    return { ok: true, reason: '' }
  }

  return { ok: false, reason: 'unknown_kind' }
}
