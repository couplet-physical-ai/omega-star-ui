import { describe, expect, it } from "vitest";
import { pageTools, toolList } from "./tools";

// Must match PAGE_TOOLS in crates/omega-mcp/tests/coverage.rs (the MCP coverage test).
const EXPECTED = [
  "sheet_list", "sheet_read", "sheet_write", "sheet_add_sheet",
  "inventory_query", "inventory_update", "inventory_export",
  "orders_list", "orders_get", "orders_create", "orders_set_status",
  "inbound_list", "inbound_get", "inbound_expect", "inbound_set_status",
  "timeline_list", "timeline_add", "timeline_update", "timeline_delete",
  "commission_scan_qr", "commission_continue", "commission_status",
  "sites_list", "sites_list_provisionings", "sites_commission_unit",
  "connections_list",
  "ops_list", "ops_add", "ops_move", "ops_update",
  "goals_list", "goals_add", "goals_set",
  "cad_open", "cad_info",
  "orb_plan", "orb_apply",
  "canvas_read", "canvas_apply", "easel_list", "easel_delete",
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
    expect(reads).toEqual([
      "cad_info", "canvas_read", "commission_status", "connections_list", "easel_list", "goals_list", "inbound_get", "inbound_list", "inventory_query", "ops_list", "orb_plan", "orders_get", "orders_list",
      "sheet_list", "sheet_read", "sites_list", "sites_list_provisionings", "timeline_list",
    ]);
  });
});
