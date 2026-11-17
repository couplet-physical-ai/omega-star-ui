// The Zip bits on Purchase orders and Inbound: shown when my Zip has a matching PO, absent (the page as
// before) when the Zip API fails or the server has none.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend, type Lot, type Part } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { PageProps } from "../types";
import OrdersPage from "../sheets/OrdersPage";
import { procurementMirror } from "../sheets/orders/fixtures";
import { resetWarehouses } from "../sheets/live/inventree";
import { PoPanel } from "../sheets/inbound/PoPanel";
import type { PoGroup } from "../sheets/inbound/model";
import { po1, summary } from "./fixtures";
import { useZipPoIndex } from "./integrations";

let fake: FakeData;
let answers: Record<string, unknown>;

/** My Zip PO PO-2002: the number of the Ramp order in the procurement fixtures (no server match). */
const zipPo = () => ({ ...po1(), id: "zpo-1", po_number: "PO-2002", number: "PO-2002", os_match: null });

function boot() {
  fake = fakeData({ status: signedInStatus(), mirror: procurementMirror() });
  fake.onQuery = (path) => {
    if (path.endsWith("/history")) return [];
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a ?? null;
  };
  setDataBackend(fake);
}

const props = (params: Record<string, string> = {}): PageProps => ({
  tab: { id: "t-1", page: { kind: "procurement.orders", params }, title: "Purchase orders", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement", icon: "package", color: "amber", lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
} as unknown as PageProps);

const rowNamed = (name: string) => [...document.querySelectorAll<HTMLElement>(".f-row")].find((r) => r.querySelector(".f-row-title")?.textContent?.startsWith(name))!;

beforeEach(() => {
  mirror.dispose();
  resetWarehouses();
  clearQueries();
  answers = {
    "/zip/me": summary(),
    "/zip/me/purchase-orders": { items: [zipPo()], next_cursor: null },
    "/zip/me/matches": [],
    "/zip/me/purchase-orders/zpo-1": zipPo(),
  };
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("Purchase orders × Zip", () => {
  it("marks an order that is one of my Zip POs, and its panel has a Zip section with Open in Zip", async () => {
    boot();
    const p = props({ selected: "po-2" });
    render(<OrdersPage {...p} />);
    await waitFor(() => expect(rowNamed("Imported order").querySelector(".zp-mark")?.textContent).toContain("Zip"));
    expect(rowNamed("Local request").querySelector(".zp-mark")).toBeNull();
    const sec = await screen.findByRole("region", { name: "Zip" });
    expect(sec.textContent).toContain("Zip PO PO-2002");
    expect(sec.textContent).toContain("60 % received");
    expect(within(sec).getByRole("link", { name: /Open in Zip/ }).getAttribute("href")).toBe("https://exowatt.zip.com/purchase-order-detail/zp-555");
    fireEvent.click(within(sec).getByRole("button", { name: /My Zip/ }));
    expect(p.open).toHaveBeenCalledWith({ kind: "procurement.zip", params: { sel: "po:zpo-1" } });
    // the header offers My Zip with what waits on me there
    within(screen.getAllByRole("banner")[0]).getByRole("button", { name: /My Zip/ });
    expect(fake.calls.find((c) => c.path === "/zip/me/matches")?.query).toEqual({ entity_type: "purchase_order", entity_id: "po-2" });
  });

  it("lists the server's matches too", async () => {
    answers["/zip/me/purchase-orders"] = { items: [], next_cursor: null };
    answers["/zip/me/matches"] = [{ ...po1(), id: "zpo-9", po_number: "PO-9", number: "PO-9" }];
    boot();
    render(<OrdersPage {...props({ selected: "po-3" })} />);
    const sec = await screen.findByRole("region", { name: "Zip" });
    expect(sec.textContent).toContain("Zip PO PO-9");
  });

  it.each([
    ["the Zip API fails", () => new OsError("boom", 500, "internal")],
    ["the server has no Zip", () => new OsError("no route", 404, "not_found")],
    ["I have no Zip account", () => summary({ status: "no_zip_user" })],
  ])("renders exactly as before when %s", async (_n, answer) => {
    answers["/zip/me"] = answer();
    boot();
    render(<OrdersPage {...props({ selected: "po-2" })} />);
    await screen.findByText("Local request");
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/zip/me")).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector(".zp-mark")).toBeNull();
    expect(screen.queryByRole("region", { name: "Zip" })).toBeNull();
    expect(within(screen.getAllByRole("banner")[0]).queryByRole("button", { name: /My Zip/ })).toBeNull();
    expect(fake.calls.some((c) => c.path.startsWith("/zip/me/"))).toBe(false);
  });
});

describe("Inbound × Zip", () => {
  const group = (po: string): PoGroup => ({
    key: po,
    po,
    suppliers: ["Optics Co"],
    lots: [] as Lot[],
    counts: { expected: 1, received: 0, quarantined: 0, released: 0, consumed: 0, scrapped: 0 } as PoGroup["counts"],
    qty: 1,
    lastAt: null,
  });
  function Panel({ po }: { po: string }) {
    const zip = useZipPoIndex(true);
    return <PoPanel g={group(po)} parts={new Map<string, Part>()} onPick={vi.fn()} onClose={vi.fn()} onShowAll={vi.fn()} zip={zip} />;
  }

  it("shows my Zip PO's receipts and invoice status on its PO panel", async () => {
    boot();
    render(<Panel po="po-2002" />);
    const sec = await screen.findByRole("region", { name: "In Zip" });
    expect(sec.textContent).toContain("IR-1");
    expect(sec.textContent).toContain("Pending approval");
    within(sec).getByRole("link", { name: /Open in Zip/ });
  });

  it("adds nothing for a PO that isn't mine, or when Zip fails", async () => {
    boot();
    const { unmount } = render(<Panel po="PO-7777" />);
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/zip/me/purchase-orders")).toBe(true));
    expect(screen.queryByRole("region", { name: "In Zip" })).toBeNull();
    unmount();
    clearQueries();
    answers["/zip/me"] = new OsError("boom", 500);
    render(<Panel po="PO-2002" />);
    await waitFor(() => expect(fake.calls.filter((c) => c.path === "/zip/me").length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("region", { name: "In Zip" })).toBeNull();
  });
});
