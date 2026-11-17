import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearQueries, mirror, OsError, setDataBackend } from "../../omega/data";
import { fakeData, signedInStatus, type FakeData } from "../../omega/data/fake";
import type { PageProps } from "../types";
import { toolByName } from "../tools";
import type { ToolContext } from "../toolTypes";
import { parseMatches, parsePage, parseRequest, parseRequestDetail, parseSummary, zipLink, zipMode, zipProblem } from "./api";
import { summary, zipAnswers, po1 } from "./fixtures";
import { ZipGlanceLine } from "./integrations";
import MyZipPage, { parseSel, READ_ONLY_NOTE } from "./MyZipPage";
import { typeWord } from "./words";
import { fmtAmount, invoiceWord, receivedWord, relationWord } from "./words";

let fake: FakeData;
let answers: Record<string, unknown>;

function boot() {
  fake = fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: {} } });
  fake.onQuery = (path) => {
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a ?? null;
  };
  setDataBackend(fake);
}

const baseProps = (params: Record<string, string> = {}): PageProps => ({
  tab: { id: "t-z", page: { kind: "procurement.zip", params }, title: "My Zip", parent: null, createdAt: "", lastSeen: "" },
  space: { id: "procurement", name: "Procurement", icon: "package", color: "amber", lifecycle: "01", pinned: [], tabs: [], activeTab: null, split: null, bookmarks: [] },
  setParams: vi.fn(),
  setTitle: vi.fn(),
  open: vi.fn(),
  visible: true,
} as unknown as PageProps);

/** The page with its tab params kept in state, as the shell does. */
function Host({ initial = {}, open = vi.fn() }: { initial?: Record<string, string>; open?: PageProps["open"] }) {
  const [params, setParams] = useState(initial);
  return <MyZipPage {...baseProps(params)} open={open} setParams={(p) => setParams((x) => ({ ...x, ...p }))} />;
}

beforeEach(() => {
  mirror.dispose();
  clearQueries();
  answers = zipAnswers();
});
afterEach(() => {
  cleanup();
  mirror.dispose();
  setDataBackend(null);
});

describe("zip api", () => {
  it("parses a summary, and refuses what isn't one", () => {
    expect(parseSummary(null)).toBeNull();
    expect(parseSummary("<html>")).toBeNull();
    const s = parseSummary({ status: "ok", counts: { approvals_waiting: "2" } })!;
    expect(s).toMatchObject({ enabled: true, status: "ok", zip_user: null, syncing: false, zip_web_url: "https://exowatt.zip.com/requests" });
    expect(s.counts).toEqual({ requests: 0, open_requests: 0, approvals_waiting: 2, purchase_orders: 0, receipts: 0 });
    expect(parseSummary({ status: "weird", enabled: true })!.status).toBe("error");
    expect(parseSummary(summary({ zip_web_url: "javascript:alert(1)" }))!.zip_web_url).toBe("https://exowatt.zip.com/requests");
  });

  it("parses pages, records and details with safe defaults", () => {
    expect(parsePage([{ id: "x" }], parseRequest).items[0]).toMatchObject({ id: "x", kind: "request", relation: [], line_items: [], state: "open" });
    expect(parsePage({ items: "no", next_cursor: 5 }, parseRequest)).toEqual({ items: [], next_cursor: "5" });
    const d = parseRequestDetail({ id: "r", approvals: [{ state: "approved" }], comments: [{ text: "hi" }] });
    expect(d.approvals[0]).toMatchObject({ name: "Approval", state: "approved" });
    expect(d.comments[0]).toEqual({ author: "Someone", text: "hi", created_at: null });
    expect(d.purchase_orders).toEqual([]);
    const m = parseMatches([po1(), { kind: "request", id: "r", state: "approved" }]);
    expect(m.map((r) => r.kind)).toEqual(["purchase_order", "request"]);
    expect((m[0] as { received_pct?: number }).received_pct).toBe(60);
  });

  it("reads failures and summaries as modes", () => {
    expect(zipProblem(new OsError("x", 403, "requires_person"))).toBe("requires_person");
    expect(zipProblem(new OsError("x", 503, "integration_not_configured"))).toBe("not_configured");
    expect(zipProblem(new OsError("x", 404, "zip_user_not_found"))).toBe("no_zip_user");
    expect(zipProblem(new OsError("x", 404, "not_found"))).toBe("unavailable");
    expect(zipProblem(new OsError("x", 500, "internal"))).toBe("error");
    expect(zipMode(parseSummary(summary({ enabled: false })), null)).toBe("not_configured");
    expect(zipMode(null, null)).toBe("loading");
  });

  it("links into Zip and words amounts and states", () => {
    expect(zipLink({ kind: "purchase_order", zip_id: "a b", zip_url: "" })).toBe("https://exowatt.zip.com/purchase-order-detail/a%20b");
    expect(zipLink({ kind: "request", zip_id: "r1", zip_url: "" })).toBe("https://exowatt.zip.com/request/r1/overview");
    expect(zipLink({ kind: "approval", zip_id: "ap", zip_url: "", request: { zip_id: "rq" } })).toBe("https://exowatt.zip.com/request/rq/overview");
    expect(fmtAmount("1250", "USD")).toBe("$1,250.00");
    expect(fmtAmount("10", "EUR")).toBe("€10.00");
    expect(fmtAmount(null, "USD")).toBe("");
    expect(receivedWord({ received_pct: 60 })).toBe("60 % received");
    expect(receivedWord({ received_pct: null })).toBe("");
    expect(relationWord({ relation: ["creator"], requester: { name: "Bo", email: null } })).toBe("You created it for Bo");
    expect(invoiceWord({ invoices: [] })).toBe("");
    expect(parseSel("po:abc")).toEqual({ kind: "po", id: "abc" });
    expect(parseSel("zz:abc")).toBeNull();
  });
});

describe("procurement.zip (My Zip)", () => {
  it("shows the summary, what waits on me, my requests and my POs", async () => {
    boot();
    render(<MyZipPage {...baseProps()} />);
    await screen.findByText("Bolts for Bo");
    screen.getByRole("heading", { level: 1, name: "My Zip" });
    const strip = screen.getByRole("group", { name: "Zip summary" });
    expect(strip.textContent).toContain("Ada Lovelace");
    expect(strip.textContent).toContain("2 waiting on you");
    expect(strip.textContent).toContain("1 open request");
    screen.getByText(READ_ONLY_NOTE);

    const approvals = screen.getByRole("list", { name: "Waiting on you" });
    expect(within(approvals).getAllByRole("button").map((b) => b.textContent)).toEqual([
      expect.stringContaining("Laptop"),
      expect.stringContaining("Monitors"),
    ]);
    within(approvals).getByText("Assigned to you");
    within(approvals).getByText("Via Finance");

    const requests = screen.getByRole("list", { name: "My requests" });
    const first = within(requests).getAllByRole("button")[0];
    for (const t of ["REQ-101", "Lens order", "Optics Co", "$1,250.00", "Awaiting approval", "You requested"]) expect(first.textContent).toContain(t);
    within(requests).getByText("You created it for Bo Smith");

    const pos = screen.getByRole("list", { name: "Purchase orders" });
    const po = within(pos).getByRole("button");
    for (const t of ["PO-555", "Optics Co", "60 % received", "Pending approval", "1 receipt", "Partly received"]) expect(po.textContent).toContain(t);
    // state is a dot and a colored word, never a pill
    expect(po.querySelector(".zp-st")?.getAttribute("data-tone")).toBe("info");
    expect(document.querySelector(".pill.ok, .pill.warn, .pill.bad, .pill.info, .f-error")).toBeNull();
  });

  it("offers no write actions: only Sync now, Retry-style reads and Open in Zip links", async () => {
    boot();
    render(<Host initial={{ sel: "rq:r-1" }} />);
    await screen.findByText("Looks fine to me");
    const names = screen.getAllByRole("button").map((b) => (b.textContent ?? "") + (b.getAttribute("aria-label") ?? ""));
    for (const n of names) expect(n.trim()).not.toMatch(/^(approve|reject|add comment|comment|cancel|submit|delete|edit)/i);
    for (const a of screen.getAllByRole("link", { name: /open in zip|open zip/i })) expect(a.getAttribute("href")).toMatch(/^https:\/\/exowatt\.zip\.com\//);
  });

  it("opens a request's detail: approval chain, comments, lines, its PO, Open in Zip", async () => {
    boot();
    const open = vi.fn();
    render(<Host initial={{ sel: "rq:r-1" }} open={open} />);
    const pane = await screen.findByRole("complementary", { name: "Zip request" });
    await within(pane).findByText("Looks fine to me");
    const chain = within(pane).getByRole("region", { name: "Approval chain" });
    expect(chain.textContent).toContain("Manager");
    expect(chain.textContent).toContain("queue Finance");
    within(pane).getByText("Lens 50mm");
    expect(within(pane).getByRole("link", { name: /Open in Zip/ }).getAttribute("href")).toBe("https://exowatt.zip.com/request/z-r-1/overview");
    // the linked PO is mine: it opens here
    fireEvent.click(within(within(pane).getByRole("region", { name: "Purchase orders" })).getByRole("button", { name: "PO-555" }));
    const poPane = await screen.findByRole("complementary", { name: "Zip purchase order" });
    within(poPane).getByText("IR-1");
    within(poPane).getByText("INV-9");
    expect(within(poPane).getByRole("link", { name: /Open in Zip/ }).getAttribute("href")).toBe("https://exowatt.zip.com/purchase-order-detail/zp-555");
    // and it's linked to an Omega Star PO
    fireEvent.click(within(poPane).getByRole("button", { name: "PO-000003-K" }));
    expect(open).toHaveBeenCalledWith({ kind: "procurement.orders", params: { selected: "po-3" } });
  });

  it("shows an approval waiting through a queue, with the queue's name", async () => {
    boot();
    render(<Host />);
    fireEvent.click(await screen.findByRole("button", { name: /Monitors/ }));
    const pane = await screen.findByRole("complementary", { name: "Waiting on your approval" });
    within(pane).getByText("Via Finance");
    expect(within(pane).getByRole("link", { name: /Open in Zip/ }).getAttribute("href")).toBe("https://exowatt.zip.com/request/z-a-2/overview");
  });

  it.each([
    ["no Zip account", () => summary({ status: "no_zip_user", zip_user: null }), "You don't have a Zip account; ask procurement."],
    ["not configured", () => new OsError("Zip isn't set up", 503, "integration_not_configured"), "Zip isn't connected to Omega Star yet."],
    ["a service key", () => new OsError("needs a person", 403, "requires_person"), "sign in as yourself"],
    ["an older server", () => new OsError("no route", 404, "not_found"), "isn't available on this Omega Star server yet"],
  ])("says so for %s", async (_name, answer, words) => {
    answers["/zip/me"] = answer();
    boot();
    render(<MyZipPage {...baseProps()} />);
    expect((await screen.findByText(new RegExp(words.replace(/[.?]/g, "\\$&")))).textContent).toContain(words);
    expect(fake.calls.some((c) => c.path === "/zip/me/requests")).toBe(false);
  });

  it("a failed read says so with Retry", async () => {
    answers["/zip/me"] = new OsError("boom", 500, "internal");
    boot();
    render(<MyZipPage {...baseProps()} />);
    const alert = await screen.findByRole("alert");
    within(alert).getByRole("button", { name: "Retry" });
  });

  it("an empty account says so in each list", async () => {
    answers["/zip/me"] = summary({ status: "never_synced", synced_at: null, counts: { requests: 0, open_requests: 0, approvals_waiting: 0, purchase_orders: 0, receipts: 0 } });
    answers["/zip/me/requests"] = { items: [], next_cursor: null };
    answers["/zip/me/approvals"] = { items: [], next_cursor: null };
    answers["/zip/me/purchase-orders"] = { items: [], next_cursor: null };
    boot();
    render(<MyZipPage {...baseProps()} />);
    await screen.findByText("Nothing waiting on your approval.");
    screen.getByText("No Zip requests of yours yet.");
    screen.getByText("No Zip purchase orders of yours yet.");
    screen.getByText("Not synced yet");
  });

  it("Sync now shows progress only while the request is in flight", async () => {
    boot();
    let finish: (v: unknown) => void = () => {};
    fake.onWrite = () => new Promise((r) => (finish = r));
    render(<MyZipPage {...baseProps()} />);
    await screen.findByText("Bolts for Bo");
    expect(document.querySelector(".zp-spin")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    const busy = await screen.findByRole("button", { name: "Syncing…" });
    expect(busy).toHaveProperty("disabled", true);
    expect(document.querySelector(".zp-spin")).not.toBeNull();
    await act(async () => finish(summary({ synced_at: "2026-11-17T18:00:00Z" })));
    await screen.findByRole("button", { name: "Sync now" });
    expect(document.querySelector(".zp-spin")).toBeNull();
    expect(fake.calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual(["/zip/me/sync"]);
  });
});

describe("Home's Zip line", () => {
  it("counts what waits on me and opens My Zip", async () => {
    boot();
    const onOpen = vi.fn();
    render(<ZipGlanceLine enabled onOpen={onOpen} />);
    const line = await screen.findByRole("status");
    expect(line.textContent).toContain("Zip:");
    expect(line.textContent).toContain("2 approvals waiting on you");
    expect(line.textContent).toContain("1 open request");
    fireEvent.click(within(line).getByRole("button", { name: /Open My Zip/ }));
    expect(onOpen).toHaveBeenCalled();
  });

  it.each([
    ["the API fails", () => new OsError("boom", 500)],
    ["there's no Zip account", () => summary({ status: "no_zip_user" })],
    ["nothing waits", () => summary({ counts: { requests: 3, open_requests: 0, approvals_waiting: 0, purchase_orders: 0, receipts: 0 } })],
    ["an older server", () => null],
  ])("shows nothing when %s", async (_n, answer) => {
    answers["/zip/me"] = answer();
    boot();
    const { container } = render(<ZipGlanceLine enabled onOpen={vi.fn()} />);
    await waitFor(() => expect(fake.calls.some((c) => c.path === "/zip/me")).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
  });
});

describe("zip page tools", () => {
  const ctx = { session: async () => ({ spaces: [], tabsById: {}, activeSpace: "x" }), findTab: async () => null } as unknown as ToolContext;
  it("check their arguments and only read, except sync and open", async () => {
    boot();
    await expect(toolByName("zip_open")!.run({ kind: "invoice", id: "x" }, ctx)).rejects.toThrow(/kind must be one of/);
    await expect(toolByName("zip_open")!.run({ kind: "request" }, ctx)).rejects.toThrow(/together/);
    await expect(toolByName("zip_requests")!.run({ limit: 0 }, ctx)).rejects.toThrow(/limit/);
    await expect(toolByName("zip_request")!.run({}, ctx)).rejects.toThrow(/id is required/);
    expect(await toolByName("zip_requests")!.run({ state: "pending" }, ctx)).toMatchObject({ items: [{ number: "REQ-101" }, { number: "REQ-102" }] });
    expect(fake.calls.at(-1)).toMatchObject({ path: "/zip/me/requests", query: { state: "pending" } });
    answers["/zip/me"] = new OsError("nope", 403, "requires_person");
    await expect(toolByName("zip_summary")!.run({}, ctx)).rejects.toThrow(/needs a person/);
    for (const n of ["zip_summary", "zip_requests", "zip_request", "zip_approvals", "zip_purchase_orders", "zip_purchase_order", "zip_matches"]) expect(toolByName(n)!.acts, n).toBe(false);
    for (const n of ["zip_sync", "zip_open"]) expect(toolByName(n)!.acts, n).toBe(true);
  });
});

describe("typeWord", () => {
  it("turns Zip's enum codes into words and leaves other text alone", () => {
    expect([typeWord("PURCHASE_REQUEST"), typeWord("Software renewal"), typeWord(null)]).toEqual(["Purchase request", "Software renewal", ""]);
  });
});
