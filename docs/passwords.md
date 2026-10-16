# Passwords in Omega Star

Saved logins, so people, Jev and agents can use real sites in live web tabs. This is Copper's
design (`~/exowatt/copper/docs/passwords.md`) ported to Rust and React:

| Piece | Where |
|---|---|
| Sources, imports, fills, agent tools | `crates/omega-vault` |
| The app: commands, events, the webviews, the plugin | `app/src-tauri/src/vault.rs` |
| Settings › Passwords | `app/src/shell/settings/PasswordsSection.tsx` |
| The picker and the save offer | `app/src/shell/vault/` (`VaultLayer.tsx`, `api.ts`, `state.ts`) |
| The page scripts | `crates/omega-vault/js/detect.js` (watch), `fill.js` (fill) |
| Settings keys | `passwords.*` in `omega/settings.ts` and `omega-core/src/settings.rs` |

## Sources

Omega Star keeps its password sources side by side. Fills merge every unlocked source; one
site + username shows once (a manager's copy wins over the keychain's: it carries the one-time
code, custom fields and the agent policy).

- **Omega Star's own store** (the default): each password in the OS keychain — service
  `Omega Star Passwords`, account `<host>|<user>` (macOS Keychain, Windows Credential Manager,
  Secret Service on Linux) — and the list of what is kept (site, username, dates; never a
  password) in `<app data>/passwords/logins.json` (0600), because the keychain can't be listed
  portably. No keychain (a headless Linux box) or `OMEGA_STAR_SECRETS=memory`: the passwords are
  kept in memory for the run, and Settings says so.
- **Bitwarden** through the official `bw` CLI.
- **1Password** through the official `op` CLI 2.x.

The CLIs are looked for at `OMEGA_STAR_BW_PATH` / `OMEGA_STAR_OP_PATH` (`none` = not
installed), `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, the login shell's PATH (a
GUI app is started without it), then the app's PATH. Children get the same PATH so `bw` finds
`node`. No secret is ever a CLI argument: passwords go through the environment
(`BW_PASSWORD`) or stdin (`op`), the Secret Key and tokens through the environment, items to
create or edit through stdin. Every call has a timeout; its output is zeroized when dropped.

**Save new passwords to** (`passwords.saveTo`: keychain | bitwarden | onepassword) chooses
where save offers go. A chosen manager that is locked (or a read-only 1Password service account)
sends saves to the keychain until it opens, and the line says so.

## Bitwarden

Install the CLI (`brew install bitwarden-cli`), then Settings › Passwords › Bitwarden: server,
email, master password, **Sign in**. `bw` gets an app-owned data directory,
`<app data>/passwords/bitwarden/` (0700, `BITWARDENCLI_APPDATA_DIR`), so it never reads or
changes the person's own `bw` setup.

Signing in runs `bw login EMAIL --passwordenv BW_PASSWORD --raw` **with its prompts on**
(`bitwarden/login.rs`, Copper's BitwardenLogin.swift): stdin/stdout/stderr are pipes, stderr is
watched for the prompt, and the code is written to stdin when the person has it. Every other
command runs with `BW_NOINTERACTION`.

- **Two-step login by email**: the email goes out once the password was accepted; the card
  says *Enter the code Bitwarden emailed*, with **Send again**.
- **Authenticator app / YubiKey**: *Enter your authenticator app code* / *Touch your YubiKey*.
- **Several methods**: the card lists them (Authenticator app, Email, YubiKey); the sign-in
  starts again with `--method N` (0, 1, 3) and the code step follows.
- **A new computer without two-step login**: Bitwarden emails a new-device code; same card.
- A refused code ends that `bw`; a fresh sign-in starts at once (a fresh email goes out) and the
  card says so. **Cancel** lets the waiting `bw` go; after ten minutes it is let go anyway.
- **API key** (an unattended computer): `bw login --apikey` with `BW_CLIENTID` /
  `BW_CLIENTSECRET` in the environment, then unlock with the master password.

After sign-in or unlock the session key is in process memory and — only while **Stay unlocked
between launches** (`passwords.stayUnlocked`, on by default) — in `<dir>/session` (0600), so the
vault opens with the app. `bw list items` / `bw list folders` are read once and every five
minutes into memory (logins, TOTP seeds, cards, identities, hidden fields), so a pick fills at
once. Those read only the CLI's local copy, so `bw sync` pulls from the server within a minute
of unlocking and every half hour after (a failed sync waits the half hour; it never counts as
use for the idle lock); one-time codes are computed locally (`totp.rs`, RFC 6238; `bw get totp` is the fallback).
**Lock** clears the key, its file and the cache; **Sign out** also forgets the account on this
computer. **Lock Bitwarden after** (`passwords.autoLockMinutes`, 0 = never) locks after that
many idle minutes. Saving a sign-in whose account is already in Bitwarden for the site
**updates that item's password** (`bw get item` → `bw edit item ID`, the item on stdin) instead
of adding a twin; new ones go through `bw create item` (stdin).

## 1Password

`brew install 1password-cli`, then Settings › Passwords › 1Password:

- **Unlock with 1Password** (offered when the app is installed): `op signin` asks the app,
  which shows its own Touch ID sheet; nothing secret passes through Omega Star. Needs
  1Password › Settings › Developer › *Integrate with 1Password CLI*.
- **Account password**: `op signin --account <id> --raw`, the password on stdin; a new account
  with `op account add --signin --raw` (Secret Key through `OP_SECRET_KEY`). The session token
  goes to later calls as `OP_SESSION_<user id>`; Omega Star runs `op whoami` every four minutes
  (op ends an idle password session after 30 minutes) and locks cleanly when it has ended.
- **Service account**: an `ops_…` token as `OP_SERVICE_ACCOUNT_TOKEN`; read-only unless it may
  create items in a vault.

Kept in `<app data>/passwords/1password/` (0600): `session` (with stay unlocked),
`service-account`, and `state.json` (mode and account, never a token). On unlock: `op vault
list`, `op item list --categories Login,Password,Credit Card,Identity`, then details in
batches of 25 through `op item get - --reveal` (specifiers on stdin). New logins go to the vault
chosen under **New logins go to** (default Private / Personal / Employee). A save for an
account already in 1Password edits it (`op item edit ID`, the item on stdin).

## Using Copper's connections, and importing

**Use Copper's Bitwarden** (shown when Copper is signed in to `bw` here): Copper's CLI data
(`~/Library/Application Support/Copper/bitwarden/data.json`, or `~/.local/share/copper/bitwarden`
for Copper on Linux) is copied into Omega Star's own folder — two CLIs never share one folder —
and, when Copper keeps a session (its *stay unlocked*), that session too, so the vault opens
without the master password. Otherwise unlock with the master password: no new sign-in, no
two-step code. A `data.json` caught while Copper's `bw` rewrites it is read again, never copied
half. Both copies keep working side by side: `bw` keeps the unlocked key in each folder's own
`data.json` (`__PROTECTED__<id>_user_auto`, encrypted with that session), and Bitwarden's
refresh tokens are reusable rather than rotated (`RefreshTokenUsage = ReUse` in
bitwarden/server's `ApiClient.cs`), so one copy refreshing doesn't sign the other out. Checked
on a real Mac on 2026-10-15 (macOS 26.6, `bw` 2026.6.0): after the copy, `bw status` in Omega
Star's folder said *unlocked* (*locked* without the session) and listed the whole vault, and
Copper's `bw status` stayed *unlocked*. The copy carries Copper's last sync; Omega Star's own
sync (above) brings it up to date. Agents do the same with `omega_vault_connect_copper`.

**1Password** needs nothing copied: `op` keeps its accounts in its own config, so an account
Copper added is already listed; the app integration works the same for both.

**Import** (Settings › Passwords › Import; `import/`, one module per maker) reads a file once,
off the main thread, into Omega Star's store and says what happened in one sentence: *N added,
N updated, N already here, N skipped (no site or no password)*. Formats:

- **From Copper**: Copper's *Export to a CSV file* (Chrome's columns). On macOS, **Read from the
  keychain…** also reads Copper's own items: internet passwords labelled `Copper`
  (`kSecAttrServer` = site, `kSecAttrAccount` = user), listed with `security dump-keychain`
  (attributes only, no prompt) and read with `security find-internet-password -s HOST -a USER
  -l Copper -w`. Copper's items trust only Copper, so **macOS asks once per password**; three
  refusals in a row stop it. For many passwords the CSV is the better way.
- **From Bitwarden**: JSON (plain, or protected with a file password — PBKDF2-SHA256 or
  Argon2id → HKDF → AES-256-CBC + HMAC, checked against Bitwarden's published vectors) or CSV.
  An export locked to a Bitwarden account is refused with how to export instead.
- **From 1Password**: `.1pux` (its `export.data`: logins and password items, archived skipped)
  or CSV.
- **From a browser**: Chrome, Arc, Safari / Apple Passwords, Firefox CSVs — any file whose
  header names a site, a username and a password column (Copper's spellings). UTF-8 with or
  without a BOM, UTF-16, Latin-1.

One-time-code seeds and notes in a file aren't kept (the sentence says so).

## Fills: the picker, the save offer

**The watcher** (`js/detect.js`) reports focus on a sign-in, one-time-code, card or address
field, a sign-in being sent (with the username and password, for the save offer only), and the
password box going away afterwards (the sign-in went through).

- **Live web tabs** (child webviews `web-t-…`, `src/webtabs.rs`) and `webview_open` windows
  (`web-<hash>`): the `omega-vault` plugin evaluates the watcher on every page load and the page
  reports through `plugin:omega-vault|page_event`, the one command those remote origins may call
  (`capabilities/vault-web.json`). The site is **always the webview's URL host**, never what the
  page says.
- **Omega Star's own pages** (the main window): the shell runs the same watcher, *scoped*: only
  fields inside an element with `data-omega-site="<host>"` count (a page's own sign-in form,
  naming the site it signs in to), so the shell's own password boxes (Settings) are never
  offered or reported. Anything inside `data-omega-vault-ignore` never counts.

**The picker** (`VaultLayer`): under the field for Omega Star's own pages; docked at the top of
the window for a web tab (a native webview draws over the shell). It lists usernames for the
site (the page's own username first, then this exact host, then most recently used), *Code for
…* rows on a one-time-code box, cards (`•••• 1234`) and addresses (city, country) when **Fill
addresses and cards** (`passwords.fillEverything`) is on, and *Unlock Bitwarden…* /
*Unlock 1Password…* for a locked manager. A pick calls `vault_fill`; Rust reads the secret and
evaluates `js/fill.js` with it in that webview — the value goes from Rust straight into the
field, never through the shell. A login is only ever filled into its own site.

**The save offer**: after a sent sign-in whose password box goes away (or a new page on the same
site), unless that exact password is already saved: *Save the password for X on site?* — **Save
to …** / **Update in …** (the account is already in that source), **Never for this site**
(listed under *Sites never asked*), **Not now**. Off with `passwords.offerToSave`.

**The hook for web-tab code** (`app/src-tauri/src/vault.rs`):

```rust
// Fill a saved login into the webview `label`, which must be on `expected_origin`.
vault::fill_webview(&app, "web-t-abc", "https://github.com", "bw:<item id>", "password" | "otp", submit) -> Result<FillReport, String>
```

`FillReport` is `{filled, fields, submitted, site, error?}` — never a value. The watcher needs no
change in the web-tab builder (the plugin injects it after load); to watch earlier (before the
page's own scripts), add `.initialization_script(omega_vault::fill::web_init_script())` to the
web tab's `WebviewBuilder`.

## Agents

| Tool | What it returns |
|---|---|
| `omega_vault_status` | sources (keychain / Bitwarden / 1Password: state, account, counts), where saves go, `agentAccess`, how many are shared. No values. |
| `omega_vault_list {tab?, host?, query?}` | site + username (+ source, has-code) of the accounts agents may use; how many more are saved but not shared. |
| `omega_sign_in {tab?, account?, what?: password\|otp, submit?}` | fills in-process; `{filled, account, host, source \| what, submitted}`, or `candidates` (usernames) when several match. |
| `omega_autofill {tab?, kind: card\|identity, name?, submit?}` | fills in-process; `{filled, fields, item, submitted}`, or `candidates` (names). |
| `omega_vault_connect_copper {}` | Settings' **Use Copper's** (Bitwarden): copies Copper's sign-in and kept session into Omega Star's folder; `{connected, unlocked, bitwarden: {state, email, server, lastSync, counts}}`. Nothing secret in or out; a no-op while unlocked; refused while signed in to another account. |

The list and fill tools work only when **Settings › Passwords › Agents** (`passwords.agentAccess`) allows it:

- `off` (default): sign-in, list and autofill refuse, pointing at Settings.
- `shared`: accounts shared one by one in the list (the switch beside each), items in a
  Bitwarden folder or 1Password vault named `Agents`, or tagged `omega-agent` (Copper's
  `copper-agent` works too).
- `all`: everything.

A custom field `omega-agent: deny` (or `copper-agent: deny`) always wins. `agentAccess` is a
person's setting: `omega_settings_set` refuses it (`omega_core::settings::agent_may_patch`), and
the per-account shares live in `<app data>/passwords/state.json`, which no tool writes. With
`submit: false` the password stays in the page: don't read that page with `page_snapshot` /
`page_text` afterwards.

## Settings › Passwords

Saving (where, offer to save, fill addresses and cards, stay unlocked, auto-lock), Bitwarden,
1Password, Import, Agents, Saved logins (search; per-account agent switch; **Copy** — Rust puts
the password on the clipboard and clears it after 30 s if unchanged; **Delete** for Omega Star's
own), Sites never asked. Deep link: `omega:open-settings` `{section: "passwords"}` (aliases
`vault`, `logins`, `bitwarden`, `1password`).

Commands: `vault_status`, `vault_list {query}`, `vault_delete {id}`, `vault_share {id, on}`,
`vault_never {host, on}`, `vault_save {host, user, password, to?}`, `vault_copy_password {id}`,
`vault_page_event {event}`, `vault_fill {label, id, what, submit}`, `vault_offer_answer {id,
action, to?}`, `vault_import {path, hint, password?}`, `vault_copper_info`,
`vault_copper_bitwarden {session}`, `vault_copper_keychain`, `vault_bw_server`,
`vault_bw_login`, `vault_bw_code`, `vault_bw_apikey`, `vault_bw_unlock`, `vault_bw_action
{cancel|lock|logout|sync|refresh}`, `vault_op_signin {how: app|password|add|service|unlock}`,
`vault_op_action {lock|signout|sync|refresh}`, `vault_op_save_vault`. Events: `vault`
(VaultStatus), `vault_ui` (picker | closePicker | offer). None carries a secret.

Screenshots in a browser: `?vault=demo` (Bitwarden unlocked, logins, 1Password locked),
`?vault=code` (an emailed code pending), `?vault=empty`; `&vaultPop=picker | webpicker | offer`
shows the picker or the save offer.

## Not done yet

- **Copy password behind Touch ID**: copying doesn't ask for the Mac's owner yet (it needs a
  LocalAuthentication binding); the clipboard is cleared after 30 s.
- Cross-origin sign-in iframes inside a web page aren't watched or filled (main frame only).
- Copper's Bitwarden *Sites never asked* and agent shares aren't imported.

## Testing

`cargo test -p omega-vault`: the store, matching, TOTP vectors, both CLIs against fake `bw` /
`op` (`tests/bin/fake-bw`, `fake-op`, python3: every two-step path, unlock, list, lock,
stay-unlocked, saves on stdin, and that no secret was ever an argument), import parsers over
`tests/fixtures/import/` (made-up values), Copper discovery over fake folders and a fake
keychain dump, the agent tools against a fake web tab (no password crosses MCP). `npx vitest
run src/shell/vault src/omega/settings.passwords.test.ts`: the page scripts in jsdom and the
section's states. Never use a real account or secret in a test or a report.
