// The sidebar's Apps | Docs switch: where it sits, what decides the mode, what each side opens (your personal space
// first), Customize. Plus Docs links: parse and build round trips for pages, anchors, personal keys and short links.

import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, initialSession } from "../omega/ops";
import { catalog, type Session } from "../omega";
import type { Actions } from "./actions";
import { Sidebar } from "./Sidebar";
import { mirror, setDataBackend } from "../omega/data";
import { fakeData } from "../omega/data/fake";
import { lastKey, openApps, openDocs, sidebarMode } from "./docsMode";
import * as stored from "./docsLast";

const lastDocsView = () => stored.lastDocsView(lastKey());
const rememberDocsView = (page: Parameters<typeof stored.rememberDocsView>[1]) => stored.rememberDocsView(lastKey(), page);
const resetDocsMode = () => stored.resetDocsMode(lastKey());
import { appLink, parseDeepLink, parseWebPath, setPersonalDocs, webLink } from "./deepLink";
import { addressFor } from "./share/linkFor";
import { docsStep, noteDocsView, resetDocsHistory, takeDocsStep } from "./docsTrail";
import { setDocsOwner } from "./docsHost";

vi.mock("../pages/registry", () => ({ prefetchPage: () => {} }));
vi.mock("../docs/shell/DocsSidebar", () => ({ default: () => <div className="side-scroll" data-testid="docs-side">docs</div> }));

const ID = "0190a000-0000-7000-8000-00000000000a";
const open = (s: Session, kind: string, params: Record<string, string> = {}) => apply(catalog, s, "tab_open", { page: { kind, params }, space: s.activeSpace } as never);

function setup(session: Session) {
  const actions: Actions = { call: vi.fn(async () => null), palette: vi.fn(), settings: vi.fn() };
  const view = render(<Sidebar session={session} actions={actions} onRowMenu={vi.fn()} />);
  return { actions, nav: view.container.querySelector("nav.sidebar")!, rerender: (s: Session) => view.rerender(<Sidebar session={s} actions={actions} onRowMenu={vi.fn()} />) };
}

describe("Apps | Docs", () => {
  beforeEach(() => {
    setDocsOwner(() => "p-alice");
    resetDocsMode();
    mirror.dispose();
    setDataBackend(fakeData());
  });
  afterEach(() => {
    cleanup();
    mirror.dispose();
    setDataBackend(null);
  });

  it("sits between the top row and Search, outside the drag region, and follows the page in front", async () => {
    const s0 = initialSession(catalog);
    const { nav, rerender } = setup(s0);
    const sw = nav.querySelector(".side-mode")!;
    expect(sw).toBeTruthy();
    expect(sw.closest("[data-tauri-drag-region]")).toBeNull();
    expect(sw.previousElementSibling?.classList.contains("side-top")).toBe(true);
    expect(sw.nextElementSibling?.classList.contains("field-button")).toBe(true);
    const [apps, docs] = screen.getAllByRole("button", { name: /^(Apps|Docs)$/ });
    expect(apps.getAttribute("aria-pressed")).toBe("true");
    expect(docs.getAttribute("aria-pressed")).toBe("false");
    // The Docs row is the switch, never a row in the foot.
    expect([...nav.querySelectorAll(".side-foot .nav-row")].map((r) => r.textContent)).toEqual(["Activity", "My Tuesday"]);

    const s1 = open(s0, "docs.page", { ds: "ENG", pg: ID });
    expect(sidebarMode(s1)).toBe("docs");
    await act(async () => rerender(s1));
    expect(screen.getByRole("button", { name: "Docs" }).getAttribute("aria-pressed")).toBe("true");
    expect(await screen.findByTestId("docs-side")).toBeTruthy();
    expect(lastDocsView()).toEqual({ kind: "docs.page", params: { ds: "ENG", pg: ID } });
  });

  it("the last Docs view is the person's own: another person on this computer, or nobody known, gets none", () => {
    rememberDocsView({ kind: "docs.page", params: { ds: "HR", pg: ID } });
    expect(lastDocsView()).toEqual({ kind: "docs.page", params: { ds: "HR", pg: ID } });
    setDocsOwner(() => "p-bob");
    expect(lastDocsView()).toBeNull();
    setDocsOwner(() => null);
    expect(lastDocsView()).toBeNull();
    rememberDocsView({ kind: "docs.space", params: { ds: "ENG" } });
    expect(Object.keys(localStorage).filter((k) => k.startsWith("omega-star.docs.last"))).toEqual(["omega-star.docs.last.v2.p-alice"]);
    setDocsOwner(() => "p-alice");
    expect(lastDocsView()).toEqual({ kind: "docs.page", params: { ds: "HR", pg: ID } });
  });

  it("Docs lands in your personal space, never the view a restart remembered; an agent gets Docs home", async () => {
    const call = vi.fn(async () => null);
    const s0 = initialSession(catalog);
    rememberDocsView({ kind: "docs.space", params: { ds: "ENG" } });
    const personal = vi.fn(async () => "~alice");
    await openDocs(s0, call, personal);
    expect(personal).toHaveBeenCalledOnce();
    expect(call).toHaveBeenLastCalledWith("tab_open", { page: { kind: "docs.space", params: { ds: "~alice" } }, space: s0.activeSpace });
    // No personal space (an agent), /me failing or too slow: Docs home.
    await openDocs(s0, call, async () => null);
    expect(call).toHaveBeenLastCalledWith("tab_open", { page: { kind: "docs.home" }, space: s0.activeSpace });
    await openDocs(s0, call, () => Promise.reject(new Error("offline")));
    expect(call).toHaveBeenLastCalledWith("tab_open", { page: { kind: "docs.home" }, space: s0.activeSpace });
  });

  it("Docs keeps your place: the space's latest Docs tab (a deep link's too); Apps goes to the page you were on", async () => {
    const call = vi.fn(async () => null);
    const personal = vi.fn(async () => "~alice");
    const s1 = open(open(initialSession(catalog), "docs.page", { ds: "ENG", pg: ID }), "docs.home");
    const tabOf = (kind: string) => s1.spaces.find((x) => x.id === s1.activeSpace)!.tabs.find((id) => s1.tabsById[id].page.kind === kind)!;
    s1.tabsById[tabOf("docs.home")].lastSeen = "2026-11-01T10:00:00.000Z";
    s1.tabsById[tabOf("docs.page")].lastSeen = "2026-11-01T11:00:00.000Z";
    await openDocs(s1, call, personal);
    expect(call).toHaveBeenLastCalledWith("tab_select", { id: tabOf("docs.page") });
    expect(personal).not.toHaveBeenCalled();
    const dash = vi.fn(async () => null);
    await openApps(s1, call, dash);
    const appsTab = call.mock.lastCall as unknown as [string, { id: string }];
    expect(appsTab[0]).toBe("tab_select");
    expect(s1.tabsById[appsTab[1].id].page.kind.startsWith("docs.")).toBe(false);
  });

  it("Customize holds the column on Apps", async () => {
    const { startCustomize, stopCustomize } = await import("../platform/customize/state");
    const s1 = open(initialSession(catalog), "docs.home");
    act(() => startCustomize());
    try {
      const { nav } = setup(s1);
      const sw = within(nav.querySelector<HTMLElement>(".side-mode")!);
      expect(sw.getByRole("button", { name: "Apps" }).getAttribute("aria-pressed")).toBe("true");
      expect(sw.getByRole("button", { name: "Docs" }).hasAttribute("disabled")).toBe(true);
      // Customize lists Docs as a row so it can be hidden for an audience like any other.
      expect([...nav.querySelectorAll(".side-foot .nav-row")].map((r) => r.textContent)).toContain("Docs");
    } finally {
      act(() => stopCustomize());
    }
  });
});

describe("Docs links", () => {
  const SERVER = "https://omegastar.exowatt.com";
  const page = (ds: string, a?: string) => ({ kind: "page", page: { kind: "docs.page", params: { ds, pg: ID, ...(a ? { a } : {}) } } });

  it("reads web, app and short links with anchors, personal keys and `_`", () => {
    expect(parseDeepLink(`${SERVER}/app/docs/ENG/${ID}#h-intro01`)).toEqual(page("ENG", "h-intro01"));
    expect(parseDeepLink(`omegastar://docs/ENG/${ID}#b-block0001`)).toEqual(page("ENG", "b-block0001"));
    expect(parseDeepLink(`omegastar://docs/_/${ID}`)).toEqual(page("_"));
    expect(parseDeepLink(`${SERVER}/d/${ID}`)).toEqual(page("_"));
    expect(parseDeepLink(`${SERVER}/app/docs/~ada.lovelace/${ID}`)).toEqual(page("~ada.lovelace"));
    expect(parseDeepLink(`${SERVER}/app/docs/%7Eada/${ID}`)).toEqual(page("~ada"));
    expect(parseDeepLink(`${SERVER}/app/docs/ENG`)).toEqual({ kind: "page", page: { kind: "docs.space", params: { ds: "ENG" } } });
    expect(parseDeepLink(`${SERVER}/app/docs`)).toEqual({ kind: "page", page: { kind: "docs.home" } });
    expect(parseDeepLink("omegastar://docs")).toEqual({ kind: "page", page: { kind: "docs.home" } });
    expect(parseDeepLink(`${SERVER}/app/p/docs.home`)).toEqual({ kind: "page", page: { kind: "docs.home" } });
    // Not ours: a bad anchor is dropped, a bad key or id is no link at all.
    expect(parseDeepLink(`${SERVER}/app/docs/ENG/${ID}#javascript:x`)).toEqual(page("ENG"));
    expect(parseDeepLink(`${SERVER}/app/docs/E/${ID}`)).toBeNull();
    expect(parseDeepLink(`${SERVER}/app/docs/_`)).toBeNull();
    expect(parseDeepLink(`${SERVER}/app/docs/ENG/not-a-uuid`)).toBeNull();
  });

  it("builds the same addresses back, and the address bar keeps the anchor", () => {
    const l = page("ENG", "h-intro01") as never;
    expect(webLink(l, SERVER)).toBe(`${SERVER}/app/docs/ENG/${ID}#h-intro01`);
    expect(appLink(l)).toBe(`omegastar://docs/ENG/${ID}#h-intro01`);
    expect(addressFor({ kind: "docs.page", params: { ds: "ENG", pg: ID, a: "h-intro01" } }, "/app/", "procurement")).toBe(`/app/docs/ENG/${ID}#h-intro01`);
    expect(parseWebPath(`/app/docs/ENG/${ID}`, "", "/app/", "#h-intro01")).toEqual(page("ENG", "h-intro01"));
    expect(webLink({ kind: "page", page: { kind: "docs.space", params: { ds: "~ada" } } }, SERVER)).toBe(`${SERVER}/app/docs/~ada`);
  });

  it("carries a comment thread (?t=) through every form of a page link", () => {
    const T = "0190a000-0000-7000-8000-0000000000ff";
    const withThread = { kind: "page", page: { kind: "docs.page", params: { ds: "ENG", pg: ID, a: "b-x1abcd", t: T } } };
    expect(webLink(withThread as never, SERVER)).toBe(`${SERVER}/app/docs/ENG/${ID}?t=${T}#b-x1abcd`);
    expect(appLink(withThread as never)).toBe(`omegastar://docs/ENG/${ID}?t=${T}#b-x1abcd`);
    expect(parseDeepLink(`omegastar://docs/ENG/${ID}?t=${T}#b-x1abcd`)).toEqual(withThread);
    expect(parseWebPath(`/app/docs/ENG/${ID}`, `?t=${T}`, "/app/", "#b-x1abcd")).toEqual(withThread);
    expect(parseWebPath(`/d/${ID}`, `?t=${T}`)).toEqual({ kind: "page", page: { kind: "docs.page", params: { ds: "_", pg: ID, t: T } } });
    expect(parseWebPath(`/app/docs/ENG/${ID}`, "?t=nope", "/app/")).toEqual(page("ENG"));
  });
});

describe("a bare Docs link", () => {
  const SERVER = "https://omegastar.exowatt.com";
  afterEach(() => setPersonalDocs(() => null));

  it("opens your personal space once Docs knows it; a space or page link still names its own", () => {
    let known: string | null = "~alice";
    setPersonalDocs(() => known);
    const mine = { kind: "page", page: { kind: "docs.space", params: { ds: "~alice" } } };
    expect(parseDeepLink(`${SERVER}/app/docs`)).toEqual(mine);
    expect(parseDeepLink("omegastar://docs")).toEqual(mine);
    expect(parseWebPath("/app/docs/", "", "/app/")).toEqual(mine);
    expect(parseDeepLink(`${SERVER}/app/docs/ENG`)).toEqual({ kind: "page", page: { kind: "docs.space", params: { ds: "ENG" } } });
    expect(parseDeepLink(`omegastar://docs/ENG/${ID}`)).toEqual({ kind: "page", page: { kind: "docs.page", params: { ds: "ENG", pg: ID } } });
    // Docs home by name stays Docs home; before Docs has read /me (or for an agent) a bare link is Docs home too.
    expect(parseDeepLink(`${SERVER}/app/p/docs.home`)).toEqual({ kind: "page", page: { kind: "docs.home" } });
    known = null;
    expect(parseDeepLink("omegastar://docs")).toEqual({ kind: "page", page: { kind: "docs.home" } });
  });
});

describe("Docs Back and Forward", () => {
  it("steps through the views of a space, and a new view drops what was ahead", () => {
    resetDocsHistory();
    const home = { kind: "docs.home" };
    const a = { kind: "docs.page", params: { ds: "ENG", pg: "a" } };
    const b = { kind: "docs.page", params: { ds: "ENG", pg: "b" } };
    noteDocsView("rnd", home);
    noteDocsView("rnd", a);
    noteDocsView("rnd", { ...a, params: { ...a.params, a: "h-x123456" } }); // an anchor isn't a new step
    noteDocsView("rnd", b);
    expect(takeDocsStep("rnd", -1)).toEqual({ ...a, params: { ...a.params, a: "h-x123456" } });
    noteDocsView("rnd", a); // the step landing is not a new view
    expect(docsStep("rnd", 1)).toEqual(b);
    expect(takeDocsStep("rnd", -1)).toEqual(home);
    noteDocsView("rnd", home);
    noteDocsView("rnd", { kind: "docs.search", params: { q: "pump" } });
    expect(docsStep("rnd", 1)).toBeNull();
    expect(docsStep("other", -1)).toBeNull();
  });
});
