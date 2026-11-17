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

const recently = new Date(Date.now() - 2 * 86_400_000).toISOString();
const entities = () => ({
  sites: [site("s1", "SITE-A"), site("s2", "SITE-B"), site("s3", "SITE-C")],
  faults: [
    fault("f1", { title: "Cracked lens", severity: "major" }),
    fault("f2", { site_id: "s2", severity: "critical", title: "PCU trip" }),
    fault("f3", { site_id: "s3", title: "Old trip", status: "closed", closed_at: recently }),
  ],
  ncrs: [ncr("n1", { title: "Bad lot" })],
  tuesday_links: [link("l1", "site", "s1", item(7, { title: "Lens cleaning", end_date: "2020-01-01" }))],
  people: [ada],
});

function props(params: Record<string, string> = {}): PageProps {
  return {
    tab: { id: "t-1", page: { kind: "ops.board", params }, title: "Faults & work", parent: null, createdAt: "", lastSeen: "" },
    space: { id: "operations", name: "Operations", icon: "activity", color: "green", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
    setParams: vi.fn(),
    setTitle: vi.fn(),
    open: vi.fn(),
    visible: true,
  } as unknown as PageProps;
}

/** The list item of the row whose button matches (the row opens the record; its actions sit beside it). */
const row = (name: RegExp) => screen.getByRole("button", { name }).closest("li") as HTMLElement;
const groupNames = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.querySelector(".f-group-label")?.textContent);
const stages = (name: string) => [...screen.getByRole("group", { name }).querySelectorAll(".f-stage")].map((b) => b.getAttribute("aria-label"));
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
  vi.restoreAllMocks();
});

describe("card titles", () => {
  it("drop the sim tail and say plurals in words (R3 P2 15)", () => {
    expect(["Lens soiling on 5 spot(s)", "Cracked lens on 1 spot(s)", "Drainage swale (sim)"].map(cardTitle)).toEqual(["Lens soiling on 5 spots", "Cracked lens on 1 spot", "Drainage swale"]);
  });
});

describe("Faults & work", () => {
  it("one header, the fault life as a strip, open faults grouped by site worst first; quiet sites hidden", async () => {
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("Cracked lens")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Faults & work" })).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByText("serious").closest(".f-badge")?.textContent).toBe("2serious");
    expect(stages("Faults by stage")).toEqual(["New, 2 faults, 2 serious", "Being handled, 0 faults", "Closed (30 d), 1 fault"]);
    expect(groupNames()).toEqual(["SITE-B", "SITE-A"]);
    // Serious groups open by default; the closed fault and its site stay out of the open list.
    expect(screen.getByText("PCU trip")).toBeTruthy();
    expect(screen.queryByText("Old trip")).toBeNull();
    expect(screen.queryByText("SITE-C")).toBeNull();
    // Gone: the lede, the summary sentences, the made-up-data sentence.
    expect(screen.queryByText(/What needs attention at each site/)).toBeNull();
    expect(screen.queryByText(/open faults/)).toBeNull();
    expect(screen.queryByText(/made-up data/)).toBeNull();
  });

  it("a row is one line: title, severity badge, how long ago", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    const r = row(/Cracked lens/);
    expect(within(r).getByText("Major")).toBeTruthy();
    expect(within(r).getByText(/^\d+ d ago$/)).toBeTruthy();
    expect(r.querySelector(".f-row")?.getAttribute("title")).toContain("F-f1");
    expect(within(r).queryByText("Site EMS")).toBeNull();
  });

  it("the strip filters by stage through the tab params (the dashboard links with stage=open / closed)", async () => {
    const p = props();
    render(<OpsBoard {...p} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(screen.getByRole("button", { name: /^Being handled/ }));
    expect(p.setParams).toHaveBeenCalledWith({ stage: "acknowledged" });
    cleanup();
    render(<OpsBoard {...props({ stage: "closed" })} />);
    expect(await screen.findByText("Old trip")).toBeTruthy();
    expect(screen.queryByText("Cracked lens")).toBeNull();
    expect(within(row(/Old trip/)).getByText(/^Closed \d+ d ago$/)).toBeTruthy();
    expect(groupNames()).toEqual(["SITE-C"]);
    cleanup();
    render(<OpsBoard {...props({ stage: "acknowledged" })} />);
    expect(await screen.findByText("No faults being handled")).toBeTruthy();
  });

  it("switches kind: NCRs and Tuesday tasks each have their own life", async () => {
    const p = props();
    render(<OpsBoard {...p} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(screen.getByRole("button", { name: /^NCRs/ }));
    expect(p.setParams).toHaveBeenCalledWith({ kind: "ncr", stage: "", dispose: "" });
    cleanup();
    render(<OpsBoard {...props({ kind: "ncr" })} />);
    expect(await screen.findByText("Bad lot")).toBeTruthy();
    expect(screen.queryByText("Cracked lens")).toBeNull();
    expect(stages("NCRs by stage").map((l) => l?.split(",")[0])).toEqual(["Open", "In review", "Decided", "Closed (30 d)"]);
    cleanup();
    render(<OpsBoard {...props({ kind: "tuesday" })} />);
    await screen.findByText("Lens cleaning");
    const t = row(/Lens cleaning/);
    expect(within(t).getByText(/^\d+ d late$/)).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Tasks by stage" })).getByRole("button", { name: /^Not started, 1 task, 1 late/ })).toBeTruthy();
  });

  it("opens the record in Omega Star, and a Tuesday task outside it (Tuesday is its own app)", async () => {
    const win = vi.spyOn(window, "open").mockReturnValue(null);
    const p = props();
    render(<OpsBoard {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /Cracked lens/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    cleanup();
    const q = props({ kind: "tuesday" });
    render(<OpsBoard {...q} />);
    fireEvent.click(await screen.findByRole("button", { name: /Lens cleaning/ }));
    expect(win).toHaveBeenCalledWith("https://tuesday.test/s/x/nodes/7", "_blank", "noopener,noreferrer");
    expect(q.open).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: /Open Tuesday/ }));
    expect(win).toHaveBeenLastCalledWith("https://tuesday.test", "_blank", "noopener,noreferrer");
  });

  it("a focus param lands on that row: its kind, its group open, scrolled to, focused and lit", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    render(<OpsBoard {...props({ focus: "fault:f1" })} />);
    await screen.findByText("Cracked lens");
    const r = row(/Cracked lens/);
    await waitFor(() => expect(r.className).toContain("is-focus"));
    expect(scrolled).toContain(r);
    expect(document.activeElement).toBe(within(r).getByRole("button", { name: /Cracked lens/ }));
    cleanup();
    // An NCR key opens the NCR view; a closed fault opens its stage.
    render(<OpsBoard {...props({ focus: "ncr:n1" })} />);
    expect(await screen.findByText("Bad lot")).toBeTruthy();
    cleanup();
    render(<OpsBoard {...props({ focus: "fault:f3" })} />);
    expect(await screen.findByText("Old trip")).toBeTruthy();
  });

  it("acknowledges a fault optimistically and says so", async () => {
    let resolve!: (v: unknown) => void;
    fake.onWrite = () => new Promise((r) => (resolve = r));
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(within(row(/Cracked lens/)).getByRole("button", { name: "Acknowledge" }));
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/faults/f1/acknowledge" });
    await waitFor(() => expect(within(row(/Cracked lens/)).getByText("Being handled")).toBeTruthy());
    await act(async () => resolve({}));
    expect(await screen.findByText(/Acknowledged “Cracked lens”: it's now Being handled/)).toBeTruthy();
  });

  it("asks before closing a fault", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(within(row(/Cracked lens/)).getByRole("button", { name: "Close fault…" }));
    expect(writes()).toHaveLength(0);
    expect(screen.getByText(/Close this fault\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close fault" }));
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/faults/f1/close" });
  });

  it("records an NCR decision: radio choices, a reason for scrap, Save decision", async () => {
    const p = props({ kind: "ncr" });
    render(<OpsBoard {...p} />);
    await screen.findByText("Bad lot");
    fireEvent.click(within(row(/Bad lot/)).getByRole("button", { name: "Record decision…" }));
    expect(p.setParams).toHaveBeenCalledWith({ dispose: "n1" });
    cleanup();
    render(<OpsBoard {...props({ kind: "ncr", dispose: "n1" })} />);
    const dlg = await screen.findByRole("dialog", { name: "Decide what happens to NCR-n1" });
    const save = within(dlg).getByRole("button", { name: "Save decision" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(within(dlg).getByRole("radio", { name: /Scrap/ }));
    expect(save.disabled).toBe(true);
    expect(within(dlg).getByText(/Write a reason to save scrap/)).toBeTruthy();
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "cracked" } });
    fireEvent.click(save);
    expect(writes()[0]).toMatchObject({ path: "/ncrs/n1/disposition", body: { disposition: "scrap", note: "cracked" } });
    await waitFor(() => expect(within(row(/Bad lot/)).getByText("Decision: Scrap")).toBeTruthy());
  });

  it("keeps Tuesday tasks read-only unless the server acts as me, and offers Undo after a change", async () => {
    render(<OpsBoard {...props({ kind: "tuesday" })} />);
    await screen.findByText("Lens cleaning");
    expect(within(row(/Lens cleaning/)).queryByRole("button", { name: "Start" })).toBeNull();
    fireEvent.pointerEnter(screen.getByRole("button", { name: "About this page" }), { pointerType: "mouse" });
    // The tooltip opens after its hover delay; a loaded CI runner took longer than findBy's 1 s (#231).
    expect((await screen.findByRole("tooltip", undefined, { timeout: 5000 })).textContent).toMatch(/Read-only here: change them in Tuesday/);
    cleanup();
    clearQueries();
    tuesday = { enabled: true, identity: "delegated", tuesday_web_url: "https://tuesday.test" };
    render(<OpsBoard {...props({ kind: "tuesday" })} />);
    const start = await within(row(/Lens cleaning/)).findByRole("button", { name: "Start" });
    fireEvent.click(start);
    expect(writes()[0]).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/7", body: { status: "in_progress" } });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(writes()[1]).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/7", body: { status: "not_started" } }));
  });

  it("Tuesday not connected: one line in the Tasks view", async () => {
    tuesday = { enabled: false, identity: "service", tuesday_web_url: null };
    render(<OpsBoard {...props({ kind: "tuesday" })} />);
    expect(await screen.findByText("Tuesday isn't connected, so planned work can't show here.")).toBeTruthy();
  });

  it("filters by the tab's params (site, severity, my items) and says when nothing matches", async () => {
    render(<OpsBoard {...props({ severity: "critical" })} />);
    expect(await screen.findByText("PCU trip")).toBeTruthy();
    expect(screen.queryByText("Cracked lens")).toBeNull();
    expect(screen.getByRole("button", { name: "Filter, 1 on" })).toBeTruthy();
    cleanup();
    render(<OpsBoard {...props({ site: "s1" })} />);
    expect(await screen.findByText("Cracked lens")).toBeTruthy();
    expect(screen.queryByText("PCU trip")).toBeNull();
    cleanup();
    const p = props({ site: "s2", kind: "ncr" });
    render(<OpsBoard {...p} />);
    expect(await screen.findByText("Nothing matches these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(p.setParams).toHaveBeenCalledWith({ severity: "", mine: "", site: "", q: "" });
    fireEvent.click(screen.getByRole("button", { name: /My items/ }));
    expect(p.setParams).toHaveBeenLastCalledWith({ mine: "1" });
  });

  it("the Filter menu sets the site and the severity", async () => {
    const p = props();
    render(<OpsBoard {...p} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "SITE-B" }));
    expect(p.setParams).toHaveBeenCalledWith({ site: "s2" });
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Critical only" }));
    expect(p.setParams).toHaveBeenLastCalledWith({ severity: "critical" });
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

  it("shows a failed write under its row with Retry", async () => {
    fake.onWrite = async () => {
      throw new OsError("fault is closed", 409);
    };
    render(<OpsBoard {...props()} />);
    await screen.findByText("Cracked lens");
    fireEvent.click(within(row(/Cracked lens/)).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(within(row(/Cracked lens/)).getByRole("alert")).toBeTruthy());
    expect(within(row(/Cracked lens/)).getByText(/That change didn't go through/)).toBeTruthy();
    fireEvent.click(within(row(/Cracked lens/)).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    fireEvent.click(within(row(/Cracked lens/)).getByRole("button", { name: "Dismiss" }));
    expect(within(row(/Cracked lens/)).queryByRole("alert")).toBeNull();
  });

  it("marks simulated records once, in the header, when every record is simulated", async () => {
    mirror.dispose();
    clearQueries();
    const sim = { ...site("s9", "X04R1-SITE-SIM-MARFAW-01"), name: "Marfa West candidate parcel (simulated site prep)", status: "planned" as const };
    fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { sites: [sim], faults: [fault("f9", { site_id: "s9", source: "sim" as never, title: "Drainage swale (simulated site prep)" })], ncrs: [], tuesday_links: [], people: [] } } });
    fake.onQuery = () => tuesday;
    setDataBackend(fake);
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("Drainage swale")).toBeTruthy();
    expect(screen.getAllByRole("img", { name: /^Simulated\./ })).toHaveLength(1);
    expect(screen.queryByText(/made-up data from simulations/)).toBeNull();
    expect(groupNames()).toEqual(["Marfa West candidate parcel"]);
    expect(screen.getByText("Planned")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Marfa West candidate parcel" }));
    cleanup();
    // Tasks: none at all, so nothing on screen is made up (the simulated faults don't count here).
    render(<OpsBoard {...props({ kind: "tuesday" })} />);
    expect((await screen.findAllByText(/Not started/)).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("img", { name: /^Simulated\./ })).toHaveLength(0);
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
