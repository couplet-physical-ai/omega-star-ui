import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend, type OsMirror, type QueryParams } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { TuesdayLinkRow, TuesdayStatus } from "../../omega/tuesday";
import type { PageProps } from "../types";
import EntityPage from "./EntityPage";
import { setShareServer } from "../../shell/share";
import { askTop } from "./pinTop";
import { mergeHits, resetSearchIndex, searchLocal } from "./search";
import { canonicalUrl } from "./kinds";

const SERIAL = "01a0e827-8820-798d-a6cc-dea10aac7eb2";
const stamp = { created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-14T10:00:00Z" };
const ENT: OsMirror["entities"] = {
  parts: [{ id: "p1", part_number: "P3", name: "P3 power unit", part_class: "assembly", trace_level: "serial", attrs: {}, ...stamp } as never],
  part_revisions: [{ id: "r1", part_id: "p1", rev: "B", status: "released", released_at: "2026-09-01T00:00:00Z", ...stamp } as never],
  bom_lines: [],
  lots: [{ id: "lot1", lot_code: "LOT-2026-0917", part_id: "p1", supplier: "Acme", status: "released", qty_received: 40, attrs: {}, ...stamp } as never],
  sites: [{ id: "s1", code: "SITE-ALPINE", name: "Alpine", status: "operating", ems_site_id: "site-0057", ...stamp } as never],
  ncrs: [{ id: "n1", ncr_number: "NCR-000001-S", title: "Cracked lens", description: "Lens cracked in transit.", severity: "major", status: "open", serial_id: SERIAL, lot_id: null, site_id: "s1", ...stamp } as never],
  faults: [],
  installed_assets: [{ id: "a1", site_id: "s1", serial_id: SERIAL, functional_location_id: null, valid_from: "2026-10-02T00:00:00Z", valid_to: null, ...stamp } as never],
  commissionings: [],
  work_orders: [],
  stock_levels: [],
  people: [{ id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace", active: true, ...stamp } as never],
};

const tStatus = (identity: TuesdayStatus["identity"]): TuesdayStatus => ({
  enabled: true, identity, server_identity: "service", tuesday_web_url: "https://tuesday.test", principal: null, service_spaces: [], circuit_open: false, error: null,
});

const tLink = (patch: Partial<TuesdayLinkRow> = {}): TuesdayLinkRow => ({
  id: "tl1", entity_type: "ncr", entity_id: "n1", object_type: "node", object_id: 77, space_slug: "ops", relation: "tracks", aliased: false,
  snapshot: { kind: "node", id: 77, title: "Replace lens on P3-000001", status: "in_progress", owner_email: "ada@exowatt.com", end_date: "2026-10-20", state: "ok", url: "https://tuesday.test/s/ops/nodes/77" },
  snapshot_at: null, active: true, ...stamp, person_id: null, agent_id: null, ...patch,
});

let fake: FakeData;
let answers: Record<string, unknown>;
function boot(entities: OsMirror["entities"] = ENT) {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 3, entities } });
  fake.onQuery = (path: string, _q?: QueryParams) => {
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a ?? { items: [], next_cursor: null };
  };
  setDataBackend(fake);
}

function props(params?: Record<string, string>): PageProps {
  return {
    tab: { id: "t-1", page: { kind: "os.entity", params }, title: "Record", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Continued Ops", icon: "wrench", color: "blue", lifecycle: "04", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  };
}

const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
};

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  resetSearchIndex();
  localStorage.clear();
  answers = { "/tuesday/status": tStatus("service") };
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
  setShareServer(null);
});

describe("os.entity", () => {
  it("shows site survey data directly on the site record, without a scene document", async () => {
    const id = "019a0000-0000-7000-8000-00000000a001";
    boot({ ...ENT, sites: [{ ...ENT.sites![0], id }] });
    render(<EntityPage {...props({ type: "site", id })} />);
    // Collapsed like every section; opened, it reads the site's own survey documents.
    fireEvent.click(await screen.findByRole("button", { name: /^Survey/ }));
    await screen.findByText(/No survey recordings for this site yet/);
    expect(fake.calls.some((call) => call.path === "/documents" && call.query?.entity_id === id && call.query.kind === undefined)).toBe(true);
    expect(fake.calls.some((call) => call.query?.kind === "scene-evidence")).toBe(false);
  });

  it("renders a mirrored NCR without asking the server for it; chips open other records", async () => {
    boot({ ...ENT, tuesday_links: [tLink() as never] });
    const p = props({ type: "ncr", id: "n1" });
    render(<EntityPage {...p} />);
    // The human title leads; the code is its tooltip (and in Details), never a line above it.
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toContain("Cracked lens");
    expect(h1.querySelector("[title]")?.getAttribute("title")).toBe("NCR-000001-S");
    expect(h1.closest(".ent-head")?.textContent).not.toContain("NCR-000001-S");
    // Sections start collapsed; the NCR's own words are in one of them.
    for (const b of document.querySelectorAll<HTMLButtonElement>('button.ent-fold-btn[aria-expanded="false"]')) if (!/^Links/.test(b.textContent ?? "")) fireEvent.click(b);
    expect(screen.getByText("Lens cracked in transit.")).toBeTruthy();
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("Cracked lens"));
    expect(fake.calls.some((c) => c.path === "/ncrs/n1")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Alpine/ }));
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: "s1" } }));

    // Tuesday (service mode): collapsed with its count; opened, the linked item, read-only, with the quiet hint.
    fireEvent.click(screen.getByRole("button", { name: /^Links/ }));
    const panel = screen.getByRole("region", { name: "Links" });
    within(panel).getByText("Replace lens on P3-000001");
    await waitFor(() => within(panel).getByText(/Read-only here/));
    expect(within(panel).queryByRole("button", { name: /Track/ })).toBeNull();
    expect(within(panel).queryByRole("combobox", { name: "Status" })).toBeNull();
  });

  it("fetches a serial (never mirrored) with its genealogy; Copy link is the shell's, not the header's", async () => {
    boot();
    answers[`/serials/${SERIAL}`] = { id: SERIAL, serial_no: "P3-000001", part_id: "p1", part_revision_id: "r1", lot_id: "lot1", status: "installed", firmware: "1.4.2", attrs: {}, ...stamp };
    answers[`/serials/${SERIAL}/trace`] = {
      root: { kind: "serial", id: SERIAL, code: "P3-000001", title: "" }, as_of: null, truncated: false, next_cursor: null,
      nodes: [{ depth: 1, edge_id: "e1", parent_serial_id: SERIAL, child_type: "serial", child_id: "h1", code: "P3H-000101", part_number: "P3H", position: "H1", qty: 1, valid_from: "2026-09-01T00:00:00Z", valid_to: null }],
    };
    const p = props({ type: "serial", id: SERIAL });
    render(<EntityPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.querySelector("[title]")?.getAttribute("title")).toBe("P3-000001");
    // The tab reads like the page's title, never the code.
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith(h1.textContent));
    expect(p.setTitle).not.toHaveBeenCalledWith("P3-000001");
    fireEvent.click(await screen.findByRole("button", { name: /^Inside/ }));
    const part = await screen.findByRole("button", { name: /Harness sub-assembly|P3H/ });
    expect(part.getAttribute("title")).toContain("P3H-000101");
    // Copy link is the stage bar's and ⌘⇧C (copyViewLink), so the header has no button of its own.
    expect(screen.queryByRole("button", { name: /Copy link/ })).toBeNull();
  });

  // The serial's rail, timeline and soak-run fold: pages/entity/serial/SerialPage.test.tsx.
  it("a link to an open tab that was scrolled lands back at the top, once it is on screen", async () => {
    boot();
    const p = props({ type: "ncr", id: "n1" });
    const { container, rerender } = render(<EntityPage {...p} />);
    await screen.findByRole("heading", { level: 1 });
    const page = container.querySelector<HTMLElement>(".ent-page")!;
    page.scrollTop = 640;
    act(() => askTop("t-1"));
    expect(page.scrollTop).toBe(0);
    // Another tab's link leaves this one alone.
    page.scrollTop = 200;
    act(() => askTop("t-other"));
    expect(page.scrollTop).toBe(200);
    // Hidden (Stage keeps it mounted): the reset waits until the link shows it.
    rerender(<EntityPage {...p} visible={false} />);
    page.scrollTop = 300;
    act(() => askTop("t-1"));
    expect(page.scrollTop).toBe(300);
    rerender(<EntityPage {...p} visible />);
    expect(page.scrollTop).toBe(0);
    // A plain tab switch (no link) keeps where you were.
    page.scrollTop = 120;
    rerender(<EntityPage {...p} visible={false} />);
    rerender(<EntityPage {...p} visible />);
    await frames(2);
    expect(page.scrollTop).toBe(120);
  });

  it("says so when a record is gone", async () => {
    boot();
    answers["/ncrs/zzz"] = new OsError("not found", 404, "not_found");
    answers["/audit"] = { items: [{ seq: 9, id: "a9", action: "ncr.deleted", entity_type: "ncr", entity_id: "zzz", occurred_at: "2026-10-15T10:00:00Z", person_id: "p-ada", agent_id: null, payload: { before: { title: "Bent bracket", status: "open" } } }], next_cursor: null };
    const p = props({ type: "ncr", id: "zzz" });
    render(<EntityPage {...p} />);
    await screen.findByText("This NCR was deleted");
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("Missing NCR"));
    // Its history still says what happened to it, and who did it.
    const acts = await screen.findByRole("region", { name: /History/ });
    await within(acts).findByText(/Ada Lovelace/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a record that didn't load offers to try again, and trying asks the server again", async () => {
    boot();
    answers["/ncrs/zzz"] = new OsError("Bad gateway", 502, "upstream");
    render(<EntityPage {...props({ type: "ncr", id: "zzz" })} />);
    await screen.findByText("Couldn't load this NCR");
    const before = fake.calls.filter((c) => c.path === "/ncrs/zzz").length;
    answers["/ncrs/zzz"] = { ...ENT.ncrs![0], id: "zzz" };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { level: 1, name: /Cracked lens/ });
    expect(fake.calls.filter((c) => c.path === "/ncrs/zzz").length).toBeGreaterThan(before);
  });

  it("a site rolls up its members' Tuesday links; delegated shows New task and Link existing", async () => {
    boot({ ...ENT, tuesday_links: [tLink() as never, tLink({ id: "tl2", entity_type: "installed_asset", entity_id: "a1", snapshot: { title: "Asset item", state: "deleted" } }) as never] });
    answers["/tuesday/status"] = tStatus("delegated");
    answers["/tuesday/boards"] = { items: [{ id: 3, title: "Field ops", groups: [{ id: 30, title: "This week" }] }], default_group_id: 30 };
    const p = props({ type: "site", id: "s1" });
    const { rerender } = render(<EntityPage {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Links/ }));
    const panel = await screen.findByRole("region", { name: "Links" });
    within(panel).getByText("Replace lens on P3-000001");
    within(panel).getByText("Asset item");
    within(panel).getByText("Deleted in Tuesday");
    within(panel).getByRole("button", { name: /Link existing/ });
    // The open form lives in the tab's params, so a shared link with tuesday=create reopens it.
    fireEvent.click(await within(panel).findByRole("button", { name: /New task/ }));
    expect(p.setParams).toHaveBeenCalledWith({ tuesday: "create" });
    rerender(<EntityPage {...p} tab={{ ...p.tab, page: { kind: "os.entity", params: { type: "site", id: "s1", tuesday: "create" } } }} />);
    const form = await within(panel).findByRole("form", { name: "New Tuesday task" });
    expect((within(form).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Alpine");
    await waitFor(() => expect((within(form).getByRole("combobox", { name: "List" }) as HTMLSelectElement).value).toBe("30"));
    // The site EMS opens outside Omega Star (↗), from the header.
    const ems = screen.queryByRole("button", { name: /Site EMS/ }) ?? (fireEvent.click(screen.getByRole("button", { name: /More actions/ })), screen.getByRole("menuitem", { name: /site EMS/ }));
    expect(ems.textContent).toMatch(/EMS/);
  });

  it("no Tuesday on the server and nothing linked: no Tuesday section at all", async () => {
    boot();
    answers["/tuesday/status"] = new OsError("Not found", 404, "not_found");
    render(<EntityPage {...props({ type: "lot", id: "lot1" })} />);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(true));
    await frames(2);
    expect(screen.queryByRole("button", { name: /^Links/ })).toBeNull();
    expect(screen.queryByText(/Tuesday isn't connected/)).toBeNull();
  });

  it("without a record: a finder whose pick becomes this tab's record", async () => {
    boot();
    const p = props();
    render(<EntityPage {...p} />);
    const box = await screen.findByRole("combobox", { name: "Find a record" });
    expect(p.setTitle).toHaveBeenCalledWith("Find a record");
    act(() => void fireEvent.change(box, { target: { value: "alpine" } }));
    // "alpine" is in the title: the code stays in the hover; typing the code shows it, marked.
    const hit = await screen.findByRole("option", { name: /Alpine/ });
    expect(hit.getAttribute("title")).toBe("SITE-ALPINE");
    expect(hit.querySelector(".ent-find-code")).toBeNull();
    fireEvent.click(hit);
    expect(p.setParams).toHaveBeenCalledWith({ type: "site", id: "s1", q: "", kind: "" });
  });
});

describe("record search", () => {
  it("finds mirror records by code, title and words; merges exact and server hits", async () => {
    boot();
    await act(() => mirror.ready());
    expect(searchLocal("ncr-0000")[0]).toMatchObject({ type: "ncr", id: "n1", code: "NCR-000001-S" });
    expect(searchLocal("cracked lens")[0]?.id).toBe("n1");
    expect(searchLocal("acme")[0]?.code).toBe("LOT-2026-0917");
    expect(searchLocal("x")).toEqual([]);
    const merged = mergeHits(searchLocal("p3"), [{ kind: "serial", id: SERIAL, code: "P3-000001", title: "" }, { kind: "part", id: "p1", code: "P3", title: "" }, { kind: "tool", id: "t", code: "T", title: "" }], {
      outcome: "exact", entity: { kind: "serial", id: SERIAL, code: "P3-000001", title: "" },
    });
    expect(merged.map((h) => `${h.source}:${h.code}`)).toEqual(["exact:P3-000001", "local:P3", "local:P3 rev B", "local:LOT-2026-0917"]);
  });

  it("canonical links drop the API suffix", () => {
    expect(canonicalUrl("https://omegastar.exowatt.com/api/v1/", "lot", "x")).toBe("https://omegastar.exowatt.com/e/lot/x");
    expect(canonicalUrl("", "lot", "x")).toBe("https://omegastar.exowatt.com/e/lot/x");
  });
});
