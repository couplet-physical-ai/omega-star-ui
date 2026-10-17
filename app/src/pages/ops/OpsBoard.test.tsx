import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import OpsBoard, { cardTitle } from "./OpsBoard";
import type { PageProps } from "../types";
import { ada, fault, item, link, ncr, site } from "./testRows";

let fake: FakeData;
let tuesday: unknown;

const entities = () => ({
  sites: [site("s1", "SITE-A"), site("s2", "SITE-B"), site("s3", "SITE-C")],
  faults: [fault("f1", { title: "Cracked lens", severity: "major" }), fault("f2", { site_id: "s2", severity: "critical", title: "PCU trip" })],
  ncrs: [ncr("n1", { title: "Bad lot" })],
  tuesday_links: [link("l1", "site", "s1", item(7, { title: "Lens cleaning", end_date: "2020-01-01" }))],
  people: [ada],
});

function props(params: Record<string, string> = {}): PageProps {
  return {
    tab: { id: "t-1", page: { kind: "ops.board", params }, title: "O&M board", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Continued Ops", icon: "activity", color: "green", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } as unknown as PageProps;
}

/** The card whose title button matches (cards are articles; the title opens the record). */
const card = (name: RegExp) => screen.getByRole("button", { name }).closest("article") as HTMLElement;
const writes = () => fake.calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  tuesday = { enabled: true, identity: "service", tuesday_web_url: "https://tuesday.test" };
  fake = fakeData({ status: signedInStatus({ account: { email: ada.email, name: ada.name, personId: ada.id } }), mirror: { seq: 1, entities: entities() } });
  fake.onQuery = (path) => {
    if (path === "/tuesday/status") return tuesday;
    throw new OsError("no route", 404);
  };
  fake.onWrite = async () => ({});
  setDataBackend(fake);
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("card titles", () => {
  it("drop the sim tail and say plurals in words (R3 P2 15)", () => {
    expect(["Lens soiling on 5 spot(s)", "Cracked lens on 1 spot(s)", "Drainage swale (sim)"].map(cardTitle)).toEqual(["Lens soiling on 5 spots", "Cracked lens on 1 spot", "Drainage swale"]);
  });
});

describe("OpsBoard", () => {
  it("draws busy sites worst first and folds quiet sites into one line", async () => {
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("Cracked lens")).toBeTruthy();
    const lanes = screen.getAllByRole("row").slice(1);
    expect(lanes.map((r) => r.getAttribute("aria-label"))).toEqual(["SITE-B", "SITE-A"]);
    expect(screen.getByText(/1 other site has nothing open: SITE-C/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show them" }));
    expect(screen.getAllByRole("row").slice(1).map((r) => r.getAttribute("aria-label"))).toEqual(["SITE-B", "SITE-A", "SITE-C"]);
    expect(screen.queryByText("Sample data")).toBeNull();
    const t = card(/Lens cleaning/);
    expect(within(t).getByText(/^Overdue/).className).toContain("overdue");
    expect(within(t).getByText("Tuesday task")).toBeTruthy();
  });

  it("says ages and severities in words", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    const f1 = card(/Cracked lens/);
    expect(within(f1).getByText(/^Open \d+ days$/)).toBeTruthy();
    expect(within(f1).getByText("Major")).toBeTruthy();
    expect(within(f1).getByText("Site EMS")).toBeTruthy();
  });

  it("opens the entity page or the Tuesday item from the title", async () => {
    const p = props();
    render(<OpsBoard {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /Cracked lens/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    fireEvent.click(screen.getByRole("button", { name: /Lens cleaning/ }));
    expect(p.open).toHaveBeenLastCalledWith({ kind: "app", params: { url: "https://tuesday.test/s/x/nodes/7" } });
  });

  it("a focus param lands on that card: scrolled to, focused and lit", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    render(<OpsBoard {...props({ focus: "fault:f1" })} />);
    await screen.findByText("Cracked lens");
    const c = card(/Cracked lens/);
    await waitFor(() => expect(c.className).toContain("is-focus"));
    expect(scrolled).toContain(c);
    expect(document.activeElement).toBe(within(c).getByRole("button", { name: /Cracked lens/ }));
  });

  it("acknowledges a fault optimistically and says so", async () => {
    let resolve!: (v: unknown) => void;
    fake.onWrite = () => new Promise((r) => (resolve = r));
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(within(card(/Cracked lens/)).getByRole("button", { name: "Acknowledge" }));
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/faults/f1/acknowledge" });
    await waitFor(() => expect(within(card(/Cracked lens/)).getByText("Acknowledged")).toBeTruthy());
    await act(async () => resolve({}));
    expect(await screen.findByText(/Acknowledged “Cracked lens”/)).toBeTruthy();
  });

  it("asks before closing a fault", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(within(card(/Cracked lens/)).getByRole("button", { name: "Close fault…" }));
    expect(writes()).toHaveLength(0);
    expect(screen.getByText(/Close this fault\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close fault" }));
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/faults/f1/close" });
  });

  it("records an NCR decision: radio choices, a reason for scrap, Save decision", async () => {
    const p = props();
    render(<OpsBoard {...p} />);
    await screen.findByText("Bad lot");
    fireEvent.click(within(card(/Bad lot/)).getByRole("button", { name: "Record decision…" }));
    expect(p.setParams).toHaveBeenCalledWith({ dispose: "n1" });
    cleanup();
    render(<OpsBoard {...props({ dispose: "n1" })} />);
    const dlg = await screen.findByRole("dialog", { name: "Decide what happens to NCR-n1" });
    const save = within(dlg).getByRole("button", { name: "Save decision" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(within(dlg).getByRole("radio", { name: /Scrap/ }));
    expect(save.disabled).toBe(true);
    expect(within(dlg).getByText(/Write a reason to save scrap/)).toBeTruthy();
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "cracked" } });
    fireEvent.click(save);
    expect(writes()[0]).toMatchObject({ path: "/ncrs/n1/disposition", body: { disposition: "scrap", note: "cracked" } });
    await waitFor(() => expect(within(card(/Bad lot/)).getByText("Decision: Scrap")).toBeTruthy());
  });

  it("keeps Tuesday view only unless the server acts as me, and offers Undo after a change", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Lens cleaning");
    expect(within(card(/Lens cleaning/)).queryByRole("button", { name: "Start" })).toBeNull();
    expect(await screen.findByText(/View only: change Tuesday tasks in Tuesday/)).toBeTruthy();
    cleanup();
    clearQueries();
    tuesday = { enabled: true, identity: "delegated", tuesday_web_url: "https://tuesday.test" };
    render(<OpsBoard {...props()} />);
    const start = await within(card(/Lens cleaning/)).findByRole("button", { name: "Start" });
    fireEvent.click(start);
    expect(writes()[0]).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/7", body: { status: "in_progress" } });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(writes()[1]).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/7", body: { status: "not_started" } }));
  });

  it("filters by the tab's params and says when nothing matches", async () => {
    render(<OpsBoard {...props({ kind: "ncr" })} />);
    expect(await screen.findByText("Bad lot")).toBeTruthy();
    expect(screen.queryByText("Cracked lens")).toBeNull();
    expect(screen.getByText(/2 sites have nothing matching/)).toBeTruthy();
    expect(screen.getByText(/Showing NCRs only/)).toBeTruthy();
    cleanup();
    const p = props({ severity: "critical", kind: "ncr" });
    render(<OpsBoard {...p} />);
    expect(await screen.findByText("Nothing matches these filters")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(p.setParams).toHaveBeenCalled();
  });

  it("names a kind with no records instead of blaming the filters", async () => {
    mirror.dispose();
    clearQueries();
    fake = fakeData({ status: signedInStatus({ account: { email: ada.email, name: ada.name, personId: ada.id } }), mirror: { seq: 1, entities: { ...entities(), ncrs: [] } } });
    fake.onQuery = (path) => (path === "/tuesday/status" ? tuesday : Promise.reject(new OsError("no route", 404)));
    setDataBackend(fake);
    render(<OpsBoard {...props({ kind: "ncr" })} />);
    expect(await screen.findByText("No open NCRs at any site")).toBeTruthy();
  });

  it("shows a failed write on its card with Retry", async () => {
    fake.onWrite = async () => {
      throw new OsError("fault is closed", 409);
    };
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(within(card(/Cracked lens/)).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(within(card(/Cracked lens/)).getByRole("alert")).toBeTruthy());
    expect(within(card(/Cracked lens/)).getByText("That change didn't go through")).toBeTruthy();
    fireEvent.click(within(card(/Cracked lens/)).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
  });

  it("marks simulated records once when every record is simulated", async () => {
    mirror.dispose();
    clearQueries();
    const sim = { ...site("s9", "X04R1-SITE-SIM-MARFAW-01"), name: "Marfa West candidate parcel (simulated site prep)", status: "planned" as const };
    fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { sites: [sim], faults: [fault("f9", { site_id: "s9", source: "sim" as never, title: "Drainage swale (simulated site prep)" })], ncrs: [], tuesday_links: [], people: [] } } });
    fake.onQuery = () => tuesday;
    setDataBackend(fake);
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("Drainage swale")).toBeTruthy();
    expect(screen.getByText(/All of these records are made-up data/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Marfa West candidate parcel" })).toBeTruthy();
    expect(screen.queryAllByLabelText(/^Simulated\./)).toHaveLength(0);
    expect(screen.getByText(/^Planned · /)).toBeTruthy();
  });

  it("signed out: only the sign-in, no way past it and no made-up data", async () => {
    fake.current = { ...SIGNED_OUT };
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText(/Sign in to Omega ?[Ss]tar/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Continue without data/ })).toBeNull();
    expect(screen.queryByText(/Sample data|\(sample\)/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Acknowledge" })).toBeNull();
    expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(false);
  });
});
