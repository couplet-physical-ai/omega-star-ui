// How Settings › Passwords, the picker and the save offer reach Rust (app/src-tauri/src/vault.rs
// over crates/omega-vault): the vault_* commands and the `vault` / `vault_ui` events. No command
// ever returns a password, code, card number or address; passwords go *to* Rust (sign-in forms,
// "Add a password") and only into a page through Rust's fill. In a plain browser there is no
// Rust: the section shows its desktop-only state, unless `?vault=demo` (or `=code`, `=empty`)
// asks for made-up states for screenshots.

import { isDesktop } from "../../omega";

export type Source = "keychain" | "bitwarden" | "onepassword";
export type AgentHint = "none" | "allow" | "deny";

/** A saved login as lists and pickers see it. Never the password. */
export interface Credential {
  id: string;
  source: Source;
  host: string;
  user: string;
  name: string;
  sites: string[];
  hasTotp: boolean;
  used: string | null;
  folder: string | null;
  agentHint: AgentHint;
}
export interface Listed extends Credential {
  shared: boolean;
}
export interface CardItem {
  id: string;
  source: Source;
  name: string;
  brand: string | null;
  last4: string | null;
  expires: string | null;
  agentHint: AgentHint;
}
export interface IdentityItem {
  id: string;
  source: Source;
  name: string;
  summary: string;
  agentHint: AgentHint;
}
export interface Counts {
  logins: number;
  cards: number;
  identities: number;
}
export type BwState = "missing" | "signedOut" | "locked" | "unlocked";
export type CodePrompt = { kind: "twoStep"; method: number | null } | { kind: "newDevice" };
export interface BwMethod {
  id: number;
  name: string;
}
export interface BwStatus {
  state: BwState;
  cli: string | null;
  cliVersion: string | null;
  email: string | null;
  server: string | null;
  lastSync: string | null;
  counts: Counts;
  pending: { email: string; prompt: CodePrompt; method: number | null; expiresIn: number } | null;
  stayUnlocked: boolean;
  loading: boolean;
  error: string | null;
}
export type BwOutcome = { step: "signedIn" } | { step: "chooseMethod"; methods: BwMethod[] } | { step: "needsCode"; prompt: CodePrompt };
export interface OpAccount {
  url: string;
  email: string;
  userId: string;
  accountId: string;
  shorthand: string;
}
export interface OpStatus {
  state: BwState;
  cli: string | null;
  appInstalled: boolean;
  mode: "app" | "password" | "service" | null;
  account: OpAccount | null;
  accounts: OpAccount[];
  vaults: { id: string; name: string }[];
  saveVault: { id: string; name: string } | null;
  counts: Counts;
  stayUnlocked: boolean;
  loading: boolean;
  signingIn: boolean;
  error: string | null;
}
export interface VaultStatus {
  keychain: { backend: "keychain" | "memory"; count: number };
  bitwarden: BwStatus;
  onepassword: OpStatus;
  saveTarget: Source;
  saveTo: Source;
  agentAccess: "off" | "shared" | "all";
  shared: number;
  never: string[];
}
export interface ImportSummary {
  format: string | null;
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
  codes: number;
  needsPassword: boolean;
  sentence: string;
}
export interface CopperInfo {
  installed: boolean;
  supportDir: string | null;
  backend: string | null;
  bitwarden: { appData: string | null; signedIn: boolean; email: string | null; server: string | null; hasSession: boolean };
  onepassword: { mode: string | null; account: string | null; email: string | null; url: string | null; hasSession: boolean; hasServiceAccount: boolean };
  keychain: { available: boolean; count: number | null; label: string };
}
export interface FillReport {
  filled: number;
  fields: string[];
  submitted: boolean;
  site: string;
  error?: string | null;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Picker {
  label: string;
  host: string;
  field: "username" | "password" | "otp" | "card" | "identity";
  rect: Rect | null;
  logins: Credential[];
  cards: CardItem[];
  identities: IdentityItem[];
  locked: Source[];
}
export interface Offer {
  id: string;
  label: string;
  host: string;
  user: string;
  to: Source;
  update: boolean;
}
export type UiEvent = ({ kind: "picker" } & Picker) | { kind: "closePicker"; label: string } | ({ kind: "offer" } & Offer);
export type ImportHint = "auto" | "copper" | "bitwarden" | "onePassword" | "browser";

export const SOURCE_TITLE: Record<Source, string> = { keychain: "Keychain", bitwarden: "Bitwarden", onepassword: "1Password" };

const counts = (logins = 0, cards = 0, identities = 0): Counts => ({ logins, cards, identities });

/** What a computer without the CLIs looks like (and the browser). */
export const EMPTY_STATUS: VaultStatus = {
  keychain: { backend: "memory", count: 0 },
  bitwarden: { state: "missing", cli: null, cliVersion: null, email: null, server: null, lastSync: null, counts: counts(), pending: null, stayUnlocked: true, loading: false, error: null },
  onepassword: {
    state: "missing", cli: null, appInstalled: false, mode: null, account: null, accounts: [], vaults: [], saveVault: null, counts: counts(), stayUnlocked: true, loading: false, signingIn: false, error: null,
  },
  saveTarget: "keychain",
  saveTo: "keychain",
  agentAccess: "off",
  shared: 0,
  never: [],
};

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const demoLogin = (i: number, source: Source, host: string, user: string, shared = false, extra: Partial<Credential> = {}): Listed => ({
  id: source === "keychain" ? `kc:${host}\u0001${user}` : `${source === "bitwarden" ? "bw" : "op"}:demo-${i}`,
  source, host, user, name: host, sites: [`https://${host}`], hasTotp: false, used: null, folder: null, agentHint: "none", shared, ...extra,
});

/** Made-up states for screenshots in a browser: `?vault=demo | code | empty`. */
export function fakeFromQuery(search: string): { status: VaultStatus; logins: Listed[]; copper: CopperInfo } | null {
  const v = new URLSearchParams(search).get("vault");
  if (!v) return null;
  const logins: Listed[] =
    v === "empty"
      ? []
      : [
          demoLogin(1, "bitwarden", "github.com", "jev-bot@example.com", true, { hasTotp: true, folder: "Agents", agentHint: "allow" }),
          demoLogin(2, "keychain", "bingo.apps.exowatt.com", "someone@example.com", false, { used: ago(40) }),
          demoLogin(3, "onepassword", "vendor-portal.example.com", "purchasing@example.com", true, { folder: "Shared" }),
          demoLogin(4, "keychain", "grafana.example.net", "ops", false),
          demoLogin(5, "bitwarden", "aws.amazon.com", "ops-readonly", false, { hasTotp: true }),
        ];
  const code = v === "code";
  const status: VaultStatus = {
    keychain: { backend: "keychain", count: logins.filter((l) => l.source === "keychain").length },
    bitwarden: {
      ...EMPTY_STATUS.bitwarden,
      state: code ? "signedOut" : v === "empty" ? "signedOut" : "unlocked",
      cli: "/opt/homebrew/bin/bw",
      cliVersion: "2026.9.0",
      email: code || v === "empty" ? null : "someone@example.com",
      server: "https://vault.bitwarden.com",
      lastSync: code ? null : ago(3),
      counts: code || v === "empty" ? counts() : counts(214, 2, 1),
      pending: code ? { email: "someone@example.com", prompt: { kind: "twoStep", method: 1 }, method: 1, expiresIn: 540 } : null,
    },
    onepassword: {
      ...EMPTY_STATUS.onepassword,
      state: v === "empty" ? "signedOut" : "locked",
      cli: "/opt/homebrew/bin/op",
      appInstalled: true,
      mode: v === "empty" ? null : "app",
      account: v === "empty" ? null : { url: "my.1password.com", email: "someone@example.com", userId: "U1", accountId: "A1", shorthand: "my" },
      accounts: [{ url: "my.1password.com", email: "someone@example.com", userId: "U1", accountId: "A1", shorthand: "my" }],
    },
    saveTarget: code || v === "empty" ? "keychain" : "bitwarden",
    saveTo: "bitwarden",
    agentAccess: v === "empty" ? "off" : "shared",
    shared: logins.filter((l) => l.shared).length,
    never: v === "empty" ? [] : ["bank.example.com"],
  };
  const copper: CopperInfo = {
    installed: true,
    supportDir: "~/Library/Application Support/Copper",
    backend: "bitwarden",
    bitwarden: { appData: "~/Library/Application Support/Copper/bitwarden", signedIn: true, email: "someone@example.com", server: "https://vault.bitwarden.com", hasSession: true },
    onepassword: { mode: "app", account: "U1", email: "someone@example.com", url: "my.1password.com", hasSession: false, hasServiceAccount: false },
    keychain: { available: true, count: 37, label: "Copper" },
  };
  return { status, logins, copper };
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

type Unlisten = () => void;
function subscribe<T>(name: string, fn: (payload: T) => void): Unlisten {
  if (!isDesktop) return () => {};
  let off: Unlisten | null = null;
  let dead = false;
  import("@tauri-apps/api/event").then((ev) => ev.listen<T>(name, (e) => fn(e.payload))).then((u) => (dead ? u() : (off = u)));
  return () => {
    dead = true;
    off?.();
  };
}

/** Pick a file to import (the dialog plugin); null when cancelled. */
export async function chooseFile(title: string, extensions: string[]): Promise<string | null> {
  const dialog = await import("@tauri-apps/plugin-dialog");
  const picked = await dialog.open({ title, multiple: false, directory: false, filters: [{ name: "Export", extensions }] });
  return typeof picked === "string" ? picked : null;
}

export const vaultApi = {
  status: () => invoke<VaultStatus>("vault_status"),
  list: (query = "") => invoke<Listed[]>("vault_list", { args: { query } }),
  remove: (id: string) => invoke<void>("vault_delete", { args: { id } }),
  share: (id: string, on: boolean) => invoke<void>("vault_share", { args: { id, on } }),
  never: (host: string, on: boolean) => invoke<void>("vault_never", { args: { host, on } }),
  save: (host: string, user: string, password: string, to?: Source) => invoke("vault_save", { args: { host, user, password, to } }),
  copyPassword: (id: string) => invoke<void>("vault_copy_password", { args: { id } }),
  pageEvent: (event: unknown) => invoke<void>("vault_page_event", { args: { event } }),
  fill: (label: string, id: string, what: string, submit = false) => invoke<FillReport>("vault_fill", { args: { label, id, what, submit } }),
  answerOffer: (id: string, action: "save" | "never" | "dismiss", to?: Source) => invoke("vault_offer_answer", { args: { id, action, to } }),
  importFile: (path: string, hint: ImportHint, password?: string) => invoke<ImportSummary>("vault_import", { args: { path, hint, password } }),
  copperInfo: () => invoke<CopperInfo>("vault_copper_info"),
  copperBitwarden: (session: boolean) => invoke<VaultStatus>("vault_copper_bitwarden", { args: { session } }),
  copperKeychain: () => invoke<ImportSummary>("vault_copper_keychain"),
  bwServer: (url: string) => invoke<VaultStatus>("vault_bw_server", { args: { url } }),
  bwLogin: (a: { email: string; password: string; code?: string; method?: number; server?: string }) => invoke<BwOutcome>("vault_bw_login", { args: a }),
  bwCode: (code: string) => invoke<BwOutcome>("vault_bw_code", { args: { code } }),
  bwApiKey: (clientId: string, clientSecret: string, password: string) => invoke<VaultStatus>("vault_bw_apikey", { args: { clientId, clientSecret, password } }),
  bwUnlock: (password: string) => invoke<VaultStatus>("vault_bw_unlock", { args: { password } }),
  bwAction: (action: "cancel" | "lock" | "logout" | "sync" | "refresh") => invoke<VaultStatus>("vault_bw_action", { args: { action } }),
  opSignin: (a: { how: "app" | "password" | "add" | "service" | "unlock"; account?: string; password?: string; address?: string; email?: string; secretKey?: string; token?: string }) =>
    invoke<VaultStatus>("vault_op_signin", { args: a }),
  opAction: (action: "lock" | "signout" | "sync" | "refresh") => invoke<VaultStatus>("vault_op_action", { args: { action } }),
  opSaveVault: (vault: string) => invoke<VaultStatus>("vault_op_save_vault", { args: { vault } }),
  onStatus: (fn: (s: VaultStatus) => void) => subscribe<VaultStatus>("vault", fn),
  onUi: (fn: (e: UiEvent) => void) => subscribe<UiEvent>("vault_ui", fn),
};
