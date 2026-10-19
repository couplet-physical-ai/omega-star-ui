// The serial record end to end through the frame: the title in words, the one rail, the build
// tree, the dated timeline with its stage filter, the soak-run fold, and a component serial.
// (Replaces the serial cases in EntityPage.test.tsx, which predate this module.)

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend, type OsMirror, type QueryParams } from "../../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../../omega/data/fake";
import type { PageProps } from "../../types";
import EntityPage from "../EntityPage";
import { MILESTONE_KINDS } from "../lifecycle";
import { resetSearchIndex } from "../search";
import { HERO, heroHistory, historyServer } from "../testHistory";

const SERIAL = "01a0e827-8820-798d-a6cc-dea10aac7eb2";
const stamp = { created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-14T10:00:00Z" };
const ENT: OsMirror["entities"] = {
  parts: [
    { id: "p1", part_number: "P3", name: "P3 power unit", part_class: "assembly", trace_level: "serial", attrs: {}, ...stamp } as never,
    { id: "p2", part_number: "P3H", name: "Harness sub-assembly", part_class: "assembly", trace_level: "serial", attrs: {}, ...stamp } as never,
  ],
  part_revisions: [{ id: "r1", part_id: "p1", rev: "B", status: "released", released_at: "2026-09-01T00:00:00Z", ...stamp } as never],
  bom_lines: [],
  lots: [{ id: "lot1", lot_code: "LOT-2026-0917", part_id: "p1", supplier: "Acme", status: "released", qty_received: 40, attrs: {}, ...stamp } as never],
  sites: [{ id: "s1", code: "SITE-ALPINE", name: "Alpine", status: "operating", ems_site_id: "site-0057", ...stamp } as never],
  ncrs: [],
  faults: [],
  installed_assets: [{ id: "a1", site_id: "s1", serial_id: SERIAL, functional_location_id: null, valid_from: "2026-10-02T00:00:00Z", valid_to: null, ...stamp } as never],
  commissionings: [],
  work_orders: [],
  stock_levels: [],
  people: [{ id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace", active: true, ...stamp } as never],
};
const unit = (id: string, serial_no: string, status = "installed") => ({ id, serial_no, part_id: "p1", part_revision_id: "r1", lot_id: "lot1", status, firmware: "1.4.2", attrs: {}, ...stamp });

let fake: FakeData;
let answers: Record<string, unknown>;
function boot(entities: OsMirror["entities"] = ENT) {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 3, entities } });
  fake.onQuery = (path: string) => answers[path] ?? { items: [], next_cursor: null };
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

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  resetSearchIndex();
  localStorage.clear();
  answers = { "/tuesday/status": { enabled: false, identity: "service", server_identity: "service", tuesday_web_url: "", principal: null, service_spaces: [], circuit_open: false, error: null } };
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("serial record", () => {
  it("titles the unit in words with its code on hover, and reads its build tree (Inside) by name", async () => {
    boot();
    answers[`/serials/${SERIAL}`] = unit(SERIAL, "P3-000001");
    answers[`/serials/${SERIAL}/trace`] = {
      root: { kind: "serial", id: SERIAL, code: "P3-000001", title: "" }, as_of: null, truncated: false, next_cursor: null,
      nodes: [{ depth: 1, edge_id: "e1", parent_serial_id: SERIAL, child_type: "serial", child_id: "h1", code: "P3H-000101", part_number: "P3H", position: "H1", qty: 1, valid_from: "2026-09-01T00:00:00Z", valid_to: null }],
    };
    const p = props({ type: "serial", id: SERIAL });
    render(<EntityPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("P3 #000001");
    // No eyebrow: the code is the title's tooltip (and in Details), not a line of its own.
    expect(h1.querySelector("[title]")?.getAttribute("title")).toBe("P3-000001");
    expect(h1.closest(".ent-head")?.textContent).not.toContain("P3-000001");
    // Inside starts collapsed; opening it shows the parts by name, their codes on hover.
    const toggle = await screen.findByRole("button", { name: /^Inside/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    const tree = screen.getByRole("region", { name: "Inside" });
    const part = await within(tree).findByRole("button", { name: /Harness sub-assembly/ });
    expect(part.getAttribute("title")).toContain("P3H-000101");
    // The facts carry no labor or JSON blobs.
    expect(document.body.textContent).not.toMatch(/\[object Object\]|"time_on_task_s"/);
  });

  it("an operating unit: the one rail is truthful, and the dated timeline filters by stage on the server", async () => {
    const ok = (code: string) => ({ code, title: code, status: "pass", note: "" });
    boot({
      ...ENT,
      commissionings: [{ id: "c1", serial_id: SERIAL, site_id: "s1", functional_location_id: null, ems_link_id: "l1", checklist: ["QR-SCAN", "GPS-FIX", "EMS-ENROLL", "EMS-ONLINE"].map(ok), status: "complete", completed_at: "2026-10-15T10:05:00Z", ...stamp } as never],
      ems_links: [{ id: "l1", serial_id: SERIAL, ems_site_id: "site-0057", ems_system_id: "lh-alpha-neb-001", tag_map: {}, active: true, person_id: null, agent_id: null, ...stamp } as never],
      agents: [{ id: "ag-sim", name: "is-deployment-sim", kind: "sim", active: true, ...stamp } as never],
    });
    answers[`/serials/${SERIAL}`] = unit(SERIAL, "P3-000001");
    const ref = (kind: string, id: string, code: string) => ({ kind, id, code, title: code });
    const rows = [
      { at: "2026-10-15T10:04:00Z", key_id: "k4", kind: "ems_online", title: "EMS marks unit online", ref: ref("commissioning", "c1", "EMS-ONLINE"), person_id: null, agent_id: "ag-sim", actor: { kind: "sim", id: "ag-sim", name: "p3-qr-sim", on_behalf_of: null } },
      { at: "2026-10-15T10:01:00Z", key_id: "k3", kind: "qr_scan", title: "QR scanned", ref: ref("provisioning", "pv1", "10.0.0.5"), person_id: "p-ada", agent_id: null, actor: { kind: "person", id: "p-ada", name: "Ada Lovelace", on_behalf_of: null } },
      { at: "2026-10-14T12:00:00Z", key_id: "k2", kind: "site_install", title: "installed at SITE-ALPINE/P3-01", ref: ref("installed_asset", "a1", "a1"), person_id: "p-ada", agent_id: null },
      { at: "2026-10-13T09:00:00Z", key_id: "k1", kind: "status", title: "Status -> shipped", ref: ref("serial", SERIAL, "P3-000001"), person_id: null, agent_id: "ag-sim" },
    ];
    const history = historyServer(rows as never);
    fake.onQuery = (path: string, q?: QueryParams) => (path === `/serials/${SERIAL}/history` ? history(q) : (answers[path] ?? { items: [], next_cursor: null }));
    const p = props({ type: "serial", id: SERIAL });
    const { container } = render(<EntityPage {...p} />);

    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(container.querySelector('.ent-head [data-present="status"]')?.textContent).toContain("Operating"));
    // EMS-ONLINE passed and the link is active: only then is there a live view to open.
    screen.getByRole("button", { name: /Open live view/ });
    // The Now line: where it runs, and the Online badge the header's status doesn't say.
    const now = container.querySelector(".ent-now")!;
    expect(now.textContent).toContain("Running at Alpine");
    expect(now.textContent).toContain("Online");

    // One rail, six plain stages; commission comes from the run; operate is where it stands.
    const rail = screen.getByRole("region", { name: "Lifecycle" });
    await within(rail).findByRole("button", { name: /^Operate: now/ });
    within(rail).getByRole("button", { name: /^Commission: done/ });
    within(rail).getByRole("button", { name: /^Install: done/ });
    expect(rail.querySelector('[data-state="failed"]')).toBeNull();

    // History (the timeline): collapsed; opened, dated sentences, who did it, a day heading per day.
    fireEvent.click(screen.getByRole("button", { name: /^History/ }));
    const tl = screen.getByRole("region", { name: "History" });
    await within(tl).findByText("Online in the site EMS");
    within(tl).getByText("QR label scanned on site");
    within(tl).getByText("Installed on site");
    within(tl).getAllByText("Ada Lovelace");
    // One line per row: the simulation that wrote a row sits in its hover, never on the line.
    expect(within(tl).queryByText("Deployment simulation")).toBeNull();
    expect([...tl.querySelectorAll(".ent-event-title")].some((e) => /Deployment simulation/.test(e.getAttribute("title") ?? ""))).toBe(true);
    expect(tl.querySelectorAll(".es-tl-day").length).toBe(3);

    // A stage asks the server for its kinds; the rail shows the same stage pressed; the URL keeps it.
    fireEvent.click(within(tl).getByRole("button", { name: /^Commission/ }));
    await waitFor(() => expect(within(tl).queryByText("Installed on site")).toBeNull());
    within(tl).getByText("QR label scanned on site");
    expect(within(tl).queryByText("Online in the site EMS")).toBeNull();
    expect(fake.calls.some((c) => c.path.endsWith("/history") && typeof c.query?.kinds === "string" && c.query.kinds.split(",").includes("qr_scan"))).toBe(true);
    expect(within(rail).getByRole("button", { name: /^Commission:/ }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(p.setParams).toHaveBeenCalledWith(expect.objectContaining({ phase: "commission" })));
    fireEvent.click(within(tl).getByRole("button", { name: /^All/ }));
    await within(tl).findByText("Installed on site");
  });

  it("opens at the top (an old #timeline link too); a picked stage scrolls to History and opens it; older events chain on the cursor", async () => {
    boot();
    answers[`/serials/${SERIAL}`] = unit(SERIAL, "P3-000001", "shipped");
    const ref = (kind: string, id: string, code: string) => ({ kind, id, code, title: code });
    const page1 = { next_cursor: "c2", items: [{ at: "2026-10-13T09:00:00Z", key_id: "k1", kind: "status", title: "Status -> shipped", ref: ref("serial", SERIAL, "P3-000001"), person_id: null, agent_id: null }] };
    const page2 = { next_cursor: null, items: [{ at: "2026-10-01T09:00:00Z", key_id: "k0", kind: "consume", title: "consume LOT-2026-0917", ref: ref("genealogy_event", "ge1", "consume"), person_id: null, agent_id: null }] };
    fake.onQuery = (path: string, q?: QueryParams) =>
      path === `/serials/${SERIAL}/history` ? (q?.kinds ? { items: [], next_cursor: null } : q?.cursor === "c2" ? page2 : page1) : (answers[path] ?? { items: [], next_cursor: null });
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const saved = { scrollIntoView: proto.scrollIntoView, scrollTo: proto.scrollTo };
    const scrollTo = vi.fn();
    const scrollIntoView = vi.fn();
    Object.assign(proto, { scrollTo, scrollIntoView });
    try {
      const p = props({ type: "serial", id: SERIAL, at: "timeline" });
      const { container } = render(<EntityPage {...p} />);
      const tl = await screen.findByRole("region", { name: "History" });
      expect(within(tl).queryByText("Shipped")).toBeNull();
      await new Promise((r) => setTimeout(r, 60));
      expect(scrollTo).not.toHaveBeenCalled();
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(p.setParams).not.toHaveBeenCalled();

      // A stage on the stepper opens History filtered to it, and scrolls there.
      const rail = screen.getByRole("region", { name: "Lifecycle" });
      fireEvent.click(await within(rail).findByRole("button", { name: /^Ship:/ }));
      await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));
      expect(scrollTo.mock.contexts[0]).toBe(container.querySelector(".ent-page"));
      expect(screen.getByRole("button", { name: /^History/ }).getAttribute("aria-expanded")).toBe("true");
      fireEvent.click(await within(tl).findByRole("button", { name: /^All/ }));
      await within(tl).findByText("Shipped");

      fireEvent.click(within(tl).getByRole("button", { name: "Load older events" }));
      await within(tl).findByText("Used LOT-2026-0917");
      expect(fake.calls.some((c) => c.path.endsWith("/history") && c.query?.cursor === "c2")).toBe(true);
      expect(within(tl).queryByRole("button", { name: "Load older events" })).toBeNull();
    } finally {
      Object.assign(proto, saved);
    }
  });

  it("the soak-tested hero: one rail reads milestones by kinds, and 34 earlier runs fold into one row", async () => {
    boot();
    const history = historyServer(heroHistory());
    answers[`/serials/${HERO}`] = unit(HERO, "P3-QRSIM-0001");
    fake.onQuery = (path: string, q?: QueryParams) => (path === `/serials/${HERO}/history` ? history(q) : (answers[path] ?? { items: [], next_cursor: null }));
    render(<EntityPage {...props({ type: "serial", id: HERO })} />);

    const rail = await screen.findByRole("region", { name: "Lifecycle" });
    await within(rail).findByRole("button", { name: /^Parts: done/ });
    within(rail).getByRole("button", { name: /^Build: done/ });
    within(rail).getByRole("button", { name: /^Ship: done/ });
    expect(fake.calls.some((c) => c.path.endsWith("/history") && c.query?.kinds === MILESTONE_KINDS.join(","))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^History/ }));
    const tl = screen.getByRole("region", { name: "History" });
    // The newest 8 lines, then "Show all".
    fireEvent.click(await within(tl).findByRole("button", { name: /^Show all \d+/ }));
    const fold = await within(tl).findByRole("button", { name: /^34 earlier commissioning runs \(soak test\)$/ });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(within(tl).getAllByText("Online in the site EMS")).toHaveLength(1);
    // One site-EMS fact, said once: the enrol event, its link and the "Enrolled with EMS" check fold into one row.
    expect(within(tl).queryAllByText("Joined the site EMS").length).toBeLessThanOrEqual(1);
    expect(within(tl).queryByText("Linked to its site EMS system")).toBeNull();
    fireEvent.click(fold);
    expect(within(tl).getAllByText("Online in the site EMS")).toHaveLength(35);
    fireEvent.click(within(tl).getByRole("button", { name: "Collapse the earlier runs" }));
    expect(within(tl).getAllByText("Online in the site EMS")).toHaveLength(1);
  });

  it("operating with no EMS-ONLINE check (LIVE3): no Open live view button", async () => {
    const ok = (code: string) => ({ code, title: code, status: "pass", note: "" });
    boot({
      ...ENT,
      commissionings: [{ id: "c1", serial_id: SERIAL, site_id: "s1", functional_location_id: null, ems_link_id: "l1", checklist: ["QR-SCAN", "GPS-FIX", "POWER-ON", "HANDOFF"].map(ok), status: "complete", completed_at: "2026-10-15T10:05:00Z", ...stamp } as never],
      ems_links: [{ id: "l1", serial_id: SERIAL, ems_site_id: "sim-omega-live", ems_system_id: "live3", tag_map: {}, active: true, person_id: null, agent_id: null, ...stamp } as never],
    });
    answers[`/serials/${SERIAL}`] = unit(SERIAL, "P3-000001", "operating");
    const { container } = render(<EntityPage {...props({ type: "serial", id: SERIAL })} />);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(container.querySelector('.ent-head [data-present="status"]')?.textContent).toContain("Operating"));
    expect(screen.queryByRole("button", { name: /Open live view/ })).toBeNull();
    expect(container.querySelector(".ent-now")?.textContent).not.toContain("Online");
  });

  it("a component serial tells its own short story: built, then fitted into its unit, no P3 rail or EMS", async () => {
    const BB = "01a05bfb-7000-78ff-bf6c-a34216f374bc";
    const UNIT = "01a05bfb-7000-7127-b26c-16e33b99f4ad";
    boot();
    answers[`/serials/${BB}`] = unit(BB, "X04R1-P3-SIM-0088-BB", "built");
    answers[`/serials/${BB}/where-used`] = { items: [{ serial_id: UNIT, serial_no: "X04R1-P3-SIM-0088", part_number: "X04R1-SIM-P3", position: "BB", depth: 1, current: true, site: null, valid_from: "2026-10-16T16:48:00Z" }] };
    render(<EntityPage {...props({ type: "serial", id: BB })} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Black box for P3 #0088");
    const story = await screen.findByRole("region", { name: "Lifecycle" });
    await within(story).findByRole("button", { name: /^Fitted into P3 #0088: done/ });
    within(story).getByText("Then follows its unit");
    expect(within(story).queryByRole("button", { name: /^Operate/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Open live view/ })).toBeNull();
    expect(story.getAttribute("data-kind")).toBe("component");
  });
});

describe("a link to the timeline", () => {
  it("is the shell's link for this record with the stage, and opening it scrolls to the timeline", async () => {
    const { timelinePage } = await import("../SerialTimeline");
    const { linkFor } = await import("../../../shell/share/linkFor");
    const { parseWebPath, entityPage } = await import("../../../shell/deepLink");
    const page = timelinePage(SERIAL, { type: "serial", id: SERIAL, more: "1", at: "timeline", phase: "build" }, "commission");
    const link = linkFor({ page }, "https://omegastar.test")!;
    expect(link).toMatch(new RegExp(`/e/serial/${SERIAL}\\?`));
    expect(link).not.toContain("#");
    const u = new URL(link);
    const back = parseWebPath(u.pathname, u.search);
    expect(back?.kind).toBe("entity");
    expect(entityPage(back as never).params).toMatchObject({ type: "serial", id: SERIAL, section: "timeline", phase: "commission", more: "1" });
    expect(entityPage(back as never).params?.at).toBeUndefined();

    // Opening it: the frame's ?section= scroll lands on the timeline once it has rows.
    boot();
    answers[`/serials/${SERIAL}`] = unit(SERIAL, "P3-000001");
    const scrollTo = vi.fn();
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const saved = proto.scrollTo;
    proto.scrollTo = scrollTo;
    try {
      render(<EntityPage {...props({ type: "serial", id: SERIAL, section: "timeline" })} />);
      const tl = await screen.findByRole("region", { name: "History" });
      await waitFor(() => expect(tl.getAttribute("data-section")).toBe("timeline"));
      // The link's section opens itself.
      expect(screen.getByRole("button", { name: /^History/ }).getAttribute("aria-expanded")).toBe("true");
      await waitFor(() => expect(scrollTo).toHaveBeenCalled(), { timeout: 2000 });
      expect((scrollTo.mock.contexts[0] as HTMLElement).classList.contains("ent-page")).toBe(true);
    } finally {
      proto.scrollTo = saved;
    }
  });
});
