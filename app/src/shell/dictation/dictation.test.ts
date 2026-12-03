import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mobile: true,
  invoke: vi.fn(),
  addPluginListener: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  addPluginListener: mocks.addPluginListener,
}));
vi.mock("../../omega/platform", () => ({ get isMobileApp() { return mocks.mobile; } }));

import { addListener, cancel, getStatus, isUnsupported, prepare, removeListener, start, stop } from "./dictation";

afterEach(() => vi.clearAllMocks());

beforeEach(() => { mocks.mobile = true; });

describe("native dictation wrapper", () => {
  it("routes the thin API through the Phonon plugin commands", async () => {
    mocks.invoke
      .mockResolvedValueOnce({ supported: true, ready: true })
      .mockResolvedValueOnce({ supported: true, ready: true })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce("hello")
      .mockResolvedValueOnce(undefined);

    expect(await getStatus()).toEqual({ supported: true, ready: true });
    expect(await prepare()).toEqual({ supported: true, ready: true });
    expect(await start({ language: "en-US", dictionary: ["Exowatt"] })).toBeUndefined();
    expect(await stop()).toBe("hello");
    expect(await cancel()).toBeUndefined();
    expect(mocks.invoke.mock.calls.map(([command]) => command)).toEqual([
      "plugin:phonon|status",
      "plugin:phonon|prepare",
      "plugin:phonon|start",
      "plugin:phonon|stop",
      "plugin:phonon|cancel",
    ]);
    expect(mocks.invoke).toHaveBeenNthCalledWith(3, "plugin:phonon|start", { language: "en-US", dictionary: ["Exowatt"] });
  });

  it("returns unsupported without reaching IPC outside the mobile app", async () => {
    mocks.mobile = false;
    const result = await getStatus();
    expect(result).toEqual({ status: "unsupported", reason: "not-mobile" });
    expect(isUnsupported(result)).toBe(true);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("converts only a missing native plugin to unsupported", async () => {
    mocks.invoke.mockRejectedValueOnce(new Error("Command plugin:phonon|status not found"));
    expect(await getStatus()).toEqual({ status: "unsupported", reason: "plugin-missing" });

    mocks.invoke.mockRejectedValueOnce(new Error("Microphone permission was not granted."));
    await expect(start()).rejects.toThrow("Microphone permission was not granted.");
  });

  it("subscribes through addPluginListener and unregisters cleanly", async () => {
    const listener = { unregister: vi.fn().mockResolvedValue(undefined) };
    mocks.addPluginListener.mockResolvedValue(listener);
    const callback = vi.fn();
    const result = await addListener("partial", callback);
    expect(mocks.addPluginListener).toHaveBeenCalledWith("phonon", "partial", callback);
    expect(result).toBe(listener);
    await removeListener(result);
    expect(listener.unregister).toHaveBeenCalledOnce();
  });
});
