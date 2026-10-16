import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../../omega/store", () => {
  const debounce = <A extends unknown[]>(fn: (...a: A) => void) => {
    const d = (...a: A) => fn(...a);
    d.flush = () => {};
    return d;
  };
  return { store: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}) }, debounce };
});

import { isError } from "../formula";
import { buildEngine, formatNumber, sampleWorkbook, serialToISO, viewOf } from "./model";
import { readWorkbook, sheetToCsv, workbookToXlsx } from "./xlsx";
import ManufacturingSheet from "../ManufacturingSheet";
import { store } from "../../../omega/store";

afterEach(cleanup);

describe("sample workbook", () => {
  const doc = sampleWorkbook();
  const e = buildEngine(doc, () => new Date(2026, 9, 14));
  const plan = doc.sheets[0];

  it("has a build plan and a traveler", () => {
    expect(doc.sheets.map((s) => s.name)).toEqual(["P3 build plan", "Traveler"]);
  });
  it("computes totals with formulas and no errors", () => {
    for (const s of doc.sheets)
      for (const a1 of Object.keys(s.cells)) {
        const v = e.get(s.name, a1);
        expect(isError(v), `${s.name}!${a1} = ${JSON.stringify(v)}`).toBe(false);
      }
    // G5 = qty/unit × units planned
    expect(e.get(plan.name, "G5")).toBe(12);
    const total = e.get(plan.name, "I29") as number;
    expect(total).toBeGreaterThan(100000);
    expect(e.get(plan.name, "I30")).toBeCloseTo(total / 12, 6);
  });
  it("recalculates dependents when the units planned change", () => {
    const before = e.get(plan.name, "I29") as number;
    e.set(plan.name, "I2", "24");
    expect(e.get(plan.name, "I29")).toBeCloseTo(before * 2, 6);
    // the traveler's cross-sheet BOM cost per unit doesn't change with the unit count
    expect(e.get("Traveler", "E3")).toBeCloseTo(before / 12, 6);
    e.set(plan.name, "I2", "12");
  });
  it("traveler: TODAY() is a date, completion is a percent", () => {
    expect(serialToISO(e.get("Traveler", "B5") as number)).toBe("2026-10-14");
    expect(e.get("Traveler", "E5")).toBeCloseTo(4 / 12, 6);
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
    const doc = sampleWorkbook();
    const e = buildEngine(doc);
    const bytes = workbookToXlsx(doc, e);
    expect(bytes.length).toBeGreaterThan(1000);
    const back = readWorkbook(bytes, "P3 build plan.xlsx");
    expect(back.name).toBe("P3 build plan");
    expect(back.sheets.map((s) => s.name)).toEqual(["P3 build plan", "Traveler"]);
    const p = back.sheets[0];
    expect(p.cells.G5).toBe("=E5*F5");
    expect(p.cells.F5).toBe("=$I$2");
    expect(p.cells.C5).toBe("P3-RCV-0012");
    expect(p.cells.H5).toBe("18400");
    expect(p.styles.H5?.fmt).toBe("usd");
    expect(p.colWidths[3]).toBe(260);
    expect(back.sheets[1].cells.E3).toBe(doc.sheets[1].cells.E3);
    const e2 = buildEngine(back);
    expect(e2.get("P3 build plan", "I29")).toBeCloseTo(e.get("P3 build plan", "I29") as number, 6);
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
    const doc = sampleWorkbook();
    const csv = sheetToCsv(doc.sheets[0], buildEngine(doc));
    expect(csv.split("\r\n")[3]).toContain("Unit,Sub-assembly,Part no.");
    expect(csv).toContain('"P3 build plan — Hondo phase 2"'.replace(/"/g, ""));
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

  it("renders the sample build plan with computed totals and sheet tabs", async () => {
    const { container } = render(<ManufacturingSheet {...props} />);
    await screen.findByText("P3 build plan — Hondo phase 2");
    expect(screen.getByRole("tab", { name: /P3 build plan/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^Traveler/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Live: Traveler" })).toBeTruthy();
    // G5 = 1 × 12
    const nums = [...container.querySelectorAll(".gc-cell.num")].map((c) => c.textContent);
    expect(nums).toContain("$18,400.00");
    expect(nums.some((t) => t!.startsWith("$") && t!.length > 10)).toBe(true);
  });

  it("edits a cell, recalculates, and saves under mfg.sheet/<tab>", async () => {
    render(<ManufacturingSheet {...props} />);
    await screen.findByText("P3 build plan — Hondo phase 2");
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
    await waitFor(() =>
      expect(store.set).toHaveBeenCalledWith("mfg.sheet/t-mfg", expect.objectContaining({ name: "P3 build plan" })),
    );
  });

  it("adds a sheet and renames the workbook (tab title follows)", async () => {
    render(<ManufacturingSheet {...props} />);
    await screen.findByText("P3 build plan — Hondo phase 2");
    fireEvent.click(screen.getByLabelText("Add sheet"));
    expect(screen.getByRole("tab", { name: /Sheet 3/ })).toBeTruthy();
    fireEvent.click(screen.getByTitle("Rename workbook"));
    const input = screen.getByLabelText("Workbook name");
    fireEvent.change(input, { target: { value: "Unit 14 build" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.setTitle).toHaveBeenCalledWith("Unit 14 build");
  });
});
