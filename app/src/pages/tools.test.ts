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
  "ems_fleet", "ems_site", "ems_open",
  "goals_list", "goals_add", "goals_set",
  "cad_open", "cad_info",
  "orb_plan", "orb_apply",
  "canvas_read", "canvas_apply", "easel_list", "easel_delete",
  "canvas_list", "canvas_open", "canvas_create", "canvas_rename", "canvas_delete", "canvas_members", "canvas_invite",
  "canvas_invite_revoke", "canvas_member_remove", "canvas_share_link", "canvas_join", "canvas_invite_respond",
  "canvas_people", "canvas_mentions", "canvas_mentions_read", "canvas_upload",
  "record_search", "record_get", "record_open",
  "tuesday_my_items", "tuesday_inbox", "tuesday_search", "tuesday_item", "tuesday_links",
  "tuesday_update", "tuesday_comment", "tuesday_mark_read", "tuesday_link", "tuesday_create_item", "tuesday_unlink",
  "zip_summary", "zip_requests", "zip_request", "zip_approvals", "zip_purchase_orders", "zip_purchase_order", "zip_matches", "zip_sync", "zip_open",
  "web_info", "web_navigate",
  "embed_info", "embed_navigate",
  "glance_summary", "changewatch_list", "journey_get", "journey_open", "unit_get", "scenes_evidence", "survey_evidence",
  "transit_list", "transit_get", "transit_open",
  "docs_view_read", "docs_view_insert", "docs_view_link", "docs_view_open", "docs_view_list",
  "layout_get", "plugins_list", "layout_apply_ops", "layout_customize", "plugin_install", "plugin_uninstall",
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
      "cad_info", "canvas_list", "canvas_members", "canvas_mentions", "canvas_people", "canvas_read", "changewatch_list", "commission_status", "connections_list", "docs_view_link", "docs_view_list", "docs_view_read", "easel_list", "embed_info", "ems_fleet", "ems_site", "glance_summary", "goals_list",
      "inbound_get", "inbound_list", "inventory_query", "journey_get", "layout_get", "ops_list", "orb_plan", "orders_get", "orders_list", "plugins_list", "record_get", "record_search", "scenes_evidence",
      "sheet_list", "sheet_read", "sites_list", "sites_list_provisionings", "survey_evidence", "timeline_list",
      "transit_get", "transit_list", "tuesday_inbox", "tuesday_item", "tuesday_links", "tuesday_my_items", "tuesday_search", "unit_get", "web_info",
      "zip_approvals", "zip_matches", "zip_purchase_order", "zip_purchase_orders", "zip_request", "zip_requests", "zip_summary",
    ]);
  });
});
