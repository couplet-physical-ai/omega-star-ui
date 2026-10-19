// The Record page frame on a lot, a part and a place: the title and Now line, contradictions called out,
// collapsed sections (stock by place, what the lot went into, History in sentences), deep links, the finder.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, setDataBackend, type OsMirror, type QueryParams } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { PageProps } from "../types";
import { resetAboutProbe } from "./Activity";
import EntityPage from "./EntityPage";
import { resetRecent } from "./recent";
import { resetSearchIndex } from "./search";

const stamp = { created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-14T10:00:00Z" };
const LOT = "01a05bfb-7000-7b0e-b4b9-7717cd953847";
const UNIT = "01a05bfb-7000-7000-8000-000000000088";
const ENT: OsMirror["entities"] = {
  parts: [
    { id: "p-kit", part_number: "X04R1-E280-6894", name: "Frame + brackets kit", part_class: "kit", trace_level: "lot", attrs: {}, ...stamp } as never,
    { id: "p-cbl", part_number: "SIM-CBL-HIVE-POWER", name: "Hive power cable", part_class: "simulated", trace_level: "none", attrs: { uom: "m" }, ...stamp } as never,
  ],
  part_revisions: [],
  bom_lines: [],
  locations: [
    { id: "l-line", code: "AUS-LINE-1", name: "Austin P3 assembly line 1", kind: "warehouse", parent_id: null, ...stamp } as never,
    { id: "l-bin", code: "AUS-B8L", name: "Rack slot B8L", kind: "bin", parent_id: "l-line", ...stamp } as never,
    { id: "l-bench", code: "AUS-BENCH-2", name: "Bench 2", kind: "station", parent_id: "l-line", ...stamp } as never,
  ],
  lots: [{
    id: LOT, lot_code: "X04R1-E280-6894-0058-00A4", part_id: "p-kit", supplier: "simulated inbound truck", status: "consumed", qty_received: 1, received_at: "2026-10-16T12:00:00Z",
    attrs: { case: "X04R1-P3-SIM-0088/frame-kit", received_by: "Telescopic conveyor (equipment)", pallet: "pallet-03" }, ...stamp,
  } as never],
  stock_levels: [
    { id: "s1", part_id: "p-kit", location_id: "l-line", lot_id: LOT, serial_id: null, qty: 1, ...stamp } as never,
    { id: "s2", part_id: "p-cbl", location_id: "l-bin", lot_id: null, serial_id: null, qty: 7165.2, ...stamp } as never,
    { id: "s3", part_id: "p-cbl", location_id: "l-bench", lot_id: null, serial_id: null, qty: -1, ...stamp } as never,
  ],
  ncrs: [], sites: [], work_orders: [], faults: [], installed_assets: [], commissionings: [],
  people: [{ id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace", active: true, ...stamp } as never],
  agents: [{ id: "ag-sim", name: "Manufacturing simulation", kind: "sim", active: true, owner_person_id: "p-ada", ...stamp } as never],
};

const move = (id: string, seq: number, from: string, to: string, minute: number) => ({
  id, kind: "move", lot_id: LOT, serial_id: null, part_id: "p-kit", from_location_id: from, to_location_id: to, qty: 1, occurred_at: `2026-10-16T12:${minute}:00Z`, person_id: null, agent_id: "ag-sim", seq,
});
const MOVES = [move("m1", 101, "l-line", "l-bin", 10), move("m2", 102, "l-bin", "l-bench", 20)];
/** Sections start closed (DESIGN §1.7): open one by its toggle, then read inside it. */
const openSection = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.getByRole("region", { name });
};
const auditOf = (m: ReturnType<typeof move>) => ({ seq: m.seq, id: `a${m.seq}`, action: "stock_move.recorded", entity_type: "stock_move", entity_id: m.id, occurred_at: m.occurred_at, person_id: null, agent_id: "ag-sim", payload: m });
const OWN = [{ seq: 100, id: "a100", action: "lot.created", entity_type: "lot", entity_id: LOT, occurred_at: "2026-10-16T12:00:00Z", person_id: null, agent_id: "ag-sim", payload: { status: "received" } }];

let fake: FakeData;
let answers: Record<string, unknown>;
/** `about`: whether this server answers /audit?about= (an older one ignores it and lists everything, oldest first). */
function boot(about: boolean) {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 3, entities: ENT } });
  fake.onQuery = (path: string, q?: QueryParams) => {
    if (path === "/audit" && q?.about) return about ? { items: [...MOVES.map(auditOf)].reverse().concat(OWN as never), next_cursor: null } : { items: [{ ...OWN[0], entity_id: "someone-else" }, ...OWN], next_cursor: null };
    if (path === "/audit" && q?.after_seq !== undefined) return { items: [auditOf(MOVES.find((m) => m.seq === Number(q.after_seq) + 1)!)], next_cursor: null };
    if (path === "/audit" && q?.entity_id === LOT) return { items: OWN, next_cursor: null };
    if (path === "/stock-moves" && q?.lot_id === LOT) return { items: MOVES, next_cursor: null };
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a ?? { items: [], next_cursor: null };
  };
  setDataBackend(fake);
}

function props(params?: Record<string, string>): PageProps {
  return {
    tab: { id: "t-1", page: { kind: "os.entity", params }, title: "Record", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "procurement", name: "Procurement", icon: "package", color: "amber", lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(), setTitle: vi.fn(), open: vi.fn(), visible: true,
  };
}

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  resetSearchIndex();
  resetAboutProbe();
  localStorage.clear();
  resetRecent();
  answers = {
    "/tuesday/status": { enabled: false },
    [`/lots/${LOT}/affected-units`]: { items: [{ serial_id: UNIT, serial_no: "X04R1-P3-SIM-0088", part_number: "X04R1-SIM-P3", status: "tested", site: null, via_depth: 1, consumed_at: "2026-10-16T13:00:00Z" }], next_cursor: null },
  };
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("the Record frame", () => {
  it("a lot: human title, a Now line, the contradiction, what it went into, and no empty-relation sentence", async () => {
    boot(false);
    const p = props({ type: "lot", id: LOT });
    const { container } = render(<EntityPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Frame + brackets kit for P3 #0088");
    const head = h1.closest(".ent-head")!;
    expect(head.textContent).toContain("Used in a build");
    // Replay / present find the header and its pill by these hooks (omega/replay/dom.ts).
    expect(head.getAttribute("data-present")).toBe("header");
    expect(head.querySelector('[data-present="status"]')?.textContent).toBe("Used in a build");
    // Now: the unit it went into; the old lede is its hover text.
    const now = await waitFor(() => {
      const el = container.querySelector(".ent-now");
      expect(el?.textContent).toContain("Used in P3 #0088");
      return el!;
    });
    expect(now.querySelector(".ent-now-text")?.getAttribute("title")).toMatch(/1 received Oct 16(, 2026)? at Telescopic conveyor from simulated inbound truck\. It has since been used in a build\./);
    await waitFor(() => expect(p.setTitle).toHaveBeenCalledWith("Frame + brackets kit for P3 #0088"));
    // Status says used; the stock rows say one is still on the line.
    await screen.findByText("Stock and status disagree");
    screen.getByText("Marked used in a build, but 1 at Austin P3 assembly line 1 is still recorded on hand.");
    // On hand: by place, net.
    const onHand = await openSection(/On hand/);
    within(onHand).getByRole("button", { name: /Austin P3 assembly line 1/ });
    // Built into: the unit, directly, and no Where column until something is placed.
    const built = await openSection(/Built into/);
    // The unit reads by its name; its serial number is in the tooltip.
    await within(built).findByText("Directly");
    within(built).getByRole("button", { name: /P3 #0088/ });
    expect(within(built).queryByText("Where")).toBeNull();
    expect(within(built).queryByText(/Not installed at a site yet/)).toBeNull();
    // Absent sections say "nothing recorded": no sentence listing what isn't there.
    expect(screen.queryByText(/Nothing else recorded/)).toBeNull();
    // One Simulated badge at most, and no raw "null" anywhere.
    expect(container.textContent).not.toMatch(/\bnull\b/);
    // Pallet sits behind Details › More details, without its prefix.
    await openSection(/Details/);
    expect(screen.getByText("03").closest("details")?.textContent).toContain("More details");
  });

  it("a person: the name once, no eyebrow, and a Now line in words", async () => {
    boot(false);
    const p = props({ type: "person", id: "p-ada" });
    const { container } = render(<EntityPage {...p} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    const head = h1.closest(".ent-head")!;
    expect(h1.textContent).toContain("Ada Lovelace");
    expect(head.querySelector(".h-eyebrow")).toBeNull();
    expect(head.textContent?.split("Ada Lovelace").length).toBe(2);
    expect(container.querySelector(".ent-now")?.textContent).toContain("No department listed");
  });

  it("Activity on an older server: own rows plus the lot's moves, in sentences, newest first", async () => {
    boot(false);
    render(<EntityPage {...props({ type: "lot", id: LOT })} />);
    const acts = await openSection(/History/);
    // One line each, without the lot's own name (the title says it); the simulation that wrote it is in the hover.
    await within(acts).findByText("Moved from Rack slot B8L to Bench 2");
    const lines = [...acts.querySelectorAll(".ent-act")].map((e) => e.querySelector(".ent-act-text")?.textContent ?? "");
    expect(lines[0]).toContain("Rack slot B8L to Bench 2");
    expect(lines[1]).toContain("Austin P3 assembly line 1 to Rack slot B8L");
    expect(within(acts).queryByText("Manufacturing simulation")).toBeNull();
    expect(acts.querySelector(".ent-act-text")?.getAttribute("title")).toMatch(/Manufacturing simulation/);
    // The about probe was tried once; the server ignored it, so the child list answered.
    expect(fake.calls.some((c) => c.path === "/audit" && c.query?.about === LOT)).toBe(true);
    expect(fake.calls.some((c) => c.path === "/stock-moves" && c.query?.lot_id === LOT)).toBe(true);
  });

  it("Activity on a server that answers about=: one list, and focus=audit:<seq> marks that row", async () => {
    boot(true);
    render(<EntityPage {...props({ type: "lot", id: LOT, focus: "audit:101" })} />);
    // A focus link opens History by itself.
    const acts = await screen.findByRole("region", { name: /History/ });
    await within(acts).findByText("Moved from Austin P3 assembly line 1 to Rack slot B8L");
    await waitFor(() => expect(acts.querySelector(".ent-act.is-focus")?.textContent).toContain("Austin P3 assembly line 1 to Rack slot B8L"));
    expect(fake.calls.some((c) => c.path === "/stock-moves")).toBe(false);
  });

  it("a part counted in metres: on hand as Inventory counts it, a place below zero short apart, and the section opens", async () => {
    boot(false);
    const { container } = render(<EntityPage {...props({ type: "part", id: "p-cbl" })} />);
    const onHand = await screen.findByRole("region", { name: /On hand/ });
    within(onHand).getAllByText("7,165.2 m");
    within(onHand).getAllByText("1 m short");
    // Inventory's words: what is there is on hand; the bench below zero is short, never netted against it.
    const now = container.querySelector(".ent-now")!;
    expect(now.textContent).toContain("7,165.2 m on hand · 1 m short at Bench 2");
    expect(now.textContent).toContain("Check count");
    expect(within(onHand).getByText(/1 m\s+short/, { selector: ".ent-neg" })).not.toBeNull();
    expect(onHand.textContent).not.toContain("−1");
  });

  it("a place: where it sits, what it holds, and the lede says so", async () => {
    boot(false);
    render(<EntityPage {...props({ type: "location", id: "l-bin" })} />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Rack slot B8L");
    const now = document.querySelector(".ent-now")!;
    expect(now.textContent).toContain("7,165.2 m of Hive power cable");
    expect(now.querySelector(".ent-now-text")?.getAttribute("title")).toMatch(/Shelf \/ bin in Austin P3 assembly line 1\./);
    await openSection(/Details/);
    within(screen.getByRole("navigation", { name: "Inside" })).getByRole("button", { name: /Austin P3 assembly line 1/ });
  });

  it("a place holding less than nothing says so above everything else", async () => {
    boot(false);
    render(<EntityPage {...props({ type: "location", id: "l-bench" })} />);
    await screen.findByText("Stock below zero here");
  });

  it("?section= scrolls that section into view and marks it; the rest of the page doesn't move", async () => {
    boot(false);
    const scrollTo = vi.fn();
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const saved = proto.scrollTo;
    proto.scrollTo = scrollTo;
    try {
      render(<EntityPage {...props({ type: "lot", id: LOT, section: "on-hand" })} />);
      const onHand = await screen.findByRole("region", { name: /On hand/ });
      await waitFor(() => expect(onHand.closest("[data-section]")?.classList.contains("is-target") ?? onHand.classList.contains("is-target")).toBe(true));
      expect(scrollTo).toHaveBeenCalled();
      expect((scrollTo.mock.contexts[0] as HTMLElement).classList.contains("ent-page")).toBe(true);
    } finally {
      proto.scrollTo = saved;
    }
  });

  it("the finder: kinds narrow the hits, a pick opens the record, and recently opened records come back", async () => {
    boot(false);
    const first = render(<EntityPage {...props({ type: "lot", id: LOT })} />);
    await screen.findByRole("heading", { level: 1 });
    first.unmount();
    const p = props();
    render(<EntityPage {...p} />);
    const recent = await screen.findByRole("region", { name: "Recently opened" });
    within(recent).getByText("Frame + brackets kit for P3 #0088");
    const box = screen.getByRole("combobox", { name: "Find a record" });
    act(() => void fireEvent.change(box, { target: { value: "rack" } }));
    await screen.findByRole("option", { name: /Rack slot B8L/ });
    fireEvent.click(screen.getByRole("button", { name: "Lots" }));
    await waitFor(() => expect(screen.queryByRole("option", { name: /Rack slot B8L/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Locations" }));
    fireEvent.click(await screen.findByRole("option", { name: /Rack slot B8L/ }));
    expect(p.setParams).toHaveBeenCalledWith({ type: "location", id: "l-bin", q: "", kind: "" });
  });
});
