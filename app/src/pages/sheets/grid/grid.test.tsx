import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Grid, colName, type CellChange } from "./Grid";
import { parseTSV, toTSV } from "./tsv";
import { extend, indexAt, jump, rect, single, stepInRange } from "./selection";

afterEach(cleanup);

describe("tsv", () => {
  it("round-trips plain cells", () => {
    const rows = [["a", "1"], ["b", "2"]];
    expect(parseTSV(toTSV(rows))).toEqual(rows);
  });
  it("quotes cells with tabs, newlines and quotes (Excel style)", () => {
    const rows = [['say "hi"', "two\nlines", "tab\there"]];
    expect(toTSV(rows)).toBe('"say ""hi"""\t"two\nlines"\t"tab\there"');
    expect(parseTSV(toTSV(rows))).toEqual(rows);
  });
  it("ignores one trailing newline and handles CRLF", () => {
    expect(parseTSV("1\t2\r\n3\t4\r\n")).toEqual([["1", "2"], ["3", "4"]]);
  });
  it("keeps empty fields", () => {
    expect(parseTSV("a\t\tc\n\tb")).toEqual([["a", "", "c"], ["", "b"]]);
  });
});

describe("selection", () => {
  it("rect normalises any corner order", () => {
    expect(rect(extend(single(5, 5), 2, 7))).toEqual({ r0: 2, r1: 5, c0: 5, c1: 7 });
  });
  it("jump goes to the edge of a data run, then to the next filled cell, then to the sheet edge", () => {
    const filled = new Set(["0,0", "1,0", "2,0", "6,0"]);
    const f = (r: number, c: number) => filled.has(`${r},${c}`);
    expect(jump({ row: 0, col: 0 }, 1, 0, 100, 10, f)).toEqual({ row: 2, col: 0 });
    expect(jump({ row: 2, col: 0 }, 1, 0, 100, 10, f)).toEqual({ row: 6, col: 0 });
    expect(jump({ row: 6, col: 0 }, 1, 0, 100, 10, f)).toEqual({ row: 99, col: 0 });
    expect(jump({ row: 6, col: 0 }, 0, 1, 100, 10, f)).toEqual({ row: 6, col: 9 });
  });
  it("indexAt finds the column under an x offset", () => {
    const x = [0, 100, 150, 300];
    expect(indexAt(x, 0)).toBe(0);
    expect(indexAt(x, 99)).toBe(0);
    expect(indexAt(x, 100)).toBe(1);
    expect(indexAt(x, 299)).toBe(2);
    expect(indexAt(x, 5000)).toBe(2);
  });
  it("Tab inside a range wraps to the next row of the range", () => {
    const s = extend(single(0, 0), 1, 1);
    const a = stepInRange(s, 0, 1);
    expect([a.row, a.col]).toEqual([0, 1]);
    const b = stepInRange(a, 0, 1);
    expect([b.row, b.col]).toEqual([1, 0]);
    expect(rect(b)).toEqual(rect(s));
  });
  it("colName", () => {
    expect([colName(0), colName(25), colName(26), colName(701), colName(702)]).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
  });
});

function Harness(props: { rows?: number; cols?: number; init?: Record<string, string>; spy?: (c: CellChange[]) => void }) {
  const [cells, setCells] = useState<Record<string, string>>(props.init ?? {});
  const raw = (r: number, c: number) => cells[`${r},${c}`] ?? "";
  return (
    <div style={{ height: 600 }}>
      <Grid
        docKey="t"
        rows={props.rows ?? 100}
        cols={props.cols ?? 10}
        getRaw={raw}
        getView={(r, c) => {
          const v = raw(r, c);
          return { text: v, align: v !== "" && !isNaN(Number(v)) ? "right" : "left" };
        }}
        onChange={(ch) => {
          props.spy?.(ch);
          setCells((prev) => {
            const n = { ...prev };
            for (const x of ch) n[`${x.row},${x.col}`] = x.raw;
            return n;
          });
        }}
      />
    </div>
  );
}

const sink = () => screen.getByTestId("grid-sink");
const nameBox = () => screen.getByLabelText("Cell address") as HTMLInputElement;
const formula = () => screen.getByLabelText("Formula") as HTMLInputElement;

describe("Grid", () => {
  it("renders only the visible window of a 5,000 × 30 sheet", () => {
    const init: Record<string, string> = {};
    for (let r = 0; r < 5000; r++) for (let c = 0; c < 30; c++) init[`${r},${c}`] = String(r * 30 + c);
    const t0 = performance.now();
    const { container } = render(<Harness rows={5000} cols={30} init={init} />);
    const ms = performance.now() - t0;
    const n = container.querySelectorAll(".gc-cell").length;
    expect(n).toBeGreaterThan(50);
    expect(n).toBeLessThan(2000);
    expect(container.querySelectorAll(".gc-rh").length).toBeLessThan(80);
    expect(ms).toBeLessThan(2000);
  });

  it("right-aligns numbers", () => {
    const { container } = render(<Harness init={{ "0,0": "42", "0,1": "abc" }} />);
    const cells = [...container.querySelectorAll(".gc-cell")];
    expect(cells.find((c) => c.textContent === "42")!.className).toContain("num");
    expect(cells.find((c) => c.textContent === "abc")!.className).not.toContain("num");
  });

  it("moves with arrows, Tab and Enter, and shows the A1 address", () => {
    render(<Harness />);
    expect(nameBox().value).toBe("A1");
    fireEvent.keyDown(sink(), { key: "ArrowRight" });
    fireEvent.keyDown(sink(), { key: "ArrowDown" });
    expect(nameBox().value).toBe("B2");
    fireEvent.keyDown(sink(), { key: "Tab" });
    expect(nameBox().value).toBe("C2");
    fireEvent.keyDown(sink(), { key: "Tab", shiftKey: true });
    fireEvent.keyDown(sink(), { key: "Enter", shiftKey: true });
    expect(nameBox().value).toBe("B1");
    fireEvent.keyDown(sink(), { key: "End", ctrlKey: true });
    fireEvent.keyDown(sink(), { key: "ArrowDown", ctrlKey: true });
    expect(nameBox().value).toBe("A100");
    fireEvent.keyDown(sink(), { key: "Home", ctrlKey: true });
    expect(nameBox().value).toBe("A1");
  });

  it("type-to-edit, Enter commits and moves down; the formula bar shows the raw text", () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    fireEvent.keyDown(sink(), { key: "=" });
    const ed = screen.getByLabelText("Cell editor") as HTMLInputElement;
    expect(ed.value).toBe("=");
    fireEvent.change(ed, { target: { value: "=1+2" } });
    fireEvent.keyDown(ed, { key: "Enter" });
    expect(spy).toHaveBeenCalledWith([{ row: 0, col: 0, raw: "=1+2" }]);
    expect(nameBox().value).toBe("A2");
    fireEvent.keyDown(sink(), { key: "ArrowUp" });
    expect(formula().value).toBe("=1+2");
  });

  it("Escape cancels an edit; F2 edits the existing text", () => {
    const spy = vi.fn();
    render(<Harness spy={spy} init={{ "0,0": "hello" }} />);
    fireEvent.keyDown(sink(), { key: "x" });
    fireEvent.keyDown(screen.getByLabelText("Cell editor"), { key: "Escape" });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Cell editor")).toBeNull();
    fireEvent.keyDown(sink(), { key: "F2" });
    expect((screen.getByLabelText("Cell editor") as HTMLInputElement).value).toBe("hello");
  });

  it("Delete clears the selected range, and undo/redo replay it", () => {
    const spy = vi.fn();
    const { container } = render(<Harness spy={spy} init={{ "0,0": "a", "0,1": "b", "1,0": "c" }} />);
    fireEvent.keyDown(sink(), { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(sink(), { key: "ArrowDown", shiftKey: true });
    expect(nameBox().value).toBe("A1:B2");
    fireEvent.keyDown(sink(), { key: "Delete" });
    expect(container.querySelectorAll(".gc-cell").length).toBe(0);
    fireEvent.keyDown(sink(), { key: "z", ctrlKey: true });
    expect([...container.querySelectorAll(".gc-cell")].map((c) => c.textContent).sort()).toEqual(["a", "b", "c"]);
    fireEvent.keyDown(sink(), { key: "z", ctrlKey: true, shiftKey: true });
    expect(container.querySelectorAll(".gc-cell").length).toBe(0);
    fireEvent.keyDown(sink(), { key: "z", metaKey: true });
    fireEvent.keyDown(sink(), { key: "y", ctrlKey: true });
    expect(container.querySelectorAll(".gc-cell").length).toBe(0);
  });

  it("pastes TSV from another app at the active cell", () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    fireEvent.keyDown(sink(), { key: "ArrowDown" });
    fireEvent.paste(sink(), { clipboardData: { getData: () => "1\t2\n3\t4\n" } });
    expect(spy).toHaveBeenLastCalledWith([
      { row: 1, col: 0, raw: "1" },
      { row: 1, col: 1, raw: "2" },
      { row: 2, col: 0, raw: "3" },
      { row: 2, col: 1, raw: "4" },
    ]);
    expect(nameBox().value).toBe("A2:B3");
  });

  it("copy writes the selection as TSV", () => {
    render(<Harness init={{ "0,0": "a", "0,1": "b" }} />);
    fireEvent.keyDown(sink(), { key: "ArrowRight", shiftKey: true });
    const setData = vi.fn();
    fireEvent.copy(sink(), { clipboardData: { setData } });
    expect(setData).toHaveBeenCalledWith("text/plain", "a\tb");
  });

  describe("where the browser fires no clipboard event", () => {
    const clip = (c: Partial<Clipboard>) => Object.defineProperty(navigator, "clipboard", { value: c, configurable: true });
    const toast = () => document.querySelector(".link-toast")?.textContent ?? "";
    afterEach(() => {
      vi.useRealTimers();
      document.querySelectorAll(".link-toast").forEach((t) => t.remove());
      Reflect.deleteProperty(navigator, "clipboard");
      Reflect.deleteProperty(document, "execCommand");
    });
    const flush = async () => {
      await act(async () => {
        vi.advanceTimersByTime(200);
        await Promise.resolve();
      });
      await act(async () => {});
    };

    it("copy uses the Clipboard API, and not when the copy event already carried it", async () => {
      vi.useFakeTimers();
      const writeText = vi.fn(async () => {});
      clip({ writeText });
      render(<Harness init={{ "0,0": "a" }} />);
      fireEvent.keyDown(sink(), { key: "c", metaKey: true });
      fireEvent.copy(sink(), { clipboardData: { setData: vi.fn() } });
      await flush();
      expect(writeText).not.toHaveBeenCalled();
      fireEvent.keyDown(sink(), { key: "c", metaKey: true });
      await flush();
      expect(writeText).toHaveBeenCalledWith("a");
      expect(toast()).toBe("");
    });

    it("a refused copy says so, and a refused cut keeps the cells", async () => {
      vi.useFakeTimers();
      clip({ writeText: vi.fn(async () => Promise.reject(new DOMException("denied", "NotAllowedError"))) });
      Object.defineProperty(document, "execCommand", { value: () => false, configurable: true });
      const spy = vi.fn();
      render(<Harness spy={spy} init={{ "0,0": "a" }} />);
      fireEvent.keyDown(sink(), { key: "x", ctrlKey: true });
      await flush();
      expect(toast()).toMatch(/^Couldn't copy/);
      expect(spy).not.toHaveBeenCalled();
    });

    it("a refused paste says so", async () => {
      vi.useFakeTimers();
      clip({ readText: vi.fn(async () => Promise.reject(new DOMException("denied", "NotAllowedError"))) });
      const spy = vi.fn();
      render(<Harness spy={spy} />);
      fireEvent.keyDown(sink(), { key: "v", metaKey: true });
      await flush();
      expect(toast()).toMatch(/^Couldn't paste/);
      expect(spy).not.toHaveBeenCalled();
    });

    it("paste reads the Clipboard API", async () => {
      vi.useFakeTimers();
      clip({ readText: vi.fn(async () => "7") });
      const spy = vi.fn();
      render(<Harness spy={spy} />);
      fireEvent.keyDown(sink(), { key: "v", metaKey: true });
      await flush();
      expect(spy).toHaveBeenLastCalledWith([{ row: 0, col: 0, raw: "7" }]);
    });
  });

  it("a single pasted value fills the whole selection", () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    fireEvent.keyDown(sink(), { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(sink(), { key: "ArrowDown", shiftKey: true });
    fireEvent.paste(sink(), { clipboardData: { getData: () => "x" } });
    expect(spy.mock.calls.at(-1)![0]).toHaveLength(3);
  });

  it("the name box jumps to an address", () => {
    render(<Harness />);
    const nb = nameBox();
    fireEvent.focus(nb);
    fireEvent.change(nb, { target: { value: "D7" } });
    act(() => {
      fireEvent.keyDown(nb, { key: "Enter" });
    });
    expect(nameBox().value).toBe("D7");
  });
});
