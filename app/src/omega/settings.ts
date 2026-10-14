// Settings: everything a person can change outside the session (look, the agent, Jev, the MCP
// server, Copper Cloud). Rust owns them (settings.json beside session.json); secrets never come
// back, only whether they are set. Same shape over MCP: omega_settings_get / omega_settings_set.

export type Theme = "system" | "light" | "dark";
export type Density = "comfortable" | "compact";
export type ModelTier = "haiku" | "sonnet" | "opus";
/** Where model access comes from: an OpenAI-compatible gateway (LiteLLM), an Anthropic API key, or keys from Copper Cloud. */
export type Lane = "gateway" | "anthropic" | "cloud";
export type SecretName = "gatewayKey" | "anthropicKey" | "jevKey" | "cloudSession" | "cloudInstanceKey";

export interface Settings {
  version: 1;
  appearance: {
    theme: Theme;
    density: Density;
    reduceMotion: boolean;
    sidebarWidth: number; // px, 200–420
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
  [K in keyof Omit<Settings, "version" | "secrets" | "cloud">]?: Partial<Settings[K]>;
};

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  appearance: { theme: "system", density: "comfortable", reduceMotion: false, sidebarWidth: 248 },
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
  cloud: { url: null, fingerprint: null, account: null },
  secrets: { gatewayKey: false, anthropicKey: false, jevKey: false, cloudSession: false, cloudInstanceKey: false },
};
