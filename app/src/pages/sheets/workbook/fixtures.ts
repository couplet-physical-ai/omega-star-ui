// Test fixture for the Manufacturing sheet: a two-sheet workbook with formulas (sums, cross-sheet
// references, SUMIF, VLOOKUP, TODAY) for the formula, xlsx and tool tests. Never imported by the app.

import { newSheet, toA1, type CellStyle, type SheetDoc, type WorkbookDoc } from "./model";

function sheet(name: string, id: string, fill: (set: (a: string, v: string | number, st?: CellStyle) => void) => void): SheetDoc {
  const s = newSheet(name, id);
  fill((a, v, st) => {
    s.cells[a] = String(v);
    if (st) s.styles[a] = st;
  });
  return s;
}

/** Plan: two lines × units planned (I2 = 12); totals in row 8, cost per unit I9. */
function plan(): SheetDoc {
  const s = sheet("Plan", "sh-plan", (set) => {
    set("A1", "Plan", { b: true });
    set("H2", "Units planned", { b: true });
    set("I2", 12, { b: true, fmt: "integer" });
    ["Unit", "Group", "Part no.", "Description", "Qty / unit", "Units planned", "Total qty", "Unit cost", "Extended cost"].forEach((h, i) => set(toA1(3, i), h, { b: true }));
    const lines: [string, string, number, number][] = [
      ["Frame", "PN-1", 1, 100],
      ["Lens", "PN-2", 4, 25],
    ];
    lines.forEach(([group, part, qty, cost], i) => {
      const r = 5 + i;
      set(`A${r}`, "U");
      set(`B${r}`, group);
      set(`C${r}`, part);
      set(`D${r}`, `${group} part`);
      set(`E${r}`, qty);
      set(`F${r}`, "=$I$2");
      set(`G${r}`, `=E${r}*F${r}`, { fmt: "integer" });
      set(`H${r}`, cost, { fmt: "usd" });
      set(`I${r}`, `=G${r}*H${r}`, { fmt: "usd" });
    });
    set("A8", "Total", { b: true });
    set("G8", "=SUM(G5:G6)", { b: true, fmt: "integer" });
    set("I8", "=SUM(I5:I6)", { b: true, fmt: "usd" });
    set("A9", "Cost per unit");
    set("I9", "=IFERROR(I8/$I$2, 0)", { fmt: "usd" });
    set("A10", "Lens qty");
    set("I10", '=SUMIF(B5:B6, "Lens*", G5:G6)', { fmt: "integer" });
    set("A11", "PN-1 cost (lookup)");
    set("I11", '=VLOOKUP("PN-1", C5:H6, 6, FALSE)', { fmt: "usd" });
  });
  s.colWidths = { 3: 200 };
  return s;
}

/** Traveler: the plan's total (E3, cross-sheet), TODAY() (B5), three steps with one signed off (E5 = 1/3). */
function traveler(): SheetDoc {
  return sheet("Traveler", "sh-trav", (set) => {
    set("A1", "Traveler", { b: true });
    set("A5", "Printed", { b: true });
    set("B5", "=TODAY()", { fmt: "date" });
    set("D3", "Plan total", { b: true });
    set("E3", "='Plan'!I8", { fmt: "usd" });
    set("D4", "Std time (h)", { b: true });
    set("E4", "=ROUND(SUM(D8:D10)/60, 1)", { fmt: "number" });
    set("D5", "Complete", { b: true });
    set("E5", "=COUNTA(F8:F10)/COUNT(A8:A10)", { fmt: "percent" });
    ["Step", "Operation", "Work center", "Std time (min)", "Operator", "Signed off"].forEach((h, i) => set(toA1(6, i), h, { b: true }));
    [30, 60, 90].forEach((min, i) => {
      set(`A${8 + i}`, i + 1);
      set(`B${8 + i}`, `Step ${i + 1}`);
      set(`D${8 + i}`, min);
    });
    set("F8", "TRUE");
  });
}

export function fixtureWorkbook(): WorkbookDoc {
  return { version: 1, name: "Fixture plan", sheets: [plan(), traveler()], active: "sh-plan" };
}
