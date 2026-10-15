import { describe, expect, it } from "vitest";
import { pageTools, toolList } from "./tools";

// Must match PAGE_TOOLS in crates/omega-mcp/tests/coverage.rs (the MCP coverage test).
const EXPECTED = [
  "sheet_list", "sheet_read", "sheet_write", "sheet_add_sheet",
  "inventory_query", "inventory_update", "inventory_export",
  "orders_list", "orders_get", "orders_create", "orders_set_status",
  "timeline_list", "timeline_add", "timeline_update", "timeline_delete",
  "ops_list", "ops_add", "ops_move", "ops_update",
  "goals_list", "goals_add", "goals_set",
  "cad_open", "cad_info",
  "orb_plan", "orb_apply",
  "canvas_read", "canvas_apply",
];

describe("page tools", () => {
  it("are the documented set, unique, with object schemas", () => {
    const names = pageTools.map((t) => t.name);
    expect([...names].sort()).toEqual([...EXPECTED].sort());
    expect(new Set(names).size).toBe(names.length);
    for (const t of toolList()) {
      expect(t.inputSchema.type, t.name).toBe("object");
      expect(t.inputSchema.properties, t.name).toBeTypeOf("object");
      expect(t.description.length, t.name).toBeGreaterThan(20);
      expect(Object.keys(t.inputSchema.properties), t.name).not.toContain("reason");
      for (const r of t.inputSchema.required ?? []) expect(t.inputSchema.properties, `${t.name} requires ${r}`).toHaveProperty(r);
      expect(t.kinds.length, t.name).toBeGreaterThan(0);
      expect(/^(omega|page|jev)_/.test(t.name), t.name).toBe(false);
    }
  });

  it("act only when they change something", () => {
    const reads = pageTools.filter((t) => !t.acts).map((t) => t.name).sort();
    expect(reads).toEqual(["cad_info", "canvas_read", "goals_list", "inventory_query", "ops_list", "orb_plan", "orders_get", "orders_list", "sheet_list", "sheet_read", "timeline_list"]);
  });
});
