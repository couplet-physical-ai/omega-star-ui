import { describe, expect, it, vi } from "vitest";
import type { Session } from "../omega/types";
import { ENTITY_TYPES, findEntityTab, openEntity, parseDeepLink } from "./deepLink";

const ID = "0190a000-0000-7000-8000-00000000000a";

describe("parseDeepLink", () => {
  it("reads every entity type", () => {
    for (const type of ENTITY_TYPES) expect(parseDeepLink(`omegastar://open/${type}/${ID}`)).toEqual({ type, id: ID });
  });
  it("tolerates case, whitespace, a trailing slash, a query and a fragment", () => {
    const want = { type: "ncr", id: ID };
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
  ])("ignores %s (%s)", (url) => {
    expect(parseDeepLink(url)).toBeNull();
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
