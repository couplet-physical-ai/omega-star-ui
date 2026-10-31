import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalog, currentCatalog, omega, setCatalog } from "../omega";
import type { CatalogSpace, Session } from "../omega/types";
import { builtinBase } from "../platform/layout/base";
import { createLayoutStore, effectiveCatalog } from "../platform/layout/store";
import type { LayoutInputs, PluginInput } from "../platform/layout/types";
import { addressOf } from "./share/addressBar";
import { addressFor, appLinkFor, linkFor } from "./share/linkFor";
import {
  addLinkOrigin,
  drainLinks,
  dropJoin,
  ENTITY_TYPES,
  findCanvasTab,
  findEntityTab,
  joinToken,
  LINK_KINDS,
  listenDeepLinks,
  lostLink,
  MAX_LINK,
  MAX_PARAMS,
  MAX_VALUE,
  openDeepLink,
  openEntity,
  openWhenReady,
  pageToLink,
  parseDeepLink,
  parseWebPath,
  PENDING_TTL_MS,
  resetDeepLinks,
  settleLink,
  startDeepLinks,
  stashLink,
  webEntityLink,
  webPageLink,
  webPageUrl,
  type DeepLink,
} from "./deepLink";

const tauri = vi.hoisted(() => ({ emit: null as ((e: { payload: unknown }) => void) | null, queued: [] as string[], taken: 0 }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_: string, fn: (e: { payload: unknown }) => void) => ((tauri.emit = fn), () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => (tauri.taken++, tauri.queued.splice(0)) }));
const pin = vi.hoisted(() => ({ askTop: vi.fn() }));
vi.mock("../pages/entity/pinTop", () => pin);

const ID = "0190a000-0000-7000-8000-00000000000a";
const TOKEN = "Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy"; // 43 base64url characters

describe("parseDeepLink", () => {
  it("reads every entity type", () => {
    for (const type of ENTITY_TYPES) expect(parseDeepLink(`omegastar://open/${type}/${ID}`)).toEqual({ kind: "entity", type, id: ID });
  });
  it("tolerates case, whitespace, a trailing slash, a query and a fragment", () => {
    const want = { kind: "entity", type: "ncr", id: ID };
    expect(parseDeepLink(`OmegaStar://open/ncr/${ID.toUpperCase()}`)).toEqual(want);
    expect(parseDeepLink(`  omegastar://open/ncr/${ID}/\n`)).toEqual(want);
    // A view's params ride along (`from` is the replay's start); the fragment never does.
    expect(parseDeepLink(`omegastar://open/ncr/${ID}?from=card#x`)).toEqual({ ...want, params: { from: "card" } });
  });
  it.each([
    [`omegastar://open/blob/${ID}`, "a type the page doesn't show"],
    [`omegastar://open/NCR/${ID}`, "a type in the wrong case"],
    [`omegastar://open/ncrs/${ID}`, "a plural"],
    ["omegastar://open/ncr/NCR-0042", "a number, not an id"],
    [`omegastar://open/ncr/${ID}x`, "a longer id"],
    [`omegastar://open/ncr/${ID}/serials`, "a sub-path"],
    [`omegastar://close/ncr/${ID}`, "another action"],
    [`omegastar://open/ncr`, "no id"],
    [`https://example.com/e/ncr/${ID}`, "another site's /e/ path"],
    [`http://omegastar.exowatt.com.evil.test/e/ncr/${ID}`, "a look-alike host"],
    [`javascript://open/ncr/${ID}`, "another scheme"],
    [`omegastar://open/../ncr/${ID}`, "a path trick"],
    [`omegastar://open/ncr/${ID}?q=${"x".repeat(3000)}`, "an overlong link"],
    ["", "nothing"],
    ["omegastar://canvas/personal", "a canvas that isn't an id"],
    [`omegastar://canvas/${ID}/members`, "a canvas sub-path"],
    [`omegastar://canvas/join/${TOKEN.slice(1)}`, "a short join token"],
    [`omegastar://canvas/join/${TOKEN}x`, "a long join token"],
    [`omegastar://canvas/join/${TOKEN.slice(1)}=`, "a token with padding"],
    [`omegastar://canvas/join/${TOKEN.slice(1)}/`.replace("Ab3", "A.3"), "a token with a dot"],
    [`omegastar://canvas/join`, "no token"],
    [`copper://canvas/${ID}`, "Copper's scheme"],
    [`omegastar://canvas//${ID}`, "an empty segment"],
  ])("ignores %s (%s)", (url) => {
    expect(parseDeepLink(url)).toBeNull();
  });
  it("reads canvas links", () => {
    expect(parseDeepLink(`omegastar://canvas/${ID}`)).toEqual({ kind: "canvas", id: ID });
    expect(parseDeepLink(` OmegaStar://canvas/${ID.toUpperCase()}/?from=web#x `)).toEqual({ kind: "canvas", id: ID });
  });
  it("reads join links, keeping the token's case", () => {
    expect(parseDeepLink(`omegastar://canvas/join/${TOKEN}`)).toEqual({ kind: "canvasJoin", token: TOKEN });
    expect(parseDeepLink(`omegastar://canvas/join/${TOKEN}/?utm=x`)).toEqual({ kind: "canvasJoin", token: TOKEN });
    // The longest link we take still fits deep_link.rs's limit.
    expect(`omegastar://canvas/join/${TOKEN}`.length).toBeLessThan(MAX_LINK);
  });
  it("accepts a #timeline (or any) fragment and ignores it: the link names the record, nothing to scroll to", () => {
    const serial = { kind: "entity", type: "serial", id: ID };
    expect(parseDeepLink(`omegastar://open/serial/${ID}#timeline`)).toEqual(serial);
    expect(parseDeepLink(`omegastar://open/serial/${ID}/?from=card#TimeLine`)).toEqual({ ...serial, params: { from: "card" } });
    expect(parseDeepLink(`omegastar://open/serial/${ID}#activity`)).toEqual(serial);
  });
  it("reads the web app's /app/e/{type}/{id} path, ignoring its fragment", () => {
    expect(webEntityLink({ pathname: `/app/e/serial/${ID}`, hash: "#timeline" })).toEqual({ kind: "entity", type: "serial", id: ID });
    expect(webEntityLink({ pathname: `/app/e/ncr/${ID}/`, hash: "" })).toEqual({ kind: "entity", type: "ncr", id: ID });
    expect(webEntityLink({ pathname: "/app/", hash: "#timeline" })).toBeNull();
    expect(webEntityLink({ pathname: `/app/e/blob/${ID}`, hash: "" })).toBeNull();
  });
  it("ignores non-strings", () => {
    for (const v of [null, undefined, 42, {}, [`omegastar://open/ncr/${ID}`]]) expect(parseDeepLink(v)).toBeNull();
  });
});

const tab = (id: string, kind: string, params?: Record<string, string>) => ({
  id, page: { kind, params }, title: id, parent: null, createdAt: "", lastSeen: "",
});
const session = (): Session => ({
  version: 1,
  activeSpace: "operations",
  layout: "row",
  sidebarHidden: false,
  closed: [],
  spaces: [
    { id: "operations", name: "Operations", icon: "x", color: "amber", lifecycle: "4", pinned: ["t-home"], tabs: ["t-ncr"], activeTab: "t-home", split: null },
    { id: "manufacturing", name: "Mfg", icon: "x", color: "teal", lifecycle: "2", pinned: [], tabs: ["t-other"], activeTab: null, split: null },
  ],
  tabsById: {
    "t-home": tab("t-home", "space.home"),
    "t-ncr": tab("t-ncr", "os.entity", { type: "ncr", id: ID }),
    "t-other": tab("t-other", "os.entity", { type: "site", id: ID }),
  },
} as unknown as Session);

describe("opening a link", () => {
  beforeEach(() => pin.askTop.mockClear());
  it("selects the current space's tab for that entity, back at its top, and changes nothing else", async () => {
    const call = vi.fn(async (_op: string, _args: unknown) => null);
    expect(findEntityTab(session(), { type: "ncr", id: ID })).toBe("t-ncr");
    await openEntity(session(), call, { type: "ncr", id: ID });
    expect(call.mock.calls).toEqual([["tab_select", { id: "t-ncr" }]]);
    expect(pin.askTop).toHaveBeenCalledWith("t-ncr");
  });
  it("opens a new os.entity tab in the current space otherwise", async () => {
    const call = vi.fn(async () => null);
    // The site tab lives in another space: the link opens here, where you are.
    await openEntity(session(), call, { type: "site", id: ID });
    expect(call).toHaveBeenCalledWith("tab_open", { page: { kind: "os.entity", params: { type: "site", id: ID } }, space: "operations" });
    expect(pin.askTop).not.toHaveBeenCalled();
  });
  it("a #timeline link opens the plain record page: no anchor param, no tab_update", async () => {
    const call = vi.fn(async (_op: string, _args: unknown) => null);
    await openDeepLink(session(), call, parseDeepLink(`omegastar://open/serial/${ID}#timeline`)!);
    expect(call.mock.calls).toEqual([["tab_open", { page: { kind: "os.entity", params: { type: "serial", id: ID } }, space: "operations" }]]);
    call.mockClear();
    await openDeepLink(session(), call, parseDeepLink(`omegastar://open/ncr/${ID}#timeline`)!);
    expect(call.mock.calls).toEqual([["tab_select", { id: "t-ncr" }]]);
  });
});

describe("a link waits for the layout that adds its page or space (cold start, E2E gap #2)", () => {
  const PLUGIN = "plugin:exowatt.purchase-requests/requests";
  const TREE: CatalogSpace = { id: "exotree", name: "ExoTree", short: "Tree", lifecycle: null, icon: "git-fork", color: "green", home: "plugin:exowatt.exotree/home", nav: [] };
  const home = { kind: "space.home" };
  /** A window whose catalog gains `adds` with the next layout refetch (unless `refresh` says otherwise). */
  const win = (o: { spaces?: CatalogSpace[]; hidden?: string[]; adds?: { kinds?: string[]; spaces?: CatalogSpace[] }; refresh?: () => Promise<unknown>; timeoutMs?: number } = {}) => {
    const kinds: string[] = [];
    const spaces = [...(o.spaces ?? [])];
    const refresh = vi.fn(o.refresh ?? (async () => void (kinds.push(...(o.adds?.kinds ?? [])), spaces.push(...(o.adds?.spaces ?? [])))));
    const all = () => [...catalog.spaces, ...spaces];
    return {
      refresh,
      timeoutMs: o.timeoutMs,
      catalog: () => ({ ...catalog, spaces: all(), pages: [...catalog.pages, ...kinds.map((kind) => ({ kind, title: kind, icon: "box", description: "", spaces: [] }))] }),
      layout: () => ({ spaces: all().map((x) => ({ id: x.id, hidden: !!o.hidden?.includes(x.id) })) }),
    };
  };

  it("a layout page waits for the refetch that adds it, then opens as it is", async () => {
    const link: DeepLink = { kind: "page", page: { kind: PLUGIN }, space: "procurement" };
    const w = win({ adds: { kinds: [PLUGIN] } });
    expect(await settleLink(link, "operations", w)).toEqual({ link });
    expect(w.refresh).toHaveBeenCalledOnce();
    // Known already, or a built-in kind (tab_open decides those as before): no refetch.
    expect(await settleLink(link, "operations", w)).toEqual({ link });
    expect(await settleLink({ kind: "page", page: { kind: "does.not.exist" } }, "operations", w)).toEqual({ link: { kind: "page", page: { kind: "does.not.exist" } } });
    expect(w.refresh).toHaveBeenCalledOnce();
  });

  it("a page still missing after the refetch (or a failed or hung one) opens the Overview of the space it names, and says so", async () => {
    const gone: DeepLink = { kind: "page", page: { kind: "cfg:gone", params: { q: "x" } }, space: "rnd" };
    const want = { link: { kind: "page", page: home, space: "rnd" }, notice: { title: "This link names a page you don't have", detail: "It may come from a plugin that isn't installed for you. Showing the space it names instead." } };
    expect(await settleLink(gone, "operations", win())).toEqual(want);
    expect(await settleLink(gone, "operations", win({ refresh: () => Promise.reject(new Error("offline")) }))).toEqual(want);
    vi.useFakeTimers();
    try {
      const hung = settleLink(gone, "operations", win({ refresh: () => new Promise(() => {}), timeoutMs: 50 }));
      await vi.advanceTimersByTimeAsync(50);
      expect(await hung).toEqual(want);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a built-in space, and the space you're in, open at once: no refetch, nothing said", async () => {
    const w = win();
    for (const link of [
      { kind: "page", page: home, space: "rnd" },
      { kind: "entity", type: "serial", id: ID, space: "deployment" },
      { kind: "page", page: home, space: "exotree" },
      { kind: "canvas", id: ID },
    ] as DeepLink[]) {
      const here = link.kind === "page" && link.space === "exotree" ? "exotree" : "operations";
      expect((await settleLink(link, here, w)).link).toBe(link);
    }
    expect(w.refresh).not.toHaveBeenCalled();
  });

  it("a plugin space the layout doesn't have yet waits for the refetch that adds it, for a page or a record link", async () => {
    const overview: DeepLink = { kind: "page", page: home, space: "exotree" };
    const w = win({ adds: { spaces: [TREE] } });
    expect(await settleLink(overview, "procurement", w)).toEqual({ link: overview });
    expect(w.refresh).toHaveBeenCalledOnce();
    const serial: DeepLink = { kind: "entity", type: "serial", id: ID, space: "exotree" };
    const w2 = win({ adds: { spaces: [TREE] } });
    expect(await settleLink(serial, "procurement", w2)).toEqual({ link: serial });
    expect(w2.refresh).toHaveBeenCalledOnce();
  });

  it("a space that never comes (uninstalled, not flighted, a failed refetch) or is hidden opens where you are, and says so", async () => {
    const overview: DeepLink = { kind: "page", page: home, space: "exotree" };
    const none = { title: "This link names a space you don't have", detail: "It may come from a plugin that isn't installed for you. Opening it in the space you're in." };
    expect(await settleLink(overview, "procurement", win())).toEqual({ link: { kind: "page", page: home }, notice: none });
    expect(await settleLink({ kind: "entity", type: "serial", id: ID, space: "exotree" }, "procurement", win({ refresh: () => Promise.reject(new Error("401")) }))).toEqual({ link: { kind: "entity", type: "serial", id: ID }, notice: none });
    // Hidden by an overlay (a plugin space or a base one): known, so no refetch; it isn't opened.
    const hid = win({ spaces: [TREE], hidden: ["exotree", "dodo"] });
    const hidden = { title: "This link names a space that's hidden", detail: "Opening it in the space you're in." };
    expect(await settleLink(overview, "procurement", hid)).toEqual({ link: { kind: "page", page: home }, notice: hidden });
    expect(await settleLink({ kind: "page", page: { kind: "changewatch" }, space: "dodo" }, "procurement", hid)).toEqual({ link: { kind: "page", page: { kind: "changewatch" } }, notice: hidden });
    expect(hid.refresh).not.toHaveBeenCalled();
    // Reloading inside a hidden space you're in keeps it, quietly.
    expect(await settleLink(overview, "exotree", hid)).toEqual({ link: overview });
    // An uninstalled plugin's page in its own space: one refetch, then the Overview of the space you're in.
    const page = win();
    expect(await settleLink({ kind: "page", page: { kind: "plugin:exowatt.exotree/genealogy" }, space: "exotree" }, "procurement", page)).toEqual({
      link: { kind: "page", page: home },
      notice: { title: "This link names a page you don't have", detail: "It may come from a plugin that isn't installed for you. Showing the space you're in instead." },
    });
    expect(page.refresh).toHaveBeenCalledOnce();
  });
});

describe("canvas links", () => {
  const withCanvas = () => {
    const s = session();
    s.tabsById["t-cv"] = tab("t-cv", "canvas", { canvas: ID }) as never;
    s.spaces[0].tabs.push("t-cv");
    return s;
  };

  it("selects the tab already showing that canvas", async () => {
    const call = vi.fn(async () => null);
    expect(findCanvasTab(withCanvas(), ID)).toBe("t-cv");
    await openDeepLink(withCanvas(), call, { kind: "canvas", id: ID });
    expect(call).toHaveBeenCalledWith("tab_select", { id: "t-cv" });
  });

  it("opens a canvas tab with the canvas otherwise (never Copper)", async () => {
    const call = vi.fn(async () => null);
    await openDeepLink(session(), call, { kind: "canvas", id: ID });
    expect(call).toHaveBeenCalledWith("tab_open", { page: { kind: "canvas", params: { canvas: ID } }, space: "operations" });
  });

  it("opens a join tab that holds a reference, never the token itself", async () => {
    const call = vi.fn(async (_op: string, _args: unknown) => null);
    await openDeepLink(session(), call, { kind: "canvasJoin", token: TOKEN });
    const [op, args] = call.mock.calls[0] as [string, { page: { kind: string; params: { join: string } } }];
    expect(op).toBe("tab_open");
    expect(args.page.kind).toBe("canvas");
    expect(JSON.stringify(args)).not.toContain(TOKEN);
    const ref = args.page.params.join;
    expect(joinToken(ref)).toBe(TOKEN);
    dropJoin(ref);
    expect(joinToken(ref)).toBeNull();
  });

  it("still routes entity links to openEntity's behaviour", async () => {
    const call = vi.fn(async () => null);
    await openDeepLink(session(), call, { kind: "entity", type: "ncr", id: ID });
    expect(call).toHaveBeenCalledWith("tab_select", { id: "t-ncr" });
  });
});

describe("listenDeepLinks", () => {
  it("hands every kind of link from the event and the cold-start queue to onLink", async () => {
    tauri.queued = [`omegastar://canvas/join/${TOKEN}`];
    const got: unknown[] = [];
    const stop = listenDeepLinks((l) => got.push(l));
    await vi.waitFor(() => expect(got).toHaveLength(1));
    tauri.emit!({ payload: [`omegastar://canvas/${ID}`, "https://nope", `omegastar://open/ncr/${ID}`] });
    expect(got).toEqual([
      { kind: "canvasJoin", token: TOKEN },
      { kind: "canvas", id: ID },
      { kind: "entity", type: "ncr", id: ID },
    ]);
    stop();
  });
  it("a browser's handoff nonce is answered, never kept as a view param (R4b F2)", async () => {
    const answer = vi.fn(async () => true);
    vi.doMock("./share/presence", async (orig) => ({ ...(await orig<object>()), answerHandoff: answer }));
    const got: DeepLink[] = [];
    tauri.emit = null;
    const stop = listenDeepLinks((l) => got.push(l));
    await vi.waitFor(() => expect(tauri.emit).not.toBeNull());
    await vi.waitFor(() => expect(tauri.taken).toBeGreaterThan(1));
    tauri.emit!({ payload: [`omegastar://open/lot/${ID}?section=built-into&handoff=h0123456789ab`] });
    expect(got).toEqual([{ kind: "entity", type: "lot", id: ID, params: { section: "built-into" } }]);
    await vi.waitFor(() => expect(answer).toHaveBeenCalledWith("h0123456789ab"));
    vi.doUnmock("./share/presence");
    stop();
  });
});

describe("handoffNonce", () => {
  it("reads only a well-formed nonce", async () => {
    const { handoffNonce } = await import("./share/presence");
    expect(handoffNonce("omegastar://page/x?space=rnd&handoff=habcdef1234")).toBe("habcdef1234");
    expect(handoffNonce("omegastar://page/x?handoff=short")).toBeNull();
    expect(handoffNonce("omegastar://page/x?handoff=<script>xyz")).toBeNull();
    expect(handoffNonce(42)).toBeNull();
  });
});

describe("links wait for the signed-in shell", () => {
  const SERIAL = `omegastar://open/serial/${ID}`;
  const serial: DeepLink = { kind: "entity", type: "serial", id: ID };
  const KEY = "omega-star.pending-links.v1";
  const opened = () => {
    const got: DeepLink[] = [];
    return { got, open: (l: DeepLink) => void got.push(l) };
  };
  beforeEach(() => {
    resetDeepLinks();
    sessionStorage.clear();
    tauri.emit = null;
    tauri.queued = [];
    tauri.taken = 0;
  });
  afterEach(() => resetDeepLinks());

  it("cold start: the URL that launched the app opens once the shell drains, not before", async () => {
    tauri.queued = [`${SERIAL}#timeline`];
    startDeepLinks({ desktop: true, web: false });
    await vi.waitFor(() => expect(tauri.taken).toBe(1));
    // Rust's deep_link_take handed it over at boot; it waits here for the shell.
    expect(JSON.parse(sessionStorage.getItem(KEY)!).links).toEqual([SERIAL]);
    const app = opened();
    const stop = drainLinks(app.open);
    await vi.waitFor(() => expect(app.got).toEqual([serial]));
    expect(sessionStorage.getItem(KEY)).toBeNull();
    stop();
  });

  it("app already running and signed in: a forwarded URL opens right away", async () => {
    startDeepLinks({ desktop: true, web: false });
    await vi.waitFor(() => expect(tauri.emit).not.toBeNull());
    const app = opened();
    const stop = drainLinks(app.open);
    tauri.emit!({ payload: [SERIAL, "https://nope"] });
    await vi.waitFor(() => expect(app.got).toEqual([serial]));
    tauri.emit!({ payload: [`omegastar://canvas/${ID}`] });
    await vi.waitFor(() => expect(app.got).toEqual([serial, { kind: "canvas", id: ID }]));
    stop();
  });

  it("signed out: the link is stashed, opens right after sign-in, then is cleared", async () => {
    startDeepLinks({ desktop: true, web: false });
    await vi.waitFor(() => expect(tauri.emit).not.toBeNull());
    // The shell isn't mounted (AppGate shows the sign-in card): nobody drains.
    tauri.emit!({ payload: [SERIAL] });
    tauri.emit!({ payload: [SERIAL] });
    expect(JSON.parse(sessionStorage.getItem(KEY)!).links).toEqual([SERIAL]);
    // Signed in: the shell mounts and drains; the same link twice opens once.
    const app = opened();
    let stop = drainLinks(app.open);
    await vi.waitFor(() => expect(app.got).toEqual([serial]));
    expect(sessionStorage.getItem(KEY)).toBeNull();
    stop();
    // Signed out and in again: nothing left to reopen.
    const again = opened();
    stop = drainLinks(again.open);
    await Promise.resolve();
    expect(again.got).toEqual([]);
    stop();
  });

  it("join tokens wait in memory only, never in storage", async () => {
    const token = "Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy";
    stashLink({ kind: "canvasJoin", token });
    stashLink(serial);
    expect(sessionStorage.getItem(KEY)).not.toContain(token);
    const app = opened();
    drainLinks(app.open)();
    await vi.waitFor(() => expect(app.got).toEqual([{ kind: "canvasJoin", token }, serial]));
  });

  it("web: /app/e/serial/{id} survives the sign-in round trip and opens once", async () => {
    const loc = { pathname: `/app/e/serial/${ID}`, hash: "#timeline" };
    startDeepLinks({ desktop: false, web: true, loc });
    expect(JSON.parse(sessionStorage.getItem(KEY)!).links).toEqual([SERIAL]);
    // /auth/login?next=… and back: a fresh page load, the link in storage and in the path.
    resetDeepLinks();
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), links: [SERIAL] }));
    startDeepLinks({ desktop: false, web: true, loc });
    const app = opened();
    drainLinks(app.open)();
    await vi.waitFor(() => expect(app.got).toEqual([serial]));
    // The login dropped the path (next=/app/): storage alone still opens it.
    resetDeepLinks();
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), links: [SERIAL] }));
    startDeepLinks({ desktop: false, web: true, loc: { pathname: "/app/" } });
    const back = opened();
    drainLinks(back.open)();
    await vi.waitFor(() => expect(back.got).toEqual([serial]));
  });

  describe("web cold start on /app/?space=<id>: the space's landing once the layout that adds it arrives (E2E gap #2)", () => {
    const exotree = (status: PluginInput["status"]): PluginInput => ({
      id: "exowatt.exotree",
      version: "0.1.0",
      digest: "e".repeat(64),
      remote: { name: "exowatt_exotree", entry: "/api/v1/platform/plugins/exowatt.exotree/files/e/remoteEntry.js" },
      exposes: { "./Home": { kind: "page" }, "./Genealogy": { kind: "page" } },
      contributes: {
        spaces: [{ id: "exotree", name: "ExoTree", purpose: "Every serial and its history.", icon: "git-fork", color: "green", home: "home", after: "manufacturing" }],
        pages: [{ id: "home", title: "Overview", component: "./Home" }, { id: "genealogy", title: "Genealogy", component: "./Genealogy" }],
        nav: [{ space: "exotree", page: "home", label: "Overview" }, { space: "exotree", page: "genealogy", label: "Genealogy" }],
      },
      settings: {},
      status,
    });
    const hide = { slug: "me", scope: "person" as const, revision: 1, ops: [{ op: "hide" as const, target: "space:exotree" }] };
    afterEach(() => setCatalog(catalog));

    /** A fresh browser on `/app/{search}`: the boot link waits, the shell mounts (session from the built-in catalog,
     * in Procurement), the layout store fetches `inputs` (real resolve, real effective catalog, real session ops). */
    async function coldStart(search: string, inputs: Partial<LayoutInputs> = {}) {
      await setCatalog(catalog);
      let shown: Session | null = await omega.call("space_select", { id: "procurement" });
      const fetchInputs = vi.fn(async (): Promise<LayoutInputs> => ({ revision: "r1", base_version: "test", overlays: [], plugins: [], ...inputs }));
      const store = createLayoutStore({
        fetchInputs,
        appendOps: vi.fn(),
        resetMine: vi.fn(),
        storage: null,
        now: () => 1,
        base: builtinBase,
        devOverlays: () => [],
        publish: (l) => void setCatalog(effectiveCatalog(l, catalog)),
        pluginInputs: () => {},
      });
      startDeepLinks({ desktop: false, web: true, loc: { pathname: "/app/", search } });
      const stashed = JSON.parse(sessionStorage.getItem(KEY) ?? "null")?.links;
      const before = shown.spaces.map((x) => x.id);
      const toast = vi.fn();
      const opened: unknown[] = [];
      // The shell's session lags the ops (React state), as useSession's does: only op replies update it.
      const stop = drainLinks((l) =>
        openWhenReady({ catalog: currentCatalog, layout: () => store.snapshot().layout, refresh: store.refresh, session: () => shown, latest: omega.session, call: async (op, args) => (shown = await omega.call(op, args)), toast }, l).then(() => void opened.push(l)),
      );
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      stop();
      const s = await omega.session();
      return { stashed, before, active: s.activeSpace, address: addressOf(s, "/app/"), fetches: fetchInputs.mock.calls.length, toast };
    }

    it("a plugin space: waits for the layout, then lands on the plugin's home in that space", async () => {
      const got = await coldStart("?space=exotree", { plugins: [exotree("installed")] });
      expect(got.stashed).toEqual(["omegastar://page/space.home?space=exotree"]);
      expect(got.before).not.toContain("exotree");
      expect(got).toMatchObject({ active: "exotree", address: "/app/p/plugin:exowatt.exotree/home?space=exotree", fetches: 1 });
      expect(got.toast).not.toHaveBeenCalled();
    });

    it("a built-in space opens at once, with no layout fetch to wait for", async () => {
      const got = await coldStart("?space=rnd", { plugins: [exotree("installed")] });
      expect(got).toMatchObject({ active: "rnd", address: "/app/p/space.home?space=rnd", fetches: 0 });
      expect(got.toast).not.toHaveBeenCalled();
    });

    it("a plugin space that is uninstalled, not flighted or hidden: after the fetch, your own space, and a toast", async () => {
      const cases: [Partial<LayoutInputs>, string][] = [
        [{ plugins: [exotree("available")] }, "This link names a space you don't have"],
        [{ plugins: [] }, "This link names a space you don't have"],
        [{ plugins: [exotree("installed")], overlays: [hide] }, "This link names a space that's hidden"],
      ];
      for (const [inputs, title] of cases) {
        resetDeepLinks();
        const got = await coldStart("?space=exotree", inputs);
        expect(got, title).toMatchObject({ active: "procurement", address: "/app/p/space.home?space=procurement", fetches: 1 });
        expect(got.toast).toHaveBeenCalledWith(title, expect.any(String));
      }
    });
  });

  it("a stored link from long ago is dropped", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now() - PENDING_TTL_MS - 1, links: [SERIAL] }));
    startDeepLinks({ desktop: false, web: true, loc: { pathname: "/app/" } });
    const app = opened();
    drainLinks(app.open)();
    await Promise.resolve();
    expect(app.got).toEqual([]);
  });
});

describe("web page links", () => {
  const commission: DeepLink = { kind: "page", page: { kind: "deploy.commission", params: { camera: "1" } } };
  beforeEach(() => {
    resetDeepLinks();
    sessionStorage.clear();
  });
  afterEach(() => resetDeepLinks());

  it("opens an allowed page with its own switches only", () => {
    expect(webPageLink({ search: "?open=deploy.commission&camera=1" })).toEqual(commission);
    // Any page's view params ride along (generic), but never a site, a file or a URL.
    expect(webPageLink({ search: "?open=deploy.sites&camera=1" })).toEqual({ kind: "page", page: { kind: "deploy.sites", params: { camera: "1" } } });
    expect(webPageLink({ search: "?open=deploy.transit&shipment=x&url=https://evil.test" })).toEqual({ kind: "page", page: { kind: "deploy.transit", params: { shipment: "x" } } });
    // A page the web build hides still parses: the browser can hand it to the desktop app.
    expect(webPageLink({ search: "?open=orb.studio" })).toEqual({ kind: "page", page: { kind: "orb.studio" } });
    expect(webPageLink({ search: "?open=web&url=https://evil.test" })).toBeNull();
    expect(webPageLink({ search: "?open=toString" })).toBeNull();
    expect(webPageLink({ search: "" })).toBeNull();
    expect(parseDeepLink("omegastar://page/deploy.commission?camera=1")).toEqual(commission);
    expect(parseDeepLink("omegastar://page/orb.studio")).toEqual({ kind: "page", page: { kind: "orb.studio" } });
    expect(parseDeepLink("omegastar://page/app?url=https://evil.test")).toBeNull();
  });

  it("builds the pairing address under the app's base", () => {
    expect(webPageUrl("https://omegastar.exowatt.com/app/", "deploy.commission", { camera: "1" })).toBe("https://omegastar.exowatt.com/app/?open=deploy.commission&camera=1");
    expect(webPageUrl("https://h/app", "deploy.sites")).toBe("https://h/app/?open=deploy.sites");
  });

  it("waits through the sign-in round trip like an entity link", async () => {
    startDeepLinks({ desktop: false, web: true, loc: { pathname: "/app/", search: "?open=deploy.commission&camera=1" } });
    // The sign-in reloads the page: only storage carries the link across.
    resetDeepLinks();
    sessionStorage.setItem("omega-star.pending-links.v1", JSON.stringify({ at: Date.now(), links: ["omegastar://page/deploy.commission?camera=1"] }));
    startDeepLinks({ desktop: false, web: true, loc: { pathname: "/app/", search: "" } });
    const got: DeepLink[] = [];
    drainLinks((l) => void got.push(l))();
    await vi.waitFor(() => expect(got).toEqual([commission]));
  });
});

describe("linkFor: one link for exactly what a tab shows", () => {
  const SERVER = "https://omegastar.exowatt.com";
  const view = { view: "map", q: "SN 0042 & co", sort: "-updated" };
  const special: Record<string, Record<string, string>> = {
    "os.entity": { type: "serial", id: ID, asOf: "2026-10-01T00:00:00.000Z" },
    canvas: { canvas: ID },
  };
  const kinds = [...LINK_KINDS];
  const pageOf = (kind: string) => ({ kind, params: special[kind] ?? view });

  it("covers every catalog page but sites", () => {
    expect(kinds.length).toBeGreaterThan(15);
    expect(kinds).not.toContain("web");
    expect(kinds).not.toContain("app");
  });

  // Layout pages too: kept readable in the path, or `?open=` when a dotted last segment would 404 on reload.
  const layoutKinds = ["plugin:exowatt.purchase-requests/requests", "cfg:tour-notes", "plugin:exowatt.x/v1.list"];

  it.each([...kinds, ...layoutKinds])("%s: linkFor ↔ parseDeepLink, appLinkFor and the address bar agree", (kind) => {
    const page = pageOf(kind);
    for (const space of [undefined, "deployment"]) {
      const want = pageToLink(page, space);
      expect(want).not.toBeNull();
      const link = linkFor({ page, space }, SERVER)!;
      expect(link.startsWith(`${SERVER}/`)).toBe(true);
      expect(parseDeepLink(link)).toEqual(want);
      expect(parseDeepLink(appLinkFor({ page, space }))).toEqual(want);
      const address = addressFor(page, "/app/", space);
      const [path, search = ""] = address.split("?");
      expect(parseWebPath(path, search ? `?${search}` : "", "/app/")).toEqual(want);
      // What the server serves the app at on a reload: a catalog kind, or a last segment without a dot.
      expect(LINK_KINDS.has(kind) || !path.split("/").at(-1)!.includes(".")).toBe(true);
      // A dev server's app sits at "/".
      const dev = addressFor(page, "/", space).split("?");
      expect(parseWebPath(dev[0], dev[1] ? `?${dev[1]}` : "", "/")).toEqual(want);
    }
  });

  it("names records, pages and server canvases by their canonical addresses", () => {
    expect(linkFor({ page: { kind: "os.entity", params: { type: "ncr", id: ID } } })).toBe(`${SERVER}/e/ncr/${ID}`);
    expect(linkFor({ page: { kind: "deploy.sites", params: { view: "map" } } })).toBe(`${SERVER}/app/p/deploy.sites?view=map`);
    expect(linkFor({ page: { kind: "canvas", params: { canvas: ID } } })).toBe(`${SERVER}/c/${ID}`);
    expect(linkFor({ page: { kind: "changewatch" } }, "https://os.dev.test/api/v1/")).toBe("https://os.dev.test/app/p/changewatch");
    expect(addressFor({ kind: "os.entity", params: { type: "ncr", id: ID } }, "/app/")).toBe(`/app/e/ncr/${ID}`);
    expect(addressFor({ kind: "web", params: { url: "https://example.com" } }, "/app/")).toBe("/app/");
    expect(addressFor({ kind: "plugin:exowatt.purchase-requests/requests" }, "/app/", "procurement")).toBe("/app/p/plugin:exowatt.purchase-requests/requests?space=procurement");
    expect(addressFor({ kind: "plugin:exowatt.x/v1.list" }, "/app/", "procurement")).toBe("/app/?open=plugin%3Aexowatt.x%2Fv1.list&space=procurement");
  });

  it("a site's link is its own address; a local board or file has none", () => {
    expect(linkFor({ page: { kind: "web", params: { url: "https://grafana.example.com/d/x?y=1" } } })).toBe("https://grafana.example.com/d/x?y=1");
    expect(linkFor({ page: { kind: "app", params: { url: "javascript:alert(1)" } } })).toBeNull();
    expect(linkFor({ page: { kind: "canvas", params: { doc: "c-local" } } })).toBeNull();
    expect(linkFor({ page: { kind: "os.entity", params: { type: "ncr", id: "NCR-0042" } } })).toBeNull();
    expect(linkFor({ page: { kind: "nope.page" } })).toBeNull();
  });

  it("never carries a URL, a file, a script or tracking", () => {
    const page = {
      kind: "inventory.sheet",
      params: {
        view: "grid", url: "https://evil.test", path: "/etc/passwd", doc: "c-1", utm_source: "slack",
        next: "https://evil.test", js: "javascript:alert(1)", data: "data:text/html,x", proto: "omegastar://open/ncr/x",
        "bad key": "x", nl: "a\nb", empty: "",
      },
    };
    expect(linkFor({ page })).toBe(`${SERVER}/app/p/inventory.sheet?view=grid`);
    const smuggled = parseDeepLink(`${SERVER}/app/p/inventory.sheet?view=grid&url=https://evil.test&file=x&q=javascript:x`);
    expect(smuggled).toEqual({ kind: "page", page: { kind: "inventory.sheet", params: { view: "grid" } } });
    // A site can never come from a link.
    expect(parseDeepLink(`${SERVER}/app/p/web?url=https://evil.test`)).toBeNull();
    expect(parseDeepLink(`omegastar://page/web?url=https://evil.test`)).toBeNull();
  });

  it("caps the number of params, each value, and the whole link", () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, "v"]));
    expect(Object.keys((pageToLink({ kind: "ops.board", params: many }) as { page: { params: object } }).page.params)).toHaveLength(MAX_PARAMS);
    const big = pageToLink({ kind: "ops.board", params: { q: "x".repeat(MAX_VALUE + 1), view: "a" } });
    expect(big).toEqual({ kind: "page", page: { kind: "ops.board", params: { view: "a" } } });
    const heavy = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, "y".repeat(MAX_VALUE)]));
    const link = linkFor({ page: { kind: "ops.board", params: heavy } })!;
    expect(link.length).toBeLessThanOrEqual(MAX_LINK);
    expect(parseDeepLink(link)).toEqual(expect.objectContaining({ kind: "page" }));
    expect(appLinkFor({ page: { kind: "ops.board", params: heavy } })!.length).toBeLessThanOrEqual(MAX_LINK);
    expect(parseDeepLink(`${SERVER}/app/p/ops.board?q=${"z".repeat(MAX_LINK)}`)).toBeNull();
  });

  it("https links count only on servers we know", () => {
    expect(parseDeepLink(`https://os.dev.test/e/ncr/${ID}`)).toBeNull();
    addLinkOrigin("https://os.dev.test/api/v1");
    expect(parseDeepLink(`https://os.dev.test/e/ncr/${ID}`)).toEqual({ kind: "entity", type: "ncr", id: ID });
    expect(parseDeepLink(`https://OS.dev.test/app/e/ncr/${ID}?asOf=2026-10-01`)).toEqual({ kind: "entity", type: "ncr", id: ID, params: { asOf: "2026-10-01" } });
    expect(parseDeepLink(`https://os.dev.test/c/${ID}`)).toEqual({ kind: "canvas", id: ID });
    expect(parseDeepLink(`https://os.dev.test/app/?open=changewatch`)).toEqual({ kind: "page", page: { kind: "changewatch" } });
  });
});

describe("a link names the space it was copied in (S74)", () => {
  const SERVER = "https://omegastar.exowatt.com";
  const home = { kind: "space.home" };
  const ourSpaces = (): Session => {
    const s = session();
    s.spaces.push({ id: "deployment", name: "Deployment", icon: "x", color: "blue", lifecycle: "3", pinned: ["t-dep-home"], tabs: [], activeTab: "t-dep-home", split: null } as unknown as Session["spaces"][number]);
    s.tabsById["t-dep-home"] = tab("t-dep-home", "space.home") as unknown as Session["tabsById"][string];
    return s;
  };

  it("an Overview's link carries its space, first, in every form", () => {
    expect(linkFor({ page: home, space: "deployment" })).toBe(`${SERVER}/app/p/space.home?space=deployment`);
    expect(appLinkFor({ page: home, space: "deployment" })).toBe("omegastar://page/space.home?space=deployment");
    expect(addressFor(home, "/app/", "deployment")).toBe("/app/p/space.home?space=deployment");
    expect(linkFor({ page: { kind: "deploy.sites", params: { view: "map" } }, space: "deployment" })).toBe(`${SERVER}/app/p/deploy.sites?space=deployment&view=map`);
    const want = { kind: "page", page: home, space: "deployment" };
    expect(parseDeepLink(`${SERVER}/app/p/space.home?space=deployment`)).toEqual(want);
    expect(parseDeepLink("omegastar://page/space.home?space=deployment")).toEqual(want);
    expect(parseDeepLink(`${SERVER}/app/?open=space.home&space=deployment`)).toEqual(want);
  });

  it("the space is the link's, never a page param; a bad one is dropped", () => {
    expect(pageToLink({ kind: "changewatch", params: { space: "deployment", q: "x" } })).toEqual({ kind: "page", page: { kind: "changewatch", params: { q: "x" } } });
    for (const bad of ["Deployment", "../x", "a://b", "x".repeat(40), ""]) {
      expect(parseDeepLink(`${SERVER}/app/p/space.home?space=${encodeURIComponent(bad)}`)).toEqual({ kind: "page", page: home });
    }
  });

  it("records name their space too (R4b F7), first; canvases keep their canonical address", () => {
    expect(linkFor({ page: { kind: "os.entity", params: { type: "ncr", id: ID, tab: "activity" } }, space: "deployment" })).toBe(`${SERVER}/e/ncr/${ID}?space=deployment&tab=activity`);
    expect(linkFor({ page: { kind: "os.entity", params: { type: "ncr", id: ID } } })).toBe(`${SERVER}/e/ncr/${ID}`);
    expect(linkFor({ page: { kind: "canvas", params: { canvas: ID } }, space: "deployment" })).toBe(`${SERVER}/c/${ID}`);
    expect(parseDeepLink(`${SERVER}/e/ncr/${ID}?space=deployment&tab=activity`)).toEqual({ kind: "entity", type: "ncr", id: ID, params: { tab: "activity" }, space: "deployment" });
    expect(parseDeepLink(`omegastar://open/ncr/${ID}?space=operations`)).toEqual({ kind: "entity", type: "ncr", id: ID, space: "operations" });
  });

  it("a record link reopens in its space: a serial copied in Manufacturing doesn't land in Procurement", async () => {
    const s = ourSpaces();
    const call = vi.fn(async () => ({}));
    await openDeepLink(s, call, { kind: "entity", type: "serial", id: ID, space: "deployment" });
    expect(call).toHaveBeenNthCalledWith(1, "space_select", { id: "deployment" });
    expect(call).toHaveBeenNthCalledWith(2, "tab_open", { page: { kind: "os.entity", params: { type: "serial", id: ID } }, space: "deployment" });
  });

  it("Orders keep their sort direction; only Orb's dir is a folder (R4b F9)", () => {
    const orders = linkFor({ page: { kind: "procurement.orders", params: { sort: "total", dir: "desc" } }, space: "procurement" });
    expect(orders).toBe(`${SERVER}/app/p/procurement.orders?space=procurement&sort=total&dir=desc`);
    expect(linkFor({ page: { kind: "orb.studio", params: { dir: "/home/me/p3", tab: "seams" } }, space: "rnd" })).toBe(`${SERVER}/app/p/orb.studio?space=rnd&tab=seams`);
  });

  it("a page this version doesn't have opens the space it names, and says so (R4b F8)", () => {
    expect(lostLink({ pathname: "/app/p/does.not.exist", search: "?space=rnd" }, "/app/")).toEqual({ kind: "page", page: { kind: "space.home" }, space: "rnd" });
    expect(lostLink({ pathname: "/app/zzz" }, "/app/")).toEqual({ kind: "page", page: { kind: "space.home" } });
    expect(lostLink({ pathname: "/app/" }, "/app/")).toBeNull();
    expect(lostLink({ pathname: "/app/assets/x.js" }, "/app/")).toBeNull();
    expect(lostLink({ pathname: "/keys" }, "/app/")).toBeNull();
  });

  it("a shipment links to its Transit view, not 'no link' (R4b F6)", () => {
    expect(linkFor({ page: { kind: "os.entity", params: { type: "shipment", id: ID } }, space: "operations" })).toBe(
      `${SERVER}/app/p/deploy.transit?space=deployment&shipment=${ID}`,
    );
  });

  it("trimming an overlong link drops view params, never the space", () => {
    const heavy = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, "y".repeat(MAX_VALUE)]));
    const link = linkFor({ page: { kind: "ops.board", params: heavy }, space: "deployment" })!;
    expect(link.length).toBeLessThanOrEqual(MAX_LINK);
    expect(parseDeepLink(link)).toEqual(expect.objectContaining({ kind: "page", space: "deployment" }));
  });

  it("opens in the link's space: someone in Operations gets Deployment's Overview, not their own", async () => {
    const s = ourSpaces();
    expect(s.activeSpace).toBe("operations");
    const call = vi.fn(async (_op: string, _args: unknown) => null);
    await openDeepLink(s, call, parseDeepLink(`${SERVER}/app/p/space.home?space=deployment`)!);
    expect(call.mock.calls).toEqual([["space_select", { id: "deployment" }], ["tab_select", { id: "t-dep-home" }]]);
  });

  it("a space this person doesn't have, or the one they're in: opens where they are", async () => {
    const call = vi.fn(async (_op: string, _args: unknown) => null);
    await openDeepLink(ourSpaces(), call, parseDeepLink(`${SERVER}/app/p/space.home?space=lab`)!);
    expect(call.mock.calls).toEqual([["tab_select", { id: "t-home" }]]);
    call.mockClear();
    await openDeepLink(ourSpaces(), call, parseDeepLink(`${SERVER}/app/p/changewatch?space=operations`)!);
    expect(call.mock.calls).toEqual([["tab_open", { page: { kind: "changewatch" }, space: "operations" }]]);
  });
});
