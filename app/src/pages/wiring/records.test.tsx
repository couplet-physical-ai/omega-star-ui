import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import type { PageProps } from "../types";
import EntityPage from "../entity/EntityPage";
import { ENTITIES, isEntityType } from "../entity/kinds";
import fixture from "./__tests__/fixtures/omegastar-local.json";

const props = (type: string, id: string) => ({ tab: { id: "t1", page: { kind: "os.entity", params: { type, id } }, title: "Record" }, space: { id: "deployment" }, visible: true, setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn() }) as unknown as PageProps;
const boot = (path: string, value: unknown) => {
  const fake = fakeData({ status: signedInStatus() });
  fake.onQuery = (p) => p === path ? value : { items: [], next_cursor: null };
  setDataBackend(fake);
};
afterEach(() => { cleanup(); mirror.dispose(); clearQueries(); setDataBackend(null); });

describe("Canonical wiring record links", () => {
  it("opens a query-only connection instead of silently falling back to Finder", async () => {
    const row = { ...fixture.connections[0], code: "TEST-CABLE-0001", from_port: "port-A", to_port: "port-B" };
    boot(`/connections/${row.id}`, row);
    expect(isEntityType("connection")).toBe(true);
    expect(ENTITIES.connection.mirror).toBeNull();
    render(<EntityPage {...props("connection", row.id)} />);
    // The record page names the run in words; its code is a chip (the entity area owns the layout).
    const h1 = await screen.findByRole("heading", { name: /cable run/i });
    expect(h1.querySelector('[title="TEST-CABLE-0001"]')).toBeTruthy();
    // Wiring & cables is one click away: the next step's button, else ⋯ › Open in Wiring & cables.
    if (!screen.queryByRole("button", { name: /^Open wiring/ })) {
      fireEvent.click(screen.getByRole("button", { name: /More actions/ }));
      expect(await screen.findByRole("menuitem", { name: /Open in Wiring & cables/ })).toBeTruthy();
    }
  });
  it("opens document body as inert text through authenticated data access", async () => {
    boot("/documents/doc-1", { id: "doc-1", title: "Wiring evidence record", body: "<script>bad()</script>", entity_type: "site", entity_id: null, created_at: "2026-10-16T10:00:00Z" });
    render(<EntityPage {...props("document", "doc-1")} />);
    expect(await screen.findByRole("heading", { name: /Wiring evidence record/ })).toBeTruthy();
    expect(screen.getAllByText("<script>bad()</script>").length).toBeGreaterThan(0);
    expect(document.querySelector("pre script")).toBeNull();
  });
});
