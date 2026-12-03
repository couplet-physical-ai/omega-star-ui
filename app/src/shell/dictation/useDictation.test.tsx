import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  getStatus: vi.fn(),
  prepare: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  handlers: new Map<string, (payload: unknown) => void>(),
}));

vi.mock("./dictation", () => ({
  getStatus: native.getStatus,
  prepare: native.prepare,
  start: native.start,
  stop: native.stop,
  cancel: native.cancel,
  addListener: native.addListener,
  removeListener: native.removeListener,
  isUnsupported: (value: unknown) => typeof value === "object" && value !== null && "status" in value && value.status === "unsupported",
}));

import { useDictation } from "./useDictation";

afterEach(() => cleanup());

beforeEach(() => {
  vi.resetAllMocks();
  native.handlers.clear();
  native.getStatus.mockResolvedValue({ supported: true, ready: true, prepared: true });
  native.prepare.mockResolvedValue({ supported: true, ready: true, prepared: true });
  native.start.mockResolvedValue(undefined);
  native.stop.mockResolvedValue("the exawood website");
  native.cancel.mockResolvedValue(undefined);
  native.addListener.mockImplementation(async (event: string, callback: (payload: unknown) => void) => {
    native.handlers.set(event, callback);
    return { unregister: vi.fn().mockResolvedValue(undefined) };
  });
  native.removeListener.mockImplementation(async (listener: { unregister: () => Promise<void> }) => listener.unregister());
});

describe("useDictation", () => {
  it("prepares, subscribes before capture, corrects partials, and returns corrected final text", async () => {
    native.getStatus.mockResolvedValue({ supported: true, ready: false, prepared: false });
    native.stop.mockResolvedValue("the exawood website");
    const { result } = renderHook(() => useDictation({ language: "en-US", dictionary: ["Acme"] }));

    let started = false;
    await act(async () => { started = await result.current.start(); });
    expect(started).toBe(true);
    expect(native.prepare).toHaveBeenCalledOnce();
    expect(native.addListener).toHaveBeenCalledTimes(4);
    expect(native.start).toHaveBeenCalledWith({ language: "en-US", dictionary: ["Acme"] });
    expect(result.current.phase).toBe("listening");

    await act(async () => { native.handlers.get("partial")?.({ text: "exawood" }); });
    expect(result.current.text).toBe("Exowatt");

    let transcript = "";
    await act(async () => { transcript = await result.current.stop(); });
    expect(transcript).toBe("the Exowatt website");
    expect(result.current.text).toBe("the Exowatt website");
    expect(result.current.phase).toBe("idle");
    expect(native.removeListener).toHaveBeenCalledTimes(4);
  });

  it("reports unsupported native builds without attempting microphone capture", async () => {
    native.getStatus.mockResolvedValue({ status: "unsupported", reason: "plugin-missing" });
    const { result } = renderHook(() => useDictation());

    let started = true;
    await act(async () => { started = await result.current.start(); });
    expect(started).toBe(false);
    expect(result.current.supported).toBe(false);
    expect(result.current.error).toContain("plugin is not installed");
    expect(native.start).not.toHaveBeenCalled();
  });

  it("cancels without committing a transcript", async () => {
    const { result } = renderHook(() => useDictation());
    await act(async () => { await result.current.start(); });
    await act(async () => { native.handlers.get("partial")?.({ text: "draft" }); });
    expect(result.current.text).toBe("draft");

    await act(async () => { await result.current.cancel(); });
    expect(native.cancel).toHaveBeenCalledOnce();
    expect(result.current.text).toBe("");
    expect(result.current.phase).toBe("idle");
  });
});
