// Settings sections register here, with the group they sit under in the rail, an icon, a line
// saying what each is for, and the other words people search for (Copper's SettingsIndex). The
// dialog frame (./SettingsDialog.tsx) draws the rail; each component draws only its body.
// Ids are what `omega:open-settings` {section} opens ("look" is Appearance; "appearance" works too).

import { Bot, Cable, Info, Keyboard, Link2, Palette, PanelsTopLeft, RefreshCw, Sparkles, UserRound, Zap } from "lucide-react";
import { registerSettingsSection } from "../extensions";
import { LookSection } from "./LookSection";
import { KeyboardSection } from "./KeyboardSection";
import { TabsSection } from "./TabsSection";
import "./uiBridge";
import { IntelligenceSection } from "./IntelligenceSection";
import { AgentsSection } from "./AgentsSection";
import { JevSection } from "./JevSection";
import { ConnectionsSection } from "./ConnectionsSection";
import { UpdatesSection } from "./UpdatesSection";
import { AboutSection } from "./AboutSection";
import { AccountSection } from "./AccountSection";
import { LinksSection } from "./LinksSection";
import { isWebDeploy } from "../../omega/platform";
import { keys as shortcut } from "../../ui/human";

registerSettingsSection({
  id: "account", aliases: ["bingo", "signin", "profile", "omegastar"], title: "Account", group: "General", order: 0, icon: UserRound, component: AccountSection,
  blurb: isWebDeploy ? "Who is signed in, and whether your data is up to date." : "Who is signed in, whether your data is up to date, and your photo from Bingo.",
  keywords: ["account", "sign in", "sign out", "log in", "google", "sso", "exowatt", "bingo", "profile", "picture", "avatar", "omegastar", "sync", "mirror", "clear cache"],
});
registerSettingsSection({
  id: "look", aliases: ["appearance", "theme"], title: "Appearance", group: "General", order: 10, icon: Palette, component: LookSection,
  blurb: "Theme, accent, the sidebar's colour, glass, text size, corners and motion.",
  keywords: ["theme", "dark mode", "light mode", "glass", "translucent", "vibrancy", "blur", "tint", "colour", "color", "tone", "grain", "density", "compact", "font", "text size", "corners", "radius", "sidebar width", "tabs across the top", "motion", "animation"],
});
registerSettingsSection({
  id: "keyboard", aliases: ["shortcuts"], title: "Keyboard", group: "General", order: 20, icon: Keyboard, component: KeyboardSection,
  blurb: "Every keyboard shortcut.",
  keywords: ["shortcuts", "keys", "hotkeys", "bindings"],
});
registerSettingsSection({
  id: "tabs", aliases: ["archive"], title: "Tabs", group: "General", order: 30, icon: PanelsTopLeft, component: TabsSection,
  blurb: "Close tabs you haven't looked at after a while.",
  keywords: ["tabs", "archive", "today", "sweep", "close unused", "24 hours", "reopen", "web tabs", "canvases"],
});
registerSettingsSection({
  id: "links", aliases: ["share", "deep links", "open in app"], title: "Links", group: "General", order: 35, icon: Link2, component: LinksSection,
  blurb: "Copy a link to exactly what you see, and choose where Omega Star links open in this browser.",
  lede: `Copy a link to exactly what you see with ${shortcut("mod+shift+c")}, and choose where links open in this browser.`,
  keywords: ["link", "links", "share", "copy link", "deep link", "url", "address", "open in app", "open in browser", "desktop app", "slack", "handoff"],
});
registerSettingsSection({
  id: "connections", title: "Connections", group: "Workspace", order: 10, icon: Cable, component: ConnectionsSection,
  blurb: "Exowatt data, the site controller (EMS), and your name and location on scans.",
  keywords: ["omegastar", "site ems", "site-controller", "commission", "scan", "gps", "operator", "api key", "demo", "live"],
});
registerSettingsSection({
  id: "intelligence", aliases: ["model"], title: "Intelligence", group: "AI & agents", order: 10, icon: Sparkles, component: IntelligenceSection,
  blurb: "The model behind the agent pane: Exowatt's access, or your own Anthropic key.",
  keywords: ["ai", "model", "llm", "claude", "anthropic", "gateway", "litellm", "keys", "omegastar", "opus", "sonnet", "haiku"],
});
registerSettingsSection({
  id: "agents", aliases: ["mcp"], title: "Agents", group: "AI & agents", order: 20, icon: Bot, component: AgentsSection,
  blurb: "Let coding agents on this computer use Omega Star over MCP, and add your own MCP servers.",
  lede: "For developers: let coding agents (like Claude Code) use Omega Star on this computer.",
  keywords: ["mcp", "server", "port", "claude code", "token", "pill", "ring", "mcp.json", "automation"],
});
registerSettingsSection({
  id: "jev", title: "Jev", group: "AI & agents", order: 30, icon: Zap, component: JevSection,
  blurb: "Jev, Omega Star's browser agent: give it a goal and it clicks through the page for you.",
  lede: "Jev is Omega Star's browser agent: give it a goal and it clicks through the page for you, step by step.",
  keywords: ["typesafe", "system one", "goal", "fast lane", "actions"],
});
registerSettingsSection({
  id: "updates", aliases: ["update"], title: "Updates", group: "Omega Star", order: 10, icon: RefreshCw, component: UpdatesSection,
  blurb: "Which Omega Star you have, and getting the next one.",
  keywords: ["update", "upgrade", "version", "release", "homebrew", "brew", "cask", "restart", "relaunch", "download", "installer", "feed"],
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
  id: "passwords", aliases: ["vault", "logins", "bitwarden", "1password", "onepassword"], title: "Passwords", group: "Workspace", order: 20, icon: KeyRound, component: PasswordsSection,
  blurb: "Saved logins in the keychain, Bitwarden or 1Password; imports from Copper and other managers; what agents may use.",
  lede: "Omega Star fills saved logins for you; agents never see a password.",
  keywords: ["passwords", "logins", "keychain", "bitwarden", "1password", "vaultwarden", "two-step", "2fa", "totp", "import", "copper", "chrome", "safari", "csv", "autofill", "cards", "addresses", "agents", "sign in"],
});
registerOverlay({ id: "vault", component: VaultLayer });
