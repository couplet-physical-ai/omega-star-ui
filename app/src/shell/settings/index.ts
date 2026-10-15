// Settings sections register here, with the group they sit under in the rail, an icon, a line
// saying what each is for, and the other words people search for (Copper's SettingsIndex). The
// dialog frame (./SettingsDialog.tsx) draws the rail; each component draws only its body.
// Ids are what `omega:open-settings` {section} opens ("look" is Appearance; "appearance" works too).

import { Bot, Cable, Cloud, Info, Keyboard, Palette, PanelsTopLeft, RefreshCw, Sparkles, UserRound, Zap } from "lucide-react";
import { registerSettingsSection } from "../extensions";
import { LookSection } from "./LookSection";
import { KeyboardSection } from "./KeyboardSection";
import { TabsSection } from "./TabsSection";
import "./uiBridge";
import { IntelligenceSection } from "./IntelligenceSection";
import { AgentsSection } from "./AgentsSection";
import { JevSection } from "./JevSection";
import { CloudSection } from "./CloudSection";
import { ConnectionsSection } from "./ConnectionsSection";
import { UpdatesSection } from "./UpdatesSection";
import { AboutSection } from "./AboutSection";
import { AccountSection } from "./AccountSection";

registerSettingsSection({
  id: "account", aliases: ["bingo", "signin", "profile"], title: "Account", group: "General", order: 0, icon: UserRound, component: AccountSection,
  blurb: "Who is signed in to Omega Star, through Bingo and your Google account, and to Omegastar.",
  keywords: ["account", "sign in", "sign out", "log in", "google", "sso", "bingo", "profile", "picture", "avatar", "key", "omegastar", "sync", "mirror", "clear cache"],
});
registerSettingsSection({
  id: "look", aliases: ["appearance", "theme"], title: "Appearance", group: "General", order: 10, icon: Palette, component: LookSection,
  blurb: "Theme, glass, the space's colour around the page, text size, corners and motion.",
  keywords: ["theme", "dark mode", "light mode", "glass", "translucent", "vibrancy", "blur", "tint", "colour", "color", "tone", "grain", "density", "compact", "font", "text size", "corners", "radius", "sidebar width", "tabs across the top", "motion", "animation"],
});
registerSettingsSection({
  id: "keyboard", aliases: ["shortcuts"], title: "Keyboard", group: "General", order: 20, icon: Keyboard, component: KeyboardSection,
  blurb: "Every shortcut, the shell's and each feature's.",
  keywords: ["shortcuts", "keys", "hotkeys", "bindings"],
});
registerSettingsSection({
  id: "tabs", aliases: ["archive"], title: "Tabs", group: "General", order: 30, icon: PanelsTopLeft, component: TabsSection,
  blurb: "The Today archive: how long a tab under the line may go unseen before it is closed.",
  keywords: ["tabs", "archive", "today", "sweep", "24 hours", "reopen", "web tabs", "easels"],
});
registerSettingsSection({
  id: "connections", title: "Connections", group: "Workspace", order: 10, icon: Cable, component: ConnectionsSection,
  blurb: "Omegastar, the site EMS, and how the Commission page scans.",
  keywords: ["omegastar", "site ems", "site-controller", "commission", "scan", "gps", "operator", "api key", "demo", "live"],
});
registerSettingsSection({
  id: "intelligence", aliases: ["model"], title: "Intelligence", group: "AI & agents", order: 10, icon: Sparkles, component: IntelligenceSection,
  blurb: "The model behind the agent pane: the gateway, an Anthropic key, or Copper Cloud.",
  keywords: ["ai", "model", "llm", "claude", "anthropic", "gateway", "litellm", "keys", "opus", "sonnet", "haiku"],
});
registerSettingsSection({
  id: "agents", aliases: ["mcp"], title: "Agents", group: "AI & agents", order: 20, icon: Bot, component: AgentsSection,
  blurb: "Let agents on this computer use Omega Star over MCP, and add your own MCP servers.",
  keywords: ["mcp", "server", "port", "claude code", "token", "pill", "ring", "mcp.json", "automation"],
});
registerSettingsSection({
  id: "jev", title: "Jev", group: "AI & agents", order: 30, icon: Zap, component: JevSection,
  blurb: "Hand Omega Star a whole goal: Jev works the page until it is done.",
  keywords: ["typesafe", "system one", "goal", "fast lane", "actions"],
});
registerSettingsSection({
  id: "cloud", title: "Cloud", group: "Data & sync", order: 10, icon: Cloud, component: CloudSection,
  blurb: "Pair with Copper Cloud for your org's model and Jev keys.",
  keywords: ["copper cloud", "pair", "account", "sync", "org"],
});
registerSettingsSection({
  id: "updates", aliases: ["update"], title: "Updates", group: "Omega Star", order: 10, icon: RefreshCw, component: UpdatesSection,
  blurb: "Which Omega Star you have, and getting the next one through Homebrew.",
  keywords: ["update", "upgrade", "version", "release", "homebrew", "brew", "cask", "restart"],
});
registerSettingsSection({
  id: "about", title: "About", group: "Omega Star", order: 20, icon: Info, component: AboutSection,
  blurb: "Version, where it runs, and where to look for help.",
  keywords: ["version", "help", "source", "github", "reset", "start over"],
});

// ---- Passwords (crates/omega-vault, src-tauri/src/vault.rs): the section and the page-side
// picker / save offer, which rides along as an overlay (drawn in a portal on document.body).
import { KeyRound } from "lucide-react";
import { registerOverlay } from "../extensions";
import { PasswordsSection } from "./PasswordsSection";
import { VaultLayer } from "../vault/VaultLayer";

registerSettingsSection({
  id: "passwords", aliases: ["vault", "logins", "bitwarden", "1password", "onepassword"], title: "Passwords", group: "Data & sync", order: 5, icon: KeyRound, component: PasswordsSection,
  blurb: "Saved logins in the keychain, Bitwarden or 1Password; imports from Copper and other managers; what agents may use.",
  keywords: ["passwords", "logins", "keychain", "bitwarden", "1password", "vaultwarden", "two-step", "2fa", "totp", "import", "copper", "chrome", "safari", "csv", "autofill", "cards", "addresses", "agents", "sign in"],
});
registerOverlay({ id: "vault", component: VaultLayer });
