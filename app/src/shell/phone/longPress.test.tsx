import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LONG_PRESS_MS, useLongPress, type LongPressPoint } from "./longPress";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Probe({ onLongPress, onClick }: { onLongPress(point: LongPressPoint): void; onClick(): void }) {
  return <button {...useLongPress(onLongPress)} onClick={onClick}>Press me</button>;
}

describe("useLongPress", () => {
  it("fires at 500ms with the original point and suppresses the following click", () => {
    vi.useFakeTimers();
    const onLongPress = vi.fn();
    const onClick = vi.fn();
    render(<Probe onLongPress={onLongPress} onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Press me" });

    fireEvent.pointerDown(button, { pointerType: "touch", pointerId: 4, button: 0, clientX: 21, clientY: 34 });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS - 1));
    expect(onLongPress).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onLongPress).toHaveBeenCalledWith({ clientX: 21, clientY: 34 });

    fireEvent.pointerUp(button, { pointerType: "touch", pointerId: 4, button: 0, clientX: 21, clientY: 34 });
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("cancels when the pointer moves more than 8px before the timer fires", () => {
    vi.useFakeTimers();
    const onLongPress = vi.fn();
    render(<Probe onLongPress={onLongPress} onClick={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Press me" });

    fireEvent.pointerDown(button, { pointerType: "touch", pointerId: 2, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(button, { pointerType: "touch", pointerId: 2, clientX: 19, clientY: 10 });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("does not arm for a mouse pointer (right-click remains the mouse context-menu path)", () => {
    vi.useFakeTimers();
    const onLongPress = vi.fn();
    render(<Probe onLongPress={onLongPress} onClick={vi.fn()} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Press me" }), { pointerType: "mouse", pointerId: 1, button: 0 });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(onLongPress).not.toHaveBeenCalled();
  });
});
