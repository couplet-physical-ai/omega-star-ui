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

vi.mock("./files", async (orig) => ({ ...(await orig<typeof import("./files")>()), pickFile: vi.fn(async () => null) }));

import { isError } from "../formula";
import { buildEngine, emptyWorkbook, formatNumber, serialToISO, viewOf } from "./model";
import { fixtureWorkbook } from "./fixtures";
import { readWorkbook, sheetToCsv, workbookToXlsx } from "./xlsx";
import ManufacturingSheet from "../ManufacturingSheet";
import { store } from "../../../omega/store";
import { pickFile } from "./files";

afterEach(() => {
  cleanup();
  vi.mocked(store.get).mockReset().mockResolvedValue(undefined);
  vi.mocked(store.set).mockReset().mockResolvedValue(undefined);
  vi.mocked(pickFile).mockReset().mockResolvedValue(null);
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

  /** The page opened on My sheets (a new tab opens on Work orders). */
  const onSheets = { ...props, tab: { ...props.tab, page: { kind: "mfg.sheet", params: { live: "sheets" } } } };

  it("a new workbook starts with one empty sheet; the views sit in the switcher above", async () => {
    const { container } = render(<ManufacturingSheet {...onSheets} />);
    await screen.findByRole("tab", { name: /Sheet 1/ });
    expect(screen.getByRole("button", { name: "Traveler" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Live:/ })).toBeNull();
    expect([...container.querySelectorAll(".gc-cell")].every((c) => !c.textContent)).toBe(true);
  });

  it("a stored workbook opens on My sheets, with computed totals and sheet tabs", async () => {
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    const { container } = render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /^Plan/ });
    expect(screen.getByRole("tab", { name: /^Traveler/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "My sheets" }).getAttribute("aria-pressed")).toBe("true");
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
    render(<ManufacturingSheet {...onSheets} />);
    await screen.findByRole("tab", { name: /Sheet 1/ });
    fireEvent.click(screen.getByLabelText("Add sheet"));
    expect(screen.getByRole("tab", { name: /Sheet 2/ })).toBeTruthy();
    fireEvent.click(screen.getByTitle("Rename workbook"));
    const input = screen.getByLabelText("Workbook name");
    fireEvent.change(input, { target: { value: "Unit 14 build" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.setTitle).toHaveBeenCalledWith("Unit 14 build");
  });

  /** Types a value into a cell through the address box and the cell editor. */
  function typeInto(addr: string, value: string) {
    const nb = screen.getByLabelText("Cell address");
    fireEvent.focus(nb);
    fireEvent.change(nb, { target: { value: addr } });
    fireEvent.keyDown(nb, { key: "Enter" });
    const sink = screen.getByTestId("grid-sink");
    fireEvent.keyDown(sink, { key: value[0] });
    const ed = screen.getByLabelText("Cell editor");
    fireEvent.change(ed, { target: { value } });
    fireEvent.keyDown(ed, { key: "Enter" });
  }
  const csv = (text: string, name: string) => ({ name, bytes: new TextEncoder().encode(text) });

  it("importing over a workbook with content asks first: add as a new sheet keeps what's there", async () => {
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    vi.mocked(pickFile).mockResolvedValue(csv("Part,Qty\nBolt,4\n", "counts.csv"));
    render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /^Plan/ });
    fireEvent.click(screen.getByRole("button", { name: /Import/ }));
    const ask = await screen.findByRole("alertdialog", { name: "Import counts.csv" });
    expect(ask.textContent).toContain("Add the sheet from “counts.csv” to this workbook?");
    expect(ask.textContent).toContain("Replacing can't be undone");
    expect(store.set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add as a new sheet" }));
    await screen.findByRole("tab", { name: /^counts/ });
    expect(screen.getByRole("tab", { name: /^Plan/ })).toBeTruthy();
    await waitFor(() => expect(store.set).toHaveBeenCalledWith("mfg.sheet/t-mfg", expect.objectContaining({ name: "Fixture plan" })));
    expect(screen.getByText("Added 1 sheet from counts.csv.")).toBeTruthy();
  });

  it("importing can replace the workbook when asked, and Cancel leaves it alone", async () => {
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    vi.mocked(pickFile).mockResolvedValue(csv("A,B\n1,2\n", "other.csv"));
    render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /^Plan/ });
    fireEvent.click(screen.getByRole("button", { name: /Import/ }));
    await screen.findByRole("alertdialog", { name: "Import other.csv" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("tab", { name: /^Plan/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Import/ }));
    await screen.findByRole("alertdialog", { name: "Import other.csv" });
    fireEvent.click(screen.getByRole("button", { name: "Replace workbook" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /^Plan/ })).toBeNull());
    expect(screen.getByRole("tab", { name: /^other/ })).toBeTruthy();
  });

  it("an empty workbook is simply replaced by an import (nothing to lose, no question)", async () => {
    vi.mocked(pickFile).mockResolvedValue(csv("A\n1\n", "fresh.csv"));
    render(<ManufacturingSheet {...onSheets} />);
    await screen.findByRole("tab", { name: /Sheet 1/ });
    fireEvent.click(screen.getByRole("button", { name: /Import/ }));
    await screen.findByRole("tab", { name: /^fresh/ });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("a failed save says so and keeps a Retry until it works", async () => {
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    vi.mocked(store.set).mockRejectedValueOnce(new Error("disk full"));
    render(<ManufacturingSheet {...props} />);
    await screen.findByRole("tab", { name: /^Plan/ });
    typeInto("K1", "7");
    await screen.findByText(/^Couldn't save your sheets/);
    expect(screen.getByText(/only in this window until saving works again/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/^Couldn't save your sheets/)).toBeNull());
    expect(store.set).toHaveBeenCalledTimes(2);
  });

  it("a workbook that won't load shows the problem and never saves a blank one over it", async () => {
    vi.mocked(store.get).mockRejectedValueOnce(new Error("store offline"));
    render(<ManufacturingSheet {...onSheets} />);
    await screen.findByText("Couldn't open this workbook");
    expect(screen.queryByLabelText("Cell address")).toBeNull();
    expect(store.set).not.toHaveBeenCalled();
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("tab", { name: /^Plan/ });
    expect(store.set).not.toHaveBeenCalled();
  });

  it("a link with sheet= and cell= opens that sheet with that cell selected", async () => {
    vi.mocked(store.get).mockResolvedValue(fixtureWorkbook());
    render(<ManufacturingSheet {...props} tab={{ ...props.tab, page: { kind: "mfg.sheet", params: { live: "sheets", sheet: "Traveler", cell: "B3" } } }} />);
    const tab = await screen.findByRole("tab", { name: /^Traveler/ });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(screen.getByLabelText("Cell address")).toHaveProperty("value", "B3"));
  });

  it("an error cell explains itself in the formula bar", async () => {
    render(<ManufacturingSheet {...onSheets} />);
    await screen.findByRole("tab", { name: /Sheet 1/ });
    typeInto("C2", "=Z99/0");
    fireEvent.keyDown(screen.getByTestId("grid-sink"), { key: "ArrowUp" });
    const bar = screen.getByLabelText("Formula");
    await waitFor(() => expect(bar.getAttribute("aria-invalid")).toBe("true"));
    expect(bar.getAttribute("title")).toBe("#DIV/0! — division by zero");
  });
});
