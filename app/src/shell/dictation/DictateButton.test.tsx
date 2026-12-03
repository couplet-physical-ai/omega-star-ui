import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ useDictation: vi.fn() }));
vi.mock("./useDictation", () => ({ useDictation: mocks.useDictation }));
vi.mock("../../omega/platform", () => ({ isMobileApp: true }));

import { DictateButton } from "./DictateButton";

afterEach(() => cleanup());

beforeEach(() => {
  vi.resetAllMocks();
  mocks.useDictation.mockReturnValue({
    phase: "listening",
    text: "",
    level: 0.5,
    error: null,
    supported: true,
    availability: { supported: true, ready: true, prepared: true },
    start: vi.fn().mockResolvedValue(true),
    stop: vi.fn().mockResolvedValue("Earth"),
    cancel: vi.fn().mockResolvedValue(undefined),
  });
});

describe("DictateButton", () => {
  it("replaces the saved textarea selection, dispatches input, and reports the final text", async () => {
    const target = document.createElement("textarea");
    target.value = "Hello world";
    target.setSelectionRange(6, 11);
    const input = vi.fn();
    target.addEventListener("input", input);
    const onText = vi.fn();
    const targetRef = { current: target };
    render(<DictateButton targetRef={targetRef} onText={onText} />);

    const button = screen.getByRole("button", { name: "Stop dictation" });
    fireEvent.pointerDown(button);
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });

    expect(target.value).toBe("Hello Earth");
    expect(target.selectionStart).toBe(11);
    expect(input).toHaveBeenCalledOnce();
    expect(onText).toHaveBeenCalledWith("Earth");
  });

  it("inserts at a contenteditable selection", async () => {
    const target = document.createElement("div");
    target.setAttribute("contenteditable", "true");
    target.textContent = "Hello world";
    document.body.appendChild(target);
    const textNode = target.firstChild!;
    const selection = document.getSelection()!;
    const range = document.createRange();
    range.setStart(textNode, 6);
    range.setEnd(textNode, 11);
    selection.removeAllRanges();
    selection.addRange(range);
    const targetRef = { current: target };
    render(<DictateButton targetRef={targetRef} onText={() => undefined} />);

    const button = screen.getByRole("button", { name: "Stop dictation" });
    fireEvent.pointerDown(button);
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });

    expect(target.textContent).toBe("Hello Earth");
    expect(document.getSelection()?.isCollapsed).toBe(true);
    target.remove();
  });

  it("returns text through onText when no editable target is supplied", async () => {
    const onText = vi.fn();
    render(<DictateButton onText={onText} />);
    const button = screen.getByRole("button", { name: "Stop dictation" });
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });
    expect(onText).toHaveBeenCalledWith("Earth");
  });
});
