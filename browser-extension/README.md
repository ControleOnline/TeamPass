# TeamPass Authenticator (Chrome extension)

Manifest V3 extension in plain JavaScript (no bundler, no dependency) that uses **your own
TeamPass** as authenticator (TOTP codes) and password vault in the browser. It replaces
authenticator extensions such as "Authenticator": the TOTP secrets stay in TeamPass, shared by
folder permissions, and the extension only asks TeamPass for the current code.

Issue: ControleOnline/TeamPass#3.

## What it does (MVP)

- **Popup**
  - Selector at the top: **Pessoal / each company / Todas**. The last choice is remembered
    (only the choice is stored, nothing secret).
  - Search by name, login or site (case and accent insensitive).
  - **Autenticadores**: the items with a TOTP that you can read, with the current code, the
    time left, **Copiar** and **Preencher** (fills the code in the active tab). Items of the open
    site come first.
  - **Neste site**: the items whose URL matches the active tab, with **Preencher login** (login +
    password) and **Preencher 2FA**. Nothing is ever filled without a click.
- **Adicionar autenticador** (opens a page): paste the `otpauth://` URI (the text of the QR code)
  or type the secret. It is sent **once** to TeamPass over HTTPS and saved in a new item, or added
  to an existing item of the same site. The destination (Pessoal or a company folder) is suggested
  by your destination rules; when no rule matches you choose, and can save the answer as a rule.
- **Options**: TeamPass address, login mode, idle timeout, company names, destination rules.

## Server requirements

- TeamPass with the REST API enabled for your user (Settings → API), reachable over **HTTPS with a
  trusted certificate** matching the address.
- Endpoints used: `POST /api/index.php/authorize` (or `authorizeToken` for SSO users),
  `POST auth/logout`, `GET folder/writableFolders`, `GET item/findByUrl`, `GET item/getOtp`,
  `GET item/get?omit_totp=1`, `POST item/create`, `PUT item/update`, and **`GET item/otpItems`**.
- `item/otpItems` and `omit_totp` were added in this same change (PHP, in `app/api`). On a server
  without them the extension still works, but:
  - the Autenticadores list shows only the items of the open site (from `item/findByUrl`);
  - when filling a login, an older server also returns the TOTP secret in `item/get`; the
    extension drops it at once, but it did travel. Deploy the server change to avoid that.
- TeamPass administrators have no access to items through the API (TeamPass rule): use a regular
  user account.

## Install (unpacked, for testing)

1. `chrome://extensions` → enable **Developer mode**.
2. **Load unpacked** → choose this `browser-extension/` directory.
3. Open the extension options, type the TeamPass address (e.g. `https://pass.example.com`), save
   and accept the permission Chrome asks for (access to that address only).
4. Click the extension icon and sign in with **your** TeamPass login, password and API key (the
   API key is in your TeamPass profile). SSO users choose "token pessoal" in the options and use a
   personal access token from their profile.
5. Optional: in the options, load the folders and name the companies (several root folders may
   share one company name), then add destination rules, for example:
   - exact e-mail `ana@gmail.com` → Pessoal
   - e-mail domain `controleonline.com` → Empresa: Controle Online
   - site `painel.locaweb.com.br` → Empresa: Infra

   Order: site rule > exact e-mail > e-mail domain > ask.

After changing files, use **Reload** on `chrome://extensions`.

## Security model

- **Secrets only in the service worker's memory.** The JWT, passwords and TOTP codes live in
  variables of the service worker. They are never written to `chrome.storage`, IndexedDB,
  cookies or files. `chrome.storage.local` holds only: TeamPass address, your login name, login
  mode, idle timeout, company names, destination rules and the last selector choice
  (`src/lib/settings.js` refuses keys that look like secrets).
- **The TOTP secret never comes to the extension**: codes come from `item/getOtp`, the list from
  `item/otpItems` (no secret), and credentials are read with `omit_totp=1`. When you add an
  authenticator, the secret stays in the form only until it is sent, then the field is cleared.
- **Your password and API key** are sent to `authorize` once and not kept; the login fields are
  cleared as soon as you submit.
- **Session**: ends after the configured idle time (default 15 min), when the JWT expires, on
  "Sair" (the server-side API session is revoked with `auth/logout`), when the browser closes,
  and when Chrome stops the service worker. A new login is then needed.
- **HTTPS only, one origin only**: the address must be `https://`; the host permission is
  requested for that origin only (`optional_host_permissions`), and removed when you change it.
  Requests send no cookies and refuse redirects.
- **Fill only on click, only on HTTPS pages.** If the item's site does not match the tab, the
  popup asks before filling. The injected code checks that the page is still on the same origin.
- Messages are accepted only from the extension's own pages. No content script runs in pages.
- **No logging, no telemetry**: there is no `console.*` in the code (checked in CI) and no request
  to anything but your TeamPass.
- Permissions: `storage`, `activeTab` (the tab where you clicked the icon), `scripting` (fill),
  `alarms` (idle check), `clipboardWrite` (copy), and the optional host permission of your
  TeamPass.

## Languages and theme

- Every text on screen comes from `_locales/<lang>/messages.json` (`pt_BR` and `en`;
  `default_locale` is `en`). Pages mark nodes with `data-i18n`, `data-i18n-title` and
  `data-i18n-placeholder`; scripts call `t(key, ...values)` from `src/lib/i18n.js`. The
  manifest uses `__MSG_*__`. A new text = one key in **both** files.
- Colors are CSS variables declared once in `src/styles.css`, with a light value and a dark
  value (`prefers-color-scheme: dark`). Rules only use `var(--token)`.
- `test/i18n.test.js` fails on text outside the locale files, a key missing in a locale, or a
  hardcoded color.

## Tests

```bash
cd browser-extension
npm test        # node --test with a chrome.i18n stub (pt_BR), no dependency to install
```

Pure logic is covered: domain matching, `otpauth://` parsing, destination rules, company
groups, search, session/idle rules, settings sanitization and the API client (with a fake fetch).
CI: `.github/workflows/browser-extension.yml`.

## Not in this MVP (TODO)

- **Import from the "Authenticator" extension export**: the export file is on the owner's PC; the
  import (parse the export, create one TeamPass item per account, report counts before/after
  without showing secrets, keep no copy of the file) will be done there.
- Read the QR code from the screen (today: paste the `otpauth://` text).
- Offer to save/update a password after a login form is submitted; password generator.
- Import of the Google Password Manager CSV.
- Admin-defined default rules in TeamPass (today the rules are per browser profile, in the options).
- Fill inside iframes; clear the clipboard after copying.
- Packaging and publication (unlisted Chrome Web Store item or internal distribution), icons.
