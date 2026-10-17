import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { DataTable, visibleColumns, type Column } from "./DataTable";

interface R {
  id: string;
  note: string | null;
  tool: string;
}
const cols: Column<R>[] = [
  { key: "id", label: "Id", width: "80px", cell: (r) => r.id },
  { key: "note", label: "Notes", width: "1fr", hideEmpty: (r) => r.note, cell: (r) => r.note },
  { key: "tool", label: "Tool", width: "1fr", hideEmpty: (r) => r.tool, cell: (r) => r.tool },
];

describe("DataTable hideEmpty", () => {
  it("drops an opt-in column only when every row's value is empty", () => {
    const rows: R[] = [
      { id: "a", note: null, tool: "  " },
      { id: "b", note: "", tool: "Torque wrench" },
    ];
    expect(visibleColumns(cols, rows).map((c) => c.key)).toEqual(["id", "tool"]);
    expect(visibleColumns(cols, [{ id: "c", note: "Re-torqued", tool: "" }]).map((c) => c.key)).toEqual(["id", "note"]);
    // Nothing opted in: the same array, so memoised callers don't re-render.
    const plain = [cols[0]];
    expect(visibleColumns(plain, rows)).toBe(plain);
  });

  it("draws the header without the empty column", () => {
    render(<DataTable label="Steps" rows={[{ id: "a", note: null, tool: "Torque wrench" }]} columns={cols} rowKey={(r) => r.id} />);
    const heads = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(["Id", "Tool"]);
  });
});
