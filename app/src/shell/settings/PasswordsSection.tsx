// Settings › Passwords (Copper's Settings › Passwords): where saved logins live — Omega Star's
// own store in the OS keychain, Bitwarden through `bw`, 1Password through `op` — with their
// sign-ins (every two-step path), where saves go, imports (Copper, Bitwarden, 1Password, browser
// CSVs), the list of saved logins, and whether agents may use them. No password ever comes back
// from Rust; the ones typed here go to Rust once and are cleared from the form.

import { useEffect, useId, useState, type ReactNode } from "react";
import { Copy, KeyRound, Search, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import type { PasswordAgentAccess, PasswordSaveTo } from "../../omega/settings";
import { useSettings } from "../agent/store";
import { useCopy } from "../agent/SettingsKit";
import { chooseFile, SOURCE_TITLE, vaultApi, type BwMethod, type BwOutcome, type CodePrompt, type ImportHint, type Listed, type VaultStatus } from "../vault/api";
import { reloadLogins, setView, useVault, type VaultView } from "../vault/state";
import { Card, Line, Seg, Switch } from "./Card";
import "../vault/vault.css";

/** One action at a time per card, its error shown under it; in a faked browser nothing runs. */
function useAct(v: VaultView) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null);
    setNote(null);
    if (v.faked) {
      setNote("A preview in the browser: nothing is signed in or saved here.");
      return;
    }
    setBusy(true);
    try {
      const r = await fn();
      if (r && typeof r === "object" && "keychain" in (r as object)) setView({ status: r as VaultStatus });
      if (done) setNote(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, note, act, setError, setNote };
}

function Field({ label, value, onChange, type = "text", placeholder, autoComplete = "off", onEnter }: { label: string; value: string; onChange(v: string): void; type?: string; placeholder?: string; autoComplete?: string; onEnter?(): void }) {
  const id = useId();
  return (
    <div className="row vault-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="field"
        type={type}
        autoComplete={autoComplete}
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        data-omega-vault-ignore=""
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && onEnter?.()}
      />
    </div>
  );
}

function Notes({ error, note }: { error: string | null; note: string | null }) {
  return (
    <>
      {error && <Problem>{error}</Problem>}
      {note && <p className="vault-note" role="status">{note}</p>}
    </>
  );
}

/** An error under a card: a glyph and the words in the error colour, no box. */
function Problem({ children }: { children: ReactNode }) {
  return (
    <p className="vault-note vault-problem" role="alert">
      <TriangleAlert size={13} aria-hidden /> {children}
    </p>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

export function promptLine(p: CodePrompt): string {
  if (p.kind === "newDevice") return "Bitwarden emailed a code to confirm this computer — enter it";
  if (p.method === 1) return "Enter the code Bitwarden emailed";
  if (p.method === 3) return "Touch your YubiKey";
  return "Enter your authenticator app code";
}

// ---------- Bitwarden ----------

function BitwardenCard({ v }: { v: VaultView }) {
  const b = v.status.bitwarden;
  const { busy, error, note, act } = useAct(v);
  const [server, setServer] = useState(b.server ?? "https://vault.bitwarden.com");
  const [email, setEmail] = useState(b.email ?? "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [methods, setMethods] = useState<BwMethod[] | null>(null);
  const [method, setMethod] = useState<number | undefined>(undefined);
  const [apiKey, setApiKey] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const copper = v.copper?.bitwarden;
  useEffect(() => {
    if (b.email && !email) setEmail(b.email);
  }, [b.email]); // eslint-disable-line react-hooks/exhaustive-deps

  const outcome = (o: BwOutcome) => {
    if (o.step === "signedIn") {
      setPassword("");
      setCode("");
      setMethods(null);
    } else if (o.step === "chooseMethod") setMethods(o.methods);
    else setMethods(null);
  };
  const signIn = (m?: number) =>
    act(async () => {
      setMethod(m);
      outcome(await vaultApi.bwLogin({ email, password, method: m, server }));
      setView({ status: await vaultApi.status() });
    });

  let body: ReactNode;
  if (b.state === "missing") {
    body = (
      <Line title="Not installed" sub="Omega Star uses Bitwarden's own command-line tool. Install it, then check again.">
        <InstallButton command="brew install bitwarden-cli" />
        <button type="button" className="btn" disabled={busy} onClick={() => act(() => vaultApi.bwAction("refresh"))}>
          Check again
        </button>
      </Line>
    );
  } else if (b.pending) {
    const p = b.pending;
    body = (
      <>
        <Line title={promptLine(p.prompt)} sub={`Signing in as ${p.email} · waits ${Math.ceil(p.expiresIn / 60)} more minutes`} />
        <Field label="Code" value={code} onChange={setCode} autoComplete="one-time-code" placeholder="123456" onEnter={() => code && act(async () => outcome(await vaultApi.bwCode(code)))} />
        <div className="row">
          <button type="button" className="btn primary" disabled={busy || !code.trim()} onClick={() => act(async () => outcome(await vaultApi.bwCode(code)))}>
            Continue
          </button>
          {(p.prompt.kind === "newDevice" || p.method === 1) && (
            <button type="button" className="btn" disabled={busy || !password} title={password ? "" : "Enter the master password again to send a new email"} onClick={() => signIn(method)}>
              Send again
            </button>
          )}
          <button type="button" className="btn ghost" disabled={busy} onClick={() => act(() => vaultApi.bwAction("cancel"))}>
            Cancel
          </button>
        </div>
      </>
    );
  } else if (methods) {
    body = (
      <>
        <Line title="Choose a two-step method" sub="Your account has several; the code step follows." />
        <div className="row">
          {methods.map((m) => (
            <button key={m.id} type="button" className="btn" disabled={busy} onClick={() => signIn(m.id)}>
              {m.name}
            </button>
          ))}
          <button type="button" className="btn ghost" onClick={() => setMethods(null)}>
            Back
          </button>
        </div>
      </>
    );
  } else if (b.state === "signedOut") {
    body = (
      <>
        {copper?.signedIn && (
          <Line title="Use Copper's Bitwarden" sub={`Copper is signed in${copper.email ? ` as ${copper.email}` : ""}${copper.server ? ` on ${copper.server}` : ""}. Its sign-in is copied into Omega Star's own folder${copper.hasSession ? " and opens without the master password" : "; unlock it with the master password"}.`}>
            <button type="button" className="btn" disabled={busy} onClick={() => act(() => vaultApi.copperBitwarden(copper.hasSession))}>
              Use Copper's
            </button>
          </Line>
        )}
        <Field label="Server" value={server} onChange={setServer} placeholder="https://vault.bitwarden.com" />
        {apiKey ? (
          <>
            <Field label="client_id" value={clientId} onChange={setClientId} placeholder="user.…" />
            <Field label="client_secret" value={clientSecret} onChange={setClientSecret} type="password" />
          </>
        ) : (
          <Field label="Email" value={email} onChange={setEmail} type="email" autoComplete="off" />
        )}
        <Field label="Master password" value={password} onChange={setPassword} type="password" onEnter={() => !apiKey && email && password && signIn()} />
        <div className="row">
          {apiKey ? (
            <button
              type="button"
              className="btn primary"
              disabled={busy || !clientId || !clientSecret || !password}
              onClick={() => act(async () => (await vaultApi.bwServer(server).catch(() => null), await vaultApi.bwApiKey(clientId, clientSecret, password)))}
            >
              Sign in with the API key
            </button>
          ) : (
            <button type="button" className="btn primary" disabled={busy || !email || !password} onClick={() => signIn()}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          )}
          <button type="button" className="btn ghost" onClick={() => setApiKey(!apiKey)}>
            {apiKey ? "Use email instead" : "Use an API key"}
          </button>
        </div>
      </>
    );
  } else if (b.state === "locked") {
    body = (
      <>
        <Line title={`Locked${b.email ? ` · ${b.email}` : ""}`} sub={b.server ?? undefined}>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => act(() => vaultApi.bwAction("logout"))}>
            Sign out
          </button>
        </Line>
        <Field label="Master password" value={password} onChange={setPassword} type="password" onEnter={() => password && act(async () => (await vaultApi.bwUnlock(password), setPassword("")))} />
        <div className="row">
          <button type="button" className="btn primary" disabled={busy || !password} onClick={() => act(async () => (await vaultApi.bwUnlock(password), setPassword("")))}>
            Unlock
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <Line
        title={`Unlocked · ${b.email ?? ""}`}
        sub={`${b.loading ? "Loading your vault… · " : ""}${b.counts.logins} logins, ${b.counts.cards} cards, ${b.counts.identities} identities · synced ${when(b.lastSync)}${b.server ? ` · ${b.server}` : ""}`}
      >
        <button type="button" className="btn" disabled={busy} onClick={() => act(() => vaultApi.bwAction("sync"))}>
          Sync now
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => act(() => vaultApi.bwAction("lock"))}>
          Lock
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => act(() => vaultApi.bwAction("logout"))}>
          Sign out
        </button>
      </Line>
    );
  }
  return (
    <Card title="Bitwarden" id="passwords.bitwarden">
      {body}
      <Notes error={error ?? b.error} note={note} />
    </Card>
  );
}

// ---------- 1Password ----------

function OnePasswordCard({ v }: { v: VaultView }) {
  const o = v.status.onepassword;
  const { busy, error, note, act } = useAct(v);
  const [account, setAccount] = useState(o.account?.userId ?? o.accounts[0]?.userId ?? "");
  const [password, setPassword] = useState("");
  const [adding, setAdding] = useState(false);
  const [address, setAddress] = useState("my.1password.com");
  const [email, setEmail] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [token, setToken] = useState("");
  const clear = () => (setPassword(""), setSecretKey(""), setToken(""));

  let body: ReactNode;
  if (o.state === "missing") {
    body = (
      <Line title="Not installed" sub="Omega Star uses 1Password's own command-line tool. Install it, then check again.">
        <InstallButton command="brew install 1password-cli" />
        <button type="button" className="btn" disabled={busy} onClick={() => act(() => vaultApi.opAction("refresh"))}>
          Check again
        </button>
      </Line>
    );
  } else if (o.state === "unlocked") {
    body = (
      <>
        <Line
          title={`Unlocked · ${o.account?.email ?? ""}`}
          sub={`${o.loading ? "Loading your 1Password vault… · " : ""}${o.counts.logins} logins, ${o.counts.cards} cards, ${o.counts.identities} identities · ${o.mode === "app" ? "through the 1Password app" : o.mode === "service" ? "service account" : "account password"}`}
        >
          <button type="button" className="btn" disabled={busy} onClick={() => act(() => vaultApi.opAction("sync"))}>
            Sync now
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => act(() => vaultApi.opAction("lock"))}>
            Lock
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => act(() => vaultApi.opAction("signout"))}>
            Sign out
          </button>
        </Line>
        <Line title="New logins go to" sub={o.saveVault ? undefined : "This account may create nothing (a read-only token): saves stay in the keychain"}>
          {o.vaults.length > 0 && (
            <select className="field" aria-label="1Password vault for new logins" value={o.saveVault?.id ?? ""} onChange={(e) => act(() => vaultApi.opSaveVault(e.target.value))}>
              {o.vaults.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
        </Line>
      </>
    );
  } else {
    body = (
      <>
        {o.state === "locked" && o.account && <Line title={`Locked · ${o.account.email}`} sub={o.account.url} />}
        {o.appInstalled && (
          <Line title="Unlock with the 1Password app" sub="The app asks with its own Touch ID sheet; no password passes through Omega Star. Needs 1Password › Settings › Developer › Integrate with 1Password CLI.">
            <button type="button" className="btn primary" disabled={busy || o.signingIn} onClick={() => act(() => vaultApi.opSignin({ how: "app", account: account || undefined }))}>
              {o.signingIn ? "Waiting for 1Password…" : "Unlock with 1Password"}
            </button>
          </Line>
        )}
        {o.accounts.length > 0 && !adding && (
          <>
            {o.accounts.length > 1 && (
              <div className="row vault-field">
                <label>Account</label>
                <select className="field" aria-label="1Password account" value={account} onChange={(e) => setAccount(e.target.value)}>
                  {o.accounts.map((a) => (
                    <option key={a.userId} value={a.userId}>
                      {a.email} · {a.url}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <Field label="Account password" value={password} onChange={setPassword} type="password" />
            <div className="row">
              <button type="button" className="btn" disabled={busy || !password} onClick={() => act(async () => (await vaultApi.opSignin({ how: "password", account: account || undefined, password }), clear()))}>
                Sign in
              </button>
              <button type="button" className="btn ghost" onClick={() => setAdding(true)}>
                Add another account
              </button>
            </div>
          </>
        )}
        {(adding || o.accounts.length === 0) && (
          <>
            <Field label="Sign-in address" value={address} onChange={setAddress} />
            <Field label="Email" value={email} onChange={setEmail} type="email" />
            <Field label="Secret Key" value={secretKey} onChange={setSecretKey} type="password" placeholder="A3-…" />
            <Field label="Password" value={password} onChange={setPassword} type="password" />
            <div className="row">
              <button type="button" className="btn" disabled={busy || !email || !secretKey || !password} onClick={() => act(async () => (await vaultApi.opSignin({ how: "add", address, email, secretKey, password }), clear(), setAdding(false)))}>
                Add and sign in
              </button>
              {o.accounts.length > 0 && (
                <button type="button" className="btn ghost" onClick={() => setAdding(false)}>
                  Back
                </button>
              )}
            </div>
          </>
        )}
        <Field label="Service account" value={token} onChange={setToken} type="password" placeholder="ops_… (a computer nobody sits at)" />
        {token && (
          <div className="row">
            <button type="button" className="btn" disabled={busy} onClick={() => act(async () => (await vaultApi.opSignin({ how: "service", token }), clear()))}>
              Connect the token
            </button>
          </div>
        )}
      </>
    );
  }
  return (
    <Card title="1Password" id="passwords.onepassword">
      {body}
      <Notes error={error ?? o.error} note={note} />
    </Card>
  );
}

// ---------- imports ----------

const IMPORTS: { hint: ImportHint; title: string; sub: string; extensions: string[] }[] = [
  { hint: "copper", title: "From Copper", sub: "Copper's Export to a CSV file (Settings › Passwords › Export…)", extensions: ["csv"] },
  { hint: "bitwarden", title: "From Bitwarden", sub: "A Bitwarden export: JSON (plain or with a file password) or CSV", extensions: ["json", "csv"] },
  { hint: "onePassword", title: "From 1Password", sub: "A 1Password export: .1pux or CSV", extensions: ["1pux", "csv"] },
  { hint: "browser", title: "From a browser", sub: "Chrome, Arc, Safari / Apple Passwords or Firefox's passwords CSV", extensions: ["csv"] },
];

function ImportCard({ v }: { v: VaultView }) {
  const { busy, error, note, act, setNote } = useAct(v);
  const [locked, setLocked] = useState<{ path: string; hint: ImportHint } | null>(null);
  const [filePassword, setFilePassword] = useState("");
  const run = (path: string, hint: ImportHint, pw?: string) =>
    act(async () => {
      const s = await vaultApi.importFile(path, hint, pw);
      setLocked(s.needsPassword ? { path, hint } : null);
      setFilePassword("");
      setNote(s.sentence);
      await reloadLogins();
    });
  const kc = v.copper?.keychain;
  return (
    <Card title="Import" id="passwords.import">
      {IMPORTS.map((i) => (
        <Line key={i.hint} title={i.title} sub={i.sub}>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              v.faked
                ? act(async () => {})
                : chooseFile(`Import passwords · ${i.title.replace("From ", "")}`, i.extensions).then(
                    (p) => void (p && run(p, i.hint)),
                    (e) => setNote(String(e)),
                  )
            }
          >
            Choose File…
          </button>
        </Line>
      ))}
      {kc?.available && (
        <Line title="Copper's saved passwords" sub={`Read ${kc.count ?? "the"} logins Copper keeps in the macOS keychain. macOS asks once per password (they only trust Copper) — for many, export a CSV from Copper instead.`}>
          <button type="button" className="btn" disabled={busy} onClick={() => act(async () => (setNote((await vaultApi.copperKeychain()).sentence), await reloadLogins()))}>
            Read from the keychain…
          </button>
        </Line>
      )}
      {locked && (
        <>
          <Field label="File password" value={filePassword} onChange={setFilePassword} type="password" onEnter={() => filePassword && run(locked.path, locked.hint, filePassword)} />
          <div className="row">
            <button type="button" className="btn primary" disabled={busy || !filePassword} onClick={() => run(locked.path, locked.hint, filePassword)}>
              Import
            </button>
          </div>
        </>
      )}
      <Notes error={error} note={note} />
      <p className="vault-note muted">Imports go into Omega Star's own store. An export file can be read by anyone who has it: delete it when you're done.</p>
    </Card>
  );
}

// ---------- the list ----------

function LoginsCard({ v, sharing }: { v: VaultView; sharing: boolean }) {
  const { busy, error, note, act } = useAct(v);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [site, setSite] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = v.logins.filter((l) => words.every((w) => `${l.host} ${l.user} ${l.name}`.toLowerCase().includes(w)));
  const share = (l: Listed, on: boolean) =>
    act(async () => {
      await vaultApi.share(l.id, on);
      await reloadLogins();
    });
  return (
    <Card title={`Saved logins · ${v.logins.length}`} id="passwords.list">
      <div className="row vault-search">
        <Search size={13} aria-hidden />
        <input className="field" type="search" aria-label="Search saved logins" placeholder="Search sites and usernames" value={query} data-omega-vault-ignore="" onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className="btn" onClick={() => setAdding(!adding)}>
          {adding ? "Cancel" : "Add a password"}
        </button>
      </div>
      {adding && (
        <>
          <Field label="Site" value={site} onChange={setSite} placeholder="example.com" />
          <Field label="Username" value={user} onChange={setUser} />
          <Field label="Password" value={password} onChange={setPassword} type="password" />
          <div className="row">
            <button type="button" className="btn primary" disabled={busy || !site || !password} onClick={() => act(async () => (await vaultApi.save(site, user, password), setPassword(""), setAdding(false), await reloadLogins()), "Saved")}>
              Save to {SOURCE_TITLE[v.status.saveTarget]}
            </button>
          </div>
        </>
      )}
      {shown.length === 0 ? (
        <p className="vault-empty muted">{v.logins.length ? `Nothing matches “${query}”.` : "No saved logins yet. Sign in to a password manager above, import a file, or save one when you sign in to a site."}</p>
      ) : (
        <ul className="vault-list" aria-label="Saved logins">
          {shown.map((l) => (
            <li key={l.id} className="vault-row">
              <KeyRound size={14} aria-hidden className="vault-row-icon" />
              <div className="vault-row-text">
                <div className="vault-row-site">
                  {l.host}
                  {l.hasTotp && <span className="pill vault-tag" title="Has a one-time code">2FA</span>}
                </div>
                <div className="vault-row-user muted">
                  {l.user || "(no username)"} · {SOURCE_TITLE[l.source]}
                  {l.folder ? ` · ${l.folder}` : ""}
                </div>
              </div>
              {sharing && (
                <span className="vault-share" title={l.agentHint === "deny" ? "Marked omega-agent: deny" : l.agentHint === "allow" ? "In a folder or vault named Agents" : "Let agents sign in with it"}>
                  <ShieldCheck size={13} aria-hidden />
                  <Switch label={`Agents may use ${l.host} · ${l.user}`} checked={l.shared} disabled={l.agentHint !== "none" || busy} onChange={(on) => share(l, on)} />
                </span>
              )}
              <button type="button" className="btn icon ghost" title="Copy the password (cleared from the clipboard after 30 s)" aria-label={`Copy the password for ${l.host}`} disabled={busy} onClick={() => act(() => vaultApi.copyPassword(l.id), "Copied — the clipboard clears in 30 s")}>
                <Copy size={14} />
              </button>
              {l.source === "keychain" && (
                <button type="button" className="btn icon ghost" title="Delete" aria-label={`Delete ${l.host} · ${l.user}`} disabled={busy} onClick={() => act(async () => (await vaultApi.remove(l.id), await reloadLogins()))}>
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Notes error={error} note={note} />
    </Card>
  );
}

// ---------- the section ----------

const AUTO_LOCK: [string, string][] = [["0", "Never"], ["5", "5 min"], ["15", "15 min"], ["60", "60 min"]];

export function PasswordsSection() {
  const v = useVault();
  return v.unavailable ? <BrowserPasswords /> : <VaultPasswords v={v} />;
}

/** In a browser there is no keychain, no `bw`/`op` and no field watcher: say where logins are filled. */
function BrowserPasswords() {
  return (
    <div className="set-page vault-page" aria-label="Passwords settings">
      <Card title="In a browser" id="passwords.browser">
        <Line title="Your browser fills passwords here" sub="Sites you open from Omega Star in a browser tab are filled by this browser's own password manager, or your Bitwarden or 1Password extension." />
        <Line
          title="Omega Star's saved logins are in the desktop app"
          sub="Its keychain store, Bitwarden and 1Password sign-ins, imports, and agent sign-ins need the Omega Star desktop app on your computer. Nothing is saved or imported in a browser."
        />
      </Card>
    </div>
  );
}

function VaultPasswords({ v }: { v: VaultView }) {
  const [s, patch] = useSettings();
  const { error, act } = useAct({ ...v, faked: false });
  if (!s) return null;
  const p = s.passwords;
  const set = (x: Partial<typeof p>) => act(() => patch({ passwords: x }));
  const st = v.status;
  const lockedTarget = p.saveTo !== "keychain" && st.saveTarget === "keychain";
  return (
    <div className="set-page vault-page" aria-label="Passwords settings">
      <Card title="Saving" id="passwords.saving">
        <Line title="Omega Star's passwords" sub={st.keychain.backend === "keychain" ? `${st.keychain.count} kept in the OS keychain` : `${st.keychain.count} saved for this session only (no keychain here)`} />
        <Line title="Save new passwords to" sub={lockedTarget ? `${SOURCE_TITLE[p.saveTo]} isn't open — saves go to the keychain until it is` : "Fills always use every unlocked source"}>
          <Seg<PasswordSaveTo> label="Save new passwords to" value={p.saveTo} options={[["keychain", "Keychain"], ["bitwarden", "Bitwarden"], ["onepassword", "1Password"]]} onChange={(saveTo) => set({ saveTo })} />
        </Line>
        <Line title="Offer to save passwords" sub="After a sign-in goes through. Updates the saved password if the account already exists">
          <Switch label="Offer to save passwords" checked={p.offerToSave} onChange={(offerToSave) => set({ offerToSave })} />
        </Line>
        <Line title="Fill addresses and cards" sub="The picker also offers identities and cards from Bitwarden and 1Password">
          <Switch label="Fill addresses and cards" checked={p.fillEverything} onChange={(fillEverything) => set({ fillEverything })} />
        </Line>
        <Line title="Stay unlocked between launches" sub="Keeps you unlocked in a private file on this computer; off: unlock once per launch">
          <Switch label="Stay unlocked between launches" checked={p.stayUnlocked} onChange={(stayUnlocked) => set({ stayUnlocked })} />
        </Line>
        <Line title="Lock Bitwarden after" sub="Minutes without use">
          <Seg label="Lock Bitwarden after" value={String(p.autoLockMinutes)} options={AUTO_LOCK} onChange={(m) => set({ autoLockMinutes: Number(m) })} />
        </Line>
        {error && <Problem>{error}</Problem>}
      </Card>
      <BitwardenCard v={v} />
      <OnePasswordCard v={v} />
      <ImportCard v={v} />
      <Card title="Agents" id="passwords.agents">
        <Line
          title="Agents may use saved accounts"
          sub={
            p.agentAccess === "off"
              ? "Off: agents can't sign in or fill forms for you. Agents never see a password either way — Omega Star fills it in."
              : p.agentAccess === "shared"
                ? `Only accounts shared below, or kept in a Bitwarden folder / 1Password vault named Agents · ${st.shared} shared`
                : "Every saved account, except ones you've marked “omega-agent: deny”"
          }
        >
          <Seg<PasswordAgentAccess> label="Agents may use saved accounts" value={p.agentAccess} options={[["off", "Off"], ["shared", "Shared only"], ["all", "All"]]} onChange={(agentAccess) => set({ agentAccess })} />
        </Line>
      </Card>
      <LoginsCard v={v} sharing={p.agentAccess === "shared"} />
      {st.never.length > 0 && (
        <Card title="Sites never asked" id="passwords.never">
          {st.never.map((h) => (
            <Line key={h} title={h}>
              <button type="button" className="btn ghost" onClick={() => act(() => vaultApi.never(h, false))}>
                Forget
              </button>
            </Line>
          ))}
        </Card>
      )}
    </div>
  );
}

/** "Install…": copies the install command (shown only in the tooltip) to paste into Terminal. */
function InstallButton({ command }: { command: string }) {
  const [done, copy] = useCopy();
  return (
    <button type="button" className="btn" title={`Copies “${command}” — paste it into Terminal`} onClick={() => copy(command)}>
      {done ? "Copied — paste in Terminal" : "Install…"}
    </button>
  );
}
