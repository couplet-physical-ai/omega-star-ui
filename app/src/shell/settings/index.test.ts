import { afterEach, describe, expect, it, vi } from "vitest";

async function registeredSettings(mobile: boolean, web: boolean) {
  vi.resetModules();
  vi.doMock("../../omega/platform", async () => {
    const actual = await vi.importActual<typeof import("../../omega/platform")>("../../omega/platform");
    return {
      ...actual,
      isMobileApp: mobile,
      isWebDeploy: web,
      caps: { ...actual.caps, vault: false, updater: false },
    };
  });
  const { extensions } = await import("../extensions");
  await import("./index");
  return extensions;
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
