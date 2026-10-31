// The app's plugin host end to end through the SDK, with only its edges faked: connect.ts's request
// (`send`), the deep-link opener (`go`), /platform/me, plugin detail, and the mirror's data backend.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  coreBlob,
  coreUpload,
  toast,
  useActor,
  useApi,
  useCollection,
  useEndpoint,
  useMutation,
  useNavigate,
  usePluginSettings,
  usePluginStorage,
  useRow,
  useTable,
  useTheme,
} from "@exowatt/omegastar-sdk";
import { renderWithHost, type RenderedWithHost } from "@exowatt/omegastar-sdk/testing";
import { fetchBlobIO, tauriBlobIO, type BlobIO, type Fetch, type Invoke } from "../../omega/blobs";
import { ConnectError, type Reply } from "../../omega/connect";
import { setDataBackend } from "../../omega/data/client";
import { fakeData, signedInStatus } from "../../omega/data/fake";
import { mirror } from "../../omega/data/mirror";
import type { DeepLink } from "../../shell/deepLink";
import { createHost, currentHost, installHost, PluginScope, type OmegaStarHost } from ".";
import type { Send } from "./transport";

const SLUG = "purchase-requests";
const SPEC = {
  spec: {
    schema: "omegastar-api/1",
    slug: SLUG,
    title: "Purchase requests",
    status: "live",
    collections: { requests: { fields: {} } },
    endpoints: { "low-stock": { kind: "query", query: { from: "stock_level" } }, "create-po": { kind: "tool", tool: "create_purchase_order" } },
  },
  revision: 3,
};
const ME = { person: { id: "p-ada", email: "ada@exowatt.com", name: "Ada Lovelace" }, roles: ["author"], admin: false, can: {} };

type Route = (body: unknown) => unknown;
let calls: string[];
let routes: Record<string, Route>;
let links: DeepLink[];
let r: RenderedWithHost<OmegaStarHost> | null;

const reply = (body: unknown): Reply => ({ status: 200, body, contentType: "application/json", ms: 1 });
const send: Send = async (_service, method, path, body) => {
  calls.push(body === undefined ? `${method} ${path}` : `${method} ${path} ${JSON.stringify(body)}`);
  const route = routes[`${method} ${path}`];
  if (!route) throw new ConnectError({ status: 404, code: "not_found", message: "It wasn't found", hint: "" });
  return reply(route(body));
};

function host(blobs?: BlobIO) {
  return createHost({ send, blobs, go: (l) => links.push(l), me: async () => ME as never, pluginSettings: async (id) => ({ settings: { from: `server:${id}` } }) });
}

const text = (sel: string) => r!.container.querySelector(sel)?.textContent ?? "";
async function click(label: string) {
  const b = [...r!.container.querySelectorAll("button")].find((x) => x.textContent === label)!;
  await act(async () => b.click());
  await r!.flush();
}

beforeEach(() => {
  calls = [];
  links = [];
  r = null;
  routes = {
    "GET /api/v1/platform/apis/purchase-requests": () => SPEC,
    "GET /api/v1/x/purchase-requests/requests?limit=1": () => ({ items: [{ id: "r2", qty: 2 }], next_cursor: "r2" }),
    "GET /api/v1/x/purchase-requests/requests?limit=1&cursor=r2": () => ({ items: [{ id: "r1", qty: 1 }], next_cursor: null }),
    "GET /api/v1/x/purchase-requests/low-stock?max_on_hand=3": () => ({ items: [{ part_number: "PN-1" }], next_offset: null }),
    "POST /api/v1/x/purchase-requests/create-po": (b) => ({ po_id: `po-${(b as { vendor: string }).vendor}` }),
  };
  mirror.dispose();
  setDataBackend(fakeData({ status: signedInStatus(), mirror: { seq: 1, entities: { parts: [{ id: "a", name: "Bolt" } as never] } } }));
  localStorage.clear();
});
afterEach(() => {
  r?.unmount();
  mirror.dispose();
  setDataBackend(null);
});

describe("host data over connect.ts", () => {
  it("routes config APIs, endpoint methods from the spec, and Omegastar's error shape", async () => {
    function Page() {
      const list = useCollection<{ id: string; qty: number }>(SLUG, "requests", { limit: 1 });
      const low = useEndpoint<{ items: { part_number: string }[] }>(SLUG, "low-stock", { max_on_hand: 3 });
      const api = useApi(SLUG);
      const po = useMutation((vendor: string) => api.call("create-po", { vendor }) as Promise<{ po_id: string }>);
      const bad = useMutation(() => api.create("requests", { qty: 0 }));
      return (
        <div>
          <span id="rows">{list.items.map((x) => x.qty).join(",")}</span>
          <span id="low">{low.data?.items[0]?.part_number}</span>
          <span id="err">{bad.error ? JSON.stringify(bad.error) : ""}</span>
          <button onClick={list.next}>Next</button>
          <button onClick={() => void po.run("Acme")}>PO</button>
          <button onClick={() => void bad.run().catch(() => {})}>Bad</button>
        </div>
      );
    }
    routes["POST /api/v1/x/purchase-requests/requests"] = () => {
      throw new ConnectError({ status: 400, code: "invalid_input", message: "qty: must be at least 1", hint: "qty: must be at least 1" });
    };
    r = renderWithHost(<Page />, host());
    await r.flush();
    await click("Next");
    expect([text("#rows"), text("#low")]).toEqual(["2,1", "PN-1"]);
    await click("PO");
    await click("Bad");
    expect(JSON.parse(text("#err"))).toEqual({ status: 400, code: "invalid_input", message: "qty: must be at least 1", hint: "qty: must be at least 1" });
    expect(calls.filter((c) => c.includes("/platform/apis/"))).toHaveLength(1);
    expect(calls).toContain('POST /api/v1/x/purchase-requests/create-po {"vendor":"Acme"}');
    // The PO call wrote: the API's mounted hooks fetched again (first page again, then the query).
    expect(calls.filter((c) => c === "GET /api/v1/x/purchase-requests/requests?limit=1")).toHaveLength(2);
    expect(calls.filter((c) => c.startsWith("GET /api/v1/x/purchase-requests/low-stock"))).toHaveLength(2);
    await expect(r.host.coreRequest("GET", "/parts/../api-keys")).rejects.toMatchObject({ code: "bad_request", status: 0 });
    await expect(r.host.apiRequest(SLUG, "GET", "/requests")).rejects.toMatchObject({ code: "bad_request" });
    await expect(r.host.apiCall(SLUG, "nope")).rejects.toMatchObject({ status: 404, code: "not_found" });
  });
});

describe("host files", () => {
  const ID = "0199aaaa-0000-7000-8000-000000000001";
  const ROW = { id: ID, sha256: "ab", size_bytes: 3, content_type: "image/png", filename: "Plaque n.png", kind: "blob" };
  const HTML = "0199aaaa-0000-7000-8000-0000000000b7";
  const typeOf = (where: string) => (where.includes(HTML) ? "text/html; charset=utf-8" : "image/png");

  /** Web: same-origin fetch with the cookie, raw bytes and the server's headers; desktop: Rust, the type as x-content-type. */
  const web = (log: string[]): BlobIO =>
    fetchBlobIO("/api/v1", (async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string> | undefined;
      log.push(`${init.method} ${url} ${init.credentials} ${JSON.stringify(h ?? {})} ${init.body ? [...(init.body as Uint8Array)].join(".") : ""}`);
      if (url.endsWith("/blobs")) return new Response(JSON.stringify(ROW), { status: 201, headers: { "Content-Type": "application/json" } });
      if (url.includes(ID) || url.includes(HTML)) return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": typeOf(url) } });
      return new Response(JSON.stringify({ error: { code: "not_found", message: "blob not found" } }), { status: 404, headers: { "Content-Type": "application/json" } });
    }) as Fetch);
  const desktop = (log: string[]): BlobIO =>
    tauriBlobIO((async (cmd: string, args?: unknown, opts?: { headers: Record<string, string> }) => {
      log.push(`${cmd} ${args instanceof Uint8Array ? [...args].join(".") : JSON.stringify(args)} ${JSON.stringify(opts?.headers ?? {})}`);
      if (cmd === "omegastar_blob_upload") return reply(ROW);
      if (cmd === "omegastar_request") return reply({ ...ROW, content_type: typeOf((args as { args: { path: string } }).args.path) });
      if ([ID, HTML].includes((args as { id: string }).id)) return new Uint8Array([1, 2, 3]).buffer;
      throw { status: 404, code: "not_found", message: "blob not found", hint: "" };
    }) as Invoke);

  it.each([
    ["web", web, [
      'POST /api/v1/blobs same-origin {"Accept":"application/json","Content-Type":"image/png","x-blob-kind":"blob","x-filename":"Plaque n.png"} 1.2.3',
      `GET /api/v1/blobs/${ID}/content?stream=true same-origin {} `,
      `GET /api/v1/blobs/${HTML}/content?stream=true same-origin {} `,
      "GET /api/v1/blobs/0199aaaa-0000-7000-8000-00000000dead/content?stream=true same-origin {} ",
    ]],
    ["desktop", desktop, [
      'omegastar_blob_upload 1.2.3 {"x-content-type":"image/png","x-blob-kind":"blob","x-filename":"Plaque n.png"}',
      `omegastar_request {"args":{"method":"GET","path":"/api/v1/blobs/${ID}","body":null}} {}`,
      `omegastar_blob_content {"id":"${ID}"} {}`,
      `omegastar_request {"args":{"method":"GET","path":"/api/v1/blobs/${HTML}","body":null}} {}`,
      `omegastar_blob_content {"id":"${HTML}"} {}`,
      'omegastar_request {"args":{"method":"GET","path":"/api/v1/blobs/0199aaaa-0000-7000-8000-00000000dead","body":null}} {}',
      'omegastar_blob_content {"id":"0199aaaa-0000-7000-8000-00000000dead"} {}',
    ]],
  ] as const)("uploads and reads back a file through the %s path; only /blobs is reachable", async (_name, make, expected) => {
    const log: string[] = [];
    r = renderWithHost(<span />, host(make(log)));
    const row = await coreUpload(new File([new Uint8Array([1, 2, 3])], "Plaque ñ.png", { type: "image/png" }));
    expect(row).toEqual(ROW);
    const blob = await coreBlob(ID);
    expect([blob.type, [...new Uint8Array(await blob.arrayBuffer())]]).toEqual(["image/png", [1, 2, 3]]);
    // HTML (or SVG) comes back untyped, so an object URL of it downloads instead of running on the app's origin.
    expect((await coreBlob(HTML)).type).toBe("application/octet-stream");
    await expect(coreBlob("0199aaaa-0000-7000-8000-00000000dead")).rejects.toMatchObject({ status: 404, code: "not_found" });
    await expect(coreBlob("../../api-keys")).rejects.toMatchObject({ status: 0, code: "bad_request" });
    expect(log).toEqual(expected);
    expect(calls).toEqual([]);
  });
});

describe("host surface", () => {
  it("scopes settings, storage and navigation to the rendering plugin; reads the mirror, actor, theme; toasts", async () => {
    function Probe({ tag }: { tag: string }) {
      const actor = useActor();
      const parts = useTable<{ name: string }>("part");
      const one = useRow<{ name: string }>("parts", "a");
      const settings = usePluginSettings<{ from?: string }>();
      const storage = usePluginStorage();
      const nav = useNavigate();
      const { theme } = useTheme();
      return (
        <div id={tag}>
          <span className="who">{actor ? `${actor.email} ${actor.roles.join()}` : "-"}</span>
          <span className="parts">{parts.map((p) => p.name).join()}/{one?.name}</span>
          <span className="settings">{settings.from ?? "-"}</span>
          <span className="theme">{theme}</span>
          <button
            onClick={() => {
              storage.set("view", { tag });
              nav.openPluginPage("requests", { new: "1" });
              nav.openRecord("parts", "a");
              nav.open({ kind: "inventory.sheet" });
              toast(`Saved ${tag}`, { tone: "good", action: { label: "Open", run: () => links.push({ kind: "canvas", id: "x" }) } });
            }}
          >
            Go {tag}
          </button>
        </div>
      );
    }
    r = renderWithHost(
      <>
        <PluginScope id="exowatt.purchase-requests">
          <Probe tag="a" />
        </PluginScope>
        <PluginScope id="exowatt.other" settings={{ from: "inputs" }}>
          <Probe tag="b" />
        </PluginScope>
      </>,
      host(),
    );
    await r.flush();
    const at = (tag: string, cls: string) => text(`#${tag} .${cls}`);
    expect([at("a", "who"), at("a", "parts"), at("a", "settings"), at("b", "settings"), at("a", "theme")]).toEqual([
      "ada@exowatt.com author",
      "Bolt/Bolt",
      "server:exowatt.purchase-requests",
      "inputs",
      "light",
    ]);
    await click("Go a");
    await click("Go b");
    expect(JSON.parse(localStorage.getItem("omega-star.plugin.exowatt.purchase-requests.view")!)).toEqual({ tag: "a" });
    expect(JSON.parse(localStorage.getItem("omega-star.plugin.exowatt.other.view")!)).toEqual({ tag: "b" });
    expect(links.slice(0, 3)).toEqual([
      { kind: "page", page: { kind: "plugin:exowatt.purchase-requests/requests", params: { new: "1" } } },
      { kind: "entity", type: "part", id: "a" },
      { kind: "page", page: { kind: "inventory.sheet" } },
    ]);
    expect(links[3]).toEqual({ kind: "page", page: { kind: "plugin:exowatt.other/requests", params: { new: "1" } } });
    const toasts = document.querySelectorAll(".platform-toast");
    expect(toasts).toHaveLength(1);
    expect(toasts[0].textContent).toBe("Saved bOpen");
    (toasts[0].querySelector("button") as HTMLButtonElement).click();
    expect(document.querySelector(".platform-toast")).toBeNull();
    expect(links.at(-1)).toEqual({ kind: "canvas", id: "x" });
    await act(async () => {
      document.documentElement.dataset.theme = "dark";
      dispatchEvent(new Event("omega:theme"));
    });
    expect(at("a", "theme")).toBe("dark");
    delete document.documentElement.dataset.theme;
  });

  it("installs one host on globalThis for plugins", () => {
    const before = globalThis.__OMEGASTAR_HOST__;
    const h = installHost();
    expect(globalThis.__OMEGASTAR_HOST__).toBe(h);
    expect(installHost()).toBe(h);
    expect(currentHost()).toBe(h);
    expect([h.v, h.sdkVersion]).toEqual([1, "1.1.0"]);
    expect(h.appVersion).toMatch(/^\d+\.\d+\.\d+/);
    globalThis.__OMEGASTAR_HOST__ = before;
  });
});
