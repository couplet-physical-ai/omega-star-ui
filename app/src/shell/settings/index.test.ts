import { afterEach, describe, expect, it, vi } from "vitest";

const registered = vi.hoisted(() => ({ sections: [] as { id: string }[], overlays: [] as { id: string }[] }));

vi.mock("lucide-react", () => ({
  Bot: "Bot",
  Blocks: "Blocks",
  Cable: "Cable",
  Info: "Info",
  Keyboard: "Keyboard",
  KeyRound: "KeyRound",
  LayoutPanelLeft: "LayoutPanelLeft",
  Palette: "Palette",
  RefreshCw: "RefreshCw",
  Sparkles: "Sparkles",
  UserRound: "UserRound",
  Zap: "Zap",
}));
vi.mock("../extensions", () => ({
  registerSettingsSection: (section: { id: string }) => registered.sections.push(section),
  registerOverlay: (overlay: { id: string }) => registered.overlays.push(overlay),
}));
vi.mock("./LookSection", () => ({ LookSection: () => null }));
vi.mock("./KeyboardSection", () => ({ KeyboardSection: () => null }));
vi.mock("./uiBridge", () => ({}));
vi.mock("./IntelligenceSection", () => ({ IntelligenceSection: () => null }));
vi.mock("./AgentsSection", () => ({ AgentsSection: () => null }));
vi.mock("./JevSection", () => ({ JevSection: () => null }));
vi.mock("./ConnectionsSection", () => ({ ConnectionsSection: () => null }));
vi.mock("./UpdatesSection", () => ({ UpdatesSection: () => null }));
vi.mock("./AboutSection", () => ({ AboutSection: () => null }));
vi.mock("./AccountSection", () => ({ AccountSection: () => null }));
vi.mock("../../platform/settings/LayoutSection", () => ({ LayoutSection: () => null }));
vi.mock("../../platform/plugins/PluginsSection", () => ({ PluginsSection: () => null }));
vi.mock("./PasswordsSection", () => ({ PasswordsSection: () => null }));
vi.mock("../vault/VaultLayer", () => ({ VaultLayer: () => null }));

async function registeredSettings(mobile: boolean, web: boolean) {
  vi.resetModules();
  registered.sections.length = 0;
  registered.overlays.length = 0;
  vi.doMock("../../omega/platform", () => ({ isMobileApp: mobile, isWebDeploy: web, caps: { vault: false, updater: false } }));
  await import("./index");
  return { sections: [...registered.sections], overlays: [...registered.overlays] };
}

afterEach(() => {
  vi.doUnmock("../../omega/platform");
  vi.resetModules();
});

describe("settings section registration by platform capability", () => {
  it("hides Passwords, Updates, and the vault overlay on mobile without those capabilities", async () => {
    const extensions = await registeredSettings(true, false);
    const ids = extensions.sections.map((section) => section.id);

    expect(ids).not.toContain("passwords");
    expect(ids).not.toContain("updates");
    expect(extensions.overlays.map((overlay) => overlay.id)).not.toContain("vault");
  });

  it("keeps the existing web settings sections unchanged", async () => {
    const extensions = await registeredSettings(false, true);
    const ids = extensions.sections.map((section) => section.id);

    expect(ids).toContain("passwords");
    expect(ids).toContain("updates");
  });
});
