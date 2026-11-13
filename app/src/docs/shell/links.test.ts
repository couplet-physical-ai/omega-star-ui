// Every link form Docs and the shell generate passes the editor's one link rule (a refused link loses its anchor)
// and reads back as the same place; page links open in Omega Star, others outside it.

import { describe, expect, it, vi } from "vitest";
import { linkAllowed } from "../schema/url";
import { appLink, parseDeepLink, webLink, type DeepLink } from "../../shell/deepLink";
import { docsRef } from "./nav";
import { docsShortLink, docsWebLink, docsWebLinkFor } from "./links";

const outside = vi.hoisted(() => vi.fn());
vi.mock("../../shell/external", () => ({ openOutside: outside }));

const PG = "0190a000-0000-7000-8000-00000000000a";
const T = "0190a000-0000-7000-8000-0000000000f1";

const docsForms = (): DeepLink[] => [
  { kind: "page", page: docsRef.home() },
  { kind: "page", page: docsRef.space("ENG") },
  { kind: "page", page: docsRef.space("~ada") },
  { kind: "page", page: docsRef.page("ENG", PG) },
  { kind: "page", page: docsRef.page("_", PG) },
  { kind: "page", page: docsRef.page("~ada", PG, "h-h1aaaaaaaa") },
  { kind: "page", page: docsRef.page("ENG", PG, "b-p1aaaaaaaa") },
  { kind: "page", page: { kind: "docs.page", params: { ds: "ENG", pg: PG, t: T } } },
  { kind: "page", page: { kind: "docs.search", params: { q: "boiler valve" } } },
  { kind: "page", page: { kind: "docs.trash" } },
];

describe("links Docs generates", () => {
  it("every https and omegastar:// form passes linkAllowed and parses back to the same place", () => {
    const server = "https://omegastar.exowatt.com";
    const all = [
      ...docsForms().flatMap((l) => [appLink(l), webLink(l, server)]),
      docsWebLink("ENG", PG),
      docsWebLink("~ada", PG, "h-h1aaaaaaaa"),
      docsWebLink("ENG", PG, "b-p1aaaaaaaa"),
      docsWebLinkFor({ kind: "docs.space", params: { ds: "ENG" } }),
      docsWebLinkFor({ kind: "docs.home" }),
      docsShortLink(PG),
      appLink({ kind: "entity", type: "ncr", id: PG }),
      webLink({ kind: "entity", type: "ncr", id: PG }, server),
      appLink({ kind: "canvas", id: PG }),
    ];
    for (const href of all) expect([href, linkAllowed(href)]).toEqual([href, true]);
    for (const l of docsForms().slice(0, 8)) {
      expect(parseDeepLink(appLink(l))).toEqual(l);
      expect(parseDeepLink(webLink(l, server))).toEqual(l);
    }
  });

  it("a link clicked in a page: ours opens a tab here, a website opens outside, never this window", async () => {
    const { linkOpener } = await import("../pages/page/services");
    const open = vi.fn();
    const go = linkOpener(open);
    go(appLink({ kind: "page", page: docsRef.page("ENG", PG, "b-p1aaaaaaaa") }));
    expect(open).toHaveBeenLastCalledWith({ kind: "docs.page", params: { ds: "ENG", pg: PG, a: "b-p1aaaaaaaa" } });
    go(`https://omegastar.exowatt.com/e/ncr/${PG}`);
    expect(open).toHaveBeenLastCalledWith({ kind: "os.entity", params: { type: "ncr", id: PG } });
    go("https://www.example.com/post");
    expect(outside).toHaveBeenCalledWith("https://www.example.com/post");
    expect(open).toHaveBeenCalledTimes(2);
  });
});
