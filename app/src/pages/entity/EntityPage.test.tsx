import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend, type OsMirror, type QueryParams } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { TuesdayLinkRow, TuesdayStatus } from "../../omega/tuesday";
import type { PageProps } from "../types";
import EntityPage from "./EntityPage";
import { askTop } from "./pinTop";
import { mergeHits, resetSearchIndex, searchLocal } from "./search";
import { canonicalUrl } from "./kinds";
import { MILESTONE_KINDS } from "./lifecycle";
import { HERO, heroHistory, historyServer } from "./testHistory";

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

const heroSerial = { id: HERO, serial_no: "P3-QRSIM-0001", part_id: "p1", part_revision_id: "r1", lot_id: "lot1", status: "installed", firmware: "1.4.2", attrs: {}, ...stamp };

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

/** Spies on every way a page could scroll itself (jsdom lacks scrollIntoView and Element.scrollTo). */
function watchScrolls() {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const saved = { scrollIntoView: proto.scrollIntoView, scrollTo: proto.scrollTo };
  const scrollIntoView = vi.fn();
  const scrollTo = vi.fn();
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  Object.assign(proto, { scrollIntoView, scrollTo });
  return {
    scrollTo,
    none() {
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(scrollTo).not.toHaveBeenCalled();
      for (const [opts] of focus.mock.calls) expect(opts?.preventScroll).toBe(true);
    },
    restore() {
      Object.assign(proto, saved);
      focus.mockRestore();
    },
  };
}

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
});

describe("os.entity", () => {
  it("shows site survey data directly on the site record, without a scene document", async () => {
    const id = "019a0000-0000-7000-8000-00000000a001";
    boot({ ...ENT, sites: [{ ...ENT.sites![0], id }] });
    render(<EntityPage {...props({ type: "site", id })} />);
    await screen.findByText(/No survey recordings for SITE-ALPINE in Omegastar yet/);
    expect(fake.calls.some((call) => call.path === "/documents" && call.query?.entity_id === id && call.query.kind === undefined)).toBe(true);
    expect(fake.calls.some((call) => call.query?.kind === "scene-evidence")).toBe(false);
  });

  it("renders a mirrored NCR without asking the server for it; chips open other records", async () => {
    boot({ ...ENT, tuesday_links: [tLink() as never] });
    const p = props({ type: "ncr", id: "n1" });
    render(<EntityPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toContain("NCR-000001-S");
    expect(h1.textContent).toContain("Cracked lens");
    expect(screen.getByText("Lens cracked in transit.")).toBeTruthy();
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("NCR-000001-S"));
    expect(fake.calls.some((c) => c.path === "/ncrs/n1")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /SITE-ALPINE/ }));
    await waitFor(() => expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "site", id: "s1" } }));

    // Tuesday (service mode): the linked item, read-only, with the quiet hint.
    const panel = screen.getByRole("region", { name: "Tuesday" });
    within(panel).getByText("Replace lens on P3-000001");
    await waitFor(() => within(panel).getByText(/Read-only here/));
    expect(within(panel).queryByRole("button", { name: /Track/ })).toBeNull();
    expect(within(panel).queryByRole("combobox", { name: "Status" })).toBeNull();
  });

  it("fetches a serial (never mirrored) with its genealogy, and copies the canonical link", async () => {
    boot();
    answers[`/serials/${SERIAL}`] = { id: SERIAL, serial_no: "P3-000001", part_id: "p1", part_revision_id: "r1", lot_id: "lot1", status: "installed", firmware: "1.4.2", attrs: {}, ...stamp };
    answers[`/serials/${SERIAL}/trace`] = {
      root: { kind: "serial", id: SERIAL, code: "P3-000001", title: "" }, as_of: null, truncated: false, next_cursor: null,
      nodes: [{ depth: 1, edge_id: "e1", parent_serial_id: SERIAL, child_type: "serial", child_id: "h1", code: "P3H-000101", part_number: "P3H", position: "H1", qty: 1, valid_from: "2026-09-01T00:00:00Z", valid_to: null }],
    };
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    const p = props({ type: "serial", id: SERIAL });
    render(<EntityPage {...p} />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toContain("P3-000001");
    await screen.findByRole("button", { name: /P3H-000101/ });
    within(screen.getByRole("region", { name: "Installed" })).getByRole("button", { name: /SITE-ALPINE/ });
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(write).toHaveBeenCalledWith(`https://omegastar.test/e/serial/${SERIAL}`);
    await screen.findByRole("button", { name: "Copied" });
  });

  it("a serial: derived Operating, the lifecycle rail, and a who/what/when timeline that pages and filters", async () => {
    const ok = (code: string) => ({ code, title: code, status: "pass" });
    boot({
      ...ENT,
      commissionings: [{ id: "c1", serial_id: SERIAL, site_id: "s1", functional_location_id: null, ems_link_id: "l1", checklist: ["QR-SCAN", "GPS-FIX", "EMS-ENROLL", "EMS-ONLINE"].map(ok), status: "complete", completed_at: "2026-10-15T10:05:00Z", ...stamp } as never],
      ems_links: [{ id: "l1", serial_id: SERIAL, ems_site_id: "site-0057", ems_system_id: "lh-alpha-neb-001", tag_map: {}, active: true, person_id: null, agent_id: null, ...stamp } as never],
      agents: [{ id: "ag-sim", name: "is-deployment-sim", kind: "sim", active: true, ...stamp } as never],
    });
    answers[`/serials/${SERIAL}`] = { id: SERIAL, serial_no: "P3-000001", part_id: "p1", part_revision_id: "r1", lot_id: "lot1", status: "installed", firmware: "1.4.2", attrs: {}, ...stamp };
    const ref = (kind: string, id: string, code: string) => ({ kind, id, code, title: code });
    const page1 = {
      next_cursor: "c2",
      items: [
        { at: "2026-10-15T10:04:00Z", key_id: "k4", kind: "ems_online", title: "EMS marks unit online", ref: ref("commissioning", "c1", "EMS-ONLINE"), person_id: null, agent_id: "ag-sim",
          actor: { kind: "sim", id: "ag-sim", name: "p3-qr-sim", on_behalf_of: null }, provenance: { source: null, scenario: "omega-demo/NEB1" } },
        { at: "2026-10-15T10:01:00Z", key_id: "k3", kind: "qr_scan", title: "QR scanned", ref: ref("provisioning", "pv1", "10.0.0.5"), person_id: "p-ada", agent_id: null,
          actor: { kind: "person", id: "p-ada", name: "Ada Lovelace", on_behalf_of: null }, provenance: { source: null, scenario: null } },
        // An older server: no actor, no key_id; names come from the mirror.
        { at: "2026-10-14T12:00:00Z", kind: "site_install", title: "installed at SITE-ALPINE/P3-01", ref: ref("installed_asset", "a1", "a1"), person_id: "p-ada", agent_id: null },
        { at: "2026-10-13T09:00:00Z", kind: "status", title: "Status -> shipped", ref: ref("serial", SERIAL, "P3-000001"), person_id: null, agent_id: "ag-sim" },
      ],
    };
    const page2 = { next_cursor: null, items: [{ at: "2026-10-01T09:00:00Z", key_id: "k0", kind: "consume", title: "consume LOT-2026-0917", ref: ref("genealogy_event", "ge1", "consume"), person_id: null, agent_id: null }] };
    fake.onQuery = (path: string, q?: QueryParams) => (path === `/serials/${SERIAL}/history` ? (q?.cursor === "c2" ? page2 : page1) : (answers[path] ?? { items: [], next_cursor: null }));
    // An old #timeline link (or a persisted params.at) opens the record like any other: at the top.
    const p = props({ type: "serial", id: SERIAL, at: "timeline" });
    const scrolls = watchScrolls();
    const { container } = render(<EntityPage {...p} />);
    const page = container.querySelector<HTMLElement>(".ent-page")!;

    // Header: the derived state, and EMS reads the unit.
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(container.querySelector(".ent-eyebrow .pill")?.textContent).toBe("Operating"));
    expect(container.querySelector(".ent-ems-on")?.textContent).toContain("EMS online");
    // Rail: everything up to operate, which is current.
    const rail = screen.getByRole("region", { name: "Lifecycle" });
    within(rail).getByRole("button", { name: /^Operate: done, current/ });
    within(rail).getByRole("button", { name: /^Deploy: done\./ });

    // Timeline: who (person / sim agent, from the row or the mirror), what (title + ref chip), when.
    const tl = screen.getByRole("region", { name: "Timeline" });
    await within(tl).findByText("EMS marks unit online");
    expect(within(tl).getByText("p3-qr-sim").parentElement?.textContent).toContain("sim");
    within(tl).getByText("omega-demo/NEB1");
    expect(within(tl).getAllByText("Ada Lovelace")).toHaveLength(2);
    within(tl).getByText("is-deployment-sim");
    within(tl).getByText("Installed at SITE-ALPINE/P3-01");
    within(tl).getByText("10.0.0.5");
    expect(tl.querySelector("time")?.getAttribute("datetime")).toBe("2026-10-15T10:04:00Z");
    // Everything is in; frames later, nothing has scrolled the page or focused into it.
    await frames(3);
    expect(page.scrollTop).toBe(0);
    scrolls.none();
    expect(p.setParams).not.toHaveBeenCalled();
    expect(tl.id).toBe("");
    // The rail's Timeline button is an explicit ask: that one scrolls.
    fireEvent.click(within(rail).getByRole("button", { name: "Timeline" }));
    await waitFor(() => expect(scrolls.scrollTo).toHaveBeenCalledTimes(1));
    expect(scrolls.scrollTo.mock.contexts[0]).toBe(page);
    scrolls.restore();

    // Phase chips filter; the rail stage shows the same filter.
    fireEvent.click(within(tl).getByRole("button", { name: /^Commission 1/ }));
    expect(within(tl).queryByText("EMS marks unit online")).toBeNull();
    within(tl).getByText("QR scanned");
    expect(within(rail).getByRole("button", { name: /^Commission:/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(tl).getByRole("button", { name: /^All/ }));

    // Older events chain on the cursor.
    fireEvent.click(within(tl).getByRole("button", { name: "Load older events" }));
    await within(tl).findByText("Consume LOT-2026-0917");
    expect(fake.calls.some((c) => c.path.endsWith("/history") && c.query?.cursor === "c2")).toBe(true);
    expect(within(tl).queryByRole("button", { name: "Load older events" })).toBeNull();
    within(tl).getByText("EMS marks unit online");
  });

  it("the demo hero: the rail reads milestones by kinds while the timeline holds only its first page", async () => {
    boot();
    const history = historyServer(heroHistory());
    answers[`/serials/${HERO}`] = { ...heroSerial };
    fake.onQuery = (path: string, q?: QueryParams) =>
      path === `/serials/${HERO}/history` ? (q?.cursor ? new Promise(() => {}) : history(q)) : (answers[path] ?? { items: [], next_cursor: null });
    render(<EntityPage {...props({ type: "serial", id: HERO })} />);
    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    await within(rail).findByRole("button", { name: /^Build: done/ });
    within(rail).getByRole("button", { name: /^Procure: done/ });
    within(rail).getByRole("button", { name: /^Ship: done/ });
    expect(fake.calls.some((c) => c.path.endsWith("/history") && c.query?.kinds === MILESTONE_KINDS.join(",") && c.query?.limit === 200)).toBe(true);
    await within(screen.getByRole("region", { name: "Timeline" })).findByText("Loading older events…");
  });

  it("the demo hero: earlier soak cycles fold into one row, and the build story shows on the first screen", async () => {
    boot();
    const history = historyServer(heroHistory());
    answers[`/serials/${HERO}`] = { ...heroSerial };
    fake.onQuery = (path: string, q?: QueryParams) => (path === `/serials/${HERO}/history` ? history(q) : (answers[path] ?? { items: [], next_cursor: null }));
    render(<EntityPage {...props({ type: "serial", id: HERO })} />);
    const tl = await screen.findByRole("region", { name: "Timeline" });

    // Two older pages load by themselves until the fold closes; the story follows it.
    const fold = await within(tl).findByRole("button", { name: /^34 earlier commissioning cycles \(soak\) · / });
    await within(tl).findByText("Consume LOT-2026-0917");
    expect(fake.calls.filter((c) => c.path.endsWith("/history") && c.query?.cursor).map((c) => c.query?.cursor)).toEqual(["100", "300"]);
    expect(within(tl).queryByRole("button", { name: "Load older events" })).toBeNull();
    within(tl).getByText("374 events");
    within(tl).getByText("p3-qr-sim", { selector: ".ent-tl-group .ent-who-name" });
    // The live cycle reads normally; the doubled status row shows once.
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(within(tl).getAllByText("EMS marks unit online")).toHaveLength(1);
    expect(within(tl).getAllByText("Status changed to installed")).toHaveLength(1);
    within(tl).getByText("Shipped to SITE-ALPINE");

    // The fold opens in place and closes again.
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(within(tl).getAllByText("EMS marks unit online")).toHaveLength(35);
    fireEvent.click(within(tl).getByRole("button", { name: "Collapse the earlier cycles" }));
    expect(within(tl).getAllByText("EMS marks unit online")).toHaveLength(1);

    // A phase filter folds the same way: the operate chip shows the live EMS online and one fold.
    fireEvent.click(within(tl).getByRole("button", { name: /^Operate 35/ }));
    within(tl).getByRole("button", { name: /^34 earlier commissioning cycles \(soak\)/ });
  });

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
    render(<EntityPage {...props({ type: "ncr", id: "zzz" })} />);
    await screen.findByRole("heading", { name: "No such ncr" });
  });

  it("a site rolls up its members' Tuesday links; delegated shows Track and Link", async () => {
    boot({ ...ENT, tuesday_links: [tLink() as never, tLink({ id: "tl2", entity_type: "installed_asset", entity_id: "a1", snapshot: { title: "Asset item", state: "deleted" } }) as never] });
    answers["/tuesday/status"] = tStatus("delegated");
    answers["/tuesday/boards"] = { items: [{ id: 3, title: "Field ops", groups: [{ id: 30, title: "This week" }] }], default_group_id: 30 };
    render(<EntityPage {...props({ type: "site", id: "s1" })} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    within(panel).getByText("Replace lens on P3-000001");
    within(panel).getByText("Asset item");
    within(panel).getByText("Deleted in Tuesday");
    fireEvent.click(await within(panel).findByRole("button", { name: /Track/ }));
    const form = within(panel).getByRole("form", { name: "Create a Tuesday item" });
    expect((within(form).getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("SITE-ALPINE · Alpine");
    await waitFor(() => expect((within(form).getByRole("combobox", { name: "Group" }) as HTMLSelectElement).value).toBe("30"));
    expect(screen.getByRole("button", { name: /EMS/ }).getAttribute("title")).toContain("site-0057");
  });

  it("no Tuesday on the server: a tidy disabled state", async () => {
    boot();
    answers["/tuesday/status"] = new OsError("Not found", 404, "not_found");
    render(<EntityPage {...props({ type: "lot", id: "lot1" })} />);
    const panel = await screen.findByRole("region", { name: "Tuesday" });
    await waitFor(() => within(panel).getByText("Tuesday isn't connected to this Omegastar server."));
  });

  it("without a record: a finder whose pick becomes this tab's record", async () => {
    boot();
    const p = props();
    render(<EntityPage {...p} />);
    const box = await screen.findByRole("combobox", { name: "Find a record" });
    act(() => void fireEvent.change(box, { target: { value: "alpine" } }));
    fireEvent.click(await screen.findByRole("option", { name: /SITE-ALPINE/ }));
    expect(p.setParams).toHaveBeenCalledWith({ type: "site", id: "s1" });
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
