// The SDK's hooks against the fake host, the way a plugin's own tests use them: paging, refresh after
// writes, the one error shape, endpoints, and the host-only surface (settings, storage, theme, navigation).
import { act, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiClient,
  coreBlob,
  coreUpload,
  getHost,
  inlineBlobType,
  MAX_UPLOAD_BYTES,
  OmegastarRequestError,
  toast,
  useApi,
  useBlobUrl,
  useCollection,
  useEndpoint,
  useMutation,
  useNavigate,
  usePluginSettings,
  usePluginStorage,
  useRecord,
  useRow,
  useTable,
  useTheme,
  type ApiCollectionShape,
  type BatchOp,
  type ApiEndpointShape,
} from "../src/index";
import { createFakeHost, renderWithHost, type FakeHost, type RenderedWithHost } from "../src/testing";

interface Request {
  part_id: string;
  qty: number;
  status: string;
  notes?: string;
}
interface Api {
  requests: ApiCollectionShape<Request, Request, Partial<Request>>;
  "low-stock": ApiEndpointShape<{ max_on_hand?: number }, Record<string, never>, { items: { part_number: string }[]; next_offset: number | null }>;
  "create-po": ApiEndpointShape<Record<string, never>, { vendor: string }, { po_id: string }>;
}

const SLUG = "purchase-requests";
const seed = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `0190000${i}-0000-7000-8000-000000000000`, part_id: `p${i}`, qty: i + 1, status: i % 2 ? "submitted" : "draft", notes: `bolt ${i}` }));

let r: RenderedWithHost<FakeHost> | null = null;
afterEach(() => {
  r?.unmount();
  r = null;
});

const text = (sel: string) => r!.container.querySelector(sel)?.textContent ?? "";
const click = async (label: string) => {
  const b = [...r!.container.querySelectorAll("button")].find((x) => x.textContent === label)!;
  await act(async () => b.click());
  await r!.flush();
};

function List({ query }: { query: Record<string, string | number> }) {
  const c = useCollection<Request & { id: string }>(SLUG, "requests", query);
  return (
    <div>
      <ol id="rows">{c.items.map((x) => <li key={x.id}>{x.part_id}</li>)}</ol>
      <span id="state">{c.loading ? "loading" : c.more ? "more" : "end"}</span>
      <button onClick={c.next}>Next</button>
    </div>
  );
}

describe("config API hooks", () => {
  it("pages a collection newest first and follows filters and search", async () => {
    r = renderWithHost(<List query={{ limit: 2 }} />, createFakeHost({ apis: { [SLUG]: { requests: seed(5) } } }));
    expect(text("#state")).toBe("loading");
    await r.flush();
    expect(text("#rows")).toBe("p4p3");
    expect(text("#state")).toBe("more");
    await click("Next");
    await click("Next");
    expect(text("#rows")).toBe("p4p3p2p1p0");
    expect(text("#state")).toBe("end");
    expect(r.host.calls.map((c) => c.path)).toEqual([
      `/api/v1/x/${SLUG}/requests?limit=2`,
      `/api/v1/x/${SLUG}/requests?limit=2&cursor=${encodeURIComponent(seed(5)[3].id)}`,
      `/api/v1/x/${SLUG}/requests?limit=2&cursor=${encodeURIComponent(seed(5)[1].id)}`,
    ]);
    r.rerender(<List query={{ status: "draft", q: "BOLT" }} />);
    await r.flush();
    expect(text("#rows")).toBe("p4p2p0");
  });

  it("refreshes a record and its list after a write, and on demand", async () => {
    function Detail() {
      const api = useApi<Api>(SLUG);
      const rec = useRecord<Request>(SLUG, "requests", seed(1)[0].id);
      const list = useCollection<Request>(SLUG, "requests");
      return (
        <div>
          <span id="qty">{rec.record?.qty ?? "-"}</span>
          <span id="count">{list.items.length}</span>
          <button onClick={() => void api.update("requests", seed(1)[0].id, { qty: 9, notes: null as unknown as string })}>Bump</button>
          <button onClick={() => void api.create("requests", { part_id: "p9", qty: 1, status: "draft" })}>Add</button>
          <button onClick={rec.refresh}>Reload</button>
        </div>
      );
    }
    r = renderWithHost(<Detail />, createFakeHost({ apis: { [SLUG]: { requests: seed(1) } } }));
    await r.flush();
    expect([text("#qty"), text("#count")]).toEqual(["1", "1"]);
    await click("Bump");
    expect(text("#qty")).toBe("9");
    expect(r.host.records(SLUG, "requests")[0]).not.toHaveProperty("notes");
    await click("Add");
    expect(text("#count")).toBe("2");
    const created = r.host.records(SLUG, "requests")[0];
    expect(created).toMatchObject({ part_id: "p9", created_by: { person_id: "0190b3c4-0000-7000-8000-000000000001", agent_id: null } });
    const before = r.host.calls.length;
    await click("Reload");
    expect(r.host.calls.slice(before).map((c) => c.method + " " + c.path)).toEqual([`GET /api/v1/x/${SLUG}/requests/${encodeURIComponent(seed(1)[0].id)}`]);
  });

  it("gives every failure one shape: plain OmegastarError in state, OmegastarRequestError when thrown", async () => {
    let thrown: unknown = null;
    function Form() {
      const api = useApi<Api>(SLUG);
      const m = useMutation((qty: number) => api.create("requests", { part_id: "p1", qty, status: "draft" }));
      const missing = useRecord(SLUG, "requests", "nope");
      return (
        <div>
          <button onClick={() => m.run(0).catch((e) => (thrown = e))}>Save</button>
          <span id="err">{m.error ? JSON.stringify(m.error) : ""}</span>
          <span id="missing">{missing.error?.code ?? ""}</span>
          <span id="pending">{String(m.pending)}</span>
        </div>
      );
    }
    r = renderWithHost(<Form />, createFakeHost({ apis: { [SLUG]: { requests: [] } } }));
    await r.flush();
    expect(text("#missing")).toBe("not_found");
    const error = { status: 400, code: "invalid_input", message: "qty: must be at least 1", hint: "qty: must be at least 1" };
    r.host.failNext(error, `POST /api/v1/x/${SLUG}/requests`);
    await click("Save");
    expect(JSON.parse(text("#err"))).toEqual(error);
    expect(text("#pending")).toBe("false");
    expect(thrown).toBeInstanceOf(OmegastarRequestError);
    expect(JSON.parse(JSON.stringify(thrown))).toEqual(error);
    expect(r.host.records(SLUG, "requests")).toEqual([]);
    await click("Save");
    expect(text("#err")).toBe("");
    expect(r.host.records(SLUG, "requests")).toHaveLength(1);
  });

  it("calls endpoints with their method and refetches the API's hooks after a non-GET call", async () => {
    let lowStockCalls = 0;
    function Stock() {
      const [max, setMax] = useState(5);
      const low = useEndpoint<{ items: { part_number: string }[] }>(SLUG, "low-stock", { max_on_hand: max });
      const skipped = useEndpoint(SLUG, "low-stock", {}, { skip: true });
      const api = useApi<Api>(SLUG);
      const [po, setPo] = useState("");
      return (
        <div>
          <span id="low">{low.data?.items.map((i) => i.part_number).join(",")}</span>
          <span id="skip">{String(skipped.loading)}</span>
          <span id="po">{po}</span>
          <button onClick={() => setMax(1)}>Fewer</button>
          <button onClick={() => void api.call("create-po", { vendor: "Acme" }).then((o) => setPo(o.po_id))}>PO</button>
        </div>
      );
    }
    const host = createFakeHost({
      apis: {
        [SLUG]: {
          "low-stock": (args: Record<string, unknown>) => (lowStockCalls++, { items: [{ part_number: `max ${String(args.max_on_hand)}` }], next_offset: null }),
          "create-po": (body: Record<string, unknown>) => ({ po_id: `po-${String(body.vendor)}` }),
        },
      },
      methods: { [`${SLUG}/low-stock`]: "GET" },
    });
    r = renderWithHost(<Stock />, host);
    await r.flush();
    expect(text("#low")).toBe("max 5");
    expect(text("#skip")).toBe("false");
    await click("Fewer");
    expect(text("#low")).toBe("max 1");
    await click("PO");
    expect(text("#po")).toBe("po-Acme");
    expect(lowStockCalls).toBe(3);
    expect(host.calls.find((c) => c.method === "POST")).toEqual({ method: "POST", path: `/api/v1/x/${SLUG}/create-po`, body: { vendor: "Acme" } });
  });
});

describe("batch", () => {
  it("runs typed ops in one call, $ref ids included; a failed op leaves nothing; mounted lists refresh", async () => {
    const host = createFakeHost({ apis: { [SLUG]: { requests: seed(2) } } });
    r = renderWithHost(<List query={{}} />, host);
    await r.flush();
    const api = apiClient<Api>(SLUG);
    const [first] = host.records(SLUG, "requests") as (Request & { id: string })[];
    const ops: BatchOp<Api>[] = [
      { op: "update", collection: "requests", id: first.id, expect: { status: first.status }, patch: { status: "closed" } },
      { op: "create", collection: "requests", ref: "next", data: { part_id: "p9", qty: 1, status: "draft" } },
      { op: "update", collection: "requests", id: "$ref:next", patch: { notes: "$ref:next" } },
    ];
    const out = await act(() => api.batch(ops, { note: "swap" }));
    await r.flush();
    expect(out.results.map((x) => [x.op, x.collection])).toEqual([["update", "requests"], ["create", "requests"], ["update", "requests"]]);
    const made = out.results[1].item!;
    expect(out.results[2].item).toMatchObject({ id: made.id, notes: made.id });
    expect(host.calls.find((c) => c.method === "POST")).toEqual({ method: "POST", path: `/api/v1/x/${SLUG}/_batch`, body: { ops, note: "swap" } });
    expect(host.calls.at(-1)?.method).toBe("GET");
    expect(text("#rows").startsWith("p9")).toBe(true);
    const bad = api.batch([{ op: "delete", collection: "requests", id: made.id }, { op: "update", collection: "requests", id: first.id, expect: { status: "draft" }, patch: { qty: 2 } }]);
    await expect(bad).rejects.toMatchObject({ status: 409, code: "precondition_failed", hint: expect.stringMatching(/^ops\[1\]: /) });
    expect(host.records(SLUG, "requests")).toHaveLength(3);
  });
});

describe("files", () => {
  it("uploads content-addressed, reads back bytes and type, shows an object URL, and refuses over 64 MiB unsent", async () => {
    const live = new Set<string>();
    const types: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
      const u = `blob:fake/${types.push((b as Blob).type)}`;
      live.add(u);
      return u;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((u) => void live.delete(u));
    function Photo({ id }: { id: string | null }) {
      const { url, loading, error } = useBlobUrl(id);
      return <span id="img">{loading ? "loading" : error ? error.code : (url ?? "none")}</span>;
    }
    r = renderWithHost(<Photo id={null} />, createFakeHost());
    const png = new File([new Uint8Array([137, 80, 78, 71])], "Plaque ñ.png", { type: "image/png" });
    const a = await coreUpload(png);
    const b = await coreUpload(new Uint8Array([137, 80, 78, 71]).buffer, { filename: "again.png", kind: "record" });
    expect(a).toMatchObject({ size_bytes: 4, content_type: "image/png", filename: "Plaque n.png", kind: "blob", person_id: "0190b3c4-0000-7000-8000-000000000001" });
    expect(a.sha256).toBe("0f4636c78f65d3639ece5a064b5ae753e3408614a14fb18ab4d7540d2c248543");
    expect([b.id, b.filename, r.host.blobs()]).toEqual([a.id, "Plaque n.png", [b]]);
    const back = await coreBlob(a.id);
    expect([back.type, [...new Uint8Array(await back.arrayBuffer())]]).toEqual(["image/png", [137, 80, 78, 71]]);
    r.rerender(<Photo id={a.id} />);
    await r.waitFor(() => expect(text("#img")).toBe("blob:fake/1"));
    r.rerender(<Photo id="0190b3c4-0000-7000-8000-00000000dead" />);
    await r.waitFor(() => expect(text("#img")).toBe("not_found"));
    // Only raster images keep their type: an object URL of HTML or SVG would run on the app's origin.
    const page = await coreUpload(new File(["<script>alert(1)</script>"], "x.html", { type: "text/html" }));
    r.rerender(<Photo id={page.id} />);
    await r.waitFor(() => expect(text("#img")).toBe("blob:fake/2"));
    const kinds = [(await coreBlob(page.id)).type, inlineBlobType("IMAGE/PNG; q=1"), inlineBlobType("image/svg+xml")];
    expect([kinds, types]).toEqual([["application/octet-stream", "image/png", "application/octet-stream"], ["image/png", "application/octet-stream"]]);
    r.rerender(<Photo id={null} />);
    expect(live.size).toBe(0);
    const huge = { size: MAX_UPLOAD_BYTES + 1, type: "", arrayBuffer: vi.fn() } as unknown as Blob;
    await expect(coreUpload(huge)).rejects.toMatchObject({ status: 0, code: "too_large" });
    await expect(coreBlob("../api-keys")).rejects.toMatchObject({ status: 0, code: "bad_request" });
    expect(huge.arrayBuffer).not.toHaveBeenCalled();
    expect(r.host.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/v1/blobs",
      "POST /api/v1/blobs",
      `GET /api/v1/blobs/${a.id}/content?stream=true`,
      `GET /api/v1/blobs/${a.id}/content?stream=true`,
      "GET /api/v1/blobs/0190b3c4-0000-7000-8000-00000000dead/content?stream=true",
      "POST /api/v1/blobs",
      `GET /api/v1/blobs/${page.id}/content?stream=true`,
      `GET /api/v1/blobs/${page.id}/content?stream=true`,
    ]);
    vi.restoreAllMocks();
  });
});

describe("host surface", () => {
  it("serves mirror tables, settings, storage, theme, navigation and toasts", async () => {
    function Panel() {
      const parts = useTable<{ id: string; name: string }>("part");
      const one = useRow<{ name: string }>("parts", "a");
      const settings = usePluginSettings<{ approverEmails: string[] }>();
      const storage = usePluginStorage();
      const { theme } = useTheme();
      const nav = useNavigate();
      return (
        <div>
          <span id="parts">{parts.map((p) => p.name).join(",")}</span>
          <span id="one">{one?.name}</span>
          <span id="settings">{settings.approverEmails?.join(",")}</span>
          <span id="theme">{theme}</span>
          <button
            onClick={() => {
              storage.set("view", { compact: true });
              nav.openRecord("part", "a");
              nav.openPluginPage("requests", { new: "1" });
              toast("Saved", { tone: "good" });
            }}
          >
            Go
          </button>
        </div>
      );
    }
    const host = createFakeHost({ tables: { parts: [{ id: "a", name: "Bolt" }] }, settings: { approverEmails: ["ana@exowatt.com"] } });
    r = renderWithHost(<Panel />, host);
    expect([text("#parts"), text("#one"), text("#settings"), text("#theme")]).toEqual(["Bolt", "Bolt", "ana@exowatt.com", "light"]);
    await click("Go");
    expect(host.storage.get("view")).toEqual({ compact: true });
    expect(host.navigations).toEqual([
      { to: "record", kind: "part", id: "a" },
      { to: "plugin", pageId: "requests", params: { new: "1" } },
    ]);
    expect(host.toasts).toEqual([{ text: "Saved", opts: { tone: "good" } }]);
    await act(async () => {
      host.setTheme("dark");
      host.setTable("parts", [{ id: "a", name: "Nut" }]);
    });
    expect([text("#parts"), text("#theme")]).toEqual(["Nut", "dark"]);
    r.unmount();
    r = null;
    expect(() => getHost()).toThrow(/no Omega Star host/);
  });
});
