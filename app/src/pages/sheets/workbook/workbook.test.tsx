import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../../omega/store", () => {
  const debounce = <A extends unknown[]>(fn: (...a: A) => void) => {
    const d = (...a: A) => fn(...a);
    d.flush = () => {};
    return d;
  };
  return { store: { get: vi.fn(async (): Promise<unknown> => undefined), set: vi.fn(async () => {}) }, debounce };
});

import { isError } from "../formula";
import { buildEngine, emptyWorkbook, formatNumber, serialToISO, viewOf } from "./model";
import { fixtureWorkbook } from "./fixtures";
import { readWorkbook, sheetToCsv, workbookToXlsx } from "./xlsx";
import ManufacturingSheet from "../ManufacturingSheet";
import { store } from "../../../omega/store";

afterEach(() => {
  cleanup();
  vi.mocked(store.get).mockResolvedValue(undefined);
});

describe("a new workbook", () => {
  it("is one empty sheet: nothing invented", () => {
    const doc = emptyWorkbook();
    expect(doc.sheets.map((s) => s.name)).toEqual(["Sheet 1"]);
    expect(doc.sheets[0].cells).toEqual({});
  });
});

describe("formulas over a workbook", () => {
  const doc = fixtureWorkbook();
  const e = buildEngine(doc, () => new Date(2026, 9, 14));
  const plan = doc.sheets[0];

  it("computes totals with formulas and no errors", () => {
    for (const s of doc.sheets)
      for (const a1 of Object.keys(s.cells)) {
        const v = e.get(s.name, a1);
        expect(isError(v), `${s.name}!${a1} = ${JSON.stringify(v)}`).toBe(false);
      }
    // G5 = qty/unit × units planned
    expect(e.get(plan.name, "G5")).toBe(12);
    expect(e.get(plan.name, "I8")).toBe(2400);
    expect(e.get(plan.name, "I9")).toBe(200);
    expect(e.get(plan.name, "I10")).toBe(48);
    expect(e.get(plan.name, "I11")).toBe(100);
  });
  it("recalculates dependents when the units planned change", () => {
    e.set(plan.name, "I2", "24");
    expect(e.get(plan.name, "I8")).toBe(4800);
    // the traveler's cross-sheet reference follows
    expect(e.get("Traveler", "E3")).toBe(4800);
    e.set(plan.name, "I2", "12");
  });
  it("traveler: TODAY() is a date, completion is a percent", () => {
    expect(serialToISO(e.get("Traveler", "B5") as number)).toBe("2026-10-14");
    expect(e.get("Traveler", "E5")).toBeCloseTo(1 / 3, 6);
  });
});

describe("formatting", () => {
  it("formats numbers per style", () => {
    expect(formatNumber(1234.5, "usd")).toBe("$1,234.50");
    expect(formatNumber(0.25, "percent")).toBe("25.0%");
    expect(formatNumber(1234.567, "integer")).toBe("1,235");
    expect(formatNumber(46309, "date")).toBe("2026-10-14");
  });
  it("views: numbers right, errors flagged", () => {
    expect(viewOf(3).align).toBe("right");
    expect(viewOf({ error: "#DIV/0!" }).error).toBe(true);
    expect(viewOf("x").align).toBe("left");
  });
});

describe("xlsx", () => {
  it("round-trips values, formulas, formats and widths", () => {
    const doc = fixtureWorkbook();
    const e = buildEngine(doc);
    const bytes = workbookToXlsx(doc, e);
    expect(bytes.length).toBeGreaterThan(1000);
    const back = readWorkbook(bytes, "Fixture plan.xlsx");
    expect(back.name).toBe("Fixture plan");
    expect(back.sheets.map((s) => s.name)).toEqual(["Plan", "Traveler"]);
    const p = back.sheets[0];
    expect(p.cells.G5).toBe("=E5*F5");
    expect(p.cells.F5).toBe("=$I$2");
    expect(p.cells.C5).toBe("PN-1");
    expect(p.cells.H5).toBe("100");
    expect(p.styles.H5?.fmt).toBe("usd");
    expect(p.colWidths[3]).toBe(200);
    expect(back.sheets[1].cells.E3).toBe(doc.sheets[1].cells.E3);
    const e2 = buildEngine(back);
    expect(e2.get("Plan", "I8")).toBe(e.get("Plan", "I8"));
  });
  it("reads CSV, keeping leading-zero text as text", () => {
    const csv = "Part,Qty,Code\nA,3,0012\nB,=B2*2,x\n";
    const wb = readWorkbook(new TextEncoder().encode(csv), "parts.csv");
    const s = wb.sheets[0];
    expect(s.name).toBe("parts");
    expect(s.cells.B2).toBe("3");
    expect(s.cells.C2).toBe("'0012");
    expect(s.cells.B3).toBe("=B2*2");
    const e = buildEngine(wb);
    expect(e.get("parts", "B3")).toBe(6);
    expect(e.get("parts", "C2")).toBe("0012");
  });
  it("writes CSV values", () => {
    const doc = fixtureWorkbook();
    const csv = sheetToCsv(doc.sheets[0], buildEngine(doc));
    expect(csv.split("\r\n")[3]).toContain("Unit,Group,Part no.");
    expect(csv.split("\r\n")[4]).toContain("U,Frame,PN-1,Frame part,1,12,12,100,1200");
  });
});

describe("ManufacturingSheet", () => {
  const props = {
    tab: { id: "t-mfg", page: { kind: "mfg.sheet" }, title: "Manufacturing sheet", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "manufacturing", name: "Manufacturing & R&D", icon: "sun", color: "orange" as const, lifecycle: "02", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };

  it("a new sheet starts empty beside the live tabs", async () => {
    const { container } = render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /Sheet 1/ });
    expect(screen.getByRole("tab", { name: "Live: Traveler" })).toBeTruthy();
    expect([...container.querySelectorAll(".gc-cell")].every((c) => !c.textContent)).toBe(true);
  });

  it("renders a stored workbook with computed totals and sheet tabs", async () => {
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    const { container } = render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /^Plan/ });
    expect(screen.getByRole("tab", { name: /^Traveler/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Live: Traveler" })).toBeTruthy();
    const nums = [...container.querySelectorAll(".gc-cell.num")].map((c) => c.textContent);
    expect(nums).toContain("$1,200.00");
    expect(nums).toContain("$2,400.00");
  });

  it("edits a cell, recalculates, and saves under mfg.sheet/<tab>", async () => {
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /^Plan/ });
    const nb = screen.getByLabelText("Cell address");
    fireEvent.focus(nb);
    fireEvent.change(nb, { target: { value: "K1" } });
    fireEvent.keyDown(nb, { key: "Enter" });
    const sink = screen.getByTestId("grid-sink");
    fireEvent.keyDown(sink, { key: "=" });
    const ed = screen.getByLabelText("Cell editor");
    fireEvent.change(ed, { target: { value: "=I2*2" } });
    fireEvent.keyDown(ed, { key: "Enter" });
    await waitFor(() => expect(screen.getAllByText("24").length).toBeGreaterThan(0));
    fireEvent.keyDown(sink, { key: "ArrowUp" });
    expect(screen.getByLabelText("Cell address")).toHaveProperty("value", "K1");
    expect(screen.getByLabelText("Formula")).toHaveProperty("value", "=I2*2");
    await waitFor(() => expect(store.set).toHaveBeenCalledWith("mfg.sheet/t-mfg", expect.objectContaining({ name: "Fixture plan" })));
  });

  it("adds a sheet and renames the workbook (tab title follows)", async () => {
    render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /Sheet 1/ });
    fireEvent.click(screen.getByLabelText("Add sheet"));
    expect(screen.getByRole("tab", { name: /Sheet 2/ })).toBeTruthy();
    fireEvent.click(screen.getByTitle("Rename workbook"));
    const input = screen.getByLabelText("Workbook name");
    fireEvent.change(input, { target: { value: "Unit 14 build" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.setTitle).toHaveBeenCalledWith("Unit 14 build");
  });
});
