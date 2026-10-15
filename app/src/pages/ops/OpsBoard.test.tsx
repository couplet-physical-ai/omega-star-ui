import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import { skipSignIn, unskipSignIn } from "../../shell/signInSkip";
import OpsBoard from "./OpsBoard";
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

const card = (name: RegExp) => screen.getByRole("button", { name });
const writes = () => fake.calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  unskipSignIn();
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

describe("OpsBoard", () => {
  it("draws site lanes from the mirror, worst site first, with healthy sites", async () => {
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText("Cracked lens")).toBeTruthy();
    const lanes = screen.getAllByRole("row").slice(1);
    expect(lanes.map((r) => within(r).getAllByText(/^SITE-/)[0].textContent)).toEqual(["SITE-B", "SITE-A", "SITE-C"]);
    expect(within(lanes[2]).getByText(/Healthy/)).toBeTruthy();
    expect(screen.queryByText("Sample data")).toBeNull();
    const t = card(/Tuesday O&M: Lens cleaning/);
    expect(within(t).getByText(/Due/).className).toContain("overdue");
  });

  it("opens the entity page or the Tuesday item", async () => {
    const p = props();
    render(<OpsBoard {...p} />);
    fireEvent.click(await screen.findByRole("button", { name: /Fault F-f1/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "os.entity", params: { type: "fault", id: "f1" } });
    fireEvent.keyDown(card(/Tuesday O&M/), { key: "Enter" });
    expect(p.open).toHaveBeenLastCalledWith({ kind: "app", params: { url: "https://tuesday.test/s/x/nodes/7" } });
  });

  it("acknowledges a fault optimistically", async () => {
    let resolve!: (v: unknown) => void;
    fake.onWrite = () => new Promise((r) => (resolve = r));
    render(<OpsBoard {...props()} />);
    const f1 = await screen.findByRole("button", { name: /Fault F-f1/ });
    fireEvent.click(within(f1).getByRole("button", { name: "Acknowledge" }));
    expect(writes()[0]).toMatchObject({ method: "POST", path: "/faults/f1/acknowledge" });
    await waitFor(() => expect(within(card(/Fault F-f1/)).getByText("Acknowledged")).toBeTruthy());
    await act(async () => resolve({}));
  });

  it("dispositions an NCR through the dialog", async () => {
    render(<OpsBoard {...props()} />);
    const n1 = await screen.findByRole("button", { name: /NCR NCR-n1/ });
    fireEvent.click(within(n1).getByRole("button", { name: "Disposition…" }));
    const dlg = screen.getByRole("dialog");
    fireEvent.change(within(dlg).getByRole("combobox"), { target: { value: "scrap" } });
    fireEvent.change(within(dlg).getByRole("textbox"), { target: { value: "cracked" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Disposition" }));
    expect(writes()[0]).toMatchObject({ path: "/ncrs/n1/disposition", body: { disposition: "scrap", note: "cracked" } });
  });

  it("offers Tuesday status changes only when the server acts as me", async () => {
    render(<OpsBoard {...props()} />);
    await screen.findByText("Lens cleaning");
    expect(within(card(/Tuesday O&M/)).queryByRole("button", { name: "Start" })).toBeNull();
    expect(await screen.findByText(/Tuesday is read-only here/)).toBeTruthy();
    cleanup();
    clearQueries();
    tuesday = { enabled: true, identity: "delegated", tuesday_web_url: "https://tuesday.test" };
    render(<OpsBoard {...props()} />);
    const start = await within(card(/Tuesday O&M/)).findByRole("button", { name: "Start" });
    fireEvent.click(start);
    expect(writes()[0]).toMatchObject({ method: "PATCH", path: "/tuesday/items/node/7", body: { status: "in_progress" } });
  });

  it("filters by the tab's params and says when nothing matches", async () => {
    render(<OpsBoard {...props({ kind: "ncr" })} />);
    expect(await screen.findByText("Bad lot")).toBeTruthy();
    expect(screen.queryByText("Cracked lens")).toBeNull();
    expect(screen.getByText(/2 sites have nothing matching/)).toBeTruthy();
    cleanup();
    const p = props({ severity: "critical", kind: "ncr" });
    render(<OpsBoard {...p} />);
    expect(await screen.findByText("Nothing matches these filters")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(p.setParams).toHaveBeenCalled();
  });

  it("shows a failed write with Retry", async () => {
    fake.onWrite = async () => {
      throw new OsError("fault is closed", 409);
    };
    render(<OpsBoard {...props()} />);
    const f1 = await screen.findByRole("button", { name: /Fault F-f1/ });
    fireEvent.click(within(f1).getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/fault is closed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
  });

  it("asks to sign in, and shows labelled sample data after Continue without data", async () => {
    fake.current = { ...SIGNED_OUT };
    render(<OpsBoard {...props()} />);
    expect(await screen.findByText(/Sign in to Omegastar/)).toBeTruthy();
    act(() => skipSignIn());
    expect(await screen.findByText(/Sample data:/)).toBeTruthy();
    expect(screen.getAllByText(/\(sample\)/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Acknowledge" })).toBeNull();
    expect(fake.calls.some((c) => c.path === "/tuesday/status")).toBe(false);
  });
});
