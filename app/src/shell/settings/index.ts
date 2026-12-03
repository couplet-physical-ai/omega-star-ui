// Settings sections: General (Account, Appearance, Layout, Keyboard), Advanced (connections, passwords, the model,
// agents/MCP, Jev), Omega Star (Plugins, Updates, About). Ids and aliases are what `omega:open-settings` opens.

import { Bot, Blocks, Cable, Info, Keyboard, LayoutPanelLeft, Palette, RefreshCw, Sparkles, UserRound, Zap } from "lucide-react";
import { registerSettingsSection } from "../extensions";
import { LookSection } from "./LookSection";
import { KeyboardSection } from "./KeyboardSection";
import "./uiBridge";
import { IntelligenceSection } from "./IntelligenceSection";
import { AgentsSection } from "./AgentsSection";
import { JevSection } from "./JevSection";
import { ConnectionsSection } from "./ConnectionsSection";
import { UpdatesSection } from "./UpdatesSection";
import { AboutSection } from "./AboutSection";
import { AccountSection } from "./AccountSection";
import { caps, isMobileApp, isWebDeploy } from "../../omega/platform";
import { LayoutSection } from "../../platform/settings/LayoutSection";
import { PluginsSection } from "../../platform/plugins/PluginsSection";

registerSettingsSection({
  id: "account", aliases: ["bingo", "signin", "profile", "omegastar"], title: "Account", group: "General", order: 0, icon: UserRound, component: AccountSection,
  blurb: isWebDeploy ? "Who is signed in, your photo from Bingo, and whether your data is up to date." : "Who is signed in, whether your data is up to date, and your photo from Bingo.",
  keywords: ["account", "sign in", "sign out", "log in", "google", "sso", "exowatt", "bingo", "profile", "picture", "avatar", "omegastar", "sync", "mirror", "clear cache"],
});
registerSettingsSection({
  id: "look", aliases: ["appearance", "theme", "tabs", "recent", "archive"], title: "Appearance", group: "General", order: 10, icon: Palette, component: LookSection,
  blurb: "Theme, the sidebar (and Recent), colour, text size and motion.",
  keywords: ["theme", "dark mode", "light mode", "glass", "translucent", "vibrancy", "blur", "tint", "colour", "color", "tone", "grain", "density", "compact", "font", "text size", "corners", "radius", "sidebar width", "galaxy", "motion", "animation", "recent", "records", "clear", "reopen"],
});
registerSettingsSection({
  id: "layout", aliases: ["customize", "customise", "overlays"], title: "Layout", group: "General", order: 15, icon: LayoutPanelLeft, component: LayoutSection,
  blurb: "Your changes to spaces, pages and sections, and the layouts that apply to you.",
  keywords: ["layout", "customize", "customise", "arrange", "reorder", "hide", "show", "sidebar", "nav", "sections", "overlay", "reset"],
});
// The phone app has no keyboard shortcuts to list.
if (!isMobileApp) registerSettingsSection({
  id: "keyboard", aliases: ["shortcuts"], title: "Keyboard", group: "General", order: 20, icon: Keyboard, component: KeyboardSection,
  blurb: "Every keyboard shortcut.",
  keywords: ["shortcuts", "keys", "hotkeys", "bindings", "copy link"],
});
registerSettingsSection({
  id: "connections", title: "Connections", group: "Advanced", order: 10, icon: Cable, component: ConnectionsSection,
  blurb: "Exowatt data, the site controller (EMS), and your name and location on scans.",
  keywords: ["omegastar", "site ems", "site-controller", "commission", "scan", "gps", "operator", "api key", "demo", "live"],
});
registerSettingsSection({
  id: "intelligence", aliases: ["model"], title: "Intelligence", group: "Advanced", order: 30, icon: Sparkles, component: IntelligenceSection,
  blurb: isWebDeploy ? "The model behind the agent pane: Exowatt's access, with your sign-in." : "The model behind the agent pane: Exowatt's access, or your own Anthropic key.",
  keywords: ["ai", "model", "llm", "claude", "anthropic", "gateway", "litellm", "keys", "omegastar", "opus", "sonnet", "haiku"],
});
registerSettingsSection({
  id: "agents", aliases: ["mcp"], title: "Agents", group: "Advanced", order: 40, icon: Bot, component: AgentsSection,
  blurb: isWebDeploy ? "Connect coding agents to Omegastar's MCP server, and the agent pane's step limit." : "Let coding agents on this computer use Omega Star over MCP, and add your own MCP servers.",
  lede: isWebDeploy ? "For developers: connect coding agents (like Claude Code) to Omegastar." : "For developers: let coding agents (like Claude Code) use Omega Star on this computer.",
  keywords: ["mcp", "server", "port", "claude code", "token", "pill", "ring", "mcp.json", "automation"],
});
registerSettingsSection({
  id: "jev", title: "Jev", group: "Advanced", order: 50, icon: Zap, component: JevSection,
  blurb: "Jev, Omega Star's browser agent: give it a goal and it clicks through the page for you.",
  lede: "Jev is Omega Star's browser agent: give it a goal and it clicks through the page for you, step by step.",
  keywords: ["typesafe", "system one", "goal", "fast lane", "actions"],
});
registerSettingsSection({
  id: "plugins", aliases: ["plugin", "extensions"], title: "Plugins", group: "Omega Star", order: 5, icon: Blocks, component: PluginsSection,
  blurb: "Plugins your team has shared with you: install, update or turn them off.",
  keywords: ["plugins", "plugin", "install", "uninstall", "extensions", "add-ons", "load from url", "developer"],
});
if (!isMobileApp || caps.updater)
  registerSettingsSection({
    id: "updates", aliases: ["update"], title: "Updates", group: "Omega Star", order: 10, icon: RefreshCw, component: UpdatesSection,
    blurb: "Which Omega Star you have, and getting the next one.",
    keywords: ["update", "upgrade", "version", "release", "homebrew", "brew", "cask", "restart", "relaunch", "download", "installer", "feed"],
  });
registerSettingsSection({
  id: "about", aliases: ["links", "share", "deep links", "open in app"], title: "About", group: "Omega Star", order: 20, icon: Info, component: AboutSection,
  blurb: "Version, help, and in a browser: where links open, starting over.",
  keywords: ["version", "help", "source", "github", "reset", "start over", "links", "open in app", "open in browser", "desktop app"],
});

// ---- Passwords (crates/omega-vault, src-tauri/src/vault.rs): the section and the page-side
// picker / save offer, which rides along as an overlay (drawn in a portal on document.body).
import { KeyRound } from "lucide-react";
import { registerOverlay } from "../extensions";
import { PasswordsSection } from "./PasswordsSection";
import { VaultLayer } from "../vault/VaultLayer";

if (!isMobileApp || caps.vault) {
  registerSettingsSection({
    id: "passwords", aliases: ["vault", "logins", "bitwarden", "1password", "onepassword"], title: "Passwords", group: "Advanced", order: 20, icon: KeyRound, component: PasswordsSection,
    blurb: "Saved logins in the keychain, Bitwarden or 1Password; imports from Copper and other managers; what agents may use.",
    lede: "Omega Star fills saved logins for you; agents never see a password.",
    keywords: ["passwords", "logins", "keychain", "bitwarden", "1password", "vaultwarden", "two-step", "2fa", "totp", "import", "copper", "chrome", "safari", "csv", "autofill", "cards", "addresses", "agents", "sign in"],
  });
  registerOverlay({ id: "vault", component: VaultLayer });
}
