// Test-only vault fakes (made-up logins, statuses and pop-ups); never imported by the app, so
// they stay out of every production bundle.

import { counts, EMPTY_STATUS, type CopperInfo, type Credential, type Listed, type Offer, type Picker, type Source, type VaultStatus } from "./api";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const demoLogin = (i: number, source: Source, host: string, user: string, shared = false, extra: Partial<Credential> = {}): Listed => ({
  id: source === "keychain" ? `kc:${host}\u0001${user}` : `${source === "bitwarden" ? "bw" : "op"}:demo-${i}`,
  source, host, user, name: host, sites: [`https://${host}`], hasTotp: false, used: null, folder: null, agentHint: "none", shared, ...extra,
});

/** Made-up vault states for tests: `demo` (unlocked, logins), `code` (a code pending), `empty`. */
export function fakeVault(v: "demo" | "code" | "empty"): { status: VaultStatus; logins: Listed[]; copper: CopperInfo } {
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


/** The picker (`picker`, or `webpicker` docked for a web tab) or the save offer (`offer`). */
export function fakePopups(pop: "picker" | "webpicker" | "offer"): { picker: Picker | null; offer: Offer | null } {
  const picker: Picker = {
    label: pop === "webpicker" ? "web-t-demo" : "main",
    host: "github.com",
    field: "password",
    rect: { x: 420, y: 260, w: 280, h: 32 },
    logins: [
      { id: "bw:demo-1", source: "bitwarden", host: "github.com", user: "jev-bot@example.com", name: "GitHub", sites: [], hasTotp: true, used: null, folder: "Agents", agentHint: "allow" },
      { id: "kc:github.com\u0001someone@example.com", source: "keychain", host: "github.com", user: "someone@example.com", name: "github.com", sites: [], hasTotp: false, used: null, folder: null, agentHint: "none" },
    ],
    cards: [],
    identities: [],
    locked: ["onepassword"],
  };
  const offer: Offer = { id: "offer-demo", label: "web-t-demo", host: "vendor-portal.example.com", user: "purchasing@example.com", to: "bitwarden", update: false };
  return { picker: pop === "picker" || pop === "webpicker" ? picker : null, offer: pop === "offer" ? offer : null };
}
