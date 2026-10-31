// One broad test of T-13: the UI primitives (table, tabs, dialogs, fields) and the os.* no-code components
// over a minimal fake host on globalThis.__OMEGASTAR_HOST__ and a mocked spec fetcher.
import type { HostV1, OmegastarError } from "@exowatt/omegastar-sdk";
import { ConfirmDialog, DataTable, Drawer, Tabs, type Column } from "@exowatt/omegastar-ui";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layout } from "../layout/types";
import type { ApiSpec } from "../types";

// ---------- the API spec (CONTRACT §4.1's example) and a layout with one cfg page ----------

const SPEC: ApiSpec = {
  schema: "omegastar-api/1",
  slug: "purchase-requests",
  title: "Purchase requests",
  status: "live",
  collections: {
    requests: {
      title: "Purchase request",
      fields: {
        part_id: { type: "ref", to: "part", required: true, title: "Part" },
        qty: { type: "integer", min: 1, required: true },
        need_by: { type: "date" },
        status: { type: "enum", values: ["draft", "submitted", "approved"], default: "draft" },
        requester: { type: "person", default: "$actor" },
        notes: { type: "text", max: 20 },
      },
      filters: ["status"],
      search: ["notes"],
      title_field: "notes",
    },
  },
  endpoints: {
    "low-stock": { kind: "query", query: { from: "stock_level" }, params: { max_on_hand: { type: "number" } } },
  },
};

const getApi = vi.fn(async (slug: string) => {
  if (slug !== "purchase-requests") throw { status: 404, code: "not_found", message: "No such API" };
  return { spec: SPEC, revision: 1 };
});
vi.mock("../api", async (orig) => ({ ...(await orig<typeof import("../api")>()), getApi: (slug: string) => getApi(slug) }));

const PAGE_ID = "cfg:requests-table";
const LAYOUT = {
  schema: "omegastar-layout/1", revision: "r1", base: "test", global: [], spaces: [], warnings: [],
  pages: {
    [PAGE_ID]: {
      id: PAGE_ID, title: "Requests table", description: "Every request", source: "config", component: "os.page",
      sections: [
        { id: "intro", component: "os.markdown", props: { text: "Showing **{{params.status}}** <b>raw</b>" } },
        { id: "hidden", component: "os.markdown", hidden: true, props: { text: "never shown" } },
        {
          id: "views", component: "os.tabs", title: "Views",
          children: [
            { id: "stats", title: "Numbers", component: "os.grid", props: { columns: 2 }, children: [
              { id: "n", component: "os.stat", props: { api: "purchase-requests", collection: "requests", label: "Requests" } },
              { id: "low", component: "os.stat", props: { api: "purchase-requests", endpoint: "low-stock", field: "on_hand", agg: "sum", label: "On hand" } },
            ] },
            { id: "list", title: "List", component: "os.list", props: { api: "purchase-requests", collection: "requests", titleField: "notes", groupBy: "status" } },
          ],
        },
      ],
    },
  },
} as unknown as Layout;

vi.mock("../layout/hooks", async (orig) => {
  const real = await orig<typeof import("../layout/hooks")>();
  return { ...real, useLayout: () => LAYOUT, usePageNode: (kind: string) => LAYOUT.pages[kind] ?? null };
});

// ---------- a minimal fake host: one in-memory collection, one query endpoint, a mirror and /search ----------

type Rec = Record<string, unknown> & { id: string };
const db = { rows: [] as Rec[], failList: false, version: 0, listeners: new Set<() => void>() };
const bump = () => (db.version++, db.listeners.forEach((l) => l()));
const calls = { requests: [] as { method: string; path: string; body?: unknown }[], open: vi.fn(), toast: vi.fn(), queries: [] as unknown[] };
const err = (status: number, code: string, message: string, hint?: string): OmegastarError => ({ status, code, message, hint });

function seed(n: number) {
  db.rows = Array.from({ length: n }, (_, i) => ({ id: `r${String(n - i).padStart(2, "0")}`, part_id: "p1", qty: i + 1, status: i % 2 ? "submitted" : "draft", notes: `note ${n - i}`, created_at: "2026-10-30T00:00:00Z" }));
  bump();
}

function listRows(query: Record<string, string | number> = {}): Rec[] {
  return db.rows.filter((r) => (!query.status || r.status === query.status) && (!query.q || String(r.notes).includes(String(query.q))));
}

async function apiRequest<T>(_slug: string, method: string, path: string, body?: unknown): Promise<T> {
  calls.requests.push({ method, path, body });
  const [, id] = path.split("/");
  if (method === "POST") {
    const b = body as Record<string, unknown>;
    if (b.notes === "bad") throw err(400, "invalid_input", "Invalid input", "notes: not allowed here");
    const row = { id: `r${db.rows.length + 50}`, ...b };
    db.rows = [row, ...db.rows];
    bump();
    return row as T;
  }
  if (method === "DELETE") return (db.rows = db.rows.filter((r) => r.id !== id), bump(), undefined as T);
  if (method === "PATCH") return (db.rows = db.rows.map((r) => (r.id === id ? { ...r, ...(body as object) } : r)), bump(), db.rows.find((r) => r.id === id) as T);
  return { items: listRows(), next_cursor: null } as T;
}

function useVersion() {
  return useSyncExternalStore((l) => (db.listeners.add(l), () => db.listeners.delete(l)), () => db.version);
}

function useCollection<T>(_slug: string, _c: string, query?: Record<string, string | number>) {
  const v = useVersion();
  const [pages, setPages] = useState(1);
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(query ?? {});
  useEffect(() => void (calls.queries.push(JSON.parse(key)), setPages(1)), [key]);
  return useMemo(() => {
    const limit = Number(query?.limit ?? 25);
    const all = listRows(query);
    const error = db.failList ? err(500, "unavailable", "Server down") : null;
    return { items: (error ? [] : all.slice(0, pages * limit)) as T[], loading: false, error, more: !error && all.length > pages * limit, next: () => setPages((p) => p + 1), refresh: () => setTick((t) => t + 1) };
  }, [key, pages, v, tick]);
}

function useEndpoint<T>(_slug: string, _name: string, params?: Record<string, unknown>) {
  const data = useMemo(() => ({ items: [{ part_number: "P-1", on_hand: 2 }, { part_number: "P-2", on_hand: 3 }], next_offset: null, params }), [params]);
  return { data: data as T, loading: false, error: null, refresh: () => undefined };
}

const host: HostV1 = {
  v: 1,
  appVersion: "0.5.0",
  sdkVersion: "1.0.0",
  useActor: () => ({ personId: "me-1", email: "me@exowatt.com", name: "Me", roles: [], admin: false }),
  apiRequest,
  apiCall: async () => ({}) as never,
  useCollection,
  useRecord: <T,>(_s: string, _c: string, id: string | null) => {
    useVersion();
    return { record: (db.rows.find((r) => r.id === id) ?? null) as T | null, loading: false, error: null, refresh: () => undefined };
  },
  useEndpoint,
  useTable: <T,>(kind: string) => (kind === "people" ? [{ id: "me-1", name: "Me", email: "me@exowatt.com" }, { id: "p-2", name: "Ana", email: "ana@exowatt.com" }] : []) as unknown as readonly T[],
  useRow: () => null,
  useCoreQuery: () => ({ data: null, loading: false, error: null, refresh: () => undefined }),
  coreRequest: async <T,>(_m: string, path: string) => {
    calls.requests.push({ method: "GET", path });
    return { items: [{ kind: "part", id: "p1", code: "P-1", title: "Bolt" }, { kind: "part", id: "p2", code: "P-2", title: "Nut" }], next_cursor: null } as T;
  },
  coreUpload: async () => ({}) as never,
  coreBlob: async () => new Blob([]),
  useNavigate: () => ({ open: calls.open, openRecord: vi.fn(), openPluginPage: vi.fn() }),
  usePluginSettings: <T,>() => ({}) as T,
  usePluginStorage: () => ({ get: () => null, set: () => undefined, remove: () => undefined }),
  useTheme: () => ({ theme: "light" }),
  toast: calls.toast,
};

beforeEach(async () => {
  globalThis.__OMEGASTAR_HOST__ = host;
  db.failList = false;
  calls.requests = [];
  calls.queries = [];
  calls.open.mockClear();
  calls.toast.mockClear();
  (await import("./spec")).forgetSpecs();
  seed(3);
});
afterEach(() => {
  cleanup();
  globalThis.__OMEGASTAR_HOST__ = undefined;
});

const section = (component: string, props: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  node: { id: "s", component, props, ...extra },
  page: PAGE_ID,
  params: { status: "draft" },
});

// ---------- primitives ----------

describe("primitives", () => {
  type R = { id: string; name: string; qty: number };
  const ROWS: R[] = [{ id: "a", name: "Bolt", qty: 3 }, { id: "b", name: "nut", qty: 10 }, { id: "c", name: "Axle", qty: 1 }];
  const COLS: Column<R>[] = [{ id: "name", title: "Name", value: (r) => r.name }, { id: "qty", title: "Qty", value: (r) => r.qty }];
  const names = () => [...document.querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td:not(.osui-td-check)")?.textContent);

  it("DataTable sorts by header (asc → desc → none), keyboard-drives rows, selects, and shows empty/error/loading", () => {
    const open = vi.fn();
    const Harness = (p: { rows: R[]; loading?: boolean; error?: string; onRetry?(): void }) => {
      const [sel, setSel] = useState<Set<string>>(new Set());
      return <DataTable label="Parts" columns={COLS} rows={p.rows} rowKey={(r) => r.id} rowLabel={(r) => r.name} onRowClick={open} selected={sel} onSelectedChange={setSel} loading={p.loading} error={p.error} onRetry={p.onRetry} empty="No parts" />;
    };
    const { rerender } = render(<Harness rows={ROWS} />);
    expect(screen.getByRole("table", { name: "Parts" })).toBeTruthy();
    const qty = screen.getByRole("button", { name: "Qty" });
    fireEvent.click(qty);
    expect(names()).toEqual(["Axle", "Bolt", "nut"]);
    expect(qty.closest("th")!.getAttribute("aria-sort")).toBe("ascending");
    fireEvent.click(qty);
    expect(names()).toEqual(["nut", "Bolt", "Axle"]);
    fireEvent.click(qty);
    expect(qty.closest("th")!.hasAttribute("aria-sort")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(names()).toEqual(["Axle", "Bolt", "nut"]);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: "End" });
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(rows[2], { key: "Enter" });
    expect(open).toHaveBeenCalledWith(ROWS[1]);
    fireEvent.keyDown(rows[2], { key: " " });
    expect((screen.getByRole("checkbox", { name: "Select nut" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    expect(screen.getAllByRole("checkbox").every((c) => (c as HTMLInputElement).checked)).toBe(true);

    rerender(<Harness rows={[]} />);
    expect(screen.getByRole("status").textContent).toBe("No parts");
    rerender(<Harness rows={[]} loading />);
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    const retry = vi.fn();
    rerender(<Harness rows={ROWS} error="Couldn't load parts" onRetry={retry} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Couldn't load parts");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("Tabs: arrows / Home / End select and focus, the panel is labelled by its tab, disabled tabs are skipped", () => {
    render(
      <Tabs label="Views" tabs={[{ id: "a", label: "First" }, { id: "b", label: "Second", disabled: true }, { id: "c", label: "Third" }]}>
        {(id) => <p>panel {id}</p>}
      </Tabs>,
    );
    const [first, , third] = screen.getAllByRole("tab");
    expect(first.getAttribute("aria-selected")).toBe("true");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(third);
    expect(third.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: "Third" }).textContent).toBe("panel c");
    fireEvent.keyDown(third, { key: "ArrowRight" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: "Home" });
    expect(screen.getByRole("tabpanel").textContent).toBe("panel a");
    expect(screen.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([0, -1, -1]);
  });

  it("Drawer and ConfirmDialog trap focus, close on Escape and give focus back", async () => {
    const Harness = () => {
      const [open, setOpen] = useState(false);
      const [ask, setAsk] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          <Drawer open={open} title="Details" onClose={() => setOpen(false)} footer={<button onClick={() => setAsk(true)}>Remove</button>}>
            <input aria-label="Name" />
          </Drawer>
          <ConfirmDialog open={ask} title="Remove it?" message="Gone for good." tone="danger" confirmLabel="Remove" onConfirm={() => setAsk(false)} onCancel={() => setAsk(false)} />
        </>
      );
    };
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    const drawer = screen.getByRole("dialog", { name: "Details" });
    expect(drawer.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(within(drawer).getByRole("button", { name: "Close" }));
    const remove = within(drawer).getByRole("button", { name: "Remove" });
    remove.focus();
    fireEvent.keyDown(remove, { key: "Tab" });
    expect(document.activeElement).toBe(within(drawer).getByRole("button", { name: "Close" }));
    fireEvent.click(remove);
    const confirm = screen.getByRole("alertdialog", { name: "Remove it?" });
    expect(document.activeElement?.textContent).toBe("Cancel");
    fireEvent.keyDown(confirm, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Details" })).toBeTruthy();
    // Focus that fell to <body> (a control disabled while pending) still closes the topmost modal.
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

// ---------- no-code components ----------

describe("no-code components", () => {
  it("registers every os.* component with a kind, title and props hint", async () => {
    const { NOCODE_REFS } = await import("./index");
    const { getComponent } = await import("../registry");
    await import("../pageHost");
    expect(NOCODE_REFS).toEqual(["os.page", "os.table", "os.form", "os.record", "os.stat", "os.list", "os.markdown", "os.tabs", "os.grid", "os.links"]);
    for (const ref of NOCODE_REFS) {
      const e = getComponent(ref)!;
      expect(e && e.title && e.propsHint && e.kind).toBeTruthy();
    }
    expect(getComponent("os.table")!.propsHint!.api.required).toBe(true);
  });

  it("templates, markdown without raw HTML, and links only to pages or Exowatt apps", async () => {
    const { fill } = await import("./template");
    expect(fill("{{params.status}}/{{record.kind}}:{{record.id}}{{params.nope}}", { params: { status: "draft" }, record: { kind: "part", id: "p1" } })).toBe("draft/part:p1");
    const { OsMarkdown, OsLinks, allowedUrl } = await import("./Text");
    const { container } = render(<OsMarkdown {...section("os.markdown", { text: "# Hi {{params.status}}\n\n<script>alert(1)</script>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[x](javascript:alert(1))" })} />);
    expect(container.querySelector("h1")!.textContent).toBe("Hi draft");
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>");
    expect(container.querySelector("table td")!.textContent).toBe("1");
    expect(container.querySelector("a")!.getAttribute("href")).toBe("");
    expect([allowedUrl("https://gate.apps.exowatt.com/x"), allowedUrl("https://exowatt.zip.com/home"), allowedUrl("http://gate.apps.exowatt.com"), allowedUrl("https://evil.com/?.exowatt.com"), allowedUrl("javascript:alert(1)")]).toEqual([true, true, false, false, false]);
    const links = [{ title: "Orders", page: "procurement.orders", params: { status: "{{params.status}}" } }, { title: "Gate", url: "https://gate.apps.exowatt.com/" }, { title: "Evil", url: "https://evil.example.com/" }];
    render(<OsLinks {...section("os.links", { links })} />);
    expect(screen.queryByText("Evil")).toBeNull();
    expect(screen.getByRole("link", { name: /Gate/ }).getAttribute("href")).toBe("https://gate.apps.exowatt.com/");
    fireEvent.click(screen.getByRole("button", { name: "Orders" }));
    expect(calls.open).toHaveBeenCalledWith({ kind: "procurement.orders", params: { status: "draft" } });
  });

  it("os.form validates from the field schema, picks a ref, applies defaults, and maps server hints to fields", async () => {
    const { OsForm } = await import("./FormSection");
    render(<OsForm {...section("os.form", { api: "purchase-requests", collection: "requests", then: { page: "cfg:requests-table" } })} />);
    const qty = (await screen.findByLabelText(/Qty/)) as HTMLInputElement;
    expect((screen.getByLabelText(/Status/) as HTMLSelectElement).value).toBe("draft");
    expect((screen.getByRole("combobox", { name: /Requester/ }) as HTMLInputElement).value).toBe("Me");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(qty.getAttribute("aria-invalid")).toBe("true"));
    const part = screen.getByRole("combobox", { name: /Part/ });
    expect(part.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(part.getAttribute("aria-describedby")!)!.textContent).toBe("Required");
    await waitFor(() => expect(document.activeElement).toBe(part));

    fireEvent.change(qty, { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "x".repeat(21) } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(document.getElementById(qty.getAttribute("aria-describedby")!)!.textContent).toBe("At least 1"));
    expect(screen.getByText("At most 20 characters")).toBeTruthy();
    expect(calls.requests.filter((r) => r.method === "POST")).toHaveLength(0);

    fireEvent.change(part, { target: { value: "bo" } });
    const option = await screen.findByRole("option", { name: /Bolt/ });
    expect(calls.requests.some((r) => r.path === "/search?q=bo&kinds=part&limit=20")).toBe(true);
    fireEvent.keyDown(part, { key: "ArrowDown" });
    expect(part.getAttribute("aria-activedescendant")).toBe(option.id);
    fireEvent.keyDown(part, { key: "Enter" });
    expect((part as HTMLInputElement).value).toBe("Bolt");
    fireEvent.change(qty, { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.getByLabelText(/Notes/).getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByText("not allowed here")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "need 4" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls.open).toHaveBeenCalledWith({ kind: "cfg:requests-table", params: undefined }));
    const posted = calls.requests.filter((r) => r.method === "POST").at(-1)!;
    expect(posted.body).toEqual({ part_id: "p1", qty: 4, status: "draft", requester: "me-1", notes: "need 4" });
    expect(calls.toast).toHaveBeenCalledWith("Created requests", { tone: "good" });
  });

  // The longest walk in the suite (~25 awaited UI steps): the default 5 s flaked once under a loaded full run.
  it("os.table pages, filters, searches, shows empty/error, and views / creates / edits / deletes in a drawer", { timeout: 20_000 }, async () => {
    seed(5);
    const { OsTable } = await import("./Table");
    const props = { api: "purchase-requests", collection: "requests", columns: [{ field: "notes" }, { field: "qty", format: "number" }, { field: "status" }], filters: ["status"], search: true, create: true, edit: true, delete: true, pageSize: 2 };
    const { unmount } = render(<OsTable {...section("os.table", props)} />);
    const table = await screen.findByRole("table", { name: "Purchase request" });
    const bodyRows = () => within(table).getAllByRole("row").slice(1);
    expect(bodyRows()).toHaveLength(2);
    // The fake records the query in a passive effect, which can land after the rows on a loaded runner.
    await waitFor(() => expect(calls.queries.at(-1)).toEqual({ limit: 2 }));
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(bodyRows()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(bodyRows()).toHaveLength(5);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();

    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "submitted" } });
    await waitFor(() => expect(calls.queries.at(-1)).toEqual({ limit: 2, status: "submitted" }));
    expect(bodyRows().every((r) => r.textContent!.includes("Submitted"))).toBe(true);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search purchase request" }), { target: { value: "zzz" } });
    await waitFor(() => expect(calls.queries.at(-1)).toEqual({ limit: 2, status: "submitted", q: "zzz" }));
    expect(within(table).getByText("No purchase request yet")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "" } });
    await waitFor(() => expect(bodyRows()).toHaveLength(2));

    fireEvent.click(bodyRows()[0]);
    let drawer = screen.getByRole("dialog", { name: "note 5" });
    expect(within(drawer).getByText("Qty").nextSibling!.textContent).toBe("1");
    fireEvent.click(within(drawer).getByRole("button", { name: "Edit" }));
    drawer = await screen.findByRole("dialog", { name: "Edit note 5" });
    fireEvent.change(await within(drawer).findByLabelText(/Qty/), { target: { value: "9" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "note 5" });
    expect(calls.requests.find((r) => r.method === "PATCH")).toEqual({ method: "PATCH", path: "requests/r05", body: { qty: 9 } });
    expect(within(table).getAllByRole("row")[1].textContent).toContain("9");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(db.rows.some((r) => r.id === "r05")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "New purchase request" }));
    const create = await screen.findByRole("dialog", { name: "New purchase request" });
    expect(await within(create).findByLabelText(/Qty/)).toBeTruthy();
    fireEvent.keyDown(create, { key: "Escape" });
    unmount();

    db.failList = true;
    render(<OsTable {...section("os.table", props)} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Retry/);
    db.failList = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("os.table over a query endpoint, and an unknown API is an error line", async () => {
    const { OsTable } = await import("./Table");
    render(<OsTable {...section("os.table", { api: "purchase-requests", endpoint: "low-stock", params: { max_on_hand: 5 } })} />);
    expect(await screen.findByRole("button", { name: "Part number" })).toBeTruthy();
    expect(screen.getByText("P-2")).toBeTruthy();
    cleanup();
    render(<OsTable {...section("os.table", { api: "nope", collection: "x" })} />);
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
  });

  it("a cfg: page renders through os.page: header, visible sections in order, templates, tabs, grid, stat and list", async () => {
    const { PlatformPageHost } = await import("../pageHost");
    const tab = { id: "t1", page: { kind: PAGE_ID, params: { status: "approved" } }, title: "", parent: null, createdAt: "", lastSeen: "" };
    render(
      <Suspense fallback={<p>loading page</p>}>
        <PlatformPageHost tab={tab} space={{ id: "procurement" } as never} setParams={vi.fn()} setTitle={vi.fn()} open={vi.fn()} visible onClose={vi.fn()} />
      </Suspense>,
    );
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Requests table");
    const intro = await screen.findByText("approved");
    expect(intro.tagName).toBe("STRONG");
    expect(intro.parentElement!.textContent).toContain("<b>raw</b>");
    expect(screen.queryByText("never shown")).toBeNull();
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Numbers", "List"]);
    expect(await screen.findByLabelText("Requests")).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText("On hand").textContent).toContain("5"));
    act(() => fireEvent.click(tabs[1]));
    expect(await screen.findByRole("heading", { name: "Draft", level: 3 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Submitted", level: 3 })).toBeTruthy();
    expect(screen.getByText("note 3")).toBeTruthy();
  });
});
