import { describe, expect, it, vi } from "vitest";

const platformState = vi.hoisted(() => ({ mobile: false }));
vi.mock("../omega", () => ({ omega: { isDesktop: true } }));
vi.mock("../omega/platform", () => ({ get isMobileApp() { return platformState.mobile; } }));
vi.mock("./session", () => ({ isMac: false }));

import { hasOwnWindowControls } from "./WindowControls";

describe("hasOwnWindowControls", () => {
  it("keeps controls on non-Mac desktop windows", () => {
    platformState.mobile = false;
    expect(hasOwnWindowControls()).toBe(true);
  });

  it("never draws desktop window controls in a Tauri mobile app", () => {
    platformState.mobile = true;
    expect(hasOwnWindowControls()).toBe(false);
  });
});
