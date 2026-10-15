// Settings: everything a person can change outside the session (look, the agent, Jev, the MCP
// server, Copper Cloud, Omegastar (URL + sign-in) and the site-EMS connection Commission uses). Rust keeps them (settings.json beside session.json); secrets never come
// back, only whether they are set. Updates (the Homebrew cask) are here too. Same shape over MCP: omega_settings_get / omega_settings_set.

export type Theme = "system" | "light" | "dark";
export type Density = "comfortable" | "compact";
export type TextSize = "small" | "default" | "large";
export type Corners = "square" | "default" | "round";
export type Chrome = "galactic" | "space";
export type ModelTier = "haiku" | "sonnet" | "opus";
/** Where model access comes from: an OpenAI-compatible gateway (LiteLLM), an Anthropic API key, or keys from Copper Cloud. */
export type Lane = "gateway" | "anthropic" | "cloud";
/** `omegastarToken`: the in-app sign-in's key; `omegastarKey`: a pasted one, used when there is no token. */
export type SecretName =
  | "gatewayKey"
  | "anthropicKey"
  | "jevKey"
  | "cloudSession"
  | "cloudInstanceKey"
  | "omegastarToken"
  | "omegastarKey"
  | "siteEmsPassword"
  | "siteEmsApiKey"
  /** The Bingo read key made at sign-in (Settings › Account, shell/account). */
  | "bingoKey";
/** How the site-EMS is signed in to: email + the siteEmsPassword secret, or the siteEmsApiKey secret (exwk_…) as X-API-Key. */
export type SiteAuth = "password" | "apiKey";
/** auto: live when Omegastar and the site-EMS are set up (desktop only), else the built-in demo. */
export type CommissionMode = "auto" | "demo" | "live";
/** Copper's "Archive Today after": how long a today tab may go unseen before it is closed into the reopen list. */
export type ArchiveAfter = "12h" | "24h" | "48h" | "7d" | "never";
export const ARCHIVE_AFTER: ArchiveAfter[] = ["12h", "24h", "48h", "7d", "never"];
/** The window in hours (0 for never), as session_sweep's maxAgeHours. */
export const archiveHours = (a: ArchiveAfter): number => ({ "12h": 12, "24h": 24, "48h": 48, "7d": 168, never: 0 })[a];

/** Where a save offer goes (Settings › Passwords): Omega Star's store in the OS keychain, or a connected manager (the keychain while it's locked). */
export type PasswordSaveTo = "keychain" | "bitwarden" | "onepassword";
/** Whether agents may use saved accounts: off, only shared ones, or all (but omega-agent: deny). A person's choice; omega_settings_set refuses it. */
export type PasswordAgentAccess = "off" | "shared" | "all";

export interface Settings {
  version: 1;
  appearance: {
    theme: Theme;
    density: Density;
    reduceMotion: boolean;
    sidebarWidth: number; // px, 200–420
    /** How strongly the space's colour washes the chrome around the page, 0–100 (50 is the default wash). */
    tint: number;
    /** Dark to bright, -100–100: the chrome toned towards black (below 0) or white (above). */
    tone: number;
    /** Film grain over the chrome, 0–100. */
    grain: number;
    /** macOS: a translucent, blurred window behind the sidebar and the chrome (the page stays opaque). */
    glass: boolean;
    /** With glass: how much of the tinted ground lies over the blur, 0 (clearest) – 100 (nearly solid). */
    glassTint: number;
    textSize: TextSize;
    corners: Corners;
    /** The chrome around the page: galactic (dark ground, Raycast red glow, blueprint lines) or the space's colour. */
    chrome: Chrome;
  };
  agent: {
    lane: Lane;
    model: ModelTier;
    /** Name sent per tier, per lane (floating aliases on the gateway, ids on Anthropic). */
    modelNames: { gateway: Record<ModelTier, string>; anthropic: Record<ModelTier, string> };
    gatewayUrl: string; // default https://llm.dev.example.internal
    maxTurns: number; // tool-call rounds per question, 1–500 (default 60)
    pageContext: boolean; // put the page in front of every question
  };
  jev: {
    enabled: boolean; // "let the agent hand Omega Star a goal": jev_* tools on MCP and in the pane
    endpoint: string; // default https://api.typesafe.ai/v1/systemone
    model: string; // default jev-latest
    maxActions: number; // 60
    maxSeconds: number; // 180
  };
  mcp: {
    enabled: boolean;
    port: number; // 4124 (falls back up to +10)
    announce: boolean; // show the driver pill/ring for outside agents
  };
  /** Omegastar, the shared hardware records. Key: the sign-in's omegastarToken, else the pasted omegastarKey. */
  omegastar: {
    /** Patchable (Settings › Connections); a new server clears clientId and account. OMEGA_STAR_SERVER_URL overrides it at launch. */
    url: string; // default https://omegastar.exowatt.com
    /** Read-only: the app's OAuth client on that server, registered once. */
    clientId: string | null;
    /** Read-only: who is signed in (os_sign_in / os_sign_in_key / a pasted key), set by Rust. */
    account: { email: string; name: string; personId: string; keyId: string | null; via: string | null } | null;
  };
  /** The site EMS (site-controller) units are enrolled in, e.g. https://203.0.113.17/site-api. */
  siteEms: {
    url: string | null;
    auth: SiteAuth;
    email: string | null; // the site login (auth: password)
    acceptSelfSigned: boolean; // accept that host's self-signed certificate (redirects not followed)
  };
  /** One-scan commissioning (Deployment › Commission). */
  commission: {
    mode: CommissionMode;
    operator: string | null; // recorded as the scan's operator (an email)
    gps: { lat: number | null; lon: number | null }; // a default position for machines without location services
  };
  /** Updates through the Homebrew cask (macOS): check on launch and every intervalHours. */
  updates: {
    autoCheck: boolean;
    intervalHours: number; // 1–168 (default 6)
  };
  /** Tabs: the Today archive (session_sweep at launch, every half hour and on space switch). */
  tabs: {
    archiveAfter: ArchiveAfter; // default 24h; pinned pages, bookmarks and what's on screen are never archived
  };
  /** Saved logins (Settings › Passwords; crates/omega-vault, docs/passwords.md). */
  passwords: {
    saveTo: PasswordSaveTo; // default keychain
    offerToSave: boolean; // offer to save after a sign-in goes through
    fillEverything: boolean; // the picker also fills cards and addresses
    stayUnlocked: boolean; // Bitwarden / 1Password open with the app (session in a 0600 file)
    autoLockMinutes: number; // 0–1440, 0 = never
    agentAccess: PasswordAgentAccess; // default off; agents can't change it
  };
  cloud: {
    /** Read-only from the UI's point of view: set by pairing. */
    url: string | null;
    fingerprint: string | null;
    account: { email: string; name: string } | null;
  };
  /** Read-only: which secrets are stored (in the OS keychain). */
  secrets: Record<SecretName, boolean>;
}

/** A deep partial for settings_set; unknown keys are refused, values are validated and clamped by Rust. */
export type SettingsPatch = {
  [K in keyof Omit<Settings, "version" | "secrets" | "cloud" | "omegastar">]?: Partial<Settings[K]>;
} & { omegastar?: { url?: string } };

/** Production Omegastar. */
export const OMEGASTAR_URL = "https://omegastar.exowatt.com";

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  appearance: {
    theme: "system",
    density: "comfortable",
    reduceMotion: false,
    sidebarWidth: 248,
    tint: 50,
    tone: 0,
    grain: 0,
    glass: true,
    glassTint: 50,
    textSize: "default",
    corners: "default",
    chrome: "galactic",
  },
  agent: {
    lane: "gateway",
    model: "sonnet",
    modelNames: {
      gateway: { haiku: "haiku", sonnet: "sonnet", opus: "opus" },
      anthropic: { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" },
    },
    gatewayUrl: "https://llm.dev.example.internal",
    maxTurns: 60,
    pageContext: true,
  },
  jev: { enabled: true, endpoint: "https://api.typesafe.ai/v1/systemone", model: "jev-latest", maxActions: 60, maxSeconds: 180 },
  mcp: { enabled: true, port: 4124, announce: true },
  omegastar: { url: OMEGASTAR_URL, clientId: null, account: null },
  siteEms: { url: null, auth: "password", email: null, acceptSelfSigned: false },
  commission: { mode: "auto", operator: null, gps: { lat: null, lon: null } },
  updates: { autoCheck: true, intervalHours: 6 },
  tabs: { archiveAfter: "24h" },
  passwords: { saveTo: "keychain", offerToSave: true, fillEverything: true, stayUnlocked: true, autoLockMinutes: 0, agentAccess: "off" },
  cloud: { url: null, fingerprint: null, account: null },
  secrets: {
    gatewayKey: false,
    anthropicKey: false,
    jevKey: false,
    cloudSession: false,
    cloudInstanceKey: false,
    omegastarToken: false,
    omegastarKey: false,
    siteEmsPassword: false,
    siteEmsApiKey: false,
    bingoKey: false,
  },
};

/** Whether Omegastar calls carry a key: the sign-in's token or a pasted one (the one identity). */
export const hasOmegastarKey = (s: Pick<Settings, "secrets"> | null | undefined): boolean => !!s && (s.secrets.omegastarToken || s.secrets.omegastarKey);

// ---------- validation (mirrors crates/omega-core/src/settings.rs: patch_schema / apply_patch) ----------

/** `nullable`: null (or "" for strings) clears it, as Rust's `"type": [..., "null"]`. */
type Leaf =
  | { type: "enum"; values: readonly string[] }
  | { type: "int"; min: number; max: number }
  | { type: "num"; min: number; max: number; nullable?: boolean }
  | { type: "bool" }
  | { type: "text"; nullable?: boolean }
  | { type: "url"; nullable?: boolean };
type Shape = { [k: string]: Leaf | Shape };

const tiers: Shape = { haiku: { type: "text" }, sonnet: { type: "text" }, opus: { type: "text" } };

/** Every patchable key with its type and range (the same as Rust's patch_schema). */
export const SETTINGS_SHAPE: Shape = {
  appearance: {
    theme: { type: "enum", values: ["system", "light", "dark"] },
    density: { type: "enum", values: ["comfortable", "compact"] },
    reduceMotion: { type: "bool" },
    sidebarWidth: { type: "int", min: 200, max: 420 },
    tint: { type: "int", min: 0, max: 100 },
    tone: { type: "int", min: -100, max: 100 },
    grain: { type: "int", min: 0, max: 100 },
    glass: { type: "bool" },
    glassTint: { type: "int", min: 0, max: 100 },
    textSize: { type: "enum", values: ["small", "default", "large"] },
    corners: { type: "enum", values: ["square", "default", "round"] },
    chrome: { type: "enum", values: ["galactic", "space"] },
  },
  agent: {
    lane: { type: "enum", values: ["gateway", "anthropic", "cloud"] },
    model: { type: "enum", values: ["haiku", "sonnet", "opus"] },
    modelNames: { gateway: tiers, anthropic: tiers },
    gatewayUrl: { type: "url" },
    maxTurns: { type: "int", min: 1, max: 500 },
    pageContext: { type: "bool" },
  },
  jev: {
    enabled: { type: "bool" },
    endpoint: { type: "url" },
    model: { type: "text" },
    maxActions: { type: "int", min: 1, max: 300 },
    maxSeconds: { type: "int", min: 10, max: 1800 },
  },
  mcp: {
    enabled: { type: "bool" },
    port: { type: "int", min: 1024, max: 65535 },
    announce: { type: "bool" },
  },
  omegastar: {
    url: { type: "url" },
  },
  siteEms: {
    url: { type: "url", nullable: true },
    auth: { type: "enum", values: ["password", "apiKey"] },
    email: { type: "text", nullable: true },
    acceptSelfSigned: { type: "bool" },
  },
  commission: {
    mode: { type: "enum", values: ["auto", "demo", "live"] },
    operator: { type: "text", nullable: true },
    gps: {
      lat: { type: "num", min: -90, max: 90, nullable: true },
      lon: { type: "num", min: -180, max: 180, nullable: true },
    },
  },
  updates: {
    autoCheck: { type: "bool" },
    intervalHours: { type: "int", min: 1, max: 168 },
  },
  tabs: {
    archiveAfter: { type: "enum", values: ARCHIVE_AFTER },
  },
  passwords: {
    saveTo: { type: "enum", values: ["keychain", "bitwarden", "onepassword"] },
    offerToSave: { type: "bool" },
    fillEverything: { type: "bool" },
    stayUnlocked: { type: "bool" },
    autoLockMinutes: { type: "int", min: 0, max: 1440 },
    agentAccess: { type: "enum", values: ["off", "shared", "all"] },
  },
};

/** Settings only a person changes (Rust's AGENT_LOCKED): omega_settings_set refuses them. */
export const AGENT_LOCKED: [string, string][] = [["passwords", "agentAccess"]];

export const SECRET_NAMES: SecretName[] = [
  "gatewayKey",
  "anthropicKey",
  "jevKey",
  "cloudSession",
  "cloudInstanceKey",
  "omegastarToken",
  "omegastarKey",
  "siteEmsPassword",
  "siteEmsApiKey",
  "bingoKey",
];

// No group in SETTINGS_SHAPE has a key called "type".
const isLeaf = (s: Leaf | Shape): s is Leaf => typeof (s as Leaf).type === "string";
const validUrl = (s: string) => /^https?:\/\/[^/\s][^\s]*$/i.test(s);

function check(shape: Shape, v: unknown, path: string, problems: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    problems.push(`${path || "patch"}: expected an object`);
    return out;
  }
  for (const [k, val] of Object.entries(v)) {
    const p = path ? `${path}.${k}` : k;
    const s = shape[k];
    if (!s) {
      problems.push(`${p}: unknown setting (known here: ${Object.keys(shape).join(", ")})`);
      continue;
    }
    if (!isLeaf(s)) {
      out[k] = check(s, val, p, problems);
      continue;
    }
    if ("nullable" in s && s.nullable && (val === null || (s.type !== "num" && typeof val === "string" && !val.trim()))) {
      out[k] = null;
      continue;
    }
    switch (s.type) {
      case "bool":
        if (typeof val !== "boolean") problems.push(`${p}: expected true or false`);
        else out[k] = val;
        break;
      case "int":
        if (typeof val !== "number" || !Number.isFinite(val)) problems.push(`${p}: expected a number`);
        else out[k] = Math.min(s.max, Math.max(s.min, Math.round(val)));
        break;
      case "num":
        if (typeof val !== "number" || !Number.isFinite(val)) problems.push(`${p}: expected a number`);
        else out[k] = Math.min(s.max, Math.max(s.min, val));
        break;
      default: {
        if (typeof val !== "string") {
          problems.push(`${p}: expected a string`);
          break;
        }
        const t = val.trim();
        if (s.type === "enum" && !s.values.includes(t)) problems.push(`${p}: ${JSON.stringify(t)} isn't one of ${s.values.join(", ")}`);
        else if (s.type === "url" && !validUrl(t)) problems.push(`${p}: ${JSON.stringify(t)} isn't an http(s) URL`);
        else if (s.type === "text" && !t) problems.push(`${p}: can't be empty`);
        else out[k] = t;
      }
    }
  }
  return out;
}

function merge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const b = out[k];
    out[k] = v && typeof v === "object" && b && typeof b === "object" ? merge(b as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out;
}

const READ_ONLY: [string, string][] = [
  ["version", "version isn't a setting"],
  ["secrets", "secrets are set with setSecret, one at a time"],
  ["cloud", "cloud is set by pairing with Copper Cloud"],
];
const SIGN_IN_ONLY = ["clientId", "account"];

function refuseReadOnly(patch: object) {
  for (const [k, why] of READ_ONLY) if (k in patch) throw new Error(`${k}: ${why}`);
  const os = (patch as { omegastar?: unknown }).omegastar;
  const k = os && typeof os === "object" ? SIGN_IN_ONLY.find((n) => n in os) : undefined;
  if (k) throw new Error(`omegastar.${k}: set by signing in to Omegastar (Settings › Account)`);
}

/** Two spellings of one server (case and a trailing slash don't matter), as Rust's same_server. */
export const sameServer = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

/** settings_set in the browser: the same rules as Rust (unknown keys refused, numbers clamped). Throws on a bad patch. */
export function applyPatch(s: Settings, patch: unknown): Settings {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error('a settings patch is an object, e.g. {"appearance": {"theme": "dark"}}');
  refuseReadOnly(patch);
  const problems: string[] = [];
  const clean = check(SETTINGS_SHAPE, patch, "", problems);
  if (problems.length) throw new Error(problems.join("; "));
  const next = merge(s as unknown as Record<string, unknown>, clean) as unknown as Settings;
  if (sameServer(next.omegastar.url, s.omegastar.url)) return next;
  return { ...next, omegastar: { url: next.omegastar.url, clientId: null, account: null } };
}

/** Settings from stored JSON (another build may have written it): bad or unknown values dropped. */
export function settingsFrom(raw: unknown): Settings {
  let s = structuredClone(DEFAULT_SETTINGS);
  if (!raw || typeof raw !== "object") return s;
  const ignored: string[] = [];
  const lenient = (shape: Shape, v: unknown): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (!v || typeof v !== "object") return out;
    for (const [k, val] of Object.entries(v)) {
      const sub = shape[k];
      if (!sub) continue;
      if (!isLeaf(sub)) out[k] = lenient(sub, val);
      else {
        const p: string[] = [];
        const c = check({ [k]: sub }, { [k]: val }, "", p);
        if (p.length) ignored.push(...p);
        else out[k] = c[k];
      }
    }
    return out;
  };
  s = merge(s as unknown as Record<string, unknown>, lenient(SETTINGS_SHAPE, raw)) as unknown as Settings;
  const cloud = (raw as { cloud?: Settings["cloud"] }).cloud;
  if (cloud && typeof cloud === "object") s.cloud = { url: cloud.url ?? null, fingerprint: cloud.fingerprint ?? null, account: cloud.account ?? null };
  const os = (raw as { omegastar?: Partial<Settings["omegastar"]> }).omegastar;
  if (os && typeof os === "object") {
    const url = typeof os.url === "string" && /^https?:\/\/[^/\s]/i.test(os.url) ? os.url : OMEGASTAR_URL;
    s.omegastar = { url, clientId: os.clientId ?? null, account: os.account ?? null };
  }
  return s;
}
