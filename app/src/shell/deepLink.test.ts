import { describe, expect, it, vi } from "vitest";
import type { Session } from "../omega/types";
import {
  dropJoin,
  ENTITY_TYPES,
  findCanvasTab,
  findEntityTab,
  joinToken,
  listenDeepLinks,
  MAX_LINK,
  openDeepLink,
  openEntity,
  parseDeepLink,
  webEntityLink,
  webPageLink,
  webPageUrl,
} from "./deepLink";

const tauri = vi.hoisted(() => ({ emit: null as ((e: { payload: unknown }) => void) | null, queued: [] as string[] }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_: string, fn: (e: { payload: unknown }) => void) => ((tauri.emit = fn), () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => tauri.queued }));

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
    expect(parseDeepLink(`omegastar://open/ncr/${ID}?from=card#x`)).toEqual(want);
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
    [`https://omegastar.exowatt.com/e/ncr/${ID}`, "the web card"],
    [`javascript://open/ncr/${ID}`, "another scheme"],
    [`omegastar://open/../ncr/${ID}`, "a path trick"],
    [`omegastar://open/ncr/${ID}?${"x".repeat(300)}`, "an overlong link"],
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
  it("keeps a known anchor (#timeline) and drops any other fragment", () => {
    expect(parseDeepLink(`omegastar://open/serial/${ID}#timeline`)).toEqual({ kind: "entity", type: "serial", id: ID, at: "timeline" });
    expect(parseDeepLink(`omegastar://open/serial/${ID}/?from=card#TimeLine`)).toEqual({ kind: "entity", type: "serial", id: ID, at: "timeline" });
    expect(parseDeepLink(`omegastar://open/serial/${ID}#activity`)).not.toHaveProperty("at");
  });
  it("reads the web app's /app/e/{type}/{id} path, with its anchor", () => {
    expect(webEntityLink({ pathname: `/app/e/serial/${ID}`, hash: "#timeline" })).toEqual({ kind: "entity", type: "serial", id: ID, at: "timeline" });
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
  it("selects the current space's tab for that entity", async () => {
    const call = vi.fn(async () => null);
    expect(findEntityTab(session(), { type: "ncr", id: ID })).toBe("t-ncr");
    await openEntity(session(), call, { type: "ncr", id: ID });
    expect(call).toHaveBeenCalledWith("tab_select", { id: "t-ncr" });
  });
  it("opens a new os.entity tab in the current space otherwise", async () => {
    const call = vi.fn(async () => null);
    // The site tab lives in another space: the link opens here, where you are.
    await openEntity(session(), call, { type: "site", id: ID });
    expect(call).toHaveBeenCalledWith("tab_open", { page: { kind: "os.entity", params: { type: "site", id: ID } }, space: "operations" });
  });
});

describe("anchored links", () => {
  it("open a new tab with the anchor, or point the existing tab at it", async () => {
    const call = vi.fn(async (_op: string, _args: unknown) => null);
    await openEntity(session(), call, { type: "serial", id: ID, at: "timeline" });
    expect(call).toHaveBeenCalledWith("tab_open", { page: { kind: "os.entity", params: { type: "serial", id: ID, at: "timeline" } }, space: "operations" });
    call.mockClear();
    await openEntity(session(), call, { type: "ncr", id: ID, at: "timeline" });
    expect(call.mock.calls).toEqual([["tab_select", { id: "t-ncr" }], ["tab_update", { id: "t-ncr", params: { at: "timeline" } }]]);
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
});

describe("web page links", () => {
  it("opens an allowed page with its own switches only", () => {
    expect(webPageLink({ search: "?open=deploy.commission&camera=1" })).toEqual({ kind: "page", page: { kind: "deploy.commission", params: { camera: "1" } } });
    expect(webPageLink({ search: "?open=deploy.sites&camera=1" })).toEqual({ kind: "page", page: { kind: "deploy.sites" } });
    expect(webPageLink({ search: "?open=orb.studio" })).toBeNull();
    expect(webPageLink({ search: "?open=toString" })).toBeNull();
    expect(webPageLink({ search: "" })).toBeNull();
  });

  it("builds the pairing address under the app's base", () => {
    expect(webPageUrl("https://omegastar.exowatt.com/app/", "deploy.commission", { camera: "1" })).toBe("https://omegastar.exowatt.com/app/?open=deploy.commission&camera=1");
    expect(webPageUrl("https://h/app", "deploy.sites")).toBe("https://h/app/?open=deploy.sites");
  });
});
